//! Configuration acceptance tests for the bundle identifier, the crate
//! authors (spec 5.5, REL-004), and the main window geometry (UI-001).
//!
//! The data directory (`app_local_data_dir()`, spec 5.5) is derived by
//! Tauri as `<local_data_dir>/<bundle identifier>` on every OS, so
//! pinning the identifier in `tauri.conf.json` pins the whole 5.5 path
//! table: Windows `%LOCALAPPDATA%/pro.yepbro.eunomiasync/`, macOS
//! `~/Library/Application Support/pro.yepbro.eunomiasync/`, Linux
//! `$XDG_DATA_HOME/pro.yepbro.eunomiasync/`
//! (default `~/.local/share/pro.yepbro.eunomiasync/`).
//!
//! One Tauri key could redirect the directory without touching the
//! identifier: `app > appDirectoriesOverride`. This repo does not set it,
//! and a companion test asserts it stays unset, so the identifier remains
//! the only source of the data-directory path in practice.
//!
//! The main window geometry is pinned the same way: UI-001 (§11.1) asks
//! for one main window that is resizable but never below 960×600 on any
//! OS. Tauri forwards the config's `minWidth`/`minHeight` to the OS
//! window manager as hard minimum-size constraints at window creation
//! (tao `set_min_inner_size`: `WM_GETMINMAXINFO` on Windows, geometry
//! hints on GTK, `NSWindow::setMinSize` on macOS), which clamp interactive and
//! programmatic resizes alike. The two `tauri.conf.json` keys alone
//! therefore decide the acceptance criterion, and the tests below pin
//! them — including that the startup size does not undercut the minimum
//! and that the overflow clamp protecting it (D-021) stays on.
//!
//! The webview security posture (SEC-002, §5.6; SEC-004, §13) is pinned
//! the same way. `app > security > csp` is a static policy closed over
//! the app bundle: `'self'`/`'none'` sources everywhere, with the single
//! deliberate exception of the tauri-internal IPC transports on
//! `connect-src` (`ipc:` and `http://ipc.localhost`, D-022). tauri
//! appends the nonces and hashes of its own injected scripts and styles
//! to `script-src`/`style-src` at serve time, so the checked-in policy
//! never needs `'unsafe-inline'` or a remote source. DevTools
//! stay release-off by tauri's defaults (the `devtools` cargo feature is
//! disabled and no window declaration forces `devtools: true`), and no
//! deep-link plugin is wired up anywhere (SEC-004). The tests below keep
//! each of those facts from silently regressing.
//!
//! The plugin surface (SEC-001, §5.6) is pinned the same way: exactly the
//! four spec §5.3 plugins are wired (`dialog`, `updater`,
//! `single-instance`, `opener`), every one of them is invoked from Rust
//! only — the frontend depends on no plugin JavaScript package — and
//! `single-instance` stays the first registered plugin (plugin
//! requirement), while the app keeps defining no ACL manifest of its own
//! (the precondition that leaves application commands ungated). The
//! capability's grant stayed empty until the first event consumer: since
//! T-246 (D-112's follow-up) it is exactly the event subscription
//! lifecycle — `core:event:allow-listen` plus `core:event:allow-unlisten`
//! — pinned by its own test below; everything else stays denied. The
//! updater initializes from the real `plugins.updater` section (T-133,
//! D-229): the embedded minisign public key — checked through the
//! plugin's own decode chain (base64 →
//! `minisign_verify::PublicKey::decode`) — and the stable channel's
//! single endpoint, pinned against the `updater` module's constant so
//! the config and the module cannot drift apart; the `dangerous*`
//! transport escapes and the signing-policy flags stay at their
//! defaults, and a section-less app must still fail to build (the
//! negative control D-023 keeps proving the section is required).
//!
//! The Windows application manifest (NFR-023, SEC-012/NFR-011) is pinned
//! the same way, with an explicit honesty boundary: on Linux the build
//! script compiles and runs, but tauri-build's Windows-resource branch
//! never executes (it is gated on the target triple at runtime), so what
//! is verifiable here is the manifest text and its wiring in `build.rs`.
//! No automated check validates the embedded result: `rc.exe` embeds the
//! manifest as opaque bytes without parsing the XML, and the CI `build`
//! matrix job on Windows (`tauri build --debug --no-bundle`) only proves
//! the manifest compiles and links — it never runs the binary. The two
//! runtime criteria — long paths accepted, no UAC prompt — are manual
//! Windows smoke facts with a written procedure (ARCHITECTURE.md,
//! Platform notes). `WindowsAttributes::app_manifest` replaces
//! tauri-build's default manifest wholesale (the default carries only
//! the Common-Controls v6 dependency), so the pins cover both halves:
//! the reproduced dependency (needed by the dialog plugin) and the
//! added `longPathAware`/`asInvoker` settings.
//!
//! The config startup wiring (SYS-011, §5.8) is pinned the same way: the
//! `setup` hook must load `config.toml` after the layout (the file lives
//! in the data directory), publish the config as managed state, then
//! initialize the tracing file log (after the config — SYS-011's order —
//! reading `log_level` back through `app.state::<AppConfig>()`), keep the
//! writer guard alive as managed state, and only then re-emit the config
//! warnings so they land in the log file. The seam's own behavior
//! (defaults, unknown keys, broken-file policy) is unit-tested in
//! `config.rs`, and the subscriber's behavior in `logging.rs`; the pins
//! here keep the wiring from silently unwiring.
//!
//! The logging security posture (§5.3, SEC-008) is pinned the same way,
//! with the four text scans described here; the sibling structural pins
//! below add the T-661 params-echo scan, the T-626 macro and site-count
//! scans, the file-watch missing-state edge's recorded call sites
//! (T-765) and the D-028 single-caller scan. First, every tracing
//! event of the app is constructed in the logging family alone —
//! `logging.rs` (the SEC-008 facade), `log_writer.rs` (the rotation
//! writer's degradation report) and `journal_mirror.rs` (the journal
//! mirror's emission), the T-626 split — the event macros and
//! `#[instrument]` (whose auto-captured fields would happily serialize
//! a `content: String` argument into the log) may not appear anywhere
//! else, so a future task cannot interpolate instruction text into a
//! message without consciously editing the pin. Second, no
//! logging-family `pub(crate)` signature takes a free-text
//! `&str`/`String` payload parameter outside the sanctioned,
//! reason-recorded list (D-553): the sync edges' payloads are closed
//! enums and typed codes, and the pin's parser sees async, generic
//! and lifetime-annotated spellings (its fixture test holds that up).
//! Third, Tauri's
//! `app_log_dir()` stays out of the codebase (live code, comments
//! stripped): the log path must be derived from the data directory
//! (§5.5), not from the OS-specific default that macOS points at
//! `~/Library/Logs`. Fourth, `logging.rs` and `log_writer.rs` may
//! spell no path field through raw Display (`= %<ident>.display()`,
//! whitespace-normalized, comments stripped): every §10 path field is
//! either built by the crate-internal `bounded_path` helper (clamped at
//! 1024 code points, Debug-quoted and control-escaped) or — the one
//! `E_BACKUP_FAILED` carve-out (D-669) — Debug-quoted with its value
//! bounded through `bounded_param` at the same 1024 code points, so a
//! raw newline or carriage return in a path cannot split one physical
//! log line (D-638 round-1 P3-1, D-669 R3, T-761, T-763).
//!
//! The network isolation posture (NFR-012, NFR-013, SEC-004) is pinned
//! the same way: a text scan over the same sources (comments stripped)
//! rejects every HTTP/socket client spelling, so the app's own code
//! contains no network code at all — the only network client the app
//! ever reaches is the one inside `tauri-plugin-updater`, invoked
//! through the plugin's public API from the `updater` module (which is
//! NFR-013's "separate module"). The webview side of the same fact is
//! already pinned by the CSP and capability tests above.

use serde_json::Value;

// The pubkey well-formedness pin decodes through base64 (the plugin's
// own first decode step); the dev-dependency edge is declared in
// Cargo.toml with its justification.
use base64::Engine;

const EXPECTED_IDENTIFIER: &str = "pro.yepbro.eunomiasync";

/// Expected main window minimum width, from UI-001 (spec §11.1).
const MIN_WINDOW_WIDTH: u64 = 960;
/// Expected main window minimum height, from UI-001 (spec §11.1).
const MIN_WINDOW_HEIGHT: u64 = 600;

/// Reads the real `tauri.conf.json` shipped with the app.
fn tauri_conf() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json");
    let raw =
        std::fs::read_to_string(path).expect("tauri.conf.json should exist next to Cargo.toml");
    serde_json::from_str(&raw).expect("tauri.conf.json should be valid JSON")
}

/// Returns the `main` window declaration from the parsed configuration.
///
/// The window is located by its label rather than by its position in
/// `app > windows`: the array may grow (the UI-002 modal windows are
/// planned), and these tests must stay pinned to the main window. An
/// omitted explicit label is still the main window: tauri's serde
/// default for `WindowConfig::label` is `"main"`.
fn main_window(config: &Value) -> &Value {
    let windows = config["app"]["windows"]
        .as_array()
        .expect("tauri.conf.json should declare `app > windows` as an array");
    windows
        .iter()
        .find(|window| window["label"].as_str().unwrap_or("main") == "main")
        .expect("tauri.conf.json should declare a window labelled `main`")
}

/// Reads a numeric window field from a window declaration, trying each
/// JSON spelling in order. Tauri accepts camelCase and kebab-case
/// spellings (serde aliases in `tauri_utils::config::WindowConfig`) and
/// stores the values as `f64`, so `960` and `960.0` are the same value.
/// The effective value is the behavior, not the spelling used to write
/// it down.
fn window_field(window: &Value, spellings: &[&str]) -> u64 {
    let value = spellings
        .iter()
        .find_map(|spelling| window[*spelling].as_f64())
        .unwrap_or_else(|| {
            panic!(
                "the `main` window must set `{}` to a number",
                spellings.join("` or `")
            )
        });
    assert!(
        value.fract() == 0.0 && value.is_sign_positive(),
        "the `main` window `{}` must be a whole non-negative number, got {value}",
        spellings[0]
    );
    value as u64
}

/// Returns this crate's `Cargo.toml`, embedded at compile time with
/// `include_str!`.
///
/// The whole manifest is scanned, not a single section: a `devtools`
/// feature could also hide in a `[target.'cfg(...)'.dependencies]` table
/// or in `[features]`, and a deep-link crate could be added under a
/// target-specific dependency table — the section-scoped scan those
/// tests used first would have missed both. Accepted residual gaps of an
/// absence pin over file text: `--features` flags on the command line or
/// in CI live outside this file (the workspace-root manifest — the other
/// gap the plugin-set and tray pins once had — is scanned alongside this
/// manifest by [`manifest_texts`]). If the manifest is ever renamed or
/// moved, this panics with a clear compile/test error, so the pins are
/// consciously updated instead of silently checking nothing.
fn crate_manifest() -> &'static str {
    include_str!("../Cargo.toml")
}

/// Returns the Windows application manifest, embedded at compile time
/// with `include_str!` from the same file `build.rs` wires in. A moved
/// or renamed file fails this compile (and the build script's own
/// `include_str!`), so the pins below are consciously updated instead of
/// silently checking nothing — the same policy as [`crate_manifest`].
///
/// The pins over this text carry a residual gap, accepted like the other
/// file-text pins: they cannot prove that the manifest actually reached
/// the PE binary or that Windows accepts it — `rc.exe` embeds the file as
/// opaque bytes without validating the XML, the Windows CI build job only
/// proves compile+link (it never runs the binary), so the runtime facts
/// (embedded content, long paths accepted, no UAC prompt) rest on the
/// manual Windows smoke run described in ARCHITECTURE.md (see the module
/// docs).
fn windows_app_manifest() -> &'static str {
    include_str!("../windows/app.manifest")
}

/// The only source expressions the static CSP may use, outside the
/// per-directive exceptions below: everything is either the app bundle
/// (`'self'`) or switched off (`'none'`).
///
/// Nonces and hashes for tauri's own injected code are appended at serve
/// time by tauri itself (asset serving rewrites `script-src`/`style-src`,
/// adding `'self'`, the request nonces and the build-time inline-script
/// hashes) and never appear in the checked-in file. Any other token in
/// the config — a remote host, a wildcard, `data:`, `blob:`, an
/// `unsafe-*` keyword — is a policy change and must fail here until it is
/// a consciously reviewed decision.
const ALLOWED_CSP_SOURCES: &[&str] = &["'self'", "'none'"];

/// Sources allowed in one specific directive only: the tauri IPC
/// transports on `connect-src`. `ipc:` is tauri's own scheme and
/// `http://ipc.localhost` is the loopback host the WebView2 IPC fetch
/// targets (`core.js` `convertFileSrc`) — both are tauri-internal, not
/// internet hosts. Tauri's IPC script (`scripts/ipc-protocol.js`) tries
/// this fetch transport first and only falls back to `postMessage` after
/// a failure, so without these sources every `invoke` would take a
/// doomed fetch round-trip per page load and then latch the fallback,
/// which loses the response channel for the rest of the session.
const ALLOWED_CSP_SOURCES_BY_DIRECTIVE: &[(&str, &[&str])] =
    &[("connect-src", &["ipc:", "http://ipc.localhost"])];

/// Parses a CSP string into its `(directive, sources)` pairs.
fn csp_directives(csp: &str) -> Vec<(&str, Vec<&str>)> {
    csp.split(';')
        .filter_map(|directive| {
            // No `.trim()` here: `split_whitespace` already ignores
            // leading and trailing whitespace around the directive.
            let mut tokens = directive.split_whitespace();
            let name = tokens.next()?;
            Some((name, tokens.collect()))
        })
        .collect()
}

/// Asserts that a CSP directive lists no source outside
/// [`ALLOWED_CSP_SOURCES`] plus its per-directive exceptions
/// ([`ALLOWED_CSP_SOURCES_BY_DIRECTIVE`]).
fn assert_csp_sources_are_local(directive: &str, sources: &[&str]) {
    let directive_sources = ALLOWED_CSP_SOURCES_BY_DIRECTIVE
        .iter()
        .find(|(name, _)| *name == directive)
        .map(|(_, allowed)| *allowed)
        .unwrap_or(&[]);
    for source in sources {
        assert!(
            ALLOWED_CSP_SOURCES.contains(source) || directive_sources.contains(source),
            "the CSP `{directive}` directive lists the source `{source}`: \
             SEC-002 forbids remote sources (http(s):// hosts, bare \
             hostnames, wildcards), data:/blob: URIs and `unsafe-*` \
             keywords in the static policy"
        );
    }
}

#[test]
fn bundle_identifier_is_pro_yepbro_eunomiasync() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let identifier = config["identifier"]
        .as_str()
        .expect("tauri.conf.json should carry a string `identifier` field");

    // Assert
    assert_eq!(
        identifier, EXPECTED_IDENTIFIER,
        "the bundle identifier — and with it app_local_data_dir() on every OS — \
         must match spec 5.5 / REL-004"
    );
}

#[test]
fn data_directory_override_is_not_set() {
    // Arrange & Act
    let config = tauri_conf();

    // Assert: the key must be absent (`Null`) in both spellings serde
    // accepts (camelCase plus the kebab-case alias); setting either would
    // relocate `app_local_data_dir()` without changing the identifier.
    for key in ["appDirectoriesOverride", "app-directories-override"] {
        assert!(
            config["app"][key].is_null(),
            "app > {key} must stay unset: it would silently move the data \
             directory away from the spec 5.5 paths"
        );
    }
}

#[test]
fn setup_resolves_the_data_directory_and_creates_its_layout() {
    // Arrange & Act: `lib.rs`, compile-time constant, with line and
    // block comments stripped so prose about the data directory cannot
    // satisfy the pin. The markers are the `setup` closure itself, the
    // propagating path resolution, and the propagating layout call: the
    // `?` is part of each marker, so wiring that swallows the error
    // (`let _ = …`, `unwrap_or_default()`, a gated-off call) fails here
    // too, not only at the seam's own tests. The order is the one
    // startup needs (spec §5.5: the directory exists before the app's
    // own `config.toml` and database code runs).
    let lib = strip_comments(include_str!("lib.rs"));
    let markers = [
        ".setup(move |app|",
        "app.path().app_local_data_dir()?",
        "data_dirs::ensure_data_layout(&data_dir)?",
    ];
    let positions: Vec<usize> = markers
        .iter()
        .map(|marker| {
            assert_eq!(
                lib.matches(marker).count(),
                1,
                "lib.rs must contain `{marker}` exactly once, live (a \
                 commented-out or duplicated line must not count)"
            );
            lib.find(marker)
                .expect("the exactly-once check above guarantees one match")
        })
        .collect();

    // Assert: the layout must be created inside `setup`, from the
    // resolved data directory, with both fallible steps propagated
    // (`?`). Honest boundary, same as the plugin-registration pin: this
    // proves the wiring exists and stays wired, not that the OS
    // directories appeared — the runtime effect is covered by the
    // `data_dirs.rs` seam tests plus a manual first launch on a clean
    // system.
    for pair in positions.windows(2) {
        assert!(
            pair[0] < pair[1],
            "lib.rs must resolve `app_local_data_dir()` inside `setup` \
             and create the spec §5.5 layout from it, in that order; \
             marker positions: {positions:?}"
        );
    }
}

#[test]
fn setup_loads_config_then_logging_then_warnings() {
    // Arrange & Act: `lib.rs`, compile-time constant, with line and
    // block comments stripped so prose about the config cannot satisfy
    // the pin. SYS-011 orders the config before logging and the
    // database, and the file lives in the data directory (spec §5.5),
    // so the markers pin the full startup order: layout first, then the
    // config seam, then the managed state, then the level read back
    // through it, then the logging init from the data directory's
    // `logs/` subfolder, then the guard-keeping `app.manage(logger)`,
    // and only then the warning re-emission (after the subscriber
    // exists, the warnings land in the log file). The `?` is part of
    // the config marker, so wiring that swallows the error (`let _ =
    // …`, `unwrap_or_default()`, a gated-off call) fails here too.
    // Dropping `app.manage(config)` would strand the level read; dropping
    // `app.manage(logger)` would drop the non-blocking writer guard and
    // silently stop the file log mid-run.
    let lib = strip_comments(include_str!("lib.rs"));
    let markers = [
        "data_dirs::ensure_data_layout(&data_dir)?",
        "config::load_or_create(&data_dir)?",
        "app.manage(config);",
        "app.state::<config::AppConfig>().log_level",
        "logging::init(&logs_dir, level)",
        "app.manage(logger);",
        "config::emit_warnings(&warnings);",
    ];
    let positions: Vec<usize> = markers
        .iter()
        .map(|marker| {
            assert_eq!(
                lib.matches(marker).count(),
                1,
                "lib.rs must contain `{marker}` exactly once, live (a \
                 commented-out or duplicated line must not count)"
            );
            lib.find(marker)
                .expect("the exactly-once check above guarantees one match")
        })
        .collect();

    // Assert: the config is loaded from the data directory inside
    // `setup`, after the layout; logging initializes after the config
    // (SYS-011) from the managed state; the warnings are re-emitted
    // after both. Honest boundary, same as the layout and plugin pins:
    // this proves the wiring exists and stays wired and ordered, not
    // that the OS file appeared — the runtime effect is covered by the
    // `config.rs`/`logging.rs` seam tests plus a manual first launch on
    // a clean system.
    for pair in positions.windows(2) {
        assert!(
            pair[0] < pair[1],
            "lib.rs must run the startup steps in the SYS-011 order \
             (layout → config → manage → level → logging → guard → \
             warnings); marker positions: {positions:?}"
        );
    }
}

/// Recursively collects every `.rs` file under `dir` into `files`.
///
/// Shared by the logging pins: both must see sources wherever they land
/// inside `src-tauri/src` (subdirectories included) and the library
/// crates — a macro call or an `app_log_dir()` wiring hidden in a new
/// module of any crate must not escape the pin.
fn collect_rust_files(dir: &std::path::Path, files: &mut Vec<std::path::PathBuf>) {
    for entry in std::fs::read_dir(dir)
        .unwrap_or_else(|error| panic!("reading `{}` must work: {error}", dir.display()))
    {
        let path = entry
            .expect("every directory entry should be readable")
            .path();
        if path.is_dir() {
            collect_rust_files(&path, files);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            files.push(path);
        }
    }
}

/// Every `.rs` source of the workspace the logging pins scan:
/// `src-tauri/src` (subdirectories included), the `src-tauri` build
/// script, the library crates under `crates/`, and the bench crate
/// under `benches/` (a workspace member — the round-1 P3-5 fix: a
/// network spelling planted there was outside the walker while the
/// pins' prose claimed "every workspace source"). A macro call, an
/// `app_log_dir()` wiring or a network client in any of them must not
/// escape the pin. A future top-level source directory (e.g. a
/// `src-tauri/tests/` integration suite) must be added here when it
/// appears — the floor check in the scans (`files` non-empty) cannot
/// notice its absence.
pub(crate) fn workspace_rust_sources() -> Vec<std::path::PathBuf> {
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    collect_rust_files(&manifest_dir.join("src"), &mut files);
    collect_rust_files(&manifest_dir.join("../crates"), &mut files);
    collect_rust_files(&manifest_dir.join("../benches"), &mut files);
    // The build script is outside `src/` but compiles into the same
    // app; a missing file fails the pins' read below, so a rename is a
    // conscious edit, not a silent narrowing of the scan.
    files.push(manifest_dir.join("build.rs"));
    files.sort();
    files
}

/// Joins `parts` into one source-scan needle — the self-match
/// avoidance every structural pin whose needle's home is ANOTHER
/// file needs (T-638/D-633): a pin's own `contains("…")` literal
/// would match the comment-stripped source of the pin's own module
/// and count its own file as a (wrong) second home. Built from
/// parts, the needle never appears as one literal in the pin's
/// source, while the production spelling it hunts — assembled in
/// one piece at its real home — still matches. Pins whose needle's
/// home is their OWN module don't need this: their self-match is
/// the expected home.
pub(crate) fn joined_needle(parts: &[&str]) -> String {
    parts.concat()
}

/// Renders a walked source's `Path::display` string in the structural
/// pins' forward-slash spelling. The walked paths are built from
/// `CARGO_MANIFEST_DIR` joins and `read_dir` entries, whose stored
/// bytes carry the PLATFORM's separator (`\` on Windows, `/` on
/// Unix) — `Path::display` prints those bytes verbatim — while the
/// T-638 pins assert homes like `sync/run.rs` as string keys
/// (D-637): CI run 49378217874's windows-latest leg reddened exactly
/// there — the pins' found maps keyed `sync\phase4.rs` against the
/// expected `sync/phase4.rs` with the counts in full agreement, only
/// the separator spelling differed. The D-274 unity pins avoid the
/// class by comparing as `PathBuf`s; these pins keep the
/// human-readable relative spelling (their failure messages name
/// homes like `sync/progress.rs`), so the spelling is pinned to `/`.
/// The input is a repo-relative source path: ASCII, and `\` is always
/// a component separator, never a byte of a workspace source's file
/// name — the same idiom and the same reasoning as the capability
/// walk's `.replace('\\', "/")` below in this module.
pub(crate) fn forward_slash_key(relative_display: &str) -> String {
    relative_display.replace('\\', "/")
}

/// One spelling of a walked source's home key: the path RELATIVE to
/// the manifest `src` root (the caller strips the prefix — the
/// app-layer scope filter decides which files are in scope, this
/// helper only renders the key), displayed and folded to the pins'
/// `/` spelling by [`forward_slash_key`]. Every structural pin that
/// keys by a relative source path goes through here, so the
/// platform-independent rendering lives in exactly one place the
/// synthetic replay tests pin (D-637).
pub(crate) fn relative_source_key(relative: &std::path::Path) -> String {
    forward_slash_key(&relative.display().to_string())
}

#[test]
fn tracing_events_are_constructed_only_in_the_logging_module() {
    // Arrange & Act: every workspace `.rs` source, scanned raw (comments
    // included — deliberately conservative, like the devtools and tray
    // pins: even a comment showing a macro call turns this red and
    // forces a conscious edit). The logging module family is the owner
    // of event construction (the SEC-008 facade in `logging.rs`, the
    // rotation writer's degradation report in `log_writer.rs`, and the
    // journal mirror's emission in `journal_mirror.rs` — the T-626
    // split; see those modules' docs), and `*_tests.rs` files never
    // ship: cfg(test) code runs without the production subscriber and
    // is exempt.
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let macro_needles = [
        "error!(",
        "warn!(",
        "info!(",
        "debug!(",
        "trace!(",
        "event!(",
        // Substring of span!/info_span!/debug_span!/…_span! — one needle
        // covers every span macro spelling; spans are banned with events
        // because a span's fields would carry the same content an event
        // field could (and `FmtSpan::NONE`, the fmt default, only makes
        // them *unprinted*, not uncollected).
        "span!(",
        "tracing::instrument",
        "#[instrument",
    ];
    // The family members are exempted by their full in-repo paths, not
    // bare names: a future `crates/<crate>/src/logging.rs` (or a
    // `log_writer.rs`/`journal_mirror.rs` anywhere else) must NOT
    // inherit the exemption — the library crates cannot import the
    // family and need their own SEC-008 discipline when they start
    // logging (the logging module docs say exactly that).
    const LOGGING_FAMILY: [&str; 3] = [
        "src-tauri/src/logging.rs",
        "src-tauri/src/log_writer.rs",
        "src-tauri/src/journal_mirror.rs",
    ];
    for file in &files {
        if LOGGING_FAMILY.iter().any(|member| file.ends_with(member)) {
            continue;
        }
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        for needle in macro_needles {
            assert!(
                !text.contains(needle),
                "`{}` must not use `{needle}` directly: every tracing \
                 event is constructed in the logging module family \
                 (`src-tauri/src/logging.rs` — the SEC-008 facade — plus \
                 its `log_writer.rs` and `journal_mirror.rs` siblings, \
                 the T-626 split) from typed, SEC-008-safe parameters \
                 (paths, codes, IDs — never instruction text or file \
                 content). Need a new event? Add a typed helper there \
                 (SEC-008; see the logging module docs)",
                file.display()
            );
        }
    }
}

/// The free-text parameter types the facade pin refuses (D-553): a
/// `&str`/`String` parameter is a channel any caller can pour a
/// runtime-composed string into — the audit's exact finding
/// (`sync_run_degraded(&[String])`, `sync_project_refused(&str)`),
/// and the route the refused `backup_records.backup_path` cell took
/// into the file log. Typed parameters (enums, newtypes, `&Path`,
/// numbers) cannot carry composed text by construction.
const FREE_TEXT_PARAM_TYPES: [&str; 7] = [
    "&str",
    "&String",
    "String",
    "Vec<String>",
    "&[String]",
    "Option<&str>",
    "Option<String>",
];

/// The (function, parameter) pairs the facade pin sanctions, each
/// with its recorded reason — the pin trips on any free-text
/// parameter NOT on this list, and on a list entry that no longer
/// matches a live signature (a removed sanction must be deleted
/// here, so the list cannot rot).
const SANCTIONED_FREE_TEXT_PARAMS: [(&str, &str); 7] = [
    // D-028: the config loader's own diagnostic text — the one
    // recorded exception to "no file content in logs".
    ("config_load_warning", "message"),
    // An OS class label read off `ErrorDetails` (an `io::ErrorKind`
    // debug name or a store classifier label) — class-only text,
    // never user or stored content.
    ("sync_project_refused", "os_kind"),
    // A machine-generated project id (T-639/D-638 applying the D-541
    // reading 1: rule 8 does not keep machine ids off the line; the
    // `sync_tmp_sweep_*` precedent).
    ("sync_project_refused", "project"),
    // A machine-generated project id (D-541's reading 1: rule 8 does
    // not keep ids off the line).
    ("sync_tmp_sweep_listing_failed", "project"),
    // The same machine id on the per-file twin.
    ("sync_tmp_sweep_files_refused", "project"),
    // T-674's over-cap freeze warn: the same machine-generated
    // project id (the D-541 reading), on the pass's internal fact
    // shape — the id reaches the facade as the pass's own String, so
    // wrapping it in the `ProjectId` newtype at the warn boundary
    // would fabricate the typing, not add a guarantee.
    ("file_watch_target_over_cap", "project"),
    // T-633/D-628 B2: the poison-recovery line's class label — a
    // `&'static str` literal naming the mutex's class (the same
    // class-only shape as `os_kind` above); the policy's caller
    // sites pass literals, never stored or user text.
    ("mutex_poison_recovered", "label"),
];

#[test]
fn failure_edge_macros_stay_private_to_the_logging_module() {
    // The T-626 structural pin for the task's explicit requirement:
    // `failure_edge!`/`degraded_edge!` (the §10 five-field body the
    // facade's `*_failed(error: &AppError)` edges share) may exist only
    // inside `logging.rs`. Rust already scopes `macro_rules!` textually
    // to its module — using the macro from another file requires a
    // deliberate re-export (`pub(crate) use failure_edge;`) in
    // `logging.rs` first — and this pin catches both halves of any
    // such escape: the identifier appearing anywhere outside its owner
    // (a call, or a doc comment showing one — raw scan, comments
    // included, the same conservative posture as the macro-ban pin),
    // and the re-export itself in any of its three spellings (the
    // owner is read below: a `use` of the macros, an aliasing form,
    // and a `#[macro_export]` attribute above either definition all
    // redden it).
    // Exempt are the owner itself and this file: the pin's own
    // needles carry the identifiers, and `config_tests.rs` is
    // cfg(test) code that never ships. Falsifiable in all three
    // directions: a use planted in any other source reddens it; a
    // re-export or alias planted in the owner reddens it; renaming
    // the macros away (the identifiers ceasing to exist in
    // `logging.rs`) reddens the macro_rules assert below.
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    const NEEDLES: [&str; 2] = ["failure_edge", "degraded_edge"];
    let mut owner = String::new();
    for file in &files {
        let text = std::fs::read_to_string(file)
            .unwrap_or_else(|_| panic!("a listed source file must be readable"));
        if file.ends_with("src-tauri/src/logging.rs") {
            owner = text;
            continue;
        }
        if file.ends_with("src-tauri/src/config_tests.rs") {
            continue;
        }
        for needle in NEEDLES {
            assert!(
                !text.contains(needle),
                "`{}` must not mention `{needle}`: the failure-edge macros are \
                 private to `src-tauri/src/logging.rs` (T-626's ruling — the \
                 macros are not part of the facade's vocabulary, and event \
                 construction stays in the logging family). Need the §10 \
                 body elsewhere? Add a typed facade helper in `logging.rs` \
                 instead",
                file.display()
            );
        }
    }
    assert!(
        !owner.is_empty(),
        "the source walker must list `logging.rs` — the macros' owner"
    );
    for macro_name in NEEDLES {
        let definition = format!("macro_rules! {macro_name} {{");
        let definition_line = owner
            .lines()
            .position(|line| line.trim() == definition)
            .unwrap_or_else(|| {
                panic!(
                    "`logging.rs` must define `{macro_name}!` \
                     (macro_rules!): the macro was renamed or deleted — \
                     update this pin consciously"
                )
            });
        // `#[macro_export]` is the one re-export route the textual
        // checks below cannot see: it publishes the macro at the crate
        // root with no `use` in this file and no identifier anywhere
        // else while it is unused (the round-2 review's P3-1 gap).
        let preceding = owner
            .lines()
            .nth(definition_line.saturating_sub(1))
            .unwrap_or("");
        assert!(
            !preceding.contains("#[macro_export]"),
            "`{macro_name}!` must not be `#[macro_export]`ed — that \
             publishes the macro at the crate root; the failure-edge \
             macros stay private to `logging.rs` (T-626's ruling)"
        );
        assert!(
            !owner.contains(&format!("use {macro_name}"))
                && !owner.contains(&format!("{macro_name} as ")),
            "`logging.rs` must not re-export or alias `{macro_name}` — the \
             macros stay private to this module (T-626's ruling)"
        );
    }
}

#[test]
fn failure_edge_params_echo_is_always_the_bounded_view() {
    // The T-661 grep oracle (D-632), as a machine pin: no source in
    // the workspace may echo an error envelope's whole params map
    // through a raw Debug spelling — the `params` field of a §10
    // failure line is the bounded view `logging.rs`'s private
    // `bounded_params` builds (every key and value through the D-553
    // clamp: 1024 code points, the cut named by its marker).
    // The match is whitespace-normalized (all whitespace stripped on
    // both sides, the round-1 P3-T2 fix) and BINDING-AGNOSTIC (the
    // round-2 TA-P3-1 fix): the needle is `params=?` — the field
    // name plus the raw-Debug marker — so a raw echo under ANY
    // binding name (`error`, `$error`, `app_error`, `$err`, …) or
    // spelling (`params=?x.params`, a reformatted or line-split
    // `params = ?x.params`) reddens, while the bounded spelling
    // `params=%bounded_params(…)` and the D-553 carve-out
    // `path = ?error.params.get("path")` (a different field name,
    // never `params =`) stay clean. Honest boundary, round 2's
    // correction: a textual pin cannot see a params echo re-spelled
    // under a DIFFERENT FIELD NAME (`parameters = ?…`) — no pin in
    // this file closes that axis; the guard there is review plus the
    // golden pin's field-shape expectations. (The round-1 comment
    // wrongly named the D-553 signature pin as the compensating
    // guard — that pin rejects free-text parameter TYPES, not
    // echo spellings, so it closes nothing here.) Raw scan,
    // comments included (the macro-ban posture): even a comment
    // showing the raw echo is red, so the pin's own needles live in
    // this file, which is skipped — cfg(test) code that never ships,
    // the same exemption the macro privacy pin takes.
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    const RAW_ECHO_NEEDLE: &str = "params=?";
    for file in &files {
        if file.ends_with("src-tauri/src/config_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file)
            .unwrap_or_else(|_| panic!("a listed source file must be readable"));
        let whitespace_stripped: String = text.chars().filter(|ch| !ch.is_whitespace()).collect();
        assert!(
            !whitespace_stripped.contains(RAW_ECHO_NEEDLE),
            "`{}` must not carry a raw params Debug echo (whitespace-normalized \
             `{RAW_ECHO_NEEDLE}`, any binding name): the §10 failure lines' \
             params field is the bounded view (T-661, D-632 — \
             `bounded_params` in `logging.rs`, the D-553 clamp at 1024 code \
             points per key and value). Reverting a site to the raw echo is a \
             conscious edit that must also update this pin",
            file.display()
        );
    }
}

/// The T-761 machine pin for the D-669 §10 path-field spelling — extended
/// by T-763 to the rotation writer's degradation line: the grep oracle
/// `git grep -n -E '= %[a-z_]+\.display\(\)' --
/// src-tauri/src/logging.rs src-tauri/src/log_writer.rs` (exit 1) now
/// lives in the test suite. It closes the class D-638 round-1 P3-1
/// named — a raw `Display` path field on a log line lets a `\n` or `\r`
/// in the path physically split one log record. Every §10 path field of
/// `logging.rs` and the writer's `log_rotation_failed` path is either
/// built by the crate-internal `bounded_path` helper (clamped at 1024
/// code points, Debug-quoted and control-escaped) or — the one
/// `E_BACKUP_FAILED` carve-out (D-669) — Debug-quoted with its value
/// bounded through `bounded_param` at the same 1024 code points
/// (D-669 R3; R4 narrowed by T-763).
///
/// The scan reads both files from the shared workspace walker (selected
/// by their `relative_source_key`), comment-stripped so prose about the
/// raw spelling cannot trip it. The needle is the grep oracle's own
/// class, whitespace-normalized (all whitespace removed, then `=`, `%`,
/// one or more `[a-z_]` identifier bytes, `.display()`): a manual linear
/// scan, no regex dependency (rule 9). Per-file floors keep the scan
/// non-vacuous: `logging.rs` must still define `fn bounded_path`, and
/// each scanned file must call `%bounded_path(` at least once, so a
/// rename or a dropped call reddens here.
///
/// Honest boundary: a textual pin cannot see a path field re-spelled in
/// another form — e.g. `path={}` with `.display()` in the argument, a
/// bare sigil `path = %path` with no `.display()` call, or routing
/// through a second helper; that axis remains with review and the
/// golden pins. Reverting a site to the raw spelling is a conscious
/// edit that must update this pin.
#[test]
fn the_section_10_path_fields_go_through_bounded_path() {
    // (source key, defines the bounded_path helper).
    const SCANNED: [(&str, bool); 2] = [("logging.rs", true), ("log_writer.rs", false)];
    let src_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    for (key, defines_helper) in SCANNED {
        let source_path = files
            .iter()
            .find(|file| {
                file.strip_prefix(&src_root)
                    .map(relative_source_key)
                    .is_ok_and(|relative| relative == key)
            })
            .unwrap_or_else(|| {
                panic!(
                    "the source walker must list `src-tauri/src/{key}` — \
                     a walker or filter regression must not make this pin vacuous"
                )
            });
        let text = std::fs::read_to_string(source_path)
            .unwrap_or_else(|_| panic!("`src-tauri/src/{key}` must be readable"));
        let stripped = strip_comments(&text);

        // The T-761 needle, linear over the normalized text: `=`, `%`, one or
        // more `[a-z_]` bytes, then `.display()`. Whitespace is removed on the
        // whole text first, so `path = %path.display()`,
        // `folder = %folder.display()` and a field broken across lines all
        // reduce to the same spelling. The needle runs before the floors so
        // a raw-Display site is always reported as such (the T-763 built-in
        // proof: the extended scan is red on the pre-fix `log_writer.rs` line).
        let normalized: String = stripped.chars().filter(|ch| !ch.is_whitespace()).collect();
        let bytes = normalized.as_bytes();
        let mut index = 0;
        let mut raw_field: Option<&str> = None;
        while index + 1 < bytes.len() {
            if bytes[index] == b'=' && bytes[index + 1] == b'%' {
                let field_start = index + 2;
                let mut field_end = field_start;
                while field_end < bytes.len()
                    && (bytes[field_end].is_ascii_lowercase() || bytes[field_end] == b'_')
                {
                    field_end += 1;
                }
                if field_end > field_start && bytes[field_end..].starts_with(b".display()") {
                    raw_field = Some(&normalized[index..field_end + ".display()".len()]);
                    break;
                }
                index = field_end.max(index + 2);
            } else {
                index += 1;
            }
        }
        assert!(
            raw_field.is_none(),
            "`src-tauri/src/{key}` must not spell a path field through raw \
             Display (`{found}`, whitespace-normalized class \
             `= %[a-z_]+.display()`): every §10 path field of `logging.rs` and \
             the writer's `log_rotation_failed` path is either built by the \
             crate-internal `bounded_path` helper (clamped at 1024 code \
             points, Debug-quoted and control-escaped) or — the one \
             `E_BACKUP_FAILED` carve-out (D-669) — Debug-quoted with its \
             value bounded through `bounded_param` at the same 1024 code \
             points, so a raw newline or carriage return in a path cannot \
             split one physical log line (D-638 round-1 P3-1, D-669 R3, \
             T-761, T-763). Reverting a site to the raw Display spelling is a \
             conscious edit that must update this pin",
            found = raw_field.unwrap_or_default()
        );

        // Floor (non-vacuity): the helper the path fields route through
        // must still exist (in `logging.rs`) and each scanned file must
        // call it through at least one `%bounded_path(` field; a rename or
        // a dropped call reddens here.
        if defines_helper {
            assert!(
                stripped.contains("fn bounded_path("),
                "`src-tauri/src/{key}` must still define `fn bounded_path`: \
                 the T-761 path-field pin is anchored on this helper; a rename \
                 is a conscious edit that must update this pin"
            );
        }
        assert!(
            stripped.matches("%bounded_path(").count() >= 1,
            "`src-tauri/src/{key}` must still call `%bounded_path(` at least \
             once: without a live call the raw-Display scan would be vacuous \
             (T-761, T-763)"
        );
    }
}

#[test]
fn logging_family_event_macros_stay_at_the_recorded_sites() {
    // The T-626 site-count pin: the macro-ban pin exempts the logging
    // family BY FILE, which would let a future raw `warn!`/`info!`/
    // `#[instrument]` added to `log_writer.rs` or `journal_mirror.rs`
    // pass silently — and the D-553 signature pin's parser sees only
    // `pub(crate) fn`, so the family's two PRIVATE event constructors
    // (`log_rotation_failed`, `action_logged`) are invisible to it.
    // This pin closes that gap by SITE COUNT, raw scan (comments
    // included, the macro-ban posture), over the macro-ban pin's FULL
    // needle list: the two files carry exactly the event-macro sites
    // the split recorded — the writer's one `warn!` (its
    // `log_rotation_failed` degradation edge) and the mirror's three
    // arms (`action_logged`'s error/warn/info blocks) — and NONE of
    // the other needles. A new event macro, span, or `#[instrument]`
    // in either file reddens its count and becomes a conscious edit
    // of this table (the same edit discipline the macro-ban pin's
    // exemption list imposes).
    let files = workspace_rust_sources();
    const FAMILY_EVENT_MACRO_SITES: [(&str, &str, usize); 18] = [
        // log_writer.rs: the writer's one degradation warn, nothing else.
        ("src-tauri/src/log_writer.rs", "error!(", 0),
        ("src-tauri/src/log_writer.rs", "warn!(", 1),
        ("src-tauri/src/log_writer.rs", "info!(", 0),
        ("src-tauri/src/log_writer.rs", "debug!(", 0),
        ("src-tauri/src/log_writer.rs", "trace!(", 0),
        ("src-tauri/src/log_writer.rs", "event!(", 0),
        ("src-tauri/src/log_writer.rs", "span!(", 0),
        ("src-tauri/src/log_writer.rs", "tracing::instrument", 0),
        ("src-tauri/src/log_writer.rs", "#[instrument", 0),
        // journal_mirror.rs: the mirror's three emission arms, nothing else.
        ("src-tauri/src/journal_mirror.rs", "error!(", 1),
        ("src-tauri/src/journal_mirror.rs", "warn!(", 1),
        ("src-tauri/src/journal_mirror.rs", "info!(", 1),
        ("src-tauri/src/journal_mirror.rs", "debug!(", 0),
        ("src-tauri/src/journal_mirror.rs", "trace!(", 0),
        ("src-tauri/src/journal_mirror.rs", "event!(", 0),
        ("src-tauri/src/journal_mirror.rs", "span!(", 0),
        ("src-tauri/src/journal_mirror.rs", "tracing::instrument", 0),
        ("src-tauri/src/journal_mirror.rs", "#[instrument", 0),
    ];
    for (member, needle, expected) in FAMILY_EVENT_MACRO_SITES {
        let path = files
            .iter()
            .find(|file| file.ends_with(member))
            .unwrap_or_else(|| panic!("the source walker must list {member}"));
        let text =
            std::fs::read_to_string(path).unwrap_or_else(|_| panic!("{member} must be readable"));
        let seen = text.matches(needle).count();
        assert_eq!(
            seen, expected,
            "`{member}` carries {seen} occurrences of `{needle}` — the \
             logging family's event-macro sites are pinned by the T-626 \
             split ({expected} expected: the writer's one degradation \
             warn, the mirror's three emission arms, none of the other \
             needles). A new event macro, span, or instrument here is a \
             facade change: add a typed helper and update this table \
             consciously",
        );
    }
}

/// Extracts every `pub(crate) [async] [const] [unsafe] fn name<…>(…)`
/// parameter list from comment-stripped Rust source: the position
/// after `pub(crate) ` (qualifier words `async`/`const`/`unsafe` are
/// skipped — an async facade edge is exactly as load-bearing as a
/// sync one, the round-1 P2-3 fix), the name, an optional balanced
/// generic list (skipped so its own parens cannot abort the parameter
/// scan), and then the balanced closing paren of the parameter list.
/// The whole file is scanned — test-support helpers obey the same
/// rule (the macro-ban pin's conservative posture).
fn crate_function_params(source: &str) -> Vec<(String, Vec<(String, String)>)> {
    const VISIBILITY: &str = "pub(crate) ";
    let mut out = Vec::new();
    let mut rest = source;
    while let Some(position) = rest.find(VISIBILITY) {
        let after = &rest[position + VISIBILITY.len()..];
        rest = after;
        // Skip the qualifier words between the visibility and `fn`.
        let mut qualifiers = after.trim_start();
        loop {
            let without = qualifiers
                .strip_prefix("async ")
                .or_else(|| qualifiers.strip_prefix("const "))
                .or_else(|| qualifiers.strip_prefix("unsafe "));
            match without {
                Some(next) => qualifiers = next,
                None => break,
            }
        }
        let Some(fn_tail) = qualifiers.strip_prefix("fn ") else {
            continue;
        };
        let name: String = fn_tail
            .chars()
            .take_while(|ch| ch.is_alphanumeric() || *ch == '_')
            .collect();
        if name.is_empty() {
            continue;
        }
        // An optional generic list before the parameters: skip a
        // balanced `<…>` group so a generic's own parens (`F:
        // Fn(&str)`) cannot be mistaken for the parameter list. The
        // `->` of a function-pointer type contains a `>` that is not
        // a closing angle — skipped as a unit.
        let mut body = fn_tail[name.len()..].trim_start();
        if body.starts_with('<') {
            let bytes = body.as_bytes();
            let mut depth: i32 = 0;
            let mut close = 0;
            while close < bytes.len() {
                match bytes[close] {
                    b'<' => depth += 1,
                    b'>' => {
                        depth -= 1;
                        if depth == 0 {
                            close += 1;
                            break;
                        }
                    }
                    b'-' if close + 1 < bytes.len() && bytes[close + 1] == b'>' => {
                        close += 1;
                    }
                    _ => {}
                }
                close += 1;
            }
            body = body[close.min(body.len())..].trim_start();
        }
        let Some(open) = body.find('(') else {
            continue;
        };
        let bytes = body.as_bytes();
        let mut depth: i32 = 1;
        let mut close = open + 1;
        while close < bytes.len() && depth > 0 {
            match bytes[close] {
                b'(' => depth += 1,
                b')' => depth -= 1,
                _ => {}
            }
            close += 1;
        }
        let params_text = &body[open + 1..(close - 1).max(open + 1)];
        // Top-level commas only: nested `(`/`[` groups stay in one
        // parameter (a generic with an inner comma degrades into
        // fragments the colon filter below skips — conservative, it
        // can only under-match).
        let mut params: Vec<(String, String)> = Vec::new();
        let mut current = String::new();
        let mut inner = 0;
        for ch in params_text.chars() {
            match ch {
                '(' | '[' => {
                    inner += 1;
                    current.push(ch);
                }
                ')' | ']' => {
                    inner -= 1;
                    current.push(ch);
                }
                ',' if inner == 0 => {
                    if let Some(pair) = name_type_pair(&current) {
                        params.push(pair);
                    }
                    current.clear();
                }
                _ => current.push(ch),
            }
        }
        if let Some(pair) = name_type_pair(&current) {
            params.push(pair);
        }
        out.push((name, params));
    }
    out
}

/// Splits one parameter fragment into its name and type; `self` (no
/// colon) and stray fragments (a split generic) answer `None`.
fn name_type_pair(fragment: &str) -> Option<(String, String)> {
    let fragment = fragment.trim();
    let colon = fragment.find(':')?;
    let name = fragment[..colon].trim();
    if name.is_empty() {
        return None;
    }
    Some((
        name.to_owned(),
        normalize_param_type(&fragment[colon + 1..]),
    ))
}

/// Normalizes a parameter's type for the free-text comparison: drops
/// lifetime tokens and all whitespace, so `&'a str` and `& str` both
/// compare as `&str` (the round-1 P2-3 fix — the natural borrowed
/// spelling, lifetime-annotated, must not slip past the ban), while
/// `Cow<'_, str>` collapses to `Cow<,str>` and stays outside the
/// banned spellings (a recorded residual: the ban lists the common
/// text types, the way the macro-ban pin lists the common macros —
/// a novel string-ish type is review-visible drift, not silent).
fn normalize_param_type(type_text: &str) -> String {
    let mut out = String::with_capacity(type_text.len());
    let mut chars = type_text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\'' {
            // A lifetime: skip its identifier.
            while let Some(&next) = chars.peek() {
                if next.is_alphanumeric() || next == '_' {
                    chars.next();
                } else {
                    break;
                }
            }
        } else if !ch.is_whitespace() {
            out.push(ch);
        }
    }
    out
}

#[test]
fn logging_facade_signatures_carry_no_free_text_payloads() {
    // The D-553 structural pin beside the macro ban: the facade may
    // only take typed parameters — a `&str`/`String` payload
    // parameter is the free-text channel the 2026-12-10 audit found
    // (`sync_run_degraded`'s report strings, `sync_project_refused`'s
    // message), the exact route a refused database cell took into
    // `logs/`. The scan is over comment-stripped source, so doc
    // prose explaining a signature cannot trip it, while any live
    // free-text parameter does. Falsifiable in both directions: a
    // new free-text parameter reddens the first assert; deleting a
    // sanctioned parameter without pruning the list reddens the
    // second. Since the T-626 split the scan covers the whole logging
    // family's `pub(crate)` signatures — the facade in `logging.rs`,
    // the writer's and the mirror's crate-visible methods — so a
    // signature that moved out of `logging.rs` keeps the same
    // discipline. The family's two PRIVATE event constructors
    // (`log_writer`'s `log_rotation_failed`, `journal_mirror`'s
    // `action_logged`) are below this parser's `pub(crate) fn` needle;
    // their event-macro sites are pinned by count instead, in
    // `logging_family_event_macros_stay_at_the_recorded_sites`.
    let files = workspace_rust_sources();
    let mut stripped = String::new();
    for member in [
        "src-tauri/src/logging.rs",
        "src-tauri/src/log_writer.rs",
        "src-tauri/src/journal_mirror.rs",
    ] {
        let path = files
            .iter()
            .find(|file| file.ends_with(member))
            .unwrap_or_else(|| panic!("the source walker must list {member}"));
        let text =
            std::fs::read_to_string(path).unwrap_or_else(|_| panic!("{member} must be readable"));
        stripped.push_str(&strip_comments(&text));
        stripped.push('\n');
    }

    let mut sanctioned_seen = [false; SANCTIONED_FREE_TEXT_PARAMS.len()];
    for (function, params) in crate_function_params(&stripped) {
        for (param, param_type) in params {
            if !FREE_TEXT_PARAM_TYPES.contains(&param_type.as_str()) {
                continue;
            }
            let index =
                SANCTIONED_FREE_TEXT_PARAMS
                    .iter()
                    .position(|(sanctioned_fn, sanctioned_param)| {
                        *sanctioned_fn == function && *sanctioned_param == param
                    });
            assert!(
                index.is_some(),
                "`{function}({param}: {param_type})` is a free-text \
                 payload parameter in the logging family: the facade \
                 takes typed parameters only (SEC-008 — paths, codes, \
                 IDs, closed enums; see the module docs and D-553). \
                 Either type the payload or add the (function, \
                 parameter) pair to the sanctioned list WITH a \
                 recorded reason",
            );
            sanctioned_seen[index.expect("checked above")] = true;
        }
    }
    for (seen, (function, param)) in sanctioned_seen.iter().zip(SANCTIONED_FREE_TEXT_PARAMS) {
        assert!(
            seen,
            "the sanctioned entry `logging::{function}({param})` matches no \
             live free-text parameter in the logging family — the \
             signature changed or moved modules; prune the list or \
             re-point the sanction",
        );
    }
}

#[test]
fn the_facade_pin_parser_sees_every_signature_spelling() {
    // The round-1 P2-3 fix, red-first on the old parser: synthetic
    // signatures over the spellings a future facade edge could take —
    // an `async fn` (the old needle `pub(crate) fn ` never matched
    // it), a generic whose own parens sit before the parameter list
    // (the old scan closed on `Fn(` and lost the parameters), a
    // lifetime-annotated `&'a str` (the old exact-string comparison
    // passed it), and a multi-line parameter list. Each must reach
    // the parser with its parameters intact.
    let source = "\
pub(crate) async fn edge_a(message: &str) {}
pub(crate) fn edge_b<F: Fn(&str) -> bool>(f: F, note: &'a str) {}
pub(crate) const unsafe fn edge_c(
    payload: Option<&'static str>,
) {}
pub(crate) fn edge_d(typed: &Path, count: usize) {}
";
    let functions = crate_function_params(source)
        .into_iter()
        .collect::<std::collections::BTreeMap<_, Vec<(String, String)>>>();
    assert_eq!(
        functions["edge_a"],
        vec![("message".to_owned(), "&str".to_owned())],
        "an async edge's &str parameter is seen and banned"
    );
    assert_eq!(
        functions["edge_b"],
        vec![
            ("f".to_owned(), "F".to_owned()),
            ("note".to_owned(), "&str".to_owned()),
        ],
        "a generic's own parens do not hide the parameter list, and the \
         lifetime-annotated spelling normalizes to &str"
    );
    assert_eq!(
        functions["edge_c"],
        vec![("payload".to_owned(), "Option<&str>".to_owned())],
        "qualifiers and multi-line signatures parse; &'static str \
         normalizes into the banned Option<&str>"
    );
    assert_eq!(
        functions["edge_d"],
        vec![
            ("typed".to_owned(), "&Path".to_owned()),
            ("count".to_owned(), "usize".to_owned()),
        ],
        "the plain spelling is unchanged"
    );
}

/// The T-765 recorded-sites table for the file-watch missing-state §10
/// edge: the three entry points that resolve `FileWatchState` through
/// `SessionState::missing` and log the D-037 envelope without awaiting
/// a caller. Keyed by the `file_watch` module's relative source key
/// (the pins' `/` spelling), each with its exact production call count.
///
/// The edge signature stays under the D-553 structural pin
/// (`logging_facade_signatures_carry_no_free_text_payloads`): its scan
/// reads every `pub(crate)` signature in the logging family, so
/// `file_watch_state_missing(error: &AppError)` is covered with no name
/// list. This table records the SITES — the side the signature pin
/// cannot see — so a site drifting back to `file_watch_pass_failed` or
/// a fourth unrecorded caller reddens here.
const FILE_WATCH_STATE_MISSING_SITES: [(&str, usize); 2] =
    [("file_watch/seam.rs", 1), ("file_watch/service.rs", 2)];

#[test]
fn file_watch_state_missing_edge_stays_at_the_recorded_sites() {
    // T-765's structural pin (closing D-662's P3-3 follow-up): every
    // production call of the dedicated missing-state edge in the
    // `file_watch` modules must match the recorded table, the edge
    // must still be defined in `logging.rs` with its typed `&AppError`
    // signature, and the pass-failure edge must keep its five
    // pass-loop sites (no missing-state site may drift back to it).
    // The scan cuts `#[cfg(test)]` items and comments, so the test
    // fixtures' calls do not count; the scope filter (`file_watch/`
    // only) already excludes this file, and `joined_needle` keeps the
    // house no-self-match idiom in case the scan widens later.
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let src_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let missing_needle = joined_needle(&["file_watch_state", "_missing("]);
    let pass_failed_needle = joined_needle(&["file_watch_pass", "_failed("]);
    let mut missing_found = std::collections::BTreeMap::new();
    let mut pass_failed_found = std::collections::BTreeMap::new();
    let mut scanned = 0usize;
    for file in &files {
        let Ok(relative) = file.strip_prefix(&src_root).map(relative_source_key) else {
            continue;
        };
        if !relative.starts_with("file_watch/") {
            continue;
        }
        scanned += 1;
        let text = std::fs::read_to_string(file)
            .unwrap_or_else(|_| panic!("`{relative}` must be readable"));
        let production = strip_cfg_test_items(&strip_comments(&text));
        let missing_count = production.matches(&missing_needle).count();
        if missing_count > 0 {
            missing_found.insert(relative.clone(), missing_count);
        }
        let pass_failed_count = production.matches(&pass_failed_needle).count();
        if pass_failed_count > 0 {
            pass_failed_found.insert(relative, pass_failed_count);
        }
    }
    assert_eq!(
        scanned, 5,
        "the file_watch directory must hold the five recorded modules"
    );

    let logging_path = files
        .iter()
        .find(|file| file.ends_with("src-tauri/src/logging.rs"))
        .expect("the source walker must list logging.rs");
    let logging_text = std::fs::read_to_string(logging_path)
        .unwrap_or_else(|_| panic!("logging.rs must be readable"));
    let logging_stripped = strip_comments(&logging_text);
    let edge_params = crate_function_params(&logging_stripped)
        .into_iter()
        .find(|(name, _)| name == "file_watch_state_missing")
        .map(|(_, params)| params)
        .expect("logging.rs must define the typed file_watch_state_missing edge");
    assert_eq!(
        edge_params,
        vec![("error".to_owned(), "&AppError".to_owned())],
        "`file_watch_state_missing` takes only `error: &AppError` (D-553)"
    );

    let recorded: std::collections::BTreeMap<String, usize> = FILE_WATCH_STATE_MISSING_SITES
        .iter()
        .map(|(file, count)| ((*file).to_owned(), *count))
        .collect();
    assert_eq!(
        missing_found, recorded,
        "the file-watch missing-state edge call sites must match the recorded table \
         exactly: a site reverting to the pass-failure edge, a dropped call, or a new \
         unrecorded caller is a conscious edit that must update this table"
    );
    let recorded_passes: std::collections::BTreeMap<String, usize> =
        [("file_watch/service.rs".to_owned(), 5)]
            .into_iter()
            .collect();
    assert_eq!(
        pass_failed_found, recorded_passes,
        "the pass-failure edge keeps exactly its five pass-loop sites in service.rs — \
         missing-state sites belong to file_watch_state_missing"
    );
}

#[test]
fn app_log_dir_is_never_called() {
    // Arrange & Act: every workspace `.rs` source with line and block
    // comments stripped — the honest precision for this pin, in both
    // directions: `data_dirs.rs` and `logging.rs` legitimately *explain*
    // the rejection of `app_log_dir()` in their docs (prose, stripped),
    // while an actual wiring would be live code
    // (`app.path().app_log_dir()`), which stripping keeps visible. `logging.rs`
    // itself is scanned — it is exactly where a "convenience" switch to
    // the Tauri default would land.
    let files = workspace_rust_sources();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = strip_comments(&text);
        assert!(
            !stripped.contains("app_log_dir"),
            "`{}` must not call `app_log_dir()`: the file log is written \
             to `<data dir>/logs/` (spec §5.5) on every OS — on macOS the \
             Tauri default would move it to `~/Library/Logs/…`, away from \
             the data directory the spec pins (D-027; the manual \
             per-OS smoke run checks the file location)",
            file.display()
        );
    }
}

#[test]
fn workspace_sources_contain_no_network_client_code() {
    // Arrange & Act: every workspace `.rs` source (comments stripped —
    // the honest precision of the sibling scans: prose explaining the
    // network ban in a module's docs must not trip the pin, while an
    // actual wiring is live code). `*_tests.rs` files never ship
    // (cfg(test)) and are exempt, like every other scan in this module.
    // No file is exempt otherwise: not the `updater` module (the plugin
    // is reached through its API — `UpdaterExt` — which is not a client
    // spelling), not the build script, not the library crates.
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    // The needles: the common spellings that open or drive a network
    // client — the HTTP client crates by name (the plugin's own
    // `reqwest` included: if app code ever touches the client crate
    // directly, that is network code leaving the plugin's API), the
    // raw std sockets and their module path, the alternative client
    // crates' namespaces, and the libc socket syscalls (libc itself is
    // a legitimate direct dependency here). Not an exhaustive blacklist
    // of everything socket-shaped: a NEW networked crate is a
    // dependency decision behind rule 9 and cargo-deny, and this pin's
    // job is to keep the app's own code free of the known clients — a
    // needle planted in a dependency's sources is out of scope either
    // way. A `Url::parse` or an `http::` type alone is NOT a needle:
    // parsing and header types are not connections; the pin trips on
    // code that can move bytes to the network.
    let network_needles = [
        "reqwest",
        "ureq",
        "isahc",
        "attohttpc",
        "surf::",
        "curl::",
        "hyper::",
        "hyper_util::",
        "socket2::",
        "tungstenite::",
        "quinn::",
        "tonic::",
        "libc::socket",
        "libc::connect",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "SocketAddr",
        "std::net",
    ];
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = strip_comments(&text);
        for needle in network_needles {
            assert!(
                !stripped.contains(needle),
                "`{}` must not use `{needle}` (live code): NFR-012/013 — \
                 the app's only network use is the updater plugin's own \
                 check/download of the signed artifact, reached through \
                 the plugin API from `src-tauri/src/updater.rs`; any \
                 other network code belongs there or nowhere (SEC-004)",
                file.display()
            );
        }
    }
}

#[test]
fn raw_owner_only_modes_live_only_in_the_perms_module() {
    // The D-540/T-598 invariant, machine-pinned (T-663/D-639): the
    // SEC-007 raw owner-only mode values (`0o700`, `0o600`) exist only
    // in the fs mode primitive (`crates/eunomia-fs/src/perms.rs`).
    // Comments are stripped (docs legitimately spell the modes) and
    // cfg(test) items are cut (inline test fixtures use their own mode
    // bits); test files and test directories never ship. Strict: no
    // store exception remains — T-657 (75ef1c0) moved the store's last
    // mode helper onto the primitive.
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    // The walker builds this path with the same `manifest_dir/../crates`
    // prefix (`workspace_rust_sources`), so the comparison is the exact
    // repo-relative file (not a bare `perms.rs` suffix that a second
    // crate could inherit).
    let exempt = manifest_dir.join("../crates/eunomia-fs/src/perms.rs");
    let needles = ["0o700", "0o600", "0o0700", "0o0600"];
    let files = workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let mut scanned_production = 0usize;
    let mut exempt_seen = false;
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        if file
            .components()
            .any(|component| component.as_os_str() == "tests")
        {
            continue;
        }
        let text = std::fs::read_to_string(file).unwrap_or_else(|_| {
            panic!("a listed source file must be readable: {}", file.display())
        });
        let production = strip_cfg_test_items(&strip_comments(&text));
        if file == &exempt {
            exempt_seen = true;
            // Control: the exemption is real, not vacuous — the
            // primitive must still carry the raw owner-only values the
            // scan hunts everywhere else. A lost needle or a moved
            // definition reddens here.
            for needle in ["0o700", "0o600"] {
                assert!(
                    production.contains(needle),
                    "the exemption's control: `{}` must still carry the raw \
                     `{needle}` owner-only mode (a lost needle would make the \
                     scan vacuous)",
                    file.display()
                );
            }
            continue;
        }
        scanned_production += 1;
        for needle in needles {
            assert!(
                !production.contains(needle),
                "`{}` must not spell the raw owner-only mode `{needle}`: \
                 SEC-007's modes live only in \
                 `crates/eunomia-fs/src/perms.rs` (call \
                 `perms::set_owner_only` with `OwnerOnlyMode`); this is the \
                 D-540/T-598 invariant machine-pinned by T-663 (D-639)",
                file.display()
            );
        }
    }
    assert!(
        exempt_seen,
        "the walker must have scanned the exempt mode primitive `{}` — \
         a moved or renamed file must be a conscious edit of this pin",
        exempt.display()
    );
    assert!(
        scanned_production > 0,
        "the scan must have checked non-exempt production sources"
    );
}

#[test]
fn log_internal_errors_stays_off_in_the_shared_subscriber_builder() {
    // Arrange & Act: `logging.rs`, compile-time constant, with comments
    // stripped. The fmt layer's writer-error fallback is an `eprintln!`
    // that panics on an unusable stderr (a Windows GUI release build has
    // none), and `panic = "abort"` turns that into a process abort —
    // the no-panic contract is a vendored-source fact that a unit test
    // cannot reproduce (the test harness keeps stderr writable), so the
    // flag is pinned textually instead, like the Windows manifest facts.
    // Exactly once: all three construction sites go through the one
    // shared `fmt_subscriber`, so a second occurrence means someone
    // built a subscriber outside the shared path.
    let logging = strip_comments(include_str!("logging.rs"));
    assert_eq!(
        logging.matches(".log_internal_errors(false)").count(),
        1,
        "the shared subscriber builder must keep `.log_internal_errors(false)`: \
         the fmt layer's default writer-error fallback is an `eprintln!` that \
         panics on an unusable stderr — fatal under `panic = \"abort\"` \
         exactly in the degraded states this code exists for (D-032)"
    );
}

#[test]
fn config_load_warning_keeps_its_single_caller() {
    // Arrange & Act: every workspace `.rs` source (raw text). The
    // `config_load_warning` helper is the facade's one `&str`-carrying
    // exception (config diagnostics, the D-028 deliberate carve-out);
    // Rust visibility cannot restrict its callers within the crate, so
    // the caller set is pinned instead: the definition/test site
    // (`logging.rs`) and the config seam's `emit_warnings`
    // (`config.rs`). A new caller anywhere else — e.g. a future task
    // funneling some other free text through the exception — must
    // consciously edit this pin and justify itself against SEC-008.
    // `*_tests.rs` files are exempt: they never ship, and this pin's
    // own needle lives in one.
    let files = workspace_rust_sources();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        if !text.contains("config_load_warning") {
            continue;
        }
        assert!(
            file.ends_with("src-tauri/src/logging.rs") || file.ends_with("src-tauri/src/config.rs"),
            "`{}` must not reference `config_load_warning`: it is the \
             config-seam-only exception to the typed SEC-008 facade \
             (D-028/D-032) — new warning kinds get their own typed helper \
             in `logging.rs`, never free text through this one",
            file.display()
        );
    }
}

#[test]
fn main_window_minimum_size_is_960_by_600() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let window = main_window(&config);

    // Assert: UI-001 (§11.1) caps the smallest allowed window at
    // 960×600. Tauri passes these keys to the OS window manager as hard
    // minimum-size constraints (see the module docs), so pinning the
    // keys pins the "cannot be resized below it on any OS" criterion.
    assert_eq!(
        window_field(window, &["minWidth", "min-width"]),
        MIN_WINDOW_WIDTH,
        "the `main` window minimum width must be {MIN_WINDOW_WIDTH} (UI-001)"
    );
    assert_eq!(
        window_field(window, &["minHeight", "min-height"]),
        MIN_WINDOW_HEIGHT,
        "the `main` window minimum height must be {MIN_WINDOW_HEIGHT} (UI-001)"
    );
}

#[test]
fn main_window_start_size_is_not_below_the_minimum() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let window = main_window(&config);
    let width = window_field(window, &["width"]);
    let height = window_field(window, &["height"]);

    // Assert: the window opens at this size before any user resize, so
    // the startup size must honor the UI-001 minimum too — a smaller
    // start would show an undersized window on first launch. The exact
    // value is a free choice; only the floor is the requirement.
    assert!(
        width >= MIN_WINDOW_WIDTH,
        "the `main` window start width {width} must be at least \
         {MIN_WINDOW_WIDTH} (UI-001)"
    );
    assert!(
        height >= MIN_WINDOW_HEIGHT,
        "the `main` window start height {height} must be at least \
         {MIN_WINDOW_HEIGHT} (UI-001)"
    );
}

#[test]
fn main_window_startup_overflow_is_prevented() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let window = main_window(&config);

    // Assert: the startup size (1280×800) exceeds some common work areas
    // (1920×1080 at 150% scaling is ~1280×688), and tauri clamps the
    // startup frame to the work area only when `preventOverflow` is set —
    // never letting the clamp undercut the 960×600 minimum. This is the
    // D-021 decision, so the key must stay on.
    let prevent_overflow = window["preventOverflow"]
        .as_bool()
        .or_else(|| window["prevent-overflow"].as_bool())
        .expect(
            "the `main` window must set `preventOverflow` (or \
             `prevent-overflow`) to a boolean",
        );
    assert!(
        prevent_overflow,
        "the `main` window must keep `preventOverflow` enabled: without \
         it a 1280×800 startup frame can push the sync panel (MAIN-025) \
         off-screen on small or scaled work areas (D-021)"
    );
}

#[test]
fn no_window_forces_devtools() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let windows = config["app"]["windows"]
        .as_array()
        .expect("tauri.conf.json should declare `app > windows` as an array");

    // Assert: `devtools: true` on a window declaration enables the web
    // inspector for that window (tauri forwards the key into the
    // `devtools` webview attribute), which matters the moment the
    // release `devtools` feature is ever turned on — in debug builds the
    // inspector is attached anyway unless the key says otherwise. The
    // key must stay unset or false on every window, so the inspector
    // remains debug-only (SEC-002).
    for window in windows {
        let label = window["label"].as_str().unwrap_or("main");
        let forced = window
            .get("devtools")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
        assert!(
            !forced,
            "the `{label}` window must not set `devtools: true`: the web \
             inspector is debug-only (SEC-002)"
        );
    }
}

#[test]
fn main_window_is_built_by_the_setup_hook_not_the_config_pass() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let window = main_window(&config);

    // Assert: `create: false` stops tauri's automatic window build —
    // the setup hook builds the `main` window itself (lib.rs's
    // `create_main_window`, T-602/D-570) so the navigation
    // allow-list (`on_navigation`) is attached, which the config
    // pass cannot express. An omitted key would default to `true`
    // (serde's `default_true`, tauri-utils `src/config.rs:1977`):
    // tauri would build an UNGUARDED window before the hook's
    // guarded build then fails on the duplicate label — this pin
    // turns that misconfiguration red before it ever boots.
    let create = window
        .get("create")
        .and_then(|value| value.as_bool())
        .unwrap_or(true);
    assert!(
        !create,
        "the `main` window must keep `create: false`: the hook \
         builds it so the navigation allow-list is attached \
         (T-602/D-570) — a config-pass build would come up \
         unguarded"
    );
}

#[test]
fn the_setup_hook_wires_the_window_with_the_navigation_allow_list() {
    // Arrange & Act: `lib.rs`, compile-time constant, with line and
    // block comments stripped so prose about the window cannot
    // satisfy the pin (the D-143 wiring-pin shape). The markers are
    // the window-side guard's whole wiring, in file order: the
    // hook's `create_main_window` call (deleting it — or gating it
    // behind a mode — leaves every other test green and the app
    // windowless, the round-1 review's P3-1), the `cfg!(dev)` gate
    // (swapped for `true`, the dev origin is admitted in
    // production), the `build.dev_url` read (the value the gate
    // guards), and the `on_navigation` attach delegating to
    // `is_app_origin` (the guard itself). The predicate's own
    // behavior is the `lib.rs` URL table; this pin is the wiring
    // that takes it to the real webview.
    let lib = strip_comments(include_str!("lib.rs"));
    let markers = [
        "create_main_window(app)?;",
        "let dev_url = if cfg!(dev) {",
        "handle.config().build.dev_url.clone()",
        ".on_navigation(move |url| is_app_origin(url, dev_url.as_ref()))",
    ];
    let positions: Vec<usize> = markers
        .iter()
        .map(|marker| {
            assert_eq!(
                lib.matches(marker).count(),
                1,
                "lib.rs must contain `{marker}` exactly once, live (a \
                 commented-out or duplicated line must not count)"
            );
            lib.find(marker)
                .expect("the exactly-once check above guarantees one match")
        })
        .collect();

    // Assert: the guard is wired in the hook, and its pieces stay
    // together in the builder function — the dev gate before the
    // URL read it guards, the attach last, on the built window.
    // Honest boundary, same as the other wiring pins: this proves
    // the wiring exists and stays wired, not that the webview
    // honors it — the runtime half is the manual smoke item
    // (docs/manual-smoke.md section 20) plus D-570's recorded
    // residual.
    for pair in positions.windows(2) {
        assert!(
            pair[0] < pair[1],
            "lib.rs must call `create_main_window` in `setup` and wire \
             the navigation guard inside it (dev gate → dev URL read → \
             `on_navigation`); marker positions: {positions:?}"
        );
    }
}

#[test]
fn main_window_never_sets_the_https_scheme_spelling() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let window = main_window(&config);

    // Assert: `useHttpsScheme` (serde alias `use-https-scheme`,
    // default `false`, tauri-utils `src/config.rs:2223`) switches
    // the Windows/Android embedded-assets origin to
    // `https://tauri.localhost` — which `is_app_origin` deliberately
    // does NOT admit (D-570 reading 2). Flipping it on would make
    // the allow-list refuse the app's own first navigation and open
    // a blank window: this pin turns that flip red here, forcing the
    // allow-list to be widened consciously instead.
    for key in ["useHttpsScheme", "use-https-scheme"] {
        let forced = window.get(key).and_then(|value| value.as_bool());
        assert!(
            forced.is_none_or(|value| !value),
            "the `main` window must not set `{key}: true`: the \
             navigation allow-list admits the portless `http` spelling \
             only (D-570) — widening it is a conscious decision, not a \
             config side effect"
        );
    }
}

#[test]
fn csp_is_set_and_defaults_to_self() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .map(str::trim)
        .filter(|csp| !csp.is_empty())
        .expect(
            "app > security > csp must be a non-empty policy string: with \
             `null` (or an empty string) the webview ships without a CSP \
             and every origin is allowed (SEC-002)",
        );

    // Assert: the SEC-002 baseline — the fallback directive locks the
    // webview to the app bundle unless a directive says otherwise.
    assert!(
        csp.contains("default-src 'self'"),
        "the CSP must contain `default-src 'self'` (SEC-002), got: {csp}"
    );
}

#[test]
fn csp_blocks_remote_scripts_styles_and_images() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .expect("app > security > csp must be a policy string (SEC-002)");
    let directives = csp_directives(csp);

    // Assert: SEC-002 names scripts, styles, and images explicitly, so
    // the three directives must exist on their own — not merely via the
    // `default-src` fallback — and must be closed over `'self'`. The
    // explicit directives also keep those resource types locked if
    // `default-src` is ever relaxed for another feature.
    for directive in ["script-src", "style-src", "img-src"] {
        let sources = directives
            .iter()
            .find(|(name, _)| *name == directive)
            .map(|(_, sources)| sources)
            .unwrap_or_else(|| {
                panic!(
                    "the CSP must declare `{directive}` explicitly (SEC-002), \
                     got: {csp}"
                )
            });
        assert_csp_sources_are_local(directive, sources);
    }
}

#[test]
fn csp_has_no_remote_sources_in_any_directive() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .expect("app > security > csp must be a policy string (SEC-002)");
    let directives = csp_directives(csp);

    // Assert: sweep every directive — including ones added later — so a
    // remote source cannot sneak in under a directive this suite does not
    // name (SEC-004: network use belongs to the Rust updater, not the
    // webview).
    for (name, sources) in &directives {
        assert_csp_sources_are_local(name, sources);
    }
}

#[test]
fn csp_declares_the_hardening_directives() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .expect("app > security > csp must be a policy string (SEC-002)");
    let directives = csp_directives(csp);

    // Assert: D-022 adds four directives beyond the resource types
    // because they either do not fall back to `default-src`
    // (`base-uri`, `form-action`) or must be off outright (`object-src`,
    // `frame-src`). Each is pinned to its exact single source so that
    // removing — not just weakening — the directive turns this red.
    let expected = [
        ("object-src", &["'none'"][..]),
        ("base-uri", &["'self'"]),
        ("form-action", &["'self'"]),
        ("frame-src", &["'none'"]),
    ];
    for (name, expected_sources) in expected {
        let sources = directives
            .iter()
            .find(|(directive, _)| *directive == name)
            .map(|(_, sources)| sources.as_slice())
            .unwrap_or_else(|| {
                panic!(
                    "the CSP must declare `{name}` explicitly (D-022), \
                     got: {csp}"
                )
            });
        assert!(
            sources == expected_sources,
            "the CSP `{name}` directive must be exactly \
             `{}` (D-022), got: {csp}",
            expected_sources.join(" ")
        );
    }
}

#[test]
fn dangerous_csp_modification_stays_unset() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();

    // Assert: `dangerousDisableAssetCspModification` would stop tauri
    // from appending its nonces/hashes to `script-src`/`style-src`,
    // breaking tauri's own injected bootstrap code under the strict
    // policy. The key must be absent (`Null`) in both spellings serde
    // accepts (camelCase plus the kebab-case alias), like the
    // neighboring data-directory-override pin. Tauri v2 has no
    // `dangerousRemoteDomainIpcAccess` anymore (a v1 key; the v2 config
    // is `deny_unknown_fields` and rejects it at build time), so there
    // is nothing to pin on that side.
    for key in [
        "dangerousDisableAssetCspModification",
        "dangerous-disable-asset-csp-modification",
    ] {
        assert!(
            config["app"]["security"][key].is_null(),
            "app > security > {key} must stay unset: it would strip the \
             nonce/hash injection tauri applies to this CSP (SEC-002)"
        );
    }
}

#[test]
fn dev_csp_stays_unset() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();

    // Assert: D-022 pins exactly one policy for the app. Desktop dev
    // never reaches the config CSP anyway (the webview loads the Vite
    // server URL directly), so a `devCsp` could only diverge the policy
    // — it must stay unset in both spellings serde accepts (`devCsp`,
    // alias `dev-csp`).
    for key in ["devCsp", "dev-csp"] {
        assert!(
            config["app"]["security"][key].is_null(),
            "app > security > {key} must stay unset: D-022 keeps a single \
             static CSP (SEC-002)"
        );
    }
}

#[test]
fn csp_keeps_the_ipc_fetch_transport_allowed() {
    // Arrange & Act: the real configuration file the app is built from.
    let config = tauri_conf();
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .expect("app > security > csp must be a policy string (SEC-002)");
    let directives = csp_directives(csp);

    // Assert: tauri's IPC script fetches `ipc://localhost/<command>`
    // (`http://ipc.localhost/<command>` on Windows) as its primary
    // transport, and `fetch` is governed by `connect-src`. The directive
    // must exist and list both IPC endpoints: without them every invoke
    // first fails a CSP-blocked fetch and then latches the postMessage
    // fallback, which silently drops the response channel — a slower
    // path for exactly the large payloads (matrix, preview HTML) this
    // app plans.
    let sources = directives
        .iter()
        .find(|(name, _)| *name == "connect-src")
        .map(|(_, sources)| sources)
        .unwrap_or_else(|| {
            panic!(
                "the CSP must declare `connect-src` with the tauri IPC \
                 transports (D-022), got: {csp}"
            )
        });
    for required in ["ipc:", "http://ipc.localhost"] {
        assert!(
            sources.contains(&required),
            "`connect-src` must allow `{required}` — the tauri IPC fetch \
             transport (D-022), got: {csp}"
        );
    }
    assert_csp_sources_are_local("connect-src", sources);
}

#[test]
fn manifest_enables_no_devtools_feature() {
    // Arrange & Act: the whole `src-tauri/Cargo.toml`, compile-time
    // constant.
    let manifest = crate_manifest();

    // Assert: tauri gates DevTools behind its `devtools` cargo feature —
    // without it the web inspector only exists in debug builds
    // (`WindowConfig::devtools` docs: "works in debug builds, but
    // requires `devtools` feature flag in release builds"). The word
    // must not appear in the manifest at all: a `features =
    // ["devtools"]` under any section — `[dependencies]`, a
    // target-specific table, or `[features]` — would re-enable the
    // inspector and violate SEC-002. The bare-word match is deliberately
    // conservative: even a comment mentioning `devtools` turns this red
    // and forces a conscious edit.
    assert!(
        !manifest.contains("devtools"),
        "src-tauri/Cargo.toml must not enable the tauri `devtools` \
         feature anywhere: release builds ship without the web \
         inspector (SEC-002)"
    );
}

#[test]
fn no_deep_link_plugin_is_registered() {
    // Arrange & Act: both registration paths a deep link could take —
    // the plugin crate anywhere in src-tauri/Cargo.toml and a `plugins`
    // entry in tauri.conf.json.
    let manifest = crate_manifest();
    let config = tauri_conf();

    // Assert: SEC-004 — there are no deep links. Wiring one up needs the
    // `tauri-plugin-deep-link` crate in either spelling, in any section.
    assert!(
        !manifest.contains("deep-link")
            && !manifest.contains("deep_link")
            && !manifest.contains("deeplink"),
        "src-tauri/Cargo.toml must not depend on a deep-link plugin \
         crate (SEC-004: no deep links)"
    );

    // ... or a plugin configuration entry. Matching on the key substring
    // keeps the check open to plugins added later (the updater is the
    // only `plugins` entry today and passes), while still catching a
    // deep-link config block.
    if let Some(plugins) = config["plugins"].as_object() {
        for key in plugins.keys() {
            assert!(
                !key.to_lowercase().contains("deep"),
                "tauri.conf.json `plugins` must not configure a deep-link \
                 plugin (SEC-004: no deep links), found: {key}"
            );
        }
    }
}

/// The exact set of Tauri plugins this app may wire (spec §5.3
/// technologies table): folder picking, updates, second-launch detection,
/// and "open the data folder" — every one invoked from Rust only
/// (SEC-001). `fs` and `shell` are banned outright by SEC-001.
const ALLOWED_PLUGIN_CRATES: &[&str] = &["dialog", "opener", "single-instance", "updater"];

/// Extracts every `tauri-plugin-<name>` crate name mentioned in the
/// manifest texts — the same conservative whole-file scan the devtools
/// and deep-link pins use, so a plugin crate hiding in a target-specific
/// dependency table (or a comment) is caught too. Both the `src-tauri`
/// and the workspace-root manifest are scanned: a plugin could otherwise
/// hide behind a `[workspace.dependencies]` alias
/// (`dialog = { workspace = true }`) that never spells the crate name in
/// `src-tauri/Cargo.toml`.
fn plugin_crate_names(manifest: &str) -> Vec<String> {
    let mut rest = manifest;
    let mut names = Vec::new();
    while let Some(start) = rest.find("tauri-plugin-") {
        let after = &rest[start + "tauri-plugin-".len()..];
        let token: String = after
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect();
        let name = token.trim_end_matches('-');
        if !name.is_empty() {
            names.push(name.to_string());
        }
        rest = after;
    }
    names.sort();
    names.dedup();
    names
}

/// Concatenates the `src-tauri` and workspace-root manifests for the
/// pins that must see a plugin (or an enabling feature) whichever of the
/// two files declares it.
fn manifest_texts() -> String {
    format!(
        "{}\n{}",
        include_str!("../Cargo.toml"),
        include_str!("../../Cargo.toml")
    )
}

#[test]
fn manifest_pins_the_exact_tauri_plugin_set() {
    // Arrange & Act: the `src-tauri` and workspace-root manifests,
    // compile-time constants.
    let manifest = manifest_texts();
    let names = plugin_crate_names(&manifest);
    let allowed: Vec<String> = ALLOWED_PLUGIN_CRATES
        .iter()
        .map(|s| s.to_string())
        .collect();

    // Assert: SEC-001 / §5.3 — exactly these four plugins and nothing
    // else, in any section of either manifest.
    assert_eq!(
        names, allowed,
        "the manifests must wire exactly {allowed:?} (spec §5.3): the \
         `fs` and `shell` plugins are banned outright (SEC-001) and no \
         other plugin crate is allowed"
    );
}

#[test]
fn manifest_enables_no_tray_support() {
    // Arrange & Act: the `src-tauri` and workspace-root manifests,
    // compile-time constants.
    let manifest = manifest_texts();

    // Assert: D-28 keeps the system tray out of v1. Tray support is not a
    // plugin crate — it is the `tray-icon` feature of the tauri crate
    // itself — so the exact-plugin-set pin cannot catch it; the bare-word
    // scan (deliberately matching comments too, like the devtools pin)
    // does.
    assert!(
        !manifest.contains("tray"),
        "the manifests must not enable tray support in any spelling \
         (tauri crate feature or plugin crate): the tray is out of v1 \
         (D-28)"
    );
}

/// Parses the workspace-root `package.json`, embedded at compile time.
fn frontend_manifest() -> Value {
    serde_json::from_str(include_str!("../../package.json"))
        .expect("package.json should be valid JSON")
}

/// Collects the `@tauri-apps/*` package names from one manifest section.
fn tauri_npm_packages(section: &Value) -> Vec<String> {
    section
        .as_object()
        .expect("the package.json section should be an object")
        .keys()
        .filter(|name| name.starts_with("@tauri-apps/"))
        .cloned()
        .collect()
}

#[test]
fn frontend_manifest_has_no_tauri_plugin_js_packages() {
    // Arrange & Act: the real `package.json` the frontend installs from.
    let manifest = frontend_manifest();
    let dependencies = tauri_npm_packages(&manifest["dependencies"]);
    let dev_dependencies = tauri_npm_packages(&manifest["devDependencies"]);

    // Assert: SEC-001 keeps every plugin on the Rust side, so the
    // frontend depends on the typed IPC core alone (`src/bindings.ts`
    // imports only `@tauri-apps/api/core`); the CLI stays a dev tool. An
    // `@tauri-apps/plugin-*` package here would put a plugin's JS API
    // back within the webview's reach — under any dependency section,
    // so the optional/peer sections must not exist at all.
    assert!(
        manifest["optionalDependencies"].is_null() && manifest["peerDependencies"].is_null(),
        "package.json must not carry optionalDependencies or \
         peerDependencies sections: they would escape the exact \
         dependencies/devDependencies pins below"
    );
    assert_eq!(
        dependencies,
        ["@tauri-apps/api"],
        "dependencies must carry exactly @tauri-apps/api among the \
         @tauri-apps/* packages: plugin JS packages are banned (SEC-001 — \
         plugins are invoked from Rust)"
    );
    assert_eq!(
        dev_dependencies,
        ["@tauri-apps/cli"],
        "devDependencies must carry exactly @tauri-apps/cli among the \
         @tauri-apps/* packages"
    );
}

/// Recursively lists every capability file tauri would load from
/// `src-tauri/capabilities/`, as paths relative to that directory.
/// `tauri-build` discovers `capabilities/**/*` — a recursive glob — and
/// loads every `json`/`toml`/`json5` file it matches, referenced from
/// `tauri.conf.json` or not, so the pin below must see exactly that set
/// (a second file, in any accepted format at any depth, would otherwise
/// grant permissions outside every pin). Schema files under a
/// `schemas/` subfolder are not special-cased: tauri ignores them, but
/// this repo has none, and adding one is a conscious edit.
fn capability_files() -> Vec<String> {
    const CAPABILITY_FILE_EXTENSIONS: &[&str] = &["json", "toml", "json5"];
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut files = Vec::new();
    fn walk(dir: &std::path::Path, root: &std::path::Path, files: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).expect("the capabilities directory should exist") {
            let path = entry
                .expect("every capabilities entry should be readable")
                .path();
            if path.is_dir() {
                walk(&path, root, files);
            } else if path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| CAPABILITY_FILE_EXTENSIONS.contains(&ext))
            {
                let relative = path
                    .strip_prefix(root)
                    .expect("walked paths are inside the capabilities root")
                    .to_string_lossy()
                    .replace('\\', "/");
                files.push(relative);
            }
        }
    }
    walk(&root, &root, &mut files);
    files.sort();
    files
}

#[test]
fn capability_grants_the_webview_only_event_listening() {
    // Arrange & Act: the real capability set tauri would load. The file
    // set itself is pinned to exactly one file — a second capability
    // file (any accepted extension, at any depth) cannot appear
    // unnoticed — and inline capabilities, which `tauri.conf.json` can
    // also carry under `app > security > capabilities` (tauri-utils
    // `CapabilityEntry`), are checked separately.
    let files = capability_files();
    let config = tauri_conf();
    assert_eq!(
        files,
        ["default.json"],
        "src-tauri/capabilities/ must contain exactly the pinned \
         `default.json` (any other json/toml/json5 file, at any depth, \
         would be loaded into the ACL and grant permissions outside \
         D-024)"
    );

    // Assert: SEC-001 / D-024 kept the grant empty until the first
    // frontend event consumer; T-246 (D-112's follow-up) extends it
    // consciously by exactly the event SUBSCRIPTION lifecycle. The
    // generated `events.stateProjectAvailability.listen()` reaches the
    // core event plugin's `plugin:event|listen` command, and the
    // unsubscribe handle it returns reaches `plugin:event|unlisten` —
    // a webview that could subscribe but not unsubscribe would leak a
    // listener per subscription, so the pin carries both halves. Note
    // the identifiers' real spelling: tauri 2.12.6's core event
    // permissions are `core:event:allow-listen`/`-unlisten` (there is no
    // `core:event:listen`; an unknown identifier fails the build).
    // Everything else — `core:event:allow-emit`, `-emit-to`, any
    // `opener:`/`dialog:`/`fs:`/`shell:` permission — stays denied:
    // plugins and emits belong to the Rust side, and application
    // commands are not capability-gated. Extend consciously — together
    // with this pin and D-024 — only when the frontend actually needs
    // one more permission.
    let raw = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities/default.json"),
    )
    .expect("capabilities/default.json should be readable");
    let capability: Value =
        serde_json::from_str(&raw).expect("capabilities/default.json should be valid JSON");
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("capabilities/default.json should list `permissions` as an array")
        .iter()
        .map(|value| {
            value
                .as_str()
                .expect("every capability permission must be a string identifier")
        })
        .collect();
    assert_eq!(
        permissions,
        ["core:event:allow-listen", "core:event:allow-unlisten"],
        "capabilities/default.json must grant the webview exactly the \
         event subscription lifecycle — `core:event:allow-listen` plus \
         `core:event:allow-unlisten` (T-246, D-112) — and nothing else: \
         SEC-001 keeps plugins and event emits on the Rust side, and \
         application commands are not capability-gated"
    );

    // Assert: no inline capability may slip past the file pins. A
    // non-empty inline array is a grant made outside D-024; a string
    // entry would merely reference a capability file, which the exact
    // file-set pin above already covers.
    let inline = config["app"]["security"]["capabilities"].as_array();
    assert!(
        inline.map(|entries| entries.is_empty()).unwrap_or(true),
        "app > security > capabilities must stay unset or empty: inline \
         capabilities would grant permissions outside the pinned \
         capability files (SEC-001 / D-024)"
    );
}

#[test]
fn app_defines_no_acl_manifest() {
    // Arrange & Act: the two places an application ACL manifest could
    // come from — a custom `permissions/` directory picked up by
    // tauri-build, and an explicit `Attributes::app_manifest` call in
    // `build.rs`. The Windows application manifest (T-009/NFR-023)
    // legitimately uses `WindowsAttributes::app_manifest` — the same
    // method name on an unrelated type — so the build-script pin below
    // distinguishes the two APIs instead of banning the bare substring
    // it once banned.
    let permissions_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("permissions");
    let build_script = include_str!("../build.rs");

    // Assert: the listen-only capability (D-024, extended by T-246
    // without touching application commands) only leaves application
    // commands callable while the app defines no ACL manifest of its
    // own. With one, tauri-build inserts `__app-acl__`, `has_app_acl`
    // flips true, and the invoke path starts gating every application
    // command the capability does not grant — the whole IPC surface
    // would die at runtime while every other test stays green. Granting
    // app commands consciously (permissions directory plus capability
    // entries) must update this test and D-024 together.
    assert!(
        !permissions_dir.exists(),
        "src-tauri/permissions/ must not exist: defining an app ACL \
         manifest would capability-gate every application command while \
         the capability grants no application-command permissions (D-024)"
    );
    // The ACL form needs an `AppManifest` value, and every spelling that
    // provides one names the struct (`AppManifest::new()`, `use
    // tauri_build::AppManifest`, ...). The one inference-based spelling
    // that would not (`.app_manifest(Default::default())`) is caught by
    // `build_script_wires_the_windows_manifest`, which requires exactly
    // one `.app_manifest(` call — the Windows one.
    assert!(
        !build_script.contains("AppManifest"),
        "build.rs must not declare an app ACL manifest \
         (tauri_build::Attributes::app_manifest with the AppManifest \
         struct): it would capability-gate every application command the \
         capability does not grant (D-024)"
    );
}

/// Strips `//` line comments and `/* ... */` block comments (nested
/// blocks included, as Rust nests them), leaving string, byte-string,
/// char and raw-string literals intact — the scanner is literal-aware
/// (D-229, the round-1 P2-1 fix).
///
/// Why literal-awareness is load-bearing: the previous delimiter-only
/// stripper treated any `//` or `/*` as a comment start — including
/// ones *inside* string literals. A URL literal cut the line at
/// `https:`, and a glob literal like `"**/*.md"` opened a phantom
/// block comment with no closing `*/`, silently dropping the rest of
/// the file: live network code after such a line was invisible to the
/// NFR-012/013 pin while it stayed green (reproduced by the round-1
/// reviewer with an exact replica, and now pinned red by the
/// `strip_comments` unit tests below).
///
/// Safety direction, deliberately: string and char literal *contents
/// are kept verbatim* (a marker or needle inside a literal is visible
/// to every scan — over-detection, a red pin and a conscious edit),
/// comment contents are dropped, and malformed literals fall back to
/// treating the opening quote as plain code (a raw newline inside a
/// `"…"` string, which valid Rust cannot contain, ends the literal
/// state) — no VALID RUST input shape can make the stripper swallow
/// live text silently (round-2 P3-3: the claim is scoped to
/// compiling sources, which is all the pins ever read; a malformed,
/// non-compiling input — an unterminated raw string or block comment
/// — keeps the scanner in that state to EOF and drops the tail, a
/// shape no walked file can be in). Raw strings `r"…"`/`r#"…"#` (and
/// the `br` byte form) keep their contents and may span newlines; a
/// `'` that does not close a char literal within the escape/scalar
/// bound is a lifetime and passes through.
///
/// Line endings normalize first: every `\r\n` pair folds to a single
/// `\n`, so a CRLF checkout (Git's `autocrlf` on windows-latest — CI
/// run 46170697061) reads exactly like the LF tree the pins' needles
/// were written against (`include_str!` and `read_to_string` both
/// hand the file's bytes verbatim, and a multi-line needle embeds
/// `\n`). On an LF tree the fold is a byte-for-byte no-op (no
/// workspace source commits a `\r`), and a lone `\r` is left
/// untouched — the same CRLF-only fold as `lib.rs`'s
/// bindings-freshness check and eunomia-store's variant-text
/// `fold_crlf` (§6.9).
///
/// Shared with the other test modules (`errors_tests.rs` pins its wiring
/// markers over comment-stripped sources the same way).
pub(crate) fn strip_comments(source: &str) -> String {
    /// The scanner state. `Block` carries the nesting depth, `Raw` the
    /// number of `#`s that must follow the closing quote.
    #[derive(Clone, Copy, PartialEq)]
    enum State {
        Code,
        Line,
        Block(usize),
        Str,
        Raw(usize),
    }

    // The CRLF fold runs on the whole input before any state sees it:
    // every scanner state survives it — a line comment's `\r` was
    // dropped content anyway, block contents are dropped either way,
    // raw strings keep their text with the line ending canonicalized
    // (a `\n`-embedded needle now matches their CRLF form too), and a
    // normal string's `\`-newline line-continuation pairs with the
    // `\n` exactly as on the LF tree (without the fold the escape arm
    // would swallow the lone `\r` and the bare `\n` would end the
    // literal early — the one place the fold changes `Str`-state
    // behavior, toward the LF tree's own answer; the crafted twin
    // fixture below pins it). The remaining arithmetic that could
    // shift is the char-literal/lifetime bound, and a compiling source
    // never puts a line break inside a `'…'` pair, so the documented
    // scope (compiling sources) is unaffected.
    let source = source.replace("\r\n", "\n");
    let bytes = source.as_bytes();
    let len = bytes.len();
    // The output is assembled byte-wise and converted at the end: byte
    // pushes never panic on multi-byte UTF-8 (which only ever reaches
    // the catch-all arms, since every state delimiter is ASCII), and a
    // malformed-escape split of a scalar degrades to a lossy
    // replacement instead of a panic.
    let mut out: Vec<u8> = Vec::with_capacity(len);
    let mut state = State::Code;
    let mut i = 0;

    /// A byte that may appear inside an identifier — a literal prefix
    /// (`r`, `br`) is only a prefix when the previous byte is not one
    /// of these, so `result` never starts a raw string.
    fn is_identifier_byte(byte: u8) -> bool {
        byte.is_ascii_alphanumeric() || byte == b'_'
    }

    while i < len {
        match state {
            State::Code => {
                match bytes[i] {
                    b'/' if i + 1 < len && bytes[i + 1] == b'/' => {
                        state = State::Line;
                        i += 2;
                    }
                    b'/' if i + 1 < len && bytes[i + 1] == b'*' => {
                        state = State::Block(1);
                        i += 2;
                    }
                    b'"' => {
                        out.push(b'"');
                        state = State::Str;
                        i += 1;
                    }
                    b'\'' => {
                        // A char literal is `'` + one escape (`\n`,
                        // `\xNN`, `\u{…}` — at most 11 content bytes) or
                        // one scalar (at most 4 bytes) + `'`. A `'` whose
                        // closing partner is farther away is a lifetime
                        // and stays code — the bound keeps `<'a>(… &'a`
                        // from being swallowed as one giant "literal".
                        let closing = bytes[i + 1..]
                            .iter()
                            .position(|byte| *byte == b'\'')
                            .map(|position| i + 1 + position);
                        let is_char_literal = match closing {
                            Some(j) if bytes[i + 1] == b'\\' => j - i <= 12,
                            Some(j) => j - i <= 5,
                            None => false,
                        };
                        if let Some(j) = closing.filter(|_| is_char_literal) {
                            out.extend_from_slice(&bytes[i..=j]);
                            i = j + 1;
                        } else {
                            out.push(b'\'');
                            i += 1;
                        }
                    }
                    b'r' | b'b' if i == 0 || !is_identifier_byte(bytes[i - 1]) => {
                        // A raw-string prefix at an identifier boundary:
                        // `r` (or `br`) followed by zero or more `#` and a
                        // `"`. `b"…"` alone is an escaped byte string —
                        // the quote itself enters `Str` on its own match
                        // arm, so only the raw forms take this path.
                        let mut j = i + if bytes[i] == b'b' { 1 } else { 0 };
                        let starts_with_r = j < len && bytes[j] == b'r';
                        if starts_with_r {
                            j += 1;
                            let mut hashes = 0usize;
                            while j < len && bytes[j] == b'#' {
                                hashes += 1;
                                j += 1;
                            }
                            if j < len && bytes[j] == b'"' {
                                out.extend_from_slice(&bytes[i..=j]);
                                state = State::Raw(hashes);
                                i = j + 1;
                                continue;
                            }
                        }
                        // Not a raw literal after all — plain identifier
                        // text; one byte passes through and scanning
                        // continues in `Code`.
                        out.push(bytes[i]);
                        i += 1;
                    }
                    _ => {
                        // Any other byte — including multi-byte UTF-8,
                        // whose continuation bytes never equal an ASCII
                        // delimiter — passes through as live text.
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            State::Line => {
                if bytes[i] == b'\n' {
                    out.push(b'\n');
                    state = State::Code;
                }
                i += 1;
            }
            State::Block(depth) => {
                if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
                    state = State::Block(depth + 1);
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
                    state = if depth > 1 {
                        State::Block(depth - 1)
                    } else {
                        State::Code
                    };
                    i += 2;
                } else {
                    i += 1;
                }
            }
            State::Str => {
                match bytes[i] {
                    b'\\' if i + 1 < len => {
                        out.extend_from_slice(&bytes[i..i + 2]);
                        i += 2;
                    }
                    b'"' => {
                        out.push(b'"');
                        state = State::Code;
                        i += 1;
                    }
                    b'\n' => {
                        // A raw newline cannot appear inside a normal
                        // string literal; ending the literal state here
                        // keeps the scanner from ever swallowing the rest
                        // of the file on malformed input.
                        out.push(b'\n');
                        state = State::Code;
                        i += 1;
                    }
                    _ => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            State::Raw(hashes) => {
                // The literal ends at `"` followed by exactly `hashes`
                // `#`s; any other byte (newlines included) is content.
                let close_end = i + hashes;
                if bytes[i] == b'"'
                    && close_end < len
                    && (1..=hashes).all(|offset| bytes[i + offset] == b'#')
                {
                    out.extend_from_slice(&bytes[i..=close_end]);
                    state = State::Code;
                    i = close_end + 1;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Removes `#[cfg(test)]` items from comment-stripped source (T-633,
/// D-628's unity-pin reader): a structural pin over production code
/// must not count the test seams that live inside production files —
/// `mod tests` / `test_support` modules, item-level `#[cfg(test)]`
/// functions, statement-level cfg branches, cfg'd enum variants and
/// match arms. A `#[cfg(test)]` attribute marks test-only code
/// whatever item kind follows, so every cut is sound in the safe
/// direction: the reader never decides what is "test-like", it only
/// removes what the attribute itself excludes from production builds.
///
/// Runs over the [`strip_comments`] output, so no comment text
/// remains — but string and char literal CONTENTS remain verbatim
/// (the D-263 contract), and the scanner below is literal-aware for
/// exactly that reason: a `{` inside a message literal (`"got: {log}"`)
/// or a char escape (`'\u{FFFD}'`) must not unbalance a cut, or the
/// cut would swallow LIVE code after the item — the silent
/// over-exemption direction the logging-anchor rule guards against
/// (round-1 P3-2's fail-loud posture: any shape the reader cannot
/// cut panics, reddening the pin, instead of cutting on anyway).
///
/// Each cut spans the attribute, any attributes that follow it, and
/// the item's own extent: to the first `;` for brace-less items
/// (`use`, `let`, a cfg'd statement), or to the brace-balanced end of
/// the first `{` — an enum variant's fields, a function's or module's
/// body, a match-arm pattern. A pattern cut continues through the
/// arm's `=>` body (a braced body balanced, an expression body to
/// its `,`), so an arm leaves no orphan half behind. The `_tests.rs`
/// FILE-name rule covers this file's own needles; the reader never
/// sees them.
///
/// Shared with `errors_tests.rs`'s unity pins the way
/// [`strip_comments`] is (this module is the readers' home; the
/// pins compose: `strip_comments` → `strip_cfg_test_items` →
/// needle scan).
pub(crate) fn strip_cfg_test_items(source: &str) -> String {
    const NEEDLE: &str = "#[cfg(test)]";
    let mut out = String::with_capacity(source.len());
    let mut rest = source;
    loop {
        let Some(at) = rest.find(NEEDLE) else {
            out.push_str(rest);
            return out;
        };
        out.push_str(&rest[..at]);
        // The attribute itself, then any whitespace and further
        // attributes, then the item.
        let head = skip_attribute(&rest[at..]);
        let mut next = item_end(head).unwrap_or_else(|| {
            panic!(
                "strip_cfg_test_items: a `#[cfg(test)]` item with no \
                 `{{` or `;` before its container closes — the reader \
                 cannot cut it; extend it consciously, do not widen \
                 the exemption silently"
            )
        });
        // A match-arm pattern cut continues into the arm's body, so
        // no orphan `=> { … }` stays behind for the needle scans.
        if next.trim_start().starts_with("=>") {
            let body = next.trim_start()["=>".len()..].trim_start();
            next = arm_body_end(body).unwrap_or_else(|| {
                panic!(
                    "strip_cfg_test_items: a cfg(test) match arm whose \
                     body shape the reader cannot cut — extend it \
                     consciously, do not widen the exemption silently"
                )
            });
        }
        rest = next;
    }
}

/// Skips one `#[…]` attribute (the slice starts at its `#[`) plus any
/// whitespace and attributes that follow, returning the slice at the
/// item's head. Bracket-balanced so an attribute carrying brackets
/// still ends at its own `]`.
fn skip_attribute(start: &str) -> &str {
    debug_assert!(start.starts_with("#["));
    let bytes = start.as_bytes();
    let mut depth = 0usize;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'[' => depth += 1,
            b']' => {
                depth -= 1;
                if depth == 0 {
                    let mut rest = &start[i + 1..];
                    loop {
                        let trimmed = rest.trim_start();
                        if trimmed.starts_with("#[") {
                            rest = skip_attribute(trimmed);
                        } else {
                            return trimmed;
                        }
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }
    panic!("strip_cfg_test_items: an attribute with no closing `]`");
}

/// The item's extent: everything from its head to the first `;`
/// (a brace-less item), to the end of the first `{`-opened block
/// (brace-balanced, literal-aware) — and past a trailing `;` when
/// one follows the block (a use-tree's own separator, round-1
/// P3-3: no orphan `;` stays behind; a `let` with a struct literal
/// cuts whole the same way) — or, for a match arm with an
/// EXPRESSION body, past the arm's `,`: an arm's comma always
/// follows its `=>`, while a comma inside an item head (generic
/// bounds, fn parameters) never does, so the `=>` test tells the
/// two apart and a head comma keeps the scan running. `None` when
/// the shape has neither before the container's `}` closes — the
/// caller panics (fail loud, never a silent over-exemption).
fn item_end(head: &str) -> Option<&str> {
    let bytes = head.as_bytes();
    let mut from = 0;
    loop {
        let stop = scan_item_bytes(bytes, from, |b| matches!(b, b';' | b'{' | b'}' | b','))?;
        let end = match bytes[stop] {
            b';' => stop + 1,
            b'{' => scan_balanced(bytes, stop)?,
            b',' if head[..stop].contains("=>") => return Some(&head[stop + 1..]),
            b',' => {
                from = stop + 1;
                continue;
            }
            _ => return None,
        };
        let rest = head[end..].trim_start();
        return Some(if let Some(stripped) = rest.strip_prefix(';') {
            stripped
        } else {
            &head[end..]
        });
    }
}

/// A match arm's body extent after `=>`: a braced body to its
/// balanced end, an expression body to the arm's `,`. The comma scan
/// is literal-aware but not paren-aware — a comma inside the body's
/// own parentheses would end the cut early, leaving orphan text in
/// the scan (the safe direction: over-counting needles reddens,
/// never silences).
fn arm_body_end(body: &str) -> Option<&str> {
    let bytes = body.as_bytes();
    let stop = scan_item_bytes(bytes, 0, |b| matches!(b, b',' | b'{' | b'}'))?;
    let end = match bytes[stop] {
        b',' => stop + 1,
        b'{' => scan_balanced(bytes, stop)?,
        _ => return None,
    };
    Some(&body[end..])
}

/// Scans forward from `start`, skipping string/char/raw literals
/// whole, until `stop_at` accepts the next code byte; returns its
/// index, or `None` at EOF. Byte-wise: literal contents may be any
/// UTF-8, and every delimiter the scanner tracks is ASCII.
fn scan_item_bytes(bytes: &[u8], start: usize, stop_at: impl Fn(u8) -> bool) -> Option<usize> {
    let mut i = start;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => i = skip_string(bytes, i),
            b'\'' if is_char_literal_at(bytes, i) => i = skip_char(bytes, i),
            b'r' if is_raw_open_at(bytes, i) => i = skip_raw(bytes, i),
            b => {
                if stop_at(b) {
                    return Some(i);
                }
                i += 1;
            }
        }
    }
    None
}

/// The index just past the `}` closing the `{` at `open`
/// (literal-aware; `None` at EOF).
fn scan_balanced(bytes: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0usize;
    let mut i = open;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => i = skip_string(bytes, i),
            b'\'' if is_char_literal_at(bytes, i) => i = skip_char(bytes, i),
            b'r' if is_raw_open_at(bytes, i) => i = skip_raw(bytes, i),
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                depth -= 1;
                i += 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => i += 1,
        }
    }
    None
}

/// A `"` at `i` opens a normal string; returns the index past its
/// closing quote (backslash escapes the next byte).
fn skip_string(bytes: &[u8], i: usize) -> usize {
    let mut k = i + 1;
    while k < bytes.len() {
        match bytes[k] {
            b'\\' => k += 2,
            b'"' => return k + 1,
            _ => k += 1,
        }
    }
    bytes.len()
}

/// A `'` at `i` opens a char literal (the caller classified it);
/// returns the index past its closing quote.
fn skip_char(bytes: &[u8], i: usize) -> usize {
    let mut k = i + 1;
    while k < bytes.len() && bytes[k] != b'\'' {
        k += if bytes[k] == b'\\' { 2 } else { 1 };
    }
    (k + 1).min(bytes.len())
}

/// An `r` at `i` opens a raw string (`r"…"`, `r#"…"#`); returns the
/// index past its closing quote and hashes.
fn skip_raw(bytes: &[u8], i: usize) -> usize {
    let mut j = i + 1;
    let mut hashes = 0usize;
    while bytes.get(j) == Some(&b'#') {
        hashes += 1;
        j += 1;
    }
    let mut k = j + 1;
    while k < bytes.len() {
        if bytes[k] == b'"' && bytes[k + 1..k + 1 + hashes].iter().all(|&b| b == b'#') {
            return k + 1 + hashes;
        }
        k += 1;
    }
    bytes.len()
}

/// Whether the `r` at `i` starts a raw string: at an identifier
/// boundary (so `bar`, `for` are not) and followed by `"` or `#`.
fn is_raw_open_at(bytes: &[u8], i: usize) -> bool {
    let boundary = i == 0 || (!bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'_');
    boundary && (bytes.get(i + 1) == Some(&b'"') || bytes.get(i + 1) == Some(&b'#'))
}

/// A `'` at `i` opens a char literal (vs a lifetime) when its closing
/// `'` sits within the escape/scalar bound — the stripper's own
/// classification, applied at the bytes the balancer walks.
fn is_char_literal_at(bytes: &[u8], i: usize) -> bool {
    let Some(closing) = bytes[i + 1..].iter().position(|b| *b == b'\'') else {
        return false;
    };
    let j = i + 1 + closing;
    if bytes[i + 1] == b'\\' {
        j - i <= 12
    } else {
        j - i <= 5
    }
}

#[test]
fn a_url_literal_does_not_blind_comment_stripping() {
    // Arrange & Act: the exact P2-1 shape — live code on the same line
    // after a `//` INSIDE a string literal, plus live text after a
    // `/*`-inside-a-string literal.
    let source = r#"let url = "https://api.example.com"; ureq::get(url);
let pattern = "**/*.md";
network_code_after_the_glob();
// a real comment
let live = "state://project-availability"; more_live_code();"#;

    // Assert: every live fragment stays visible — the old
    // delimiter-only stripper cut the first line at `https:` (dropping
    // `ureq::get(url);`) and treated the glob's `/*` as an unterminated
    // block comment, silently dropping the REST OF THE FILE; both made
    // the network-isolation pin blind while staying green.
    let stripped = strip_comments(source);
    assert!(
        stripped.contains("ureq::get(url);"),
        "live code after a `//` inside a string literal must stay visible: {stripped}"
    );
    assert!(
        stripped.contains("network_code_after_the_glob();"),
        "live code after a `/*` inside a string literal must stay visible (the old \
         stripper dropped the whole rest of the file here): {stripped}"
    );
    assert!(
        stripped.contains("more_live_code();"),
        "live code after a scheme-style string literal must stay visible: {stripped}"
    );
    assert!(
        stripped.contains("https://api.example.com"),
        "string literal contents are kept verbatim: {stripped}"
    );
}

#[test]
fn comments_are_still_stripped_including_nested_blocks() {
    // Arrange & Act: every comment form the pins rely on being removed.
    let source = "// ureq\nlet a = 1; /// doc ureq\n//! module ureq\n/* block ureq */ let b = 2;\nlet c = 3; /* outer /* nested */ still outer */ let d = 4;";

    // Assert: none of the needle-like text inside comments survives;
    // the code between them does; nested block comments close at their
    // real end, not at the inner `*/` (the old stripper ended early and
    // leaked ` still outer */` as visible text).
    let stripped = strip_comments(source);
    assert!(
        !stripped.contains("ureq"),
        "comment text must not survive stripping: {stripped}"
    );
    for live in ["let a = 1;", "let b = 2;", "let c = 3;", "let d = 4;"] {
        assert!(
            stripped.contains(live),
            "live code must survive stripping: {stripped}"
        );
    }
    assert!(
        !stripped.contains("still outer"),
        "the nested block's tail is comment text (Rust nests block comments) and \
         must not leak as live text: {stripped}"
    );
}

#[test]
fn raw_and_escaped_literals_keep_their_contents() {
    // Arrange & Act: raw strings (with and without hashes, spanning a
    // newline), escaped quotes, char literals and lifetimes — none of
    // these may be mangled, and none may blind the scanner.
    let source = r##"let doc = r#"an inner /* not a comment */ stays"#;
let re = r"line one
line two // still the string";
let path = "escaped \" quote; ureq::get(url)";
let nl = '\n'; let tab = '\t';
fn borrow<'a>(text: &'a str) -> &'a str { text }"##;

    // Assert: contents intact, code after them visible, lifetimes not
    // eaten by the char-literal logic.
    let stripped = strip_comments(source);
    assert!(
        stripped.contains("an inner /* not a comment */ stays"),
        "raw string contents are kept verbatim: {stripped}"
    );
    assert!(
        stripped.contains("line two // still the string"),
        "a raw string spanning a newline keeps its contents and does not \
         open a line comment: {stripped}"
    );
    assert!(
        stripped.contains("ureq::get(url)"),
        "live code after an escaped-quote string literal stays visible: {stripped}"
    );
    assert!(
        stripped.contains("let nl = '\\n'; let tab = '\\t';"),
        "char literals pass through unchanged: {stripped}"
    );
    assert!(
        stripped.contains("fn borrow<'a>(text: &'a str) -> &'a str { text }"),
        "lifetimes must not be parsed as char literals (a `'a` with no \
         near closing quote is a lifetime): {stripped}"
    );
}

#[test]
fn a_crlf_source_strips_to_the_same_text_as_its_lf_twin() {
    // Arrange: one source exercising the scanner's states — live code,
    // a line comment, a nested block comment, a normal string carrying
    // a backslash line-continuation (the one string form whose escape
    // pairing crosses a line ending and therefore depends on the fold:
    // without it the escape arm swallows the lone `\r` and the bare
    // `\n` ends the literal early), and a raw string spanning a
    // newline — held in both line-ending spellings. The CRLF twin is
    // what Git's `autocrlf` hands a windows-latest checkout (CI run
    // 46170697061), and `include_str!` passes those bytes verbatim to
    // every source pin.
    let lf = r#"let url = "https://api.example.com"; live_after();
let adjacent = "follows the line above";
// a comment line
let continued = "a backslash \
still the string";
let re = r"line one
line two";
/* outer /* nested */ still outer */ let b = 2;"#;
    let crlf = lf.replace('\n', "\r\n");

    // Act & Assert: the reader presents ONE canonical text — the CRLF
    // twin strips to exactly what the LF twin strips to.
    let stripped = strip_comments(&crlf);
    assert_eq!(
        stripped,
        strip_comments(lf),
        "a CRLF source must strip to the same text as its LF twin"
    );

    // The concrete failure shape of the run: a pin needle with an
    // embedded `\n` (the T-134/T-135 wiring-pin style) must match the
    // CRLF copy too — here across two adjacent live lines and inside
    // a raw string's multi-line content.
    assert!(
        stripped.contains("live_after();\nlet adjacent = \"follows the line above\";"),
        "multi-line needles must match a CRLF checkout (the \
         windows-latest failure of run 46170697061): {stripped}"
    );
    assert!(
        stripped.contains("r\"line one\nline two\";"),
        "a needle spanning a raw string's lines must match a CRLF \
         checkout: {stripped}"
    );
}

#[test]
fn the_real_updater_needles_match_a_crlf_checkout() {
    // The exact CI 46170697061 shape, replayed on the real consumed
    // source: windows-latest checked the tree out with CRLF, the two
    // T-134/T-135 pins' multi-line `\n`-embedded needles stopped
    // matching, and that leg went red while every LF leg stayed green.
    // The final authority stays the re-run of CI on Windows, so this
    // replay must hold on BOTH checkouts — the canonicalize-first step
    // (the round-1 review's P0) is what buys that: on a CRLF checkout
    // `include_str!` already hands CRLF bytes (the compiler normalizes
    // the crate's OWN source before lexing, never an `include_str!`
    // target — the Rust reference's input-format note), so mangling
    // without canonicalizing first would double every line ending into
    // `\r\r\n`, and the reader's non-overlapping fold leaves a residual
    // `\r` there — the replay would fail on the very leg it exists to
    // guard. On the LF tree the first fold is a no-op. The three
    // needles are spelled exactly as `updater_tests.rs` pins them
    // (verbatim on purpose: the proof is tied to the failing run's own
    // shape; when a pin's needle changes, this mirror changes with it).
    let lf = include_str!("updater.rs").replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");
    let module = strip_comments(&crlf);
    // The two needles below are the run's own two panics, spelled
    // exactly as `updater_tests.rs` pins them. The class's third
    // needle (the check-glue composition, the tail-spawn test's later
    // assert, never reached in the run) is deliberately NOT mirrored:
    // T-372's addf9d8 rewrote the `update_check` body on main after
    // this branch's base, so that pin no longer exists there, and
    // mirroring it would couple this proof to text the merged tree
    // does not carry — the reader's CRLF-safety for the needle SHAPE
    // is already pinned by the crafted twin fixture above.
    assert!(
        module
            .contains("fn spawn_startup_check<R: Runtime>(\n    app: AppHandle<R>,\n) -> tauri::async_runtime::JoinHandle<()>"),
        "the tail-spawn pin's needle must match a CRLF checkout (the \
         run's updater_tests::the_tail_spawns_the_startup_check_and_\
         never_awaits_it failure)"
    );
    assert!(
        module.contains(
            "reject_during_sync(app)?;\n    if confirmed != Some(true) {\n        return Ok(UpdateInstallOutcome::NeedsConfirmation);"
        ),
        "the install-gate pin's needle must match a CRLF checkout (the \
         run's updater_tests::the_install_command_wires_the_gate_\
         confirmation_timeout_and_installer failure)"
    );
}

#[test]
fn a_windows_separator_source_key_normalizes_to_the_pins_spelling() {
    // CI 49378217874, replayed synthetically: the windows-latest leg
    // handed the T-638 pins' key builders `Path::display` strings with
    // the platform's `\` separator while the pins' expected maps spell
    // `/` — three pins reddened on the keys alone (the counts agreed;
    // D-637). The exact key shapes the run's panics printed are fed
    // through the shared key builder: every Windows-spelled key must
    // come out in the pins' spelling, and a Unix-spelled key must pass
    // through unchanged (the normalization is idempotent, so the Linux
    // legs the pins were written on keep their exact behavior — the
    // oracle is not weakened, only the spelling made
    // platform-independent).
    for (windows_key, pin_key) in [
        ("sync\\phase4.rs", "sync/phase4.rs"),
        ("sync\\run.rs", "sync/run.rs"),
        ("sync\\state.rs", "sync/state.rs"),
        ("sync\\progress.rs", "sync/progress.rs"),
        ("deeply\\nested\\source.rs", "deeply/nested/source.rs"),
        ("db_verify.rs", "db_verify.rs"),
        ("journal.rs", "journal.rs"),
        ("session_state.rs", "session_state.rs"),
        ("throttle.rs", "throttle.rs"),
        ("scan.rs", "scan.rs"),
    ] {
        assert_eq!(
            forward_slash_key(windows_key),
            pin_key,
            "the pins' expected key `{pin_key}` must be what the Windows \
             leg's display string `{windows_key}` normalizes to"
        );
    }
    assert_eq!(
        forward_slash_key("sync/progress.rs"),
        "sync/progress.rs",
        "an already-forward-slash key is a no-op (the Linux legs' shape)"
    );
    assert_eq!(
        forward_slash_key(""),
        "",
        "an empty relative (the walker never produces one) is a no-op"
    );
}

#[test]
fn the_pin_key_pipeline_normalizes_a_windows_shaped_relative_path() {
    // The exact key builder the three T-638 pins call —
    // `relative_source_key`, over the `strip_prefix` result of a
    // walked file — replayed on the synthetic Windows-shaped input.
    // Linux cannot build a two-component `Path` that renders with a
    // backslash, but it does not need to: `join` with the
    // backslash-joined spelling appends one component whose display is
    // verbatim `sync\state.rs` — the exact intermediate string the
    // Windows leg's two-component path produces — so the pipeline
    // below reproduces the run's left-hand key, and the shared builder
    // must repair it. On the Windows leg the same input parses as two
    // components and the display is the same string, so this replay
    // is green there too. Red against the pre-D-637 logic (the bare
    // `display().to_string()` the pins used): the key stays
    // `sync\state.rs` and the assert fails — the mutation shape this
    // test's own panic would print, while the table test's is
    // `sync\phase4.rs`'s.
    let manifest_src = std::path::Path::new("/repo/src-tauri/src");
    let walked = manifest_src.join("sync\\state.rs");
    let home = walked
        .strip_prefix(manifest_src)
        .map(relative_source_key)
        .unwrap_or_else(|_| "state.rs".to_owned());
    assert_eq!(
        home, "sync/state.rs",
        "the session_state pin's expected key must survive a \
         Windows-shaped walked path (CI 49378217874, D-637)"
    );
}

#[test]
fn cfg_test_items_of_every_landed_shape_are_removed() {
    // Arrange & Act: one synthetic source carrying every cfg(test)
    // shape the workspace's production files actually use (inventoried
    // for T-633/D-628 and re-inventoried at round-1 review P3-3:
    // `mod tests`, item-level fns, statement-level lets and calls,
    // enum variants, match arms with braced AND expression bodies,
    // stacked following attributes, cfg'd impl blocks, cfg'd `if`
    // statements, and cfg'd `use`s in both the plain and the
    // use-tree form), read through the pin composition the unity
    // pins use — strip_comments, then strip_cfg_test_items.
    let source = r#"use production_path::fact;
fn production_one() -> u32 { 1 }
#[cfg(test)]
mod tests {
    fn helper() -> u32 { production_one() + 1 }
}
#[cfg(test)]
#[allow(dead_code)]
pub(crate) fn stacked_attributes() -> u32 { 2 }
#[cfg(test)]
use std::collections::HashMap;
#[cfg(test)]
use eunomia_store::{library, settings};
impl Thing {
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.items
            .lock()
            .expect("the items must not be poisoned")
            .len()
    }
    fn production_two(&self) -> u32 { 2 }
}
#[cfg(test)]
impl Probe for Thing {
    fn probed(&self) -> bool { true }
}
enum Command {
    #[cfg(test)]
    Shutdown { done: Sender<()> },
    Reload,
}
fn service_loop(command: Command) {
    #[cfg(test)]
    let mut stop_ack: Option<Sender<()>> = None;
    #[cfg(test)]
    probe_park::hold_if_parked(Path::new("x"));
    match command {
        #[cfg(test)]
        Command::Shutdown { done } => {
            stop_ack = Some(done);
            return;
        }
        #[cfg(test)]
        Command::Reload => reload_for_test(),
        Command::Reload => production_three(),
    }
    #[cfg(test)]
    if stop_ack.is_some() {
        production_never();
    }
}
fn production_three() -> u32 { 3 }"#;
    let cut = strip_cfg_test_items(&strip_comments(source));

    // Assert: every test-only fragment is gone — including the arm's
    // whole body (no orphan `=> { … }` half), the use-tree's own `;`
    // (no orphan separator), and the statement-level lets — while
    // every production fragment stays. A reader that over-cuts drops
    // a production marker; one that under-cuts keeps a test marker:
    // both directions redden here.
    for gone in [
        "mod tests",
        "fn helper()",
        "stacked_attributes",
        "use std::collections::HashMap;",
        "use eunomia_store::{library, settings};",
        "impl Probe for Thing",
        "fn probed",
        "fn len(&self)",
        "must not be poisoned",
        "Shutdown",
        "stop_ack",
        "hold_if_parked",
        "return;",
        "reload_for_test",
        "production_never",
    ] {
        assert!(
            !cut.contains(gone),
            "a cfg(test) fragment must not survive the cut: `{gone}` — {cut}"
        );
    }
    for live in [
        "fn production_one()",
        "fn production_two(&self)",
        "enum Command",
        "Command::Reload => production_three(),",
        "fn production_three()",
    ] {
        assert!(
            cut.contains(live),
            "a production fragment must survive the cut: `{live}` — {cut}"
        );
    }
    // The use-tree cut consumed its own `;`: the production `use`
    // below (added here) must be the only use left, and no orphan
    // separator may trail the cut.
    assert!(
        cut.matches("use ").count() == 1 && cut.contains("use production_path::fact;"),
        "the cfg'd uses (plain and tree) are cut whole — separators \
         included — and production uses stay: {cut}"
    );
}

#[test]
fn a_brace_inside_a_string_literal_does_not_extend_a_cut() {
    // Arrange & Act: a cfg(test) fn whose body carries `{` and `}`
    // inside message literals — the exact live-code-swallowing hazard
    // the balancer exists to prevent: a literal-blind cut would run
    // past the fn's real `}` and eat the production fn below it
    // (the silent over-exemption direction).
    let source = r#"#[cfg(test)]
fn helper(log: &str) {
    assert!(log.contains("got: {log}"), "the {log} shape");
    assert!(log.contains("}"), "the close-brace half");
}
fn production_after_the_literals() -> u32 { 7 }"#;
    let cut = strip_cfg_test_items(&strip_comments(source));

    // Assert: the helper is gone and the production fn after it stays
    // — a literal-blind balancer answers the opposite here.
    assert!(
        !cut.contains("fn helper"),
        "the cfg(test) helper must be cut: {cut}"
    );
    assert!(
        cut.contains("fn production_after_the_literals() -> u32 { 7 }"),
        "the production fn after a brace-carrying literal must survive \
         the cut: {cut}"
    );
}

#[test]
fn a_char_literal_with_braces_does_not_unbalance_a_cut() {
    // Arrange & Act: `'\u{FFFD}'` (the replacement scalar) inside a
    // cfg(test) fn and in the production fn after it — the char escape
    // carries real braces the balancer must not count.
    let source = r#"#[cfg(test)]
fn probe() {
    let text = "a".contains('\u{FFFD}');
}
fn production_char_half(text: &str) -> bool {
    text.contains('\u{FFFD}')
}"#;
    let cut = strip_cfg_test_items(&strip_comments(source));

    // Assert: the cfg fn is cut, the production fn (with its own
    // braced char escape) survives intact.
    assert!(
        !cut.contains("fn probe"),
        "the cfg probe must be cut: {cut}"
    );
    assert!(
        cut.contains("fn production_char_half(text: &str) -> bool {"),
        "the production fn around a braced char escape must survive: {cut}"
    );
    assert!(
        cut.contains(r"'\u{FFFD}'"),
        "the production char literal itself must survive: {cut}"
    );
}

#[test]
fn a_lifetime_is_not_swallowed_as_a_char_literal() {
    // Arrange & Act: lifetimes (`'a`, `'static`) in the production
    // code around a cfg(test) item — a `'` misread as a char-literal
    // opening would swallow text up to some distant quote and push
    // the cut's end deep into live code.
    let source = r#"fn borrow<'a>(text: &'a str) -> &'a str { text }
#[cfg(test)]
fn only_under_test() {
    let owned = String::from("owned");
    let _ = borrowed(&owned);
}
fn production_lifetime_half(text: &'static str) -> &'static str { text }"#;
    let cut = strip_cfg_test_items(&strip_comments(source));

    // Assert: both lifetime-carrying production fns survive whole.
    assert!(
        cut.contains("fn borrow<'a>(text: &'a str) -> &'a str { text }"),
        "the production fn before the cut must survive: {cut}"
    );
    assert!(
        cut.contains("fn production_lifetime_half(text: &'static str) -> &'static str { text }"),
        "the production fn after the cut must survive: {cut}"
    );
    assert!(
        !cut.contains("fn only_under_test"),
        "the cfg(test) fn must be cut: {cut}"
    );
}

#[test]
#[should_panic(expected = "cannot cut it")]
fn an_uncuttable_shape_fails_loud_instead_of_over_exempting() {
    // The fail-loud contract (the logging-anchor rule, round-1 P3-2):
    // a `#[cfg(test)]` with no item behind it — the container's `}`
    // closes first — must panic, never cut into the code after the
    // container (which would silently exempt live text from every
    // pin built on this reader).
    let source = "fn broken() {\n    let _ = 1;\n    #[cfg(test)]\n}\nfn after() {}";
    strip_cfg_test_items(&strip_comments(source));
}

#[test]
fn single_instance_plugin_registers_before_the_others() {
    // Arrange & Act: `lib.rs`, compile-time constant, with line and
    // block comments stripped so prose mentioning a registration cannot
    // satisfy the pin. The markers are the registration expressions, and
    // the required registration order is single-instance first, then the
    // remaining three.
    let lib = strip_comments(include_str!("lib.rs"));
    let markers = [
        "tauri_plugin_single_instance::init(",
        "tauri_plugin_dialog::init()",
        "tauri_plugin_updater::Builder::new()",
        "tauri_plugin_opener::init()",
    ];
    let positions: Vec<usize> = markers
        .iter()
        .map(|marker| {
            assert_eq!(
                lib.matches(marker).count(),
                1,
                "lib.rs must register `{marker}` exactly once, live (a \
                 commented-out or duplicated registration must not count)"
            );
            lib.find(marker)
                .expect("the exactly-once check above guarantees one match")
        })
        .collect();

    // Assert: the single-instance plugin documents that it must be
    // registered before every other plugin; the remaining three are
    // pinned ascending as well, so removing or reordering any
    // registration turns this red.
    for pair in positions.windows(2) {
        assert!(
            pair[0] < pair[1],
            "lib.rs must register `single-instance` first and every later \
             plugin after its predecessor (single-instance plugin \
             requirement); marker positions: {positions:?}"
        );
    }
}

#[test]
fn updater_config_carries_the_stable_feed_and_a_well_formed_public_key() {
    // Arrange & Act: the real `plugins.updater` value from
    // `tauri.conf.json`, deserialized with the actual config type the
    // plugin initializes from.
    let config = tauri_conf();
    let section = config["plugins"]["updater"].clone();

    // Assert (negative control, kept from D-023): tauri feeds a plugin
    // `Value::Null` when its config section is absent, and the updater
    // refuses that — the companion
    // `updater_plugin_refuses_to_initialize_without_a_config_section`
    // test proves it end-to-end. If a future plugin version starts
    // accepting an absent section, this assertion fails and the section
    // becomes removable: decide consciously, then.
    assert!(
        serde_json::from_value::<tauri_plugin_updater::Config>(serde_json::Value::Null).is_err(),
        "the updater config must keep rejecting an absent `plugins.updater` \
         section; once it accepts one, the section is dead weight and \
         should be removed"
    );

    // Assert: the section deserializes into the real plugin config with
    // the live update feed — UPD-003's embedded public key and exactly
    // one endpoint, the stable channel's (REL-004). Since T-633/D-628
    // deleted the `updater` module's never-read `STABLE_ENDPOINT`
    // constant, the endpoint is pinned against the REL-004 URL literal
    // itself — an independent oracle (the spec text), not a mirror of
    // the module. Exact equality carries the NFR-013 guard the deleted
    // updater_tests shape pins used to hold: a placeholder, a query
    // string or a fragment appended to the URL reddens equality
    // exactly as it reddened those pins. One endpoint in the list is
    // the closed-channel fact (REL-004: "There is one update channel
    // (stable)") — a second entry is a feed change and must land in
    // the spec together with this pin. The config type stores
    // `url::Url`s; stringifying them keeps this test free of any
    // direct `url` dependency.
    let parsed: tauri_plugin_updater::Config = serde_json::from_value(section).expect(
        "`plugins.updater` must deserialize into the plugin config: \
         without a valid section the app fails to start (the plugin \
         config has a required `pubkey` field)",
    );
    let endpoints: Vec<String> = parsed.endpoints.iter().map(|url| url.to_string()).collect();
    assert_eq!(
        endpoints,
        [
            "https://github.com/yepbro/EunomiaSync/releases/latest/download/latest.json"
                .to_string()
        ],
        "`plugins.updater` must carry exactly one endpoint — the stable \
         channel's GitHub Releases manifest (REL-004): a second \
         endpoint or a different URL is a channel/feed change and must \
         land in the spec together with this pin"
    );

    // Assert: the public key is well-formed through the plugin's own
    // decode chain (2.14.1 `verify_signature`: base64 STANDARD decode →
    // UTF-8 string → `minisign_verify::PublicKey::decode`) — the same
    // steps the plugin runs at artifact-verification time, so a key the
    // plugin could never use fails here at test time. The two line-shape
    // checks give the failure a readable cause; `PublicKey::decode` is
    // the oracle (an independent implementation of the minisign format,
    // not a mirror of this app's code).
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(&parsed.pubkey)
        .unwrap_or_else(|_| panic!("the updater pubkey must be base64 (the plugin decodes it with base64 STANDARD before `PublicKey::decode`)"));
    let key_text = std::str::from_utf8(&decoded)
        .unwrap_or_else(|_| panic!("the updater pubkey must decode to UTF-8 minisign key text"));
    let lines: Vec<&str> = key_text.lines().collect();
    assert!(
        lines.len() == 2 && lines[0].starts_with("untrusted comment: minisign public key"),
        "the updater pubkey must be the two-line minisign public key the \
         `tauri signer generate` `.pub` file contains (comment line + key \
         line), got {} line(s)",
        lines.len()
    );
    assert!(
        lines[1].starts_with("RW"),
        "the updater pubkey's key line must be a minisign Ed25519 public \
         key (starts with `RW`), got: {}",
        lines[1]
    );
    assert!(
        minisign_verify::PublicKey::decode(key_text).is_ok(),
        "the updater pubkey must decode with minisign-verify — the \
         library the plugin verifies artifacts through (UPD-003)"
    );

    // Assert: the escapes stay off. The `dangerous*` transport flags
    // would weaken the https/TLS posture of the feed (the plugin's
    // `validate_endpoints` already rejects non-https endpoints in
    // release builds; the flags reach further, into certificate
    // validation); `allowDowngrades` removes the only guard against
    // installing an older validly signed release. `requireSignedVersion`
    // (2.14.1's anti-downgrade-pairing hardening) stays at its default
    // false: turning it on is a release-policy decision that belongs to
    // the signing/release tasks (T-229/T-234, D-229's follow-up), not a
    // config drive-by.
    assert!(
        !parsed.dangerous_insecure_transport_protocol
            && !parsed.dangerous_accept_invalid_certs
            && !parsed.dangerous_accept_invalid_hostnames,
        "`plugins.updater` must keep every `dangerous*` transport escape \
         off (NFR-012/SEC-004: the one network use is the https update \
         feed, with normal certificate validation)"
    );
    assert!(
        !parsed.allow_downgrades && !parsed.require_signed_version,
        "`plugins.updater` must keep `allowDowngrades` off (it removes the \
         only guard against installing an older validly signed release) \
         and `requireSignedVersion` at its default: both are release-task \
         signing-policy decisions (T-229/T-234), not config edits"
    );
}

#[test]
fn updater_plugin_refuses_to_initialize_without_a_config_section() {
    // Arrange: the mock runtime (the same `tauri::test` harness the IPC
    // tests use) with a context that carries no `plugins.updater`
    // section — what tauri would hand the plugin if the section were
    // removed from tauri.conf.json.
    let result = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::test::mock_context(tauri::test::noop_assets()));

    // Assert: plugin initialization (and with it app startup) fails, and
    // the failure is attributable to the updater plugin config — proving
    // the `plugins.updater` section itself is required, not decoration
    // (D-023 kept the negative control when its empty stub became the
    // real key-and-feed section; round-2 P3-2 removed the stale "stub"
    // wording).
    let error = match result {
        Ok(_) => panic!(
            "the updater plugin must refuse to initialize without a \
             `plugins.updater` section"
        ),
        Err(error) => error,
    };
    assert!(
        error.to_string().contains("updater"),
        "the failure should be attributable to the updater plugin config, \
         got: {error}"
    );
}

#[test]
fn cargo_package_authors_are_den_brooks() {
    // Arrange & Act: `CARGO_PKG_AUTHORS` is the compiled form of the
    // `[package] authors` array (multiple entries joined with `:`).
    let authors = env!("CARGO_PKG_AUTHORS");

    // Assert
    assert_eq!(
        authors, "Den Brooks <denis@yepbro.pro>",
        "the crate authors must match REL-004"
    );
}

#[test]
fn windows_manifest_keeps_the_common_controls_dependency() {
    // Arrange & Act: the manifest `build.rs` embeds, compile-time text.
    let manifest = windows_app_manifest();

    // Assert: `WindowsAttributes::app_manifest` replaces tauri-build's
    // default manifest wholesale, and that default carries exactly one
    // entry — the Common-Controls v6 dependency the tauri-build docs
    // require for dialog APIs (tauri-plugin-dialog is wired in
    // `lib.rs`, T-007) — so the custom manifest must reproduce it
    // verbatim. The whole `assemblyIdentity` is pinned attribute by
    // attribute: `processorArchitecture="*"` in particular is what
    // keeps the dependency valid on both Windows x64 and arm64
    // (NFR-001), and a drift there would break the dialog plugin on one
    // architecture with every other test green.
    let identity = [
        "type=\"win32\"",
        "name=\"Microsoft.Windows.Common-Controls\"",
        "version=\"6.0.0.0\"",
        "processorArchitecture=\"*\"",
        "publicKeyToken=\"6595b64144ccf1df\"",
        "language=\"*\"",
    ];
    for attribute in identity {
        assert!(
            manifest.contains(attribute),
            "the custom Windows manifest must reproduce tauri-build's \
             default Common-Controls v6 dependency verbatim; `{attribute}` \
             is missing: the dialog plugin needs the dependency and the \
             custom manifest replaces the default wholesale"
        );
    }
}

#[test]
fn windows_manifest_has_the_required_structure() {
    // Arrange & Act: the manifest `build.rs` embeds, compile-time text.
    let manifest = windows_app_manifest();

    // Assert: the pins are textual, so the document-level facts must be
    // pinned too: no XML declaration (tauri-winres' RC embedding puts a
    // space before the first line's content, and the declaration must be
    // the very first bytes of the document — the file deliberately ships
    // without one, like tauri-build's own default), at most a leading
    // comment before the asm.v1 root with `manifestVersion="1.0"`, and
    // the nesting order of the two settings blocks — a
    // `<ws2016:longPathAware>` or `<requestedExecutionLevel>` moved
    // outside its parent silently disables NFR-023 / SEC-012 while every
    // substring pin stays green.
    assert!(
        !manifest.contains("<?xml"),
        "the Windows manifest must not carry an XML declaration: the \
         RC embedding prepends a space and the declaration is required \
         to be the first bytes of the document"
    );
    let first_content = manifest
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .expect("the manifest should not be empty");
    assert!(
        first_content.starts_with("<!--") || first_content.starts_with("<assembly"),
        "the Windows manifest must start with (at most) a comment and \
         then the assembly root, got: {first_content}"
    );
    assert!(
        manifest.contains("manifestVersion=\"1.0\""),
        "the Windows manifest must declare manifestVersion=\"1.0\""
    );
    let position = |marker: &str| {
        manifest
            .find(marker)
            .unwrap_or_else(|| panic!("the manifest must contain {marker}"))
    };
    let root = position("<assembly xmlns=\"urn:schemas-microsoft-com:asm.v1\"");
    assert!(
        root < position("<dependency")
            && root < position("<trustInfo")
            && root < position("<application"),
        "the asm.v1 assembly root must precede every other element: \
         anything else first means the manifest structure was broken"
    );
    assert!(
        position("<trustInfo") < position("<requestedPrivileges")
            && position("<requestedPrivileges") < position("<requestedExecutionLevel"),
        "requestedExecutionLevel must stay nested inside \
         trustInfo/security/requestedPrivileges: moved out, the \
         no-elevation requirement (SEC-012 / NFR-011) silently stops \
         holding"
    );
    assert!(
        position("<application") < position("<windowsSettings")
            && position("<windowsSettings") < position("<ws2016:longPathAware"),
        "longPathAware must stay nested inside \
         application/windowsSettings: moved out, the long-path setting \
         (NFR-023) silently stops applying"
    );
}

#[test]
fn windows_manifest_never_requests_elevation() {
    // Arrange & Act: the manifest `build.rs` embeds, compile-time text.
    let manifest = windows_app_manifest();

    // Assert: SEC-012 / NFR-011 — the app runs with user rights and does
    // not ask for elevation. Exactly one `requestedExecutionLevel` must
    // exist, pinned as the whole element so a changed `level` or
    // `uiAccess` value fails the test; every elevated or
    // elevation-adjacent spelling is banned outright.
    assert_eq!(
        manifest.matches("<requestedExecutionLevel").count(),
        1,
        "the Windows manifest must declare exactly one \
         requestedExecutionLevel: a second one could override or \
         duplicate the execution-level declaration (SEC-012 / NFR-011)"
    );
    assert!(
        manifest.contains("<requestedExecutionLevel level=\"asInvoker\" uiAccess=\"false\" />"),
        "the Windows manifest must declare requestedExecutionLevel \
         level=\"asInvoker\" uiAccess=\"false\" so the app never asks \
         for UAC elevation (SEC-012 / NFR-011)"
    );
    for banned in [
        "requireAdministrator",
        "highestAvailable",
        "uiAccess=\"true\"",
        "autoElevate",
    ] {
        assert!(
            !manifest.contains(banned),
            "the Windows manifest must not request or enable elevation \
             (`{banned}` found): the app runs with user rights \
             (SEC-012 / NFR-011)"
        );
    }
}

#[test]
fn windows_manifest_enables_long_path_support() {
    // Arrange & Act: the manifest `build.rs` embeds, compile-time text.
    let manifest = windows_app_manifest();

    // Assert: NFR-023 — long path support is turned on through the
    // manifest. `longPathAware` is only recognized inside the SMI/2016
    // settings namespace, so the pin covers the namespace binding and
    // the flag itself. Honest limit of this pin and the manifest flag:
    // the OS side must also have the LongPathsEnabled policy on (an
    // environment fact, off by default on Windows 10/11; spec §15 tests
    // long paths on Windows), and the flag's runtime effect is verified
    // only by the manual smoke run (the CI build matrix compiles and
    // links the manifest but never runs the binary), not by these pins.
    assert!(
        manifest.contains("http://schemas.microsoft.com/SMI/2016/WindowsSettings"),
        "the Windows manifest must bind the SMI/2016 settings \
         namespace: longPathAware is only recognized inside it \
         (NFR-023)"
    );
    assert!(
        manifest.contains("<ws2016:longPathAware>true</ws2016:longPathAware>"),
        "the Windows manifest must enable longPathAware so project \
         paths longer than 260 characters are accepted (NFR-023); \
         flipping it to false, removing it or renaming the element \
         must fail here"
    );
}

#[test]
fn build_script_wires_the_windows_manifest() {
    // Arrange & Act: `build.rs`, compile-time text.
    let build_script = include_str!("../build.rs");

    // Assert: the manifest must actually be embedded — the
    // `WindowsAttributes` wiring, reading the file by its exact path
    // (a moved or renamed file fails `windows_app_manifest` at compile
    // time, so the two `include_str!`s together keep path and file in
    // sync) — and edits to the file must re-run the build script:
    // tauri-build emits its own narrower rerun-if-changed set (config
    // files, resources, icons) that does not cover the manifest, and
    // `include_str!` is opaque to Cargo, so a missing directive would
    // mean a silently stale manifest.
    assert!(
        build_script.contains("windows_attributes("),
        "build.rs must pass WindowsAttributes to tauri_build: without \
         the wiring the custom manifest is never embedded (NFR-023, \
         SEC-012)"
    );
    assert!(
        build_script.contains("include_str!(\"windows/app.manifest\")"),
        "build.rs must embed the manifest from windows/app.manifest \
         verbatim (NFR-023, SEC-012)"
    );
    assert!(
        build_script.contains("cargo:rerun-if-changed=windows/app.manifest"),
        "build.rs must emit cargo:rerun-if-changed for the manifest \
         file: tauri-build's rerun set does not cover it, and without \
         the directive manifest edits would not rebuild the binary"
    );
    assert_eq!(
        build_script.matches(".app_manifest(").count(),
        1,
        "build.rs must contain exactly one .app_manifest( call — the \
         Windows application manifest; a missing call drops the \
         NFR-023/SEC-012 settings, a second call would be the banned \
         ACL manifest (D-024)"
    );
}

#[test]
fn every_workspace_member_inherits_the_lint_gate() {
    // Arrange: the root manifest declares the print_stderr/print_stdout
    // deny pair and the member list; each member manifest must opt in
    // through `[lints] workspace = true` (T-275, the D-143 follow-up).
    // Reading the CURRENT member list from the root manifest is the
    // point: cargo's inheritance is opt-in per manifest, so a future
    // crate added to the workspace without the stanza would silently
    // escape the gate — this pin turns that red (review round 1, P3-3).
    let root_manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../Cargo.toml");
    let root_text =
        std::fs::read_to_string(&root_manifest).expect("the root manifest must be readable");
    let root: toml::Value = toml::from_str(&root_text).expect("the root manifest must parse");

    // Act & Assert, part 1: the workspace-level gate itself must stay —
    // both lints, both deny (the structural encoding of the D-032/D-129
    // Windows analysis: a GUI release build has no stderr, and an
    // `eprintln!` panic under `panic = "abort"` aborts the process).
    let clippy_lints = root
        .get("workspace")
        .and_then(|workspace| workspace.get("lints"))
        .and_then(|lints| lints.get("clippy"))
        .expect("the root manifest must define [workspace.lints.clippy]");
    for lint in ["print_stderr", "print_stdout"] {
        assert_eq!(
            clippy_lints.get(lint).and_then(|level| level.as_str()),
            Some("deny"),
            "`{lint}` must stay `deny` in [workspace.lints.clippy]: the \
             workspace-wide gate (D-143, T-275) keeps production code \
             free of `eprintln!`/`println!` — logs go through the \
             logging facade only"
        );
    }

    // Act & Assert, part 2: every member — explicit `members` entry or
    // cargo's implicit auto-member (a path dependency inside the
    // workspace root, which never appears in `members`; round-2 review
    // P3-3) — must inherit. `workspace_members` owns the participant
    // collection and its non-vacuity floor (shared with the rust-version
    // pin, T-755).
    for member in workspace_members(&root) {
        assert_eq!(
            member
                .manifest
                .get("lints")
                .and_then(|lints| lints.get("workspace"))
                .and_then(|workspace| workspace.as_bool()),
            Some(true),
            "`{}` must inherit the workspace lints (`[lints] workspace \
             = true` in its Cargo.toml): the print_stderr/print_stdout \
             deny is workspace-wide, and a member without the stanza \
             would silently escape the gate (D-143, T-275; round-2 \
             review P3-3)",
            member.label
        );
    }
}

#[test]
fn every_workspace_member_inherits_the_pinned_rust_version() {
    // Arrange: D-615's lesson — every place that names a version
    // family (the toolchain channel and the workspace MSRV floor)
    // participates in the drift together; pin all of them or the pin
    // is partial. The root manifest and rust-toolchain.toml are read
    // the same way as the lint-gate neighbor above, and the participant
    // source is the shared `workspace_members` collector: explicit
    // `[workspace].members` entries plus cargo's implicit auto-members
    // (path dependencies inside the workspace root), so a non-listed
    // crate cannot escape the floor check (T-726, T-755).
    let root_manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../Cargo.toml");
    let root_text =
        std::fs::read_to_string(&root_manifest).expect("the root manifest must be readable");
    let root: toml::Value = toml::from_str(&root_text).expect("the root manifest must parse");
    let toolchain_manifest =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../rust-toolchain.toml");
    let toolchain_text =
        std::fs::read_to_string(&toolchain_manifest).expect("rust-toolchain.toml must be readable");
    let toolchain: toml::Value =
        toml::from_str(&toolchain_text).expect("rust-toolchain.toml must parse");

    // Act & Assert, part 1: the channel and the workspace floor must
    // name the same release verbatim (D-615, T-645, T-726).
    let channel = toolchain
        .get("toolchain")
        .and_then(|toolchain| toolchain.get("channel"))
        .and_then(|channel| channel.as_str())
        .expect("rust-toolchain.toml must define [toolchain].channel");
    let workspace_rust_version = root
        .get("workspace")
        .and_then(|workspace| workspace.get("package"))
        .and_then(|package| package.get("rust-version"))
        .and_then(|rust_version| rust_version.as_str())
        .expect("Cargo.toml must define [workspace.package].rust-version");
    assert_eq!(
        workspace_rust_version, channel,
        "rust-toolchain.toml channel and Cargo.toml [workspace.package] \
         rust-version must match verbatim: the toolchain pin and the \
         MSRV floor drift together and must name one release (D-615, \
         T-645, T-726)"
    );

    // Act & Assert, part 2: every workspace member — explicit
    // `members` entry or implicit auto-member — must inherit the floor.
    // The non-vacuity floor lives in `workspace_members` (a parse
    // accident or a silently shrunken member list must not read as
    // compliance).
    for member in workspace_members(&root) {
        assert_eq!(
            member
                .manifest
                .get("package")
                .and_then(|package| package.get("rust-version"))
                .and_then(|rust_version| rust_version.get("workspace"))
                .and_then(|workspace| workspace.as_bool()),
            Some(true),
            "`{}` must inherit the workspace rust-version \
             (`rust-version.workspace = true` in its Cargo.toml): the \
             MSRV floor is workspace-wide, and a member without the \
             stanza would pin an unrelated toolchain (D-615, T-726, \
             T-755)",
            member.label
        );
    }
}

/// The two crate roots the D-555 gate lives in, read raw by the pin
/// below (paths relative to the workspace root).
const GATED_CRATE_ROOTS: [&str; 2] = [
    "crates/eunomia-core/src/lib.rs",
    "crates/eunomia-store/src/lib.rs",
];

/// The store integration-tests directory the scan below walks: flat,
/// one integration-test crate per top-level `.rs` file (path relative
/// to the workspace root).
const STORE_TESTS_DIR: &str = "crates/eunomia-store/tests";

/// The non-vacuity floor of the store-tests scan (D-589 reading 1):
/// the flat listing must hold at least the roots counted at T-680 —
/// a shrunken or emptied listing must not read as compliance. A
/// floor, not equality: a future root added WITH the attribute
/// passes without a pin edit — the per-file check below is the real
/// guard.
const STORE_TESTS_ROOTS_FLOOR: usize = 19;

#[test]
fn the_unsafe_forbid_stays_at_both_gated_crate_roots() {
    // Arrange: the D-555 guarantee is structural — `forbid` (unlike
    // `deny`) cannot be downgraded by a local `#[allow]` — but nothing
    // kept the attribute itself from being deleted silently (D-555's
    // follow-up 3; the T-647 round-1 review P3-1). This pin reads both
    // roots and holds the attribute in place; deleting or moving it is
    // a conscious, D-recorded edit.
    // Floor: the loop must see BOTH gated roots — a shrunken or
    // deduplicated list must not read as compliance (the shape the
    // workspace-lints pin's member-list floor keeps).
    assert_eq!(
        GATED_CRATE_ROOTS.len(),
        2,
        "the pin must read both gated roots (D-555); a shrunken list \
         must not read as compliance"
    );
    assert_ne!(
        GATED_CRATE_ROOTS[0], GATED_CRATE_ROOTS[1],
        "the two gated roots must be distinct entries; a duplicated \
         entry would leave one root unchecked"
    );
    for root in GATED_CRATE_ROOTS {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(root);
        assert_root_carries_forbid_unsafe_code(&path);
    }
}

#[test]
fn the_unsafe_forbid_reaches_every_store_test_root() {
    // Arrange: each `tests/*.rs` root compiles as its own crate — the
    // gated lib roots' `#![forbid(unsafe_code)]` never reaches it
    // (the per-root rationale comments since T-653) — and the pin
    // above reads only the two lib roots, so a new root added without
    // the attribute escapes both guards (D-566 reading 3; T-680).
    // This pin walks the flat directory and holds the attribute in
    // every root; adding an attributed root is free, deleting or
    // un-attributing one is a conscious, D-recorded edit.
    let tests_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(STORE_TESTS_DIR);
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    for entry in std::fs::read_dir(&tests_dir)
        .unwrap_or_else(|error| panic!("reading `{}` must work: {error}", tests_dir.display()))
    {
        let entry = entry
            .unwrap_or_else(|error| panic!("reading `{}` must work: {error}", tests_dir.display()));
        let path = entry.path();
        // Fail closed on a subdirectory: cargo compiles
        // `tests/*/main.rs` roots a flat list never sees — silently
        // skipping the directory would let such a root escape the
        // attribute guard (D-589 reading 2).
        let metadata = std::fs::metadata(&path)
            .unwrap_or_else(|error| panic!("stating `{}` must work: {error}", path.display()));
        assert!(
            !metadata.is_dir(),
            "`{}` is a subdirectory of the store tests directory: the \
             scan reads a flat `tests/*.rs` list, and a `main.rs` \
             root inside it would escape the attribute guard (D-589) \
             — extend the scan consciously",
            path.display()
        );
        if path.extension().and_then(|extension| extension.to_str()) == Some("rs") {
            roots.push(path);
        }
    }
    // A deterministic order so the same breach always fails the same
    // way (read_dir's order is the OS's to choose).
    roots.sort();

    // Floor: the listing must hold at least the counted roots — a
    // shrunken or emptied listing must not read as compliance
    // (D-589 reading 1). The message names what the scan saw, so a
    // shrink is diagnosable without diffing the directory by hand
    // (round-1 review P3-2).
    let root_names: Vec<String> = roots
        .iter()
        .map(|path| path.display().to_string())
        .collect();
    assert!(
        roots.len() >= STORE_TESTS_ROOTS_FLOOR,
        "the scan must see at least {} store test roots (the T-680 \
         census), found {}: {}; a shrunken listing must not read as \
         compliance",
        STORE_TESTS_ROOTS_FLOOR,
        roots.len(),
        root_names.join(", ")
    );

    // Act & Assert: the same attribute check the lib roots get, per
    // test root; the failure names the file.
    for path in &roots {
        assert_root_carries_forbid_unsafe_code(path);
    }
}

/// The attribute check both pins share (D-589 reading 3): `path` must
/// carry `#![forbid(unsafe_code)]`, and everything ahead of it must
/// be blank, a comment, or another inner attribute (D-555, D-566).
fn assert_root_carries_forbid_unsafe_code(path: &std::path::Path) {
    let text = std::fs::read_to_string(path)
        .unwrap_or_else(|error| panic!("reading `{}` must work: {error}", path.display()));

    // Act: locate the first line carrying the attribute. Requiring
    // the trimmed line to START with the attribute excludes the
    // roots' own rationale comment and any doc example that merely
    // mentions the attribute.
    let attribute_line = text
        .lines()
        .enumerate()
        .find(|(_, line)| line.trim_start().starts_with("#![forbid(unsafe_code)]"));

    // Assert, part 1: the attribute is there at all.
    let Some((attribute_index, _)) = attribute_line else {
        panic!(
            "`{}` must carry `#![forbid(unsafe_code)]`: the crate's \
             unsafe-free guarantee (D-555) is structural and a \
             silent deletion would leave it unguarded — deleting or \
             moving the attribute is a conscious, D-recorded edit",
            path.display()
        );
    };

    // Assert, part 2: the attribute precedes any item. Inner
    // attributes and comments may interleave only before the first
    // item, so everything ahead of the attribute must be blank, a
    // comment, or another inner attribute — real code up top would
    // silently strip the attribute of its crate-wide reach. The
    // scan is line-based and models no `/* */` comments: a block
    // comment before the attribute fails closed, the conservative
    // direction for a pin.
    for (index, line) in text.lines().enumerate().take(attribute_index) {
        let trimmed = line.trim_start();
        assert!(
            trimmed.is_empty() || trimmed.starts_with("//") || trimmed.starts_with("#!["),
            "`{}` line {}: `#![forbid(unsafe_code)]` must precede any \
             item — an item before it drops the crate-wide gate \
             (D-555); move the attribute to the top of the file",
            path.display(),
            index + 1
        );
    }
}

/// One workspace member's parsed manifest and its message label.
struct WorkspaceMember {
    manifest: toml::Value,
    /// The `members` entry for an explicit member, or the
    /// workspace-relative directory for an implicit one.
    label: String,
}

/// Collects every workspace member's manifest: the explicit
/// `[workspace].members` entries of `root` plus cargo's implicit
/// auto-members — path dependencies that lie strictly inside the
/// workspace root, transitively: a member's path dependency may itself
/// pull in further root-internal path dependencies (auto-membership
/// means such a crate never appears in `members`). Shared by the
/// workspace-lints and MSRV pins so both cover the same participant set
/// (T-275, T-726, T-755, T-774). The `>= 5` floor keeps the callers'
/// loops non-vacuous: a parse accident or a silently shrunken member
/// list must not read as compliance.
///
/// `[workspace].exclude` is deliberately NOT consulted here (T-774
/// follow-up, D-654): the root manifest has no `exclude` key today, and
/// the pins fail closed — an excluded crate would still be handed the
/// `[lints] workspace = true` / `rust-version.workspace = true`
/// requirements and redden the pin rather than slip through silently.
/// Trigger: once an `exclude` key appears in the root manifest, extend
/// this collector to honor it — cargo excludes auto-members by matching
/// each `exclude` entry as a literal path prefix (cargo 1.100.0
/// `is_excluded`: `manifest_path.starts_with(root.join(entry))`); globs
/// are a `members`-only feature, and an explicitly listed member is
/// never excluded.
fn workspace_members(root: &toml::Value) -> Vec<WorkspaceMember> {
    let workspace_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .canonicalize()
        .expect("the workspace root must canonicalize");
    let members = root
        .get("workspace")
        .and_then(|workspace| workspace.get("members"))
        .and_then(|members| members.as_array())
        .expect("the root manifest must list its workspace members");

    let mut members_out: Vec<WorkspaceMember> = Vec::new();
    let mut member_dirs: Vec<std::path::PathBuf> = Vec::new();
    let mut seen: Vec<std::path::PathBuf> = Vec::new();
    for member in members {
        let path = member
            .as_str()
            .expect("every workspace member must be a path string");
        let dir = workspace_root
            .join(path)
            .canonicalize()
            .expect("member dirs exist");
        let manifest = parse_manifest(&dir.join("Cargo.toml"));
        seen.push(dir.clone());
        member_dirs.push(dir);
        members_out.push(WorkspaceMember {
            manifest,
            label: path.to_string(),
        });
    }

    // Fixed-point walk over the discovered member set (T-774): every
    // member — explicit or implicit — has its dependency tables scanned
    // for root-internal path dependencies, and each newly found crate
    // joins both the output and the worklist. `seen` grows by one entry
    // for every appended member while the cursor advances
    // monotonically, so the loop terminates: a path dependency already
    // in `seen` (including a cycle back to an ancestor) is skipped.
    let mut cursor = 0;
    while cursor < members_out.len() {
        let mut found: Vec<std::path::PathBuf> = Vec::new();
        for deps in dependency_tables(&members_out[cursor].manifest) {
            collect_root_path_deps(deps, &member_dirs[cursor], &workspace_root, &mut found);
        }
        for dir in found {
            if seen.contains(&dir) {
                continue;
            }
            let label = dir
                .strip_prefix(&workspace_root)
                .unwrap_or(&dir)
                .display()
                .to_string();
            let manifest = parse_manifest(&dir.join("Cargo.toml"));
            seen.push(dir.clone());
            member_dirs.push(dir);
            members_out.push(WorkspaceMember { manifest, label });
        }
        cursor += 1;
    }
    assert!(
        members_out.len() >= 5,
        "the workspace member scan must cover the whole workspace \
         (five members as of T-726, explicit plus implicit \
         auto-members), found {} — a parse accident or a broken \
         traversal must not read as compliance",
        members_out.len()
    );
    members_out
}

/// Reads and parses one manifest, naming the file on either failure.
fn parse_manifest(manifest_path: &std::path::Path) -> toml::Value {
    let text = std::fs::read_to_string(manifest_path)
        .unwrap_or_else(|error| panic!("reading `{}` must work: {error}", manifest_path.display()));
    toml::from_str(&text)
        .unwrap_or_else(|error| panic!("`{}` must parse: {error}", manifest_path.display()))
}

/// The dependency tables of one manifest: the direct, dev and build
/// sets, plus the same three under every `target.'cfg'` arm.
fn dependency_tables(manifest: &toml::Value) -> Vec<&toml::Table> {
    const DEP_TABLES: [&str; 3] = ["dependencies", "dev-dependencies", "build-dependencies"];
    let mut tables = Vec::new();
    for name in DEP_TABLES {
        if let Some(deps) = manifest.get(name).and_then(|deps| deps.as_table()) {
            tables.push(deps);
        }
    }
    if let Some(targets) = manifest
        .get("target")
        .and_then(|targets| targets.as_table())
    {
        for platform in targets.values() {
            for name in DEP_TABLES {
                if let Some(deps) = platform.get(name).and_then(|deps| deps.as_table()) {
                    tables.push(deps);
                }
            }
        }
    }
    tables
}

/// Collects every path dependency of `deps` that resolves strictly
/// inside `workspace_root` (cargo's implicit-membership rule) into
/// `found`. Canonicalized, deduplicated by the caller's filter.
fn collect_root_path_deps(
    deps: &toml::Table,
    member_dir: &std::path::Path,
    workspace_root: &std::path::Path,
    found: &mut Vec<std::path::PathBuf>,
) {
    for (name, spec) in deps {
        let Some(path) = spec.get("path").and_then(|path| path.as_str()) else {
            continue;
        };
        let resolved = member_dir
            .join(path)
            .canonicalize()
            .unwrap_or_else(|error| {
                panic!(
                    "the path dependency `{name}` (`{path}`) must resolve: \
                     {error}"
                )
            });
        if resolved != workspace_root && resolved.starts_with(workspace_root) {
            found.push(resolved);
        }
    }
}
