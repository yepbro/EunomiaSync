//! Tests for the update-feed module (T-133): the endpoint/channel truth
//! UPD-003 and REL-004 fix, and the end-to-end proof that the updater
//! initializes from the real configuration — the `EmptyEndpoints`
//! failure mode D-023 accepted is gone now that the config carries the
//! stable feed. T-134's battery extends the file: the `update_check`
//! command's answer over a SUBSTITUTED endpoint, the §10
//! `E_UPDATE_FAILED` envelope, and UPD-001's startup seam (the
//! `update.check_on_start` gate, the spawned-never-awaited shape).
//! T-135 adds the install half: confirmation/sync IPC gates, the real
//! artifact download and minisign verification over loopback, and an
//! installer witness that proves bad bytes never reach installation.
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
//!   the check manifests' `signature` value is inert filler; T-135's
//!   install manifests below carry the independent signed vector.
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

use base64::Engine as _;
use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use tauri::Manager as _;
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

use eunomia_store::settings::{SettingKey, SettingValue};

use crate::updater::{
    STABLE_ENDPOINT, UpdateChannel, UpdateInstallOutcome, check_release, install_release,
    install_release_with, install_update_with, live_updater, run_startup_check,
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

/// The plugin's published offline test vector (2.14.1 `updater.rs`
/// `offline_tests`): a throwaway key and a valid signature for the bytes
/// `test`, signed for version `2.0.0`. This is an EXTERNAL oracle — the
/// app does not generate the key, signature or expected verdict.
const SIGNED_PUBLIC_KEY: &str = "untrusted comment: minisign public key: A49EF4746FA6E6D7\nRWTX5qZvdPSepDGWg2bz8n6ArQnBMwgQK1geVosorcbLzcunD+KJ+cYe";
const SIGNED_SIGNATURE: &str = "untrusted comment: signature from tauri secret key\nRUTX5qZvdPSepPF2zsjvP/L/TQtBLRnWRvaq+4omK1UEugtQp/USrGiI1v762sDy3id3aor7bRC9ETyeot6lMHHrWoZ5hjUM1Qc=\ntrusted comment: timestamp:1791649051\tfile:payload\tversion:2.0.0\nDDq2CLOEl5cQmC2eJRHlnZPVViOZsu1CjpPKQoei4A/XBfkDqGO0B+QMrcrHgEQ5qV3mne75tdFWhJpqUXh9AA==";
const SIGNED_PAYLOAD: &[u8] = b"test";

/// A generous budget for the immediate loopback replies. The dedicated
/// stall test below passes its own short budget to prove the parameter
/// is honored rather than merely present in source.
const TEST_ARTIFACT_TIMEOUT: Duration = Duration::from_secs(5);

/// A dynamic install manifest pointing at this test's loopback artifact
/// URL. The signature text is encoded exactly as the plugin's real
/// manifest carries it; no platform key is needed for the dynamic form.
fn install_manifest(endpoint: &tauri::Url, signature: &str) -> String {
    serde_json::json!({
        "version": "2.0.0",
        "notes": "signed install fixture",
        "pub_date": "2026-11-27T10:00:00Z",
        "url": endpoint.as_str(),
        "signature": base64::engine::general_purpose::STANDARD.encode(signature),
    })
    .to_string()
}

/// One canned response of the loopback feed: the manifest body served
/// as 200 OK, or `204 No Content` — the plugin's other up-to-date
/// answer (2.14.1 `check`: "Resolves to `None` when an endpoint
/// replies with `204 No Content`").
#[derive(Clone)]
enum FeedResponse {
    /// 200 OK with this manifest body.
    Manifest(String),
    /// 200 OK with these artifact bytes.
    Artifact(&'static [u8]),
    /// 204 No Content, no body.
    NoContent,
}

impl FeedResponse {
    /// The raw HTTP response bytes (connection closed after each
    /// response — each request builds a fresh client, so no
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
            FeedResponse::Artifact(body) => {
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: \
                     {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let mut bytes = head.into_bytes();
                bytes.extend_from_slice(body);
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
    /// Binds the listener before composing responses, so an install
    /// manifest can name the artifact URL on the same OS-assigned port.
    fn bound() -> (TcpListener, u16, Arc<AtomicUsize>) {
        let listener =
            TcpListener::bind("127.0.0.1:0").expect("binding a loopback listener must work");
        let port = listener
            .local_addr()
            .expect("the loopback address must resolve")
            .port();
        let hits = Arc::new(AtomicUsize::new(0));
        (listener, port, hits)
    }

    /// Serves `responses`, one per accepted request, then stops.
    fn serving(responses: Vec<FeedResponse>) -> Self {
        let (listener, port, hits) = Self::bound();
        Self::spawn_serving(listener, port, hits, responses, Duration::ZERO)
    }

    /// Serves `responses`, one per accepted request, holding each answer
    /// back for `delay` after the request is read — the "route is alive
    /// but slow" shape. The network deadline's budget exists to absorb a
    /// seconds-class first request (CI 46183022482's Windows cost), and
    /// the pin over this constructor reddens at the local 2 s budget,
    /// reproducing the run's failure class on the Linux tree.
    fn serving_slow(responses: Vec<FeedResponse>, delay: Duration) -> Self {
        let (listener, port, hits) = Self::bound();
        Self::spawn_serving(listener, port, hits, responses, delay)
    }

    /// Serves a manifest followed by its artifact, with the manifest's
    /// URL bound to this same listener (the real plugin download path).
    fn serving_install(artifact: &'static [u8], signature: &str) -> Self {
        let (listener, port, hits) = Self::bound();
        let artifact_endpoint = format!("http://127.0.0.1:{port}/artifact")
            .parse()
            .expect("the loopback artifact URL must parse");
        let responses = vec![
            FeedResponse::Manifest(install_manifest(&artifact_endpoint, signature)),
            FeedResponse::Artifact(artifact),
        ];
        Self::spawn_serving(listener, port, hits, responses, Duration::ZERO)
    }

    fn spawn_serving(
        listener: TcpListener,
        port: u16,
        hits: Arc<AtomicUsize>,
        responses: Vec<FeedResponse>,
        delay: Duration,
    ) -> Self {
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
                // drain before the answer is written, then hold the
                // answer back for the constructor's delay — zero for
                // the plain feeds, the slow feed's stand-in cost.
                let mut sink = [0u8; 4096];
                let _ = stream.read(&mut sink);
                std::thread::sleep(delay);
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

/// A loopback install feed whose manifest succeeds and whose artifact
/// request stalls. The server releases itself after three seconds so a
/// regression that ignores the injected timeout fails the test instead
/// of hanging the suite; normal operation uses a 500 ms budget.
struct StallingInstallFeed {
    port: u16,
    hits: Arc<AtomicUsize>,
    release: std::sync::mpsc::Sender<()>,
}

impl StallingInstallFeed {
    fn serving(signature: &str) -> Self {
        let (listener, port, hits) = LoopbackFeed::bound();
        let artifact_endpoint = format!("http://127.0.0.1:{port}/artifact")
            .parse()
            .expect("the loopback artifact URL must parse");
        let manifest =
            FeedResponse::Manifest(install_manifest(&artifact_endpoint, signature)).bytes();
        let counter = hits.clone();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => return,
            };
            counter.fetch_add(1, Ordering::SeqCst);
            let mut sink = [0u8; 4096];
            let _ = stream.read(&mut sink);
            let _ = stream.write_all(&manifest);
            let _ = stream.flush();

            let (mut stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => return,
            };
            counter.fetch_add(1, Ordering::SeqCst);
            let _ = stream.read(&mut sink);
            let _ = release_rx.recv_timeout(Duration::from_secs(3));
            let _ = stream.write_all(&FeedResponse::Artifact(SIGNED_PAYLOAD).bytes());
            let _ = stream.flush();
        });
        Self {
            port,
            hits,
            release: release_tx,
        }
    }

    fn endpoint(&self) -> tauri::Url {
        format!("http://127.0.0.1:{}/latest.json", self.port)
            .parse()
            .expect("the loopback URL must parse")
    }

    fn hits(&self) -> usize {
        self.hits.load(Ordering::SeqCst)
    }
}

impl Drop for StallingInstallFeed {
    fn drop(&mut self) {
        let _ = self.release.send(());
    }
}

/// A manifest endpoint that accepts the real plugin GET and then withholds
/// the response. The peer observes EOF when cancellation drops the request;
/// after three seconds it answers anyway, so a broken cancel fails the test
/// instead of leaving the suite parked until the plugin's longer timeout.
struct StallingCheckFeed {
    port: u16,
    hits: Arc<AtomicUsize>,
    request_seen: std::sync::mpsc::Receiver<()>,
    peer_closed: std::sync::mpsc::Receiver<()>,
}

impl StallingCheckFeed {
    fn serving() -> Self {
        let (listener, port, hits) = LoopbackFeed::bound();
        let (request_tx, request_rx) = std::sync::mpsc::channel();
        let (closed_tx, closed_rx) = std::sync::mpsc::channel();
        let counter = hits.clone();
        std::thread::spawn(move || {
            let (mut stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => return,
            };
            counter.fetch_add(1, Ordering::SeqCst);
            let mut sink = [0u8; 4096];
            let _ = stream.read(&mut sink);
            let _ = request_tx.send(());
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("the test peer's read timeout must be settable");
            let mut sink = [0u8; 1024];
            match stream.read(&mut sink) {
                Ok(0) => {
                    let _ = closed_tx.send(());
                    return;
                }
                Ok(_) => {}
                Err(_) => {}
            }
            // The fail-safe answer for a mutant that leaves the request
            // alive: the check completes, and the cancellation assertion
            // fails rather than waiting for REQUEST_TIMEOUT.
            let _ = stream.write_all(&FeedResponse::Manifest(NEWER_MANIFEST.to_owned()).bytes());
            let _ = stream.flush();
        });
        Self {
            port,
            hits,
            request_seen: request_rx,
            peer_closed: closed_rx,
        }
    }

    fn endpoint(&self) -> tauri::Url {
        format!("http://127.0.0.1:{}/latest.json", self.port)
            .parse()
            .expect("the loopback URL must parse")
    }

    fn wait_for_request(&self) {
        self.request_seen
            .recv_timeout(Duration::from_secs(2))
            .expect("the plugin must reach the stalling endpoint");
    }

    fn wait_for_peer_close(&self) {
        self.peer_closed
            .recv_timeout(Duration::from_secs(2))
            .expect("cancelling the task must drop the HTTP connection promptly");
    }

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
    app.manage(crate::updater::UpdateCancelSlot::new());
    app.manage(crate::updater::UpdateStartupState::new());
    app.manage(crate::sync::running::SyncRunning::new());
    (temp, app)
}

/// An updater whose endpoint is substituted: the app's own
/// `updater_builder()` (pre-filled from the plugin's state — the real
/// config's pubkey and endpoints) with the test's endpoint overriding
/// the configuration, and a 20 s request timeout so a hung route
/// cannot hang the battery — a black-holed route answers at the bound,
/// and a refused one answers without it, though not instantly on every
/// platform: on Windows even a refused route can pay a seconds-class
/// first-request cost (CI 46183022482, the reason the startup battery's
/// round-trip tasks wait under [`NETWORK_DEADLINE`]) — so the bound
/// stays belt-and-braces above that class.
fn substituted_updater(
    app: &tauri::App<tauri::test::MockRuntime>,
    endpoint: &tauri::Url,
) -> tauri_plugin_updater::Updater {
    substituted_updater_with_pubkey(app, endpoint, None)
}

/// The same substituted-endpoint harness, with an optional test-only
/// public-key override. T-135's signature battery uses the plugin's
/// published throwaway vector; production always keeps the configured
/// embedded key (the config pins in `config_tests.rs`).
fn substituted_updater_with_pubkey(
    app: &tauri::App<tauri::test::MockRuntime>,
    endpoint: &tauri::Url,
    pubkey: Option<&str>,
) -> tauri_plugin_updater::Updater {
    let mut builder = app
        .handle()
        .updater_builder()
        .endpoints(vec![endpoint.clone()])
        .expect("debug builds accept the http loopback endpoint")
        .timeout(Duration::from_secs(20));
    if let Some(pubkey) = pubkey {
        builder = builder.pubkey(base64::engine::general_purpose::STANDARD.encode(pubkey));
    }
    builder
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
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(NEWER_MANIFEST.to_owned())]);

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

/// A dynamic-format check manifest with caller-chosen version and
/// notes (the same shape as [`NEWER_MANIFEST`], built through serde so
/// oversized fixtures need no hand-escaped JSON). The signature value
/// is inert filler: no verification happens at check time.
fn check_manifest(version: &str, notes: &str) -> String {
    serde_json::json!({
        "version": version,
        "notes": notes,
        "pub_date": "2026-11-27T10:00:00Z",
        "url": "http://127.0.0.1/artifact",
        "signature": "dW50cnVzdGVkIGNvbW1lbnQ6IGZpbGxlciAoY2hlY2stdGltZSBvbmx5LCBULTEzNSBvd25zIHZlcmlmaWNhdGlvbikK",
    })
    .to_string()
}

#[test]
fn the_check_clamps_oversized_notes_to_the_release_notes_cap() {
    // T-628/D-622: the manifest's notes are unsigned network text with
    // no feed-side size (no verification happens at check time), so the
    // check boundary bounds them at 16,384 code points — the first
    // 16,384 code points plus the exact count of the rest, the D-115
    // device. The fixture is oversized AND multibyte AND large: a
    // byte-based cut, a silently dropped tail, or a refused check each
    // redden a different assertion below (100,000 code points in,
    // 100,000 − 16,384 = 83,616 reported trimmed).
    let (_temp, app) = check_app();
    let manifest = check_manifest("999.0.0", &"é".repeat(100_000));
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(manifest)]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("an oversized-notes manifest is still a successful check");

    assert!(answer.available, "the newer manifest must be an update");
    let expected = format!("{} (+83616 more code points)", "é".repeat(16_384));
    assert_eq!(
        answer.notes.as_deref(),
        Some(expected.as_str()),
        "oversized notes must be clamped at the cap with the trimmed \
         count named, never passed through whole and never refused"
    );
    assert_eq!(feed.hits(), 1, "exactly one request reached the feed");
}

#[test]
fn the_check_passes_notes_at_the_cap_whole() {
    // The cap is a bound, not a cut: notes of exactly 16,384 code
    // points ride whole and unmarked (D-622's off-by-one arm) — a
    // clamp that fires at-cap would corrupt a legitimate boundary-size
    // changelog section.
    let (_temp, app) = check_app();
    let notes = "a".repeat(16_384);
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(check_manifest(
        "999.0.0", &notes,
    ))]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("the check over a serving endpoint must succeed");

    assert_eq!(
        answer.notes.as_deref(),
        Some(notes.as_str()),
        "notes at exactly the cap must ride whole"
    );
}

#[test]
fn the_check_clamps_an_oversized_version_to_the_echo_cap() {
    // T-628/D-622: the announced version is display-only network text
    // too — the plugin parses it as semver, but a prerelease identifier
    // can pad it arbitrarily (here "999.0.0-" plus 100 'a's = 108 code
    // points). The boundary applies D-115's 64-code-point echo cap:
    // the first 64 code points (the 8 of "999.0.0-" plus 56 'a's) plus
    // " (+44 more code points)" (108 − 64).
    let (_temp, app) = check_app();
    let version = format!("999.0.0-{}", "a".repeat(100));
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(check_manifest(&version, "x"))]);

    let updater = substituted_updater(&app, &feed.endpoint());
    let answer = tauri::async_runtime::block_on(check_release(app.handle(), &updater))
        .expect("an oversized-version manifest is still a successful check");

    let expected = format!("999.0.0-{} (+44 more code points)", "a".repeat(56));
    assert_eq!(
        answer.version.as_deref(),
        Some(expected.as_str()),
        "an oversized version must be clamped at the echo cap with the \
         trimmed count named"
    );
}

#[test]
fn the_check_answers_up_to_date_when_the_manifest_version_is_not_newer() {
    // The card's second arm: "none". A manifest whose version is not
    // SemVer-greater is `Ok(None)` inside the plugin (the default
    // comparator), and the command's answer is the flat up-to-date
    // shape — no version, no notes, the running version for the
    // up-to-date line.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(OLDER_MANIFEST.to_owned())]);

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
        FeedResponse::Manifest(NEWER_MANIFEST.to_owned()),
        FeedResponse::Manifest(NEWER_MANIFEST.to_owned()),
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
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(NEWER_MANIFEST.to_owned())]);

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
            .map_err(|error| {
                crate::store_errors::storage_to_app_error(
                    error,
                    crate::store_errors::StorageFamily::SettingsWrites,
                )
            })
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
    // The startup path's three §10 logging edges: either missing
    // managed-state refusal and the check/construction failure all log
    // through the one facade helper. Exactly three explicit calls: the
    // commands' own `.inspect_err(logging::update_check_failed)` method
    // reference is a different spelling this needle does not match.
    assert_eq!(
        module
            .matches("logging::update_check_failed(&error);")
            .count(),
        3,
        "the startup spawn's two wiring refusals and its check failure \
         must all log through the facade (§10's every-error rule)"
    );
    // The command's own composition: the production future is
    // `live_updater` → `check_release`, now passed into the cancellable
    // task seam. The invoked command reads the real config endpoints
    // (NFR-012), so the glue stays pinned in the wiring-pin style.
    assert!(
        module.contains(
            "let updater = live_updater(&check_app)?;\n        check_release(&check_app, &updater).await"
        ),
        "update_check's future must compose the live updater with the check"
    );
    assert!(
        module.contains(
            "let updater = live_updater(&check_app)?;\n        run_startup_check(&check_app, &updater).await"
        ),
        "the production startup wrapper must compose the live updater with \
         the gated startup check (the injected test seam is not production)"
    );
}

// ---------------------------------------------------------------------------
// T-372: real check cancellation and the startup verdict's status surface
// ---------------------------------------------------------------------------

/// A deterministic completed answer for cancellation-lifecycle tests that
/// do not need a network feed. The values are the spec's up-to-date arm.
fn up_to_date_fixture(current_version: String) -> crate::updater::UpdateCheckResult {
    crate::updater::UpdateCheckResult {
        available: false,
        current_version,
        version: None,
        notes: None,
    }
}

/// Bounds every spawned-task wait so a cancellation mutant fails instead of
/// parking the suite. The deadline is test-only; production keeps the
/// plugin's request budget and the explicit cancel surface. Tasks whose
/// settle includes a real network round trip wait under the sibling
/// [`await_network_with_deadline`] instead — this budget is for the
/// local-settle waits (wiring refusals, channel-gated cancellation, the
/// post-cancel unwind).
fn await_with_deadline<F>(future: F) -> F::Output
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    let waiter = tauri::async_runtime::spawn(async move {
        tokio::time::timeout(Duration::from_secs(2), future)
            .await
            .expect("the spawned task must settle within the test deadline")
    });
    tauri::async_runtime::block_on(waiter).expect("the deadline waiter must not panic")
}

/// The deadline for spawned tasks whose settle pays a real network round
/// trip — the startup-verdict battery. CI run 46183022482 (windows-latest)
/// reddened `the_startup_failed_verdict_carries_the_logged_update_failed_
/// envelope` at the local 2 s budget: the startup task's plugin check
/// builds its reqwest client INSIDE the task (2.14.1 `updater.rs`, the
/// `ClientBuilder::new()` in `check` — the construction is not paid at
/// `updater_builder()` time), and on Windows that first-request machinery
/// — the client construction with the rustls TLS stack, the system-proxy
/// registry read (reqwest's `system-proxy` feature is enabled in this
/// build; hyper-util's matcher reads the CURRENT_USER Internet Settings
/// key), the resolver's blocking thread, the connect and its failure
/// handling — costs seconds where this Linux tree measures milliseconds.
/// The exact split among those components is not observable from the
/// Linux tree (the run's log carries no per-test timing); the
/// delayed-round-trip pin below this battery is the Linux stand-in for
/// the cost class, and the CI re-run on windows-latest is the final
/// authority. 10 s absorbs the seconds-class cost with margin while a
/// task that never settles still reddens here long before the suite's
/// own budget — the deadline stays the safety net, not the oracle.
const NETWORK_DEADLINE: Duration = Duration::from_secs(10);

/// [`await_with_deadline`] with [`NETWORK_DEADLINE`]: for spawned tasks
/// whose settle includes the plugin's real HTTP round trip. The waiter's
/// shape and its outer `the deadline waiter must not panic` message are
/// the sibling's verbatim; the inner message names the network deadline
/// so a red identifies which budget fired — the anti-hang teeth are the
/// same.
fn await_network_with_deadline<F>(future: F) -> F::Output
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    let waiter = tauri::async_runtime::spawn(async move {
        tokio::time::timeout(NETWORK_DEADLINE, future)
            .await
            .expect("the network task must settle within the network deadline")
    });
    tauri::async_runtime::block_on(waiter).expect("the deadline waiter must not panic")
}

/// Reads the public startup-status command, not the state field, so the
/// observability tests pin the same surface About will call.
fn startup_status(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> crate::updater::UpdateStartupStatus {
    tauri::async_runtime::block_on(crate::updater::update_startup_status(app.handle().clone()))
        .expect("the managed startup status must be readable")
}

/// Drives the real startup spawn over a substituted endpoint. Production's
/// wrapper differs only in how it obtains the updater; gate, cancellation,
/// status publication and logging are this shared seam.
fn spawn_startup_with(
    app: &tauri::App<tauri::test::MockRuntime>,
    updater: tauri_plugin_updater::Updater,
) -> tauri::async_runtime::JoinHandle<()> {
    let check_app = app.handle().clone();
    crate::updater::spawn_startup_check_with(app.handle().clone(), async move {
        run_startup_check(&check_app, &updater).await
    })
}

#[test]
fn a_check_without_the_cancel_slot_refuses_with_the_wiring_envelope() {
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("a plugin-less mock app must build");

    let error =
        tauri::async_runtime::block_on(crate::updater::update_check_with(app.handle(), async {
            Ok(up_to_date_fixture("0.1.0".to_owned()))
        }))
        .expect_err("a missing cancel slot must be the typed wiring refusal");

    assert_eq!(
        serde_json::to_value(error.code).expect("the code must serialize"),
        serde_json::json!("E_DB_LOCKED")
    );
    assert_eq!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("UpdateCancelSlotMissing")
    );
}

#[test]
fn a_startup_spawn_without_the_cancel_slot_publishes_the_wiring_failure() {
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("a plugin-less mock app must build");
    app.manage(crate::updater::UpdateStartupState::new());

    await_with_deadline(crate::updater::spawn_startup_check_with(
        app.handle().clone(),
        async { Ok(None) },
    ))
    .expect("the missing-slot startup branch must degrade, not panic");

    match startup_status(&app) {
        crate::updater::UpdateStartupStatus::Failed { error } => {
            assert_eq!(
                serde_json::to_value(error.code).expect("the code must serialize"),
                serde_json::json!("E_DB_LOCKED")
            );
            assert_eq!(
                error
                    .details
                    .as_ref()
                    .and_then(|details| details.os_kind.as_deref()),
                Some("UpdateCancelSlotMissing")
            );
        }
        other => panic!("the wiring failure must be observable, got: {other:?}"),
    }
}

#[test]
fn a_cancel_latched_before_task_attachment_aborts_the_task() {
    // The publication-gap contract: the task is held behind a channel, the
    // token is cancelled before its abort callback exists, and only then is
    // the callback attached and the task released. A correct attach aborts
    // it; a mutant that merely stores the callback lets the task run.
    let token = Arc::new(crate::updater::UpdateCheckToken::new_for_test());
    let ran = Arc::new(AtomicBool::new(false));
    let task_ran = Arc::clone(&ran);
    let (release_tx, mut release_rx) = tokio::sync::mpsc::channel::<()>(1);
    let handle = tauri::async_runtime::spawn(async move {
        let _ = release_rx.recv().await;
        task_ran.store(true, Ordering::SeqCst);
    });

    token.cancel_for_test();
    token.attach_for_test(&handle);
    // The synchronized release gate (the D-361 ruling): hold the release
    // until the abort has VISIBLY completed — the runtime finished dropping
    // the aborted task (`is_finished`). The commit always ends in a drop,
    // deterministically: a commit landing on an idle task stays in (or
    // enters) the run queue and is dropped at the next pop; a commit landing
    // on an in-flight poll defers to that poll's end (tokio's cooperative
    // cancellation), but the gated future can only park at its `recv` — the
    // release permit does not exist yet — so the poll ends `Pending`, the
    // poll-end check observes the cancellation, and the drop happens. This
    // closes the race that reddened CI run 46504909034 from both sides: the
    // `Closed(..)` panic (the abort's drop winning the race against the old
    // unconditional `.expect` on the release send) and the join-`Ok` red
    // (a zero-yield future completing its in-flight poll `Ready` after the
    // permit raced in, which finishes the task with the cancel bit ignored —
    // tokio's documented cooperative semantics, not a code defect). Waiting
    // replaces that wall-clock luck with an observed fact; the deadline is
    // the safety net, never the oracle (the D-278 posture) — a correct
    // attach settles in milliseconds, while a mutant that fails to abort
    // never settles and reddens HERE, before the release could even arm the
    // gate for it.
    let drop_deadline = Instant::now() + Duration::from_secs(2);
    while !handle.inner().is_finished() {
        assert!(
            Instant::now() < drop_deadline,
            "the pre-attachment cancel must complete within the 2 s gate (is_finished stayed false)"
        );
        std::thread::sleep(Duration::from_micros(50));
    }

    // By `is_finished` the receiver has died with the aborted future, so the
    // release send observes `Closed` — the abort-won outcome, accepted as
    // such. The release stays as the whole-outcome match so the gate it arms
    // remains honest if the synchronization above is ever relaxed: `Ok`
    // leaves the no-abort mutant catchable (the task passes `recv`, sets the
    // flag and reddens below); a full one-slot buffer on the first send is
    // unreachable — a broken premise, not a tolerated outcome.
    match release_tx.try_send(()) {
        Ok(()) | Err(tokio::sync::mpsc::error::TrySendError::Closed(())) => {}
        Err(tokio::sync::mpsc::error::TrySendError::Full(())) => {
            panic!("the one-slot release gate must be empty before the release")
        }
    }

    assert!(
        await_with_deadline(handle).is_err(),
        "the pre-attachment cancel must abort the spawned task"
    );
    assert!(
        !ran.load(Ordering::SeqCst),
        "an aborted task must never pass its gate"
    );
}

#[test]
fn cancelling_a_running_check_aborts_the_http_request_not_only_the_answer() {
    // UPD-001's literal promise: the peer sees EOF and the command answers
    // `cancelled` while the manifest is still withheld. A mutant that only
    // abandons the answer leaves the GET alive for the server's three-second
    // fail-safe and answers `completed`, so this test has teeth without
    // waiting for the production 30-second timeout.
    let (_temp, app) = check_app();
    let feed = StallingCheckFeed::serving();
    let updater = substituted_updater(&app, &feed.endpoint());
    let task_app = app.handle().clone();
    let check_app = task_app.clone();
    let task = tauri::async_runtime::spawn(async move {
        crate::updater::update_check_with(&task_app, async move {
            check_release(&check_app, &updater).await
        })
        .await
    });

    feed.wait_for_request();
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::NotStarted,
        "an on-demand check must not invent a startup verdict"
    );
    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("cancelling a live check must be the idempotent Ok(()) command");
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::NotStarted,
        "cancelling an on-demand check must not invent a startup cancellation"
    );

    let outcome = await_with_deadline(task).expect("the check task must not panic");
    assert_eq!(
        outcome.expect("cancellation is an outcome, not E_UPDATE_FAILED"),
        crate::updater::UpdateCheckOutcome::Cancelled
    );
    feed.wait_for_peer_close();
    assert_eq!(feed.hits(), 1, "cancellation must not retry the manifest");
    assert_eq!(
        app.state::<crate::updater::UpdateCancelSlot>().len(),
        0,
        "the cancelled check must unpublish its token"
    );
}

#[test]
fn update_cancel_is_a_noop_when_idle_and_a_cancelled_check_can_be_re_armed() {
    let (_temp, app) = check_app();
    let slot = app.state::<crate::updater::UpdateCancelSlot>();

    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("an idle cancel is the scan_cancel-style no-op");
    assert_eq!(slot.len(), 0);
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::NotStarted,
        "an idle cancel must not change the startup state"
    );

    for expected in ["0.1.0", "0.1.0"] {
        let task_app = app.handle().clone();
        let current = expected.to_owned();
        let outcome = tauri::async_runtime::block_on(crate::updater::update_check_with(
            &task_app,
            async move { Ok(up_to_date_fixture(current)) },
        ))
        .expect("a fresh check must be admitted after the previous exit");

        match outcome {
            crate::updater::UpdateCheckOutcome::Completed { result } => {
                assert_eq!(result, up_to_date_fixture(expected.to_owned()));
            }
            crate::updater::UpdateCheckOutcome::Cancelled => {
                panic!("an idle cancel must not latch a later check")
            }
        }
        assert_eq!(slot.len(), 0, "every completed check clears its token");
        tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
            .expect("a stale close after completion must also be a no-op");
        assert_eq!(
            startup_status(&app),
            crate::updater::UpdateStartupStatus::NotStarted,
            "a stale close must not change the startup state"
        );
    }

    // A LIVE cancellation (not only completion) must release the slot for
    // the next check. The pending future is deliberately never released;
    // only the backend abort can settle it.
    let (started_tx, mut started_rx) = tokio::sync::mpsc::channel::<()>(1);
    let (_release_tx, mut release_rx) = tokio::sync::mpsc::channel::<()>(1);
    let task_app = app.handle().clone();
    let pending = tauri::async_runtime::spawn(async move {
        crate::updater::update_check_with(&task_app, async move {
            started_tx
                .send(())
                .await
                .expect("the pending check's start witness must be received");
            release_rx
                .recv()
                .await
                .expect("the pending check stays live until cancelled");
            Ok(up_to_date_fixture("0.1.0".to_owned()))
        })
        .await
    });
    tauri::async_runtime::block_on(started_rx.recv()).expect("the pending check must start");
    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("a live cancel must settle the pending check");
    assert_eq!(
        await_with_deadline(pending).expect("the cancelled task must not panic"),
        Ok(crate::updater::UpdateCheckOutcome::Cancelled)
    );
    assert_eq!(slot.len(), 0);
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::NotStarted
    );
    let task_app = app.handle().clone();
    let re_armed =
        tauri::async_runtime::block_on(crate::updater::update_check_with(&task_app, async move {
            Ok(up_to_date_fixture("0.1.0".to_owned()))
        }))
        .expect("a new check must start after a live cancellation");
    assert!(matches!(
        re_armed,
        crate::updater::UpdateCheckOutcome::Completed { .. }
    ));
}

#[test]
fn one_cancel_stops_every_overlapping_check_without_a_second_start_refusal() {
    // Startup and About may overlap. The slot is a set of live tokens, not a
    // one-run mutex: both checks start, one close cancels both, and no
    // invented E_SYNC_RUNNING refusal changes the existing check contract.
    let (_temp, app) = check_app();
    let (started_one_tx, mut started_one_rx) = tokio::sync::mpsc::channel::<()>(1);
    let (started_two_tx, mut started_two_rx) = tokio::sync::mpsc::channel::<()>(1);
    let (_release_one_tx, mut release_one_rx) = tokio::sync::mpsc::channel::<()>(1);
    let (_release_two_tx, mut release_two_rx) = tokio::sync::mpsc::channel::<()>(1);
    let app_one = app.handle().clone();
    let app_two = app.handle().clone();
    let one = tauri::async_runtime::spawn(async move {
        crate::updater::update_check_with(&app_one, async move {
            started_one_tx
                .send(())
                .await
                .expect("the first start witness must be received");
            release_one_rx
                .recv()
                .await
                .expect("the first check stays pending until cancelled");
            Ok(up_to_date_fixture("0.1.0".to_owned()))
        })
        .await
    });
    let two = tauri::async_runtime::spawn(async move {
        crate::updater::update_check_with(&app_two, async move {
            started_two_tx
                .send(())
                .await
                .expect("the second start witness must be received");
            release_two_rx
                .recv()
                .await
                .expect("the second check stays pending until cancelled");
            Ok(up_to_date_fixture("0.1.0".to_owned()))
        })
        .await
    });

    tauri::async_runtime::block_on(started_one_rx.recv()).expect("the first check must start");
    tauri::async_runtime::block_on(started_two_rx.recv())
        .expect("the second check must start alongside it");
    assert_eq!(app.state::<crate::updater::UpdateCancelSlot>().len(), 2);
    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("one close cancels the whole live check set");

    for task in [one, two] {
        let outcome = await_with_deadline(task).expect("a cancelled task must not panic");
        assert_eq!(
            outcome.expect("cancellation is not an error envelope"),
            crate::updater::UpdateCheckOutcome::Cancelled
        );
    }
    assert_eq!(app.state::<crate::updater::UpdateCancelSlot>().len(), 0);
}

#[test]
fn update_cancel_does_not_abort_a_confirmed_signed_install() {
    // D-245's install is a separate sync-gated protocol. A close that
    // cancels checks must not register or abort its re-check/download.
    let (_temp, app) = check_app();
    let feed = StallingInstallFeed::serving(SIGNED_SIGNATURE);
    let updater = substituted_updater_with_pubkey(&app, &feed.endpoint(), Some(SIGNED_PUBLIC_KEY));
    let installed = Arc::new(AtomicUsize::new(0));
    let installer = Arc::clone(&installed);
    let app_for_install = app.handle().clone();
    let task = tauri::async_runtime::spawn(async move {
        crate::updater::update_install_with(&app_for_install, Some(true), || {
            install_release_with(&updater, move |_, bytes| {
                assert_eq!(bytes, SIGNED_PAYLOAD);
                installer.fetch_add(1, Ordering::SeqCst);
                Ok::<(), tauri_plugin_updater::Error>(())
            })
        })
        .await
    });

    let deadline = Instant::now() + Duration::from_secs(2);
    while feed.hits() < 2 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        feed.hits(),
        2,
        "the confirmed install must reach its artifact"
    );
    assert_eq!(
        app.state::<crate::updater::UpdateCancelSlot>().len(),
        0,
        "a confirmed install must never enter the check-cancel slot"
    );
    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("an idle check-cancel must remain a no-op during install");
    assert_eq!(app.state::<crate::updater::UpdateCancelSlot>().len(), 0);
    feed.release
        .send(())
        .expect("the stalled artifact must be released");

    let outcome = await_with_deadline(task).expect("the install task must not be aborted");
    assert_eq!(
        outcome.expect("the verified install must succeed"),
        UpdateInstallOutcome::Installed
    );
    assert_eq!(installed.load(Ordering::SeqCst), 1);
}

#[test]
fn the_startup_available_verdict_is_readable_without_another_request() {
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(NEWER_MANIFEST.to_owned())]);
    let updater = substituted_updater(&app, &feed.endpoint());

    await_network_with_deadline(spawn_startup_with(&app, updater))
        .expect("the startup task must finish normally");

    match startup_status(&app) {
        crate::updater::UpdateStartupStatus::Completed { result } => {
            assert!(result.available);
            assert_eq!(result.version.as_deref(), Some("999.0.0"));
            assert_eq!(
                result.notes.as_deref(),
                Some("## Changed\n- the changelog text")
            );
        }
        other => panic!("the startup verdict must be completed, got: {other:?}"),
    }
    assert_eq!(
        feed.hits(),
        1,
        "reading the status must not re-ask the feed"
    );
    let before = feed.hits();
    let _ = startup_status(&app);
    assert_eq!(feed.hits(), before, "every status read is network-free");
}

#[test]
fn the_startup_up_to_date_verdict_is_readable_without_another_request() {
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(OLDER_MANIFEST.to_owned())]);
    let updater = substituted_updater(&app, &feed.endpoint());

    await_network_with_deadline(spawn_startup_with(&app, updater))
        .expect("the startup task must finish normally");

    match startup_status(&app) {
        crate::updater::UpdateStartupStatus::Completed { result } => {
            expect_up_to_date(&result, &app.package_info().version.to_string());
        }
        other => panic!("the startup verdict must be completed, got: {other:?}"),
    }
    assert_eq!(feed.hits(), 1);
}

#[test]
fn the_startup_disabled_gate_has_its_own_observable_state() {
    let (temp, app) = check_app();
    tauri::async_runtime::block_on(app.state::<crate::db::Db>().inner().clone().run(
        |transaction| {
            eunomia_store::settings::set(
                transaction,
                SettingKey::UpdateCheckOnStart,
                SettingValue::Bool(false),
            )
            .map_err(|error| {
                crate::store_errors::storage_to_app_error(
                    error,
                    crate::store_errors::StorageFamily::SettingsWrites,
                )
            })
        },
    ))
    .expect("storing the off setting must work");
    let updater = substituted_updater(&app, &dead_endpoint());

    await_with_deadline(spawn_startup_with(&app, updater))
        .expect("a disabled startup check is not a task failure");

    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::Disabled
    );
    drop(temp);
}

#[test]
fn the_startup_failed_verdict_carries_the_logged_update_failed_envelope() {
    let (_temp, app) = check_app();
    let updater = substituted_updater(&app, &dead_endpoint());

    // The round-trip budget: this task's refused connect paid a
    // seconds-class first-request cost on windows-latest (run
    // 46183022482) — the local 2 s waiter reddened before the task
    // settled. The network deadline keeps the anti-hang teeth and
    // absorbs the class; the pin below drives the same shape on the
    // Linux tree.
    await_network_with_deadline(spawn_startup_with(&app, updater))
        .expect("the startup task degrades to a status instead of panicking");

    match startup_status(&app) {
        crate::updater::UpdateStartupStatus::Failed { error } => {
            assert_eq!(
                serde_json::to_value(error.code).expect("the code must serialize"),
                serde_json::json!("E_UPDATE_FAILED")
            );
            assert_eq!(error.message_key, "errors.update_failed");
            assert!(error.params.is_empty());
            assert_eq!(
                error
                    .details
                    .as_ref()
                    .and_then(|details| details.os_kind.as_deref()),
                Some("UpdaterError")
            );
        }
        other => panic!("the failed startup verdict must be observable, got: {other:?}"),
    }
}

#[test]
fn the_network_deadline_absorbs_a_seconds_class_round_trip() {
    // The network budget's own pin: a startup task's first request may
    // legitimately cost seconds (CI 46183022482, windows-latest — the
    // failed-verdict task exceeded the 2 s local budget there while its
    // fast-route twins passed), so a seconds-class round trip must
    // settle inside [`NETWORK_DEADLINE`]. The feed holds its answer for
    // 3 s — the Linux-reproducible stand-in for the Windows
    // first-request cost class: at the 2 s `await_with_deadline`
    // budget this test reddens (the run's failure reproduced on this
    // tree), and a budget lowered back toward the cost class reddens
    // it again. The waiter's teeth are untouched — a task that never
    // settles still reddens here, at the network budget.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving_slow(
        vec![FeedResponse::Manifest(OLDER_MANIFEST.to_owned())],
        Duration::from_secs(3),
    );
    let updater = substituted_updater(&app, &feed.endpoint());

    await_network_with_deadline(spawn_startup_with(&app, updater))
        .expect("the slow-route startup task must still settle");

    // hits counts ACCEPTED connections and the feed queues exactly one
    // response, so 1 pins that the round trip really reached the feed —
    // the delay was paid inside the settled task — while observing
    // nothing about retries (a retry during the hold would sit in the
    // accept backlog and be reset at the listener's drop; observing it
    // would take a second queued response — recorded with D-271's
    // review).
    assert_eq!(
        feed.hits(),
        1,
        "the held-back answer was served to exactly the one request the \
         feed queued — the delay was paid inside the settled task"
    );
    match startup_status(&app) {
        crate::updater::UpdateStartupStatus::Completed { result } => {
            expect_up_to_date(&result, &app.package_info().version.to_string());
        }
        other => panic!("the slow route must still complete, got: {other:?}"),
    }
}

#[test]
fn cancelling_the_startup_check_publishes_cancelled_and_closes_the_connection() {
    let (_temp, app) = check_app();
    let feed = StallingCheckFeed::serving();
    let updater = substituted_updater(&app, &feed.endpoint());
    let task = spawn_startup_with(&app, updater);

    feed.wait_for_request();
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::Checking
    );
    tauri::async_runtime::block_on(crate::updater::update_cancel(app.handle().clone()))
        .expect("the startup token is cancellable through the same command");
    assert_eq!(
        startup_status(&app),
        crate::updater::UpdateStartupStatus::Cancelled
    );
    let _ = await_with_deadline(task);
    feed.wait_for_peer_close();
    assert_eq!(app.state::<crate::updater::UpdateCancelSlot>().len(), 0);
}

#[test]
fn the_check_outcome_serializes_completed_and_cancelled_without_an_error_code() {
    let result = up_to_date_fixture("0.1.0".to_owned());
    let completed = crate::updater::UpdateCheckOutcome::Completed { result };
    assert_eq!(
        serde_json::to_value(&completed).expect("the completed outcome must serialize"),
        serde_json::json!({
            "outcome": "completed",
            "result": {
                "available": false,
                "current_version": "0.1.0",
                "version": null,
                "notes": null
            }
        })
    );
    let back: crate::updater::UpdateCheckOutcome =
        serde_json::from_value(serde_json::to_value(&completed).unwrap())
            .expect("the completed outcome must round-trip");
    assert_eq!(back, completed);
    assert_eq!(
        serde_json::to_value(crate::updater::UpdateCheckOutcome::Cancelled).unwrap(),
        serde_json::json!({ "outcome": "cancelled" })
    );
}

#[test]
fn the_startup_status_serializes_its_closed_state_vocabulary() {
    use crate::errors::{ErrorCode, ErrorDetails};
    use crate::updater::UpdateStartupStatus as Status;

    let result = up_to_date_fixture("0.1.0".to_owned());
    let mut error = crate::errors::AppError::new(ErrorCode::UpdateFailed);
    error.details = Some(ErrorDetails {
        os_code: None,
        os_kind: Some("UpdaterError".to_owned()),
        os_message: Some("fixture diagnostic".to_owned()),
    });
    let cases = [
        (
            Status::NotStarted,
            serde_json::json!({ "status": "notStarted" }),
        ),
        (
            Status::Checking,
            serde_json::json!({ "status": "checking" }),
        ),
        (
            Status::Disabled,
            serde_json::json!({ "status": "disabled" }),
        ),
        (
            Status::Cancelled,
            serde_json::json!({ "status": "cancelled" }),
        ),
        (
            Status::Completed { result },
            serde_json::json!({
                "status": "completed",
                "result": {
                    "available": false,
                    "current_version": "0.1.0",
                    "version": null,
                    "notes": null
                }
            }),
        ),
        (
            Status::Failed { error },
            serde_json::json!({
                "status": "failed",
                "error": {
                    "code": "E_UPDATE_FAILED",
                    "message_key": "errors.update_failed",
                    "params": {},
                    "details": {
                        "os_code": null,
                        "os_kind": "UpdaterError",
                        "os_message": "fixture diagnostic"
                    }
                }
            }),
        ),
    ];
    for (status, expected) in cases {
        let wire = serde_json::to_value(&status).expect("a status must serialize");
        assert_eq!(wire, expected, "the startup status wire literal drifted");
        let back: Status = serde_json::from_value(wire).expect("a status must round-trip");
        assert_eq!(back, status);
    }
    assert_eq!(ErrorCode::UpdateFailed.as_str(), "E_UPDATE_FAILED");
}

// ---------------------------------------------------------------------------
// T-135: confirmation/install outcomes and the signed artifact battery
// ---------------------------------------------------------------------------

/// Builds one real plugin `Update` from the loopback manifest and the
/// published signature vector. The app and temp root stay alive for the
/// returned update's runtime context; the feed owns the artifact reply.
fn install_update_fixture(
    artifact: &'static [u8],
    signature: &str,
) -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    LoopbackFeed,
    tauri_plugin_updater::Update,
) {
    let (temp, app) = check_app();
    let feed = LoopbackFeed::serving_install(artifact, signature);
    let updater = substituted_updater_with_pubkey(&app, &feed.endpoint(), Some(SIGNED_PUBLIC_KEY));
    let update = tauri::async_runtime::block_on(updater.check())
        .expect("the signed loopback manifest must parse")
        .expect("version 2.0.0 must be newer than the test app");
    (temp, app, feed, update)
}

/// The §10 envelope every install-side plugin failure must carry. The
/// exact dependency wording is intentionally not pinned; the stable
/// contract is the code, default locale key, empty params and class.
fn expect_update_failed(error: crate::errors::AppError) {
    assert_eq!(
        serde_json::to_value(error.code).expect("the code must serialize"),
        serde_json::json!("E_UPDATE_FAILED"),
        "an install failure is the §10 update-failed code"
    );
    assert_eq!(error.message_key, "errors.update_failed");
    assert!(error.params.is_empty(), "the §10 row names no where/field");
    let details = error
        .details
        .as_ref()
        .expect("the plugin diagnostic must ride details");
    assert_eq!(details.os_code, None);
    assert_eq!(details.os_kind.as_deref(), Some("UpdaterError"));
    assert!(
        details
            .os_message
            .as_deref()
            .is_some_and(|message| !message.is_empty()),
        "the plugin's diagnostic must be present, got: {details:?}"
    );
}

#[test]
fn the_install_outcome_serializes_with_its_house_discriminator() {
    // §7.10's typed command answer, pinned to literals from D-245's
    // contract — not to values computed by the serializer under test.
    for (outcome, literal) in [
        (UpdateInstallOutcome::NeedsConfirmation, "needsConfirmation"),
        (UpdateInstallOutcome::Installed, "installed"),
        (UpdateInstallOutcome::UpToDate, "upToDate"),
    ] {
        let wire = serde_json::to_value(outcome).expect("the outcome must serialize");
        assert_eq!(
            wire,
            serde_json::json!({ "outcome": literal }),
            "the install outcome's wire discriminator is a stable contract"
        );
        let back: UpdateInstallOutcome =
            serde_json::from_value(wire).expect("the outcome must deserialize");
        assert_eq!(back, outcome, "the install outcome must round-trip");
    }
}

#[test]
fn a_valid_signature_delivers_verified_bytes_to_the_installer() {
    // The positive control for the signature battery: the plugin's real
    // HTTP download and minisign verification accept the published
    // vector, and the installer witness sees exactly those verified
    // bytes. No OS installer runs.
    let (_temp, _app, feed, update) = install_update_fixture(SIGNED_PAYLOAD, SIGNED_SIGNATURE);
    let installed = Arc::new(std::sync::Mutex::new(Vec::new()));
    let witness_installed = Arc::clone(&installed);

    let result = tauri::async_runtime::block_on(install_update_with(
        update,
        TEST_ARTIFACT_TIMEOUT,
        move |_, bytes| {
            witness_installed
                .lock()
                .expect("the witness byte buffer must not be poisoned")
                .extend_from_slice(bytes);
            Ok(())
        },
    ));

    assert!(result.is_ok(), "the valid signed artifact must install");
    assert_eq!(
        *installed
            .lock()
            .expect("the witness byte buffer must not be poisoned"),
        SIGNED_PAYLOAD,
        "the installer gets the verified bytes"
    );
    assert_eq!(
        feed.hits(),
        2,
        "one manifest request and one artifact request"
    );
}

#[test]
fn the_artifact_timeout_bounds_a_stalled_download_and_skips_the_installer() {
    // Round-1 P2: the manifest's 30 s budget is wrong for an artifact,
    // but the artifact still needs a finite TOTAL request deadline. A
    // short injected budget must interrupt a server that accepted the
    // GET and stalled; the installer witness stays at zero. The server's
    // three-second self-release keeps a timeout-ignoring mutant bounded.
    let (_temp, app) = check_app();
    let feed = StallingInstallFeed::serving(SIGNED_SIGNATURE);
    let updater = substituted_updater_with_pubkey(&app, &feed.endpoint(), Some(SIGNED_PUBLIC_KEY));
    let update = tauri::async_runtime::block_on(updater.check())
        .expect("the manifest must parse")
        .expect("the manifest must announce an update");
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);
    let started = Instant::now();

    let error = tauri::async_runtime::block_on(install_update_with(
        update,
        Duration::from_millis(500),
        move |_, _| {
            witness_calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        },
    ))
    .expect_err("a stalled artifact request must hit the injected timeout");

    assert!(
        started.elapsed() < Duration::from_secs(2),
        "the injected timeout, not the server's three-second fallback, must end the request"
    );
    expect_update_failed(error);
    assert_eq!(
        install_calls.load(Ordering::SeqCst),
        0,
        "a timed-out download never reaches the installer"
    );
    assert_eq!(
        feed.hits(),
        2,
        "the manifest and stalled artifact were both requested"
    );
}

#[test]
fn a_confirmed_release_install_reports_installed_after_verified_bytes() {
    // Round-1 P3: drive the WHOLE production composition — fresh check,
    // bounded verified download, installer boundary and Installed result
    // — with only the irreversible OS effect replaced by a witness.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving_install(SIGNED_PAYLOAD, SIGNED_SIGNATURE);
    let updater = substituted_updater_with_pubkey(&app, &feed.endpoint(), Some(SIGNED_PUBLIC_KEY));
    let installed = Arc::new(std::sync::Mutex::new(Vec::new()));
    let witness_installed = Arc::clone(&installed);

    let outcome =
        tauri::async_runtime::block_on(install_release_with(&updater, move |_, bytes| {
            witness_installed
                .lock()
                .expect("the witness byte buffer must not be poisoned")
                .extend_from_slice(bytes);
            Ok(())
        }))
        .expect("the valid signed release must install");

    assert_eq!(outcome, UpdateInstallOutcome::Installed);
    assert_eq!(
        *installed
            .lock()
            .expect("the witness byte buffer must not be poisoned"),
        SIGNED_PAYLOAD,
        "the witness gets the verified artifact"
    );
    assert_eq!(feed.hits(), 2, "one re-check and one artifact request");
}

#[test]
fn a_tampered_artifact_is_rejected_before_the_installer_runs() {
    // The card's invalid-signature criterion with a STRONG oracle: a
    // valid signature for `test` cannot authenticate `tampered`. The
    // real plugin verifier refuses it; the installer witness must stay
    // at zero, and the command-facing seam answers E_UPDATE_FAILED.
    let (_temp, _app, feed, update) = install_update_fixture(b"tampered", SIGNED_SIGNATURE);
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);

    let error = tauri::async_runtime::block_on(install_update_with(
        update,
        TEST_ARTIFACT_TIMEOUT,
        move |_, _| {
            witness_calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        },
    ))
    .expect_err("a valid signature for other bytes must reject the artifact");

    expect_update_failed(error);
    assert_eq!(
        install_calls.load(Ordering::SeqCst),
        0,
        "unverified bytes never reach the installer"
    );
    assert_eq!(
        feed.hits(),
        2,
        "the artifact was fetched before verification"
    );
}

#[test]
fn a_malformed_signature_is_rejected_before_the_installer_runs() {
    // The other invalid-signature boundary: base64 is well-formed but
    // the decoded text is not a minisign signature. Verification still
    // happens after the fetch, and the installer is likewise untouched.
    let (_temp, _app, feed, update) = install_update_fixture(SIGNED_PAYLOAD, "invalid signature");
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);

    let error = tauri::async_runtime::block_on(install_update_with(
        update,
        TEST_ARTIFACT_TIMEOUT,
        move |_, _| {
            witness_calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        },
    ))
    .expect_err("malformed minisign text must be refused");

    expect_update_failed(error);
    assert_eq!(install_calls.load(Ordering::SeqCst), 0);
    assert_eq!(feed.hits(), 2);
}

#[test]
fn a_dead_artifact_endpoint_fails_without_invoking_the_installer() {
    // The no-network install arm: the manifest is reachable, its
    // artifact URL is a verified dead port, and the same §10 envelope
    // answers. The witness proves download failure short-circuits the
    // side effect.
    let (_temp, app) = check_app();
    let artifact_endpoint = dead_endpoint();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest(install_manifest(
        &artifact_endpoint,
        SIGNED_SIGNATURE,
    ))]);
    let updater = substituted_updater_with_pubkey(&app, &feed.endpoint(), Some(SIGNED_PUBLIC_KEY));
    let update = tauri::async_runtime::block_on(updater.check())
        .expect("the manifest must parse")
        .expect("the manifest must announce an update");
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);

    let error = tauri::async_runtime::block_on(install_update_with(
        update,
        TEST_ARTIFACT_TIMEOUT,
        move |_, _| {
            witness_calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        },
    ))
    .expect_err("a refused artifact connection must fail the install");

    expect_update_failed(error);
    assert_eq!(install_calls.load(Ordering::SeqCst), 0);
    assert_eq!(feed.hits(), 1, "only the manifest request reached the feed");
}

#[test]
fn an_installer_failure_uses_the_update_failed_envelope_after_verification() {
    // The platform-installer error arm: verified bytes reach the
    // witness, its typed plugin failure maps to the same §10 envelope,
    // and nothing is swallowed. This is the production `Update::install`
    // error shape without replacing the executable.
    let (_temp, _app, feed, update) = install_update_fixture(SIGNED_PAYLOAD, SIGNED_SIGNATURE);
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);

    let error = tauri::async_runtime::block_on(install_update_with(
        update,
        TEST_ARTIFACT_TIMEOUT,
        move |_, bytes| {
            witness_calls.fetch_add(1, Ordering::SeqCst);
            assert_eq!(bytes, SIGNED_PAYLOAD, "the installer sees verified bytes");
            Err(tauri_plugin_updater::Error::Network(
                "installer refused the verified artifact".to_owned(),
            ))
        },
    ))
    .expect_err("the installer failure must be returned");

    expect_update_failed(error);
    assert_eq!(install_calls.load(Ordering::SeqCst), 1);
    assert_eq!(feed.hits(), 2);
}

#[test]
fn a_confirmed_install_that_finds_no_update_reports_up_to_date() {
    // The stale-card arm: after confirmation the stable feed says 204,
    // so the command's honest answer is UpToDate, never Installed. One
    // manifest request and no artifact request is the observable.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::NoContent]);
    let updater = substituted_updater(&app, &feed.endpoint());

    let outcome = tauri::async_runtime::block_on(install_release(&updater))
        .expect("a no-content feed is a successful no-update answer");

    assert_eq!(outcome, UpdateInstallOutcome::UpToDate);
    assert_eq!(feed.hits(), 1);
}

#[test]
fn a_malformed_install_manifest_uses_the_update_failed_envelope() {
    // The malformed remote-input boundary: the post-confirmation check
    // must map parse failure to E_UPDATE_FAILED and never reach an
    // installer. The body is a spec-independent malformed JSON vector.
    let (_temp, app) = check_app();
    let feed = LoopbackFeed::serving(vec![FeedResponse::Manifest("{".to_owned())]);
    let updater = substituted_updater(&app, &feed.endpoint());

    let error = tauri::async_runtime::block_on(install_release(&updater))
        .expect_err("malformed manifest JSON must fail the install");

    expect_update_failed(error);
    assert_eq!(feed.hits(), 1);
}

#[test]
fn the_install_command_wires_the_gate_confirmation_timeout_and_installer() {
    // Wiring pins for the production adapter that cannot run without a
    // real OS installer. The behavioral halves live above: IPC pins the
    // gate/confirmation, loopback tests pin the complete Installed glue,
    // verification ordering and the injected artifact timeout.
    let module = crate::config_tests::strip_comments(include_str!("updater.rs"));
    assert!(
        module.contains(
            "reject_during_sync(app)?;\n    if confirmed != Some(true) {\n        return Ok(UpdateInstallOutcome::NeedsConfirmation);"
        ),
        "the sync gate must be first and unconfirmed installs must stop \
         before plugin construction or network I/O"
    );
    assert!(
        module.contains("update.timeout = Some(timeout);"),
        "plugin 2.14.1 drops the builder timeout from its returned Update; \
         the artifact download must set the injected bound explicitly"
    );
    assert!(
        module.contains("install_update_with(update, ARTIFACT_TIMEOUT, install).await?"),
        "the complete install seam must use the separate artifact budget, \
         not the manifest's 30-second request budget"
    );
    assert!(
        module
            .contains("install_release_with(updater, |update, bytes| update.install(bytes)).await"),
        "production must pass the plugin's verifying installer to the \
         complete release seam"
    );
    assert!(
        module.contains(".inspect_err(logging::update_install_failed)"),
        "every update_install failure must cross the one logging facade edge"
    );
    // The install hop's region pin (the db_tests.rs D-034 source-pin
    // form, the commands.rs region shape): the install seam itself —
    // not merely somewhere in the module — must route through
    // `tauri::async_runtime::spawn_blocking` exactly once, so a true
    // revert to the inline install reddens at 0 while an unrelated
    // second hop elsewhere in updater.rs does not false-red this pin.
    let start = module
        .find("async fn install_update_with")
        .expect("the install seam must exist");
    let end = module[start..]
        .find("async fn install_release_with")
        .expect("the release composition must follow the install seam")
        + start;
    let region = &module[start..end];
    assert_eq!(
        region.matches("async_runtime::spawn_blocking(").count(),
        1,
        "the install seam must run the platform install on the \
         blocking pool exactly once (SYS-001, T-627): the installer is \
         blocking work of unbounded duration — the deb path waits out a \
         pkexec/zenity/sudo privilege dialog — never an async worker"
    );
}

#[test]
fn a_parked_install_keeps_scheduling_live_and_completes_on_release() {
    // T-627's dialog scenario in its deterministic form — a FAKE open
    // dialog: the installer witness signals its entry and then parks on
    // a channel until the test releases it. The rendezvous is the
    // whole oracle (no timings): while the install sits parked, an
    // async round trip through a spawned relay task must complete, and
    // the release lets the install finish with its witness run once.
    // The name is the SURVIVABILITY claim this oracle can actually
    // see: a wedged runtime would hang the rendezvous, never silently
    // pass. What it cannot distinguish — an inline install parked on a
    // spare async worker also leaves other workers schedulable — is
    // the D-558 oracle boundary, and the mechanism half (which pool
    // the witness runs on) is the source pin above.
    let (_temp, _app, _feed, update) = install_update_fixture(SIGNED_PAYLOAD, SIGNED_SIGNATURE);
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let install_calls = Arc::new(AtomicUsize::new(0));
    let witness_calls = Arc::clone(&install_calls);
    let witness = move |_: &tauri_plugin_updater::Update,
                        bytes: &[u8]|
          -> Result<(), tauri_plugin_updater::Error> {
        witness_calls.fetch_add(1, Ordering::SeqCst);
        assert_eq!(
            bytes, SIGNED_PAYLOAD,
            "the parked witness must see the verified bytes"
        );
        entered_tx
            .send(())
            .expect("the test must still be waiting for the entry signal");
        release_rx
            .recv()
            .expect("the test must release the parked install");
        Ok(())
    };

    let installed =
        tauri::async_runtime::spawn(install_update_with(update, TEST_ARTIFACT_TIMEOUT, witness));
    entered_rx
        .recv()
        .expect("the witness must reach the install seam");
    assert_eq!(
        install_calls.load(Ordering::SeqCst),
        1,
        "the witness must have entered the install seam exactly once"
    );

    // While parked: the ping/pong round trip (the db_tests.rs probe
    // shape) — the relay task must be schedulable while the install
    // holds its dialog open.
    let (ping_sender, mut ping_receiver) = tauri::async_runtime::channel::<()>(1);
    let (pong_sender, mut pong_receiver) = tauri::async_runtime::channel::<()>(1);
    tauri::async_runtime::spawn(async move {
        ping_receiver
            .recv()
            .await
            .expect("the probe ping must be deliverable while the install is parked");
        pong_sender
            .send(())
            .await
            .expect("the probe pong must be sendable while the install is parked");
    });
    tauri::async_runtime::block_on(async {
        ping_sender
            .send(())
            .await
            .expect("the probe ping must be deliverable while the install is parked");
        pong_receiver
            .recv()
            .await
            .expect("the probe pong must arrive while the install is parked");
    });

    // Release the dialog; the install completes with its witness run
    // exactly once.
    release_tx
        .send(())
        .expect("the parked witness must take the release");
    let result =
        tauri::async_runtime::block_on(installed).expect("the install task must not panic");
    assert!(
        result.is_ok(),
        "the released install must complete: {result:?}"
    );
    assert_eq!(
        install_calls.load(Ordering::SeqCst),
        1,
        "the witness must run exactly once across the parked install"
    );
}
