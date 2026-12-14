//! The `action_log` journal's mirror into the file log (T-324, D-228) —
//! the `journal_mirror` half of the logging family the T-626 split
//! carved out of `logging.rs` (that module keeps the subscriber `init`
//! and the SEC-008 event facade; the rotation writer lives in
//! `log_writer`).
//!
//! The journal's file-log half is the
//! [`MirrorBuffer`](MirrorBuffer) + [`action_logged`] pair: a
//! journaling operation records each entry it inserts into the
//! buffer (inside the transaction), and the DB executor — the only
//! code that knows commit from rollback — flushes the buffer after
//! the commit (T-324/D-228). The buffer owns its records (the
//! entries borrow their ids from the operation's locals), and the
//! mirror policy stays here, decided at flush time. The suite's
//! thread-local `with_default` subscriber cannot observe that flush
//! (the executor emits it from the blocking-pool thread, the same
//! thread the pre-T-324 sites emitted from), and a process-global
//! subscriber cannot be installed by more than one test in a
//! same-process run — so the acceptance tests that pin the flush
//! discipline (rollback leaves no line, commit exactly one, busy
//! retry exactly one) and the sync-phase-4 end-to-end pin observe
//! the emission through the `cfg(test)` recorder in
//! [`test_support`](crate::logging::test_support), asserting per-test
//! unique ids.

#[cfg(test)]
use crate::logging::test_support;

/// One buffered journal entry reaches the file log (spec §7.7): the
/// emission half of [`MirrorBuffer::flush_committed`], which is this
/// function's only caller — since T-324/D-228 the per-entry mirror
/// call is executor-owned, fired after the entry's transaction
/// committed (the buffer's docs record why). Not every entry
/// mirrors: the policy is this function's, not the callers'. The
/// entry itself is the payload: the action code, the result
/// code, and the object/project/run IDs it carries, all already
/// curated by the store's typed [`LogEntry`] (SEC-008 — its `details`
/// is the typed enum that cannot hold instruction text, and this line
/// does not repeat even that: codes and IDs only).
///
/// **What is mirrored, and what is not.** The policy lives here, not
/// at the callers: the flush calls this once per buffered entry, and
/// this function decides.
///
/// - `error` and `warn` entries mirror regardless of visibility — a
///   degradation or failure is what the file log exists for, and a
///   `diagnostic` one has no other surface (LOG-005: "only in the
///   file log and in diagnostics").
/// - An `info` entry mirrors in two cases: `result = error` — §10's
///   "every error is written to the log" must hold even when a
///   producer forgot the documented error-level pairing — and
///   `visibility = diagnostic`, whose only two surfaces are the file
///   log and diagnostics, so not mirroring would leave the database
///   journal as the entry's single home.
/// - The one shape that does **not** mirror: `info` + `user` + a
///   non-error result. That is the "Activity" window's own data (the
///   database journal already holds it), and mirroring every such
///   entry would double the file's volume with the window's own
///   lines. The per-event facade functions write their lines
///   directly, not as mirrors of journal entries (`db_backup_daily`
///   today; `file_event` once its first producer lands — D-163).
///
/// The first production caller is `settings_set` (T-030), which
/// journals its `settings.changed` entries inside the operation's
/// transaction and buffers each one for the executor's post-commit
/// flush — the info+user+ok shape, i.e. the unmirrored one. The sync
/// pipeline (phase 4) is the warn/error producer today: each
/// `sync.project_result` row and the `sync.run_finished` summary ride
/// their outcome's level at user visibility (`project_entry_shape`),
/// so the mirror arms serve it — a skipped or failed row's warning or
/// error reaches the file log through them.
fn action_logged(entry: &eunomia_store::action_log::LogEntry<'_>) {
    // The payload block is repeated across the three level arms: the
    // tracing macro requires a constant level (its callsite caches
    // the level at compile time), and the house style is one explicit
    // macro per level — keep the three blocks identical.
    let entity = entry.entity;
    let level = mirror_level(entry);
    // The discipline suites' seam (cfg(test)): record the emission's
    // field set — see `test_support`. Compiled out in production.
    #[cfg(test)]
    if let Some(emitted_at) = level {
        test_support::note_emission(emitted_at, entry);
    }
    match level {
        None => {}
        Some(tracing::Level::ERROR) => tracing::error!(
            target: "eunomia::action_log",
            action = entry.action.as_str(),
            result = entry.result.as_str(),
            entity_type = entity.map(|e| e.kind.as_str()).unwrap_or(""),
            entity_id = entity.map(|e| e.id).unwrap_or(""),
            project_id = entry.project_id.unwrap_or(""),
            sync_run_id = entry.sync_run_id.unwrap_or(""),
            "action-log entry written (mirrored to the file log)"
        ),
        Some(tracing::Level::WARN) => tracing::warn!(
            target: "eunomia::action_log",
            action = entry.action.as_str(),
            result = entry.result.as_str(),
            entity_type = entity.map(|e| e.kind.as_str()).unwrap_or(""),
            entity_id = entity.map(|e| e.id).unwrap_or(""),
            project_id = entry.project_id.unwrap_or(""),
            sync_run_id = entry.sync_run_id.unwrap_or(""),
            "action-log entry written (mirrored to the file log)"
        ),
        // `mirror_level` only ever returns ERROR, WARN or INFO; this
        // arm is the INFO one (TRACE/DEBUG are never produced).
        Some(_) => tracing::info!(
            target: "eunomia::action_log",
            action = entry.action.as_str(),
            result = entry.result.as_str(),
            entity_type = entity.map(|e| e.kind.as_str()).unwrap_or(""),
            entity_id = entity.map(|e| e.id).unwrap_or(""),
            project_id = entry.project_id.unwrap_or(""),
            sync_run_id = entry.sync_run_id.unwrap_or(""),
            "action-log entry written (mirrored to the file log)"
        ),
    }
}

/// The tracing level an entry mirrors at, or `None` when it does not
/// — the policy half of [`action_logged`] (see there for the
/// reasoning; this is the decision table, split out for the test).
fn mirror_level(entry: &eunomia_store::action_log::LogEntry<'_>) -> Option<tracing::Level> {
    use eunomia_store::action_log::{Level, Outcome, Visibility};
    match (entry.level, entry.visibility, entry.result) {
        // Failures and degradations always mirror, at their own
        // level or better.
        (Level::Error, _, _) | (_, _, Outcome::Error) => Some(tracing::Level::ERROR),
        (Level::Warn, _, _) => Some(tracing::Level::WARN),
        // A diagnostic info entry: the file log is one of its only
        // two surfaces (LOG-005).
        (Level::Info, Visibility::Diagnostic, _) => Some(tracing::Level::INFO),
        // The Activity window's own data; not mirrored.
        (Level::Info, Visibility::User, _) => None,
    }
}

// ---- the commit-aware mirror buffer (T-324, D-228) -------------------------
//
// D-051 gave the journal its transactional semantics — a success entry
// rides the operation's own transaction (a rollback erases the claim),
// an error entry rides the next transaction that commits — but the
// MIRROR half broke the same invariant: sites called
// [`action_logged`] right after `action_log::insert` while the
// transaction was still open, so a rollback left a file-log line
// naming a row that never existed, and a busy retry duplicated lines
// (a fresh attempt re-ran the insert AND the mirror call). T-324
// closes the gap by moving the WHEN from the sites to the executor:
// an operation journals its entry and records it here, and the
// executor — the only code that knows commit from rollback — flushes
// the buffer after the transaction commits. The WHAT (the policy) is
// unchanged: `mirror_level` still decides, at flush time, exactly as
// it decided at insert time.

/// The mirror's own projection of one journal entry: the fields the
/// mirrored line carries, owned. [`LogEntry`] borrows its `&str` ids
/// from the operation's locals, which do not outlive the transaction
/// closure — the buffer must survive it, so each record copies the
/// ids once (linear in their length; ids are bounded — UUIDv7 row ids
/// and dotted settings keys — so an operation's buffer is bounded by
/// its entry count times small ids). `details` is deliberately NOT
/// carried: the mirror line never reads it (D-051 — the payload
/// stays in the database journal alone), so the projection is
/// lossless for the mirror by construction, and SEC-008 holds the
/// same way it does for the line itself: the record's strings are
/// entity/project/run ids, never content.
#[derive(Debug, Clone, PartialEq, Eq)]
struct MirrorRecord {
    /// The severity.
    level: eunomia_store::action_log::Level,
    /// Who the entry is for (LOG-005).
    visibility: eunomia_store::action_log::Visibility,
    /// What happened.
    action: eunomia_store::action_log::Action,
    /// The object it happened to, when the entry names one.
    entity: Option<(eunomia_store::action_log::EntityType, String)>,
    /// The project involved, when the entry names one.
    project_id: Option<String>,
    /// The sync run involved, when the entry names one.
    sync_run_id: Option<String>,
    /// The operation's outcome.
    result: eunomia_store::action_log::Outcome,
}

impl MirrorRecord {
    /// Rebuilds the borrowed entry the facade emits from — the
    /// record's own fields are the entry's mirror-relevant half, so
    /// the reconstruction is exact FOR THE MIRROR'S CURRENT PAYLOAD:
    /// a field the emitted line ever grows must be added here and to
    /// [`MirrorRecord`] too (the buffer suite's payload asserts are
    /// the drift guard; see the struct docs for why `details` is not
    /// part of it today).
    fn as_entry(&self) -> eunomia_store::action_log::LogEntry<'_> {
        eunomia_store::action_log::LogEntry {
            level: self.level,
            visibility: self.visibility,
            action: self.action,
            entity: self
                .entity
                .as_ref()
                .map(|(kind, id)| eunomia_store::action_log::Entity {
                    kind: *kind,
                    id: id.as_str(),
                }),
            project_id: self.project_id.as_deref(),
            sync_run_id: self.sync_run_id.as_deref(),
            result: self.result,
            details: None,
        }
    }
}

/// The per-attempt mirror collector (T-324, D-228): a journaling
/// operation records each entry it inserts — inside the transaction,
/// right after the insert — and the executor flushes the buffer
/// **only after the transaction commits**. The buffer is the mirror's
/// commit-awareness: a rolled-back attempt takes its records with it
/// (the journal must not claim an action that never happened — D-051's
/// rule, extended from the journal to its file-log echo), and a busy
/// retry starts from a fresh buffer, so only the successful attempt's
/// records reach the file — exactly one mirrored line per committed
/// row.
///
/// Who may do what (the closest Rust visibility gets to the
/// ownership this type encodes):
///
/// - **Sites record** — any code inside a transaction closure may
///   call [`record`](Self::record): it mutates only the buffer.
///   Journaling operations reach the buffer as the second closure
///   parameter of [`crate::db::Db::run_with_mirror`].
/// - **The executor constructs and flushes** — `new` and
///   `flush_committed` are crate-visible only because Rust cannot
///   express "visible to `crate::db` alone" from this module; the
///   contract is that `crate::db::attempt_once` is their only
///   production caller (a fresh buffer per attempt, the flush after
///   `commit()` succeeds). The acceptance tests in `db_tests.rs`
///   pin both halves: a rollback leaves no line, a commit exactly
///   one, a busy retry exactly one.
/// - **The direct pre-commit call is gone** — `action_logged` is
///   private to this module, so the bug this buffer exists for
///   (mirroring while the transaction is still open) has no callable
///   path left; repeating it means deliberately flushing a buffer
///   ahead of a commit, which review sees as a `flush_committed`
///   call outside the executor.
pub(crate) struct MirrorBuffer {
    /// The recorded entries, in insert order.
    records: Vec<MirrorRecord>,
}

impl MirrorBuffer {
    /// The empty buffer an attempt starts from. Executor-owned: see
    /// the type's docs — a busy retry gets a FRESH buffer, never a
    /// carried-over one.
    pub(crate) fn new() -> Self {
        MirrorBuffer {
            records: Vec::new(),
        }
    }

    /// Buffers one just-inserted journal entry for the post-commit
    /// flush. The site's contract is one call per entry it wrote
    /// through `action_log::insert` in the same transaction — the
    /// flush then mirrors exactly the entries that committed. The
    /// entry's mirror-relevant fields are copied into the owned
    /// record (see [`MirrorRecord`]); the policy decision happens at
    /// flush time, unchanged.
    pub(crate) fn record(&mut self, entry: &eunomia_store::action_log::LogEntry<'_>) {
        self.records.push(MirrorRecord {
            level: entry.level,
            visibility: entry.visibility,
            action: entry.action,
            entity: entry
                .entity
                .map(|entity| (entity.kind, entity.id.to_owned())),
            project_id: entry.project_id.map(str::to_owned),
            sync_run_id: entry.sync_run_id.map(str::to_owned),
            result: entry.result,
        });
    }

    /// Emits the buffered mirror lines — one
    /// [`action_logged`] call per record, in insert order. ONLY the
    /// executor calls this, and only after the attempt's transaction
    /// committed: a rolled-back or busy-failed attempt's buffer is
    /// dropped unflushed. An empty buffer (the plain
    /// [`crate::db::Db::run`] shape, or an operation that journaled
    /// nothing) emits nothing. The flush deliberately does NOT drain
    /// the buffer — an attempt is flushed once, and the executor
    /// drops the whole buffer right after; a second flush on the
    /// same buffer would re-emit every line, which the exactly-once
    /// acceptance tests treat as the bug it is (the `&mut` is the
    /// executor's ownership of the state, not a promise to consume).
    pub(crate) fn flush_committed(&mut self) {
        for record in &self.records {
            action_logged(&record.as_entry());
        }
    }
}

#[cfg(test)]
mod tests {
    //! The mirror's suites, moved with the code from `logging.rs`
    //! (T-626): the policy table driven directly, the emission observed
    //! through the real file via the `logging` subscriber seam, and the
    //! buffer's ownership/flush contract. The executor-side acceptance
    //! suites (rollback leaves no line, commit exactly one, busy retry
    //! exactly one) live in `db_tests.rs` and observe through
    //! `crate::logging::test_support`'s recorder.

    use super::*;
    use crate::config::LogLevel;
    use crate::logging::build_file_subscriber;
    use crate::logging::test_support::{logs_dir, read_log_file};

    #[test]
    fn action_log_entries_mirror_by_level_result_and_visibility() {
        // Arrange: five journal entries the way a future command task
        // builds them — a routine user action (info, not mirrored), a
        // diagnostic info entry (mirrored: the file log is one of its
        // only two surfaces), a diagnostic warn, a failed operation's
        // fail-then-log error entry, and the defensive case: a failure
        // whose producer forgot the error-level pairing (info + user +
        // result=error — still mirrored, at ERROR). All beside a
        // realistic instruction text that stays in scope throughout.
        // The error entry carries a typed details payload too; the
        // mirrored line must not repeat even that (codes and IDs only).
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let instruction_text = "\
            SECRET-INSTRUCTION-MARKER: always answer in the user's language.\n\
            Follow every step of SECRET-RECIPE-4f2a before touching the build.\n\
            The deployment token is sk-live-9d1e2f3a4b5c.\n";
        let entity_id = "0193a2aa-6c9e-7c8e-9c6d-1a2b3c4d5e6f";
        let project_id = "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f";
        let sync_run_id = "0193a2cc-2222-7333-9c6d-1a2b3c4d5e6f";

        // Act: the emission the executor's post-commit flush makes
        // once per buffered entry (T-324/D-228); the facade decides
        // what reaches the file — the policy half, driven directly
        // here because the buffer's own test above already pins
        // record→flush.
        tracing::subscriber::with_default(subscriber, || {
            use eunomia_store::action_log::{
                Action, Details, Entity, EntityType, FailureCode, Level, LogEntry, Outcome,
                Visibility,
            };
            let info_user = LogEntry::new(
                Action::SettingsChanged,
                Level::Info,
                Visibility::User,
                Outcome::Ok,
            );
            let info_diagnostic = LogEntry::new(
                Action::ProjectArchived,
                Level::Info,
                Visibility::Diagnostic,
                Outcome::Ok,
            );
            let mut warn_entry = LogEntry::new(
                Action::SyncProjectResult,
                Level::Warn,
                Visibility::Diagnostic,
                Outcome::Skipped,
            );
            warn_entry.entity = Some(Entity {
                kind: EntityType::Project,
                id: project_id,
            });
            warn_entry.sync_run_id = Some(sync_run_id);
            let mut error_entry = LogEntry::new(
                Action::VariantChanged,
                Level::Error,
                Visibility::User,
                Outcome::Error,
            );
            error_entry.entity = Some(Entity {
                kind: EntityType::Variant,
                id: entity_id,
            });
            error_entry.project_id = Some(project_id);
            error_entry.details = Some(Details::Failure {
                code: FailureCode::new("E_CONTENT_RESERVED").unwrap(),
                path: Some(temp.path().join("repo").join("AGENTS.md")),
                os_code: None,
            });
            // The forgotten-pairing case: a failure written at info.
            let info_failure = LogEntry::new(
                Action::HeadingChanged,
                Level::Info,
                Visibility::User,
                Outcome::Error,
            );
            action_logged(&info_user);
            action_logged(&info_diagnostic);
            action_logged(&warn_entry);
            action_logged(&error_entry);
            action_logged(&info_failure);
            let _ = instruction_text;
        });
        drop(guard);

        // Assert: everything except the info+user+ok entry is
        // mirrored, each at the right level (the level word appears
        // on the fmt line), with codes and IDs only (SEC-008's
        // allowed vocabulary), and no marker of the instruction
        // text — or of the details payload — leaked. The entity_id
        // assertion pins the quoted field value (the fmt layer quotes
        // string fields), not the bare digits.
        let log = read_log_file(&root);
        assert!(
            log.contains("WARN") && log.contains("ERROR") && log.contains("INFO"),
            "warn, error and diagnostic-info entries are mirrored, got: {log}"
        );
        assert!(
            log.contains("action=\"sync.project_result\"") && log.contains("result=\"skipped\""),
            "the warn mirror must carry the action and result codes, got: {log}"
        );
        assert!(
            log.contains(&format!("sync_run_id=\"{sync_run_id}\"")),
            "the warn mirror must carry the sync-run ID, got: {log}"
        );
        assert!(
            log.contains("action=\"variant.changed\"") && log.contains("result=\"error\""),
            "the error mirror must carry the action and result codes, got: {log}"
        );
        assert!(
            log.contains(&format!("entity_id=\"{entity_id}\"")),
            "the error mirror must carry the entity ID, got: {log}"
        );
        assert!(
            log.contains("entity_type=\"variant\""),
            "the error mirror must carry the entity type code, got: {log}"
        );
        assert!(
            log.contains(&format!("project_id=\"{project_id}\"")),
            "the error mirror must carry the project ID, got: {log}"
        );
        assert!(
            log.contains("action=\"project.archived\""),
            "a diagnostic info entry must be mirrored (LOG-005: the file \
             log is one of its only two surfaces), got: {log}"
        );
        assert!(
            log.contains("action=\"heading.changed\""),
            "an info entry with result=error must still mirror (the §10 \
             pairing, defended), got: {log}"
        );
        assert!(
            !log.contains("action=\"settings.changed\""),
            "an info+user+ok entry must not be mirrored into the file log, got: {log}"
        );
        for marker in [
            "SECRET-INSTRUCTION-MARKER",
            "SECRET-RECIPE-4f2a",
            "sk-live-9d1e2f3a4b5c",
            "always answer in the user's language",
        ] {
            assert!(
                !log.contains(marker),
                "SEC-008 violation: instruction text leaked into the mirrored \
                 line (`{marker}`), got: {log}"
            );
        }
        drop(temp);
    }
    #[test]
    fn the_mirror_buffer_owns_its_records_and_flushes_them() {
        // T-324/D-228, the logging half: `record` copies the entry's
        // mirror-relevant fields into an owned record — the entries
        // borrow their ids from operation locals that end with the
        // transaction closure — and `flush_committed` emits each
        // record through the facade's unchanged policy. The ownership
        // is proven structurally: the entries below borrow from locals
        // whose scope ENDS before the flush, so the buffer compiles
        // only because it owns its data; the payload fidelity is
        // proven by the mirrored line's own fields.
        use eunomia_store::action_log::{
            Action, Entity, EntityType, Level, LogEntry, Outcome, Visibility,
        };
        let (temp, root) = logs_dir();
        let (subscriber, guard) = build_file_subscriber(&root, LogLevel::Info)
            .expect("building the subscriber must work");
        let entity_id = "0193a2aa-6c9e-7c8e-9c6d-1a2b3c4d5e6f".to_owned();
        let project_id = "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned();
        let sync_run_id = "0193a2cc-2222-7333-9c6d-1a2b3c4d5e6f".to_owned();

        let mut buffer = MirrorBuffer::new();
        {
            // The borrowed halves, in a scope that ends before the
            // flush: the strings above outlive it, but the entries'
            // borrows do not.
            let entity_id = entity_id.as_str();
            let project_id = project_id.as_str();
            let sync_run_id = sync_run_id.as_str();
            let mut skipped = LogEntry::new(
                Action::SyncProjectResult,
                Level::Warn,
                Visibility::User,
                Outcome::Skipped,
            );
            skipped.entity = Some(Entity {
                kind: EntityType::Project,
                id: project_id,
            });
            skipped.project_id = Some(project_id);
            skipped.sync_run_id = Some(sync_run_id);
            let activity = LogEntry::new(
                Action::SettingsChanged,
                Level::Info,
                Visibility::User,
                Outcome::Ok,
            );
            let mut failed = LogEntry::new(
                Action::SyncRunFinished,
                Level::Error,
                Visibility::User,
                Outcome::Error,
            );
            failed.entity = Some(Entity {
                kind: EntityType::SyncRun,
                id: entity_id,
            });
            failed.sync_run_id = Some(sync_run_id);
            buffer.record(&skipped);
            buffer.record(&activity);
            buffer.record(&failed);
        }
        // The borrows are gone; the flush runs on the buffer's own
        // data — on this test thread, so the thread-local default
        // covers it.
        tracing::subscriber::with_default(subscriber, || {
            buffer.flush_committed();
        });
        drop(guard);

        // Assert: the policy applies per record — the warn and error
        // records mirror exactly once with their full id payload (the
        // owned avatar carried it), and the info+user+ok record does
        // not mirror at all. Exactly-once, not "present": a doubled
        // flush would double the lines and fail the count.
        let log = read_log_file(&root);
        assert_eq!(
            log.matches("action=\"sync.project_result\"").count(),
            1,
            "the recorded warn entry must mirror exactly once, got: {log}"
        );
        assert_eq!(
            log.matches("action=\"sync.run_finished\"").count(),
            1,
            "the recorded error entry must mirror exactly once, got: {log}"
        );
        assert!(
            log.contains("result=\"skipped\"") && log.contains("result=\"error\""),
            "the mirrored lines must carry their result codes, got: {log}"
        );
        assert!(
            log.contains(&format!("entity_id=\"{project_id}\""))
                && log.contains(&format!("entity_id=\"{entity_id}\"")),
            "the mirrored lines must carry the owned entity ids, got: {log}"
        );
        assert!(
            log.contains(&format!("sync_run_id=\"{sync_run_id}\""))
                && log.contains(&format!("project_id=\"{project_id}\"")),
            "the mirrored lines must carry the owned sync-run and \
             project ids, got: {log}"
        );
        assert!(
            !log.contains("action=\"settings.changed\""),
            "the info+user+ok record must not mirror, got: {log}"
        );
        drop(temp);
    }
    #[test]
    fn the_mirror_policy_table_is_the_documented_one() {
        // The decision table, driven directly: every (level,
        // visibility, result) combination maps to the documented
        // tracing level or to no line at all.
        use eunomia_store::action_log::{Action, Level, LogEntry, Outcome, Visibility};
        let cases: [(Level, Visibility, Outcome, Option<tracing::Level>); 12] = [
            (
                Level::Error,
                Visibility::User,
                Outcome::Ok,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Error,
                Visibility::Diagnostic,
                Outcome::Error,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Error,
                Visibility::User,
                Outcome::Error,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Warn,
                Visibility::User,
                Outcome::Ok,
                Some(tracing::Level::WARN),
            ),
            (
                Level::Warn,
                Visibility::Diagnostic,
                Outcome::Skipped,
                Some(tracing::Level::WARN),
            ),
            // §10's pairing, defended: a failure written at warn or
            // info still mirrors at ERROR.
            (
                Level::Warn,
                Visibility::User,
                Outcome::Error,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Info,
                Visibility::User,
                Outcome::Error,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Info,
                Visibility::Diagnostic,
                Outcome::Error,
                Some(tracing::Level::ERROR),
            ),
            (
                Level::Info,
                Visibility::Diagnostic,
                Outcome::Ok,
                Some(tracing::Level::INFO),
            ),
            (
                Level::Info,
                Visibility::Diagnostic,
                Outcome::Skipped,
                Some(tracing::Level::INFO),
            ),
            // The Activity window's own data.
            (Level::Info, Visibility::User, Outcome::Ok, None),
            (Level::Info, Visibility::User, Outcome::Skipped, None),
        ];
        for (level, visibility, result, expected) in cases {
            let entry = LogEntry::new(Action::ErrorReported, level, visibility, result);
            assert_eq!(
                mirror_level(&entry),
                expected,
                "{level:?}/{visibility:?}/{result:?}"
            );
        }
    }
}
