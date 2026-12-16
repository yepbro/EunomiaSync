//! File logging with daily + 10 MB rotation (spec §5.3, §5.5, §7.7;
//! SYS-011…013, SEC-008; the 2026-11-21 owner ruling "5 files ×
//! 10 MB" — D-129/T-253 shipped the count half, T-255 the size half).
//!
//! The T-626 split carved the concern into the logging family, with
//! this module as its head: [`init`] builds the subscribers (the file
//! subscriber over the family's writer, and the stderr degradation
//! twin) and keeps the SEC-008 event facade below, through which every
//! other module of the crate logs. The two siblings: `log_writer`
//! (the rotation writer — [`CappedDailyWriter`](crate::log_writer::CappedDailyWriter), the `logs/` name
//! grammar, the prune; its module docs carry the rotation story) and
//! `journal_mirror` (the `action_log` journal's file-log half — the
//! mirror policy, the emission edge, and the commit-aware buffer that
//! `Db::run_with_mirror` flushes; its docs carry the T-324/D-228
//! flush discipline). The app writes its trace log into the data
//! directory's `logs/` subfolder —
//! `logs/eunomiasync.<date>.log`, `<date>` being the UTC `YYYY-MM-DD`
//! stamp of the write — pointed at `<data dir>/logs/` explicitly:
//! Tauri's `app_log_dir()` would move the logs to `~/Library/Logs/…`
//! on macOS, away from the spec §5.5 layout — a `config_tests.rs`
//! absence pin keeps that API out of the codebase so the regression
//! cannot pass silently.
//!
//! Ordering (SYS-011): the config is read **before** logging is set up,
//! and [`init`] applies the `log_level` it finds (`info` by default,
//! SYS-012) as the subscriber's maximum level. Nothing before `init` can
//! log — which is why `config::load_or_create` returns its warnings as a
//! `Vec<String>`; the `setup` hook re-emits them through this module
//! after `init`, so they land in the file.
//!
//! Writer plumbing: the writer is wrapped in
//! `tracing_appender::non_blocking`, which moves the actual writes onto a
//! dedicated worker thread (a GUI app must not stall the UI thread on
//! disk IO). The [`WorkerGuard`] returned alongside the writer stops and
//! flushes the worker when dropped, so it must outlive every event:
//! [`init`] returns it inside [`Logger`], which the `setup` hook keeps
//! alive as managed state. Honest boundary, recorded because the
//! tempting claim is wrong: tauri's `Builder::run` never returns — the
//! event loop ends in `std::process::exit` (tao `EventLoop::run`), which
//! skips destructors, so the managed `Logger` is *not* dropped at exit
//! and the guard's flush does not run there. What actually protects the
//! log is the worker's per-batch flushing (each formatted line is handed
//! to the OS as it is processed); only lines still queued in the final
//! moments of the process can be lost. The guard's job is the opposite
//! direction: keeping it alive for the whole run is what stops the
//! worker from shutting down early — dropping it right after `init`
//! (e.g. letting a local binding go out of scope in `setup`) would
//! silently stop the file log.
//!
//! Failure policy: logging is diagnostics, not data — a broken log file
//! (a read-only `logs/` directory, a full disk, an occupied path) must
//! not abort the launch the way a broken layout or config does
//! (DECISIONS.md D-027/D-028). [`init`] degrades instead: it installs a
//! stderr subscriber with the same level filter and emits one `error`
//! event describing the failure, so diagnostics still exist on the
//! terminal while the app runs on without a file log. Both subscribers
//! are built with `log_internal_errors(false)`: the fmt layer's default
//! on a writer error is an `eprintln!` of its own, which panics when
//! stderr is unusable — precisely the degraded state this path exists
//! for (a Windows GUI release build has no console attached, and the
//! workspace's `panic = "abort"` would turn that panic into a process
//! abort inside `setup`). Writer errors are therefore dropped silently:
//! a log line that cannot be written is lost, never fatal.
//!
//! # SEC-008: events are constructed in the logging family, and only there
//!
//! SEC-008 (P0): *instruction text and file content never go into logs;
//! paths do.* The enforcement is structural, not advisory:
//!
//! - Every `tracing` event of this crate is constructed **in the
//!   logging family** — this module's typed helpers below (the
//!   facade), the writer's one degradation edge (`log_writer`'s
//!   `log_rotation_failed`), and the mirror's emission
//!   (`journal_mirror`'s `action_logged`) — a `config_tests.rs` text
//!   pin keeps the event macros (`info!`, `warn!`, …, `#[instrument]`)
//!   out of every source outside the family, so a future task cannot
//!   interpolate content into a message or auto-capture it as an
//!   `#[instrument]` field without consciously editing that pin.
//! - The helpers' signatures are the vocabulary: paths, operation codes
//!   and numeric IDs. There is deliberately **no parameter** that can
//!   carry instruction text or file content — [`file_event`], the
//!   tested, still-unused primitive (its docs carry the full D-163
//!   status), takes a [`FileOp`] code, a path and an optional numeric
//!   ID, and that is the whole payload (pinned by the module tests: a
//!   file event carries the path and the ID while the instruction text
//!   of the very operation stays out of the file).
//! - The §10 failure lines' `params` field is a **bounded view** (T-661,
//!   D-632): the error envelope's interpolation map renders through
//!   [`bounded_params`], every key and value clamped at D-553's 1024
//!   code points with the cut named by its marker — below the cap the
//!   rendering is byte-identical to the recorded golden, and no
//!   producer can put an unbounded param on a §10 log line, whatever
//!   the constructors let into the map. The `os_message` member is
//!   bounded at its producers (T-742, D-669): every dynamic producer
//!   clamps the text through `errors::bounded_os_message` at the same
//!   1024 code points, and the §10 line's `?`-Debug spelling quotes
//!   and escapes its control characters, so a newline in the text
//!   cannot split a line. Every §10 **path field** uses the house
//!   path-field spelling (T-742, D-669): the crate-internal
//!   [`bounded_path`] takes the `&Path`, clamps its display text at 1024
//!   code points and renders it Debug-quoted and control-escaped —
//!   `path="/…"`, a raw `\n`/`\r` as the two-character escape — so a path
//!   carrying a newline stays one log line; `LogInitError`'s Display, the
//!   `E_BACKUP_FAILED` arm's bounded path and the writer's rotation
//!   degradation line (`log_writer`'s `log_rotation_failed`, T-763) use
//!   the same discipline.
//!   The static class-only literals and the lines' other closed
//!   vocabulary members are unchanged.
//! - The one intentional exception is [`config_load_warning`]: a config
//!   parse error may quote the offending bytes of `config.toml` itself, per
//!   D-028 ("the warning points at the exact bytes that failed") — the
//!   machine-level config is user-written diagnostics input, not
//!   instruction text or library file content, which is what SEC-008
//!   protects.
//!
//! Library crates (`eunomia-core`, `eunomia-store`, `eunomia-fs`) do not
//! log today. When the first of them adopts `tracing`, that task must
//! extend the SEC-008 discipline to it (they cannot import the family —
//! the dependency points the other way); the macros pin covering
//! `crates/**` forces that decision to be conscious.
//!
//! [`init`] is the startup seam; the behavior of the subscriber it
//! builds (file name and folder, per-level filtering, the SEC-008
//! payload contract) is unit-tested below over `tempfile` roots by
//! driving real events through the subscriber and reading the real log
//! file back. The rotation's decision logic (the size check, the file
//! naming, the prune verdict) is extracted into pure functions tested
//! directly in `log_writer`, with only the thin IO seam riding the real
//! clock. Facts consciously outside what a unit test can prove: the
//! midnight rollover (a date change mid-run) — the dated file name
//! proves the rotation wiring, the crossing itself rests on the clock
//! plus the manual smoke run; a tracing event emitted from *inside* the
//! writer (the `log_writer::log_rotation_failed` degradation line) —
//! it is produced on the `non_blocking` worker
//! thread, where the tests' thread-local `with_default` subscriber does
//! not exist, so the degradation suite drives the writer directly on
//! the test thread instead, and only the production global-install
//! path carries the line; and the global install itself
//! ([`tracing::subscriber::set_global_default`]) is process-global — a
//! second install in the same process fails outright, so no suite may
//! rely on it (`cargo test --workspace` runs the suite in one process;
//! the CI gate is exactly that command). The mirror-flush acceptance
//! suites therefore observe the emission through the `cfg(test)`
//! recorder in [`test_support`] instead — `journal_mirror`'s module
//! docs name the split of labor — and the `setup` wiring is pinned
//! textually in `config_tests.rs` either way.

use std::collections::BTreeMap;
use std::fmt;
use std::io::{self};
use std::path::{Path, PathBuf};
use std::time::Duration;

use tracing::Subscriber;
use tracing_appender::non_blocking::WorkerGuard;

use crate::app_support::bounded_param;
use crate::config::LogLevel;
use crate::errors::{AppError, ErrorCode};
use eunomia_store::sync_runs::{AbortDetails, VerdictMessage};

/// Why [`init`] could not build the file log: the path it could not
/// create or open, plus the OS cause. Kept as data (like
/// `DataLayoutError`/`ConfigError`) because the degradation path logs
/// it: the message must carry the full path so the user can tell *which*
/// directory is broken. This error never aborts the launch — see the
/// module docs.
#[derive(Debug)]
pub(crate) struct LogInitError {
    /// The `logs/` directory the writer was pointed at.
    path: PathBuf,
    /// The underlying file-open failure.
    source: io::Error,
}

impl fmt::Display for LogInitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "failed to initialize the file log in {}: {}",
            bounded_path(&self.path),
            self.source
        )
    }
}

impl std::error::Error for LogInitError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.source)
    }
}

/// What [`init`] installed — the [`Logger`] value is the app's keep-alive
/// for the non-blocking writer: dropping it stops and flushes the writer
/// thread, so the `setup` hook stores it as managed state for the whole
/// app run. Note tauri exits the process without dropping managed state
/// (see the module docs): the flush-at-drop path exists for tests and
/// hypothetical embedders, not for the app's own exit — the worker's
/// per-batch flushing is what persists production log lines.
#[must_use = "dropping the Logger stops the non-blocking writer and with it the file log"]
#[derive(Debug)]
pub(crate) enum Logger {
    /// The file log is live; the guard keeps the writer thread running.
    File {
        /// Stopped and flushed when this value drops.
        _guard: WorkerGuard,
    },
    /// The file log could not be initialized; events go to stderr
    /// instead (module docs: logging is diagnostics, never a reason to
    /// abort the launch).
    Stderr,
}

/// Builds the daily+size-rotating file subscriber for `logs_dir` at
/// `level` — the testable seam behind [`init`]. The returned guard must
/// outlive every event the subscriber formats (see [`Logger`]).
///
/// # Errors
///
/// Fails with [`LogInitError`] when today's log file cannot be opened —
/// the directory cannot be read or the file cannot be created. Callers
/// degrade (module docs); they never abort the launch over it.
pub(crate) fn build_file_subscriber(
    logs_dir: &Path,
    level: LogLevel,
) -> Result<(impl Subscriber + Send + Sync + 'static, WorkerGuard), LogInitError> {
    build_file_subscriber_capped(
        logs_dir,
        level,
        crate::log_writer::MAX_LOG_FILES,
        crate::log_writer::MAX_LOG_FILE_BYTES,
    )
}

/// The parameterized seam behind [`build_file_subscriber`]: the
/// production constants enter there and only there, and the behavior
/// suite drives this function with small caps — the `fmt_subscriber`
/// precedent, so the tests exercise the production path rather than a
/// lookalike.
pub(crate) fn build_file_subscriber_capped(
    logs_dir: &Path,
    level: LogLevel,
    max_files: usize,
    max_log_file_bytes: u64,
) -> Result<(impl Subscriber + Send + Sync + 'static, WorkerGuard), LogInitError> {
    let appender =
        crate::log_writer::CappedDailyWriter::new(logs_dir, max_files, max_log_file_bytes)
            .map_err(|source| LogInitError {
                path: logs_dir.to_path_buf(),
                source,
            })?;
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let subscriber = fmt_subscriber(writer, level);
    Ok((subscriber, guard))
}

/// The fmt subscriber both sinks share: the given `writer`, the level
/// filter from the config, and `log_internal_errors(false)`. One
/// function for all three construction sites (file, stderr degradation,
/// and the failing-writer test) so the test exercises the production
/// path rather than a lookalike — see the module docs for why the fmt
/// layer's writer-error fallback (an `eprintln!` that panics on an
/// unusable stderr) must stay off.
fn fmt_subscriber<W>(writer: W, level: LogLevel) -> impl Subscriber + Send + Sync + 'static
where
    W: for<'a> tracing_subscriber::fmt::writer::MakeWriter<'a> + Send + Sync + 'static,
{
    tracing_subscriber::fmt()
        .with_writer(writer)
        .with_max_level(tracing_level(level))
        .log_internal_errors(false)
        .finish()
}

/// Builds the degradation subscriber from the module docs: same level
/// filter, stderr writer. Blocking writes are acceptable here — this
/// path exists precisely because the disk is unreliable, and stderr may
/// be a pipe nobody reads slowly.
fn build_stderr_subscriber(level: LogLevel) -> impl Subscriber + Send + Sync + 'static {
    fmt_subscriber(std::io::stderr, level)
}

/// Initializes process-wide logging: installs the daily-rotating file
/// subscriber for `logs_dir` at `level` (SYS-011: called after the config
/// is loaded, with the `log_level` it holds), or — when the appender
/// cannot be built — the stderr subscriber plus one `error` event naming
/// the failure (module docs: logging never aborts the launch). The
/// degradation event is deliberately `error`, not `warn`: it must stay
/// visible when the user configured `log_level = "error"`, where a warn
/// would be filtered out by the very filter it is reporting about.
///
/// The returned [`Logger`] owns the writer guard; the caller must keep
/// it for the app lifetime (`app.manage`). Installing the global default
/// is idempotent in the only caller that exists (a single `setup` hook);
/// a second install would keep the first subscriber, which is harmless
/// and never happens in this app.
pub(crate) fn init(logs_dir: &Path, level: LogLevel) -> Logger {
    match build_file_subscriber(logs_dir, level) {
        Ok((subscriber, guard)) => {
            let _ = tracing::subscriber::set_global_default(subscriber);
            Logger::File { _guard: guard }
        }
        Err(error) => {
            let subscriber = build_stderr_subscriber(level);
            let _ = tracing::subscriber::set_global_default(subscriber);
            // Emitted through the stderr subscriber just installed, so
            // the degradation is itself logged — this is the one event
            // constructed directly in `init`, on a path where no file
            // exists to write it to. `error`, not `warn`: at
            // `log_level = "error"` a warn would be filtered by the very
            // filter it reports about.
            tracing::error!(error = %error, "file log unavailable; logging to stderr");
            Logger::Stderr
        }
    }
}

/// Maps the config's `log_level` (SYS-012) onto the `tracing` level the
/// subscriber filters with.
fn tracing_level(level: LogLevel) -> tracing::Level {
    match level {
        LogLevel::Trace => tracing::Level::TRACE,
        LogLevel::Debug => tracing::Level::DEBUG,
        LogLevel::Info => tracing::Level::INFO,
        LogLevel::Warn => tracing::Level::WARN,
        LogLevel::Error => tracing::Level::ERROR,
    }
}

// ---- SEC-008 event facade ---------------------------------------------------
//
// Everything below constructs the crate's tracing events. Signatures are
// the SEC-008 vocabulary: paths, codes, IDs, closed enums — no parameter
// can carry instruction text or file content (see the module docs, the
// `config_tests.rs` macro-ban pin, and D-553's signature pin beside it:
// no free-text `&str`/`String` parameter may enter a facade signature
// outside the sanctioned, reason-recorded list).

// ---- the failure-edge macros (T-626) ----------------------------------------
//
// The §10 body this module's `*_failed(error: &AppError)` edges share: the
// error's own vocabulary — the code literal, the interpolation params,
// and the OS facts from `details` — behind a fixed target, with the
// per-edge message. A macro, not a function, because the payload is what
// a function cannot hand over: `tracing` requires the level and the field
// set as macro syntax at the callsite (its callsite caches the level at
// compile time), so a shared function would need the
// `journal_mirror::action_logged` three-arm match — tripling the body
// it exists to collapse — or lose the
// static level. The error arrives as the macro's first argument, not as
// an ambient name: `macro_rules!` hygiene resolves identifiers in the
// body at the definition site, so a body-written `error` can never see
// the caller's parameter — the task card's two-argument spelling is
// unsatisfiable, and the recorded reading (T-626, DECISIONS.md) is
// `failure_edge!(error, target, message)`. Every edge's signature is
// `(error: &AppError)`, the SEC-008 vocabulary.
//
// Since T-661 (D-632) the `params` field is the bounded view
// `bounded_params` builds below — not the raw `?`-Debug echo of the
// whole map the edges carried before: every key and every value rides
// the D-553 clamp, so the line is bounded whatever a producer inserts.
// The change lives here, in the macro body, so all 59 collapsed edges
// (57 error-level + 2 degraded) inherit it at once — no edge is
// edited one by one.
//
// Private to this module on purpose (T-626's ruling): the macros are not
// part of the facade's vocabulary — event construction stays inside the
// logging family, and a `config_tests.rs` pin keeps both identifiers out
// of every other source file, so exporting one is a conscious edit that
// review sees, never an accident of reachability. One macro per level is
// the house style `action_logged`'s three arms already document: the
// level lives in the macro's name because tracing bakes it into the
// callsite.

/// The bounded view of an error's interpolation params (T-661, D-632):
/// the map's own Debug shape — `{"key": "value", …}`, entries `", "`
/// joined, keys and values `{:?}`-escaped — with every key and every
/// value riding [`bounded_param`](crate::app_support::bounded_param)
/// (D-553's 1024-code-point cap over the one `clamp_code_points`
/// device), the truncation named by the `(+N more code points)`
/// marker. The failure-edge macros and the four hand-written §10
/// shapes below log
/// this view instead of the raw Debug echo of the map: the values are
/// producer-curated today, but the map's type accepts any `String` and
/// the bound at the constructors is discipline, not structure — the log
/// point is the one place every producer's output funnels through, so
/// the bound lives here (the audit's part-4 defense-in-depth reading).
/// Below the cap the rendering is byte-identical to the map's own
/// `?`-Debug (the T-626 golden pins hold unchanged); over it, the value
/// logs as its first 1024 code points plus the marker, inside the
/// quoted form. No exemption for short schema-word keys and values:
/// the clamp is a no-op below the cap, and an exemption list would be
/// a second vocabulary to maintain (the D-553 round-1 P1-1 posture —
/// every key a literal today, a future one passing caller text stays
/// bounded). Linear in the input length (one clamp per key and value,
/// rule 6).
fn bounded_params(params: &BTreeMap<String, String>) -> String {
    let mut out = String::from("{");
    for (index, (key, value)) in params.iter().enumerate() {
        if index > 0 {
            out.push_str(", ");
        }
        // `{:?}` on the clamped `String` prints the same escaped,
        // quoted form the map's own Debug prints for the unclamped
        // one, so below the cap the whole rendering is byte-identical.
        out.push_str(&format!("{:?}", bounded_param(key)));
        out.push_str(": ");
        out.push_str(&format!("{:?}", bounded_param(value)));
    }
    out.push('}');
    out
}

/// The house path-field spelling (T-742, D-669): the path's display
/// text clamped at D-553's 1024 code points (the cut named by its
/// `(+N more code points)` marker) and rendered `{:?}`-quoted and
/// control-escaped, so `path="/data/…"` logs whole below the cap and a
/// raw `\n` or `\r` rides as the two-character escape — one physical
/// log line whatever the path carries. The helper takes `&Path`, not
/// `&str`, so the D-553 structural facade-signature pin stays green;
/// the clamp is one `bounded_param` call and the rendering one Debug
/// formatting, linear in the path's display length (rule 6).
///
/// `pub(crate)` since T-763: the sibling `log_writer` module's rotation
/// degradation line (`log_rotation_failed`) routes its log-file path
/// through the same spelling; the facade's own path edges call it
/// in-module.
pub(crate) fn bounded_path(path: &Path) -> String {
    format!("{:?}", bounded_param(&path.display().to_string()))
}

/// The `error`-level failure-edge body — 57 edges: the command or
/// operation itself failed. Expands to the five-field §10 payload; the
/// per-edge doc comment above the calling function stays the edge's own
/// record.
macro_rules! failure_edge {
    ($error:ident, $target:literal, $message:literal) => {
        tracing::error!(
            target: $target,
            code = $error.code.as_str(),
            params = %bounded_params(&$error.params),
            os_code = ?$error.details.as_ref().and_then(|details| details.os_code),
            os_kind = ?$error.details.as_ref().and_then(|details| details.os_kind.as_deref()),
            os_message = ?$error.details.as_ref().and_then(|details| details.os_message.as_deref()),
            $message
        )
    };
}

/// The `warn`-level twin — the degraded edges (`scan_commit_probe_degraded`,
/// `file_watch_mutation_refresh_degraded`): the operation's own answer
/// landed and the degradation self-heals at the next trigger, so an
/// `error` line would read as a failure the caller did not have. The
/// payload is the same §10 five-field set.
macro_rules! degraded_edge {
    ($error:ident, $target:literal, $message:literal) => {
        tracing::warn!(
            target: $target,
            code = $error.code.as_str(),
            params = %bounded_params(&$error.params),
            os_code = ?$error.details.as_ref().and_then(|details| details.os_code),
            os_kind = ?$error.details.as_ref().and_then(|details| details.os_kind.as_deref()),
            os_message = ?$error.details.as_ref().and_then(|details| details.os_message.as_deref()),
            $message
        )
    };
}

/// The startup completed: the data directory, layout, config and log are
/// in place. Paths are allowed in logs (SEC-008); the effective level is
/// worth one line so a log file self-documents how verbose it is.
pub(crate) fn startup(data_dir: &Path, level: LogLevel) {
    tracing::info!(
        data_dir = %bounded_path(data_dir),
        log_level = %level,
        "startup complete"
    );
}

/// One startup warning from the config seam (SYS-012: unknown keys,
/// broken-file fallbacks). The message is built by `config::load_or_create`
/// and carries the config path and the parse reason — including, by the
/// D-028 decision, the offending bytes of `config.toml` itself; that is
/// the one deliberate exception to "no file content in logs" (module
/// docs). This helper exists for that seam **only**: it is the only
/// `&str`-carrying helper in the facade precisely because its input is
/// the config loader's own diagnostic text — any other warning kind
/// gets its own typed helper, never free text through here.
pub(crate) fn config_load_warning(message: &str) {
    tracing::warn!(target: "eunomia::config", "{message}");
}

/// A managed-state mutex was poisoned by an earlier panic and
/// the lock recovered it (T-633, D-628 reading B2): the one
/// poison policy's log line, emitted by
/// [`SessionState::lock_recovering`](crate::session_state::SessionState::lock_recovering)
/// at the recover point — the only place that can see the
/// poisoning. `warn`, not `error`: the operation that
/// recovered continues with its data, so an `error` line would
/// read as a failure the caller did not have; the panic that
/// caused it already surfaced through its own path (the
/// executor's join failure, the command's refusal). The
/// payload is the caller's static class label only — a
/// `&'static str` literal at every site (the mutex's class
/// name), never stored text (SEC-008).
pub(crate) fn mutex_poison_recovered(label: &'static str) {
    tracing::warn!(
        target: "eunomia::state",
        lock = label,
        "a mutex was poisoned by an earlier panic; recovered its guard"
    );
}

/// The startup database open rejected the file as created by a newer
/// app version (spec DB-004, NFR-010): §10's `E_DB_TOO_NEW` row —
/// "The app does not change the database", user action "Update the
/// app". Logged at `error` on purpose: since T-440 (D-397) the
/// launch deliberately *continues* from this verdict with the typed
/// refusal parked as the session's [`crate::StartupDbRefusal`] (the
/// message screen replacing the app needs a live process, the
/// corrupt verdict's own T-024 reasoning), and the line is what marks
/// the session as a refused one in log triage — a verdict this
/// serious must stay visible at `log_level = "error"`.
///
/// The payload is the error's own §7.10 vocabulary — the code literal
/// and its interpolation params (the database path and both schema
/// versions), values already curated by the error contract; nothing
/// free-text enters the log (SEC-008).
pub(crate) fn db_too_new(error: &AppError) {
    tracing::error!(
        target: "eunomia::db",
        code = error.code.as_str(),
        params = %bounded_params(&error.params),
        "database newer than the app; the app does not change the database — update the app"
    );
}

/// The startup database migration failed and was rolled back (spec
/// UPD-004): the database is unchanged, the user must install the
/// previous app version, and the pre-migration copy of the unchanged
/// state is the recovery pointer. Logged at `error` on purpose:
/// since T-440 (D-397) the launch deliberately *continues* from this
/// verdict with the typed refusal parked as the session's
/// [`crate::StartupDbRefusal`] — the UPD-004 message the screen
/// renders needs a live process — so the line must stay visible at
/// `log_level = "error"` (the same reasoning as [`db_too_new`]).
///
/// The payload is the error's own §7.10 vocabulary — the code literal
/// and its interpolation params (the database path and the copy
/// path), values already curated by the error contract; nothing
/// free-text enters the log (SEC-008).
pub(crate) fn db_migration_failed(error: &AppError) {
    tracing::error!(
        target: "eunomia::db",
        code = error.code.as_str(),
        params = %bounded_params(&error.params),
        "database migration failed and was rolled back; the database is \
         unchanged — install the previous app version; a copy of the \
         unchanged state is in db-backups/"
    );
}

/// The startup integrity gate rejected the database file as damaged
/// (spec §6.3, §10): `PRAGMA quick_check` failed — the §10
/// `E_DB_CORRUPT` row, "Start in recovery mode" over the untouched
/// file. Logged at `error` on purpose: since T-024 the launch
/// deliberately *continues* from this verdict into recovery mode (the
/// screen replacing the app needs a live process), and the line is
/// what marks the session as a recovery one in log triage — a verdict
/// this serious must stay visible at `log_level = "error"`.
///
/// The payload is the error's own §7.10 vocabulary — the code literal
/// and its interpolation params (the database path and SQLite's own
/// `quick_check` evidence), values already curated by the error
/// contract; nothing free-text enters the log (SEC-008 — SQLite's
/// finding describes pages, never instruction text or file content,
/// and is machine-generated).
pub(crate) fn db_corrupt(error: &AppError) {
    tracing::error!(
        target: "eunomia::db",
        code = error.code.as_str(),
        params = %bounded_params(&error.params),
        "database failed the startup integrity check (quick_check); the \
         app does not change the database — start in recovery mode: pick \
         a copy from db-backups/ or an empty database"
    );
}

/// The startup daily database copy was written (spec §10 ERR-001):
/// the `db-backups/daily-YYYYMMDD.sqlite3` copy of this UTC day.
/// `info`: a routine reliability event, not a failure. A day whose
/// copy already exists gets **no** line — that is ERR-001's idempotent
/// no-op, and a line per restart would only repeat itself.
///
/// Boundary with the `action_log` journal (spec §7.7): the journal
/// service exists (T-026), but LOG-001..004's "backup creation" is
/// the BKP-001 family — copies of a project's *target file* taken by
/// sync runs (`backup_records`) — not this ERR-001 database copy, so
/// this file-log line remains the daily copy's whole journal. Whether
/// the daily copy also deserves a `diagnostic` journal entry is a
/// visibility decision (LOG-005) for the task that wires startup
/// events into the journal.
pub(crate) fn db_backup_daily(path: &Path) {
    tracing::info!(
        target: "eunomia::db",
        path = %bounded_path(path),
        "daily database copy written (VACUUM INTO)"
    );
}

/// The startup daily database copy could not be written (spec §10
/// ERR-001): `warn`, not `error`, because the launch deliberately
/// continues — the daily copy is extra reliability over a database
/// that opened and migrated cleanly (the recorded policy,
/// DECISIONS.md D-046), and an `error` line would read as a failed
/// launch in log triage. The error's own `Display` carries the
/// offending path and OS cause; nothing free-text is added
/// (SEC-008 — the payload is a path-bearing storage error).
pub(crate) fn db_backup_daily_failed(error: &eunomia_store::storage::StorageError) {
    tracing::warn!(
        target: "eunomia::db",
        error = %error,
        "daily database copy failed; continuing without it"
    );
}

/// The LOG-006 retention cleanup removed rows (spec §7.7, §6.4 "Log
/// and runs"): journal entries beyond `log.max_entries` or
/// `log.max_days`, sync runs beyond the last 500 (their per-project
/// outcome rows with them). `info`: a routine housekeeping event —
/// the counts are the audit fact (how much history the limits
/// reclaimed). A cleanup that removed **nothing** gets no line: it
/// is the idempotent common case (every second startup, every daily
/// tick of a quiet app), and a line per day would only repeat
/// itself — the same no-op policy as [`db_backup_daily`]'s.
///
/// Boundary with the `action_log` journal, mirroring D-046's: the
/// cleanup itself writes no journal entry (LOG-001…004's vocabulary
/// has no housekeeping member), so this file-log line is its whole
/// journal. The payload is numeric only (SEC-008).
pub(crate) fn db_cleanup(counts: &eunomia_store::action_log::CleanupCounts) {
    tracing::info!(
        target: "eunomia::db",
        log_entries = counts.log_entries,
        sync_runs = counts.sync_runs,
        "retention cleanup removed rows beyond the limits"
    );
}

/// The LOG-006 retention cleanup failed: `warn`, not `error`, for
/// the same reason as [`db_backup_daily_failed`] — the launch and
/// the app continue to work with an over-long journal, and an
/// `error` line would read as a failed launch in log triage. The
/// task keeps its daily tick, so the next day retries on its own.
/// The payload is the error's own §7.10 vocabulary (code literal,
/// params, OS facts from `details` — for this producer the D-037
/// fallback shape carrying a class-only diagnostic: the failing key
/// and failure class, never the stored cell's bytes); nothing
/// free-text is added (SEC-008).
pub(crate) fn db_cleanup_failed(error: &AppError) {
    tracing::warn!(
        target: "eunomia::db",
        code = error.code.as_str(),
        params = %bounded_params(&error.params),
        os_kind = ?error.details.as_ref().and_then(|details| details.os_kind.as_deref()),
        os_message = ?error.details.as_ref().and_then(|details| details.os_message.as_deref()),
        "retention cleanup failed; continuing without it (retried at the next daily tick)"
    );
}

/// The protective-copy retention pass removed copies beyond the 7-day
/// window (T-253, owner ruling 2026-11-21): `pre-migration-*` and
/// `pre-recovery-*` files in `db-backups/`, aged by the creation stamp
/// in their names, the newest of each kind protected even past the
/// window. `info`: a routine housekeeping event in the `db_cleanup`
/// shape — the counts are the audit fact. A pass that removed
/// **nothing** gets no line: it is the idempotent common case (every
/// open of a healthy directory), the same no-op policy as
/// [`db_backup_daily`]'s. The payload is numeric only (SEC-008), and
/// this file-log line is the pass's whole journal (LOG-001…004's
/// vocabulary has no housekeeping member — the D-054 boundary).
pub(crate) fn db_backup_retention(counts: &crate::retention::BackupRetentionCounts) {
    tracing::info!(
        target: "eunomia::db",
        pre_migration = counts.pre_migration,
        pre_recovery = counts.pre_recovery,
        "protective-copy retention removed db-backups/ copies beyond the 7-day window"
    );
}

/// One step of the protective-copy retention pass failed (T-253): the
/// `db-backups/` directory could not be read, or one aged copy could
/// not be removed. `warn`, not `error`, for the same reason as
/// [`db_backup_daily_failed`] — the pass is housekeeping over copies
/// that already exist, the open/preserve that triggered it has
/// succeeded, and the next open retries on its own (idempotent pass).
/// The path and the OS cause are the payload (SEC-008: paths are
/// allowed; the io error carries no stored text).
pub(crate) fn db_backup_retention_failed(path: &Path, error: &std::io::Error) {
    tracing::warn!(
        target: "eunomia::db",
        path = %bounded_path(path),
        error = %error,
        "protective-copy retention failed; continuing without it (retried at the next open)"
    );
}

/// Orphaned project-backup copies were found (T-332, the owner ruling
/// of 2026-11-24): `.bak` files under `backups/` that no
/// `backup_records` row claims. `warn`: the app deliberately does
/// **not** delete them (a copy with no row may be the only surviving
/// evidence of a file — D-091's crash window), so the line asks the
/// user to look, and nothing retries on its own: the next open
/// reports again while the files stay.
///
/// The payload is numeric only — orphaned files, the project folders
/// holding at least one, and the folders the pass could not list.
/// Two messages, never both: the orphan one when files were counted,
/// and a distinct "count is a lower bound" one when nothing was
/// counted but a folder could not be listed (a zero from a partial
/// pass must not read as a clean tree). No paths and no folder
/// names: a folder name carries the project-name slug, which is
/// stored user text (SEC-008). The manual rule the line belongs to
/// is recorded in DECISIONS.md (D-190).
pub(crate) fn backup_orphans(report: &crate::backup_orphans::OrphanReport) {
    if report.orphan_files > 0 {
        tracing::warn!(
            target: "eunomia::db",
            orphan_files = report.orphan_files,
            orphan_folders = report.orphan_folders,
            unreadable_folders = report.unreadable_folders,
            "backup copies with no backup_records row found; they are left in place for manual review"
        );
    } else {
        // Nothing counted, but a folder could not be listed: the zero
        // above is a lower bound, so the line must not read as "no
        // orphans" — the distinct message says which fact it carries.
        tracing::warn!(
            target: "eunomia::db",
            orphan_files = report.orphan_files,
            orphan_folders = report.orphan_folders,
            unreadable_folders = report.unreadable_folders,
            "the orphan backup report could not list every project folder; the orphan count is a lower bound"
        );
    }
}

/// The orphan report's read of `backup_records` failed: the pass
/// degrades with a line and never fails the open (the D-046/D-054
/// startup-housekeeping posture); the next open retries.
pub(crate) fn backup_orphans_failed(error: &eunomia_store::backup_records::BackupRecordsError) {
    tracing::warn!(
        target: "eunomia::db",
        error = %error,
        "orphan backup report could not read the backup records; continuing without it"
    );
}

/// The orphan report could not list `backups/` itself: the same
/// degrade posture as [`backup_orphans_failed`], with the path and
/// the OS cause (SEC-008: paths are allowed; the io error carries no
/// stored text).
pub(crate) fn backup_orphans_unreadable(path: &Path, error: &std::io::Error) {
    tracing::warn!(
        target: "eunomia::db",
        path = %bounded_path(path),
        error = %error,
        "orphan backup report could not list backups/; continuing without it"
    );
}

/// A database operation hit SQLite's busy/locked state, its
/// `busy_timeout` expired, and the `Db::run` executor is replaying
/// the whole operation in a fresh transaction (spec §10 `E_DB_LOCKED`
/// row: "up to 3 automatic retries"; the pause is §9.5's backoff
/// ladder, shared with the store's file-retry helper). `warn`, one
/// line per retry: the retry is invisible to every other layer (a
/// successful replay never becomes an error), so the executor is the
/// only possible producer — the deliberate one exception to "the
/// executor does not log" (D-037), recorded with the retry task. The
/// payload is numeric only (SEC-008): the 1-based retry number and
/// the pause that follows; no paths, no content — the executor has no
/// project context, and the final verdict (after the last retry
/// fails) is the producing command's own §10 error line.
pub(crate) fn db_busy_retry(attempt: usize, pause_ms: u64) {
    tracing::warn!(
        target: "eunomia::db",
        attempt,
        pause_ms,
        "database busy; retrying the operation after the pause"
    );
}

/// The `activity_list` command failed (T-027, §10's rule that every
/// error reaches the log with its code): the payload is the error's
/// own §7.10 vocabulary — the code literal, the interpolation params
/// (which name the rejected filter field/value/reason, or carry the
/// classified SQLite facts) and the OS facts from `details` when the
/// failure had any. The reachable §10 answers are the `E_VALIDATION`
/// rejections of the query itself — the page bounds, a non-DB-002
/// date bound or an inverted range, an unknown `actions`/`result`
/// member (each naming the field, the value and the reason) — the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), the store-contract `E_VALIDATION` twins of the
/// same bounds (`ActionLogError::Timestamp`/`Range`), the
/// `ActionLogCorrupt` fallback of a corrupt journal cell, and the
/// shared base classifier's SQL classes through the paged read (busy
/// exhaustion, a corrupt database). `error` level: the Activity
/// window shows the failure to the user, and the log line is its
/// durable half (the `recovery_failed` rationale, applied to this
/// command). A *successful* list deliberately logs nothing — reading
/// the journal is not an event, and journaling it would feed the
/// journal itself.
pub(crate) fn activity_list_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::action_log",
        "the activity list query failed"
    );
}

/// The `settings_get` command failed (T-030, §10's rule that every
/// error reaches the log with its code): the payload is the error's
/// own §7.10 vocabulary, in the `activity_list_failed` shape. The
/// command takes no input, so the reachable §10 answers are the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), the `SettingsCorrupt` fallback of a corrupt
/// stored value cell (class-only text — the stored value and its key
/// never reach the log line), and the shared base classifier's SQL
/// classes through the settings read (busy exhaustion, a corrupt
/// database). `error` level: the Settings window cannot open on
/// defaults it cannot trust, and the log line is the failure's
/// durable half. A *successful* read deliberately logs nothing —
/// reading settings is not an event (the `activity_list_failed`
/// rationale).
pub(crate) fn settings_get_failed(error: &AppError) {
    failure_edge!(error, "eunomia::settings", "the settings read failed");
}

/// The `settings_set` command failed (T-030, §10's every-error rule):
/// the payload is the error's own §7.10 vocabulary, in the
/// `activity_list_failed` shape. The reachable §10 answers are the
/// `E_VALIDATION` rejections of the changes list (an empty list, an
/// unknown or duplicated key, a value that is not JSON or violates
/// its key's §6.5 type/range/vocabulary/shape — each naming the key,
/// the sent value and the reason), the honest no-database answer (the
/// corrupt recovery state's `NoDatabase` fallback, or a
/// typed-refusal session's parked envelope — D-397), the
/// store-contract `E_VALIDATION` twin of the same validation (the
/// store re-validates a value before writing), the shared base
/// classifier's SQL classes through the writes, the journal insert
/// and the applied-state read (busy exhaustion, a corrupt database, a
/// constraint abort), the `SettingsCorrupt` fallback of a corrupt
/// cell at the applied-state read, and the journal insert routed
/// through the action-log mapper, never the settings fallback's free
/// text (the two error families are not interchangeable — an insert
/// produces `StorageError::Sql` only). `error` level, and deliberately
/// not accompanied by any journal entry: the operation's transaction
/// rolled back (D-051), so no `settings.changed` entry exists for a
/// failed save — this line is the failure's only durable record,
/// which is exactly why the §10 rule matters here.
pub(crate) fn settings_set_failed(error: &AppError) {
    failure_edge!(error, "eunomia::settings", "the settings save failed");
}

/// The `app_info` command failed (T-031, §10's every-error rule): the
/// payload is the error's own §7.10 vocabulary, in the
/// `activity_list_failed` shape. The only reachable failure is the
/// missing `DataRoot` state (an uninitialized-app bug — the state is
/// managed before anything that could fail), so this line is a
/// wiring-canary record, not a user-facing situation the About window
/// acts on. Target `eunomia::system`, the §7.10 System-module group
/// the command belongs to (`data_folder_opened`/`_failed`).
pub(crate) fn app_info_failed(error: &AppError) {
    failure_edge!(error, "eunomia::system", "the app_info command failed");
}

/// An update check failed (T-134, §10's `E_UPDATE_FAILED` row: "No
/// network, or the update signature is invalid" → "Update not
/// installed; work continues" → "Retry later"): the payload is the
/// error's own §7.10 vocabulary, in the `activity_list_failed` shape.
/// Called by BOTH halves — the `update_check` command (the one
/// logging edge of its split body) and the session tail's spawned
/// startup check, which has no caller to answer and whose ONLY
/// durable record of the failure is this line (the reason the §10
/// rule matters here). The message names the row's effect and user
/// action so the line alone answers "what happened and what now".
/// A *successful* check deliberately logs nothing: the check is a
/// fact answer, not an event (the `app_info` posture). The startup
/// verdict is published for About through `update_startup_status`
/// (T-372); the on-demand verdict is the command's own answer. Target
/// `eunomia::updater`, the module that owns the app's one network
/// surface (NFR-013).
pub(crate) fn update_check_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::updater",
        "the update check failed (update not installed; work continues — retry later)"
    );
}

/// The update-cancel command's wiring refusal (T-372). An idle or stale
/// cancel is a successful no-op and never reaches this edge; only missing
/// managed state is an error, with the same class-only §10 payload.
pub(crate) fn update_cancel_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::updater",
        "the update cancellation command failed (no check was cancelled)"
    );
}

/// The startup-status command's wiring refusal (T-372). Reading a verdict
/// is network-free; this edge therefore names only the unavailable managed
/// state and never suggests retrying the feed.
pub(crate) fn update_status_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::updater",
        "the update startup-status command failed (the verdict is unavailable)"
    );
}

/// An update installation failed (T-135, §10's `E_UPDATE_FAILED` row:
/// "No network, or the update signature is invalid" → "Update not
/// installed; work continues" → "Retry later"): the error's own §7.10
/// vocabulary in the `activity_list_failed` shape. The command's one
/// `.inspect_err` edge covers the sync refusal, plugin-liveness refusal,
/// re-check, download, signature and platform installer. Target
/// `eunomia::updater`, the module that owns the app's one network
/// surface (NFR-013); successful outcomes deliberately log no routine
/// line, the `app_info` fact-answer posture.
pub(crate) fn update_install_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::updater",
        "the update install failed (update not installed; work continues — retry later)"
    );
}

/// A recovery operation preserved the damaged database (T-024, §10's
/// recovery screen): renamed — never deleted — from the database path
/// to `db-backups/pre-recovery-<UTC>.sqlite3`. `info` with both paths:
/// this is the audit line that answers "where did my old database
/// go?", and it must be reconstructable from the log alone. Emitted
/// before the replacement is published, so a crash between the two
/// still leaves the trail.
pub(crate) fn recovery_preserved(from: &Path, to: &Path) {
    tracing::info!(
        target: "eunomia::db",
        from = %bounded_path(from),
        to = %bounded_path(to),
        "recovery: the damaged database was preserved (renamed, not deleted)"
    );
}

/// A `db_recreate` completed: the damaged database is preserved under
/// its `pre-recovery-<UTC>` name and an empty database was created and
/// reopened at the database path (§7.10). `info`: the audit line of a
/// completed user-visible recovery action.
pub(crate) fn recovery_recreated(db_path: &Path) {
    tracing::info!(
        target: "eunomia::db",
        path = %bounded_path(db_path),
        "recovery: started with an empty database (the damaged file is in db-backups/)"
    );
}

/// A `db_restore_backup` completed: the chosen copy replaced the
/// database and was reopened (§7.10). `info`, both paths — the source
/// copy stays where it was (the restore never consumes it; T-253's
/// age-based retention may retire an aged copy later, at the reopen,
/// like any other aged copy), and the line is the audit record of
/// which copy became the database.
pub(crate) fn recovery_restored(backup: &Path, db_path: &Path) {
    tracing::info!(
        target: "eunomia::db",
        backup = %bounded_path(backup),
        path = %bounded_path(db_path),
        "recovery: the chosen copy replaced the database (the copy itself is untouched)"
    );
}

/// A recovery command failed (§10's rule that every error reaches the
/// log with its code): the payload is the error's own §7.10 vocabulary
/// — the code literal and its interpolation params (which name the
/// rejected backup, the failed step's path, or the gate evidence) —
/// exactly the `db_too_new`/`db_corrupt` shape, plus the OS facts from
/// `details` when the failure had any (§10 names the OS code a
/// first-class fact of every error line; the I/O-mapped errors carry
/// theirs only there). `error` level: the recovery screen shows the
/// failure to the user, and the log line is its durable half.
pub(crate) fn recovery_failed(error: &AppError) {
    failure_edge!(error, "eunomia::db", "recovery operation failed");
}

/// The data directory was opened in the OS file manager
/// (`app_open_data_folder`, §7.10). `info`: a user-visible action with
/// no failure state of its own — the audit fact is that the folder was
/// shown.
pub(crate) fn data_folder_opened(path: &Path) {
    tracing::info!(
        target: "eunomia::system",
        path = %bounded_path(path),
        "data directory opened in the file manager"
    );
}

/// Opening the data directory in the OS file manager failed
/// (`app_open_data_folder`): the opener plugin's own failure, mapped
/// to its §7.10 wire form (the D-037 fallback code, the opener's text
/// in `details`). `error` level with the code literal and params —
/// the same §10 payload shape as [`recovery_failed`], OS facts
/// included when present.
pub(crate) fn data_folder_open_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::system",
        "opening the data directory failed"
    );
}

/// The `dialog_pick_folder` command failed (T-073, §10's every-error
/// rule): the payload is the error's own §7.10 vocabulary, in the
/// `activity_list_failed` shape — a vanished pick carries
/// `E_PROJECT_UNAVAILABLE` with the picked path in `params` and the
/// OS refusal in `details`; a plugin failure carries the fallback
/// code with the plugin's text. `error` level: the folder picker is
/// the only road into the add-project flow, and the log line is the
/// failure's durable half. A *successful* pick deliberately logs
/// nothing: the session allowlist is in-memory bookkeeping, not an
/// event the journal or the file log records (reading the journal to
/// log the picker would be the `activity_list` self-feed, and the
/// future `project.added` entry covers the flow's real event).
pub(crate) fn dialog_pick_folder_failed(error: &AppError) {
    failure_edge!(error, "eunomia::system", "the folder picker command failed");
}

/// The `project_add_manual` command failed (T-074, §10's every-error
/// rule): the payload is the error's own §7.10 vocabulary, in the
/// `dialog_pick_folder_failed` shape — the §10 answers the flow can
/// reach (the `E_SYNC_RUNNING` SYS-005 refusal while a sync holds
/// the global flag (T-105), the `E_VALIDATION` SEC-003 rejection of
/// a path from nowhere, `E_NOT_A_REPO` for a folder outside any
/// repository, `E_PROJECT_UNAVAILABLE` for a refused probe, the
/// `E_VALIDATION` envelope of a §6.9 field, the store fallbacks, and
/// the honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397)). `error` level: the log line is the failure's
/// durable half. The typed outcomes that are NOT failures — the
/// repo-root offer, the
/// duplicate message, the archive-restore offer — are success-shaped
/// responses and deliberately log nothing (nothing happened; the
/// journal records events, and a refusal wrote none), and a
/// *successful* add is the journal's own `project.added` entry,
/// written inside the operation's transaction (D-051) — never
/// duplicated into the file log (the info+user+ok unmirrored shape).
pub(crate) fn project_add_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "adding a project by hand failed"
    );
}

/// The `exclusions_list` command failed (T-078, §10's every-error
/// rule): the `settings_get_failed` shape over the Projects target —
/// the reachable classes are the store fallback of a corrupt
/// exclusion cell (the `ProjectsCorrupt` diagnostic), the shared base
/// classifier's SQL classes (`ProjectsError::Sql` — busy exhaustion,
/// a corrupt database), and the honest no-database
/// answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397).
/// `error` level per the facade contract; a successful read is never
/// journaled and logs nothing (reading is not an event — the
/// `activity_list` rationale).
pub(crate) fn exclusions_list_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "listing the excluded paths failed"
    );
}

/// The `exclusion_remove` command failed (T-078, §10's every-error
/// rule): the `project_add_failed` shape — the reachable §10 answers
/// are the `E_SYNC_RUNNING` SYS-005 refusal while a sync holds the
/// global flag (T-105), the typed `E_VALIDATION` refusal of an id no
/// row matches (a stale screen's row), the shared base classifier's
/// SQL classes (`ProjectsError::Sql` through the list/delete reads,
/// `StorageError::Sql` through the journal insert — busy exhaustion,
/// a corrupt database, a constraint abort), the store fallback of
/// a corrupt exclusion cell (`ProjectsCorrupt`), and the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397).
/// A successful removal is the journal's own `project.changed`
/// entry, written inside the operation's transaction (D-051) — never
/// duplicated into the file log (the info+user+ok unmirrored shape).
pub(crate) fn exclusion_remove_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "removing a path exclusion failed"
    );
}

/// The `projects_reorder` command failed (T-080, §10's every-error
/// rule): the `exclusion_remove_failed` shape — the reachable §10
/// answers are the `E_SYNC_RUNNING` SYS-005 refusal while a sync
/// holds the global flag (T-105), the typed `E_VALIDATION` refusal of
/// a list that does not name the active set exactly once each (a
/// stale screen's order), the shared base classifier's SQL classes
/// (`ProjectsError::Sql` through the ordered read and the
/// renumbering, `StorageError::Sql` through the journal insert — busy
/// exhaustion, a corrupt database, a constraint abort), the store
/// fallback of a corrupt projects cell (`ProjectsCorrupt`), and the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397). A successful reorder is the journal's own
/// `project.changed` entry, written inside the operation's
/// transaction (D-051) — never duplicated into the file log (the
/// info+user+ok unmirrored shape); the verified no-op (a re-sent
/// unchanged order) writes nothing and logs nothing.
pub(crate) fn projects_reorder_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "saving the new project order failed"
    );
}

/// The `project_archive` command failed (T-108, §10's every-error
/// rule): the `exclusion_remove_failed` shape — the reachable §10
/// answers are the `E_SYNC_RUNNING` SYS-005 refusal while a sync
/// holds the global flag (the gate runs first, so the refusal is the
/// answer whatever the input is), the typed `E_VALIDATION` refusal of
/// an id no row matches (a stale screen's row), the shared base
/// classifier's SQL classes (`ProjectsError::Sql` through the row
/// read, the archive transition and the exclusion write,
/// `StorageError::Sql` through the journal insert — busy exhaustion,
/// a corrupt database, a constraint abort), the store fallback of a
/// corrupt projects/exclusions cell (`ProjectsCorrupt`), and the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397). A successful archive is the journal's own
/// `project.archived` entry, written inside the operation's
/// transaction (D-051/D-194) — never duplicated into the file log
/// (the info+user+ok unmirrored shape); the verified convergence (a
/// re-send on an already-archived row) writes nothing and logs
/// nothing.
pub(crate) fn project_archive_failed(error: &AppError) {
    failure_edge!(error, "eunomia::projects", "archiving a project failed");
}

/// The `project_restore` command failed (T-109, §10's every-error
/// rule): the `project_archive_failed` shape — the reachable §10
/// answers are the `E_SYNC_RUNNING` SYS-005 refusal while a sync
/// holds the global flag (the gate runs first, so the refusal is the
/// answer whatever the input is), the typed `E_VALIDATION` refusal of
/// an id no row matches (a stale screen's row), the shared base
/// classifier's SQL classes (`ProjectsError::Sql` through the row
/// read, the restore transition and the exclusion deletion,
/// `StorageError::Sql` through the journal insert — busy exhaustion,
/// a corrupt database, a constraint abort), the store fallback of a
/// corrupt projects/exclusions cell (`ProjectsCorrupt`), the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397),
/// and the never-fatal watch-refresh refusal (a degraded pass warns
/// through [`file_watch_mutation_refresh_degraded`], never this line
/// — the restore stands). A successful restore is the journal's own
/// `project.restored` entry, written inside the operation's
/// transaction (D-051/D-205) — never duplicated into the file log
/// (the info+user+ok unmirrored shape); the verified convergence (a
/// re-send on an already-active row) writes nothing and logs nothing.
pub(crate) fn project_restore_failed(error: &AppError) {
    failure_edge!(error, "eunomia::projects", "restoring a project failed");
}

/// The `project_relink` command failed (T-110, §10's every-error
/// rule): the `project_restore_failed` shape — the reachable §10
/// answers are the `E_SYNC_RUNNING` SYS-005 refusal while a sync
/// holds the global flag (the gate runs first, so the refusal is the
/// answer whatever the input is), the typed `E_VALIDATION` refusals
/// of an id no ACTIVE row matches (a stale screen's row) and of a
/// `path_key` another project holds (DB-015, active or archived — the
/// archived arm's params carry the offer's `existing_project_id`),
/// the `E_NOT_A_REPO` and SEC-003 refusals of the picked path, the
/// shared base classifier's SQL classes (`ProjectsError::Sql`
/// through the row read and the path transition, `StorageError::Sql`
/// through the journal insert — busy exhaustion, a corrupt database,
/// a constraint abort), the store fallback of a corrupt projects
/// cell (`ProjectsCorrupt`), the honest no-database answer (the
/// corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397),
/// and the never-fatal watch-refresh refusal (a degraded pass warns
/// through [`file_watch_mutation_refresh_degraded`], never this line
/// — the relink stands). A successful relink is the journal's own
/// `project.changed` entry, written inside the operation's
/// transaction (D-051/D-208) — never duplicated into the file log
/// (the info+user+ok unmirrored shape); the verified convergence (a
/// re-send of the row's own location) writes nothing and logs
/// nothing.
pub(crate) fn project_relink_failed(error: &AppError) {
    failure_edge!(error, "eunomia::projects", "relinking a project failed");
}

/// The `project_update` command failed (T-106, §10's every-error
/// rule): the `project_archive_failed` shape — the reachable §10
/// answers are the `E_SYNC_RUNNING` SYS-005 refusal while a sync
/// holds the global flag (the gate runs first, so the refusal is the
/// answer whatever the input is), the typed `E_VALIDATION` refusal of
/// a field §6.9 rejects (the whole operation is refused before the
/// database, D-201) or of an id no ACTIVE row matches (a stale
/// screen's row, D-201 point 4), the shared base classifier's SQL
/// classes (`ProjectsError::Sql` through the row read and the field
/// update, `StorageError::Sql` through the journal insert — busy
/// exhaustion, a corrupt database, a constraint abort), and the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397).
/// A successful save is the journal's own `project.changed` entry,
/// written inside the operation's transaction (D-051/D-201) — never
/// duplicated into the file log (the info+user+ok unmirrored shape);
/// the verified no-op (a re-send of the stored values) writes nothing
/// and logs nothing.
pub(crate) fn project_update_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "saving the project settings failed"
    );
}

/// The `project_build_preview` command failed (T-358, §10's
/// every-error rule): the `projects_list_failed` shape over this
/// command's own reachable classes — a READ's failure edge, so the
/// reachable §10 answers are the typed `E_VALIDATION` refusal of an
/// id no ACTIVE row matches (unknown, or archived — the
/// `project_update` envelope, decided inside the one read
/// transaction), the honest no-database answer (the corrupt
/// recovery state's `NoDatabase` fallback, or a typed-refusal
/// session's parked envelope — D-397), and the classified store
/// errors of the snapshot read
/// ([`crate::store_errors::build_snapshot_to_app_error`]'s arms —
/// the shared SQLite base classifier for `Sql`, the D-037 fallback
/// for a corrupt vocabulary cell, class-only text, SEC-008's rule:
/// stored library text never reaches the log line) and of the
/// answer's target-path TEXT spelling — the `TargetPathNotUtf8`
/// broken-invariant arm of [`crate::app_support::path_text_or_fallback`]
/// (the §9.4 phase-1-step-2 join the answer carries, spelled by the
/// same single TEXT seam the sync's run rows record). A successful
/// read is never journaled and logs nothing (reading is not an event
/// — the `activity_list` rationale); the answer's text is content,
/// not a diagnostic, and never rides a log line either.
pub(crate) fn project_build_preview_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "building the project preview failed"
    );
}

/// The `project_target_path` command failed (T-407, §10's every-error
/// rule): the `project_build_preview_failed` shape over this
/// command's own reachable classes — a READ's failure edge, so the
/// reachable §10 answers are the typed `E_VALIDATION` refusal of an
/// id no ACTIVE row matches (unknown, or archived — the preview's
/// envelope, decided inside the one read transaction), the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397),
/// and the classified store errors of the by-id row read (the shared SQLite base classifier
/// for `Sql`, the D-037 fallback for a corrupt vocabulary cell,
/// class-only text, SEC-008's rule: stored library text never reaches
/// the log line) and of the join's TEXT spelling — the
/// `TargetPathNotUtf8` broken-invariant arm of
/// [`crate::app_support::path_text_or_fallback`]. A successful read is
/// never journaled and logs nothing (reading is not an event — the
/// `activity_list` rationale).
pub(crate) fn project_target_path_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::projects",
        "reading the project target path failed"
    );
}

/// The `project_get` command failed (T-418, §10's every-error rule,
/// closing the gap D-293 reading 6 recorded for T-382): the
/// `project_target_path_failed` shape over this command's own
/// reachable classes — a READ's failure edge, so the reachable §10
/// answers are the typed `E_VALIDATION` refusal of an id no row
/// matches (unknown — the D-293 reading-4 envelope, unqualified:
/// reading 1 serves archived rows AS STORED, so there is no ACTIVE
/// clause to name), the honest no-database answer (the corrupt
/// recovery state's `NoDatabase` fallback, or a typed-refusal
/// session's parked envelope — D-397), and the classified store
/// errors of the by-id row read (the
/// shared SQLite base classifier for `Sql`, the D-037 fallback for a
/// corrupt vocabulary cell, class-only text, SEC-008's rule: stored
/// library text never reaches the log line). A successful read is
/// never journaled and logs nothing (reading is not an event — the
/// `activity_list` rationale).
pub(crate) fn project_get_failed(error: &AppError) {
    failure_edge!(error, "eunomia::projects", "reading the project failed");
}

/// The `projects_list` command failed (T-244, §10's every-error rule,
/// closing the gap D-096 recorded for T-072): the
/// `projects_reorder_failed` shape — the reachable §10 answers are the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), the shared base
/// classifier's SQL classes (`ProjectsError::Sql` through the ordered
/// read — busy exhaustion, a corrupt database), the store fallback of
/// a corrupt projects cell (`ProjectsCorrupt`), and the blocking-pool
/// join failure of the availability probes (`OperationPanicked` on the
/// §10 `E_INTERNAL` class; `OperationCancelled`/`OperationFailed` on
/// the D-037 fallback). `error` level per the
/// facade contract; a successful read is never journaled and logs
/// nothing (reading is not an event — the `activity_list` rationale).
pub(crate) fn projects_list_failed(error: &AppError) {
    failure_edge!(error, "eunomia::projects", "listing the projects failed");
}

/// The `library_get` command failed (T-083, §7.10 Library module):
/// the `projects_list_failed` shape over the Library target. The
/// reachable §10 answers are the honest no-database answer (the
/// corrupt recovery state's `NoDatabase` fallback, or a
/// typed-refusal session's parked envelope — D-397) and the
/// classified store errors of the one transaction — the shared SQLite base classifier for `Sql`, the
/// D-037 fallback for a corrupt vocabulary cell (class-only text,
/// SEC-008's rule: an instruction title or variant name never reaches
/// the log line).
pub(crate) fn library_get_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "reading the library tree failed");
}

/// The `sync_run` command failed (T-118, §9.4, §10's every-error rule):
/// the `projects_list_failed` shape over the Sync target, with ONE
/// recorded carve-out (D-553, the D-132/D-190 reconciliation): the
/// `E_BACKUP_FAILED` envelope keeps its project NAME on the wire (the
/// spec's one demand for exactly that message) but out of THIS line —
/// see the code's own comment. The reachable
/// §10 answers are the `E_SYNC_RUNNING` SYS-004 refusal of a second
/// start (§9.4 phase 0 step 1), the honest no-database answer (the
/// corrupt recovery state's `NoDatabase` fallback, or a
/// typed-refusal session's parked envelope — D-397), the typed
/// `E_DISK_FULL`/`E_BACKUP_FAILED` envelopes
/// of the two in-phase aborts (their run rows carry the verdicts —
/// phase 1's tail rule, phase 2's step 2), and the classified store
/// errors of any phase's transactions — each of those last ones leaves
/// a terminal `aborted` row behind (the P3-4 ruling, D-138), so the
/// line and the row agree, with ONE carve-out: a refused abort leaves
/// the row `running` and takes the [`sync_run_abort_refused`] line
/// beside this one. Per-project outcomes never reach this edge:
/// `skipped`/`failed` projects are rows of a finished run, journaled by
/// phase 4 (D-051) and carried by [`sync_project_refused`] — a line
/// here would double the §7.7 record.
pub(crate) fn sync_run_failed(error: &AppError) {
    // The D-132/D-190 reconciliation (D-553): the `E_BACKUP_FAILED`
    // envelope is the ONE wire answer the spec demands carry the
    // project NAME (UI-011's "Where" row interpolates exactly it),
    // and D-190 makes that name stored user text — so the file-log
    // view of exactly that code keeps the code, the OS facts and the
    // source path (a real path, the log vocabulary SEC-008 permits)
    // and omits the `params` map (whose `project` member carries the
    // name) and the composed `os_message` (which embeds the name and
    // the slug-bearing §5.5 folder path). Every other code's envelope
    // logs its full payload unchanged.
    if error.code == ErrorCode::BackupFailed {
        tracing::error!(
            target: "eunomia::sync",
            code = error.code.as_str(),
            path = ?error.params.get("path").map(|path| bounded_param(path)),
            os_code = ?error.details.as_ref().and_then(|details| details.os_code),
            os_kind = ?error.details.as_ref().and_then(|details| details.os_kind.as_deref()),
            "running a sync failed"
        );
        return;
    }
    failure_edge!(error, "eunomia::sync", "running a sync failed");
}

/// The best-effort abort of a failed run was itself refused (T-118,
/// the P3-4 wrapper's degraded half): the run row stays `running` with
/// the flag already released — the startup `interrupted` recovery's
/// case — and this line is the only record of WHY no terminal row
/// exists. `error` level: the next reader of `sync_runs` meets a
/// running row that will never finish on its own; the original error
/// (`sync_run_failed`'s line, the same call) names the cause that
/// stopped the run, this one names the abort that could not land —
/// two facts, two lines, neither pretending the run finished.
pub(crate) fn sync_run_abort_refused(code: ErrorCode) {
    tracing::error!(
        target: "eunomia::sync",
        code = code.as_str(),
        "writing the failed run's aborted row was refused; the run row stays running"
    );
}

/// A sync run stopped by its user before the backups (T-118): the D-25
/// gate's answer (`NeedsConfirmation` — the UI re-calls with
/// `confirm_empty=true` or declines) and the cancel point's (§9.4's
/// "declining cancels the whole run"; after phase 2 no stop exists).
/// `info` + the typed [`AbortDetails`] the stop also wrote into the
/// row (D-553: the reason is the closed abort vocabulary — a
/// class-only line, never a composed string, so the facade parameter
/// is the store's enum): the stop is a decision, not a failure, and
/// the run row's `aborted` details cell carries the same sentence.
/// The §7.7 journal's own half (T-337/D-234): the CANCEL
/// point's stop transaction journals a `sync.run_cancelled` entry
/// (info/user/skipped — the unmirrored shape, so this line stays the
/// file log's only record of the stop, carrying the reason the entry
/// cannot); the D-25 gate's stop still journals nothing (the decline
/// rides no code path — the gate row is the queryable truth, D-223
/// reading 5, D-217).
pub(crate) fn sync_run_aborted(reason: &AbortDetails) {
    tracing::info!(
        target: "eunomia::sync",
        reason = %reason,
        "the sync run was stopped before the backups"
    );
}

/// The `sync_cancel` command failed (T-120, §10's every-error rule):
/// the `sync_run_failed` shape over the one reachable answer — the
/// honest missing-state fallback of the managed slot
/// (`SyncCancelSlotMissing`, an uninitialized-app bug: the state is
/// managed by `setup` before anything that could fail, so its absence
/// is a wiring gap, and the command owns no database access for any
/// store refusal to reach the wire through). Every ANSWER the
/// command gives — `cancelled`, `tooLate`, `nothingToCancel` — is a
/// state, never a failure, and logs nothing here: the run's own
/// answer (the `aborted` summary D-138's law defines, or its
/// completion) is the record the next reader meets.
pub(crate) fn sync_cancel_failed(error: &AppError) {
    failure_edge!(error, "eunomia::sync", "cancelling the running sync failed");
}

/// The `sync_status` command failed (T-121, §10's every-error rule):
/// the `projects_list_failed` shape over the sync target — a READ's
/// failure edge, so the reachable §10 answers are the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397)
/// and the classified store errors of the one transaction (the shared SQLite base classifier
/// for `Sql`, the D-037 fallback for a corrupt vocabulary cell —
/// class-only text, SEC-008's rule). A successful read logs nothing:
/// reading is not an event, and every ANSWER the command gives is a
/// state.
pub(crate) fn sync_status_failed(error: &AppError) {
    failure_edge!(error, "eunomia::sync", "reading the sync status failed");
}

/// The `sync_last_result` command failed (T-121, §10's every-error
/// rule): the `sync_status_failed` twin over this command's own
/// reachable classes — the honest no-database answer (the corrupt
/// recovery state's `NoDatabase` fallback, or a typed-refusal
/// session's parked envelope — D-397) and the classified store
/// errors of the two read transactions (the `noRuns`/`completed` ANSWERS are states and log
/// nothing).
pub(crate) fn sync_last_result_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::sync",
        "reading the last sync result failed"
    );
}

/// Emitting a `sync://progress` event failed (T-119): the run itself
/// is unaffected — the emission is display-only, throttled to at most
/// ten per second, and the command's ANSWER carries the terminal
/// state the dropped events previewed (the `scan_progress_emit_failed`
/// twin, D-202). `warn`, not `error`, for exactly the scan edge's
/// reason: a missed UI update, not lost state. The tauri error is the
/// whole payload — it carries no user paths.
pub(crate) fn sync_progress_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::sync",
        error = %error,
        "emitting a sync progress event failed; the run continues"
    );
}

/// Emitting the `sync://close-confirmation` ask failed (T-123,
/// §9.4's "Closing the window or exiting the app during a sync";
/// D-219 point 2): the close was still PREVENTED (a sync runs — the
/// process must survive to finish the current write), but the UI
/// never learns it should ask, so the user sees the window stay open
/// with no dialog and can retry the close. `warn`, not `error`, for
/// the same reason as the progress twin: a missed UI update, not lost
/// state — the run itself is unaffected and the retry re-asks. The
/// tauri error is the whole payload — it carries no user paths
/// (SEC-008's class-only posture).
pub(crate) fn sync_close_confirmation_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::sync",
        error = %error,
        "emitting the sync close-confirmation ask failed; the close stays prevented"
    );
}

/// The `sync_confirm_exit` command's failure edge (T-123, D-219):
/// the only reachable class is the honest missing-state fallback of
/// the managed close state (an uninitialized-app bug — the command
/// owns no database access, so no store refusal can reach the wire
/// through it). Every ANSWER the command gives is a state or the
/// exit itself, and logs nothing. The `sync_cancel_failed` family
/// shape: `error` level, the §10 code and the class-only diagnostic
/// fields.
pub(crate) fn sync_confirm_exit_failed(error: &AppError) {
    tracing::error!(
        target: "eunomia::sync",
        code = error.code.as_str(),
        os_code = ?error.details.as_ref().and_then(|details| details.os_code),
        os_kind = ?error.details.as_ref().and_then(|details| details.os_kind.as_deref()),
        os_message = ?error.details.as_ref().and_then(|details| details.os_message.as_deref()),
        "confirming the sync close exit failed"
    );
}

/// The confirmed exit's write-wait budget expired (T-605, D-219
/// point 5's clarified reading): the write unit's wait ran past the
/// budget (the
/// [`CONFIRM_EXIT_WAIT_BUDGET`](crate::sync::close::CONFIRM_EXIT_WAIT_BUDGET)
/// the confirm flow arms) — the stuck-mount world (D-156's
/// motivating case), where §9.5's bounded retry attempts say nothing
/// about a hung syscall's duration — and the exit the user confirmed
/// stops waiting and proceeds. `warn`, not `error`: the exit is the
/// confirmed intent landing, not a failure, and the mid-write death
/// arm is the machinery §9.4 itself defines — §9.5's old-or-new
/// atomicity plus the startup `interrupted` sweep that records the
/// corpse run row through its own line
/// ([`sync_runs_interrupted`]). The budget's milliseconds are the
/// whole payload — a number, never user content (SEC-008's
/// class-only posture). One honest boundary, carried from the
/// module's own record (`std::process::exit` ends the loop, so lines
/// queued in the process's final moments can be lost): this line is
/// the degrade's only trace, and even it rides that window.
pub(crate) fn sync_confirm_exit_wait_expired(budget: Duration) {
    tracing::warn!(
        target: "eunomia::sync",
        budget_ms = budget.as_millis(),
        "the confirmed exit's write wait exceeded its budget; the exit stops \
         waiting and proceeds"
    );
}

/// The crash-recovery sweep's record line (§9.4's "recovery after a
/// crash", T-258): N run rows a dead process left `running` were
/// marked `interrupted`. Emitted at the TWO moments no run can be
/// live — the `setup` hook (§9.4's literal "at startup") and the
/// recovery commands' reopen tail (a restored copy may carry the
/// corpses; recovery mode never managed a `Db`, so no run of this
/// process exists). `warn`: a process death is a degraded fact the
/// user should find in the log, but the launch itself is healthy —
/// the corpses are history now, the files are intact by §9.5's
/// atomicity, and the hashes were recalculated by the DB-022 startup
/// pass (T-101, already wired). The count is the whole payload:
/// SEC-008's class-only posture — run ids are DB keys, not user
/// content, and the count is the fact triage needs. A clean database
/// (zero corpses) logs nothing here: the sweep's no-op is not an
/// event (the `AlreadyPresent` posture).
pub(crate) fn sync_runs_interrupted(count: usize) {
    tracing::warn!(
        target: "eunomia::sync",
        count,
        "sync runs left running by a dead process were marked interrupted"
    );
}

/// The crash-recovery sweep's refusal line (§9.4, T-258): the corpse
/// rows stay `running` — exactly the state the sweep exists to clear,
/// so the next reader of `sync_runs` meets rows that will never
/// finish on their own. Emitted at the sweep's two callers (the
/// `setup` hook and the recovery commands' reopen tail). `error` per
/// the facade contract; both callers continue anyway (the D-046/
/// D-054 startup-housekeeping degrade), and the next restart retries
/// the idempotent sweep. The `code` is the store failure's §10
/// literal — the class-only fact, never the error's params.
pub(crate) fn sync_runs_interrupt_failed(code: ErrorCode) {
    tracing::error!(
        target: "eunomia::sync",
        code = code.as_str(),
        "marking interrupted the runs left running by a dead process was refused; \
         the rows stay running and the next restart retries"
    );
}

/// One per-project refusal of a finished run (T-118, §10's every-error
/// rule: "every error is written to the log with its code, project,
/// path, and OS code"; T-639/D-638 completes the field list): the §10
/// code travels as the typed [`ErrorCode`](crate::errors::ErrorCode),
/// `project` is the machine-generated project id (a DB-002 UUIDv7
/// TEXT — the D-541 reading 1: rule 8 keeps user content off the line,
/// not machine ids; the sanctioned `&str` parameter beside `os_kind`
/// and the sweep warns' `project`), `path` is the frozen snapshot
/// target path phase 0 built and stored in
/// `sync_run_projects.target_path` (the row and journal spelling; the
/// only path a step-1 skip can name — no resolved path exists when
/// the folder is unavailable), the OS facts ride `details` when an OS
/// call produced the refusal (the row has no column for them —
/// D-131's round-1 P3-5 and D-133 added them to the outcomes FOR this
/// line), and the message is the store's closed [`VerdictMessage`]
/// vocabulary (D-553: the enum's class-only `Display` — paths and
/// codes, never file content — so the parameter is typed, never a
/// free `&str` a producer could pour composed text into). `failed`
/// picks the level: a skip is the deliberate warn of a project the
/// run walked past, a failure the error of a write that refused. The
/// §7.7 journal entries are phase 4's (D-051); this is the file log's
/// half.
pub(crate) fn sync_project_refused(
    failed: bool,
    project: &str,
    path: &Path,
    code: ErrorCode,
    os_code: Option<i32>,
    os_kind: Option<&str>,
    message: &VerdictMessage,
) {
    // `tracing::event!` takes its level as a macro-time constant, so
    // the two levels are two spelled events over the one payload.
    if failed {
        tracing::error!(
            target: "eunomia::sync",
            code = code.as_str(),
            project,
            path = %bounded_path(path),
            os_code = ?os_code,
            os_kind = ?os_kind,
            message = %message,
            "a project's write of the run was refused"
        );
    } else {
        tracing::warn!(
            target: "eunomia::sync",
            code = code.as_str(),
            project,
            path = %bounded_path(path),
            os_code = ?os_code,
            os_kind = ?os_kind,
            message = %message,
            "a project of the run was skipped"
        );
    }
}

/// One retention failure of a finished run's housekeeping (D-553, the
/// typed payload of [`sync_run_degraded`]'s retention member): the
/// class of the refusal, the `backup_records` row it is about, and
/// the §5.5 path — present ONLY when the deletion guard accepted the
/// cell (a real path; a guard-refused cell is arbitrary database
/// text and carries none, the D-358 posture). The two run-level
/// members spell the sweep's own refusals, which no record backs.
///
/// The fields' production reader is the `?retention` field of the
/// [`sync_run_degraded`] event (derived `Debug` — which the
/// dead-code lint deliberately ignores, hence the allow): the
/// class-only rendering IS the payload.
#[derive(Debug)]
#[allow(dead_code)] // read through the event's Debug rendering; tested today
pub(crate) enum RetentionLine {
    /// One record the sweep could not prune: the refusal class, the
    /// row id, and the §5.5 path when the deletion guard accepted
    /// the cell.
    Record {
        /// The refusal's class-only kind literal.
        kind: &'static str,
        /// The `backup_records` id.
        record_id: String,
        /// The record's §5.5 relative layout path — only for
        /// guard-accepted cells.
        path: Option<String>,
    },
    /// The retention sweep itself was refused and skipped (a SQL
    /// class): no record is implicated.
    SweepRefused,
    /// The `backup.retention` keep limit could not be read, so the
    /// sweep did not run.
    KeepUnreadable,
}

/// One journal insert refusal of a finished run's housekeeping
/// (D-553): which entry shape refused, and under which §10 code —
/// the class-only facts of the swallow phase 4 reports. The code
/// field's production reader is the `?journal` field of the
/// [`sync_run_degraded`] event (derived `Debug` — which the
/// dead-code lint deliberately ignores, hence the allow).
#[derive(Debug)]
#[allow(dead_code)] // read through the event's Debug rendering; constructed only by phase 4's journal swallow (no test constructs it — the suite pins the report's emptiness)
pub(crate) enum JournalLine {
    /// A per-project `sync.project_result` entry could not be
    /// journaled.
    ProjectResult {
        /// The refused insert's classified §10 code.
        code: ErrorCode,
    },
    /// The run's `sync.run_finished` summary entry could not be
    /// journaled.
    RunSummary {
        /// The refused insert's classified §10 code.
        code: ErrorCode,
    },
}

/// The never-fatal aftermath of a finished run (T-118, D-134's
/// follow-up: "T-118's log lines consume RetentionReport/
/// JournalReport/DirtyReport"): the retention sweep's, the journal's
/// and the after-commit dirty pass's reported refusals, counted and
/// carried as TYPED payloads (D-553: [`RetentionLine`] and
/// [`JournalLine`] for the two report members, the §10
/// [`ErrorCode`](crate::errors::ErrorCode) for the dirty refusal —
/// the free `&[String]`/`&str` parameters this edge used to take
/// were the route a refused `backup_records.backup_path` cell took
/// into the file log; the closed types cannot carry composed text).
/// `warn`: the verdict is committed, the summary was served, and the
/// next trigger retries everything that refused (D-122/D-121's
/// at-least-once). The watcher's after-sync refresh is NOT a member
/// since T-589/D-532: the trigger is fire-and-forget, and a failed
/// watch pass is the service's own §10 line
/// ([`file_watch_pass_failed`], D-155) — the retired `watch` member
/// answered for an await that no longer exists.
pub(crate) fn sync_run_degraded(
    retention: &[RetentionLine],
    journal: &[JournalLine],
    dirty: Option<ErrorCode>,
) {
    tracing::warn!(
        target: "eunomia::sync",
        retention_failures = retention.len(),
        journal_failures = journal.len(),
        dirty_failure = ?dirty.map(ErrorCode::as_str),
        retention_lines = ?retention,
        journal_lines = ?journal,
        "the finished sync's housekeeping reported failures; the verdict stands"
    );
}

/// The step-7 stale-tmp sweep could not list the target folder
/// (T-619, D-541): the §9.4 phase 1 housekeeping deletion's
/// folder-level refusal, the sweep did nothing this pass. `warn`,
/// not `error`: the sweep is hygiene, the project's verdict stands,
/// and the next sync's sweep retries the whole folder (the D-088
/// convergence rule). The payload is §10's own fact set for the
/// fields the sweep has: the project id (a machine identity — rule
/// 8 does not keep it off the line, the `project_relink` envelope
/// precedent), the swept folder's path (the log vocabulary SEC-008
/// permits; never file content), and the OS pair — the raw code and
/// the `ErrorKind` class — read through [`TmpSweepError::io_error`];
/// no strerror text rides the message. No §10 code names the sweep
/// (it is not a §9.4 verdict step), so the OS facts alone are the
/// every-error record (D-541's reading, review round 1's P2-1 adding
/// the project and path fields the general rule names). A healthy
/// sweep logs nothing (the no-line policy); a missing folder never
/// reaches here (the sweep's own no-op).
pub(crate) fn sync_tmp_sweep_listing_failed(project: &str, folder: &Path, error: &std::io::Error) {
    tracing::warn!(
        target: "eunomia::sync",
        project,
        folder = %bounded_path(folder),
        os_code = ?error.raw_os_error(),
        os_kind = ?error.kind(),
        "the stale-tmp sweep could not list the target folder; \
         nothing was swept and the next sync's sweep retries"
    );
}

/// The step-7 stale-tmp sweep could not remove every stale staging
/// file it matched (T-619, D-541): the per-file refusals of the
/// §9.4 phase 1 housekeeping deletion, counted. `warn`, not
/// `error`: the sweep is hygiene, the project's verdict stands, the
/// refused files stay on disk and the next sync's sweep retries
/// them. The payload is §10's project and path fields (the machine
/// id and the swept folder — the same vocabulary the listing arm
/// carries) plus the two counts — how many stale files the pass
/// removed and how many resisted. Per-entry paths and OS errors
/// would be detail nobody reads (the report the audit flagged); the
/// sweep's own convergence rule owns the retry. A healthy sweep —
/// everything matched removed, nothing refused — logs nothing (the
/// no-line policy), so the line fires only for the counted shape.
pub(crate) fn sync_tmp_sweep_files_refused(
    project: &str,
    folder: &Path,
    deleted: usize,
    failed: usize,
) {
    tracing::warn!(
        target: "eunomia::sync",
        project,
        folder = %bounded_path(folder),
        deleted,
        failed,
        "the stale-tmp sweep could not remove every stale staging file \
         it matched; the rest stay on disk and the next sync's sweep \
         retries"
    );
}

/// The `scan_start` command's ONE failure edge (T-076, the D-096
/// law): every `Err` path of the command — the `E_SYNC_RUNNING`
/// second-start refusal, the SEC-003 refusal of a path off the
/// allowlists (a vanished root lands in this refusal, not in an
/// availability envelope: the canonicalize failure answers the
/// recorded "not allowlisted" policy verdict whatever the disk/path
/// OS reason — the `E_PROJECT_UNAVAILABLE` class belongs to the
/// commit-side probes), the settings/registry read, the
/// blocking-pool join — flows through here with the error's own
/// §7.10 vocabulary. The
/// settings/registry read opens with the managed-database resolution
/// (the per-scan snapshot), so the honest no-database answer (the
/// corrupt recovery state's `NoDatabase` fallback, or a
/// typed-refusal session's parked envelope — D-397) is reachable at
/// this edge. `error` level per §10's every-error rule. A
/// *successful* scan logs
/// nothing: a read-only walk that answers its result is not an
/// event (the `AlreadyPresent` posture); the cancelled stop is the
/// decision's own info line ([`scan_cancelled`]).
pub(crate) fn scan_start_failed(error: &AppError) {
    failure_edge!(error, "eunomia::scan", "running a repository scan failed");
}

/// The `scan_commit` command's ONE failure edge (T-077, the D-096
/// law): every `Err` path of the command — the `E_SYNC_RUNNING`
/// SYS-005 refusal, the SEC-003 discovered-set rejection of a path no
/// completed scan reported, `E_PROJECT_UNAVAILABLE` for a folder that
/// vanished since the scan, `E_NOT_A_REPO` for one that is no longer
/// a root, the `E_VALIDATION` envelope of a §6.9 field, the store
/// fallbacks of the one-transaction batch (busy exhaustion, a corrupt
/// cell, a rolled-back row) and the blocking-pool joins — flows
/// through here with the error's own §7.10 vocabulary, in the
/// `project_add_failed` shape. The database resolves before any
/// probe (`managed_db`, the recovery-mode-consistent order), so the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397) is reachable at this edge ahead of the SEC-003
/// rejection. `error` level per §10's every-error rule. The typed
/// non-add outcomes (`already_added`, `archived`) and
/// the empty selection are success-shaped answers and log nothing; the
/// excluded branch is a write — it lifts the exclusion, registers the
/// row and journals `project.added` + `exclusion.removed` (D-196) —
/// and a successful commit is its own journal entries, written inside
/// the operation's transaction (D-051) — never duplicated into the
/// file log (the info+user+ok unmirrored shape).
pub(crate) fn scan_commit_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::scan",
        "adding the selected scanned repositories failed"
    );
}

/// The post-commit §6.9 write-access probe of `scan_commit` did not
/// run: its blocking task failed to join (a panic, or the runtime is
/// shutting down) AFTER the transaction committed the rows (D-196).
/// The command answers the typed partial success — `probe_failed`,
/// verdicts absent — and this edge is the triage record of why,
/// carrying exactly the mapped fields the failure edge carries (a
/// join failure has no stored user content, Rule 8). `warn`, not
/// `error`: the commit itself succeeded; only the warning-class half
/// is missing.
pub(crate) fn scan_commit_probe_degraded(error: &AppError) {
    degraded_edge!(
        error,
        "eunomia::scan",
        "the committed scan selection's write-access probe did not run"
    );
}

/// A scan stopped by its user (T-076, ERR-002): the cancel token
/// latched and a walker thread observed it — everything the walk
/// accumulated was dropped and NOTHING was saved (the command wrote
/// nothing anywhere by construction; the answer's `Cancelled` arm
/// carries no payload). `info` + the class-only count of folders
/// the walk had decided by then: the stop is a decision, not a
/// failure (the `sync_run_aborted` posture), and the count is the
/// triage fact (SEC-008 — no paths ride the line).
pub(crate) fn scan_cancelled(checked: u32) {
    tracing::info!(
        target: "eunomia::scan",
        checked,
        "the repository scan was cancelled; nothing was saved"
    );
}

/// Emitting a `scan://progress` event failed (T-076): the walk
/// itself is unaffected — the emission is display-only, throttled
/// to at most ten per second, and the command's ANSWER carries the
/// terminal state the dropped event would have previewed.
/// `warn`, not `error`, for exactly the `availability_emit_failed`
/// reason: a missed UI update, not lost state. The tauri error is
/// the whole payload — it carries no user paths.
pub(crate) fn scan_progress_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::scan",
        error = %error,
        "emitting a scan progress event failed; the scan continues"
    );
}

// ---------------------------------------------------------------------------
// The variant commands (T-329/T-351, §7.10 Library module): the one
// failure edge per command, the `projects_reorder_failed` shape over
// the Library target. The reachable answers are the honest
// no-database answer (the corrupt recovery state's `NoDatabase`
// fallback, or a typed-refusal session's parked envelope — D-397),
// the typed `E_VALIDATION` field refusals
// (§6.9 rules, the LIB/DB-010/DB-012 outcomes — nothing was written),
// `E_CONTENT_RESERVED` for a reserved marker line (DB-016), and the
// classified store errors inside the transaction. The verified no-ops
// (a re-sent delete, a re-promoted main, a no-change save) are
// success-shaped answers and deliberately log nothing (nothing
// happened; the journal records events, and a refusal or a no-op
// wrote none), and a *successful* write is the journal's own
// `variant.*` entry, written inside the operation's transaction
// (D-051) — never duplicated into the file log (the info+user+ok
// unmirrored shape). The read (`variant_get`) has no journal half at
// all: its failures log here, its successes are silent.
// ---------------------------------------------------------------------------

/// The `variant_get` command failed (T-351, §10's every-error rule):
/// the honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), the typed `E_VALIDATION`
/// unknown-id refusal (nothing was written), or the classified store
/// error inside the read transaction — a successful read is silent
/// (a read journals nothing, D-051, so there is no event to mirror).
pub(crate) fn variant_get_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "reading a variant failed");
}

/// The `variant_create` command failed (T-329, §10's every-error
/// rule).
pub(crate) fn variant_create_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "adding a variant failed");
}

/// The `variant_update` command failed (T-329, §10's every-error
/// rule).
pub(crate) fn variant_update_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "saving a variant failed");
}

/// The `markdown_preview` command failed (T-627, §10's every-error
/// rule): the payload is the error's own §7.10 vocabulary, in the
/// `library_get_failed` shape over the Library target. The only
/// reachable failure is the §6.9 length refusal (`E_VALIDATION` —
/// field, reason and measured length, class-only params; the
/// overflowing text never rides the envelope), so this line is the
/// caller's record of a refused preview render, not a data hazard.
pub(crate) fn markdown_preview_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::library",
        "rendering the markdown preview failed"
    );
}

/// The `variant_set_main` command failed (T-329, §10's every-error
/// rule).
pub(crate) fn variant_set_main_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::library",
        "changing the main variant failed"
    );
}

/// The `variant_delete` command failed (T-329, §10's every-error
/// rule).
pub(crate) fn variant_delete_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "deleting a variant failed");
}

/// The `variant_restore` command failed (T-329, §10's every-error
/// rule).
pub(crate) fn variant_restore_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "restoring a variant failed");
}

/// The `assignment_set` command failed (T-331, §10's every-error rule).
pub(crate) fn assignment_set_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::assignments",
        "changing an assignment failed"
    );
}

/// The `assignment_set_custom` command failed (T-331, §10's every-error rule).
pub(crate) fn assignment_set_custom_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::assignments",
        "changing per-project custom text failed"
    );
}

/// The `assignments_bulk` command failed (T-331, §10's every-error rule).
pub(crate) fn assignments_bulk_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::assignments",
        "changing a bulk assignment set failed"
    );
}

/// The `revisions_list` command failed (T-331, §10's every-error rule).
pub(crate) fn revisions_list_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::history",
        "listing instruction history failed"
    );
}

/// The `revision_get` command failed (T-331, §10's every-error rule).
pub(crate) fn revision_get_failed(error: &AppError) {
    failure_edge!(error, "eunomia::history", "reading a revision failed");
}

/// The availability recheck failed (T-079, D-09/DB-032, §10's
/// every-error rule): the payload is the error's own §7.10 vocabulary,
/// in the `activity_list_failed` shape. Logged by the fire-and-forget
/// triggers (`spawn_recheck`) — the startup pass and the focus pass
/// have no caller to return to; the sync pipeline, when it adopts
/// `recheck_and_emit`, branches on the returned error itself and this
/// line is its durable half. The reachable answers are the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397)
/// and the classified store errors of the project-list read. `error` level per the facade
/// contract; a *successful* check logs nothing — probing folders that
/// mostly answer "fine" is not an event, and an unchanged diff emits
/// nothing either (the diff contract in `availability.rs`).
pub(crate) fn availability_check_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::availability",
        "the project-availability recheck failed"
    );
}

/// Emitting the `state://project-availability` event failed (T-079):
/// the recheck itself succeeded — its diff was computed and is
/// returned to the caller — but the UI update did not leave the
/// process. `warn`, not `error`: the next check point re-detects the
/// same diff (the cache is deliberately left stale on a failed emit —
/// the at-least-once contract in `availability.rs`) and retries, so
/// this line marks a missed update, not lost state. The tauri error
/// itself is the whole payload — it carries no user paths.
pub(crate) fn availability_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::availability",
        error = %error,
        "emitting the project-availability event failed; the next check point retries"
    );
}

/// Project-folder probes timed out under their budget (T-606, D-576):
/// `count` probes of one episode did not answer within
/// [`PROBE_BUDGET`](crate::availability::PROBE_BUDGET) (the read
/// carries its own budget, T-700) — the dead-mount world (D-156's
/// motivating case; D-084's probes are separate OS calls over a live
/// folder, and a hard-mounted share that goes away can make one never
/// return) — and those projects are reported unavailable with the
/// `probe_timed_out` reason instead of hanging the caller. `warn`, not
/// `error`: the caller still succeeded — every project answered, the
/// answer reached whoever asked — and the degrade self-heals at the
/// next check point (the diff contract: a mount that answers again is
/// a change).
///
/// Two callers, two episodes (T-700 added the second; the doc used to
/// name only the first): the availability service's pass — one line
/// per pass with expired probes, the pass is the episode (the
/// D-156/T-278 ruling's analog) — and the `projects_list` read with
/// its probe budget — one line per read with expired probes, the read
/// is the episode (the window-open read IS a DB-032 availability
/// check point). Each counts only its own expired probes. The count
/// and the budget's milliseconds are the whole payload — numbers,
/// never user content (SEC-008's class-only posture, rule 8). An
/// episode whose every probe answered logs nothing, as before.
pub(crate) fn availability_probe_timed_out(count: usize, budget: Duration) {
    tracing::warn!(
        target: "eunomia::availability",
        count,
        budget_ms = budget.as_millis(),
        "project-folder probes exceeded the budget; the projects are \
         reported unavailable (probe_timed_out)"
    );
}

/// The watch service's backend failed to START (D-137's follow-up 1,
/// D-155): `file_watch::spawn_service` refused to construct the
/// watcher (the instances limit at `inotify_init`, a resource error)
/// and nothing is spawned — no watching this session, the bus's
/// receiving half dropped with the refusal, later `try_send`s fail
/// harmlessly, and the app runs without external-change detection
/// until restart. `warn`, not `error`: the launch deliberately
/// continues (SYS-010's no-crash posture — an `error` line would
/// read as a failed launch in log triage, the
/// `db_backup_daily_failed` reasoning). The payload is the error's
/// own Display — which itself states the start failure, so the
/// message states only the consequence and never repeats it (the
/// round-1 P3-6 fix); the text is the backend's machine-generated
/// diagnostic, never file content (SEC-008).
pub(crate) fn file_watch_init_failed(error: &eunomia_fs::watcher::WatcherInitError) {
    tracing::warn!(
        target: "eunomia::file_watch",
        error = %error,
        "watching is disabled until the next launch"
    );
}

/// One pass of the watch service FAILED (D-137's follow-up 1, D-155)
/// — the §7.10 every-error rule at the fire-and-forget trigger that
/// has no caller to return to (startup, an availability change, a
/// debounced batch, the backend's lost-events re-check): the pass
/// recorded nothing and the next trigger re-runs it (at-least-once),
/// so the state is never lost, only late. The payload is the
/// error's own §7.10 vocabulary — the code literal, its
/// interpolation params, the OS facts — in the
/// `availability_check_failed` shape. An AWAITED pass failure is
/// deliberately NOT logged here: the one awaited seam
/// (`refresh_after_mutation`, T-280/D-156 — since T-589/D-532 the
/// after-sync trigger is fire-and-forget and its failures ARE this
/// edge's) has the awaiting caller as its durable half — the add
/// flow's line is
/// [`file_watch_mutation_refresh_degraded`] (T-278) — so this edge
/// carries the fire-and-forget triggers' failures and every class the
/// caller OBSERVES is logged exactly once (the one window: a pass
/// failure the mutation budget outlives answers the caller
/// `FileWatchTimeout` and is logged nowhere else — the D-156
/// addendum's recorded boundary). A missing-state entry point never
/// reaches this line — no pass ran there; its dedicated edge is
/// [`file_watch_state_missing`] (T-765).
pub(crate) fn file_watch_pass_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::file_watch",
        "a file-watch pass failed; nothing was recorded and the next trigger retries"
    );
}

/// A file-watch entry point found its managed state unmanaged at
/// startup (T-765, closing D-662's P3-3 follow-up): the service task
/// start, the availability listener and the fire-and-forget after-sync
/// seam resolve `FileWatchState` through `SessionState::missing` and
/// answer the D-037 envelope (`FileWatchStateMissing`) — an
/// uninitialized-app wiring bug, never a pass that ran. This dedicated
/// edge keeps [`file_watch_pass_failed`] for actual failed passes: no
/// pass started here and none of these sites queued a trigger, so that
/// line's "a file-watch pass failed; nothing was recorded and the next
/// trigger retries" would misstate the event. `error`, not `warn`, on
/// the recorded missing-state precedent — `app_info_failed`,
/// `update_status_failed`, `update_cancel_failed` and
/// `sync_cancel_failed` emit their D-037 missing-state envelopes
/// through `failure_edge!`, and `sync_confirm_exit_failed` hand-writes
/// the same five-field error line: the app is uninitialized and the
/// entry point is dead for the session. The
/// payload is the envelope's own §10 vocabulary (code literal, params,
/// OS facts); the signature takes only `&AppError` — no free-text
/// payload parameter (D-553).
pub(crate) fn file_watch_state_missing(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::file_watch",
        "the file-watch state was not managed at startup; no pass ran and the trigger was skipped"
    );
}

/// Emitting the `state://file-changed` event failed (D-137's
/// follow-up 1, D-155): the pass itself succeeded — its diff was
/// computed — but the UI update did not leave the process, and the
/// cache deliberately stays unrecorded so the next trigger
/// re-detects and re-emits it (at-least-once, the diff contract in
/// `file_watch/mod.rs`). `warn`, not `error`, for exactly the
/// `availability_emit_failed` reason: a missed UI update, not lost
/// state. The tauri error is the whole payload — it carries no user
/// paths.
pub(crate) fn file_watch_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::file_watch",
        error = %error,
        "emitting the file-changed event failed; the cache stays stale and the \
         next pass re-emits"
    );
}

/// A full pass found target files it could not put under watch
/// (SYS-010, D-137's follow-up 1, D-155): the backend refused their
/// parent directories — `gone` of them because the directory is not
/// there, `limit` of them because the watch budget refused the arm,
/// `other` for refusals that prove nothing — so those files'
/// external edits are invisible until the backend arms them again
/// (every full pass retries unconditionally). ONE line per
/// degradation episode, at `warn`: the pass compares the fresh
/// refused set with the previously recorded one and speaks only when
/// a NON-EMPTY answer differs (the `log_rotation_failed` gate) — a
/// standing refusal repeats nothing, and a recovered pass (the set
/// emptied) logs nothing at all: the no-line policy for converged
/// passes, the healed convergence speaks for itself. The counts are
/// the whole payload — class-only, SEC-008: which files were lost is
/// the non-blocking notice's fact (the `projects_list` carrier),
/// not the log's.
pub(crate) fn file_watch_refused(gone: usize, limit: usize, other: usize) {
    tracing::warn!(
        target: "eunomia::file_watch",
        gone,
        limit,
        other,
        "target files are not being watched; their external edits are \
         invisible until the backend arms them again"
    );
}

/// The watcher's directory-level removal signal (T-695): a watched
/// directory itself was deleted (fast-clone's `rm -rf`), which ends
/// the directory's watch on the kernel side. The service answers
/// with a full pass whose `set_files` re-arms the directory when it
/// is back (and schedules the one D-581 delayed follow-up when the
/// root was gone at pass time). ONE class-only line per signal, at
/// `warn` like [`file_watch_refused`] — the signal must not be
/// silent; the payload is the count of watched names the dead
/// directory served (no paths, no free-text parameter: SEC-008/rule
/// 8).
pub(crate) fn file_watch_dir_removed(files: usize) {
    tracing::warn!(
        target: "eunomia::file_watch",
        files,
        "a watched directory was removed; re-arming the watch and re-reading its files"
    );
}

/// A pass's gated watch read froze a target's flags because the file
/// is over the read cap (T-674; the D-532 posture unchanged — the
/// freeze-until-shrinks semantics are not this line's subject): the
/// classification cannot honestly compute a verdict it cannot read,
/// so the project keeps its last known flags until a pass sees the
/// file within the cap again. `warn`, not `error`: no OS call failed
/// — the gate refused by design — but the user-observable fact (the
/// file stops being tracked until it shrinks) must leave a
/// diagnostic trace, which the silent freeze did not (the line is
/// the card's whole point). ONE line per freeze episode — per pass,
/// per file (the D-541 sweep-warn discipline): a standing over-cap
/// file warns on every pass that sees it over the cap, and a pass
/// that sees it within the cap (or gone) logs nothing. The payload
/// is class words and structured facts only (rule 8, SEC-008): the
/// project id (a machine identity, the D-541 precedent), the target
/// file's path (the log vocabulary — paths ride, never content), and
/// the two numbers — the size the read observed (the gate stat's
/// length, or the bounded read's stop one byte past the cap) and the
/// cap itself, both measured facts of this freeze. The `&str` id is
/// the sanctioned free-text parameter (the D-553 list): the pass's
/// own machine-generated project id — the sweep warns' precedent —
/// never stored or user text; the path and the two numbers are typed.
pub(crate) fn file_watch_target_over_cap(project: &str, file: &Path, observed: u64, cap: u64) {
    tracing::warn!(
        target: "eunomia::file_watch",
        project,
        file = %bounded_path(file),
        observed,
        cap,
        "the target file is over the read cap; its flags keep their \
         last known state until the file is back within the cap (or \
         gone)"
    );
}

/// The mutation-initiated watch refresh degraded (T-278, D-144's
/// silent-degrade gap; the D-156 addendum records the class set): the
/// awaiting command's own durable half for the seam it called — the
/// caller-side complement of [`file_watch_pass_failed`], whose
/// fire-and-forget gate (`done: None`) deliberately leaves every
/// awaited failure to its caller. Exactly three refusal classes reach
/// the add flow's committed arm, and all three warn here:
/// `FileWatchGone` (the bus gone — the backend refused to start; the
/// init warn at launch was a different episode, so this line is the
/// only record that the user's new project joins no watch this
/// session), the pass's own §10 failure answered within the budget
/// (the after-sync trigger's equivalent is the service's own
/// `file_watch_pass_failed` line since T-589/D-532 retired
/// `sync_run_degraded`'s watch member with the await), and
/// `FileWatchTimeout` (the
/// budget's expiry — the most likely real-world refusal, a stuck
/// mount). Recovery mode's `NoDatabase` is not in the set: the
/// committed arm runs after the flow's own transaction, a database is
/// proven (D-144), so the class cannot occur here. `warn`, not
/// `error`: the project IS added, the verdict stands, and the next
/// watch anchor re-derives the set (the `db_backup_daily_failed`
/// reasoning — an `error` line would read as a failed add in log
/// triage). ONE line per command whose refresh refused — the command
/// is the episode (the `sync_run_degraded` per-run precedent for
/// awaited callers; the `log_rotation_failed` episode gates target
/// repeating producers, and the awaited seam answers at most once per
/// call) — so repeat adds in one session re-warn: each is a distinct
/// user answer that degraded. A healthy refresh logs nothing (the
/// no-line policy). The payload is the error's own §10 vocabulary —
/// the class rides `os_kind` for the seam's two class-only answers
/// and the code literal for the pass failure; nothing SEC-008-
/// protected (instruction text, file content) rides the line —
/// `params` is the error contract's curated user-visible set, empty
/// for today's pass errors (SEC-008) — and the borrowed `DbLocked`
/// code stays the D-037 family convention (the dedicated timeout-code
/// rule is the first surfacing consumer's follow-up — a log line
/// surfaces nothing). The exactly-once property is the CALLER'S
/// observed class: a pass failure the budget outlives answers
/// `FileWatchTimeout` here and is logged nowhere else (the service's
/// awaited gate keeps its silence, `file_watch/service.rs`'s `done.is_none()`
/// arm) — the one window the D-155 chain leaves open, recorded in the
/// D-156 addendum.
pub(crate) fn file_watch_mutation_refresh_degraded(error: &AppError) {
    degraded_edge!(
        error,
        "eunomia::file_watch",
        "the watch refresh after the project mutation degraded; the \
         committed state stands and the next watch anchor re-derives \
         the set"
    );
}

/// The dirty recalculation service's pass FAILED (T-459, closing
/// D-121's recorded logging follow-up, §10's every-error rule at the
/// fire-and-forget trigger that has no caller to return to — the
/// service loop): the pass recorded nothing into the diff cache and
/// the next trigger re-runs it (at-least-once), so the state is never
/// lost, only late. The payload is the error's own §7.10 vocabulary —
/// the code literal, its interpolation params, the OS facts — in the
/// `availability_check_failed` shape. The reachable answers are the
/// pass's own read failures: the snapshot read's classified store
/// errors ([`crate::store_errors::build_snapshot_to_app_error`]'s
/// arms — the shared SQLite base classifier, the corrupt-vocabulary
/// D-037 fallbacks, class-only text, SEC-008's rule: stored library
/// text never reaches the log line), the project-list read's SQL
/// classes, the executor's busy-exhaustion class, and the
/// blocking-join answers (OperationPanicked on the §10 `E_INTERNAL`
/// class; OperationCancelled/OperationFailed on the D-037 fallback — a
/// panicked chunk's own message rides `os_message`).
/// The `managed_db` refusals have no loop-side path today — a pass
/// only runs over a managed database (the session tail's contract,
/// D-186) — and an AWAITED pass failure is deliberately NOT logged
/// here: the sync pipeline's direct await owns its durable half (the
/// class-only `DirtyReport.failure` record and the run's own failure
/// lines), the `file_watch_pass_failed` posture. A *successful* pass
/// logs nothing — an empty diff is silent by contract (the diff
/// contract in `dirty_recalc.rs`).
pub(crate) fn dirty_check_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::dirty",
        "the dirty recalculation pass failed; nothing was recorded and the next trigger retries"
    );
}

/// Emitting the `state://dirty` event failed (T-459, the same
/// follow-up): the pass itself succeeded — its diff was computed and
/// is returned to the awaited caller — but the UI update did not
/// leave the process, and the cache deliberately stays unrecorded so
/// the next trigger re-detects and re-emits it (at-least-once, the
/// diff contract in `dirty_recalc.rs`). `warn`, not `error`, for
/// exactly the `availability_emit_failed` reason: a missed UI update,
/// not lost state. The tauri error is the whole payload — it carries
/// no user paths.
pub(crate) fn dirty_emit_failed(error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::dirty",
        error = %error,
        "emitting the dirty event failed; the cache stays stale and the next pass re-emits"
    );
}

/// A file operation on a project's library file — the SEC-008 core
/// event. It takes the operation code, the file's path and the numeric
/// ID of the entity involved (variant ID, project ID — whatever the
/// operation is about), and *nothing else*. There is no content
/// parameter, so the instruction text being saved or synced cannot leak
/// into the log — the module tests pin exactly that contract.
///
/// A tested, still-unused facet (the keep ruling D-163): the sync and
/// backup tasks landed without it — sync journals its file-write
/// outcomes in the `action_log` journal, mirrored commit-aware
/// through the mirror buffer (D-051/D-228), plus the `sync_*`
/// diagnostic facets, and the phase-2 backups record
/// theirs in `backup_records` rows. The variant-library commands
/// landed the same way (a restore is a row transition journaled as
/// `Action::VariantRestored`, no target-file write), so the remaining
/// prospective consumer is the pending producer of a target-file
/// write outside the sync journal (`backup_restore`/BKP-007 —
/// explicitly pending, the `commands.rs` gate comment). The first
/// such producer either adopts this helper (removing the `allow`) or
/// consciously retires the primitive by its own ruling.
// SEC-008: no content parameter, by design — see `file_event` docs.
#[allow(dead_code)]
pub(crate) fn file_event(op: FileOp, path: &Path, entity_id: Option<u64>) {
    // `entity_id` is emitted as a string field with an empty value when
    // absent (`entity_id=""`), keeping the line shape stable for the future
    // "Activity" window tooling (§7.7) without a second message format.
    tracing::info!(
        target: "eunomia::files",
        op = op.as_str(),
        path = %bounded_path(path),
        entity_id = entity_id.map(|id| id.to_string()).unwrap_or_default(),
        "file operation"
    );
}

/// The operation codes [`file_event`] logs — a closed vocabulary (an
/// operation code in the log is always one of these words, never free
/// text). Extended consciously by the task that adds the next file
/// operation; SEC-006 (backup paths from IDs and slugs, not user
/// strings) keeps these operations' *paths* safe too.
///
/// Same status as [`file_event`]: tested today, unused in production
/// (D-163). Every landed producer routed around it — sync and the
/// phase-2 backups (the journal and `backup_records`), and the
/// variant-library commands (row transitions journaled through
/// `action_log`, no target-file write) — leaving the `Synced`/
/// `BackedUp` members already superseded; the adopt-or-retire ruling
/// decides their fate along with the enum's.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FileOp {
    /// A variant's build was saved into the project's target file.
    VariantSaved,
    /// A previous variant build was restored into the target file.
    VariantRestored,
    /// A sync run wrote (or deliberately left) the target file.
    Synced,
    /// A copy of a target file was taken before a write.
    BackedUp,
}

impl FileOp {
    /// The word the log line carries (`op=…`).
    #[allow(dead_code)]
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            FileOp::VariantSaved => "variant_saved",
            FileOp::VariantRestored => "variant_restored",
            FileOp::Synced => "synced",
            FileOp::BackedUp => "backed_up",
        }
    }
}

/// One step of the single-instance window restore (SYS-006) failed; the
/// remaining steps still run, so each failure is logged as it happens
/// (`single_instance.rs` documents the no-abort policy).
pub(crate) fn single_instance_step_failed(step: RestoreStep, error: &tauri::Error) {
    tracing::warn!(
        target: "eunomia::single_instance",
        step = step.as_str(),
        error = %error,
        "window restore step failed"
    );
}

/// A second launch arrived but no `main` window exists to bring forward
/// (shutdown race, or a future windowless instance) — SYS-006 has
/// nothing to do.
pub(crate) fn single_instance_no_main_window() {
    tracing::warn!(
        target: "eunomia::single_instance",
        "second launch handed off, but no `main` window exists — nothing to focus"
    );
}

/// The single-instance handoff finished; `failed_steps` counts the
/// restore steps that errored (0 — the common case — logs at `info`).
pub(crate) fn single_instance_handed_off(failed_steps: usize) {
    if failed_steps == 0 {
        tracing::info!(
            target: "eunomia::single_instance",
            "second launch handed off; `main` window focused"
        );
    } else {
        tracing::warn!(
            target: "eunomia::single_instance",
            failed_steps,
            "second launch handed off; `main` window restore was incomplete"
        );
    }
}

/// The steps of the single-instance restore sequence (show → unminimize
/// → focus), for [`single_instance_step_failed`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RestoreStep {
    /// `WebviewWindow::show`.
    Show,
    /// `WebviewWindow::unminimize`.
    Unminimize,
    /// `WebviewWindow::set_focus`.
    Focus,
}

impl RestoreStep {
    /// The word the log line carries (`step=…`).
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            RestoreStep::Show => "show",
            RestoreStep::Unminimize => "unminimize",
            RestoreStep::Focus => "focus",
        }
    }
}

// ---------------------------------------------------------------------------
// The four Library instruction commands (T-328, §7.10 Library module;
// the `eunomia::library` target, D-188)
// ---------------------------------------------------------------------------

/// The `instruction_create` command failed (T-328, §10's every-error
/// rule): the `exclusion_remove_failed` shape — the reachable §10
/// answers are the typed `E_VALIDATION` refusals of the §6.9 field
/// validators (the DB-016 marker line answers `E_CONTENT_RESERVED`,
/// its own row of the table), the `E_VALIDATION` refusal of a
/// NOCASE-twin visible name (§6.9's cross-row clause, the store's
/// own), and the shared base classifier's SQL classes
/// (`LibraryError::Sql` through the writes and the section lookup,
/// `StorageError::Sql` through the journal insert, the
/// `RevisionError::Sql`/settings reads — busy exhaustion, a corrupt
/// database, a constraint abort), and the honest no-database answer
/// (the corrupt recovery state's `NoDatabase` fallback, or a
/// typed-refusal session's parked envelope — D-397). A successful
/// create is the journal entry itself (D-051's mirror policy —
/// info+user+ok is not mirrored to the file log).
pub(crate) fn instruction_create_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "creating an instruction failed");
}

/// The `instruction_update` command failed (T-328, §10's every-error
/// rule): the `instruction_create_failed` shape — the reachable §10
/// answers are the typed `E_VALIDATION` refusals of a stale id, a
/// heading id, a NOCASE-twin name or a §6.9 field violation, and the
/// shared base classifier's SQL classes through the write, the
/// version recording and the journal insert, and the honest
/// no-database answer (the corrupt recovery state's `NoDatabase`
/// fallback, or a typed-refusal session's parked envelope — D-397).
/// A successful rename is
/// the journal entry itself; the verified no-op (a same-name rename,
/// D-188) writes nothing and logs nothing.
pub(crate) fn instruction_update_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "renaming an instruction failed");
}

/// The `instruction_hide` command failed (T-328, §10's every-error
/// rule): the `instruction_create_failed` shape — the reachable §10
/// answers are the typed `E_VALIDATION` refusals of a stale id or a
/// heading id, the shared base classifier's SQL classes, and the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397). A successful hide is the journal entry
/// itself; the verified no-op (a repeated hide, D-188) writes
/// nothing and logs nothing.
pub(crate) fn instruction_hide_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "hiding an instruction failed");
}

/// The `instruction_restore` command failed (T-328, §10's every-error
/// rule): the `instruction_create_failed` shape — the reachable §10
/// answers are the typed `E_VALIDATION` refusals of a stale id, a
/// heading id, or a NOCASE-twin name a visible instruction took while
/// the row was hidden (§6.9's clause surfacing at the restore, the
/// store's own), the shared base classifier's SQL classes, and the
/// honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397). A successful restore is the journal entry
/// itself; the verified no-op (a restore of an active row, D-188)
/// writes nothing and logs nothing.
pub(crate) fn instruction_restore_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "restoring an instruction failed");
}

// ---------------------------------------------------------------------------
// The four Library structure commands (T-330, §7.10 Library module)
// ---------------------------------------------------------------------------

/// The `heading_create` command failed (T-330, §10's every-error rule).
/// The envelope carries no heading title; successful creates are the
/// journal's own `heading.created` entries (D-051).
pub(crate) fn heading_create_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "creating a heading failed");
}

/// The `heading_update` command failed (T-330, §10's every-error rule).
/// Level/range refusals carry only measured numbers and field names.
pub(crate) fn heading_update_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "updating a heading failed");
}

/// The `heading_delete` command failed (T-330, §10's every-error rule).
pub(crate) fn heading_delete_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "deleting a heading failed");
}

/// The `items_move` command failed (T-330, §10's every-error rule).
/// Self-move and level-boundary refusals carry indexes, never titles.
pub(crate) fn items_move_failed(error: &AppError) {
    failure_edge!(error, "eunomia::library", "moving a library item failed");
}

/// The `backups_list` command failed (T-125, §10's every-error rule):
/// the payload is the error's own §7.10 vocabulary, in the
/// `revisions_list_failed` shape. The reachable §10 answers are the
/// `E_VALIDATION` rejections of the page bounds (`limit`, `offset`)
/// and the unknown-project refusal (field + reason, never the id),
/// the honest no-database answer (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), the shared base classifier's SQL classes
/// through the project scope check and the backup-records page read
/// (busy exhaustion, a corrupt database), and the corrupt-cell
/// fallbacks of those two reads (`ProjectsCorrupt`,
/// `BackupRecordsCorrupt`). A successful listing logs nothing — the
/// tab's reads are not events.
pub(crate) fn backups_list_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::backups",
        "listing a project's backup copies failed"
    );
}

/// The `backup_save` command failed (T-353, §10's every-error rule,
/// BKP-012): the payload is the error's own §7.10 vocabulary, in the
/// `backups_list_failed` shape. This line is the refused export —
/// the typed `E_VALIDATION` of an unknown id, `E_RESTORE_SOURCE_MISSING`
/// of a gone copy, the `E_VERIFY_FAILED` of bytes that are not the
/// record's, the §9.5 write's own code, or the honest no-database
/// answer of the opening database resolution (the corrupt recovery
/// state's `NoDatabase` fallback, or a typed-refusal session's
/// parked envelope — D-397) — never a fact about the
/// destination's content (a refused write left it whole). A clean
/// export logs nothing: the user pressed the button and got a file.
pub(crate) fn backup_save_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::backups",
        "exporting a stored backup copy failed"
    );
}

/// The `db_verify` command — or the startup's session-tail arm of the
/// same check — failed to RUN (T-131, §10's every-error rule): the
/// payload is the error's own §7.10 vocabulary, in the
/// `backups_list_failed` shape. This line is the failure of the CHECK
/// itself (a SQL error) or — on the command arm, which resolves the
/// database — the honest no-database answer of that opening
/// resolution (the corrupt recovery state's
/// `NoDatabase` fallback, or a typed-refusal session's parked
/// envelope — D-397), never the finding of a violation: a
/// violation writes its own error-level journal entry and mirror
/// line (DB-017, `db_verify.rs`), and a clean check deliberately logs
/// nothing (the `mark_interrupted_runs` zero-case pattern — a healthy
/// startup is silent).
pub(crate) fn db_verify_failed(error: &AppError) {
    failure_edge!(
        error,
        "eunomia::db_verify",
        "running the DB invariant checks failed"
    );
}

/// The shared half of the file-log test harness (T-324/D-228): the
/// helpers the module's own suite has always used, plus the
/// mirror-emission recorder the db suite (the flush's acceptance
/// tests) and the sync phase-4 suite (the end-to-end mirror pin)
/// assert through. Those suites drive the flush through the real
/// executor, which emits from the `spawn_blocking` thread: a
/// thread-local `with_default` cannot cover that thread, and a
/// process-global subscriber cannot be installed by more than one
/// test in a same-process run (`cargo test --workspace` — the CI
/// gate — runs the suite exactly that way), so the recorder is the
/// runner-independent seam: `action_logged` appends each emitted
/// line's field set here, and the discipline tests assert on the
/// recorded emissions, scoped by their own unique entry ids so
/// parallel tests' emissions cannot interfere. The logging suite
/// itself keeps observing the REAL file through the thread-local
/// subscriber — the recorder↔file split of labor: the discipline
/// suites pin WHEN and WHAT, this suite pins that an emission
/// becomes a line. Only compiled for tests; production visibility is
/// unchanged.
#[cfg(test)]
pub(crate) mod test_support {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    /// A `logs/` directory under a temp root, as the layout step
    /// leaves it. The `TempDir` is returned alongside so it stays
    /// alive.
    pub(crate) fn logs_dir() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let root = temp.path().join("logs");
        fs::create_dir(&root).expect("creating the temp logs directory must work");
        (temp, root)
    }

    /// A `logs/` directory under a temp root whose name carries a raw
    /// newline and carriage return — the fixture for the rotation
    /// degradation line's path-escaping pin (T-763). Unix-only: Windows
    /// forbids control characters in file names.
    #[cfg(unix)]
    pub(crate) fn logs_dir_with_raw_newline() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let root = temp.path().join("logs\nraw\rname");
        fs::create_dir(&root).expect("creating the temp logs directory must work");
        (temp, root)
    }

    /// The log files currently in `dir` — every entry whose name
    /// matches the spec §5.5 shape `eunomiasync.<date>.log` with a
    /// `YYYY-MM-DD` date stamp. The date shape is checked character
    /// by character (digits, dashes at 4 and 7) rather than parsed as
    /// a real calendar date: the requirement is the file *name*
    /// format, and the appender guarantees a real date.
    pub(crate) fn dated_log_files(dir: &Path) -> Vec<PathBuf> {
        let mut files = Vec::new();
        for entry in fs::read_dir(dir).expect("the logs directory must be readable") {
            let path = entry.expect("every logs entry must be readable").path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let rest = name
                .strip_prefix("eunomiasync.")
                .and_then(|rest| rest.strip_suffix(".log"));
            let Some(date) = rest else {
                continue;
            };
            let bytes = date.as_bytes();
            let shaped = bytes.len() == 10
                && bytes[4] == b'-'
                && bytes[7] == b'-'
                && bytes
                    .iter()
                    .enumerate()
                    .all(|(i, b)| b.is_ascii_digit() || ((i == 4 || i == 7) && *b == b'-'));
            if shaped {
                files.push(path);
            }
        }
        files.sort();
        files
    }

    /// Reads the single log file the tests expect to exist,
    /// asserting there is exactly one dated file (a second one would
    /// mean the rotation or naming regressed into something the
    /// tests did not drive).
    pub(crate) fn read_log_file(dir: &Path) -> String {
        let files = dated_log_files(dir);
        assert_eq!(
            files.len(),
            1,
            "expected exactly one dated log file, found: {files:?}"
        );
        fs::read_to_string(&files[0]).expect("the log file must be readable")
    }

    /// One mirror line the facade emitted — the field set of the
    /// `journal_mirror`'s `action_logged` macros, recorded for the
    /// discipline suites.
    /// Keep the field list in lockstep with the macro payload: a
    /// field the macros grow must land here too, and the buffer
    /// suite's file-vs-payload asserts are the drift guard.
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) struct EmittedMirrorLine {
        /// The tracing level the line was emitted at.
        pub(crate) level: tracing::Level,
        /// The action code.
        pub(crate) action: String,
        /// The result code.
        pub(crate) result: String,
        /// The entity type code ("" when the entry named none).
        pub(crate) entity_type: String,
        /// The entity id ("" when the entry named none).
        pub(crate) entity_id: String,
        /// The project id ("" when the entry named none).
        pub(crate) project_id: String,
        /// The sync-run id ("" when the entry named none).
        pub(crate) sync_run_id: String,
    }

    /// The emissions recorded so far. A process-wide `cfg(test)`
    /// static: `journal_mirror`'s `action_logged` appends from whatever
    /// thread the flush
    /// runs on, and the suites READ WITHOUT DRAINING — the snapshot
    /// is filtered by each test's own unique entry ids, so neither a
    /// parallel test's emissions (same-process `cargo test`) nor this
    /// test's own earlier lines can satisfy or fail its counts, and
    /// no test can steal another's not-yet-read lines (a draining
    /// read would).
    static EMITTED: Mutex<Vec<EmittedMirrorLine>> = Mutex::new(Vec::new());

    /// Records one emission — the seam's write half, called only by
    /// `journal_mirror`'s `action_logged` under `cfg(test)`, the house
    /// idiom of
    /// `Db::set_busy_timeout_for_tests` (a thread-crossing edge a
    /// test must observe deterministically).
    pub(crate) fn note_emission(
        level: tracing::Level,
        entry: &eunomia_store::action_log::LogEntry<'_>,
    ) {
        EMITTED
            .lock()
            .expect("the emission recorder must not be poisoned")
            .push(EmittedMirrorLine {
                level,
                action: entry.action.as_str().to_owned(),
                result: entry.result.as_str().to_owned(),
                entity_type: entry
                    .entity
                    .map(|entity| entity.kind.as_str())
                    .unwrap_or("")
                    .to_owned(),
                entity_id: entry
                    .entity
                    .map(|entity| entity.id)
                    .unwrap_or("")
                    .to_owned(),
                project_id: entry.project_id.unwrap_or("").to_owned(),
                sync_run_id: entry.sync_run_id.unwrap_or("").to_owned(),
            });
    }

    /// The log files of `dir` split by part, matched **by hand** — an
    /// oracle independent of the production name code: the §5.5 shape
    /// `eunomiasync.<YYYY-MM-DD>.log` (part 1) and the same-day part
    /// shape `eunomiasync.<YYYY-MM-DD>.<N>.log` where `N` is ≥ 2 in
    /// decimal without leading zeros. Anything else in the directory is
    /// not a part and stays invisible to this helper.
    pub(crate) fn part_files(dir: &Path) -> Vec<(String, Option<u32>, PathBuf)> {
        let mut files = Vec::new();
        for entry in fs::read_dir(dir).expect("the logs directory must be readable") {
            let path = entry.expect("every logs entry must be readable").path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let Some(rest) = name
                .strip_prefix("eunomiasync.")
                .and_then(|rest| rest.strip_suffix(".log"))
            else {
                continue;
            };
            // `<date>` alone is part 1; `<date>.<N>` (N ≥ 2, no leading
            // zeros) is a same-day part — matched by hand so the oracle
            // stays independent of the production name code.
            let (date, part) = match rest.rsplit_once('.') {
                None => (rest, None),
                Some((date, digits)) => {
                    let canonical = !digits.starts_with('0')
                        && digits != "1"
                        && digits.bytes().all(|b| b.is_ascii_digit());
                    if !canonical {
                        continue;
                    }
                    let Ok(part) = digits.parse::<u32>() else {
                        continue;
                    };
                    (date, Some(part))
                }
            };
            let bytes = date.as_bytes();
            let shaped = bytes.len() == 10
                && bytes[4] == b'-'
                && bytes[7] == b'-'
                && bytes
                    .iter()
                    .enumerate()
                    .all(|(i, b)| b.is_ascii_digit() || ((i == 4 || i == 7) && *b == b'-'));
            if !shaped {
                continue;
            }
            files.push((date.to_owned(), part, path));
        }
        files.sort();
        files
    }

    /// Today's UTC stamp, computed test-side straight from jiff — the
    /// independent calendar oracle for seeding and asserting on
    /// today-named files.
    pub(crate) fn today_stamp() -> String {
        jiff::Timestamp::now()
            .to_zoned_datetime(jiff::tz::TimeZone::UTC)
            .date()
            .to_string()
    }

    /// Snapshots the recorded emissions — non-destructive on purpose
    /// (see the static's docs): a suite reads, filters by its own
    /// unique ids, and asserts; nothing it does can affect another
    /// suite's read.
    pub(crate) fn emitted_mirror_lines() -> Vec<EmittedMirrorLine> {
        EMITTED
            .lock()
            .expect("the emission recorder must not be poisoned")
            .clone()
    }
}

#[cfg(test)]
mod tests {
    //! Behavior tests of the subscriber seam: a real subscriber is built
    //! over a `tempfile` directory, real events are driven through it
    //! with `tracing::subscriber::with_default` (the thread-local default
    //! — the global default cannot be installed from the parallel test
    //! suite), the writer guard is dropped to flush, and the actual log
    //! file is read back. What is asserted is what any reader of the log
    //! sees: the file name and folder, which events survived the level
    //! filter, and which values the events carry (the SEC-008 contract).
    //!
    //! Expected names are pinned as literals, never derived from
    //! `log_writer`'s `LOG_FILE_PREFIX`/`LOG_FILE_SUFFIX` — a mutated
    //! constant must fail its own test (the same trick as the
    //! `data_dirs.rs` and `config.rs` suites).

    use super::test_support::{dated_log_files, logs_dir, part_files, read_log_file};
    use super::*;
    use std::error::Error as _;
    use std::fs;

    /// Emits one event per tracing level, each with a message unique to
    /// its level, plus a path field on one of them — the payload shape
    /// the filtering assertions key off. Lives here (inside this
    /// module's file) so the macros-only-in-this-module pin holds.
    fn emit_one_event_per_level() {
        tracing::error!("probe-error");
        tracing::warn!(path = "/probe/warn", "probe-warn");
        tracing::info!("probe-info");
        tracing::debug!("probe-debug");
        tracing::trace!("probe-trace");
    }

    #[test]
    fn writes_the_log_into_the_logs_directory_with_the_dated_name() {
        // Arrange: a real subscriber over a temp logs directory at the
        // default level.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        // Act: one event through the subscriber, then flush by dropping
        // the guard (the same flush the app exit performs).
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!("startup probe event");
        });
        drop(guard);

        // Assert: exactly one file, in the given directory (read_log_file
        // reads from `root`, which pins the folder — not some working
        // directory or an `app_log_dir()` default), named
        // `eunomiasync.<date>.log` (spec §5.5), carrying the event.
        let log = read_log_file(&root);
        assert!(
            log.contains("startup probe event"),
            "the log file must carry the emitted event, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn each_configured_level_admits_exactly_its_events() {
        // Arrange & Act & Assert: for every SYS-012 spelling, a fresh
        // subscriber over a fresh directory receives one event per
        // tracing level; exactly the events at or above the configured
        // level may survive. This is the "log_level from config.toml is
        // applied to the log" criterion, driven end to end.
        //
        // The cases must stay ordered most-verbose-first: tracing caches
        // callsite interest across dispatcher swaps, and running a
        // strict subscriber first could cache a lower interest that a
        // later, more verbose subscriber in the same process then
        // inherits. Most-verbose-first keeps every later case's probes
        // enabled; the assertion still proves the filter (the strict
        // levels drop their probes).
        let cases = [
            (
                LogLevel::Trace,
                vec![
                    "probe-error",
                    "probe-warn",
                    "probe-info",
                    "probe-debug",
                    "probe-trace",
                ],
            ),
            (
                LogLevel::Debug,
                vec!["probe-error", "probe-warn", "probe-info", "probe-debug"],
            ),
            (
                LogLevel::Info,
                vec!["probe-error", "probe-warn", "probe-info"],
            ),
            (LogLevel::Warn, vec!["probe-error", "probe-warn"]),
            (LogLevel::Error, vec!["probe-error"]),
        ];
        for (level, expected_visible) in cases {
            let (temp, root) = logs_dir();
            let (subscriber, guard) = build_file_subscriber(&root, level)
                .expect("building the subscriber must work for every level");
            tracing::subscriber::with_default(subscriber, emit_one_event_per_level);
            drop(guard);

            let log = read_log_file(&root);
            for probe in [
                "probe-error",
                "probe-warn",
                "probe-info",
                "probe-debug",
                "probe-trace",
            ] {
                let should_appear = expected_visible.contains(&probe);
                assert_eq!(
                    log.contains(probe),
                    should_appear,
                    "at log_level={level:?}: `{probe}` must {}appear in the log",
                    if should_appear { "" } else { "not " }
                );
            }
            drop(temp);
        }
    }

    #[test]
    fn file_events_carry_paths_and_ids_but_never_content() {
        // Arrange: everything a real variant-save/sync implementation
        // holds: the instruction text (a realistic AGENTS.md body with
        // distinctive markers), the project's target-file path, and the
        // variant's database ID. The SEC-008 criterion, pinned at the
        // facade: this test stands in for a producer and drives
        // `file_event` the way one would (the content stays in the
        // caller's local scope; only the path, the operation code and
        // the ID cross into the logging API — there is no parameter
        // that could carry the content).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let instruction_text = "\
            # Agent Guidelines\n\
            SECRET-INSTRUCTION-MARKER: always answer in the user's language.\n\
            Follow every step of SECRET-RECIPE-4f2a before touching the build.\n\
            The deployment token is sk-live-9d1e2f3a4b5c.\n\
            # Section\nSECRET-BODY-77c0 more instructions here.\n";
        let target_file = Path::new("/projects/eunomia/AGENTS.md");

        // Act: a variant save and a sync run as `file_event` would
        // log them — the text exists in scope the whole time and
        // has nowhere to go.
        tracing::subscriber::with_default(subscriber, || {
            file_event(FileOp::VariantSaved, target_file, Some(42));
            file_event(FileOp::Synced, target_file, None);
            let _ = instruction_text;
        });
        drop(guard);

        // Assert: the path, the ID and both operation codes are in the
        // log (SEC-008: "paths do"), and no marker of the instruction
        // text is (SEC-008: "instruction text and file content never go
        // into logs"). The ID assertion pins the `entity_id="42"` field,
        // not the bare digits: the fmt line carries a wall-clock
        // timestamp whose seconds routinely contain "42" on their own
        // (string-valued fields print quoted — stable fmt-layer
        // behavior), and the path assertion pins the full field value
        // so a truncated path still fails.
        let log = read_log_file(&root);
        assert!(
            log.contains("path=\"/projects/eunomia/AGENTS.md\""),
            "the file event must carry the full target path in the \
             house quoted spelling, got: {log}"
        );
        assert!(
            log.contains("entity_id=\"42\""),
            "the file event must carry the entity ID field, got: {log}"
        );
        assert!(
            log.contains("op=\"variant_saved\"") && log.contains("op=\"synced\""),
            "the file event must carry the operation codes, got: {log}"
        );
        for marker in [
            "SECRET-INSTRUCTION-MARKER",
            "SECRET-RECIPE-4f2a",
            "sk-live-9d1e2f3a4b5c",
            "SECRET-BODY-77c0",
            "always answer in the user's language",
        ] {
            assert!(
                !log.contains(marker),
                "SEC-008 violation: instruction text leaked into the log \
                 (`{marker}`), got: {log}"
            );
        }
    }

    #[test]
    fn config_warnings_land_in_the_file_log() {
        // Arrange: the warnings the config seam returns (SYS-012) are
        // re-emitted after `init` — they must survive as warn events in
        // the file at the default level, carrying the config path.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let config_path = temp.path().join("config.toml");

        // Act: the startup wiring's calls, in its order.
        tracing::subscriber::with_default(subscriber, || {
            config_load_warning(&format!(
                "config: ignoring unknown key `verbosity` in {}",
                config_path.display()
            ));
        });
        drop(guard);

        // Assert
        let log = read_log_file(&root);
        assert!(
            log.contains("unknown key `verbosity`") && log.contains("config.toml"),
            "the config warning must land in the file log with its path, \
             got: {log}"
        );
    }

    #[test]
    fn a_too_new_database_logs_its_code_path_and_versions() {
        // Arrange: the §10 shape of the rejection — the `E_DB_TOO_NEW`
        // code with the database path and both schema versions as its
        // interpolation params (the payload `DbInitError::app_error`
        // builds; the param values themselves are pinned by the db
        // suite, this test pins what the facade does with them).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let mut error = AppError::new(crate::errors::ErrorCode::DbTooNew);
        error.params.insert(
            "path".to_owned(),
            temp.path()
                .join("db")
                .join("eunomiasync.sqlite3")
                .display()
                .to_string(),
        );
        error
            .params
            .insert("database_schema_version".to_owned(), "2".to_owned());
        error
            .params
            .insert("app_schema_version".to_owned(), "1".to_owned());

        // Act: the `setup` hook's call for this §10 situation.
        tracing::subscriber::with_default(subscriber, || {
            db_too_new(&error);
        });
        drop(guard);

        // Assert: the line carries the code literal (§10: "every
        // error is written to the log with its code … path …"), the
        // path and both versions from the params, and the §10 user
        // action.
        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_TOO_NEW\""),
            "the log line must carry the §10 code literal, got: {log}"
        );
        assert!(
            log.contains("eunomiasync.sqlite3") && log.contains("database_schema_version"),
            "the log line must carry the path and the schema versions, \
             got: {log}"
        );
        assert!(
            log.contains("update the app"),
            "the log line must name the §10 user action, got: {log}"
        );

        // And the verdict survives the strictest level: the launch
        // aborts on it, so `log_level = "error"` must not filter it.
        let (temp_strict, root_strict) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root_strict, LogLevel::Error)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            db_too_new(&error);
        });
        drop(guard);
        assert!(
            read_log_file(&root_strict).contains("code=\"E_DB_TOO_NEW\""),
            "the abort verdict must survive log_level = \"error\""
        );
        drop(temp_strict);
    }

    #[test]
    fn a_rolled_back_migration_logs_its_code_paths_and_copy() {
        // Arrange: the §7.10 shape of the UPD-004 rejection — the
        // `E_UPDATE_FAILED` code with the migration-specific message
        // key and the database and copy paths as its interpolation
        // params (the payload `DbInitError::app_error` builds; the
        // param values themselves are pinned by the db suite, this
        // test pins what the facade does with them).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let mut error = AppError::new(crate::errors::ErrorCode::UpdateFailed);
        error.message_key = "errors.update_migration_failed".to_owned();
        error.params.insert(
            "path".to_owned(),
            temp.path()
                .join("db")
                .join("eunomiasync.sqlite3")
                .display()
                .to_string(),
        );
        error.params.insert(
            "backup_path".to_owned(),
            temp.path()
                .join("db-backups")
                .join("pre-migration-v1-20261118T101500123Z.sqlite3")
                .display()
                .to_string(),
        );

        // Act: the `setup` hook's call for this situation.
        tracing::subscriber::with_default(subscriber, || {
            db_migration_failed(&error);
        });
        drop(guard);

        // Assert: the line carries the code literal (§10: "every error
        // is written to the log with its code … path …"), both paths
        // from the params, and the UPD-004 user action.
        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_UPDATE_FAILED\""),
            "the log line must carry the code literal, got: {log}"
        );
        assert!(
            log.contains("eunomiasync.sqlite3")
                && log.contains("pre-migration-v1-")
                && log.contains("backup_path"),
            "the log line must carry the database and copy paths, got: {log}"
        );
        assert!(
            log.contains("install the previous app version"),
            "the log line must name the UPD-004 user action, got: {log}"
        );

        // And the verdict survives the strictest level: the launch
        // aborts on it, so `log_level = "error"` must not filter it.
        let (temp_strict, root_strict) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root_strict, LogLevel::Error)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            db_migration_failed(&error);
        });
        drop(guard);
        assert!(
            read_log_file(&root_strict).contains("code=\"E_UPDATE_FAILED\""),
            "the abort verdict must survive log_level = \"error\""
        );
        drop(temp_strict);
    }

    #[test]
    fn a_corrupt_database_logs_its_code_path_and_evidence() {
        // Arrange: the §10 shape of the rejection — the `E_DB_CORRUPT`
        // code with the database path and SQLite's own quick_check
        // evidence as its interpolation params (the payload
        // `DbInitError::app_error` builds; the param values themselves
        // are pinned by the db suite, this test pins what the facade
        // does with them).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let mut error = AppError::new(crate::errors::ErrorCode::DbCorrupt);
        error.params.insert(
            "path".to_owned(),
            temp.path()
                .join("db")
                .join("eunomiasync.sqlite3")
                .display()
                .to_string(),
        );
        error.params.insert(
            "detail".to_owned(),
            "*** in database main ***\nTree 2 page 2: invalid page number 3".to_owned(),
        );

        // Act: the `setup` hook's call for this §10 situation.
        tracing::subscriber::with_default(subscriber, || {
            db_corrupt(&error);
        });
        drop(guard);

        // Assert: the line carries the code literal (§10: "every error
        // is written to the log with its code … path …"), the path and
        // SQLite's evidence from the params, and the §10 recovery
        // action.
        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_CORRUPT\""),
            "the log line must carry the §10 code literal, got: {log}"
        );
        assert!(
            log.contains("eunomiasync.sqlite3") && log.contains("invalid page number"),
            "the log line must carry the path and the quick_check evidence, \
             got: {log}"
        );
        assert!(
            log.contains("recovery mode"),
            "the log line must name the §10 effect, got: {log}"
        );

        // And the verdict survives the strictest level: the launch
        // aborts on it, so `log_level = "error"` must not filter it.
        let (temp_strict, root_strict) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root_strict, LogLevel::Error)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            db_corrupt(&error);
        });
        drop(guard);
        assert!(
            read_log_file(&root_strict).contains("code=\"E_DB_CORRUPT\""),
            "the abort verdict must survive log_level = \"error\""
        );
        drop(temp_strict);
    }

    #[test]
    fn a_busy_retry_logs_its_attempt_and_pause_and_nothing_else() {
        // Arrange & Act: the executor's retry call, driven through a
        // real subscriber the way `Db::run` emits it — once per retry,
        // with the 1-based retry number and the §9.5 pause it is about
        // to take.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            db_busy_retry(1, 100);
            db_busy_retry(3, 900);
        });
        drop(guard);

        // Assert: a warn line per retry carrying both numeric fields —
        // the whole payload is the SEC-008-safe vocabulary (no paths,
        // no content; the executor has no project context to
        // interpolate).
        let log = read_log_file(&root);
        assert!(
            log.contains("WARN"),
            "a busy retry must log at warn, got: {log}"
        );
        assert!(
            log.contains("attempt=1") && log.contains("pause_ms=100"),
            "the first retry line must carry the 1-based attempt and \
             its §9.5 pause, got: {log}"
        );
        assert!(
            log.contains("attempt=3") && log.contains("pause_ms=900"),
            "the third retry line must carry its attempt and pause, got: {log}"
        );
        assert!(
            log.contains("database busy"),
            "the line must name the situation, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn an_uncreatable_logs_dir_fails_and_names_the_path() {
        // Arrange: the would-be logs directory sits under a regular
        // file, so no directory or file can be created beneath it — a
        // portable stand-in for permission failures (the writer's open
        // also tries to create the directory itself, as the crate's
        // appender did, so this covers that arm too).
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let blocker = temp.path().join("blocker");
        fs::write(&blocker, b"not a directory").expect("writing a temp file must work");
        let root = blocker.join("logs");

        // Act
        let result = build_file_subscriber(&root, LogLevel::Info);

        // Assert: the failure is reported (never a panic) and carries
        // the full logs path — this is the message the degradation warn
        // event logs. (Destructured instead of `expect_err`: the Ok side
        // is an opaque subscriber type without `Debug`.)
        let error = match result {
            Ok(_) => panic!("initializing under a regular file must fail"),
            Err(error) => error,
        };
        let expected_path = root.display().to_string();
        let quoted_expected = format!("{expected_path:?}");
        assert!(
            error.to_string().contains(&quoted_expected),
            "the error must name the logs directory in the house quoted \
             spelling ({quoted_expected}), got: {error}"
        );
        assert!(
            error.source().is_some(),
            "the OS cause must stay reachable through the error chain"
        );
    }

    /// A [`tracing_subscriber::fmt::writer::MakeWriter`] whose writer
    /// always fails — the portable stand-in for the broken-stderr state
    /// the degradation path exists for (a Windows GUI build with no
    /// console, a closed pipe).
    struct MakeFailingWriter;

    impl<'a> tracing_subscriber::fmt::writer::MakeWriter<'a> for MakeFailingWriter {
        type Writer = FailingWriter;

        fn make_writer(&'a self) -> FailingWriter {
            FailingWriter
        }
    }

    struct FailingWriter;

    impl std::io::Write for FailingWriter {
        fn write(&mut self, _buf: &[u8]) -> std::io::Result<usize> {
            Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "nope"))
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "nope"))
        }
    }

    #[test]
    fn a_failing_writer_never_panics_or_aborts_the_emitter() {
        // Arrange: the shared production builder (`fmt_subscriber` — the
        // exact function both app sinks use) over a writer that always
        // errors. The fmt layer's default behavior on a writer error is
        // an `eprintln!` of its own — which panics when stderr is
        // unusable, and the workspace's `panic = "abort"` would turn
        // that into a process abort inside `setup` (module docs). With
        // `log_internal_errors(false)` the event is dropped instead.
        //
        // Honest boundary: a unit test cannot make the real stderr
        // unwritable (the harness captures it), so the eprintln panic
        // itself is not reproducible here — the `config_tests.rs` text
        // pin keeps the flag present in the shared builder, and this
        // test pins the emitter-side contract: an event whose write
        // fails must be dropped without unwinding, on the production
        // construction path.
        let subscriber = fmt_subscriber(MakeFailingWriter, LogLevel::Info);

        // Act & Assert: the emission must return normally — any panic
        // here (the eprintln fallback, an unwrap in the layer) fails
        // this test by unwinding.
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!("this line cannot be written and must be dropped");
        });
    }

    #[test]
    fn a_written_daily_backup_logs_its_path() {
        // The ERR-001 success line: one `info` event carrying the copy
        // path (paths are allowed in logs, SEC-008) — nothing else.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            db_backup_daily(Path::new("/data/db-backups/daily-20261118.sqlite3"));
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("daily-20261118.sqlite3"),
            "the line must carry the copy path, got: {log}"
        );
        assert!(
            log.contains("daily database copy written"),
            "the line must say what happened, got: {log}"
        );
    }

    #[test]
    fn a_failed_daily_backup_logs_its_reason_and_stays_a_warning() {
        // The ERR-001 degradation line: a `warn` that survives the
        // default `info` level (the launch continues — an `error` would
        // read as a failed launch in log triage), carrying the storage
        // error's own text (which names the offending path).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");
        let error = eunomia_store::storage::StorageError::Backup {
            path: PathBuf::from("/data/db-backups/daily-20261118.sqlite3"),
            source: eunomia_store::storage::BackupError::Directory,
        };

        tracing::subscriber::with_default(subscriber, || {
            db_backup_daily_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ") && log.contains("daily database copy failed"),
            "the failure must be a visible warning, got: {log}"
        );
        assert!(
            log.contains("daily-20261118.sqlite3"),
            "the line must carry the failed path from the error's own Display, got: {log}"
        );
        assert!(
            log.contains("continuing without it"),
            "the line must say the launch continues, got: {log}"
        );
    }

    #[test]
    fn interrupted_recovery_lines_carry_the_count_and_the_code() {
        // The §9.4 crash-recovery pair (T-258): the sweep's record is
        // a `warn` carrying the COUNT alone (class-only, SEC-008 — no
        // run ids, no content), and its refusal is an `error` carrying
        // the §10 code literal that survives the strictest config,
        // saying the rows stay running and the next restart retries.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            sync_runs_interrupted(2);
            sync_runs_interrupt_failed(crate::errors::ErrorCode::DbLocked);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains("count=2")
                && log.contains("were marked interrupted"),
            "the record line must be a warn with the count, got: {log}"
        );
        assert!(
            log.contains(" ERROR ")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("the rows stay running and the next restart retries"),
            "the refusal line must be an error with the code literal, got: {log}"
        );
    }

    #[test]
    fn file_watch_lines_carry_levels_codes_and_class_counts() {
        // The watcher's facade quartet (D-137's follow-up 1, D-155),
        // each driven the way its producer calls it: the init degrade
        // and the emit degrade are warns (the launch and the pass
        // deliberately continue), the pass failure is the §10
        // every-error line with the code literal, and the
        // refused-watch warn carries the per-class COUNTS alone —
        // WHICH files were lost is the non-blocking notice's fact
        // (the `projects_list` carrier), not the log's (SEC-008:
        // counts and codes).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            file_watch_init_failed(&eunomia_fs::watcher::WatcherInitError::new(
                "too many open inotify instances (EMFILE-class probe)".to_owned(),
            ));
            let mut error = AppError::new(crate::errors::ErrorCode::DbLocked);
            error.details = Some(crate::errors::ErrorDetails {
                os_code: None,
                os_kind: Some("StorageError".to_owned()),
                os_message: Some("database is locked".to_owned()),
            });
            file_watch_pass_failed(&error);
            file_watch_emit_failed(&tauri::Error::WindowLabelAlreadyExists("main".to_owned()));
            file_watch_refused(1, 2, 0);
            file_watch_dir_removed(3);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains("the file watcher backend failed to start")
                && log
                    .matches("the file watcher backend failed to start")
                    .count()
                    == 1
                && log.contains("watching is disabled until the next launch"),
            "the init degrade must be a warn whose message names the consequence \
             exactly once (the error field owns the start-failure text), got: {log}"
        );
        assert!(
            log.contains("EMFILE-class probe"),
            "the init line carries the backend's own class-only diagnostic, got: {log}"
        );
        assert!(
            log.contains(" ERROR ")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains(
                    "a file-watch pass failed; nothing was recorded and the next trigger retries"
                ),
            "the pass failure must be an error with the §10 code literal and its own \
             sentence, got: {log}"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains("a window with label `main` already exists")
                && log.contains("the cache stays stale and the next pass re-emits"),
            "the emit degrade must be a warn with the tauri error's own text, got: {log}"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains("gone=1")
                && log.contains("limit=2")
                && log.contains("other=0")
                && log.contains("invisible until the backend arms them again"),
            "the refused-watch warn must carry the per-class counts, got: {log}"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains("files=3")
                && log.contains("a watched directory was removed")
                && log.contains("re-arming the watch and re-reading its files"),
            "the directory-removal warn must be a class-count WARN, got: {log}"
        );
    }

    #[test]
    fn the_file_watch_state_missing_edge_logs_its_own_sentence_not_the_pass_failure() {
        // T-765 (D-662 P3-3): the dedicated missing-state edge keeps
        // the pass-failure line truthful — no pass ran and no trigger
        // was queued when the managed state is absent. The envelope is
        // the exact D-037 shape `SessionState::missing` builds for
        // `FileWatchStateMissing`; the assertions pin the error level,
        // the code literal and OS facts, the edge's own sentence, and
        // the ABSENCE of the pass-failure sentence (the wording the
        // edge exists to retire for this class).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut missing = AppError::new(crate::errors::ErrorCode::DbLocked);
        missing.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("FileWatchStateMissing".to_owned()),
            os_message: Some("the file-watch state was not managed at startup".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            file_watch_state_missing(&missing);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" ERROR ")
                && log.contains("eunomia::file_watch")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("params={}")
                && log.contains("os_code=None")
                && log.contains("os_kind=Some(\"FileWatchStateMissing\")")
                && log.contains(
                    "os_message=Some(\"the file-watch state was not managed at startup\")"
                ),
            "the missing-state line must be an ERROR on eunomia::file_watch with the \
             envelope's §10 vocabulary, got: {log}"
        );
        assert_eq!(
            log.matches(
                "the file-watch state was not managed at startup; no pass ran and the \
                 trigger was skipped"
            )
            .count(),
            1,
            "one call logs the dedicated missing-state sentence exactly once, got: {log}"
        );
        assert!(
            !log.contains("a file-watch pass failed"),
            "the missing-state edge must never carry the pass-failure sentence: no pass \
             ran, got: {log}"
        );
    }

    #[test]
    fn the_mutation_refresh_degrade_line_warns_each_refusal_class() {
        // T-278 (the D-156 addendum's class set): the awaited
        // mutation refresh's refusal is the CALLER's durable half —
        // three classes reach the add flow's committed arm
        // (`FileWatchGone`, the pass's §10 failure,
        // `FileWatchTimeout`), and one warn per degraded command
        // carries the class in the §10 payload: the kind for the
        // seam's two class-only answers, the code literal plus OS
        // facts for the pass failure. The two seam errors here are
        // built in the exact shape the seams answer (the ipc seam
        // tests pin the real answers; the ipc call-site tests drive
        // the real seams through the committed arm); the pass-failure
        // error is the synthetic §10 form the D-155 logging tests use
        // — a real classified pass error is not ipc-constructible
        // (the D-139 fake-backend premise, and `file_watch/pass.rs` is
        // frozen for T-104).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            let gone = {
                let mut error = AppError::new(crate::errors::ErrorCode::DbLocked);
                error.details = Some(crate::errors::ErrorDetails {
                    os_code: None,
                    os_kind: Some("FileWatchGone".to_owned()),
                    os_message: Some("the file-watch service is not running".to_owned()),
                });
                error
            };
            file_watch_mutation_refresh_degraded(&gone);
            let timeout = {
                let mut error = AppError::new(crate::errors::ErrorCode::DbLocked);
                error.details = Some(crate::errors::ErrorDetails {
                    os_code: None,
                    os_kind: Some("FileWatchTimeout".to_owned()),
                    os_message: Some(
                        "the watch pass did not answer within the mutation budget".to_owned(),
                    ),
                });
                error
            };
            file_watch_mutation_refresh_degraded(&timeout);
            let pass = {
                let mut error = AppError::new(crate::errors::ErrorCode::DbCorrupt);
                error
                    .params
                    .insert("path".to_owned(), "/db/here".to_owned());
                error.details = Some(crate::errors::ErrorDetails {
                    os_code: Some(11),
                    os_kind: Some("DatabaseCorrupt".to_owned()),
                    os_message: Some("database disk image is malformed".to_owned()),
                });
                error
            };
            file_watch_mutation_refresh_degraded(&pass);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert_eq!(
            log.matches(" WARN ").count(),
            3,
            "one warn per degraded command — three classes driven, got: {log}"
        );
        assert!(
            log.contains("os_kind=Some(\"FileWatchGone\")")
                && log.contains("the file-watch service is not running"),
            "the gone class rides its kind and class-only message, got: {log}"
        );
        assert!(
            log.contains("os_kind=Some(\"FileWatchTimeout\")")
                && log.contains("the watch pass did not answer within the mutation budget"),
            "the timeout class rides its kind and class-only message, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_CORRUPT\"")
                && log.contains("os_code=Some(11)")
                && log.contains("DatabaseCorrupt")
                && log.contains("database disk image is malformed"),
            "the pass failure rides the §10 code literal and OS facts, got: {log}"
        );
        assert!(
            log.contains("params={\"path\": \"/db/here\"}"),
            "the params channel renders the error contract's curated user-visible \
             set verbatim — the payload's one user-visible field, pinned here (the \
             round-1 review's F5): SEC-008-protected content (instruction text, \
             file content) has no channel onto the line at all, got: {log}"
        );
        assert_eq!(
            log.matches("the watch refresh after the project mutation degraded")
                .count(),
            3,
            "the consequence names itself on every class's line, got: {log}"
        );
    }

    #[test]
    fn the_stale_tmp_sweep_lines_carry_os_facts_and_counts() {
        // T-619 (D-541, review round 1's P2-1): the step-7 sweep's two
        // refusal shapes, each driven the way its producer calls it —
        // the folder-level listing refusal warns with §10's project
        // and path fields plus the OS pair read off the io error
        // (code + kind class, no strerror in the message), and the
        // per-file refusals warn with the same attribution and the
        // two counts. Both warn (hygiene: the verdict stands, the
        // next sweep retries); a healthy sweep's silence is pinned by
        // the sync_phase1 suite. The synthetic id and path pin the
        // field set; the producer-side rule 8 shape (machine id and
        // filesystem path only, never stored text) is structural —
        // the signatures take &str id and &Path, so user text has no
        // channel onto the line.
        //
        // The listing refusal's raw code is platform-shaped (D-548,
        // CI 48872798520): 13 is EACCES on Unix but
        // ERROR_INVALID_DATA on Windows, and std's decode maps only
        // the former to PermissionDenied. Each leg therefore drives
        // its canonical permission refusal — EACCES (13) on Unix,
        // ERROR_ACCESS_DENIED (5) on Windows; both decode to
        // PermissionDenied (the installed toolchain's std sources,
        // sys/io/error/unix.rs and sys/io/error/windows.rs), so the
        // kind-class assertion below is one literal on both legs and
        // stays falsifiable on each.
        #[cfg(windows)]
        const LISTING_REFUSAL_OS_CODE: i32 = 5; // ERROR_ACCESS_DENIED
        #[cfg(not(windows))]
        const LISTING_REFUSAL_OS_CODE: i32 = 13; // EACCES
        // The expected code field is pinned as its own per-platform
        // literal (review round 1's P3), independent of the driving
        // const: a change of the driven code that keeps its kind
        // class (EACCES 13 → EPERM 1 on Unix, both PermissionDenied)
        // must redden the leg, not silently re-pin the expectation
        // after it.
        #[cfg(windows)]
        const EXPECTED_OS_CODE_FIELD: &str = "os_code=Some(5)";
        #[cfg(not(windows))]
        const EXPECTED_OS_CODE_FIELD: &str = "os_code=Some(13)";
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            sync_tmp_sweep_listing_failed(
                "0198a1b2-project",
                Path::new("/repos/alpha"),
                &std::io::Error::from_raw_os_error(LISTING_REFUSAL_OS_CODE),
            );
            sync_tmp_sweep_files_refused("0198a1b2-project", Path::new("/repos/alpha"), 2, 3);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert_eq!(
            log.matches(" WARN ").count(),
            2,
            "one warn per troubled sweep shape, got: {log}"
        );
        assert!(
            log.contains("project=\"0198a1b2-project\"")
                && log.matches("folder=\"/repos/alpha\"").count() == 2,
            "both lines must carry §10's project and path fields, got: {log}"
        );
        assert!(
            log.contains(EXPECTED_OS_CODE_FIELD)
                && log.contains("os_kind=PermissionDenied")
                && log.contains("the stale-tmp sweep could not list the target folder"),
            "the listing refusal must carry the OS code and the kind class, got: {log}"
        );
        assert!(
            log.contains("deleted=2")
                && log.contains("failed=3")
                && log.contains("the next sync's sweep retries"),
            "the counted refusal must carry both counts, got: {log}"
        );
    }

    #[test]
    fn the_over_cap_freeze_warn_carries_the_class_and_both_sizes() {
        // T-674: the over-cap freeze's literal line format, driven the
        // way its producer calls it (the blocking_half read loop after
        // the gate refused a file over the cap). The synthetic id and
        // path pin the field set — project, file, and the two numbers
        // (the observed size and the cap, 16 MiB + 1 over exactly
        // 16 MiB, the values D-532 records); the producer-side rule 8
        // shape (machine id, path and numbers only, never file
        // content) is structural — the signatures take &str, &Path and
        // two u64s, so user text has no channel onto the line. ONE
        // line per freeze episode: this test drives one freeze and
        // pins exactly one warn. The numeric literals here are the
        // pin, independent of the constant (the cap's own value has
        // its literal pin in file_watch/pass.rs).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            file_watch_target_over_cap(
                "0198a1b2-watch",
                Path::new("/repos/alpha/AGENTS.md"),
                16 * 1024 * 1024 + 1,
                16 * 1024 * 1024,
            );
        });
        drop(guard);

        let log = read_log_file(&root);
        assert_eq!(
            log.matches(" WARN ").count(),
            1,
            "one warn per freeze episode, got: {log}"
        );
        // The full message sentence, contiguous — the junction of the
        // literal's two halves is part of the format; the boundary is
        // spelled "within the cap (or gone)": a file that shrinks to
        // EXACTLY the cap is read again (`<=`), and deletion unfreezes
        // into the deleted verdict — "below the cap" would be false at
        // both (the review round 1's P3-2).
        assert!(
            log.contains(" WARN ")
                && log.contains("project=\"0198a1b2-watch\"")
                && log.contains("file=\"/repos/alpha/AGENTS.md\"")
                && log.contains("observed=16777217")
                && log.contains("cap=16777216")
                && log.contains(
                    "the target file is over the read cap; its flags \
                     keep their last known state until the file is back \
                     within the cap (or gone)"
                ),
            "the freeze warn must be a warn with the class, the project, \
             the file path and both sizes, got: {log}"
        );
    }

    #[test]
    fn recovery_lines_carry_both_paths_and_the_action() {
        // The T-024 audit lines: preserve names where the damaged
        // database went and where it came from; recreate/restore name
        // what the database now is and where the copy came from. All
        // `info` (completed user-visible actions), all paths-only
        // (SEC-008: no database content crosses into the log).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            recovery_preserved(
                Path::new("/data/db/eunomiasync.sqlite3"),
                Path::new("/data/db-backups/pre-recovery-20261118T120000000Z.sqlite3"),
            );
            recovery_recreated(Path::new("/data/db/eunomiasync.sqlite3"));
            recovery_restored(
                Path::new("/data/db-backups/daily-20261117.sqlite3"),
                Path::new("/data/db/eunomiasync.sqlite3"),
            );
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("from=\"/data/db/eunomiasync.sqlite3\"")
                && log.contains("to=\"/data/db-backups/pre-recovery-20261118T120000000Z.sqlite3\"")
                && log.contains("preserved"),
            "the preserve line must carry both paths, got: {log}"
        );
        assert!(
            log.contains("started with an empty database"),
            "the recreate line must name the action, got: {log}"
        );
        assert!(
            log.contains("backup=\"/data/db-backups/daily-20261117.sqlite3\"")
                && log.contains("the chosen copy replaced the database"),
            "the restore line must name the copy and the action, got: {log}"
        );
    }

    #[test]
    fn a_failed_recovery_logs_its_code_params_and_os_facts() {
        // §10's rule for the recovery commands: every error reaches
        // the log with its code — the same payload shape as the
        // startup verdicts (code literal + params), at `error` level
        // so it survives the strictest config — plus the OS facts a
        // file-mechanics failure carries in `details` (the round-2
        // pin: the line must surface them, not only code + params).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut error = AppError::new(crate::errors::ErrorCode::NoWriteAccess);
        error
            .params
            .insert("name".to_owned(), "../daily-20261117.sqlite3".to_owned());
        error
            .params
            .insert("reason".to_owned(), "not a plain file name".to_owned());
        error.details = Some(crate::errors::ErrorDetails {
            os_code: Some(13),
            os_kind: Some("PermissionDenied".to_owned()),
            os_message: Some("Permission denied (os error 13)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            recovery_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_NO_WRITE_ACCESS\""),
            "the line must carry the §10 code literal, got: {log}"
        );
        assert!(
            log.contains("os_code=Some(13)")
                && log.contains("PermissionDenied")
                && log.contains("Permission denied (os error 13)"),
            "the line must carry the OS facts from details (§10: the OS code \
             is a first-class fact of every error line), got: {log}"
        );
        assert!(
            log.contains("../daily-20261117.sqlite3") && log.contains("not a plain file name"),
            "the line must carry the error's params (which name the rejected \
             selection), got: {log}"
        );
        assert!(
            log.contains("recovery operation failed"),
            "the line must say what failed, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_failed_activity_list_logs_its_code_params_and_os_facts() {
        // The `activity_list` command's §10 line (T-027): every error
        // reaches the log with its code — the same payload shape as
        // the recovery commands' failures (code literal + params +
        // the OS facts when present), at `error` level so it survives
        // the strictest config. The params here name the rejected
        // filter field/value/reason, the shape the command's
        // validation rejections build.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut error = AppError::new(crate::errors::ErrorCode::Validation);
        error
            .params
            .insert("field".to_owned(), "from_ts".to_owned());
        error
            .params
            .insert("value".to_owned(), "2026-11-10T00:00:00Z".to_owned());
        error.params.insert(
            "reason".to_owned(),
            "must be a DB-002 UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ)".to_owned(),
        );

        tracing::subscriber::with_default(subscriber, || {
            activity_list_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_VALIDATION\""),
            "the line must carry the §10 code literal, got: {log}"
        );
        assert!(
            log.contains("from_ts")
                && log.contains("2026-11-10T00:00:00Z")
                && log.contains("must be a DB-002 UTC timestamp"),
            "the line must carry the rejection's params (the rejected filter), got: {log}"
        );
        assert!(
            log.contains("the activity list query failed"),
            "the line must say what failed, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn failed_settings_commands_log_their_code_params_and_os_facts() {
        // The two settings commands' §10 lines (T-030): every error
        // reaches the log with its code — the same payload shape as
        // the `activity_list` failure line, so one test drives both
        // facades: a validation rejection (the save path's shape —
        // key/value/reason params) through `settings_set_failed`, and
        // a corrupt-cell fallback (the read path's shape — the
        // `SettingsCorrupt` OS facts) through `settings_get_failed`.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut rejected = AppError::new(crate::errors::ErrorCode::Validation);
        rejected
            .params
            .insert("key".to_owned(), "scan.max_depth".to_owned());
        rejected.params.insert("value".to_owned(), "21".to_owned());
        rejected.params.insert(
            "reason".to_owned(),
            "21 is outside the range 1..=20".to_owned(),
        );
        let mut corrupt = AppError::new(crate::errors::ErrorCode::DbLocked);
        corrupt.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("SettingsCorrupt".to_owned()),
            os_message: Some("a stored settings value cell is not valid JSON".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            settings_get_failed(&corrupt);
            settings_set_failed(&rejected);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("SettingsCorrupt"),
            "the read line must carry its code and diagnostic, got: {log}"
        );
        assert!(
            log.contains("code=\"E_VALIDATION\"")
                && log.contains("scan.max_depth")
                && log.contains("21"),
            "the save line must carry the rejection's key/value, got: {log}"
        );
        assert!(
            log.contains("the settings read failed") && log.contains("the settings save failed"),
            "each command's line must say what failed, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn failure_edge_lines_are_byte_identical_to_the_recorded_sample() {
        // The T-626 byte-compatibility pin, migrated to the bounded
        // form (T-661, D-632): the facade's failure edges are generated
        // by the private `failure_edge!`/`degraded_edge!` macros; this
        // test pins that every line shape the two macros produce — plus
        // one hand-written Display-shape representative — is
        // BYTE-identical to the sample recorded from a real test run
        // of the pre-macro code (commit bb847db, 2026-12-13). Since
        // T-661 the `params` field is the bounded view
        // (`bounded_params`): below the 1024-code-point cap its
        // rendering is byte-identical to the map's own Debug — which
        // is why these recorded lines stand unchanged — and the
        // over-cap shape is pinned by its own test beside this one
        // (`failure_edge_params_over_the_cap_log_the_bounded_form`).
        // One edge per shape: the full five-field error line (code +
        // params + all three OS facts), the params-only error line, the
        // no-payload error line (None fields), the hand-written
        // `E_BACKUP_FAILED` class-only arm of `sync_run_failed`, the
        // warn-level degraded line, the multi-line-continuation message,
        // and the 5-line Display shape (db_backup_retention_failed).
        // T-742 (D-669) consciously migrated the 5-line
        // `db_backup_retention_failed` path field to the house quoted
        // spelling (`path="/data/db-backups"`); every other line here
        // is unchanged below the cap (`params` byte-identical since
        // D-632; the E_BACKUP_FAILED `Some("…")` shape stays
        // byte-identical).
        // The first token of each line — the RFC3339 UTC timestamp — is
        // run-dependent and stripped (split at the first space);
        // everything from the level column through the last field is
        // compared byte-for-byte. A macro that renames a field, reorders
        // the payload, drops a field, shifts a level, or mangles a
        // continuation string fails here.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Trace)
            .expect("building the subscriber must work");

        let mut full = AppError::new(crate::errors::ErrorCode::DbLocked);
        full.params
            .insert("path".to_owned(), "/data/library".to_owned());
        full.details = Some(crate::errors::ErrorDetails {
            os_code: Some(13),
            os_kind: Some("DatabaseBusy".to_owned()),
            os_message: Some("the database is locked".to_owned()),
        });
        let mut params_only = AppError::new(crate::errors::ErrorCode::Validation);
        params_only
            .params
            .insert("field".to_owned(), "from_ts".to_owned());
        params_only
            .params
            .insert("value".to_owned(), "2026-11-10T00:00:00Z".to_owned());
        params_only.params.insert(
            "reason".to_owned(),
            "must be a DB-002 UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ)".to_owned(),
        );
        let plain = AppError::new(crate::errors::ErrorCode::Validation);
        let mut backup_failed = AppError::new(crate::errors::ErrorCode::BackupFailed);
        backup_failed
            .params
            .insert("path".to_owned(), "/data/backups/daily-copy".to_owned());
        backup_failed
            .params
            .insert("project".to_owned(), "the-project-name".to_owned());
        let retention_error = std::io::Error::other("the disk is full");

        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&full);
            activity_list_failed(&params_only);
            sync_cancel_failed(&plain);
            sync_run_failed(&backup_failed);
            scan_commit_probe_degraded(&plain);
            file_watch_mutation_refresh_degraded(&plain);
            db_backup_retention_failed(std::path::Path::new("/data/db-backups"), &retention_error);
        });
        drop(guard);

        let log = read_log_file(&root);
        let observed: Vec<&str> = log
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(|line| line.split_once(' ').map(|(_, rest)| rest).unwrap_or(line))
            .collect();
        let golden: Vec<&str> = vec![
            // The sample, recorded from a real run of the pre-macro code
            // (bb847db): full five-field error line.
            "ERROR eunomia::scan: running a repository scan failed \
             code=\"E_DB_LOCKED\" params={\"path\": \"/data/library\"} \
             os_code=Some(13) os_kind=Some(\"DatabaseBusy\") \
             os_message=Some(\"the database is locked\")",
            // Params-only error line.
            "ERROR eunomia::action_log: the activity list query failed \
             code=\"E_VALIDATION\" params={\"field\": \"from_ts\", \"reason\": \
             \"must be a DB-002 UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ)\", \
             \"value\": \"2026-11-10T00:00:00Z\"} os_code=None os_kind=None \
             os_message=None",
            // The no-payload error line (every Option None, empty params).
            "ERROR eunomia::sync: cancelling the running sync failed \
             code=\"E_VALIDATION\" params={} os_code=None os_kind=None \
             os_message=None",
            // The hand-written E_BACKUP_FAILED arm of `sync_run_failed`
            // (D-132/D-190): class-only — the path fact, never the name.
            "ERROR eunomia::sync: running a sync failed \
             code=\"E_BACKUP_FAILED\" path=Some(\"/data/backups/daily-copy\") \
             os_code=None os_kind=None",
            // The warn-level degraded line (degraded_edge!).
            " WARN eunomia::scan: the committed scan selection's \
             write-access probe did not run code=\"E_VALIDATION\" params={} \
             os_code=None os_kind=None os_message=None",
            // The multi-line continuation message, resolved to one line.
            " WARN eunomia::file_watch: the watch refresh after the project \
             mutation degraded; the committed state stands and the next \
             watch anchor re-derives the set code=\"E_VALIDATION\" params={} \
             os_code=None os_kind=None os_message=None",
            // The 5-line Display shape (stays hand-written): path + error.
            " WARN eunomia::db: protective-copy retention failed; continuing \
             without it (retried at the next open) path=\"/data/db-backups\" \
             error=the disk is full",
        ];
        assert_eq!(
            observed.len(),
            golden.len(),
            "one pinned line per driven edge, got: {observed:?}"
        );
        for (index, (line, expected)) in observed.iter().zip(&golden).enumerate() {
            assert_eq!(
                line, expected,
                "edge {index}: the formatted line must stay byte-identical to the \
                 recorded sample (timestamp stripped), full log: {log}"
            );
        }
        drop(temp);
    }

    #[test]
    fn the_sync_project_refused_lines_carry_project_path_and_os_facts() {
        // T-639 (D-638): the phase per-project skip/failure edge's
        // format pinned byte-for-byte, the T-626 golden's posture for
        // this hand-written edge: both arms through the real file
        // subscriber, timestamps stripped, every field from the level
        // column onward compared literally. §10's rule is "code,
        // project, path, and OS code"; the project id is the machine
        // identity, the path the frozen target path. A dropped
        // project/path field, a reordered payload or a changed level
        // fails here.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Trace)
            .expect("building the subscriber must work");
        let skipped = VerdictMessage::TargetNotRegularFile;
        let failed = VerdictMessage::FolderNotADirectory;
        tracing::subscriber::with_default(subscriber, || {
            sync_project_refused(
                false,
                "0198a1b2-project-alpha",
                Path::new("/repos/alpha/AGENTS.md"),
                ErrorCode::ProjectUnavailable,
                Some(13),
                Some("PermissionDenied"),
                &skipped,
            );
            sync_project_refused(
                true,
                "0198a1b2-project-beta",
                Path::new("/repos/beta/AGENTS.md"),
                ErrorCode::WriteFailed,
                Some(32),
                Some("ResourceBusy"),
                &failed,
            );
        });
        drop(guard);

        let log = read_log_file(&root);
        let observed: Vec<&str> = log
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(|line| line.split_once(' ').map(|(_, rest)| rest).unwrap_or(line))
            .collect();
        let expected = [
            " WARN eunomia::sync: a project of the run was skipped \
             code=\"E_PROJECT_UNAVAILABLE\" project=\"0198a1b2-project-alpha\" \
             path=\"/repos/alpha/AGENTS.md\" os_code=Some(13) \
             os_kind=Some(\"PermissionDenied\") \
             the target entry is not a regular file",
            "ERROR eunomia::sync: a project's write of the run was refused \
             code=\"E_WRITE_FAILED\" project=\"0198a1b2-project-beta\" \
             path=\"/repos/beta/AGENTS.md\" os_code=Some(32) \
             os_kind=Some(\"ResourceBusy\") \
             project path is not a directory",
        ];
        assert_eq!(
            observed.len(),
            expected.len(),
            "one pinned line per arm, got: {observed:?}"
        );
        for (line, want) in observed.iter().zip(expected) {
            assert_eq!(
                *line, want,
                "the per-project refusal line must keep the §10 field set \
                 and order (code, project, path, os_code, os_kind, then the \
                 closed message text, the edge's existing shape), full \
                 log: {log}"
            );
        }
        drop(temp);
    }

    #[test]
    fn failure_edge_params_over_the_cap_log_the_bounded_form() {
        // The T-661 clamp oracle (D-632), driven through the real
        // subscriber: a params value over the 1024-code-point cap must
        // log as its first 1024 code points plus the exact
        // `(+N more code points)` marker — the cut named, never
        // silent, and never the whole value. Two spellings are driven
        // on purpose: a macro edge (`scan_start_failed`, the
        // `failure_edge!` body every collapsed edge shares) and one
        // hand-written §10 site (`db_too_new`), so both routes into
        // the log line carry the bound. The remaining count is
        // asserted as an INDEPENDENT literal (2000 - 1024 = 976,
        // the input's own length measured here, not the clamp's),
        // and the tail byte of the input value must be absent — a
        // mutation that drops the clamp (logging the map whole)
        // reddens both asserts; a mutation that clamps to fewer
        // code points than 1024 reddens the kept-prefix assert.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");

        // A value of 2000 ASCII code points: over the 1024 cap by a
        // measured 976. The tail byte marks what must NOT survive —
        // `Q`, a byte the line's own furniture (timestamp, level,
        // target, message) never carries, so the assert keys only on
        // the value's tail, not on the format's letters.
        let over_cap: String = "a".repeat(1024) + &"Q".repeat(976);
        assert_eq!(over_cap.chars().count(), 2000);
        let mut scan_error = AppError::new(crate::errors::ErrorCode::DbLocked);
        scan_error
            .params
            .insert("path".to_owned(), over_cap.clone());
        let mut too_new = AppError::new(crate::errors::ErrorCode::DbTooNew);
        too_new.params.insert("detail".to_owned(), over_cap);

        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&scan_error);
            db_too_new(&too_new);
        });
        drop(guard);

        let log = read_log_file(&root);
        let kept_prefix = "a".repeat(1024);
        assert!(
            log.contains(&format!(
                "params={{\"path\": \"{kept_prefix} (+976 more code points)\"}}"
            )),
            "the macro edge's over-cap value must log as its first 1024 \
             code points plus the exact remaining-count marker, got: {log}"
        );
        assert!(
            log.contains(&format!(
                "params={{\"detail\": \"{kept_prefix} (+976 more code points)\"}}"
            )),
            "the hand-written site's over-cap value must log the same \
             bounded form, got: {log}"
        );
        assert!(
            !log.contains('Q'),
            "the input value's tail (the 976 code points past the cap) must \
             not reach the log, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_path_with_a_raw_newline_or_carriage_return_stays_on_one_log_line() {
        // T-742 (D-669) rule-4 oracle: the house path-field spelling
        // quotes and control-escapes the path, so a raw `\n`/`\r` in
        // a directory name cannot split one log record into two. The
        // line count is the independent oracle (raw newlines produce
        // extra lines), and the literal escaped field pins the exact
        // quoted form. A mutation that drops the escaping/quoting
        // reddens both asserts.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            sync_tmp_sweep_listing_failed(
                "0198a1b2-sweep",
                Path::new("/repos/bad\nline\rfolder"),
                &std::io::Error::other("probe"),
            );
        });
        drop(guard);

        let log = read_log_file(&root);
        let lines: Vec<&str> = log.lines().filter(|line| !line.trim().is_empty()).collect();
        assert_eq!(
            lines.len(),
            1,
            "a path carrying a raw newline or carriage return must stay one \
             log line, got {} lines: {log}",
            lines.len()
        );
        assert!(
            log.contains("folder=\"/repos/bad\\nline\\rfolder\""),
            "the path field must render quoted with the control characters \
             escaped (\\n, \\r), got: {log}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_rotation_degradation_path_with_a_raw_newline_stays_on_one_log_line() {
        // T-763 (D-669 R3, R4 narrowed) rule-4 oracle for the rotation
        // writer's degradation line: the log-file path reported by
        // `log_rotation_failed` is a real filesystem path, so the raw
        // `\n`/`\r` rides in the logs directory's name. A directory
        // seated on the next part's name blocks the Open step (the same
        // portable refusal the blocked-rotation suite drives), and the
        // warn lands through the observing subscriber into the same
        // directory. The physical line count is the independent oracle (a
        // raw newline splits the warn record into two lines), and the
        // literal escaped path pins the quoted form. Unix-gated: Windows
        // forbids control characters in file names, so the fixture
        // directory cannot carry a raw newline on that leg (the spelling
        // itself is pinned by the D-669 literal-path test above and by
        // the `config_tests.rs` source-scan pin).
        use std::io::Write as _;

        let (temp, root) = super::test_support::logs_dir_with_raw_newline();
        let today = super::test_support::today_stamp();
        let blocked = root.join(format!("eunomiasync.{today}.2.log"));
        fs::create_dir(&blocked).expect("blocking the part-2 name must work");

        let (subscriber, guard) = build_file_subscriber_capped(
            &root,
            LogLevel::Info,
            crate::log_writer::MAX_LOG_FILES,
            1024 * 1024,
        )
        .expect("building the observing subscriber must work");

        let mut writer =
            crate::log_writer::CappedDailyWriter::new(&root, crate::log_writer::MAX_LOG_FILES, 100)
                .expect("the writer must build");
        tracing::subscriber::with_default(subscriber, || {
            for i in 0..40 {
                writer
                    .write_all(format!("blocked-rotation-{i:03}\n").as_bytes())
                    .expect("every line must land even past the blocked rotation");
            }
            writer.flush().expect("flush must work");
        });
        drop(guard);

        let part1 = root.join(format!("eunomiasync.{today}.log"));
        let content = fs::read_to_string(&part1).expect("part 1 must be readable");
        let non_empty: Vec<&str> = content
            .lines()
            .filter(|line| !line.trim().is_empty())
            .collect();
        assert_eq!(
            non_empty.len(),
            41,
            "40 driven lines plus one warn must stay 41 physical lines (a \
             raw newline or carriage return in the path would split the \
             warn into extra lines), got {} lines: {content}",
            non_empty.len()
        );
        let warn_line = non_empty
            .iter()
            .find(|line| line.contains("the file log could not rotate"))
            .expect("the degradation warn must be in the log");
        assert!(
            warn_line.contains("step=\"open\"")
                && warn_line.contains("path=")
                && warn_line.contains("error="),
            "the whole warn record — step, path and error — must share one \
             physical line, got: {warn_line}"
        );
        let prefix = temp.path().to_str().expect("temp path must be UTF-8");
        let expected_field =
            format!("path=\"{prefix}/logs\\nraw\\rname/eunomiasync.{today}.2.log\"");
        assert!(
            warn_line.contains(&expected_field),
            "the path field must render quoted with the control characters \
             escaped (\\n, \\r), expected `{expected_field}`, got: {warn_line}"
        );
        drop(temp);
    }

    #[test]
    fn an_over_cap_path_is_clamped_with_the_marker() {
        // T-742 (D-669) rule 6: the path helper is linear and bounded —
        // a path over the 1024-code-point cap logs its first 1024 code
        // points plus the exact remaining count inside the quoted form,
        // and its tail never reaches the log. The count is an
        // independent literal (1100 - 1024 = 76); the `Q` tail is a
        // letter the line's furniture never carries.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let over_cap = format!("{}{}", "x".repeat(1024), "Q".repeat(76));
        assert_eq!(over_cap.chars().count(), 1100);
        let kept = "x".repeat(1024);

        tracing::subscriber::with_default(subscriber, || {
            db_backup_daily(Path::new(&over_cap));
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(&format!("path=\"{kept} (+76 more code points)\"")),
            "an over-cap path must log its first 1024 code points plus the \
             exact remaining-count marker in the quoted form, got: {log}"
        );
        assert!(
            !log.contains('Q'),
            "the path's tail past the cap must not reach the log, got: {log}"
        );
    }

    #[test]
    fn an_os_message_over_the_cap_is_clamped_with_the_marker() {
        // T-742 (D-669) rule-4 oracle: an `os_message` produced by the
        // shared producer constructor (the `io::Error` display path) and
        // logged through a real §10 edge is clamped at 1024 code points
        // with the exact remaining-count marker, and its tail never
        // reaches the log. The remaining count is an independent literal
        // (2000 - 1024 = 976); `Q` is a tail letter the line's furniture
        // never carries.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let over_cap = format!("{}{}", "a".repeat(1024), "Q".repeat(976));
        assert_eq!(over_cap.chars().count(), 2000);
        let source = std::io::Error::other(over_cap);
        let mut error = AppError::new(ErrorCode::DbLocked);
        error.details = Some(crate::errors::ErrorDetails::from_io_error(&source));

        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        let kept = "a".repeat(1024);
        assert!(
            log.contains(&format!(
                "os_message=Some(\"{kept} (+976 more code points)\")"
            )),
            "an over-cap os_message must log its first 1024 code points plus \
             the exact remaining-count marker, got: {log}"
        );
        assert!(
            !log.contains('Q'),
            "the os_message tail past the cap must not reach the log, got: {log}"
        );
    }

    #[test]
    fn an_os_message_at_the_multibyte_cap_boundary_clamps_whole_code_points() {
        // T-742 (D-669) rule-4 oracle: the clamp counts CODE POINTS, not
        // bytes and never splits a character. A 1024-code-point value of
        // the 3-byte `中` rides whole with no marker (off-by-one
        // control); 1025 of them keep exactly 1024 whole characters and
        // name the single code point left over. A byte-based clamp
        // would either panic or split `中` and redden the literal.
        let at_cap = "中".repeat(1024);
        let at_cap_error = crate::errors::d037_fallback("TestKind", &at_cap);
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&at_cap_error);
        });
        drop(guard);
        let log = read_log_file(&root);
        assert!(
            log.contains(&format!("os_message=Some(\"{at_cap}\")")),
            "exactly 1024 code points ride whole with no marker, got: {log}"
        );
        assert!(
            !log.contains("more code points"),
            "the at-cap control must show no cut marker, got: {log}"
        );

        let over_cap = "中".repeat(1025);
        let over_cap_error = crate::errors::d037_fallback("TestKind", &over_cap);
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&over_cap_error);
        });
        drop(guard);
        let log = read_log_file(&root);
        assert!(
            log.contains(&format!(
                "os_message=Some(\"{at_cap} (+1 more code points)\")"
            )),
            "1025 three-byte code points must keep 1024 whole characters plus \
             the exact marker, got: {log}"
        );
    }

    #[test]
    fn an_os_message_with_a_newline_logs_one_line() {
        // T-742 (D-669) rule-4 oracle: the §10 line's os_message field
        // keeps its `?Option<&str>` Debug spelling, which quotes and
        // escapes control characters — a raw newline/carriage return in
        // the message stays inside one log line and renders as the
        // two-character escapes. The line count is the independent
        // oracle; the literal escapes pin the rendering.
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let error = crate::errors::d037_fallback("TestKind", "first line\nsecond line\rthird");

        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        let lines: Vec<&str> = log.lines().filter(|line| !line.trim().is_empty()).collect();
        assert_eq!(
            lines.len(),
            1,
            "an os_message carrying raw newlines must stay one log line, got \
             {} lines: {log}",
            lines.len()
        );
        assert!(
            log.contains("os_message=Some(\"first line\\nsecond line\\rthird\")"),
            "the os_message field must keep its quoted, control-escaped \
             rendering, got: {log}"
        );
    }

    #[test]
    fn bounded_params_renders_the_map_debug_shape_below_the_cap() {
        // The rendering contract (D-632 reading 2): below the cap the
        // bounded view is the map's own Debug shape, byte-for-byte —
        // entries `", "`-joined, keys and values in the quoted escaped
        // form, `{}` for the empty map, and the `{:?}` escaping for a
        // value containing a quote. The expected strings are literals
        // (the spec of the shape), never derived from the map's own
        // Debug — the byte-level oracle for this claim is the golden
        // pin above, which compares real subscriber output.
        let mut params = BTreeMap::new();
        params.insert("path".to_owned(), "/data/library".to_owned());
        params.insert("project".to_owned(), "the \"quoted\" name".to_owned());
        assert_eq!(
            bounded_params(&params),
            "{\"path\": \"/data/library\", \"project\": \"the \\\"quoted\\\" name\"}"
        );
        assert_eq!(bounded_params(&BTreeMap::new()), "{}");
    }

    #[test]
    fn bounded_params_keeps_an_at_cap_value_whole_and_clamps_code_points() {
        // The boundary and the unit (D-632 reading 1): exactly 1024
        // code points ride whole — the off-by-one control that passes
        // before and after any clamp fix by design, its oracle the
        // ABSENCE of the cut marker (a cap of 1023 would append
        // `(+1 more code point)` and redden this) — and the cut
        // counts CODE POINTS, not bytes: a byte-based clamp of a
        // 3-byte-per-character value would split a character and
        // redden the expected form here (the D-622 multibyte-tail
        // trick; the remaining count is an independent literal).
        let at_cap: String = "b".repeat(1024);
        let mut params = BTreeMap::new();
        params.insert("value".to_owned(), at_cap);
        let rendered = bounded_params(&params);
        assert_eq!(
            rendered,
            format!("{{\"value\": \"{}\"}}", "b".repeat(1024)),
            "exactly 1024 code points ride whole: no cut, no marker"
        );
        assert!(
            !rendered.contains("more code point"),
            "the at-cap control must show no marker, got: {rendered}"
        );

        // 1024 code points of a genuinely 3-byte UTF-8 character plus
        // one more: the cut keeps exactly 1024 whole characters
        // (3072 bytes of the 3075-byte input) and names the single
        // code point left over — in the house marker's fixed plural
        // form (`clamp_code_points` always spells `code points`,
        // never a singular for 1; pinned here deliberately, the
        // marker is part of the format). `中` (U+4E2D) is 3 bytes in
        // UTF-8, so a byte-based clamp at 1024 bytes would split a
        // character mid-sequence and redden the expected form here
        // (the D-622 multibyte-tail trick; the round-1 P3-T1 fix —
        // the first spelling used `é`, which is only 2 bytes and
        // lands its 1024-byte cut exactly on a boundary).
        let multibyte: String = "中".repeat(1025);
        let mut wide = BTreeMap::new();
        wide.insert("value".to_owned(), multibyte);
        let expected_inner: String = "中".repeat(1024);
        assert_eq!(
            bounded_params(&wide),
            format!("{{\"value\": \"{expected_inner} (+1 more code points)\"}}")
        );
    }

    #[test]
    fn bounded_params_clamps_the_key_too() {
        // Defense in depth (D-632 reading 3, the D-553 round-1 P1-1
        // posture): the KEY rides the same clamp — no exemption list
        // of schema words. A hostile or drifted producer inserting an
        // over-cap key gets the bounded form, not the whole key.
        let over_cap_key: String = "k".repeat(1100);
        let mut params = BTreeMap::new();
        params.insert(over_cap_key, "v".to_owned());
        let kept: String = "k".repeat(1024);
        assert_eq!(
            bounded_params(&params),
            format!("{{\"{kept} (+76 more code points)\": \"v\"}}")
        );
    }

    #[test]
    fn a_failed_app_info_command_logs_its_code_and_diagnostic() {
        // The `app_info` command's §10 line (T-031), in the same payload
        // shape: the only reachable failure is the missing `DataRoot`
        // bug-state, so the test drives exactly that shape — the
        // fallback code and the `DataRootMissing` diagnostic the
        // command builds for it.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut missing = AppError::new(crate::errors::ErrorCode::DbLocked);
        missing.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("DataRootMissing".to_owned()),
            os_message: Some("the data directory was not resolved at startup".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            app_info_failed(&missing);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("DataRootMissing"),
            "the line must carry its code and diagnostic, got: {log}"
        );
        assert!(
            log.contains("the app_info command failed"),
            "the line must say what failed, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_recovered_poison_logs_its_class_label_and_the_recovery() {
        // The one poison policy's line (T-633, D-628): the
        // recovery itself is the event — the class label the
        // recovering site passed and the recovery sentence, at
        // WARN with the `eunomia::state` target (round-1 P3-2:
        // the needle carries the level and the target, so an
        // error-level emission or a target drift reddens it — the
        // level filter here only bounds what reaches the file).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            mutex_poison_recovered("DbConnection");
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(
                " WARN eunomia::state: a mutex was poisoned by an earlier \
                 panic; recovered its guard lock=\"DbConnection\""
            ),
            "the line must be the policy's own: WARN at eunomia::state, \
             the recovery sentence, and the recovering site's class label, \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_failed_update_check_logs_its_code_effect_and_action() {
        // The update check's §10 line (T-134): a no-network check
        // failure is the E_UPDATE_FAILED row's own situation ("No
        // network …" → "Update not installed; work continues" →
        // "Retry later"), so the test drives the exact envelope the
        // updater seam builds for a plugin transport error — the
        // code, empty params, and the plugin's diagnostic in details.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut failed = AppError::new(crate::errors::ErrorCode::UpdateFailed);
        failed.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("UpdaterError".to_owned()),
            os_message: Some("error sending request for url (loopback)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            update_check_failed(&failed);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_UPDATE_FAILED\""),
            "the line must carry the code literal, got: {log}"
        );
        assert!(
            log.contains("UpdaterError") && log.contains("error sending request"),
            "the line must carry the plugin's diagnostic from details, got: {log}"
        );
        assert!(
            log.contains("work continues") && log.contains("retry later"),
            "the line must name the §10 row's effect and user action, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_failed_update_cancel_logs_its_wiring_code_and_diagnostic() {
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut failed = AppError::new(crate::errors::ErrorCode::DbLocked);
        failed.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("UpdateCancelSlotMissing".to_owned()),
            os_message: Some("the update cancel slot was not managed at startup".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            update_cancel_failed(&failed);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("UpdateCancelSlotMissing"),
            "the cancel line must carry its wiring code and class, got: {log}"
        );
        assert!(
            log.contains("the update cancellation command failed")
                && log.contains("no check was cancelled"),
            "the cancel line must name the operation and its exact effect, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_failed_update_status_logs_its_wiring_code_and_diagnostic() {
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut failed = AppError::new(crate::errors::ErrorCode::DbLocked);
        failed.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("UpdateStartupStateMissing".to_owned()),
            os_message: Some("the update startup status was not managed at startup".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            update_status_failed(&failed);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("UpdateStartupStateMissing"),
            "the status line must carry its wiring code and class, got: {log}"
        );
        assert!(
            log.contains("the update startup-status command failed")
                && log.contains("the verdict is unavailable"),
            "the status line must name the read and its exact effect, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn a_failed_update_install_logs_its_code_effect_and_action() {
        // T-135's §10 line: a signature failure is the row's own
        // situation, and the command's single facade edge must preserve
        // the code, class diagnostic, effect and retry action.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut failed = AppError::new(crate::errors::ErrorCode::UpdateFailed);
        failed.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("UpdaterError".to_owned()),
            os_message: Some("the signature verification failed".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            update_install_failed(&failed);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_UPDATE_FAILED\""),
            "the line must carry the code literal, got: {log}"
        );
        assert!(
            log.contains("UpdaterError") && log.contains("signature verification failed"),
            "the line must carry the plugin's class diagnostic, got: {log}"
        );
        assert!(
            log.contains("the update install failed")
                && log.contains("work continues")
                && log.contains("retry later"),
            "the line must name the operation, §10 effect and user action, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_backup_save_failure_line_carries_the_code_and_payload() {
        // The export command's §10 edge (T-353, BKP-012): a gone copy
        // (E_RESTORE_SOURCE_MISSING, the record's status in params)
        // reaches the log line with its code literal — the
        // `dialog_pick_folder_failed` pin shape. A successful export
        // logs nothing (no tracing call exists on the success path).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut gone = AppError::new(crate::errors::ErrorCode::RestoreSourceMissing);
        gone.params.insert("status".to_owned(), "pruned".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            backup_save_failed(&gone);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_RESTORE_SOURCE_MISSING\""),
            "the line must carry its code literal, got: {log}"
        );
        assert!(
            log.contains("exporting a stored backup copy failed"),
            "the line must say what failed, got: {log}"
        );
        assert!(
            log.contains("pruned"),
            "the record's status travels on the line (BKP-012: naming the \
             record's status), got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_dialog_failure_line_carries_the_code_and_payload() {
        // The picker command's §10 edge: a vanish-race failure
        // (E_PROJECT_UNAVAILABLE, the picked path in params, the OS
        // refusal in details) reaches the log line with its code
        // literal — the `app_info_failed` pin shape, applied to the
        // T-073 command. A successful pick logs nothing; that half is
        // structural (no tracing call exists on the success path).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut vanished = AppError::new(crate::errors::ErrorCode::ProjectUnavailable);
        vanished
            .params
            .insert("path".to_owned(), "/repos/gone".to_owned());
        let vanished = vanished.with_os_error(&std::io::Error::from_raw_os_error(2));

        tracing::subscriber::with_default(subscriber, || {
            dialog_pick_folder_failed(&vanished);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_PROJECT_UNAVAILABLE\""),
            "the line must carry its code literal, got: {log}"
        );
        assert!(
            log.contains("the folder picker command failed"),
            "the line must say what failed, got: {log}"
        );
        assert!(
            log.contains("/repos/gone") && log.contains("os_code=Some(2)"),
            "the params and the OS refusal travel on the line (SEC-008: paths may), got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_add_failure_line_carries_the_code_and_payload() {
        // The add command's §10 edge (T-074): a rejected add — here
        // §10's `E_NOT_A_REPO` with the picked path in params —
        // reaches the log line with its code literal, in the
        // `dialog_pick_folder_failed` shape. The three typed non-add
        // outcomes (offer, duplicate, archive offer) log nothing;
        // that half is structural (no tracing call exists on those
        // paths — they return `Ok` before the logging edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut not_a_repo = AppError::new(crate::errors::ErrorCode::NotARepo);
        not_a_repo
            .params
            .insert("path".to_owned(), "/repos/plain".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            project_add_failed(&not_a_repo);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_NOT_A_REPO\""),
            "the line must carry its code literal, got: {log}"
        );
        assert!(
            log.contains("adding a project by hand failed"),
            "the line must say what failed, got: {log}"
        );
        assert!(
            log.contains("/repos/plain") && log.contains("os_code=None"),
            "the params travel on the line and no OS fact is invented, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_scan_commit_failure_line_carries_the_code_and_payload() {
        // The scan commit's §10 edge (T-077), in the
        // `project_add_failed` pin shape: the commit's own rejection
        // — a path no completed scan reported (`E_VALIDATION` naming
        // the path field, the SEC-003 reason) — and a folder that
        // vanished since the scan (`E_PROJECT_UNAVAILABLE` with the
        // path in params and the OS refusal in details) both reach the
        // log line with their code literals. The typed outcomes and
        // the empty selection log nothing; that half is structural (no
        // tracing call exists on those paths — they return `Ok`
        // before the logging edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut unreported = AppError::new(crate::errors::ErrorCode::Validation);
        unreported
            .params
            .insert("field".to_owned(), "path".to_owned());
        unreported
            .params
            .insert("value".to_owned(), "/repos/never-scanned".to_owned());
        unreported.params.insert(
            "reason".to_owned(),
            "must be a repository the last completed scan reported (SEC-003)".to_owned(),
        );
        let mut vanished = AppError::new(crate::errors::ErrorCode::ProjectUnavailable);
        vanished
            .params
            .insert("path".to_owned(), "/repos/gone".to_owned());
        let vanished = vanished.with_os_error(&std::io::Error::from_raw_os_error(2));

        tracing::subscriber::with_default(subscriber, || {
            scan_commit_failed(&unreported);
            scan_commit_failed(&vanished);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_VALIDATION\"")
                && log.contains("/repos/never-scanned")
                && log.contains("SEC-003"),
            "the SEC-003 rejection's line carries its code, the path and the reason, got: {log}"
        );
        assert!(
            log.contains("code=\"E_PROJECT_UNAVAILABLE\"")
                && log.contains("/repos/gone")
                && log.contains("os_code=Some(2)"),
            "the vanished folder's line carries its code, the path and the OS refusal, got: {log}"
        );
        assert_eq!(
            log.matches("adding the selected scanned repositories failed")
                .count(),
            2,
            "each failure says what failed, exactly once per call, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_scan_commit_probe_degradation_line_carries_the_join_facts() {
        // The probe's degraded half (T-344/D-196): a join failure of
        // the post-commit probe maps through
        // `join_failure_to_app_error` and reaches this warn line with
        // the mapped OS kind — a REAL panicking blocking task's join
        // error, the same vector the probe mapping unit test feeds
        // `probe_verdicts`. Warn level: the commit succeeded; the
        // subscriber at INFO still captures the warn line.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let join_error = tauri::async_runtime::block_on(async {
            tauri::async_runtime::spawn_blocking(|| -> () {
                panic!("the probe task panicked");
            })
            .await
            .expect_err("a panicked task's join fails")
        });
        let degraded = crate::db::join_failure_to_app_error(join_error);

        tracing::subscriber::with_default(subscriber, || {
            scan_commit_probe_degraded(&degraded);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("the committed scan selection's write-access probe did not run")
                && log.contains("os_kind=Some("),
            "the degraded line carries its message and the mapped join kind, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_scan_start_failure_line_carries_the_code_and_payload() {
        // The scan start's §10 edge (T-076), in the
        // `scan_commit_failure` pin shape: the reachable-from-a-unit
        // class is the SYS-005 second-start refusal — built through
        // the command's OWN builder, so the vector cannot drift from
        // production — and the line carries its code literal, the
        // (empty) params map, the command's message, and no invented
        // OS fact. The subscriber filters at ERROR, so the level is
        // pinned too: a `warn!`/`info!` escalation leaves this file
        // empty and the test red. A *successful* start logs nothing:
        // that half is structural (no tracing call exists on the Ok
        // path).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let busy = crate::app_support::sync_running_refusal();

        tracing::subscriber::with_default(subscriber, || {
            scan_start_failed(&busy);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_SYNC_RUNNING\"")
                && log.contains("params={}")
                && log.contains("running a repository scan failed"),
            "the refusal's line carries its code literal, its params and the command's message, \
             got: {log}"
        );
        assert!(
            log.contains("os_code=None"),
            "no OS fact is invented for a typed refusal, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_scan_cancelled_line_is_info_with_the_folder_count() {
        // The stop's own decision line (T-076, ERR-002): `info` — a
        // decision, not a failure — carrying the count of folders the
        // walk had decided by then. The count is the triage fact and
        // must survive verbatim; the line is committed to the count
        // ALONE (the facade's own class-only doc, the D-032 posture):
        // no path field under any spelling, no path separator — the
        // pin covers both separators and the `path=` field name, so a
        // leaked path fails it on any platform. The subscriber sits at
        // INFO, so the padded level is on the line and an escalation
        // to `warn!`/`error!` (the doc's deliberate choice) fails it.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            scan_cancelled(7);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" INFO ")
                && log.contains("the repository scan was cancelled; nothing was saved")
                && log.contains("checked=7"),
            "the cancelled line is INFO and carries the count and the decision's message, \
             got: {log}"
        );
        assert!(
            !log.contains("path=") && !log.contains('/') && !log.contains('\\'),
            "no path rides the cancelled line in any spelling (the facade's class-only doc), \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_scan_progress_emit_degradation_line_carries_the_error_display() {
        // The emit half's warn (T-076): a refused `scan://progress`
        // emission is a missed UI update, not lost state — the answer
        // carries the terminal state — and the line is the error's own
        // Display form, whole (it carries no user paths). The vector is
        // a real `tauri::Error` value; `main` is the app's real webview
        // label, a fixed test literal. The subscriber sits at WARN,
        // matching the `file_watch_emit_failed` sibling, so the level
        // is pinned: the doc's "warn, not error" is deliberate, and a
        // `warn!`→`error!` escalation renders ` ERROR `, never
        // ` WARN `.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");
        let error = tauri::Error::WindowLabelAlreadyExists("main".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            scan_progress_emit_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains("emitting a scan progress event failed; the scan continues")
                && log.contains("a window with label `main` already exists"),
            "the degraded line is WARN and carries its message and the error's Display form, \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_sync_progress_emit_degradation_line_carries_the_error_display() {
        // The sync twin of the scan edge's pin (T-119, D-202): a
        // refused `sync://progress` emission is a missed UI update,
        // not lost state — the run's ANSWER carries the terminal
        // state — the line is WARN on purpose, and the tauri error's
        // Display form is the whole payload (no user paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");
        let error = tauri::Error::WindowLabelAlreadyExists("main".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            sync_progress_emit_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains("emitting a sync progress event failed; the run continues")
                && log.contains("a window with label `main` already exists"),
            "the degraded line is WARN and carries its message and the error's Display form, \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_close_confirmation_emit_degradation_line_carries_the_error_display() {
        // The close twin (T-123, D-219 point 2): a refused
        // `sync://close-confirmation` ask is a missed UI update, not
        // lost state — the close stays PREVENTED (a sync runs), the
        // window stays open, and the user's retry re-asks. WARN on
        // purpose, the tauri error's Display form whole (no user
        // paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");
        let error = tauri::Error::WindowLabelAlreadyExists("main".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            sync_close_confirmation_emit_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains(
                    "emitting the sync close-confirmation ask failed; the close stays prevented"
                )
                && log.contains("a window with label `main` already exists"),
            "the degraded line is WARN and carries its message and the error's Display form, \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_sync_confirm_exit_failure_line_carries_the_code_and_diagnostic() {
        // The confirm command's §10 edge (T-123), in the cancel
        // command's shape: the one reachable class is the honest
        // missing-state fallback of the managed close state
        // (E_DB_LOCKED with the `SyncCloseStateMissing` diagnostic —
        // an uninitialized-app bug; the command owns no database
        // access, so no store refusal can reach the wire through
        // it). Every ANSWER the command gives is a state or the exit
        // itself, and logs nothing — those halves are structural (no
        // tracing call exists on the answer paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            let error = sync_confirm_exit_missing_state_for_tests();
            sync_confirm_exit_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" ERROR ")
                && log.contains("confirming the sync close exit failed")
                && log.contains("E_DB_LOCKED")
                && log.contains("SyncCloseStateMissing"),
            "the failure line is ERROR and carries its message, the §10 code and the \
             class-only diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_confirm_exit_wait_expiry_line_is_a_warn_with_the_budget() {
        // T-605 (D-219 point 5's clarified reading): the budget expiry
        // is the confirmed exit landing with a degraded wait — WARN,
        // not ERROR (the exit is the user's confirmed intent; the
        // mid-write death arm is §9.4's own recovery machinery, whose
        // corpse line `sync_runs_interrupted` records separately), the
        // budget's milliseconds the whole payload (class-only: a
        // number, never user content or paths). The value driven here
        // is the test's OWN, not the production constant: the
        // assertion proves the field is the PASSED budget, so a
        // hard-coded implementation constant cannot fake the pin.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            sync_confirm_exit_wait_expired(Duration::from_secs(9));
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains(
                    "the confirmed exit's write wait exceeded its budget; the exit \
                     stops waiting and proceeds"
                )
                && log.contains("budget_ms=9000"),
            "the expiry line is WARN and carries its message and the passed budget in \
             milliseconds, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_availability_probe_timeout_line_is_a_warn_with_count_and_budget() {
        // T-606 (D-576): the budget expiry is a degraded PASS, not a
        // failed one — every project answered, the event was emitted —
        // so WARN, not ERROR (the `availability_check_failed` shape is
        // a different world), and the payload is class-only: the
        // expired count and the budget's milliseconds, numbers never
        // user content (rule 8). The values driven here are the
        // test's OWN, not the production constant: the pin proves the
        // fields are the PASSED ones, so hard-coded values cannot
        // fake it (the D-575 expiry-pin precedent).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            availability_probe_timed_out(3, Duration::from_secs(9));
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains(" WARN ")
                && log.contains(
                    "project-folder probes exceeded the budget; the projects are \
                     reported unavailable (probe_timed_out)"
                )
                && log.contains("count=3")
                && log.contains("budget_ms=9000"),
            "the timeout line is WARN and carries its message, the passed count \
             and the passed budget in milliseconds, got: {log}"
        );
        drop(temp);
    }

    /// The missing-state fallback the confirm command's failure pin
    /// drives (the `sync::close::sync_confirm_exit` shape, built here
    /// so the logging suite stays independent of the command module's
    /// internals).
    fn sync_confirm_exit_missing_state_for_tests() -> crate::errors::AppError {
        let mut error = crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
        error.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("SyncCloseStateMissing".to_owned()),
            os_message: Some("the sync close state was not managed at startup".to_owned()),
        });
        error
    }

    #[test]
    fn the_sync_cancel_failure_line_carries_the_code_and_diagnostic() {
        // The cancel command's §10 edge (T-120), in the restore pin's
        // shape: the one reachable class is the honest missing-state
        // fallback of the managed slot (E_DB_LOCKED with the
        // `SyncCancelSlotMissing` diagnostic — an uninitialized-app
        // bug; the command owns no database access, so no store
        // refusal can reach the wire through it). Every ANSWER the
        // command gives is a state, never a failure, and logs
        // nothing — those halves are structural (no tracing call
        // exists on the answer paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut slot_missing = AppError::new(crate::errors::ErrorCode::DbLocked);
        slot_missing.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("SyncCancelSlotMissing".to_owned()),
            os_message: Some("the sync cancel slot was not managed at startup".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            sync_cancel_failed(&slot_missing);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("cancelling the running sync failed")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"SyncCancelSlotMissing\")"),
            "the fallback line carries its code literal and the missing-state diagnostic, \
             got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_sync_read_failure_lines_carry_the_code_and_diagnostic() {
        // The two read commands' §10 edges (T-121), in the
        // `projects_list_failed` pin shape: the reachable class is the
        // honest `NoDatabase` fallback (recovery mode — the sync panel
        // has no data to serve there, and the answer is the refusal,
        // not a pretend-empty status). Both ANSWERS (`SyncStatus`
        // facts, `noRuns`/`completed`) are states and log nothing —
        // that half is structural (no tracing call exists on the
        // answer paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            sync_status_failed(&no_database);
            sync_last_result_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("reading the sync status failed")
                && log.contains("reading the last sync result failed")
                && log.matches("code=\"E_DB_LOCKED\"").count() == 2
                && log.matches("os_kind=Some(\"NoDatabase\")").count() == 2,
            "both read edges carry their own message, the code literal and the \
             recovery-mode diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_exclusion_failure_lines_carry_the_code_and_payload() {
        // The two exclusion commands' §10 edges (T-078), in the
        // `project_add_failed` pin shape — the round-2 review's ask:
        // the list's reachable class is the corrupt-cell fallback
        // (E_DB_LOCKED with the `ProjectsCorrupt` diagnostic), the
        // remove's is the typed unknown-id refusal (E_VALIDATION with
        // the field/value/reason params). A successful remove is the
        // journal entry itself and a successful read logs nothing;
        // both halves are structural (no tracing call exists on those
        // paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut corrupt = AppError::new(crate::errors::ErrorCode::DbLocked);
        corrupt.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("ProjectsCorrupt".to_owned()),
            os_message: Some("a stored reason cell is outside its vocabulary".to_owned()),
        });
        let mut unknown_id = AppError::new(crate::errors::ErrorCode::Validation);
        unknown_id
            .params
            .insert("field".to_owned(), "id".to_owned());
        unknown_id.params.insert(
            "value".to_owned(),
            "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned(),
        );
        unknown_id
            .params
            .insert("reason".to_owned(), "no exclusion with this id".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            exclusions_list_failed(&corrupt);
            exclusion_remove_failed(&unknown_id);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("listing the excluded paths failed")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"ProjectsCorrupt\")"),
            "the list edge carries its code literal and the corrupt-cell diagnostic, got: {log}"
        );
        assert!(
            log.contains("removing a path exclusion failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("no exclusion with this id"),
            "the remove edge carries its code literal and the refusal's reason, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_projects_reorder_failure_line_carries_the_code_and_payload() {
        // The reorder command's §10 edge (T-080), in the exclusion pin
        // shape (the round-1 review's ask): the reachable classes are
        // the typed refusal of a stale list (E_VALIDATION with the
        // field/value/reason params) and the corrupt-cell fallback of
        // the command's own `list(All)` read (E_DB_LOCKED with the
        // `ProjectsCorrupt` diagnostic). A successful reorder is the
        // journal entry itself and the verified no-op writes nothing —
        // both halves structural (no tracing call exists on those
        // paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut stale_list = AppError::new(crate::errors::ErrorCode::Validation);
        stale_list
            .params
            .insert("field".to_owned(), "ordered_ids".to_owned());
        stale_list.params.insert(
            "value".to_owned(),
            "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned(),
        );
        stale_list.params.insert(
            "reason".to_owned(),
            "the list must name every active project exactly once: 1 not an active project, \
             0 missing, 0 repeated"
                .to_owned(),
        );
        let mut corrupt = AppError::new(crate::errors::ErrorCode::DbLocked);
        corrupt.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("ProjectsCorrupt".to_owned()),
            os_message: Some("a stored state cell is outside its vocabulary".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            projects_reorder_failed(&stale_list);
            projects_reorder_failed(&corrupt);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("saving the new project order failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("ordered_ids"),
            "the refusal line carries its code literal and the field, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"ProjectsCorrupt\")"),
            "the corrupt-cell line carries the fallback code and diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_projects_list_failure_line_carries_the_code_and_payload() {
        // The list command's §10 edge (T-244, the D-096 follow-up), in
        // the reorder pin shape: the reachable classes are the honest
        // no-database fallback of recovery mode (the `NoDatabase`
        // diagnostic) and the store fallback of a corrupt projects
        // cell surfaced by the widened read (the `ProjectsCorrupt`
        // diagnostic) — both fixed by the T-072 IPC pins this test
        // mirrors; the SQL classes and the blocking-pool join failure
        // travel the same one-line shape. A successful read logs
        // nothing; that half is structural (no tracing call exists on
        // that path — the command returns before the edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });
        let mut corrupt = AppError::new(crate::errors::ErrorCode::DbLocked);
        corrupt.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("ProjectsCorrupt".to_owned()),
            os_message: Some("a stored state cell is outside its vocabulary".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            projects_list_failed(&no_database);
            projects_list_failed(&corrupt);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("listing the projects failed")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"NoDatabase\")")
                && log.contains("os_message=Some(\"no database is running (recovery mode?)\")")
                && log.contains("os_code=None"),
            "the recovery-mode line carries its code literal and the \
             no-database diagnostic, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"ProjectsCorrupt\")")
                && log
                    .contains("os_message=Some(\"a stored state cell is outside its vocabulary\")"),
            "the corrupt-cell line carries the corrupt-cell diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_backup_failed_envelope_logs_class_only_never_the_name() {
        // D-553 (the D-132/D-190 reconciliation, red-first): the
        // `E_BACKUP_FAILED` envelope is the ONE wire answer the spec
        // demands carry the project NAME (UI-011, D-132's recorded
        // exception), and D-190 makes that same name stored user
        // text — so the file-log view of exactly that code keeps the
        // code, the OS facts and the source path (a real path, the
        // log vocabulary SEC-008 permits) and omits the `project`
        // param and the composed `os_message` (which embeds the name
        // and the slug-bearing §5.5 folder path). Every other code's
        // envelope logs unchanged.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");

        // The envelope `backup_failed_envelope` builds, verbatim in
        // shape: the name on the wire params, the composed line in
        // the collapsed-details message.
        let name = "Sensitive Project Name";
        let composed = format!(
            "project {name}: backing up /repo/AGENTS.md into \
             /data/backups/0193__sensitive-project-name failed: the copy \
             could not be made. Fix the cause and run the sync again."
        );
        let mut envelope = AppError::new(crate::errors::ErrorCode::BackupFailed);
        envelope
            .params
            .insert("project".to_owned(), name.to_owned());
        envelope
            .params
            .insert("path".to_owned(), "/repo/AGENTS.md".to_owned());
        envelope.details = Some(crate::errors::ErrorDetails {
            os_code: Some(13),
            os_kind: Some("CopyFailed".to_owned()),
            os_message: Some(composed),
        });

        tracing::subscriber::with_default(subscriber, || {
            sync_run_failed(&envelope);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("code=\"E_BACKUP_FAILED\"")
                && log.contains("os_code=Some(13)")
                && log.contains("os_kind=Some(\"CopyFailed\")")
                && log.contains("/repo/AGENTS.md"),
            "the line keeps the code, the OS facts and the real source \
             path, got: {log}"
        );
        assert!(
            !log.contains(name),
            "the project NAME (stored user text, D-190) stays off the log \
             line while riding the wire envelope (D-132), got: {log}"
        );
        assert!(
            !log.contains("sensitive-project-name") && !log.contains("Fix the cause"),
            "neither the slug-bearing folder path nor the composed \
             os_message reaches the log, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_build_preview_failure_line_carries_the_code_and_payload() {
        // The preview read's §10 edge (T-358), in the
        // `projects_list` pin shape: the reachable classes are the
        // typed refusal of a stale screen's id (E_VALIDATION naming
        // `project_id` — the `project_update` envelope) and the
        // honest no-database fallback (E_DB_LOCKED with the
        // `NoDatabase` diagnostic). A successful read logs nothing;
        // that half is structural (no tracing call exists on the
        // answer path — the command returns before the edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let refusal = crate::app_support::rejected_field(
            "project_id",
            "stale-id",
            "no active project has this id",
        );
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_build_preview_failed(&refusal);
            project_build_preview_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("building the project preview failed")
                && log.matches("code=\"E_VALIDATION\"").count() == 1
                && log.contains("\"field\": \"project_id\"")
                && log.contains("\"value\": \"stale-id\"")
                && log.contains("\"reason\": \"no active project has this id\"")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"NoDatabase\")"),
            "both preview read edges carry their own message, the code \
             literal and their params, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_target_path_failure_line_carries_the_code_and_payload() {
        // The path read's §10 edge (T-407), in the preview pin's
        // shape: the reachable classes are the typed refusal of a
        // stale screen's id (E_VALIDATION naming `project_id` — the
        // `project_build_preview` envelope) and the honest
        // no-database fallback (E_DB_LOCKED with the `NoDatabase`
        // diagnostic). A successful read logs nothing; that half is
        // structural (no tracing call exists on the answer path — the
        // command returns before the edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let refusal = crate::app_support::rejected_field(
            "project_id",
            "stale-id",
            "no active project has this id",
        );
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_target_path_failed(&refusal);
            project_target_path_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("reading the project target path failed")
                && log.matches("code=\"E_VALIDATION\"").count() == 1
                && log.contains("\"field\": \"project_id\"")
                && log.contains("\"value\": \"stale-id\"")
                && log.contains("\"reason\": \"no active project has this id\"")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"NoDatabase\")"),
            "both path-read edges carry their own message, the code \
             literal and their params, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_get_failure_line_carries_the_code_and_payload() {
        // The prefill read's §10 edge (T-418), in the preview pin's
        // shape: the two classes this pin drives are the typed
        // refusal of an id no row matches (E_VALIDATION naming
        // `project_id` — the D-293 reading-4 envelope, unqualified:
        // this read serves archived rows AS STORED, so the reason
        // names no ACTIVE clause) and the honest no-database
        // fallback (E_DB_LOCKED with the `NoDatabase` diagnostic);
        // the classified store errors travel the same one-line
        // shape. A successful read logs nothing; that half is
        // structural (no tracing call exists on the answer path —
        // the command returns before the edge).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let refusal =
            crate::app_support::rejected_field("project_id", "stale-id", "no project has this id");
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_get_failed(&refusal);
            project_get_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("eunomia::projects")
                && log.contains("reading the project failed")
                && log.matches("code=\"E_VALIDATION\"").count() == 1
                && log.contains("\"field\": \"project_id\"")
                && log.contains("\"value\": \"stale-id\"")
                && log.contains("\"reason\": \"no project has this id\"")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_code=None")
                && log.contains("os_kind=Some(\"NoDatabase\")")
                && log.contains("os_message=Some(\"no database is running (recovery mode?)\")"),
            "both prefill-read edges carry their own message, the code \
             literal and their params, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_restore_failure_line_carries_the_code_and_payload() {
        // The restore command's §10 edge (T-109), in the reorder pin
        // shape (round 1's P3-5 — the facet gets its own pin, the
        // shape was never in doubt): the reachable classes are the
        // typed refusal of a stale screen's id (E_VALIDATION with the
        // field/value/reason params) and the honest no-database
        // fallback (E_DB_LOCKED with the `NoDatabase` diagnostic). A
        // successful restore is the journal entry itself and the
        // converging re-send writes nothing — both halves structural
        // (no tracing call exists on those paths), and the
        // never-fatal watch-refresh refusal warns through
        // `file_watch_mutation_refresh_degraded`, never this line.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut stale_id = AppError::new(crate::errors::ErrorCode::Validation);
        stale_id
            .params
            .insert("field".to_owned(), "project_id".to_owned());
        stale_id
            .params
            .insert("value".to_owned(), "no-such-row".to_owned());
        stale_id
            .params
            .insert("reason".to_owned(), "no project has this id".to_owned());
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_restore_failed(&stale_id);
            project_restore_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("restoring a project failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("project_id")
                && log.contains("no project has this id"),
            "the refusal line carries its code literal and the field, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("os_kind=Some(\"NoDatabase\")"),
            "the recovery-mode line carries the fallback code and diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_relink_failure_line_carries_the_code_and_payload() {
        // The relink command's §10 edge (T-110), in the restore pin's
        // shape: the reachable classes are the typed refusals of a
        // stale screen's id and of a DB-015 key collision (E_VALIDATION
        // with the field/value/reason params; the archived collision
        // arm carries `existing_project_id`) and the honest
        // no-database fallback (E_DB_LOCKED with the `NoDatabase`
        // diagnostic). A successful relink is the journal entry itself
        // and the converging re-send writes nothing — both halves
        // structural (no tracing call exists on those paths), and the
        // never-fatal watch-refresh refusal warns through
        // `file_watch_mutation_refresh_degraded`, never this line.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut stale_id = AppError::new(crate::errors::ErrorCode::Validation);
        stale_id
            .params
            .insert("field".to_owned(), "project_id".to_owned());
        stale_id
            .params
            .insert("value".to_owned(), "no-such-row".to_owned());
        stale_id.params.insert(
            "reason".to_owned(),
            "no active project has this id".to_owned(),
        );
        let mut collision = AppError::new(crate::errors::ErrorCode::Validation);
        collision
            .params
            .insert("field".to_owned(), "path".to_owned());
        collision
            .params
            .insert("value".to_owned(), "/repos/taken".to_owned());
        collision.params.insert(
            "reason".to_owned(),
            "an archived project already has this path (DB-015)".to_owned(),
        );
        collision
            .params
            .insert("existing_project_id".to_owned(), "0192a".to_owned());
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_relink_failed(&stale_id);
            project_relink_failed(&collision);
            project_relink_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("relinking a project failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("project_id")
                && log.contains("no active project has this id"),
            "the stale-id line carries its code literal and the field, got: {log}"
        );
        assert!(
            log.contains("existing_project_id")
                && log.contains("an archived project already has this path (DB-015)"),
            "the archived-collision line carries the offer's id param, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("os_kind=Some(\"NoDatabase\")"),
            "the recovery-mode line carries the fallback code and diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_archive_failure_line_carries_the_code_and_payload() {
        // The archive command's §10 edge (T-108), in the relink pin's
        // shape: the classes this pin exercises are the typed refusal
        // of a stale screen's id (E_VALIDATION with the field/value/
        // reason params) and the store fallback of a corrupt projects/
        // exclusions cell (E_DB_LOCKED with the `ProjectsCorrupt`
        // diagnostic); the SQL classes travel the same one-line
        // shape. A successful archive is the journal entry itself and
        // the converging re-send writes nothing — both halves
        // structural (no tracing call exists on those paths).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut stale_id = AppError::new(crate::errors::ErrorCode::Validation);
        stale_id
            .params
            .insert("field".to_owned(), "project_id".to_owned());
        stale_id
            .params
            .insert("value".to_owned(), "no-such-row".to_owned());
        stale_id
            .params
            .insert("reason".to_owned(), "no project has this id".to_owned());
        let mut corrupt = AppError::new(crate::errors::ErrorCode::DbLocked);
        corrupt.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("ProjectsCorrupt".to_owned()),
            os_message: Some("a stored state cell is outside its vocabulary".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_archive_failed(&stale_id);
            project_archive_failed(&corrupt);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("eunomia::projects")
                && log.contains("archiving a project failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("\"field\": \"project_id\"")
                && log.contains("\"value\": \"no-such-row\"")
                && log.contains("no project has this id"),
            "the refusal line carries its code literal and the field, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"ProjectsCorrupt\")")
                && log
                    .contains("os_message=Some(\"a stored state cell is outside its vocabulary\")")
                && log.matches("os_code=None").count() == 2,
            "the corrupt-cell line carries the fallback code and diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_project_update_failure_line_carries_the_code_and_payload() {
        // The update command's §10 edge (T-106), in the restore pin's
        // shape: the classes this pin exercises are the typed §6.9
        // refusal of a field the spec table rejects (the whole save is
        // refused before the database, D-201 — the color's DB-040
        // refusal here) and the honest no-database fallback (E_DB_LOCKED
        // with the `NoDatabase` diagnostic); the typed stale-screen id
        // refusal (D-201 point 4) and the SQL classes travel the same
        // one-line shape. A successful save is the journal entry
        // itself and the verified no-op writes nothing — both halves
        // structural (no tracing call of this line exists on those
        // paths), and the never-fatal watch-refresh refusal warns
        // through `file_watch_mutation_refresh_degraded`, never this
        // line.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut rejected_color = AppError::new(crate::errors::ErrorCode::Validation);
        rejected_color
            .params
            .insert("field".to_owned(), "color".to_owned());
        rejected_color
            .params
            .insert("value".to_owned(), "not-a-color".to_owned());
        rejected_color.params.insert(
            "reason".to_owned(),
            "the color is not one of the 12 palette colors (DB-040)".to_owned(),
        );
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });

        tracing::subscriber::with_default(subscriber, || {
            project_update_failed(&rejected_color);
            project_update_failed(&no_database);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("eunomia::projects")
                && log.contains("saving the project settings failed")
                && log.contains("code=\"E_VALIDATION\"")
                && log.contains("\"field\": \"color\"")
                && log.contains("\"value\": \"not-a-color\"")
                && log.contains("the color is not one of the 12 palette colors (DB-040)"),
            "the refusal line carries its code literal and the field, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("os_kind=Some(\"NoDatabase\")")
                && log.contains("os_message=Some(\"no database is running (recovery mode?)\")")
                && log.contains("os_code=None"),
            "the recovery-mode line carries the fallback code and diagnostic, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_dirty_check_failure_line_carries_the_code_and_payload() {
        // The dirty service's pass-failure edge (T-459, D-121's
        // recorded follow-up), in the project pin shape: the two
        // classes this pin drives are the honest no-database fallback
        // (E_DB_LOCKED with the `NoDatabase` diagnostic) and the
        // snapshot read's corrupt-cell arm — driven through the
        // PRODUCTION mapper (`build_snapshot_to_app_error`), so the
        // asserted spelling is the one the pass actually emits, the
        // class in `os_kind`, never the stored value (SEC-008); the
        // classified store errors travel the same one-line shape. A
        // successful pass logs nothing — an empty diff is silent by
        // contract, and that half is structural (no tracing call
        // exists on the recording path).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Error)
            .expect("building the subscriber must work");
        let mut no_database = AppError::new(crate::errors::ErrorCode::DbLocked);
        no_database.details = Some(crate::errors::ErrorDetails {
            os_code: None,
            os_kind: Some("NoDatabase".to_owned()),
            os_message: Some("no database is running (recovery mode?)".to_owned()),
        });
        let corrupt_cell = crate::store_errors::build_snapshot_to_app_error(
            eunomia_store::build_snapshot::BuildSnapshotError::Library(
                eunomia_store::library::LibraryError::Member { column: "state" },
            ),
        );

        tracing::subscriber::with_default(subscriber, || {
            dirty_check_failed(&no_database);
            dirty_check_failed(&corrupt_cell);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("eunomia::dirty:")
                && log.matches("the dirty recalculation pass failed").count() == 2
                && log.matches("code=\"E_DB_LOCKED\"").count() == 2
                // The params field is part of the line's shape even
                // where the class carries none (the store/join errors
                // are class-only, SEC-008): an empty map still renders
                // `params={}` — the field-deleting mutant must die.
                && log.matches("params={}").count() == 2
                && log.contains("os_code=None")
                && log.contains("os_kind=Some(\"NoDatabase\")")
                && log.contains("os_message=Some(\"no database is running (recovery mode?)\")")
                && log.contains("os_kind=Some(\"LibraryCorrupt\")")
                && log.contains("a stored state cell is outside its vocabulary"),
            "both driven check-failure shapes carry the message, the code \
             literal and the full OS-fact set, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn the_dirty_emit_failure_line_carries_the_error_display() {
        // The emit half's warn (T-459): a refused `state://dirty`
        // emission is a missed UI update, not lost state — the cache
        // deliberately stays stale so the next pass re-emits — and
        // the line is WARN on purpose (an `warn!`→`error!`
        // escalation renders ` ERROR `, never ` WARN `), with the
        // tauri error's Display form as the whole payload (no user
        // paths). The vector is a real `tauri::Error` value; `main`
        // is the app's real webview label, a fixed test literal.
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Warn)
            .expect("building the subscriber must work");
        let error = tauri::Error::WindowLabelAlreadyExists("main".to_owned());

        tracing::subscriber::with_default(subscriber, || {
            dirty_emit_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("eunomia::dirty:")
                && log.contains(" WARN ")
                && log.matches("emitting the dirty event failed").count() == 1
                && log.contains("a window with label `main` already exists"),
            "the degraded line is WARN, exactly once, and carries its message and the \
             error's Display form, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn data_folder_lines_carry_the_path_and_level() {
        // The opener command's two lines: a success `info` with the
        // data directory path, and a failure `error` with the mapped
        // wire payload (code + params; the opener's own text lives in
        // `details`, which the line format prints as the params debug
        // only when present — the pinned fact here is the code and
        // the path).
        let (_temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            data_folder_opened(Path::new("/data"));
            let mut error = AppError::new(crate::errors::ErrorCode::DbLocked);
            error.details = Some(crate::errors::ErrorDetails {
                os_code: None,
                os_kind: Some("OpenerError".to_owned()),
                os_message: Some("xdg-open not found".to_owned()),
            });
            data_folder_open_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("path=\"/data\"") && log.contains("data directory opened"),
            "the success line must carry the path, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("opening the data directory failed"),
            "the failure line must carry the mapped code literal, got: {log}"
        );
        assert!(
            log.contains("xdg-open not found"),
            "the failure line must carry the opener's own text from details, \
             got: {log}"
        );
    }

    #[test]
    fn retention_lines_carry_counts_and_the_failure_reason() {
        // The LOG-006 housekeeping pair (D-054): a cleanup that
        // removed something logs its counts at `info`; a failed one
        // logs at `warn` with the fallback wire shape — code literal
        // plus the storage failure's own text from `details` — and
        // neither line can carry anything but numbers and codes
        // (SEC-008: housekeeping has no paths or content to begin
        // with, and the payload shape pins that).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            db_cleanup(&eunomia_store::action_log::CleanupCounts {
                log_entries: 214,
                sync_runs: 3,
            });
            let mut error = AppError::new(crate::errors::ErrorCode::DbLocked);
            error.details = Some(crate::errors::ErrorDetails {
                os_code: None,
                os_kind: Some("StorageError".to_owned()),
                os_message: Some("invalid setting log.max_days: range".to_owned()),
            });
            db_cleanup_failed(&error);
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("log_entries=214") && log.contains("sync_runs=3"),
            "the success line must carry the removal counts, got: {log}"
        );
        assert!(
            log.contains("retention cleanup removed rows beyond the limits"),
            "the success line must say what happened, got: {log}"
        );
        assert!(
            log.contains("code=\"E_DB_LOCKED\"") && log.contains("log.max_days"),
            "the failure line must carry the code literal and the storage \
             layer's own reason, got: {log}"
        );
        assert!(
            log.contains("WARN") && log.contains("retention cleanup failed"),
            "the failure line must be a warn naming the failed cleanup, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn protective_copy_retention_lines_carry_counts_and_path_facts() {
        // The T-253 facade pair, driven the way the pass calls them:
        // the success line carries the per-kind counts, the failure
        // line the path and OS cause (SEC-008: numbers and paths — a
        // housekeeping pass has no content to begin with).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            db_backup_retention(&crate::retention::BackupRetentionCounts {
                pre_migration: 2,
                pre_recovery: 1,
            });
            let failing = root
                .join("db-backups")
                .join("pre-recovery-20261121T120000000Z.sqlite3");
            db_backup_retention_failed(
                &failing,
                &std::io::Error::new(std::io::ErrorKind::PermissionDenied, "probe"),
            );
        });
        drop(guard);

        let log = read_log_file(&root);
        assert!(
            log.contains("pre_migration=2") && log.contains("pre_recovery=1"),
            "the success line must carry the per-kind removal counts, got: {log}"
        );
        assert!(
            log.contains("protective-copy retention removed"),
            "the success line must say what happened, got: {log}"
        );
        assert!(
            log.contains("db-backups") && log.contains("probe"),
            "the failure line must carry the path and the OS cause, got: {log}"
        );
        assert!(
            log.contains("WARN") && log.contains("protective-copy retention failed"),
            "the failure line must be a warn naming the failed pass, got: {log}"
        );
        drop(temp);
    }

    #[test]
    fn building_the_appender_prunes_dated_logs_beyond_five_files() {
        // The startup half of the count cap (T-253): the prune runs
        // when the writer is built, so a directory holding seven dated
        // files must come down to the cap before today's file is
        // appended to. The prune orders by the parsed (date, part)
        // stamps — fully deterministic, unlike the crate's
        // creation-time tie-breaking — so the survivors are pinned by
        // name: the four newest seeds plus today's live file. The
        // foreign seeds (a note, a `.bak`, a leading-zero part, the
        // basic-format date) are not the writer's grammar and must
        // survive untouched (D-129's rule: a file whose age cannot be
        // established has no age to judge).
        let (temp, root) = logs_dir();
        for day in 1..=7 {
            fs::write(
                root.join(format!("eunomiasync.2020-01-0{day}.log")),
                b"an old day's log",
            )
            .expect("seeding an old dated log must work");
        }
        let foreign = [
            root.join("notes.txt"),
            root.join("eunomiasync.2026-11-22.log.bak"),
            root.join("eunomiasync.2026-11-22.01.log"),
            root.join("eunomiasync.20261122.log"),
        ];
        for path in &foreign {
            fs::write(path, b"a foreign file").expect("seeding a foreign file must work");
        }

        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!("rotation probe event");
        });
        drop(guard);

        let files = dated_log_files(&root);
        assert_eq!(
            files.len(),
            5,
            "seven seeded files plus today's must leave exactly five dated files"
        );
        let names: Vec<String> = files
            .iter()
            .map(|path| path.file_name().unwrap().to_str().unwrap().to_owned())
            .collect();
        assert!(
            names.contains(&"eunomiasync.2020-01-04.log".to_owned())
                && names.contains(&"eunomiasync.2020-01-07.log".to_owned())
                && !names.contains(&"eunomiasync.2020-01-01.log".to_owned()),
            "the newest four seeds survive, the oldest three go — the prune is \
             deterministic by name stamp, got: {names:?}"
        );
        for path in &foreign {
            assert_eq!(
                fs::read_to_string(path).expect("the foreign file must survive untouched"),
                "a foreign file",
                "a foreign name is never the prune's to judge: {}",
                path.display()
            );
        }
        let live = files
            .iter()
            .find(|path| {
                fs::read_to_string(path)
                    .map(|content| content.contains("rotation probe event"))
                    .unwrap_or(false)
            })
            .expect("the file the subscriber wrote to must be among the survivors");
        // The live file is today's, and it is the one pruning can never
        // remove: it is created after the prune, newest by construction.
        assert!(
            live.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("eunomiasync.")),
            "the live file keeps the §5.5 name shape"
        );
        drop(temp);
    }

    #[test]
    fn writing_past_ten_megabytes_rolls_into_a_same_day_part() {
        // The owner ruling's per-file half (T-255, D-129: "5 файлов ×
        // 10 МБ"): one UTC day whose volume passes 10 MB must roll into
        // a second file named `eunomiasync.<date>.2.log`, and no file
        // of the day may exceed the 10 MB cap (beyond a single line
        // that is oversized on its own). Driven end to end through the
        // production seam with the real constants — the small-cap
        // suite covers the arithmetic; this one pins that the shipped
        // cap is the ruling's ten megabytes. The 10 MB literal comes
        // from the ruling, not from the code's constant, so a drifted
        // constant fails here.
        const RULING_CAP: u64 = 10 * 1024 * 1024;
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");

        // ~1 KiB per event message; 10 MiB + 64 events of headroom
        // crosses the cap with margin for the fmt layer's own bytes.
        let line = "0123456789abcdef".repeat(64);
        tracing::subscriber::with_default(subscriber, || {
            for _ in 0..(10 * 1024 + 64) {
                tracing::info!("{line}");
            }
        });
        drop(guard);

        let parts = part_files(&root);
        let dates: Vec<&str> = parts.iter().map(|(date, _, _)| date.as_str()).collect();
        assert!(
            dates.len() >= 2 && dates.iter().all(|date| *date == dates[0]),
            "a day past 10 MB must roll into same-day parts of one date, \
             found: {parts:?}"
        );
        let first = fs::metadata(&parts[0].2).expect("part 1 must exist").len();
        assert!(
            first <= RULING_CAP,
            "part 1 must not exceed the 10 MB cap (got {} bytes)",
            first
        );
        assert!(
            first >= RULING_CAP - 1024 * 1024,
            "part 1 must have filled to near the cap before rolling \
             (got {first} bytes) — an early split means the cap is not \
             the ruling's ten megabytes"
        );
        for (_, _, path) in &parts {
            let size = fs::metadata(path).expect("every part must exist").len();
            assert!(
                size <= RULING_CAP,
                "no part may exceed the 10 MB cap: {path:?} is {size} bytes"
            );
        }
        drop(temp);
    }

    #[test]
    fn a_chatty_day_through_the_subscriber_rolls_within_a_small_cap() {
        // The small-cap twin of the ten-megabyte pin: the same
        // production seam with a tiny cap, so the roll arithmetic runs
        // many times in one test. What any reader of the directory
        // sees: same-day parts of one date, no part above the cap, the
        // earliest line in part 1 and the latest in the last part.
        let cap = 4_000u64;
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber_capped(
            &root,
            LogLevel::Info,
            crate::log_writer::MAX_LOG_FILES,
            cap,
        )
        .expect("building the subscriber must work");

        tracing::subscriber::with_default(subscriber, || {
            for i in 0..120 {
                tracing::info!("roll probe {i:04} {}", "-".repeat(64));
            }
        });
        drop(guard);

        let parts = part_files(&root);
        assert!(
            parts.len() >= 2,
            "120 events past a 4 KB cap must roll into parts, found: {parts:?}"
        );
        assert!(
            parts.len() <= 10,
            "a 4 KB cap over ~130-byte lines yields a handful of parts — a \
             writer that rotated on every write would produce ~120 (found {})",
            parts.len()
        );
        assert!(
            parts
                .iter()
                .all(|(_, _, path)| fs::metadata(path).expect("part must exist").len() <= cap),
            "no part may exceed the cap, found: {parts:?}"
        );
        assert!(
            parts.iter().all(|(date, _, _)| *date == parts[0].0),
            "all parts of one run belong to one date, found: {parts:?}"
        );
        let first = fs::read_to_string(&parts[0].2).expect("part 1 must be readable");
        let last =
            fs::read_to_string(&parts[parts.len() - 1].2).expect("the last part must be readable");
        assert!(
            first.contains("roll probe 0000") && !first.contains("roll probe 0119"),
            "part 1 carries the day's earliest lines, got: {} bytes",
            first.len()
        );
        assert!(
            last.contains("roll probe 0119"),
            "the last part carries the latest lines"
        );
        drop(temp);
    }

    #[test]
    fn building_the_appender_below_the_cap_deletes_nothing() {
        // The non-eager half: with fewer files than the cap, building
        // the appender must not remove any of them (a prune that fired
        // below its threshold would eat history the cap exists to keep).
        let (temp, root) = logs_dir();
        let survivors = [
            root.join("eunomiasync.2020-01-06.log"),
            root.join("eunomiasync.2020-01-07.log"),
        ];
        for path in &survivors {
            fs::write(path, b"an old day's log").expect("seeding an old dated log must work");
        }

        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!("quiet probe event");
        });
        drop(guard);

        for path in &survivors {
            assert!(
                path.is_file(),
                "a below-cap seed must survive: {}",
                path.display()
            );
        }
        assert_eq!(
            dated_log_files(&root).len(),
            3,
            "two seeds plus today's live file"
        );
        drop(temp);
    }
}
