//! Tests for the update-feed module (T-133): the endpoint/channel truth
//! UPD-003 and REL-004 fix, and the end-to-end proof that the updater
//! initializes from the real configuration — the `EmptyEndpoints`
//! failure mode D-023 accepted is gone now that the config carries the
//! stable feed. T-134's battery extends the file: the `update_check`
//! command's answer over a SUBSTITUTED endpoint, the §10
//! `E_UPDATE_FAILED` envelope, and UPD-001's startup seam (the
//! `update.check_on_start` gate, the spawned-never-awaited shape).
//!
//! Honest boundary, stated per test:
//!
//! - The endpoint/constant tests pin literals the spec fixes (REL-004's
//!   repository URL, the `stable` channel name) — an independent oracle
//!   (the spec text), not a mirror of the module.
//! - The end-to-end test builds a mock-runtime app from the *real*
//!   `tauri.conf.json` (`tauri::generate_context!(test = true)` —
//!   the same config the app runs with) and exercises the plugin
//!   through its public `UpdaterExt` seam: `updater()` returning
//!   `Ok` is precisely the observable that was `Err(EmptyEndpoints)`
//!   under the D-023 stub. It proves the plugin initialized from
//!   the real config and found the endpoints — the network itself
//!   (the manifest GET) is the plugin's internal behavior and is
//!   not exercised there; no test in this suite contacts the real
//!   feed (NFR-012).
//! - The T-134 substituted-endpoint tests DO exercise the plugin's
//!   HTTP path — against a LOOPBACK server this file owns, never the
//!   real feed: the endpoint is substituted through the plugin's own
//!   public builder seam (`UpdaterBuilder::endpoints`, 2.14.1
//!   `updater.rs`: "overriding the `endpoints` configuration
//!   value"), so the app's configuration is untouched and the
//!   request never leaves the machine. The server is a plain
//!   `std::net::TcpListener` in this `*_tests.rs` file — the
//!   network-code isolation pin (`config_tests.rs`) exempts
//!   `*_tests.rs` files (they never ship, cfg(test)), the documented
//!   carve-out this battery relies on; the app's own code keeps no
//!   network spelling. The plain-`http` loopback URL is accepted by
//!   the plugin's endpoint validation in debug builds (2.14.1
//!   `config.rs` `validate_endpoints`: a warning in development,
//!   `InsecureTransportProtocol` in release) — this battery is a
//!   debug-profile suite, like every unit suite here; production
//!   never substitutes an endpoint, its feed is the pinned https
//!   URL.
//! - The manifest the loopback server serves is the plugin's DYNAMIC
//!   format (`version`, `notes`, `pub_date`, `url`, `signature` —
//!   2.14.1 `RemoteRelease`): the target-free server shape, so the
//!   battery needs no platform key and pins exactly the fields
//!   UPD-001/002 consume (the version and the notes). The version
//!   comparison is the plugin's SemVer-greater default (REL-002): a
//!   manifest with an absurdly high version is an update whatever
//!   the app's current version is, an absurdly low one never is —
//!   the arms stay robust across the app's own version bumps. No
//!   signature verification happens at CHECK time (the plugin
//!   verifies on download/install, D-229's recorded ordering), so
//!   the manifest's `signature` value is inert filler here — the
//!   install half (T-135) owns signature semantics.
//!
//!   The `test = true` flag is the macro's documented escape for a
//!   context created inside a test binary (tauri-macros 2.7.5,
//!   `src/lib.rs`): it skips exactly one piece of code generation —
//!   the `Info.plist` embedding every plain `generate_context!()`
//!   emits on macOS development builds (tauri-codegen 2.7.5,
//!   `src/context.rs`: `embed_plist::embed_info_plist!`, a
//!   `#[no_mangle] _EMBED_INFO_PLIST` static). The lib test target
//!   also compiles `run()`'s plain expansion (`lib.rs`), and two
//!   embeddings in one binary are a duplicate symbol — CI run
//!   46046771869 failed both macOS legs on exactly that. Linux and
//!   Windows hosts generate no plist block at all (the codegen arm
//!   is `#[cfg(target_os = "macos")]`), which is why only macOS
//!   collided. The structural pin
//!   [`the_lib_test_target_has_one_plist_embedding_expansion`]
//!   keeps the one-expansion invariant true on every platform.
//!
//! The config-shape pins (pubkey well-formedness, the exact endpoint
//! list, the `dangerous*` escapes) live in `config_tests.rs` beside the
//! other `tauri.conf.json` pins, which own the config-reading helpers.

use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use tauri::Manager as _;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

use eunomia_store::settings::{SettingKey, SettingValue};

use crate::updater::{
    STABLE_ENDPOINT, UpdateChannel, check_release, live_updater, run_startup_check,
};

/// The repository host and transport REL-004 fixes: https (the plugin's
/// endpoint validation rejects non-https in release builds) on
/// GitHub's release host.
const EXPECTED_ENDPOINT_PREFIX: &str = "https://github.com";

/// The stable manifest path under the REL-004 repository: GitHub's
/// `releases/latest/download/latest.json` redirect to the newest
/// non-prerelease release's manifest asset.
const EXPECTED_ENDPOINT_SUFFIX: &str = "/yepbro/EunomiaSync/releases/latest/download/latest.json";

#[test]
fn the_stable_endpoint_is_the_rel004_repository_release_feed() {
    // Arrange & Act: the module's endpoint constant.
    let endpoint = STABLE_ENDPOINT;

    // Assert: pinned against the spec text (REL-004), piece by piece —
    // scheme and host (https + github.com, the plugin's transport
    // requirement and the repo's host), the repository, and GitHub's
    // stable-redirect path to the latest release's manifest. A host,
    // repository or path drift (the endpoint moved, a channel suffix
    // appeared) turns this red.
    assert_eq!(
        endpoint,
        format!("{EXPECTED_ENDPOINT_PREFIX}{EXPECTED_ENDPOINT_SUFFIX}"),
        "the stable endpoint must be REL-004's repository release feed: \
         https host, the yepbro/EunomiaSync repository, GitHub's \
         latest-release manifest redirect"
    );
}

#[test]
fn the_endpoint_carries_no_request_shaping() {
    // Arrange & Act: the module's endpoint constant.
    //
    // Assert: NFR-013 — neither request contains project or instruction
    // data. The request is a plain GET of this URL; the plugin would
    // only append data through its `{{current_version}}`/`{{target}}`/
    // `{{arch}}`/`{{bundle_type}}` placeholders (in BOTH spellings —
    // literal and the percent-encoded `%7B%7B…%7D%7D` form the plugin
    // substitutes first, 2.14.1 `check`) or a query string. The URL
    // must carry neither: no placeholders in either spelling, no query,
    // no fragment. A future "helpful" tracking parameter added to the
    // URL turns this red.
    assert!(
        !STABLE_ENDPOINT.contains("{{"),
        "the endpoint must not carry plugin placeholders: the request \
         URL is sent verbatim (NFR-013)"
    );
    let encoded = STABLE_ENDPOINT.to_ascii_lowercase();
    assert!(
        !encoded.contains("%7b%7b") && !encoded.contains("%7d%7d"),
        "the endpoint must not carry the percent-encoded placeholder \
         spellings the plugin substitutes (`%7B%7Btarget%7D%7D` etc.): \
         the request URL is sent verbatim (NFR-013, round-1 P3-2)"
    );
    assert!(
        !STABLE_ENDPOINT.contains('?') && !STABLE_ENDPOINT.contains('#'),
        "the endpoint must carry no query or fragment: nothing of the \
         app's may enter the request (NFR-013)"
    );
}

#[test]
fn the_only_channel_is_stable() {
    // Arrange & Act: the channel type — a closed enum with one variant
    // by construction; `as_str` is the spec's spelling of it.
    //
    // Assert: REL-004 — one update channel, named `stable` (UPD-005's
    // About line spells it the same way). Two halves, stated honestly:
    // the enum having exactly one variant is a compile-time shape (a
    // second variant cannot appear without editing this file's imports
    // and the match inside `as_str` — a conscious diff this test
    // reviews), and this assertion pins the runtime half (the name).
    // The set staying CLOSED at one is not provable by an in-crate
    // assertion over the enum itself (any such check over the enum's
    // own variants is true by construction); its real guards are the
    // single-endpoint config pin in `config_tests.rs` and review —
    // stated here so nobody trusts a vacuous check later
    // (round-1 P3-1).
    assert_eq!(
        UpdateChannel::Stable.as_str(),
        "stable",
        "the channel name must be REL-004's `stable` (UPD-005's About \
         line shows the same string)"
    );
}

#[test]
fn the_updater_initializes_from_the_real_config() {
    // Arrange: the mock runtime carrying the REAL app context —
    // `tauri::generate_context!(test = true)` compiles in the same
    // `tauri.conf.json` the app runs with (the same macro `run()`
    // uses, so the config cannot drift from what these tests see),
    // and `mock_builder()` is tauri's documented pairing for it.
    // The plugin is registered exactly as `lib.rs` registers it.
    // The `test = true` flag changes exactly one thing (verified:
    // its only consumer in tauri-codegen 2.7.5 is the plist-block
    // gate): the macOS dev-build `Info.plist` embedding is skipped
    // — mandatory here, because the lib test target also compiles
    // `run()`'s unflagged expansion and two embeddings are a
    // duplicate `_EMBED_INFO_PLIST` symbol (CI run 46046771869,
    // both macOS legs; Linux/Windows generate no plist block, so
    // only macOS collided). The config itself — endpoints, key,
    // channel — is the real one, unchanged by the flag.
    //
    // Act: the plugin's public seam. `updater()` builds the `Updater`
    // from the state the plugin's initialization managed; under the
    // D-023 stub it failed with `EmptyEndpoints`.
    let updater = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::generate_context!(test = true))
        .expect("the app must initialize with the real tauri.conf.json")
        .updater();

    // Assert: the updater builds — the endpoints reached the plugin
    // (this is the exact call that returned `Err(EmptyEndpoints)` while
    // `plugins > updater > endpoints` was the empty stub). The plugin
    // initializes from the real config, and the D-023 failure mode is
    // gone. Honest boundary: this proves initialization and endpoint
    // resolution, not a network round-trip — no test here contacts the
    // feed (NFR-012); the manifest GET is exercised only by the manual
    // release smoke once releases exist (T-234).
    assert!(
        updater.is_ok(),
        "the updater must build from the real config: `updater()` \
         failing here means the endpoints did not reach the plugin \
         (under the D-023 stub this was `EmptyEndpoints`), got: {:?}",
        updater.err().map(|error| error.to_string())
    );
}

// ---- the one-expansion structural pin --------------------------------

/// The single live `generate_context!` invocation the crate's binaries
/// may carry UNFLAGGED: `run()`'s context seam in `src-tauri/src/lib.rs`
/// — the production expansion, which on a macOS dev build is the one
/// that embeds the `Info.plist`. Matched by the full in-repo path (the
/// logging scans' rule: a bare `lib.rs` match would also exempt a
/// future `crates/<crate>/src/lib.rs`, which cannot have this seam).
const PRODUCTION_CONTEXT_SEAM: &str = "src-tauri/src/lib.rs";

/// The flagged spelling every OTHER invocation must use (the macro's
/// documented `test` argument, tauri-macros 2.7.5 `src/lib.rs`). Built
/// by `concat!` so this file's own source text does not carry the
/// needle: the scanner keeps string-literal contents, so a literal
/// needle here would count itself.
const TEST_FLAGGED_INVOCATION: &str = concat!("generate_context", "!(test = true)");

/// The plain invocation needle the pin counts, `concat!`-built for the
/// same self-counting reason.
const CONTEXT_INVOCATION: &str = concat!("generate_context", "!");

/// One `generate_context!` per binary is a tauri constraint, not a
/// style preference: every plain expansion on a macOS dev build emits
/// `embed_plist`'s `#[no_mangle] static _EMBED_INFO_PLIST`
/// (`embed_plist-1.2.2/src/lib.rs` — the crate's documented "accidental
/// reuse protection ... works even if these macros are reused in
/// different modules"), and a second unflagged expansion ANYWHERE in
/// the same binary is a duplicate symbol. The lib test target compiles
/// `lib.rs` (with `run()`'s unflagged expansion) plus every `cfg(test)`
/// module — CI run 46046771869 failed BOTH macOS legs exactly there
/// (T-133's end-to-end test above added the second expansion; Linux and
/// Windows legs never saw it because the codegen's plist arm is
/// `#[cfg(target_os = "macos")]` on the HOST). This pin turns that
/// macOS-only link error into a red test on EVERY platform: lib.rs
/// keeps exactly ONE unflagged invocation, every other file's
/// invocations are all the `test = true` spelling. Mutation-verified
/// both ways: reverting the e2e test's flag turns this red, and so does
/// planting a second plain invocation in any scanned source.
#[test]
fn the_lib_test_target_has_one_plist_embedding_expansion() {
    // Arrange & Act: every workspace `.rs` source with comments
    // stripped (the sibling scans' precision — prose explaining this
    // very pin lives in the module docs above and must not trip it,
    // while an actual invocation is live code). String-literal
    // contents stay visible (the stripper's safe direction:
    // over-detection, a red pin, a conscious edit).
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    for file in &files {
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let invocations = stripped.matches(CONTEXT_INVOCATION).count();
        let flagged = stripped.matches(TEST_FLAGGED_INVOCATION).count();
        let path = file.display().to_string();
        if file.ends_with(PRODUCTION_CONTEXT_SEAM) {
            // The production seam: exactly one invocation, unflagged —
            // a second one (or flagging this one, which would strip
            // the app's dev-build `Info.plist` on macOS to dodge a
            // collision) is a red pin and a conscious edit.
            assert_eq!(
                invocations, 1,
                "`{path}` is the crate's one production context-macro \
                 seam: a second live invocation in the lib duplicates \
                 `_EMBED_INFO_PLIST` on macOS dev builds (CI run \
                 46046771869) — the seam stays exactly one; if it \
                 must move, that is this pin's conscious edit"
            );
            assert_eq!(
                flagged, 0,
                "`{path}` must keep the REAL embedding: `test = true` \
                 on the production seam strips the app's dev-build \
                 `Info.plist` on macOS — the flag belongs to test-side \
                 expansions only"
            );
        } else {
            // Everywhere else — the `*_tests.rs` modules especially,
            // which compile into the lib test target beside `run()`'s
            // expansion: every invocation must be the flagged
            // spelling, and the counts must be EQUAL — each flagged
            // spelling contains the plain needle, so the counts agree
            // only when every plain occurrence is a flagged one.
            assert_eq!(
                invocations, flagged,
                "`{path}` must spell every `generate_context` macro \
                 invocation as `{TEST_FLAGGED_INVOCATION}`: an \
                 unflagged expansion here compiles a second \
                 `_EMBED_INFO_PLIST` into the lib test target beside \
                 `run()`'s, which is the duplicate symbol that failed \
                 both macOS legs of CI run 46046771869 — if this is \
                 test-side code, add the flag; if you believe you need \
                 a second PRODUCTION expansion, one binary still holds \
                 only one embedding (the bin test target compiles the \
                 lib's seam too), so route it through `lib.rs`'s \
                 single seam instead of flagging production code"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// T-134: the substituted-endpoint battery and the startup seam
// ---------------------------------------------------------------------------

/// A manifest body announcing an absurdly high version — an update
/// whatever the app's current version is (the plugin's SemVer-greater
/// comparison, REL-002). The notes field carries a realistic
/// changelog fragment (REL-002: the release task publishes the
/// CHANGELOG.md section there); the battery pins its verbatim
/// round-trip into the answer.
const NEWER_MANIFEST: &str = r###"{"version":"999.0.0","notes":"## Changed\n- the changelog text","pub_date":"2026-11-27T10:00:00Z","url":"http://127.0.0.1/artifact","signature":"dW50cnVzdGVkIGNvbW1lbnQ6IGZpbGxlciAoY2hlY2stdGltZSBvbmx5LCBULTEzNSBvd25zIHZlcmlmaWNhdGlvbikK"}"###;

/// A manifest body announcing an absurdly low version — never an
/// update, whatever the app's current version is.
const OLDER_MANIFEST: &str = r##"{"version":"0.0.1","notes":"old world","pub_date":"2026-11-01T10:00:00Z","url":"http://127.0.0.1/artifact","signature":"dW50cnVzdGVkIGNvbW1lbnQ6IGZpbGxlciAoY2hlY2stdGltZSBvbmx5LCBULTEzNSBvd25zIHZlcmlmaWNhdGlvbikK"}"##;

/// One canned response of the loopback feed: the manifest body served
/// as 200 OK, or `204 No Content` — the plugin's other up-to-date
/// answer (2.14.1 `check`: "Resolves to `None` when an endpoint
/// replies with `204 No Content`").
#[derive(Clone, Copy)]
enum FeedResponse {
    /// 200 OK with this manifest body.
    Manifest(&'static str),
    /// 204 No Content, no body.
    NoContent,
}

impl FeedResponse {
    /// The raw HTTP response bytes (connection closed after each
    /// response — each `check` builds a fresh client, so no
    /// keep-alive contract is owed).
    fn bytes(self) -> Vec<u8> {
        match self {
            FeedResponse::Manifest(body) => {
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \
                     {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let mut bytes = head.into_bytes();
                bytes.extend_from_slice(body.as_bytes());
                bytes
            }
            FeedResponse::NoContent => b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
                .as_slice()
                .to_vec(),
        }
    }
}

/// The loopback update feed: a `TcpListener` on an OS-assigned port
/// served by this file's own thread, answering exactly the queued
/// responses in order (one per request) and then stopping — the
/// listener drops, and a request after the queue is empty is met with
/// a refused connection (the honest "no network" arm: the same
/// transport refusal a dead route answers with, deterministically and
/// without leaving the machine).
struct LoopbackFeed {
    port: u16,
    hits: Arc<AtomicUsize>,
}

impl LoopbackFeed {
    /// Serves `responses`, one per accepted request, then stops.
    fn serving(responses: Vec<FeedResponse>) -> Self {
        let listener =
            TcpListener::bind("127.0.0.1:0").expect("binding a loopback listener must work");
        let port = listener
            .local_addr()
            .expect("the loopback address must resolve")
            .port();
        let hits = Arc::new(AtomicUsize::new(0));
        let counter = hits.clone();
        std::thread::spawn(move || {
            for response in responses {
                let (mut stream, _) = match listener.accept() {
                    Ok(pair) => pair,
                    Err(_) => return,
                };
                counter.fetch_add(1, Ordering::SeqCst);
                // Read the request once (a GET's headers fit one read;
                // the plugin sends no body) so the connection's buffers
                // drain before the answer is written.
                let mut sink = [0u8; 4096];
                let _ = stream.read(&mut sink);
                let _ = stream.write_all(&response.bytes());
                let _ = stream.flush();
            }
        });
        LoopbackFeed { port, hits }
    }

    /// The substituted endpoint URL (the plugin's builder accepts it —
    /// debug builds allow plain http, see the module docs).
    fn endpoint(&self) -> tauri::Url {
        format!("http://127.0.0.1:{}/latest.json", self.port)
            .parse()
            .expect("the loopback URL must parse")
    }

    /// How many requests reached the feed so far — the battery's
    /// honest observable for "a check actually ran".
    fn hits(&self) -> usize {
        self.hits.load(Ordering::SeqCst)
    }
}

/// A port nothing listens on: bound, then released — the listener
/// dropped and the OS reassigns ports round-robin, so an immediate
/// reconnect is refused (the deterministic no-network endpoint).
///
/// The port is VERIFIED dead before use: under `cargo test`'s
/// in-process parallelism another test's `LoopbackFeed` can bind the
/// just-dropped port in the collision window, which would turn a
/// "refused" test into an answered one (one observed flake of
/// exactly that class; nextest's process-per-test execution has no
/// such window, but the helper stays deterministic under both
/// runners). A verification connect that SUCCEEDS means the port
/// was taken — another port is drawn.
fn dead_endpoint() -> tauri::Url {
    loop {
        let listener =
            TcpListener::bind("127.0.0.1:0").expect("binding a loopback listener must work");
        let port = listener
            .local_addr()
            .expect("the loopback address must resolve")
            .port();
        drop(listener);
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
            return format!("http://127.0.0.1:{port}/latest.json")
                .parse()
                .expect("the loopback URL must parse");
        }
    }
}

/// The check-side harness: a mock-runtime app built from the REAL
/// `tauri.conf.json` (`generate_context!(test = true)`, the same
/// macro `run()` uses — the config cannot drift from what these tests
/// see) with the updater plugin registered exactly as `lib.rs`
/// registers it, plus a managed [`crate::db::Db`] over a fresh
/// temporary data directory — the state the startup gate reads
/// (`update.check_on_start`, §6.5) — and the [`PluginLive`] witness
/// managed the way the production `setup` hook manages it. No command
/// is registered: this battery drives the module's own seams
/// (`check_release`, `run_startup_check`, `live_updater`); the IPC
/// half lives in `ipc_tests.rs`.
fn check_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    std::fs::create_dir_all(temp.path().join("db")).expect("creating the db directory must work");
    std::fs::create_dir_all(temp.path().join("db-backups"))
        .expect("creating the db-backups directory must work");
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::generate_context!(test = true))
        .expect("the app must build with the real tauri.conf.json");
    let database = crate::db::Db::open(temp.path()).expect("opening a fresh database must work");
    app.manage(database);
    // The witness the production `setup` hook manages (the round-1
    // P2-3 fix): the harness mirrors the hook so the battery ALSO
    // pins the witness's positive invariant — present ⇒ the plugin's
    // state is there for `live_updater`.
    app.manage(crate::updater::PluginLive);
    (temp, app)
}

/// An updater whose endpoint is substituted: the app's own
/// `updater_builder()` (pre-filled from the plugin's state — the real
/// config's pubkey and endpoints) with the test's endpoint overriding
/// the configuration, and a short request timeout so a hung route
/// cannot hang the battery (the refusal case answers immediately; the
/// timeout is belt-and-braces).
fn substituted_updater(
    app: &tauri::App<tauri::test::MockRuntime>,
    endpoint: &tauri::Url,
) -> tauri_plugin_updater::Updater {
    app.handle()
        .updater_builder()
        .endpoints(vec![endpoint.clone()])
        .expect("debug builds accept the http loopback endpoint")
        .timeout(Duration::from_secs(20))
        .build()
        .expect("the updater must build with the substituted endpoint")
}

/// The up-to-date answer's flat shape, pinned once as the shared
/// expectation of both up-to-date arms (the lower-version manifest
/// and the 204).
fn expect_up_to_date(answer: &crate::updater::UpdateCheckResult, current: &str) {
    assert!(
        !answer.available,
        "a not-newer manifest must answer available = false, got: {answer:?}"
    );
    assert_eq!(
        answer.version, None,
        "the up-to-date answer carries no version, got: {answer:?}"
    );
    assert_eq!(
        answer.notes, None,
        "the up-to-date answer carries no notes, got: {answer:?}"
    );
    assert_eq!(
        answer.current_version, current,
        "the up-to-date answer still carries the running version (the \
         chip's left half), got: {answer:?}"
    );
}

#[test]
fn the_check_answers_the_version_and_changelog_from_the_manifest() {
    // UPD-001/002's answer half, the card's first done-when arm:
    // "update available". The manifest's version (the chip's right
    // half) and its notes (the change list, REL-002) must arrive
    // verbatim; the current version (the chip's left half) must be
    // the RUNNING app's version — the same `package_info` the
    // plugin's comparator read — never the manifest's, so the chip
    // cannot disagree with the verdict.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(NEWER_MANIFEST)]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("the check over a serving endpoint must succeed");

    assert!(answer.available, "the newer manifest must be an update");
    assert_eq!(answer.version.as_deref(), Some("999.0.0"));
    assert_eq!(
        answer.notes.as_deref(),
        Some("## Changed\n- the changelog text"),
        "the manifest's notes must round-trip verbatim (the change \
         list the About window renders)"
    );
    assert_eq!(
        answer.current_version,
        app.package_info().version.to_string(),
        "the answer's current version must be the running app's \
         (package_info), not the manifest's"
    );
    assert_eq!(feed.hits(), 1, "exactly one request reached the feed");
}

#[test]
fn the_check_answers_up_to_date_when_the_manifest_version_is_not_newer() {
    // The card's second arm: "none". A manifest whose version is not
    // SemVer-greater is `Ok(None)` inside the plugin (the default
    // comparator), and the command's answer is the flat up-to-date
    // shape — no version, no notes, the running version for the
    // up-to-date line.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(OLDER_MANIFEST)]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("the check over a serving endpoint must succeed");

    expect_up_to_date(&answer, &app.package_info().version.to_string());
    assert_eq!(feed.hits(), 1);
}

#[test]
fn the_check_answers_up_to_date_on_a_no_content_manifest() {
    // The plugin's OTHER up-to-date answer: the feed says 204 No
    // Content (the stable feed's "no update for you" convention the
    // release task may use) — same flat shape. Pinned so the About
    // card's future tests know both arms agree.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::NoContent]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("the check over a serving endpoint must succeed");

    expect_up_to_date(&answer, &app.package_info().version.to_string());
    assert_eq!(feed.hits(), 1);
}

#[test]
fn the_check_is_re_runnable_and_converges() {
    // The check is a pure read of the feed (principle: make
    // operations idempotent — the command must be safely re-clicked
    // and the startup check safely re-armed): two checks over the
    // same feed answer the same truth and cost exactly two requests.
    // A regression that latches per-app state (a one-shot guard, a
    // cached refusal) fails the second answer or the hit count.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![
        FeedResponse::Manifest(NEWER_MANIFEST),
        FeedResponse::Manifest(NEWER_MANIFEST),
    ]);

    let first = tauri::async_runtime::block_on(check_release(
        app.handle(),
        &substituted_updater(&app, &feed.endpoint()),
    ))
    .expect("the first check must succeed");
    let second = tauri::async_runtime::block_on(check_release(
        app.handle(),
        &substituted_updater(&app, &feed.endpoint()),
    ))
    .expect("the second check must succeed");

    assert_eq!(first, second, "two checks over one feed must converge");
    assert_eq!(feed.hits(), 2, "each check is exactly one request");
}

#[test]
fn a_dead_endpoint_answers_the_update_failed_envelope() {
    // The card's third arm: "no network" — the endpoint refusing the
    // connection is the §10 row's own situation ("No network"), and
    // the command's answer is the typed envelope: E_UPDATE_FAILED
    // with its default message key (the locale contract), EMPTY
    // params (the §10 row names no "where"), and the plugin's
    // transport diagnostic in details. The app keeps working: the
    // command answered `Err` — nothing panicked, nothing crashed;
    // "update not installed; work continues" is exactly this shape.
    let (_temp, app) = check_app();
    let endpoint = dead_endpoint();

    let updater = substituted_updater(&app, &endpoint);
    let error = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect_err("a refused connection must fail the check");

    assert_eq!(
        serde_json::to_value(error.code).expect("the code must serialize"),
        serde_json::json!("E_UPDATE_FAILED"),
        "the §10 code literal must be E_UPDATE_FAILED"
    );
    assert_eq!(
        error.message_key, "errors.update_failed",
        "the default message key of the code (the locale contract)"
    );
    assert!(
        error.params.is_empty(),
        "the §10 row names no path, project or field: empty params"
    );
    let details = error
        .details
        .as_ref()
        .expect("the plugin's transport diagnostic must ride details");
    assert_eq!(
        details.os_code, None,
        "no OS code exists for a transport refusal"
    );
    assert_eq!(
        details.os_kind.as_deref(),
        Some("UpdaterError"),
        "the class-only label of a plugin failure"
    );
    assert!(
        details
            .os_message
            .as_deref()
            .is_some_and(|message| !message.is_empty()),
        "the plugin's own diagnostic text must ride details non-empty \
         (the exact wording is the plugin/reqwest Display — a dependency \
         bump may reword it, and the class contract is the os_kind pin \
         above), got: {:?}",
        details.os_message
    );
}

#[test]
fn the_startup_check_runs_when_the_setting_is_on() {
    // UPD-001's startup half, gate open: §6.5's `update.check_on_start`
    // defaults to `true` on a fresh database (the store's §6.5
    // default), so the gated body must RUN the check — the feed's hit
    // counter is the honest observable that a request actually left
    // — and answer the command's own shape.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(NEWER_MANIFEST)]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let checked = tauri::async_runtime::block_on(run_startup_check(app.handle(), &updater))
        .expect("the gated startup check must succeed");

    let answer = checked.expect("the default (on) gate must run the check");
    assert_eq!(
        answer.version.as_deref(),
        Some("999.0.0"),
        "the startup check serves the command's own answer shape"
    );
    assert_eq!(feed.hits(), 1, "the on-gate made exactly one request");
}

#[test]
fn the_startup_check_is_gated_off_by_the_stored_setting() {
    // The gate's other arm: `update.check_on_start = false` stored
    // through the store's own validated path (the same one
    // `settings_set` uses), read through the managed database — the
    // D-239 seam contract. The proof NO request left the app is
    // two-fold: the endpoint is a DEAD port (a request would have
    // been refused into an `Err`), and the body answers `Ok(None)` —
    // the gate's own "did not run" value, unreachable by asking the
    // endpoint anything.
    let (temp, app) = check_app();
    tauri::async_runtime::block_on(app.state::<crate::db::Db>().inner().clone().run(
        |transaction| {
            eunomia_store::settings::set(
                transaction,
                SettingKey::UpdateCheckOnStart,
                SettingValue::Bool(false),
            )
            .map_err(crate::commands::settings_write_to_app_error)
        },
    ))
    .expect("storing the off setting must work");

    let updater = substituted_updater(&app, &dead_endpoint());
    let gated = tauri::async_runtime::block_on(run_startup_check(app.handle(), &updater))
        .expect("a gated-off check is not an error");

    assert!(
        gated.is_none(),
        "the off gate must answer the did-not-run value, got: {gated:?}"
    );
    drop(temp);
}

#[test]
fn the_startup_check_degrades_to_update_failed_over_a_dead_endpoint() {
    // UPD-001's "work continues" half: the gate open, the endpoint
    // dead — the body answers the §10 envelope, and the SPAWN's own
    // failure arms log it through the facade
    // (`logging::update_check_failed` — the helper itself is pinned
    // in the logging suite, and the spawn's two call sites are pinned
    // in the structure test below, the round-1 P2-4 fix), and nothing
    // here is fatal. This test pins the body's own `Err`; the spawn's
    // never-panic shape is the structure pin below.
    let (_temp, app) = check_app();

    let updater = substituted_updater(&app, &dead_endpoint());
    let error = tauri::async_runtime::block_on(run_startup_check(app.handle(), &updater))
        .expect_err("an on-gate check over a dead endpoint must fail");

    assert_eq!(
        serde_json::to_value(error.code).expect("the code must serialize"),
        serde_json::json!("E_UPDATE_FAILED"),
        "the startup check's failure is the §10 update-failed code"
    );
}

#[test]
fn live_updater_refuses_honestly_when_the_plugin_is_not_live() {
    // The panic-safety boundary of `UpdaterExt`: a mock-context app
    // cannot register the updater plugin AT ALL (its empty plugins
    // map fails the plugin's config deserialization — verified by
    // this suite's probe below), and `updater_builder()` on such an
    // app would PANIC on the plugin's private missing state. The
    // module's `live_updater` probes the app-side `PluginLive`
    // witness FIRST and answers the typed refusal — the command and
    // the startup spawn stay panic-free in exactly the compositions
    // the rest of this workspace's harnesses build. Unreachable in
    // production: the same builder chain that registers the plugin
    // runs the setup hook that manages the witness.
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("a plugin-less mock app must build");

    let error = match live_updater(app.handle()) {
        Err(error) => error,
        // `Updater` is not `Debug`; the match keeps the panic message
        // honest without the derive.
        Ok(_) => panic!("the witness is absent: live_updater must refuse"),
    };

    assert_eq!(
        serde_json::to_value(error.code).expect("the code must serialize"),
        serde_json::json!("E_UPDATE_FAILED"),
        "the not-live refusal is the check-failure code (the check \
         failed; update not installed; work continues)"
    );
    assert_eq!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("UpdaterPluginMissing"),
        "the diagnostic names the composition, class-only"
    );
}

#[test]
fn live_updater_builds_the_plugin_configured_updater_when_the_witness_is_managed() {
    // The witness's POSITIVE invariant (the round-1 P2-3 fix): with
    // `PluginLive` managed — the production hook's own state, mirrored
    // by `check_app` — `live_updater` builds the updater from the
    // plugin's own state and answers `Ok`. Construction only, no
    // request: an updater built through `live_updater` reads the app's
    // CONFIG endpoints (the real feed), which no test may contact
    // (NFR-012) — the request itself is exercised through the
    // substituted-endpoint seam below. This is the falsifiability
    // half the refusal test cannot give: a regression that makes
    // `live_updater` refuse unconditionally (the probe inverted, the
    // construction dropped) turns this red while every other test
    // stays green — in production that regression would answer
    // `E_UPDATE_FAILED` for every check, forever.
    let (_temp, app) = check_app();

    let built = live_updater(app.handle());
    assert!(
        built.is_ok(),
        "the witness present, the plugin initialized from the real \
         config: live_updater must build — got: {:?}",
        built
            .err()
            .map(|error| error.details.as_ref().and_then(|d| d.os_kind.clone()))
    );
}

#[test]
fn a_mock_context_app_cannot_register_the_updater_plugin() {
    // The load-bearing fact behind the `PluginLive` witness (its docs
    // cite this): tauri initializes a plugin from `plugins.<name>` of
    // the app config (2.12.6 `plugin.rs` `initialize`), the mock
    // context's empty plugins map hands the updater plugin `null`,
    // and its `Config` deserialization fails (`pubkey` has no serde
    // default) — the app build itself is refused. Mock-runtime
    // harnesses therefore run WITHOUT the plugin's state, which is
    // why the witness probe must come before any `UpdaterExt` call.
    let built = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(mock_context(noop_assets()));
    assert!(
        built.is_err(),
        "the updater plugin must refuse to initialize on a mock \
         context (the empty plugins map fails its config), got a build"
    );
}

#[test]
fn the_result_serializes_with_the_house_snake_case_wire_fields() {
    // The §7.10 wire shape of the DTO, pinned on the Rust side the
    // way the error contract is: the house convention is snake_case
    // wire fields (the `DbBackupInfo` `modified_utc`/`size_bytes`
    // precedent, D-049 — the generated bindings carry them verbatim),
    // and a serde rename drift would break them silently. Both arms
    // round-trip.
    let available = crate::updater::UpdateCheckResult {
        available: true,
        current_version: "0.1.0".to_owned(),
        version: Some("999.0.0".to_owned()),
        notes: Some("## Changed\n- the changelog text".to_owned()),
    };
    let wire = serde_json::to_value(&available).expect("serializing the result must work");
    assert_eq!(
        wire,
        serde_json::json!({
            "available": true,
            "current_version": "0.1.0",
            "version": "999.0.0",
            "notes": "## Changed\n- the changelog text"
        }),
        "the wire fields are the house snake_case contract (the \
         DbBackupInfo precedent)"
    );
    let back: crate::updater::UpdateCheckResult =
        serde_json::from_value(wire).expect("deserializing the result must work");
    assert_eq!(back, available);

    let up_to_date = crate::updater::UpdateCheckResult {
        available: false,
        current_version: "0.1.0".to_owned(),
        version: None,
        notes: None,
    };
    let wire = serde_json::to_value(&up_to_date).expect("serializing the result must work");
    assert_eq!(
        wire["version"],
        serde_json::json!(null),
        "the absent halves serialize as null, not skipped"
    );
    let back: crate::updater::UpdateCheckResult =
        serde_json::from_value(wire).expect("deserializing the result must work");
    assert_eq!(back, up_to_date);
}

#[test]
fn the_tail_spawns_the_startup_check_and_never_awaits_it() {
    // D-239's seam contract, now the landed fact (Rule 11): the tail
    // ends with the UPD-001 step, SPAWNED — never awaited — after the
    // availability recheck (the card's order closes the startup
    // sequence with it). Two structure pins, in the T-132
    // order-scan's own style (comments stripped, live code only):
    //
    // 1. `lib.rs`: exactly one live call site, the bare statement
    //    form (an awaited call would carry `.await`).
    // 2. `updater.rs`: the spawn function RETURNS the join handle —
    //    a function that hands the task's handle back cannot have
    //    waited for the task — and no live code of the module blocks
    //    on the async runtime (`block_on` on the launch path would
    //    breach the §12.2 window budget the spawned shape exists to
    //    protect; the await-class regression the D-239 structure pin
    //    catches deterministically, not by the clock).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    let spawn_call = "updater::spawn_startup_check(app.clone());";
    assert_eq!(
        lib.matches(spawn_call).count(),
        1,
        "lib.rs must call the UPD-001 startup step exactly once, as a \
         bare (un-awaited) statement"
    );
    let availability_call = "availability::spawn_recheck(app.clone());";
    assert_eq!(
        lib.matches(availability_call).count(),
        1,
        "the availability recheck's own call site stays exactly once"
    );
    let spawn_at = lib
        .find(spawn_call)
        .expect("the exactly-once check above guarantees the position");
    let availability_at = lib
        .find(availability_call)
        .expect("the exactly-once check above guarantees the position");
    assert!(
        availability_at < spawn_at,
        "the startup update check closes the tail: it comes AFTER the \
         availability recheck (the task card's order; positions \
         {availability_at} then {spawn_at})"
    );

    let module = crate::config_tests::strip_comments(include_str!("updater.rs"));
    // The spawn's signature: it takes the app and RETURNS the spawned
    // task's join handle (the availability spawn's own shape —
    // production drops it, nothing waits; a function handing back the
    // handle cannot have awaited the task).
    assert!(
        module.contains("fn spawn_startup_check<R: Runtime>(\n    app: AppHandle<R>,\n) -> tauri::async_runtime::JoinHandle<()>"),
        "spawn_startup_check's signature must take the app and return \
         the join handle (the never-awaited proof)"
    );
    assert!(
        !module.contains("block_on"),
        "the updater module's live code never blocks on the async \
         runtime (SYS-001; a synchronous check would hold the launch)"
    );
    // The bounded request time of the production construction (the
    // round-1 P2-2 fix): `live_updater` must carry
    // [`REQUEST_TIMEOUT`] — the plugin's own default is NO timeout,
    // and the timeout's behavioral half (a black-holed route answers
    // the envelope after the bound) is the plugin's documented
    // `timeout` semantics; what the app owns is passing it.
    assert!(
        module.contains(".timeout(REQUEST_TIMEOUT)"),
        "live_updater's construction must pass the bounded request \
         timeout (the plugin's default is unbounded)"
    );
    // The spawn's two §10 logging edges (the round-1 P2-4 fix): the
    // construction failure and the run failure both log through the
    // one facade helper — deleting either arm stays green through no
    // other test (the spawn's composition cannot be driven without
    // contacting the real feed, the honest boundary D-243 records),
    // so the edges are pinned here textually, in the wiring-pin
    // style. Exactly two: the command's own logging edge is the
    // `.inspect_err(logging::update_check_failed)` method reference,
    // a different spelling this needle does not match.
    assert_eq!(
        module
            .matches("logging::update_check_failed(&error);")
            .count(),
        2,
        "spawn_startup_check's construction-failure and run-failure \
         arms must both log through the facade (§10's every-error \
         rule; the startup check has no caller — this line is the \
         failure's only durable record)"
    );
    // The command's own composition (the round-2 P3-4 fix): the
    // two-line body is the production glue `live_updater` →
    // `check_release`, and its composition cannot be driven without
    // contacting the real feed (the impl builds the updater from the
    // app's config endpoints, NFR-012) — so the glue is pinned here
    // in the wiring-pin style: replacing the body (a canned refusal,
    // a flat answer) stays green through no other test and turns red
    // here.
    assert!(
        module
            .contains("let updater = live_updater(app)?;\n    check_release(app, &updater).await"),
        "update_check_impl's body must compose the live updater with \
         the check (the command's whole production glue)"
    );
}
