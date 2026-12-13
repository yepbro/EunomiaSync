//! The IPC commands (spec §7.10) — the recovery-screen group of the
//! System module (D-009), the History module's `activity_list`
//! (T-027), the Settings module's `settings_get`/`settings_set`
//! (T-030), the System module's `app_info` (T-031), the Library
//! module's `markdown_preview` (T-056), the Projects module's
//! `projects_list` (T-072) and its per-entity prefill read
//! `project_get` (T-382, D-293), the System module's
//! `dialog_pick_folder` (T-073), the Projects module's
//! `project_add_manual` (T-074), the Projects module's
//! `exclusions_list`/`exclusion_remove` (T-078), the Projects
//! module's `projects_reorder` (T-080), the Sync module's
//! `sync_run` (T-118, D-138), the Library module's `library_get`
//! (T-083, D-187) and the Library module's instruction
//! lifecycle `instruction_create`/`instruction_update`/
//! `instruction_hide`/`instruction_restore` (T-328, D-188):
//! `app_open_data_folder`, `db_backups_list`, `db_restore_backup`,
//! `db_recreate`, `activity_list`, `settings_get`, `settings_set`,
//! `app_info`, `markdown_preview`, `projects_list`, `project_get`,
//! `dialog_pick_folder`, `project_add_manual`, `exclusions_list`,
//! `exclusion_remove`, `projects_reorder`, `sync_run`,
//! `library_get`, `instruction_create`, `instruction_update`,
//! `instruction_hide`, `instruction_restore`.
//!
//! Since T-593 (D-565, the audit's part-4 P2 split) this module is
//! the thin IPC layer: the new-project rules a row is built by live
//! in [`crate::project_register`] ([`ProjectFields`],
//! [`WriteDefaults`], [`ColorOccupancy`], [`register_project`] —
//! since T-077 one implementation both add flows call, D-179), the
//! library tree and the one-row assembly in [`crate::library_tree`],
//! the instruction lifecycle bodies in [`crate::instructions`], the
//! sync state machinery and driver in [`crate::sync`], and the
//! shared state accessors, builders and single-copy mappers in
//! [`crate::app_support`]. What stays here: the wrappers above, the
//! command-local bodies (`project_add_manual_impl`,
//! `activity_list_impl`, the settings/projects/exclusions/reorder/
//! preview/app-info/dialog bodies) and their DTOs.
//!
//! Since T-105 the project-*changing* commands (`project_add_manual`,
//! `exclusion_remove`, `projects_reorder`, and `scan_commit` since
//! T-077) run the SYS-005 gate first: while a sync holds the global
//! `sync_running` flag (SYS-004, `sync/running.rs`), they answer the
//! typed `E_SYNC_RUNNING` refusal and write nothing — see
//! [`reject_during_sync`].
//!
//! Every command returns `Result<T, AppError>` (§7.10) and is generic
//! over the Tauri runtime — the documented tauri-specta shape for
//! commands that take an [`AppHandle`], which is also what lets the
//! IPC tests drive them over the mock runtime. Two of them
//! (`db_backups_list`, `app_open_data_folder`) are read-only and safe
//! in any mode; `db_restore_backup` and `db_recreate` are
//! **recovery-mode operations**: they rename the damaged database away
//! and replace it, and they reject a call made while a healthy
//! database is already managed (the §10 screen that owns them is
//! shown exactly when it is not). `activity_list` is the "Activity"
//! window's query (§7.7): a read through the [`Db::run`] executor
//! (D-037) over the journal the action-log repository owns (D-051),
//! with LOG-005's visibility rule enforced at this boundary — user
//! entries by default, `diagnostic` only when explicitly requested.
//! The settings commands (§6.5, §7.2 DEF-001…005) are the first
//! journaling producers: `settings_set` writes its `settings.changed`
//! entries (LOG-001…004) inside the operation's own transaction
//! (D-051), and both commands validate through the store's single
//! settings parse (D-039) — every rejection is `E_VALIDATION` naming
//! the key, the sent value and the reason. `app_info` is the About
//! window's fact sheet (UPD-005/REL-004 plus the §5.5 hints, and the
//! NFR-023 root-launch flag): a non-database command that answers
//! from compile-time constants, the process's effective uid and
//! managed state alone, in any mode — see its section below.
//!
//! # Lifecycle (the honest boundary this task fixes, DECISIONS.md
//! T-024)
//!
//! The `setup` hook continues past a `E_DB_CORRUPT` open failure
//! instead of aborting: it logs the verdict through the facade and
//! returns `Ok` with **no** `Db` managed. That state — logging up,
//! layout up, no database — is recovery mode. These commands are its
//! backend: paths come from the managed [`crate::data_dirs::DataRoot`]
//! (resolved once at startup, before the open could fail), files are
//! handled by [`crate::recovery`], and after a successful
//! recreate/restore the command itself performs the reopen — `Db::open`
//! over the replaced path — and then runs
//! [`crate::start_database_session`], the tail the `setup` hook runs
//! over a healthy launch: the §9.4 sweep, the DB-022 commit hook, the
//! ERR-001 daily copy, `app.manage(database)`, and the state services
//! over the published database (dirty recalculation, target-file
//! watch, availability startup pass, daily retention). The §7.10
//! wording "replaces it with the chosen copy, and reopens it", so the
//! app continues without a restart — armed like a launch, which until
//! T-322 it was not: the recovery published a database and nothing
//! else, and the session ran without its services until a restart.
//!
//! # SYS-001
//!
//! The file work, the reopen and the session tail run inside
//! `tauri::async_runtime::spawn_blocking` — the same executor policy
//! as `db::Db::run` (D-037): quick_check scans and file copies are
//! blocking I/O and never run on the async workers, and the tail's
//! ERR-001 daily copy is a `VACUUM INTO` — a file copy too.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};

use jiff::Timestamp;

use crate::app_support::{
    bounded_echo, bounded_param, data_root, dirty_verdict, journal_and_record, managed_db,
    projects_store_to_app_error, reject_during_sync, rejected_field,
};
use crate::data_dirs;
use crate::db::{self, Db};
use crate::dirty_recalc::DirtyState;
use crate::errors::{AppError, ErrorCode, d037_fallback};
use crate::file_watch;
use crate::instructions::{
    InstructionCreated, instruction_create_impl, instruction_hide_impl, instruction_restore_impl,
    instruction_update_impl,
};
use crate::library_tree::{
    LibraryGetResult, LibraryInstructionEntry, MarkdownPreview, library_get_impl,
};
use crate::logging;
use crate::markdown;
use crate::project_register::{
    ColorOccupancy, ProjectFields, Registered, WriteDefaults, register_project,
    rejected_non_utf8_path, repo_lookup_failed, write_access_warning,
};
use crate::recovery::{self, DbBackupInfo};
use crate::session_paths;
use crate::store_errors::{StorageFamily, storage_to_app_error};
use crate::sync::run::{SyncRunOutcome, SyncRunSeams, sync_run_with};
use crate::sync::state::CancelToken;

use eunomia_core::library_validators::VARIANT_TEXT_LIMIT;
use eunomia_store::action_log::{
    Action, ActivityQuery, Details, Entity, EntityType, Level, LogEntry, Outcome, Visibility,
};
use eunomia_store::projects::{ListScope, ProjectState, ProjectsError};
use eunomia_store::settings::{SettingKey, SettingValue};

/// Serializes the two destructive recovery commands against each
/// other: both end in the shared session tail, which publishes the
/// reopened database with `app.manage(database)`, and tauri's
/// `manage` keeps the FIRST state of a type and answers `false` for a
/// duplicate — it neither replaces nor panics (2.12.6, `src/state.rs`
/// `StateManager::set`). Without the gate two concurrent calls would
/// interleave their preserve/replace/reopen steps over the one
/// database path, and only whichever reached the publication first
/// would have its handle managed — the other's reopen, silently
/// discarded. A caller that finds the gate locked gets a validation
/// error ("recovery already in progress") instead. The gate is taken
/// BEFORE the recovery-mode guard, which then runs under it: a guard
/// is a fact only at the moment it is checked, and only the gate keeps
/// that moment and the tail in one uninterrupted region.
/// The async mutex (not `std`): its guard is `Send`, so it can be held
/// across the `.await` of the blocking work — exactly the window the
/// gate must cover (the inverse of D-037's std-mutex reasoning, which
/// is about guards that must *never* cross an await). The constructor
/// is not `const`, hence the `LazyLock`.
static RECOVERY_OPERATION: std::sync::LazyLock<tauri::async_runtime::Mutex<()>> =
    std::sync::LazyLock::new(|| tauri::async_runtime::Mutex::new(()));

/// Lists the database copies in `db-backups/` for the §10 recovery
/// screen: every copy's base name, size and UTC modification time,
/// newest first. Read-only, safe in any mode (§7.10 System module).
#[tauri::command]
#[specta::specta]
pub(crate) async fn db_backups_list<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<DbBackupInfo>, AppError> {
    let backups_dir =
        data_dirs::db_backups_dir(&data_root(&app).inspect_err(logging::recovery_failed)?);
    let joined = tauri::async_runtime::spawn_blocking(move || recovery::list_backups(&backups_dir))
        .await
        .map_err(db::join_failure_to_app_error)
        .and_then(|listed| listed.map_err(|error| error.app_error()));
    // §10: every error reaches the log with its code — the facade line
    // carries the code literal and the params this error built.
    joined.inspect_err(logging::recovery_failed)
}

/// Replaces the damaged database with the chosen copy and reopens it
/// (§7.10, §10): the copy must be a plain file name inside
/// `db-backups/` and must pass the startup gates (too-new/corrupt)
/// before anything is touched; the damaged database is preserved as
/// `db-backups/pre-recovery-<UTC>.sqlite3` and never deleted; the copy
/// itself is left in place. Recovery-mode only — rejected while a
/// healthy database is managed.
#[tauri::command]
#[specta::specta]
pub(crate) async fn db_restore_backup<R: Runtime>(
    app: AppHandle<R>,
    backup_name: String,
) -> Result<(), AppError> {
    run_recovery(&app, Recovery::Restore { backup_name }).await
}

/// Starts with an empty database (§7.10, §10): the damaged database is
/// preserved as `db-backups/pre-recovery-<UTC>.sqlite3` — renamed, not
/// deleted — and a fresh database is created and reopened in its
/// place. Recovery-mode only — rejected while a healthy database is
/// managed.
#[tauri::command]
#[specta::specta]
pub(crate) async fn db_recreate<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    run_recovery(&app, Recovery::Recreate).await
}

/// Opens the data directory in the OS file manager (§7.10). The
/// opener plugin runs from Rust only (SEC-001): the webview holds no
/// `opener:` permission, so this command is the single path from the
/// UI to the plugin — exactly what lets the app open its own data
/// directory without granting the frontend a general "open anything"
/// capability.
#[tauri::command]
#[specta::specta]
pub(crate) async fn app_open_data_folder<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    let data_dir = data_root(&app).inspect_err(logging::data_folder_open_failed)?;
    open_data_folder(&app, &data_dir)
}

/// Which recovery operation `run_recovery` performs — and, for
/// `Restore`, the selection the UI made. Moved into the blocking
/// closure (`'static`): the file mechanics and the audit lines that
/// name the selection both run there.
enum Recovery {
    Recreate,
    Restore { backup_name: String },
}

/// The shared body of `db_recreate` and `db_restore_backup`: guard,
/// blocking file work + reopen, then the session tail every open path
/// runs — [`crate::start_database_session`], the function the `setup`
/// hook runs over a healthy launch (T-322). Until it was shared, the
/// recovery mirrored only the sweep, the daily copy and the
/// publication and armed none of the state services: the recovered
/// session ran without a commit hook, a dirty service, a watcher, an
/// availability startup pass or a retention task until a restart.
async fn run_recovery<R: Runtime>(app: &AppHandle<R>, operation: Recovery) -> Result<(), AppError> {
    // Serialize concurrent calls FIRST (see `RECOVERY_OPERATION`); the
    // locked-out caller gets the same shape of honest rejection. The
    // gate deliberately precedes the recovery-mode guard below: the
    // guard is a check, and a check is a fact only at the moment it is
    // made. Under the old order, the guard checked first, and that
    // left a window — a restore that passed it, waited, and then took
    // the gate after a concurrent recovery had
    // finished would preserve that recovery's WORKING database away,
    // publish nothing (the tail manages no second `Db`), and answer
    // success while the session's handle kept pointing at the file
    // just renamed away; only `db_recreate`'s own healthy-file guard
    // stood in that window's way (T-322's round-1 review, P2-1). Under
    // the gate no other recovery can exist between the check and the
    // tail.
    let _guard = RECOVERY_OPERATION.try_lock().map_err(|_| {
        let error = rejected("a recovery operation is already in progress");
        logging::recovery_failed(&error);
        error
    })?;
    // Recovery-mode guard, held with the gate for the whole operation:
    // with a healthy database managed there is nothing to recover, and
    // proceeding would rename a *working* database away — the §10
    // screen that owns these buttons is not shown in that state, so
    // the call is a UI bug or a stale screen, and a validation
    // rejection is the honest answer. The same guard is what keeps the
    // session's one-shot service start one-shot: a retry from a stale
    // screen never reaches the tail.
    if app.try_state::<Db>().is_some() {
        let error = rejected("a database is already running");
        logging::recovery_failed(&error);
        return Err(error);
    }

    let data_dir = data_root(app).inspect_err(logging::recovery_failed)?;
    let tail_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        // The step orders are `recovery::recreate_files`/`restore_files`
        // themselves (the seams the behavior tests pin); the restore
        // audit line rides the `on_preserved` callback into the window
        // between the preserve and the publish — after the damaged
        // file has moved, before anything replaced it — so a crash
        // between the two renames still leaves the "where did my old
        // database go?" trail in the log (the facade is usable from a
        // blocking thread; tracing is global).
        let preserved = match &operation {
            Recovery::Recreate => recovery::recreate_files(&data_dir, Timestamp::now())?,
            Recovery::Restore { backup_name } => {
                recovery::restore_files(&data_dir, backup_name, Timestamp::now(), |preserved| {
                    logging::recovery_preserved(&preserved.from, &preserved.to)
                })?
            }
        };
        if let Recovery::Recreate = &operation
            && let Some(preserved) = &preserved
        {
            // `recreate_files` only preserves — logging here is still
            // before anything else happens to the database path.
            logging::recovery_preserved(&preserved.from, &preserved.to);
        }
        // The reopen (§7.10: "…and reopens it"): the full `Db::open`
        // gate chain runs over the replaced path, so a copy that was
        // damaged between validation and publication is still caught
        // here — the command never manages a database it did not open.
        let database = Db::open(&data_dir).map_err(recovery::RecoveryError::from)?;
        let db_path = data_dirs::db_file_path(&data_dir);
        match &operation {
            // The audit lines carry both paths: where the damaged
            // database went, and what the database is now (the copy's
            // own path is derivable from the name the UI sent, which
            // the failure paths log through their params). Emitted
            // right after the reopen and before the tail, as before.
            Recovery::Recreate => logging::recovery_recreated(&db_path),
            Recovery::Restore { backup_name } => logging::recovery_restored(
                &data_dirs::db_backups_dir(&data_dir).join(backup_name),
                &db_path,
            ),
        }
        // The session tail, inside the blocking closure with the rest
        // of the file work (SYS-001): the §9.4 sweep, the commit hook,
        // the ERR-001 daily copy (a `VACUUM INTO` — a file copy), the
        // publication and the state services — the same function, in
        // the same order, as a healthy startup. The tail is infallible
        // (every refusal degrades through the facade), so the command
        // answers success exactly when the database is published AND
        // armed; a failure above leaves nothing published and the
        // parked start untouched for the user's next attempt (T-322).
        crate::start_database_session(&tail_app, database);
        Ok::<_, recovery::RecoveryError>(())
    })
    .await;
    match result {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => {
            let error = error.app_error();
            logging::recovery_failed(&error);
            Err(error)
        }
        Err(join_error) => {
            let error = db::join_failure_to_app_error(join_error);
            logging::recovery_failed(&error);
            Err(error)
        }
    }
}

/// Opens `path` in the OS file manager through the opener plugin's
/// Rust API (SEC-001: the call lives in Rust; the webview has no
/// `opener:` permission — `capabilities/default.json` grants only
/// the event-subscription pair `core:event:allow-listen`/`-unlisten`).
/// Split from the command so the error mapping is testable without
/// spawning a real file-manager window: the opener call itself is the
/// one untestable seam here (it side-effects the desktop), covered by
/// the manual smoke runs and pinned as wiring by a text test.
fn open_data_folder<R: Runtime>(
    app: &AppHandle<R>,
    path: &std::path::Path,
) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(|error| {
            let app_error = opener_error_to_app_error(&error);
            logging::data_folder_open_failed(&app_error);
            app_error
        })
        .map(|()| logging::data_folder_opened(path))
}

/// Maps an opener-plugin failure to the §7.10 wire form. The §10
/// registry has no "open folder failed" code, so the failure lands on
/// the recorded D-037 fallback (`E_DB_LOCKED`'s "operation rejected,
/// retry" is the least harmful effect — the user retries the button
/// or opens the folder by hand) with the opener's own text in
/// `details`; the mapping is pub(crate) for the seam's tests.
pub(crate) fn opener_error_to_app_error(error: &tauri_plugin_opener::Error) -> AppError {
    d037_fallback("OpenerError", &error.to_string())
}

/// A recovery-command rejection that is a UI-input problem, not a
/// filesystem one: `E_VALIDATION` with a `reason` param (the §10 row's
/// "the whole operation rejected" is exactly right — nothing was
/// touched).
fn rejected(reason: &str) -> AppError {
    let mut error = AppError::new(ErrorCode::Validation);
    error.params.insert("reason".to_owned(), reason.to_owned());
    error
}

/// The page size `activity_list` uses when the caller sends none: a
/// desktop window's worth of entries, matching what the "Activity"
/// UI renders in one pass.
const DEFAULT_PAGE_LIMIT: i32 = 50;

/// The largest page `activity_list` serves: a bound on a single IPC
/// payload, not on the window (which paginates with `offset`). The
/// journal itself is capped by LOG-006's retention, so this is a
/// response-size guard, not a data-set guard.
const MAX_PAGE_LIMIT: i32 = 500;

/// The request DTO of `activity_list` (§7.10 History module, §7.7 UI
/// row): every field optional, every field a filter, all of them
/// combining with AND. Field names are the wire contract (snake_case,
/// the house convention of `DbBackupInfo`/`AppError`).
///
/// The closed vocabularies travel as strings in their stored spellings
/// (`"project.added"`, `"error"`) and are parsed at this boundary
/// through the store's own member parsers — one owner per vocabulary,
/// and an unknown value is `E_VALIDATION`, never a silent match-all.
/// Unknown keys are rejected (`deny_unknown_fields`): a typo'd filter
/// name must fail loudly, not silently widen the query to everything.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct ActivityListQuery {
    /// Inclusive lower date bound, DB-002 UTC shape
    /// (`YYYY-MM-DDTHH:MM:SS.sssZ`).
    pub(crate) from_ts: Option<String>,
    /// Inclusive upper date bound, DB-002 UTC shape.
    pub(crate) to_ts: Option<String>,
    /// The exact project id to filter by.
    pub(crate) project_id: Option<String>,
    /// The actions to filter by (the §7.7 "type" filter): the entry's
    /// action must be one of these. `None` or empty means every
    /// action.
    pub(crate) actions: Option<Vec<String>>,
    /// The result to filter by: `"ok"`, `"error"` or `"skipped"`.
    pub(crate) result: Option<String>,
    /// LOG-005: `false`/absent keeps the response to `user` entries —
    /// the "Activity" window's data; `true` includes `diagnostic`
    /// entries for the diagnostics section. Diagnostic entries are
    /// **never** returned without this explicit request.
    pub(crate) include_diagnostic: Option<bool>,
    /// The page size (1..=MAX_PAGE_LIMIT; defaults to 50).
    pub(crate) limit: Option<i32>,
    /// How many matching entries to skip (>= 0; defaults to 0).
    pub(crate) offset: Option<i32>,
}

/// One journal entry on the `activity_list` wire: every `action_log`
/// column, with the closed vocabularies in their stored spellings
/// (the backend writes them; the UI switches on them). `details` is
/// the stored JSON as text — SEC-008's typed payload re-serialized in
/// its canonical form; parsing it stays the frontend's choice (the
/// `modified_utc` precedent of `DbBackupInfo`).
///
/// `id` and `total` are `u32`: specta forbids 64-bit integers on the
/// TS wire (the `size_bytes` decision, D-049), and an autoincrement id
/// or a row count past 2^32 is outside this app's envelope — the
/// saturating cast is the honest boundary, recorded with this task's
/// DECISIONS.md entry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ActivityEntry {
    /// The autoincrement id (§6.2), saturated at `u32::MAX`.
    pub(crate) id: u32,
    /// The entry's time, DB-002 UTC ISO-8601.
    pub(crate) ts: String,
    /// The severity: `info`, `warn` or `error`.
    pub(crate) level: String,
    /// Who the entry is for (LOG-005): `user` or `diagnostic`.
    pub(crate) visibility: String,
    /// What happened, the `object.verb` spelling (`project.added`).
    pub(crate) action: String,
    /// The entity kind, when the entry names one.
    pub(crate) entity_type: Option<String>,
    /// The entity id, when the entry names one.
    pub(crate) entity_id: Option<String>,
    /// The project involved, when the entry names one.
    pub(crate) project_id: Option<String>,
    /// The sync run involved, when the entry names one.
    pub(crate) sync_run_id: Option<String>,
    /// The outcome: `ok`, `error` or `skipped`.
    pub(crate) result: String,
    /// The `details` JSON as canonical text, when the entry has any.
    pub(crate) details: Option<String>,
}

/// The `activity_list` response: one page plus the pagination meta —
/// `total` counts what the **filters** match (independent of
/// limit/offset), so the UI can render "page N of M" without a second
/// round trip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ActivityPage {
    /// The page's entries, newest first (`ts` descending, id
    /// descending within one millisecond).
    pub(crate) entries: Vec<ActivityEntry>,
    /// How many entries the filters match in total (saturated at
    /// `u32::MAX`).
    pub(crate) total: u32,
}

impl ActivityPage {
    /// Shapes a store [`ActivityPage`](eunomia_store::action_log::ActivityPage)
    /// into its wire form.
    fn from_store(page: eunomia_store::action_log::ActivityPage) -> Self {
        ActivityPage {
            entries: page
                .records
                .into_iter()
                .map(|record| ActivityEntry {
                    id: u32::try_from(record.id).unwrap_or(u32::MAX),
                    ts: record.ts,
                    level: record.level.as_str().to_owned(),
                    visibility: record.visibility.as_str().to_owned(),
                    action: record.action.as_str().to_owned(),
                    entity_type: record
                        .entity
                        .as_ref()
                        .map(|(kind, _)| kind.as_str().to_owned()),
                    entity_id: record.entity.as_ref().map(|(_, id)| id.clone()),
                    project_id: record.project_id,
                    sync_run_id: record.sync_run_id,
                    result: record.result.as_str().to_owned(),
                    details: record.details.as_ref().map(|details| {
                        serde_json::to_string(details)
                            .expect("a serde_json::Value always serializes")
                    }),
                })
                .collect(),
            total: u32::try_from(page.total).unwrap_or(u32::MAX),
        }
    }
}

/// Lists the journal for the "Activity" window and the diagnostics
/// section (§7.10 History module `activity_list`; §7.7 UI row with
/// filters by date, project, type and result; LOG-005).
///
/// The query runs through the [`Db::run`] executor like every database
/// command (D-037): one transaction off the async runtime, busy
/// retries included (D-050). Visibility is LOG-005's rule applied at
/// this boundary: the response carries `user` entries only, unless
/// `include_diagnostic` explicitly opts the diagnostics section in —
/// a `diagnostic` entry is never returned by accident, whatever the
/// other filters narrow to.
///
/// Failures reach the log with their §10 code
/// ([`logging::activity_list_failed`]); a successful read is never
/// journaled (writing the journal to read it would feed itself) and
/// gets no routine log line (nothing happened worth a file).
#[tauri::command]
#[specta::specta]
pub(crate) async fn activity_list<R: Runtime>(
    app: AppHandle<R>,
    query: ActivityListQuery,
) -> Result<ActivityPage, AppError> {
    // Split so EVERY failure path — input validation, the missing
    // database, and the executor — flows through one logging edge:
    // §10's every-error rule must not have silent branches (the round-1
    // review finding; the recovery commands log their rejections the
    // same way).
    activity_list_impl(app, query)
        .await
        .inspect_err(logging::activity_list_failed)
}

/// Serves the "Run sync" button (§7.10 Sync module `sync_run`, §9.4 the
/// pipeline): the whole run — flag, snapshot build, preflight, the
/// D-25 gate, backups, atomic writes, the finish — through the
/// production seams, with §10's every-error rule served by the
/// [`logging::sync_run_failed`] edge.
#[tauri::command]
#[specta::specta]
pub(crate) async fn sync_run<R: Runtime>(
    app: AppHandle<R>,
    confirm_empty: Option<bool>,
) -> Result<SyncRunOutcome, AppError> {
    sync_run_with(
        app,
        confirm_empty,
        CancelToken::new(),
        SyncRunSeams::production(),
    )
    .await
    .inspect_err(logging::sync_run_failed)
}

/// The body of [`activity_list`], split from the command wrapper the
/// same edge logs every failure of (see there).
async fn activity_list_impl<R: Runtime>(
    app: AppHandle<R>,
    query: ActivityListQuery,
) -> Result<ActivityPage, AppError> {
    let validated = validated_activity_query(query)?;
    managed_db(&app)?
        .run(move |transaction| {
            eunomia_store::action_log::list(transaction, &validated)
                .map(ActivityPage::from_store)
                .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))
        })
        .await
}

/// Validates an [`ActivityListQuery`] into the store's
/// [`ActivityQuery`] — the IPC boundary's parse of untrusted input
/// (the principle-boundary step): every closed vocabulary and date
/// bound is checked here, and every rejection is `E_VALIDATION`
/// naming the field, the value and the reason, with nothing executed.
fn validated_activity_query(query: ActivityListQuery) -> Result<ActivityQuery, AppError> {
    let limit = query.limit.unwrap_or(DEFAULT_PAGE_LIMIT);
    if !(1..=MAX_PAGE_LIMIT).contains(&limit) {
        return Err(rejected_field(
            "limit",
            &limit.to_string(),
            &format!("must be between 1 and {MAX_PAGE_LIMIT}"),
        ));
    }
    let offset = query.offset.unwrap_or(0);
    if offset < 0 {
        return Err(rejected_field(
            "offset",
            &offset.to_string(),
            "must be 0 or greater",
        ));
    }
    // The same shape check the store applies (one owner:
    // `values::is_db002_shape`); doing it here gives the rejection
    // named-field params, doing it there keeps the store's contract
    // honest for Rust-side callers — the rule itself is not
    // duplicated.
    for (field, bound) in [("from_ts", &query.from_ts), ("to_ts", &query.to_ts)] {
        if let Some(found) = bound
            && !eunomia_store::values::is_db002_shape(found)
        {
            return Err(rejected_field(
                field,
                found,
                "must be a DB-002 UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ)",
            ));
        }
    }
    if let (Some(from), Some(to)) = (&query.from_ts, &query.to_ts)
        && from > to
    {
        return Err(rejected_field(
            "from_ts",
            from,
            "the range is inverted: from_ts is later than to_ts",
        ));
    }
    // The closed vocabularies parse through the store's own member
    // parsers — an unknown wire value is a validation error naming it,
    // never a silent match-all. Duplicates are dropped on the way in:
    // the parsed set is bounded by the vocabulary's own size (21
    // members), which is what bounds the generated `action IN (…)`
    // placeholder list regardless of how long the wire array was — an
    // unbounded list could otherwise push the statement past SQLite's
    // variable limit and surface a frontend bug as `E_DB_LOCKED` (the
    // round-1 review finding).
    let mut actions = Vec::new();
    for action in query.actions.unwrap_or_default() {
        let parsed = Action::from_member(&action)
            .map_err(|_| rejected_field("actions", &action, "unknown action"))?;
        if !actions.contains(&parsed) {
            actions.push(parsed);
        }
    }
    let result = query
        .result
        .as_deref()
        .map(Outcome::from_member)
        .transpose()
        .map_err(|_| {
            rejected_field(
                "result",
                query.result.as_deref().unwrap_or_default(),
                "must be ok, error or skipped",
            )
        })?;
    // LOG-005 at the boundary: user entries only, unless the caller
    // explicitly opts the diagnostics section in.
    let visibility = if query.include_diagnostic == Some(true) {
        None
    } else {
        Some(Visibility::User)
    };
    Ok(ActivityQuery {
        from_ts: query.from_ts,
        to_ts: query.to_ts,
        project_id: query.project_id,
        actions,
        result,
        visibility,
        limit: u32::try_from(limit).expect("bounded to 1..=MAX_PAGE_LIMIT above"),
        offset: u32::try_from(offset).expect("rejected when negative above"),
    })
}

// The activity-log, settings and journal storage mappers this
// module once spelled (`activity_log_to_app_error`,
// `settings_write_to_app_error`, `settings_cell_to_app_error` and
// their corrupt-cell diagnostic helpers) are
// `crate::store_errors::storage_to_app_error` with the
// `StorageFamily` column since T-591; the module's call sites
// carry the family inline.

// ---------------------------------------------------------------------------
// Settings (T-030, §7.10 Settings module, §6.5, §7.2 DEF-001…005,
// LOG-001…004)
// ---------------------------------------------------------------------------

/// One setting on the `settings_get`/`settings_set` wire: the §6.5
/// dotted key plus the value as canonical JSON text (`"C"`, `10`,
/// `{"enabled":true,"position":"end"}`, `["node_modules","vendor"]`).
///
/// The wire stays string-shaped on purpose — the D-052 `details`
/// decision applied to the fourteen §6.5 keys: keys are parsed at this
/// boundary through the store's `SettingKey::from_key` and values
/// through `SettingValue::from_json` (D-039's single validation path),
/// so the store remains the one owner of the key list and the value
/// shapes, and no specta enum mirrors them on this side (a second
/// vocabulary to keep in sync for no behavioral gain; the
/// `specta/serde_json` feature stays disabled). Parsing the JSON text
/// stays the frontend's choice, exactly like a `details` cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct SettingItem {
    /// The §6.5 dotted key (`scan.max_depth`).
    pub(crate) key: String,
    /// The value as canonical JSON text — the exact form stored and
    /// re-read (§6.5: values live in the `value` column as JSON).
    pub(crate) value: String,
}

/// One entry of the `settings_set` changes list. `deny_unknown_fields`
/// (the [`ActivityListQuery`] rule): a typo'd field name fails the
/// deserialization loudly instead of silently sending a value-less
/// key.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct SettingChange {
    /// The §6.5 dotted key to change.
    pub(crate) key: String,
    /// The new value as canonical JSON text (the form
    /// [`SettingItem::value`] carries).
    pub(crate) value: String,
}

/// Shapes one store key/value pair into its wire form.
fn setting_item((key, value): (SettingKey, SettingValue)) -> SettingItem {
    SettingItem {
        key: key.as_str().to_owned(),
        value: serde_json::to_string(&value.to_json())
            .expect("a serde_json::Value always serializes"),
    }
}

/// Reads every §6.5 setting with its default applied (spec §7.10
/// Settings module `settings_get`; the §7.2 window opens on this map).
///
/// The response is a **list in §6.5 table order** — the order the
/// store's `get_all` pins — not a JSON object: an object would impose
/// its own key order (sorted or arbitrary) on the Settings window's
/// sections. The query runs through [`Db::run`] like every database
/// command (D-037), so a value committed by a later `settings_set` is
/// what the next `settings_get` returns — the §7.2 "applies without a
/// restart" mechanism: nothing between the screen and the table caches
/// settings (the scan command reads the same table through its own
/// repository path, T-012/D-032's honest-boundary adaptation).
///
/// A successful read is never journaled and gets no routine log line
/// (the `activity_list` rationale: reading is not an event); failures
/// reach the log with their §10 code
/// ([`logging::settings_get_failed`]).
#[tauri::command]
#[specta::specta]
pub(crate) async fn settings_get<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<SettingItem>, AppError> {
    settings_get_impl(app)
        .await
        .inspect_err(logging::settings_get_failed)
}

/// The body of [`settings_get`], split so one logging edge covers every
/// failure path (the `activity_list` shape).
async fn settings_get_impl<R: Runtime>(app: AppHandle<R>) -> Result<Vec<SettingItem>, AppError> {
    managed_db(&app)?
        .run(|transaction| {
            eunomia_store::settings::get_all(transaction)
                .map(|all| all.into_iter().map(setting_item).collect::<Vec<_>>())
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))
        })
        .await
}

/// Applies a partial settings update atomically (spec §7.10 Settings
/// module `settings_set`; §6.9: "the whole operation runs in one
/// transaction"): the changes list carries **only the changed keys**
/// — the Settings screen's dirty set — and either every key applies or
/// none does. One key per call was rejected: the screen's Save would
/// be N transactions, and a failure mid-save would leave the screen
/// half applied. The response is the fresh full map (the same list
/// [`settings_get`] returns, read inside the same transaction), so the
/// saving screen gets the applied state without a second round trip.
///
/// Validation is the repository's, reached from the boundary (D-039's
/// single path): every rejection is `E_VALIDATION` naming the key, the
/// sent value and the reason, and nothing is executed for a list with
/// any invalid entry. Each changed key writes one `settings.changed`
/// journal entry (LOG-001…004) **inside the operation's transaction**
/// (D-051): a rolled-back save leaves no entry claiming it happened —
/// the entry names the key through its entity (the store's designated
/// carrier for "which setting"), and no value travels (keys are
/// identifiers, not content — SEC-008's structural line; the count is
/// the number of entries).
///
/// Failures reach the log with their §10 code
/// ([`logging::settings_set_failed`]); the journal entries themselves
/// are the success record — a successful save adds no routine file-log
/// line (the info+user+ok mirror policy, D-051).
#[tauri::command]
#[specta::specta]
pub(crate) async fn settings_set<R: Runtime>(
    app: AppHandle<R>,
    changes: Vec<SettingChange>,
) -> Result<Vec<SettingItem>, AppError> {
    settings_set_impl(app, changes)
        .await
        .inspect_err(logging::settings_set_failed)
}

/// The body of [`settings_set`], split so one logging edge covers every
/// failure path (see there).
async fn settings_set_impl<R: Runtime>(
    app: AppHandle<R>,
    changes: Vec<SettingChange>,
) -> Result<Vec<SettingItem>, AppError> {
    let validated = validated_settings_changes(changes)?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            for (key, value) in &validated {
                eunomia_store::settings::set(transaction, *key, value.clone())
                    .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsWrites))?;
                // LOG-001…004 ("changing settings"), inside the
                // operation's own transaction (D-051): one entry per
                // changed key, its entity id the dotted key — the
                // store's own designated id shape for a settings
                // entry, which carries *which* setting changed; the
                // closed `Details` enum (D-051) has no keys-list
                // variant, and a value would be content, not an
                // identifier — so no details. The store is frozen for
                // this task's window (T-029 owns it), and per-key
                // entries are bounded by the vocabulary itself
                // (≤ 14), which is why no `Bulk` count is needed.
                let mut entry = LogEntry::new(
                    Action::SettingsChanged,
                    Level::Info,
                    Visibility::User,
                    Outcome::Ok,
                );
                entry.entity = Some(Entity {
                    kind: EntityType::Setting,
                    id: key.as_str(),
                });
                journal_and_record(transaction, &entry, mirror).map_err(|error| {
                    storage_to_app_error(error, StorageFamily::ActivityLogReads)
                })?;
                // The journal call maps through the action-log
                // mapper, not the settings one: the two error
                // families are not interchangeable, and the
                // action-log mapper keeps a hypothetical `ActionLog`
                // failure out of the settings fallback's
                // `other.to_string()` (whose `Display` can embed
                // stored text — SEC-008's os_message surface).
            }
            // The applied state, read in the same transaction: the
            // answer describes exactly what committed.
            eunomia_store::settings::get_all(transaction)
                .map(|all| all.into_iter().map(setting_item).collect::<Vec<_>>())
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))
        })
        .await
}

/// Validates the wire changes into typed pairs — the boundary parse of
/// untrusted input, all of it through the store's own single
/// validation path (D-039): an unknown key, a duplicate key, value
/// text that is not JSON, and every §6.5 type/range/member/shape
/// violation are `E_VALIDATION` naming the key, the sent value and the
/// reason, with nothing executed (the store's own `set` re-validation
/// is the defense-in-depth twin — see the `StorageFamily::SettingsWrites`
/// column of [`crate::store_errors::storage_to_app_error`]). A valid list is bounded by the
/// vocabulary: at most fourteen distinct keys, so nothing a caller
/// sends can make the write loop unbounded.
fn validated_settings_changes(
    changes: Vec<SettingChange>,
) -> Result<Vec<(SettingKey, SettingValue)>, AppError> {
    if changes.is_empty() {
        // The loud choice (the D-039/D-052 explicit-over-silent
        // policy): an empty save that "succeeds" would hide a frontend
        // bug that computes the dirty set as always-empty — the
        // screen must call only when something changed.
        return Err(rejected_setting(
            "changes",
            "",
            "at least one change is required",
        ));
    }
    let mut validated: Vec<(SettingKey, SettingValue)> = Vec::with_capacity(changes.len());
    for change in &changes {
        let Some(key) = SettingKey::from_key(&change.key) else {
            return Err(rejected_setting(
                &change.key,
                &change.value,
                "unknown setting key (spec 6.5)",
            ));
        };
        if validated.iter().any(|(seen, _)| *seen == key) {
            // A JSON object would collapse duplicates silently
            // (last-wins); the list shape makes them visible, and
            // visible means rejected.
            return Err(rejected_setting(
                &change.key,
                &change.value,
                "the same key appears more than once",
            ));
        }
        let json: serde_json::Value = serde_json::from_str(&change.value).map_err(|error| {
            rejected_setting(
                &change.key,
                &change.value,
                &format!("the value is not valid JSON ({error})"),
            )
        })?;
        let value = SettingValue::from_json(key, &json)
            .map_err(|source| rejected_setting(key.as_str(), &change.value, &source.to_string()))?;
        validated.push((key, value));
    }
    Ok(validated)
}

/// A `settings_set` input rejection: `E_VALIDATION` with the setting
/// key, the sent value and the reason as params — the T-027
/// field/value/reason shape, with the key as the failed "field" (for a
/// settings change the "where" of UI-011 *is* the setting key; the
/// value is the caller's own input echoed back, never stored data).
/// The `key`, `value` and `reason` params are CLAMPED here (D-553, the
/// [`rejected_field`] discipline): a hostile `settings_set` payload
/// is the audit's exact rotation scenario — a multi-megabyte value
/// (or key: the audit's own words "key and value raw", the round-1
/// P1-1 fix) that used to echo whole into the envelope and the log
/// line.
fn rejected_setting(key: &str, value: &str, reason: &str) -> AppError {
    let mut error = AppError::new(ErrorCode::Validation);
    error.params.insert("key".to_owned(), bounded_param(key));
    error
        .params
        .insert("value".to_owned(), bounded_param(value));
    error
        .params
        .insert("reason".to_owned(), bounded_param(reason));
    error
}

// ---------------------------------------------------------------------------
// `projects_list` (T-072, §7.10 Projects module, §7.1, §7.4 MAIN-028,
// DB-014/DB-021, D-09/DB-032, D-084)
// ---------------------------------------------------------------------------

/// One project column entry on the `projects_list` wire (§7.4 MAIN-028,
/// §7.1): the facts the matrix column renders plus the identity the
/// column's actions (archive, reorder, "Locate…") call back with, and
/// the state the "Archived projects" screen filters on. The DB types
/// never cross the boundary (the `ActivityEntry` rule): every field is
/// a wire primitive, with the closed vocabularies in their stored
/// spellings the way the settings/action-log DTOs carry them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectColumnEntry {
    /// The row id (UUIDv7 TEXT, DB-002) — the identity every later
    /// project command (`project_archive`, `projects_reorder`, …)
    /// addresses.
    pub(crate) id: String,
    /// The display name (§6.9) — DB-041/NFR-020: the label is always
    /// shown and the name travels with it for the column's tooltip.
    pub(crate) name: String,
    /// The color-badge label, 1–6 visible characters (DB-042).
    pub(crate) label: String,
    /// The palette color (DB-040) as its stored member string.
    pub(crate) color: String,
    /// `active` or `archived` (§6.2 CHECK vocabulary): the default
    /// response carries actives only, so this is `"active"` there;
    /// an `include_archived` read uses it to tell the screens apart.
    pub(crate) state: String,
    /// Whether the project folder passed the D-084 availability
    /// check at this read (D-09/MAIN-028: the column's icon-and-text
    /// marking for a moved, deleted or unreadable folder).
    pub(crate) available: bool,
    /// Why [`ProjectColumnEntry::available`] is `false`, as the wire's
    /// own snake_case names of the D-084 verdicts (`missing`,
    /// `not_a_directory`, `not_readable`, `no_git_entry`) — plus
    /// `probe_timed_out`, the per-project probe budget's expiry (T-700,
    /// D-576 reading 3: a folder whose probe never answered — a fact
    /// about the await, not the filesystem; the boundary D-576
    /// recorded, closed here) — the text half of D-09's marking;
    /// `None` when the folder is available.
    pub(crate) unavailable_reason: Option<String>,
    /// DB-021's unsynced-changes flag at this read (MAIN-028's dot
    /// icon); see [`crate::app_support::dirty_verdict`] for the
    /// cache-backed boundary this command serves it under (D-121,
    /// closed by T-254).
    pub(crate) dirty: bool,
    /// SYS-008's external-change flag at this read (MAIN-028's
    /// "externally modified" marking): the watch service's last known
    /// verdict, served under the same cache-backed boundary as
    /// [`ProjectColumnEntry::dirty`] — see [`watch_verdict`] (D-137's
    /// round-1 P1-1, landed by T-257).
    pub(crate) external_changed: bool,
    /// SYS-009's target-deleted hint at this read (MAIN-028's "target
    /// deleted" marking), from the same [`watch_verdict`] read; the
    /// two flags are mutually exclusive in the service's verdict.
    pub(crate) file_deleted: bool,
    /// SYS-010's lost-watch notice at this read (the non-blocking
    /// "this file is not being watched" marking, D-155): the watch
    /// service's last recorded refusal class for the project's
    /// target file, in the closed vocabulary `"gone" | "limit" |
    /// "other"` ([`file_watch::refusal_wire_class`]) — `None` when
    /// the file is watched (or no full pass has recorded yet). See
    /// [`unwatched_reason`] for the cache-backed boundary this
    /// command serves it under; the notice is deliberately a polled
    /// read, never an event (a refused watch is a persistent fact,
    /// D-137's P2-4 loop ruling).
    pub(crate) unwatched_reason: Option<String>,
    /// The last successful sync's time (LOG-007/OUT-020), DB-002 UTC
    /// shape; `None` until the first sync writes it.
    pub(crate) last_synced_at: Option<String>,
}

/// Lists the projects for the main window's columns and the "Archived
/// projects" screen (§7.10 Projects module `projects_list`; §7.1; the
/// §7.4 MAIN-028 column fields).
///
/// Active projects come back in `sort_order` order (ALG-001's read
/// order — the column order PRJ-019/020 persists); `include_archived:
/// true` widens the same ordered read to every row: §6.4's archive
/// keeps a row's position, so archived entries appear at their old
/// places and carry `state: "archived"` for the screen to filter on
/// (the D-10 restore screen). The read runs through [`Db::run`] like
/// every database command (D-037), one transaction off the async
/// runtime.
///
/// Each entry's availability is probed fresh (DB-032: the window-open
/// check point) with the D-084 four-metadata-probe check — read-only
/// reuse of `eunomia_fs::paths::check_project_available`, the crate
/// untouched. The probes are blocking file I/O over live folders, so
/// they run on the blocking pool **after** the transaction (SYS-001):
/// a slow or dead folder never holds the database lock. Since T-700
/// each folder's probe runs on its OWN blocking task under the
/// per-project budget (the D-576 mechanics: spawn all, then await —
/// the read's wall time is ≈ the slowest probe, not the sum), and a
/// folder whose probe never answers — a hard-mounted share that went
/// away — degrades to the budget expiry's verdict: unavailable with
/// the `probe_timed_out` spelling (the fifth reason class, a fact
/// about the await), one warn per read records the degrade, the
/// other entries keep their verdicts. An unavailable folder is the
/// entry's flag + reason — D-09's icon-and-text marking, never an
/// error of the read (the sync re-checks before writing, and
/// "Locate…"/"Archive" stay available actions on the entry's id).
///
/// `dirty` is the dirty service's last known verdict per project
/// (MAIN-028's dot icon), read from the managed [`DirtyState`]
/// cache through [`crate::app_support::dirty_verdict`] — the same
/// session state the `state://dirty` diff is taken against (D-121,
/// closed by T-254), so every served verdict is one the service
/// truthfully recorded.
/// The event is at-least-once and may carry a superseded change, so
/// a consumer reconciling the two treats this read as the truth.
/// The verdicts are read after the blocking availability probes, so
/// a slow folder cannot make this response arrive carrying dirt
/// older than an event the webview already applied. Before the
/// service's first pass the cache is empty and every verdict reads
/// clean — the service's own baseline; DB-014's archived half stays
/// row-decidable. The read is not gated by `E_SYNC_RUNNING`
/// (the T-105 gate covers project-*changing* commands; a read
/// during a sync is safe and answers the verdicts the running pass
/// will refresh).
///
/// `external_changed`/`file_deleted` are the SAME shape of read for
/// §5.7's watch verdicts (SYS-008/SYS-009, MAIN-028's "externally
/// modified"/"target deleted" markings, D-137's round-1 P1-1):
/// one [`file_watch::FileWatchState::snapshot`] of the managed
/// [`file_watch::FileWatchState`] cache — the state the
/// `state://file-changed` diff is taken against — taken after the
/// probes for the same staleness rule, served per row through
/// [`watch_verdict`]. The startup verdicts therefore reach ANY
/// caller of this command, not only a webview that was already
/// listening when the event fired (Tauri does not replay events);
/// the cold-start carrier is exactly what the follow-up existed
/// for.
///
/// Failures reach the log with their §10 code
/// ([`logging::projects_list_failed`], the D-096 follow-up this edge
/// closed); a successful read is never journaled (the `activity_list`
/// rationale: reading is not an event).
#[tauri::command]
#[specta::specta]
pub(crate) async fn projects_list<R: Runtime>(
    app: AppHandle<R>,
    include_archived: Option<bool>,
) -> Result<Vec<ProjectColumnEntry>, AppError> {
    projects_list_impl(app, include_archived, crate::availability::PROBE_BUDGET)
        .await
        .inspect_err(logging::projects_list_failed)
}

/// One row's launch from [`projects_list_impl`]'s bounded probe loop:
/// the row kept whole for the entry build, plus its probe task. The
/// task resolves to the verdict pair and whether the pair is the
/// budget's expiry (the count the read's one warn line states), or to
/// a join failure — a panic in the probe wrapper or in the blocking
/// probe itself, which fails the read (the pre-T-700 semantics,
/// preserved). The `probe_one` outcome's command-shaped twin.
type ProbeLaunch = (
    eunomia_store::projects::Project,
    tauri::async_runtime::JoinHandle<Result<(bool, Option<String>, bool), tauri::Error>>,
);

/// The body of [`projects_list`], split so the one logging edge
/// covers every failure path (the `activity_list` shape): the missing
/// database, the ordered read, the bounded per-project probes and
/// their joins. `pub(crate)` for the acceptance battery's direct
/// entry (the `project_add_manual_impl` shape): the mock-runtime IPC
/// helper blocks unboundedly on the calling thread, so the hung-world
/// test drives this future under the degrade ceiling instead — a
/// regression to a hang fails BY NAME, not by stalling the suite.
///
/// The budget is an explicit parameter (the D-156 knob's
/// function-shaped twin): production's single caller passes the
/// availability service's [`crate::availability::PROBE_BUDGET`] — one
/// patience per D-084 probe wherever it runs — while the hung-world
/// battery injects a short window so the expiry arm is reachable
/// without ten real seconds (the D-576 reading 6 rationale).
pub(crate) async fn projects_list_impl<R: Runtime>(
    app: AppHandle<R>,
    include_archived: Option<bool>,
    probe_budget: std::time::Duration,
) -> Result<Vec<ProjectColumnEntry>, AppError> {
    let database = managed_db(&app)?;
    // One scope, one ordered read (ALG-001's subset order): the
    // default keeps the matrix's active columns; the explicit flag
    // widens to the whole table for the archived screen.
    let scope = if include_archived == Some(true) {
        ListScope::All
    } else {
        ListScope::Active
    };
    let rows = database
        .run(move |transaction| {
            eunomia_store::projects::list(transaction, scope).map_err(projects_store_to_app_error)
        })
        .await?;
    // The availability probes (D-084) are blocking file I/O over live
    // folders: they run on the blocking pool, after the transaction —
    // a dead drive delays only this response, never the one database
    // lock, and the entries describe exactly what the read committed.
    // Each project's folder runs on its OWN bounded task under the
    // per-project budget (T-700, the D-576 mechanics copied at the
    // command — the boundary D-576 recorded, this task closes it):
    // every task is spawned before any is awaited, and the budget's
    // timer arms INSIDE its task (the `probe_one` shape) — so the
    // timers all start together, the probes run concurrently, the
    // results keep the rows' `sort_order`, and the response's wall
    // time is ≈ the slowest probe, not the sum. A folder whose probe
    // never answers — a hard-mounted share that went away, D-156's
    // motivating case — degrades to the budget expiry's verdict
    // instead of hanging the response: unavailable with the
    // `probe_timed_out` spelling, one warn per read records the
    // degrade, the other entries keep their verdicts. The parked
    // blocking task is NOT cancelled (`spawn_blocking` has no cancel
    // seam; the dropped handle detaches the thread — D-575's F7 note,
    // applying verbatim), and a probe that PANICS still fails the
    // read (the join error propagates; the pre-T-700 semantics).
    let launches: Vec<ProbeLaunch> = rows
        .into_iter()
        .map(|project| {
            let path = project.path.clone();
            (
                project,
                tauri::async_runtime::spawn(async move {
                    // The whole spawn-and-join region runs under the
                    // budget (the D-156/D-575 whole-region argument):
                    // a blocking pool slow to START the probe degrades
                    // at the same budget a parked one does — and the
                    // timer arms here, at the task's start, not when
                    // this task's turn to be awaited comes.
                    let joined = tauri::async_runtime::spawn_blocking(move || {
                        // The tests' hung-mount harness (a portable
                        // stuck stat is not constructible — the D-576
                        // reading 6 boundary): a probe of a registered
                        // path parks BEFORE the real D-084 calls, the
                        // exact shape of a stat on a dead hard mount.
                        // Compiled only under `cfg(test)` (the
                        // `on_window_event` cfg-branch precedent);
                        // production builds see none of it.
                        #[cfg(test)]
                        crate::availability::probe_park::hold_if_parked(Path::new(&path));
                        availability_of(Path::new(&path))
                    });
                    match tokio::time::timeout(probe_budget, joined).await {
                        Ok(joined) => {
                            let (available, unavailable_reason) = joined?;
                            Ok((available, unavailable_reason, false))
                        }
                        Err(_elapsed) => {
                            // The budget-expiry verdict (D-576
                            // reading 3): a fact about the AWAIT, not
                            // the filesystem — constructed through the
                            // availability module's own constructor so
                            // this response's spelling can never drift
                            // from the event's (the same
                            // single-sourcing `availability_of` already
                            // has with `Verdict::probe`).
                            let verdict = crate::availability::Verdict::timed_out();
                            Ok((verdict.available, verdict.unavailable_reason, true))
                        }
                    }
                }),
            )
        })
        .collect();
    let mut probed: Vec<(eunomia_store::projects::Project, bool, Option<String>)> =
        Vec::with_capacity(launches.len());
    let mut timed_out = 0_usize;
    for (project, task) in launches {
        // Two joins to unwrap: this read's own task (a panic in the
        // probe wrapper fails the read) and the blocking probe's (the
        // pre-T-700 panic semantics, preserved: the read fails, the
        // `projects_list` wrapper logs it through
        // `projects_list_failed`).
        let (available, unavailable_reason, expired) = task
            .await
            .map_err(db::join_failure_to_app_error)?
            .map_err(db::join_failure_to_app_error)?;
        timed_out += usize::from(expired);
        probed.push((project, available, unavailable_reason));
    }
    if timed_out > 0 {
        // One line per read with expired probes (the read is the
        // episode), the availability facade's existing edge: the
        // window-open read IS a DB-032 availability check point, and
        // the payload is class-only — the count and the budget, never
        // ids or paths (rule 8).
        logging::availability_probe_timed_out(timed_out, probe_budget);
    }
    // The dirty verdicts are read from the session cache AFTER the
    // probes (the round-1 review's ordering fix): probes over dead
    // folders can stall for seconds, and a verdict snapshot taken
    // before them would let this response arrive carrying dirt older
    // than a `state://dirty` event the webview already applied —
    // reading after shrinks the race to the IPC boundary. The dirty
    // service is managed by `setup` before anything that could fail
    // (recovery mode included, D-112's shape), so a missing state is
    // an uninitialized-app bug; the honest degraded answer is the
    // clean baseline, not a failed read over a display flag —
    // [`dirty_verdict`]'s absent ≡ clean, one truth with the
    // service's diff rule.
    let dirty_cache = app.try_state::<DirtyState>();
    // The §5.7 watch verdicts (T-257): ONE snapshot read of the watch
    // service's session cache, taken AFTER the probes for the same
    // staleness rule the dirty read states above — probes over dead
    // folders can stall for seconds, and a snapshot taken before
    // them would let this response arrive carrying verdicts older
    // than a `state://file-changed` event the webview already
    // applied. One read, then per-row map lookups (linear in the
    // observed set, no re-read per row); the map is the carrier the
    // service's own `snapshot()` prepares (D-137's round-1 P1-1).
    // A missing state is the [`DirtyState`] degrade posture:
    // `setup` manages it before anything that could fail (recovery
    // mode included), so its absence is an uninitialized-app bug,
    // and the honest degraded answer is the clean baseline —
    // [`watch_verdict`]'s absent ≡ clean, one truth with the
    // service's diff rule.
    let watch_flags = watch_verdicts_of(&app);
    // The SYS-010 lost-watch notice (D-155): ONE read of the same
    // session cache's refused-watch recording, taken beside the
    // verdict snapshot for the same staleness rule, then per-row map
    // lookups. The notice is a polled read — never an event (a
    // refused watch is persistent; D-137's P2-4 loop ruling).
    let lost_watches = unwatched_reasons_of(&app);
    let entries = probed
        .into_iter()
        .map(|(project, available, unavailable_reason)| {
            // The verdict reads the row before the struct build moves
            // its fields.
            let dirty = dirty_verdict(dirty_cache.as_deref(), &project);
            let (external_changed, file_deleted) = watch_verdict(&watch_flags, &project, available);
            let lost_watch = unwatched_reason(
                lost_watches.get(project.id.as_str()).map(String::as_str),
                &project,
                available,
            );
            ProjectColumnEntry {
                id: project.id,
                name: project.name,
                label: project.label,
                color: project.color,
                state: project.state.as_str().to_owned(),
                available,
                unavailable_reason,
                dirty,
                external_changed,
                file_deleted,
                unwatched_reason: lost_watch,
                last_synced_at: project.last_synced_at,
            }
        })
        .collect::<Vec<_>>();
    Ok(entries)
}

/// §5.7's watch verdict pair as `projects_list` serves it (SYS-008/
/// SYS-009, MAIN-028's "externally modified"/"target deleted"
/// markings; D-137's round-1 P1-1, landed by T-257): the watch
/// service's last recorded flags, read from the one
/// [`file_watch::FileWatchState::snapshot`] map this command took
/// after its blocking probes (the `dirty_verdict` staleness rule).
///
/// The shape mirrors [`crate::app_support::dirty_verdict`], with the
/// watch set's own second row-decidable half: SYS-007's watch set
/// is the ACTIVE, AVAILABLE projects', and the service's full pass
/// PRUNES every leaver from its cache (an archived or unavailable
/// project contributes no verdict — `blocking_half` excludes both
/// from the covered set). This command probes availability itself,
/// fresher
/// than the cache's last pass, so the row half is decided from the
/// row's `state` AND this response's own `available` fact — BEFORE
/// the cache — and the window between a folder dying (or a row being
/// archived — `project_archive`, since T-108) and the next full
/// pass's prune
/// cannot leak a stale marking onto a column that shows
/// unavailable/archived. An active, available project the service
/// has not observed (before its first pass, a service that never
/// started) reads as the clean baseline `(false, false)` — the
/// service's own diff rule (absent ≡ clean), one truth with the
/// `state://file-changed` event. A consumer reconciling the event
/// with this read treats the read as the truth; the event updates,
/// the read corrects — the same at-least-once posture as the dirty
/// read above.
fn watch_verdict(
    flags: &std::collections::HashMap<String, (bool, bool)>,
    project: &eunomia_store::projects::Project,
    available: bool,
) -> (bool, bool) {
    match (project.state, available) {
        // SYS-007: archived or unavailable rows are outside the watch
        // set; the row decides alone, whatever a stale cache entry
        // says.
        (ProjectState::Archived, _) | (ProjectState::Active, false) => (false, false),
        // Active and available: the service's last recorded pair,
        // clean baseline for the not-yet-observed.
        (ProjectState::Active, true) => flags
            .get(project.id.as_str())
            .copied()
            .unwrap_or((false, false)),
    }
}

/// SYS-010's lost-watch notice as `projects_list` serves it per row
/// (D-155): the watch service's last recorded refusal class for the
/// project's target file, `None` when nothing was lost — the
/// non-blocking notice the UI renders from this carrier. The shape
/// mirrors [`watch_verdict`] with the same second row-decidable
/// half: SYS-007's watch set is the ACTIVE, AVAILABLE projects', so
/// an archived row or a row this response just probed unavailable
/// reads `None` BEFORE the cache — "lost from observation" would be
/// a lie for a file that is not supposed to be watched (the stale
/// window between a folder dying and the next full pass's prune
/// cannot leak a lost-watch notice onto a column that shows
/// unavailable/archived). An active, available project the service
/// has not observed (before its first pass, a service that never
/// started, recovery mode) reads `None` too — the clean baseline,
/// one truth with the service's own recording rule. A consumer
/// re-reading this notice treats the read as the truth; it is a
/// poll, never an event.
fn unwatched_reason(
    recorded: Option<&str>,
    project: &eunomia_store::projects::Project,
    available: bool,
) -> Option<String> {
    match (project.state, available) {
        // SYS-007: outside the watch set by design — nothing to lose.
        (ProjectState::Archived, _) | (ProjectState::Active, false) => None,
        // Active and available: the recorded refusal class, if any.
        (ProjectState::Active, true) => recorded.map(str::to_owned),
    }
}

/// Takes the one [`file_watch::FileWatchState::unwatched_projects`]
/// read a `projects_list` call serves its rows from: the recorded
/// lost-watch classes keyed by project id, in their wire spellings.
/// A missing state (an uninitialized-app bug — `setup` manages it
/// before anything that could fail, recovery mode included) answers
/// the empty map, the no-losses baseline — the [`DirtyState`]
/// degrade posture, never a failed read over display flags.
fn unwatched_reasons_of<R: Runtime>(
    app: &AppHandle<R>,
) -> std::collections::HashMap<String, String> {
    app.try_state::<file_watch::FileWatchState>()
        .map(|state| {
            state
                .unwatched_projects()
                .into_iter()
                .map(|(id, kind)| (id, file_watch::refusal_wire_class(kind).to_owned()))
                .collect()
        })
        .unwrap_or_default()
}

/// Takes the one [`file_watch::FileWatchState::snapshot`] read a
/// `projects_list` call serves its rows from: the managed state's
/// current verdicts keyed by project id. A missing state (an
/// uninitialized-app bug — `setup` manages it before anything that
/// could fail, recovery mode included) answers the empty map, the
/// clean baseline for every row — the [`DirtyState`] degrade
/// posture, never a failed read over display flags.
fn watch_verdicts_of<R: Runtime>(
    app: &AppHandle<R>,
) -> std::collections::HashMap<String, (bool, bool)> {
    app.try_state::<file_watch::FileWatchState>()
        .map(|state| {
            state
                .snapshot()
                .into_iter()
                .map(|change| {
                    (
                        change.project_id,
                        (change.external_changed, change.file_deleted),
                    )
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Runs the D-084 availability probe and shapes its verdict onto the
/// wire pair: the flag, plus the reason string when the folder failed
/// (D-09/MAIN-028 mark an unavailable project with "an icon and
/// text" — the text needs the failure class). The spellings are the
/// wire's own snake_case names of the probe's verdicts, not stored
/// database cells — single-sourced in [`crate::availability::Verdict::probe`]
/// (T-079) so the column this command serves and the
/// `state://project-availability` event can never drift apart.
fn availability_of(root: &Path) -> (bool, Option<String>) {
    let verdict = crate::availability::Verdict::probe(root);
    (verdict.available, verdict.unavailable_reason)
}

// ---------------------------------------------------------------------------
// `project_get` (T-382, §7.10 Projects module, §7.1 PRJ-008/PRJ-012,
// §6.9; the write twin `project_update`/D-204; the per-entity-read
// pattern `variant_get`/D-198; the readings D-293; the `archived_at`
// widening D-446/T-481)
// ---------------------------------------------------------------------------

/// One extra-file option on the `project_get` wire (§7.5 scheme A,
/// §6.5): the include flag and where the "read this file" line goes —
/// the WRITE side's [`crate::project_update::ExtraFilePatch`] shape
/// mirrored serializable, so the modal's prefill feeds its patch
/// member-for-member without a conversion (D-293 reading 3). The
/// `position` travels in its stored spelling (`"start"`/`"end"`), the
/// way every closed vocabulary crosses this boundary
/// ([`ProjectColumnEntry`] rule).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProjectExtraFile {
    /// Whether the line is added at all.
    pub(crate) enabled: bool,
    /// Where the line is added — the stored `"start"` or `"end"`.
    pub(crate) position: String,
}

/// The `project_get` answer (§7.10, the readings D-293): the stored
/// row's PRJ-008 prefill set — the §6.9 editable fields, the
/// read-only `path`/`added_via` facts, the PRJ-012 write
/// configuration in the [`crate::project_update::ExtraFilePatch`]
/// member shape, and the PRJ-008 stamp — plus `state`, the stored
/// row's own teller (the D-198 answer shape, not a rendered
/// control). Exactly the fields the settings modal shows and nothing
/// else: no `sort_order` (the matrix's fact, `projects_list` serves
/// it), no `last_synced_hash` (the sync's internal state), no
/// timestamps the modal does not render — ONE documented exception
/// (D-446): `archived_at`, the archived-projects window's own stamp
/// fact, rides this read the T-463 way (the read serves the ask that
/// needs it; the window's per-row fan-out already runs here). The
/// write twin's field set and the answer's are one vocabulary:
/// prefill → patch without a conversion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectGetResult {
    /// The row id (UUIDv7 TEXT, DB-002) — the id the caller sent and
    /// the identity [`crate::project_update`] patches through.
    pub(crate) id: String,
    /// The display name (§6.9, 1–100 after trimming).
    pub(crate) name: String,
    /// The color-badge label, 1–6 visible characters (DB-042).
    pub(crate) label: String,
    /// The palette color (DB-040) as its stored member string.
    pub(crate) color: String,
    /// The free-text description (§6.9, ≤1000 characters) — the one
    /// §6.9 field no other project read serves (`projects_list`'s
    /// column entry carries none; the modal's textarea prefills from
    /// this).
    pub(crate) description: String,
    /// The canonical repository root (DB-030) — PRJ-008's read-only
    /// fact ("the path cannot be changed": the write side has no
    /// surface for it, the read serves it for display).
    pub(crate) path: String,
    /// How the project was registered (§6.2): `"manual"` or `"scan"`
    /// — PRJ-008's other read-only fact, in its stored spelling.
    pub(crate) added_via: String,
    /// The project's own scheme (PRJ-012) — `"A"`, `"B"` or `"C"`.
    pub(crate) scheme: String,
    /// The project's own target file (PRJ-012) — `"AGENTS.md"` or
    /// `"CLAUDE.md"`.
    pub(crate) base_name: String,
    /// The `AGENTS.local.md` hint option (PRJ-012), the write side's
    /// object shape.
    pub(crate) extra_local: ProjectExtraFile,
    /// The `AGENTS.project.md` hint option (PRJ-012), the write
    /// side's object shape.
    pub(crate) extra_project: ProjectExtraFile,
    /// `active` or `archived` (§6.2 CHECK vocabulary) — answered AS
    /// STORED (D-293 reading 1, the D-198 analogy): an archived row
    /// is served with its stored fields and this flag telling which,
    /// so a stale modal re-reading a held id sees the truth instead
    /// of a refusal.
    pub(crate) state: String,
    /// When the row was archived (§6.4, the `archived_at` column),
    /// DB-002 UTC shape; `None` while active — the stored invariant
    /// served as-is. The one field past the modal's set (D-446): the
    /// archived-projects window renders PRJ-013…018's
    /// "Archived <date>" stamp from it through its per-row facts
    /// fan-out; the settings modal ignores it (the write twin's patch
    /// never carried an archive stamp, and the prefill→patch seam
    /// stays member-for-member).
    pub(crate) archived_at: Option<String>,
    /// The last successful sync's time (LOG-007/OUT-020), DB-002 UTC
    /// shape; `None` until the first sync writes it — the
    /// [`ProjectColumnEntry::last_synced_at`] form (the card's "take
    /// the same": one stamp shape on both project reads).
    pub(crate) last_synced_at: Option<String>,
}

impl ProjectGetResult {
    /// Shapes a stored row into its by-id answer: every field read
    /// straight off the store's own row (the DB types never cross the
    /// boundary — the [`ProjectColumnEntry`] rule — but nothing is
    /// derived or defaulted either: the answer IS the row).
    fn from_store(project: eunomia_store::projects::Project) -> Self {
        ProjectGetResult {
            id: project.id,
            name: project.name,
            label: project.label,
            color: project.color,
            description: project.description,
            path: project.path,
            added_via: project.added_via.as_str().to_owned(),
            scheme: project.scheme.as_str().to_owned(),
            base_name: project.base_name.as_str().to_owned(),
            extra_local: ProjectExtraFile {
                enabled: project.extra_local.enabled,
                position: project.extra_local.position.as_str().to_owned(),
            },
            extra_project: ProjectExtraFile {
                enabled: project.extra_project.enabled,
                position: project.extra_project.position.as_str().to_owned(),
            },
            state: project.state.as_str().to_owned(),
            archived_at: project.archived_at,
            last_synced_at: project.last_synced_at,
        }
    }
}

/// Reads the project with this id for the settings modal's prefill
/// (§7.10 Projects module `project_get`; PRJ-008/PRJ-012; the
/// readings D-293): the per-entity read of the `variant_get` house
/// pattern (D-198) — the caller names one id, the answer is exactly
/// that row's modal-relevant truth, and the matrix's list read
/// (`projects_list`) stays lean.
///
/// The answer mirrors the write side's field set
/// (`project_update`'s §6.9 + PRJ-012 patch arguments) member for
/// member, plus the read-only facts the modal shows (`path`,
/// `added_via`) and the stamp — prefill feeds patch without a
/// conversion, and a modal that renders this answer cannot wipe the
/// stored scheme/extra configuration by saving defaults (the card's
/// own motivation: the write side landed, the read side is what
/// keeps a naive save honest). One field rides past the modal's set
/// (D-446): `archived_at`, the archive window's stamp fact — `None`
/// on an active row, the stored stamp on an archived one, so the
/// prefill→patch seam is untouched either way.
///
/// An archived project is answered AS STORED (D-293 reading 1, the
/// D-198 analogy): `projects_list` serves both states (behind its
/// `include_archived` flag; DB-014), so the id is a first-class
/// identity, `state` tells the caller which arm it read, and a stale
/// modal sees the truth instead of a refusal. An id no row matches is
/// the typed `E_VALIDATION` refusal naming `project_id`, the id
/// echoed bounded (the id-addressed project family's shape since
/// T-108/D-115).
///
/// A pure read (the `variant_get`/`sync_status` shape): one
/// [`Db::run`] transaction over the store's by-id reader, no SYS-005
/// gate (§5.4 scopes it to the project-*changing* commands — a read
/// during a sync is safe, the `projects_list` posture), no journal
/// (D-051: reads journal nothing). Recovery mode answers the honest
/// [`managed_db`] fallback.
///
/// Failures reach the log with their §10 code
/// ([`logging::project_get_failed`] — the wrapper's single
/// `inspect_err`, so the in-transaction refusal rides the same edge
/// as the executor's own failures; T-418 closed the D-293 reading-6
/// deviation); a successful read is never journaled and logs nothing
/// (reading is not an event — the `activity_list` rationale).
#[tauri::command]
#[specta::specta]
pub(crate) async fn project_get<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
) -> Result<ProjectGetResult, AppError> {
    project_get_impl(app, project_id)
        .await
        .inspect_err(logging::project_get_failed)
}

/// The body of [`project_get`] (the family's split shape): the
/// missing database and the by-id read are the only failure paths —
/// the unknown-id refusal is decided INSIDE the transaction, where
/// the read runs (the `variant_get` shape, D-198).
///
/// Complexity over untrusted input: the id is one indexed lookup;
/// the answer copies the row the store read (linear in the row's own
/// text, §6.9's bounds).
async fn project_get_impl<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
) -> Result<ProjectGetResult, AppError> {
    let database = managed_db(&app)?;
    database
        .run(move |transaction| {
            // The store's by-id reader serves active and archived rows
            // alike (D-293 reading 1): the answer carries the state,
            // the caller reads it.
            let project = eunomia_store::projects::get(transaction, &project_id)
                .map_err(projects_store_to_app_error)?
                // The typed refusal of the id-addressed project family's
                // shape (D-115's bounded echo): caller input that names
                // no row — nothing was written, nothing was read.
                .ok_or_else(|| {
                    rejected_field(
                        "project_id",
                        &bounded_echo(&project_id),
                        "no project has this id",
                    )
                })?;
            Ok(ProjectGetResult::from_store(project))
        })
        .await
}

// ---------------------------------------------------------------------------
// `project_add_manual` (T-074, §7.10 Projects module, §7.1
// PRJ-001/003/004/010/012, §6.9, §8 S1, §5.6 SEC-003, DB-015/DB-030/
// DB-042, D-07/D-08/D-29, LOG-001…004, D-051)
// ---------------------------------------------------------------------------

/// The `project_add_manual` response: a typed outcome string plus the
/// one payload arm that outcome carries — a struct with a
/// discriminant (not a tagged enum) in the `ActivityEntry` house
/// shape: closed vocabularies travel as strings, every field is a
/// wire primitive, and the arms are `Option` fields the UI switches on
/// with its outcome string (the `markdown_preview` DTO precedent for
/// "one response, several meanings").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectAddResult {
    /// What the flow answered, one of `"added"`, `"repo_root_offered"`,
    /// `"duplicate_active"`, `"archived_duplicate"` (PRJ-001/003/004,
    /// DB-015): only failures are `Err` — the three non-add outcomes
    /// are typed answers about the user's folder, not errors of the
    /// operation (§10 has no code for "already there"; the D-096
    /// refusal-not-500 rule).
    pub(crate) outcome: String,
    /// The created row — the `"added"` arm only.
    pub(crate) project: Option<AddedProject>,
    /// The repository root the app offers instead of the picked
    /// subfolder (PRJ-003/D-08), the `"repo_root_offered"` arm only.
    /// The confirm call re-sends the SAME picked path with
    /// `accept_repo_root: true`; the root is re-derived inside the
    /// command, so SEC-003's letter (the picked folder is what the
    /// dialog chose) is never widened by an app-derived path
    /// (D-100's recorded rule).
    pub(crate) offered_root: Option<String>,
    /// The already-registered project the answer is about — the
    /// `"duplicate_active"` and `"archived_duplicate"` arms (the
    /// latter is the restore offer: the id is what the future
    /// `project_restore` command takes, PRJ-013…018).
    pub(crate) existing: Option<ExistingProject>,
}

impl ProjectAddResult {
    /// The `"added"` arm around a freshly created row and the §6.9
    /// write-access warning the post-commit probe answered (if any).
    fn added(project: &eunomia_store::projects::Project, warning: Option<String>) -> Self {
        ProjectAddResult {
            outcome: "added".to_owned(),
            project: Some(AddedProject::from_store(project, warning)),
            offered_root: None,
            existing: None,
        }
    }

    /// The `"repo_root_offered"` arm (PRJ-003): nothing was written.
    fn repo_root_offered(root: &Path) -> Self {
        ProjectAddResult {
            outcome: "repo_root_offered".to_owned(),
            project: None,
            offered_root: Some(root.display().to_string()),
            existing: None,
        }
    }

    /// The duplicate arms (PRJ-001, DB-015): the row the picked
    /// repository's key already belongs to — active is the "message is
    /// shown" case, archived is the "offer to restore" case; the
    /// stored `state` cell tells the two apart. Nothing was written.
    fn duplicate_of(existing: &eunomia_store::projects::Project) -> Self {
        ProjectAddResult {
            outcome: match existing.state {
                ProjectState::Active => "duplicate_active",
                ProjectState::Archived => "archived_duplicate",
            }
            .to_owned(),
            project: None,
            offered_root: None,
            existing: Some(ExistingProject::of(existing)),
        }
    }
}

/// The created project on the `"added"` arm of [`ProjectAddResult`]:
/// the column fields `projects_list` serves plus the write settings
/// the row copied from `default.*` (PRJ-012) — the "Project settings"
/// modal (S1) opens on exactly these facts, and the path is included
/// because PRJ-008 shows it read-only there. No store type crosses the
/// boundary (the `ProjectColumnEntry` rule): the closed vocabularies
/// travel in their stored spellings (`"A"`, `"AGENTS.md"`,
/// `"manual"`). The same DTO is the `"added"` entry's payload of the
/// scan commit (T-077, `scan.rs`) — one wire shape for one created row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct AddedProject {
    /// The row id — the identity every later project command
    /// (`project_update`, `project_archive`, …) addresses.
    pub(crate) id: String,
    /// The canonical repository root (DB-030), the verbatim
    /// canonicalize output stored in `projects.path`.
    pub(crate) path: String,
    /// The display name derived from the root's folder name (§6.9:
    /// 1–100 after trimming; the modal lets the user edit it,
    /// PRJ-008).
    pub(crate) name: String,
    /// The color-badge label, DB-042's derivation of the name (first
    /// up to 6 characters, upper case).
    pub(crate) label: String,
    /// The palette member picked by D-29 (stored spelling).
    pub(crate) color: String,
    /// How the project was registered (§6.2): `"manual"` from
    /// `project_add_manual`, `"scan"` from `scan_commit`.
    pub(crate) added_via: String,
    /// The appended position (DB-005: `MAX(sort_order) + 1` over the
    /// whole table, the repository's own append), saturated at
    /// `u32::MAX` — specta forbids 64-bit integers on the TS wire
    /// (the `ActivityEntry.id` decision, D-049).
    pub(crate) sort_order: u32,
    /// The project's own scheme, copied from `default.scheme`
    /// (PRJ-012/DEF-005: later default changes never reach it).
    pub(crate) scheme: String,
    /// The project's own target file, copied from
    /// `default.base_name`.
    pub(crate) base_name: String,
    /// The `AGENTS.local.md` hint flag, copied from
    /// `default.extra_local`.
    pub(crate) extra_local_enabled: bool,
    /// The `AGENTS.local.md` hint position, copied from
    /// `default.extra_local`.
    pub(crate) extra_local_position: String,
    /// The `AGENTS.project.md` hint flag, copied from
    /// `default.extra_project`.
    pub(crate) extra_project_enabled: bool,
    /// The `AGENTS.project.md` hint position, copied from
    /// `default.extra_project`.
    pub(crate) extra_project_position: String,
    /// The §6.9 write-access warning — "Write access is checked when
    /// adding (warning)": the project IS added; this carries the
    /// D-094 verdict class (`folder_not_writable`, `file_read_only`)
    /// when the probe refused. `None` when the folder is writable, and
    /// deliberately also when the probe could not answer (a refusal is
    /// not a rights verdict, D-090) — the sync preflight re-checks
    /// before any write (§6.9, error there).
    pub(crate) write_access_warning: Option<String>,
}

impl AddedProject {
    /// Shapes a stored row into its wire form around the probe's
    /// warning. `pub(crate)` for the scan commit's `"added"` entries
    /// (T-077): both add flows serve one created row the same way.
    pub(crate) fn from_store(
        project: &eunomia_store::projects::Project,
        warning: Option<String>,
    ) -> Self {
        AddedProject {
            id: project.id.clone(),
            path: project.path.clone(),
            name: project.name.clone(),
            label: project.label.clone(),
            color: project.color.clone(),
            added_via: project.added_via.as_str().to_owned(),
            sort_order: u32::try_from(project.sort_order).unwrap_or(u32::MAX),
            scheme: project.scheme.as_str().to_owned(),
            base_name: project.base_name.as_str().to_owned(),
            extra_local_enabled: project.extra_local.enabled,
            extra_local_position: project.extra_local.position.as_str().to_owned(),
            extra_project_enabled: project.extra_project.enabled,
            extra_project_position: project.extra_project.position.as_str().to_owned(),
            write_access_warning: warning,
        }
    }
}

/// The already-registered project of the two duplicate arms (PRJ-001,
/// DB-015): what the message names, and the id the archived arm's
/// restore offer (`project_restore`, T-109) calls back with. The scan
/// commit's `"already_added"`/`"archived"` entries carry the same
/// view (T-077).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ExistingProject {
    /// The existing row's id.
    pub(crate) id: String,
    /// Its display name (the duplicate message names the project).
    pub(crate) name: String,
    /// Its registered canonical path.
    pub(crate) path: String,
    /// `active` or `archived` — which duplicate arm this is.
    pub(crate) state: String,
}

impl ExistingProject {
    /// The wire view of one already-registered row — the constructor
    /// behind both duplicate arms of the manual add and the scan
    /// commit's non-add entries (T-077).
    pub(crate) fn of(project: &eunomia_store::projects::Project) -> Self {
        ExistingProject {
            id: project.id.clone(),
            name: project.name.clone(),
            path: project.path.clone(),
            state: project.state.as_str().to_owned(),
        }
    }
}

/// Registers the folder the user picked in the system dialog as a
/// project (§7.10 Projects module `project_add_manual`, the D-009
/// fixed name; §7.1 PRJ-001; scenario S1).
///
/// `path` is the folder the UI's `dialog_pick_folder` answer named,
/// and the command's first act is the SYS-005 sync gate on it —
/// while a sync holds `sync_running`, the answer is the typed
/// `E_SYNC_RUNNING` refusal before anything else runs (see
/// [`reject_during_sync`]); with the flag down, the SEC-003 gate —
/// [`session_paths::validate_ui_path`], the T-073/D-100 boundary —
/// is the first per-input act: a path that neither canonicalizes
/// onto a registered project nor onto a folder picked in this
/// session is rejected with `E_VALIDATION` before anything else
/// runs (a foreign folder never reaches the `.git` check, the
/// database, or the disk probes).
///
/// The spec flow, in order (S1: "pick a folder, `.git` check,
/// duplicate check, create the entry with default settings and a
/// color by D-29"):
///
/// 1. **Repository root** (PRJ-003/D-08, blocking pool):
///    [`eunomia_fs::paths::find_git_root`] from the canonical pick —
///    a subfolder resolves to its repository's canonical root
///    (nearest root wins, D-06). A folder outside any repository is
///    §10's `E_NOT_A_REPO`; a probe the OS refused is
///    `E_PROJECT_UNAVAILABLE` with the OS facts ("could not check" is
///    not "not a repo", D-090); a root whose canonical form is not
///    valid UTF-8 is the D-086-addendum encoding rejection (keys and
///    stored paths are lossless), the same envelope the dialog and
///    session gates answer.
/// 2. **The root offer** (PRJ-003): when the picked folder is a
///    subfolder and `accept_repo_root` is not `Some(true)`, the answer
///    is the `"repo_root_offered"` arm — the app *offers* the root,
///    it does not silently register a different folder than the one
///    the user picked. Nothing is written. The UI's confirm re-sends
///    the same picked path with the flag; the root is re-derived
///    (idempotent converge), so SEC-003's allowlist is never widened
///    with an app-derived path (D-100).
/// 3. **Fields** (§6.9), through the shared
///    [`ProjectFields::derive`] — the one implementation the scan
///    commit (T-077) calls too: the name defaults to the root's
///    folder name (`validate_name`) and the label to DB-042's
///    derivation of it (`default_label`, then `validate_label` — the
///    recorded edge where a control-character prefix derives an
///    unstorable label is an `E_VALIDATION` naming the field, not a
///    panic). The description enters as the empty constant (the add
///    flow collects none, §7.1) through `validate_description` — the
///    D-151 NUL addendum's save boundary: the stored value is
///    validator-passed by construction, the silent `U+0000` strip
///    included.
/// 4. **One transaction** (D-037, D-051, §6.9 "the whole operation
///    runs in one transaction"): the DB-015 duplicate check
///    (`find_by_path_key`, either state — active answers the
///    `"duplicate_active"` message, archived the
///    `"archived_duplicate"` restore offer; both typed answers, no
///    error, nothing written); then the shared [`register_project`]
///    — the four write settings copied from `default.*`
///    (PRJ-012/DEF-005, read inside the transaction so a concurrent
///    `settings_set` cannot split the copy from the create); the D-29
///    color over the ACTIVE projects' colors; `create` (the
///    repository appends `sort_order`); and the `project.added`
///    journal entry (LOG-001…004, info/user/ok, entity project)
///    **inside the same transaction** — a rolled-back add leaves no
///    entry claiming it happened. The
///    SYS-005 sync gate runs before the whole flow (the command's
///    first act above): during a sync the add answers
///    `E_SYNC_RUNNING` and nothing is written; the spec's own
///    project-*editing* list joins the same gate — `project_update`
///    since T-106, `project_relink` since T-110, and
///    `project_remove` and P1 `backup_restore` as they land.
/// 5. **Write-access warning** (§6.9, T-063/D-094): after the commit,
///    [`eunomia_fs::write_access::check_write_access`] over the
///    root's future target file, on the blocking pool (never inside
///    the transaction — a dead drive must not hold the one database
///    lock, the D-096 probe-order rule). The verdict travels as the
///    response's `write_access_warning`; the project stays added.
/// 6. **The watch refresh** (§5.7 SYS-007, T-257/D-137's follow-up
///    2): the committed row joins the watched set, so the answer
///    waits for one FULL pass through
///    [`file_watch::refresh_after_mutation`] — the BOUNDED twin of
///    the seam the sync pipeline runs after its writes (the same
///    `Refresh` command and ack, never a second refresh path; the
///    budget since T-280/D-156, so a pass stuck on a dead mount
///    degrades instead of hanging this answer), on the service task,
///    its blocking half on the pool. The
///    refresh is never-fatal aftermath (D-138's watch posture): the
///    project IS added whatever the pass answers — a refusal or the
///    budget's expiry degrades with its class-only warn
///    ([`logging::file_watch_mutation_refresh_degraded`], T-278: the
///    gone service, the pass's §10 failure, the timeout — one line
///    per command; the command is the episode), and the next anchor
///    (an availability change, a debounced file event, the next sync
///    or mutation) re-converges the set, because every full pass
///    re-derives it from the project table. The other SYS-005-gated
///    mutations change no watched file (`projects_reorder` moves
///    sort_order, `exclusion_remove` touches no project row) and run
///    no refresh; the spec's scheme/name/restore/relink commands call
///    the same seam (`project_update`'s arm since T-107,
///    `project_restore`'s since T-109, `project_relink`'s since
///    T-110), and the archive (T-108) is the deliberate non-member:
///    the leaver exits the set at the next anchor's pass.
///
/// Failures reach the log with their §10 code
/// ([`logging::project_add_failed`]); the three typed non-add
/// outcomes log nothing (nothing happened), and a successful add is
/// the journal entry itself (the D-051 mirror policy — info+user+ok
/// is not mirrored to the file log).
#[tauri::command]
#[specta::specta]
pub(crate) async fn project_add_manual<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    accept_repo_root: Option<bool>,
) -> Result<ProjectAddResult, AppError> {
    project_add_manual_impl(app, path, accept_repo_root)
        .await
        .inspect_err(logging::project_add_failed)
}

/// The body of [`project_add_manual`], split so the one logging edge
/// covers every failure path (the `activity_list` shape) — including
/// the SEC-003 rejection, which fires before anything else.
/// `pub(crate)` for the ipc suite's call-site logging tests (T-278),
/// which drive it directly on the test thread so the thread-local
/// capture sees its own lines (the `pipeline_refusal` precedent; a
/// real-IPC invoke runs on runtime threads the capture cannot see).
pub(crate) async fn project_add_manual_impl<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    accept_repo_root: Option<bool>,
) -> Result<ProjectAddResult, AppError> {
    // SYS-005 (§5.4): the mode gate runs before everything — while a
    // sync holds `sync_running`, the add is refused with
    // `E_SYNC_RUNNING` whatever the input is (see
    // `reject_during_sync`; the SEC-003 gate below is the input gate
    // and still never lets a foreign folder through — during a sync
    // the foreign path simply meets the mode answer first).
    reject_during_sync(&app)?;
    // SEC-003 (§5.6): the input gate. The canonical form comes back
    // from the check; the walk below then re-resolves that
    // already-canonical form (its own first step, D-086) — idempotent
    // for the normal case, and equality with the pick stays byte
    // equality on canonical forms.
    let picked = session_paths::validate_ui_path(&app, &path).await?;
    // PRJ-003/D-08: the walk-up over live folders is blocking I/O
    // (SYS-001) — a dead mount must not stall an async worker.
    let walked = picked.clone();
    let root =
        tauri::async_runtime::spawn_blocking(move || eunomia_fs::paths::find_git_root(&walked))
            .await
            .map_err(db::join_failure_to_app_error)?
            .map_err(|source| repo_lookup_failed(&source))?;
    // The database every non-offer answer needs, resolved BEFORE the
    // offer branch so recovery mode answers consistently: a picked
    // folder of any depth gets the honest `NoDatabase` state answer,
    // not an offer whose confirm could only fail the same way (the
    // round-1 review finding).
    let database = managed_db(&app)?;
    // PRJ-003: a subfolder is *offered* the root, never silently
    // re-registered — the confirm call re-sends this same picked path
    // with the flag (see the command docs for the SEC-003 reasoning).
    if root != picked && accept_repo_root != Some(true) {
        return Ok(ProjectAddResult::repo_root_offered(&root));
    }
    // The §6.9 fields plus the identity — the shared "Fields" step
    // (see the command docs, step 3); the rejection of an unstorable
    // derived field is the `E_VALIDATION` envelope naming the field.
    let fields = ProjectFields::derive(&root)?;

    // The transaction half: everything the operation writes happens in
    // one `Db::run` (D-037). The probe keeps its own copy of the root
    // outside.
    let probe_root = root.clone();
    let outcome = database
        .run_with_mirror(move |transaction, mirror| {
            // DB-015: the key is unique across active AND archived
            // rows, and the check runs inside the operation's own
            // transaction — the same single-connection serialization
            // D-037 gives every writer, so the create below cannot
            // race past it.
            if let Some(existing) =
                eunomia_store::projects::find_by_path_key(transaction, &fields.path_key)
                    .map_err(projects_store_to_app_error)?
            {
                return Ok(AddOutcome::Refused(ProjectAddResult::duplicate_of(
                    &existing,
                )));
            }
            // The shared create step (see the command docs, step 4):
            // the PRJ-012 copy and D-29's input are read HERE, inside
            // the transaction, so the copy is atomic with the create
            // (a concurrent `settings_set` cannot split them).
            let defaults = WriteDefaults::load(transaction)?;
            let mut occupancy = ColorOccupancy::load(transaction)?;
            Ok(
                match register_project(
                    transaction,
                    mirror,
                    &fields,
                    eunomia_store::projects::AddedVia::Manual,
                    &defaults,
                    &mut occupancy,
                )? {
                    Registered::Created(created) => AddOutcome::Created(created),
                    // The one write race the check above cannot
                    // produce (one connection serializes every writer,
                    // D-037) — and if it ever fires anyway, the honest
                    // answer is the SAME typed duplicate outcome, not
                    // the read-command fallback whose diagnostic would
                    // misname the flow and whose `E_DB_LOCKED` code
                    // would invite a retry (the round-1 review finding
                    // of D-103). Convergence, never a masked conflict.
                    Registered::Existing(existing) => {
                        AddOutcome::Refused(ProjectAddResult::duplicate_of(&existing))
                    }
                },
            )
        })
        .await?;
    match outcome {
        // The typed refusals: nothing was written, and nothing logs —
        // the flow answered a question about the user's folder.
        AddOutcome::Refused(result) => Ok(result),
        AddOutcome::Created(project) => {
            // §6.9's "checked when adding (warning)": the probe runs
            // after the commit, on the blocking pool (a dead drive
            // delays only this response — the D-096 probe-order rule),
            // over the root's future target file — scheme C writes
            // `<STEM>.project.md` and never touches the main file
            // (D-20), so the probe asks about the file the app will
            // actually write (the round-1 review finding: probing
            // `base_name` mis-targets every scheme-C project). The
            // project stays registered whatever the verdict. The row's
            // write settings are core's own types (D-543), so
            // `target_file_name` takes them directly.
            let target = probe_root.join(eunomia_core::project::target_file_name(
                project.scheme,
                project.base_name,
            ));
            let warning = tauri::async_runtime::spawn_blocking(move || {
                eunomia_fs::write_access::check_write_access(&target)
                    .err()
                    .as_ref()
                    .and_then(write_access_warning)
            })
            .await
            .map_err(db::join_failure_to_app_error)?;
            // Step 6 — the watch refresh (§5.7 SYS-007, T-257): the
            // committed row joins the watched set, so one FULL pass
            // runs through the mutation seam — the same awaited pass
            // the sync pipeline runs after its writes (one refresh
            // path). When the pass answers within the budget, the
            // converged set and the emitted first-observation diff
            // are in place by the time the answer lands (a
            // pre-existing differing target file is therefore
            // already reported, SYS-008's literal reading); on
            // expiry the verdict arrives with the NEXT anchor's
            // event/read instead (D-144's reconciliation rule).
            // BOUNDED since T-280 (D-156): the interactive
            // answer waits at most the recorded budget — a pass
            // stuck on a dead mount degrades instead of hanging
            // the response, and the pass keeps converging on the
            // service task whatever this caller does. NEVER-FATAL
            // (the command docs' step 6): the project IS added
            // whatever the pass answers — the refusal arms below
            // (recovery mode is unreachable here, the flow holds a
            // database; the real case is a watcher backend that
            // refused to start, when no service task exists and the
            // send fails fast) degrade with their class-only warn,
            // and the next watch anchor re-converges the set (the
            // warn line is `file_watch_mutation_refresh_degraded`,
            // T-278 — the D-156 addendum's class set: gone, the
            // pass's §10 failure, the timeout; every class the caller
            // OBSERVES is logged exactly once — a pass failure the
            // budget outlives answers the timeout here and is logged
            // nowhere else, the D-156 addendum's recorded window).
            if let Err(refused) = file_watch::refresh_after_mutation(&app).await {
                logging::file_watch_mutation_refresh_degraded(&refused);
            }
            Ok(ProjectAddResult::added(&project, warning))
        }
    }
}

/// The transaction half of [`project_add_manual`]: the created row, or
/// the typed refusal the duplicate check answered (the wire result is
/// built around either once the probe has run).
enum AddOutcome {
    /// The row was created and journaled; the commit is the caller's
    /// `Db::run`.
    Created(eunomia_store::projects::Project),
    /// The duplicate check answered instead — active message or
    /// archived-restore offer; nothing was written.
    Refused(ProjectAddResult),
}

// ---------------------------------------------------------------------------
// `exclusions_list` and `exclusion_remove` (T-078, §7.10 Projects
// module, §6.4 "Path exclusion", D-10/PRJ-013…018, LOG-001…004, D-051,
// D-093, D-098)
// ---------------------------------------------------------------------------

/// One path exclusion on the `exclusions_list` wire (§6.2
/// `project_exclusions`, the D-10 "Excluded paths" screen): the §6.2
/// row's every column as a wire primitive — the `ActivityEntry` rule
/// that no store type crosses the boundary, with the closed
/// vocabulary (`reason`) in its stored spelling the way the
/// settings/action-log DTOs carry theirs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ExclusionEntry {
    /// The row id (UUIDv7 TEXT, DB-002) — the identity
    /// `exclusion_remove` addresses; the screen's "Remove" button
    /// calls back with it, never with a path.
    pub(crate) id: String,
    /// The canonical path (DB-030), stored verbatim — the screen's
    /// display text: an exclusion IS a path fact.
    pub(crate) path: String,
    /// The identity key (DB-030/DB-031) — the string the scan
    /// registry's excluded set holds (ALG-053, D-098), carried so the
    /// scan UI can correlate a skipped repository with its exclusion
    /// row without re-deriving the key. A pure text transform of
    /// `path` (the `path_key` function, D-086): no fact the path
    /// itself does not already carry.
    pub(crate) path_key: String,
    /// Why the path is excluded (§6.2 CHECK vocabulary):
    /// `"removed_scanned"` or `"manual"`, the stored spelling.
    pub(crate) reason: String,
    /// When the exclusion was created, DB-002 UTC ISO-8601.
    pub(crate) created_at: String,
}

impl ExclusionEntry {
    /// Shapes a stored exclusion row into its wire form.
    fn from_store(exclusion: eunomia_store::projects::Exclusion) -> Self {
        ExclusionEntry {
            id: exclusion.id,
            path: exclusion.path,
            path_key: exclusion.path_key,
            reason: exclusion.reason.as_str().to_owned(),
            created_at: exclusion.created_at,
        }
    }
}

/// Lists the excluded paths for the D-10 "Excluded paths" screen
/// (§7.10 Projects module `exclusions_list`; §6.4: a path exclusion
/// is what keeps an archived scan-found project from resurfacing as a
/// scan candidate, PRJ-013…018).
///
/// The read runs through the [`Db::run`] executor like every database
/// command (D-037), one transaction off the async runtime, and
/// answers in the repository's own stable order — `created_at`, the
/// UUIDv7 id second: oldest first, insertion order inside one
/// millisecond. A fresh database answers an empty list — the screen's
/// empty state, not an error and not a null payload. Recovery mode
/// (no database) answers the honest [`managed_db`] fallback, never a
/// pretend-empty list that would lie about the exclusions table being
/// empty (the `projects_list` rule).
///
/// SEC-003 note: the response carries the database's own path facts
/// out to the UI, but the command accepts NO path input — there is
/// nothing to gate, and no UI-typed path can reach the filesystem or
/// the store through it. The inverse direction (`exclusion_remove`)
/// is id-addressed for the same reason.
///
/// A successful read is never journaled (the `activity_list`
/// rationale: reading is not an event); failures reach the log with
/// their §10 code ([`logging::exclusions_list_failed`]).
#[tauri::command]
#[specta::specta]
pub(crate) async fn exclusions_list<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ExclusionEntry>, AppError> {
    exclusions_list_impl(app)
        .await
        .inspect_err(logging::exclusions_list_failed)
}

/// The body of [`exclusions_list`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
async fn exclusions_list_impl<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ExclusionEntry>, AppError> {
    let database = managed_db(&app)?;
    database
        .run(move |transaction| {
            eunomia_store::projects::list_exclusions(transaction)
                .map(|rows| rows.into_iter().map(ExclusionEntry::from_store).collect())
                .map_err(projects_store_to_app_error)
        })
        .await
}

/// Physically deletes one path exclusion (§7.10 Projects module
/// `exclusion_remove`; §6.4's one physical-delete entity — "the path
/// is found by a scan again"): the D-10 "Excluded paths" screen's
/// "Remove" button.
///
/// `id` is a row id from [`exclusions_list`] — the command is
/// id-addressed and accepts no path, by design (SEC-003's spirit: a
/// row is chosen from the screen's own list, and no UI-typed path can
/// become a filesystem or store fact through this command). An id
/// that matches no row is the typed `E_VALIDATION` refusal naming the
/// field — a stale screen or a replayed click; the whole operation is
/// rejected and nothing is written. The end state converges either
/// way (the path is not excluded), and the refusal leaves no partial
/// state behind, so a retry after a refresh is always safe (the
/// make-operations-idempotent rule: the store's `delete_exclusion`
/// owns the same rule one layer down — an absent row deletes
/// nothing). While a sync holds the global `sync_running` flag, the
/// removal is refused up front with the typed `E_SYNC_RUNNING`
/// envelope instead (SYS-005, [`reject_during_sync`]) — nothing is
/// written, and the screen's retry after the run ends converges.
///
/// One transaction (D-037/D-051, §6.9 "the whole operation runs in
/// one transaction"): the by-id lookup through the repository's
/// ordered list (the store's public face has no by-id read, D-093;
/// the list is exactly the screen's own data, screen-sized), the
/// physical `DELETE`, and the journal entry — an `exclusion.removed`
/// record at info/user/ok whose entity columns name the removed row
/// (`EntityType::Exclusion` + its id) and whose `Details::File`
/// carries the removed path (SEC-008 permits paths, and it is exactly
/// the fact the screen shows). The member is the D-106 tracked
/// follow-up, landed by D-119: until it, this command journaled
/// `project.changed` with no entity — the frozen vocabulary's only
/// defensible shape — and those legacy rows keep reading unchanged
/// (both spellings are members of the same closed vocabulary; the
/// store's compatibility test pins the old shape beside the new).
/// `project_id` stays unset either way (no project row is involved;
/// `manual` exclusions have none). A failure between the writes rolls
/// both back: the journal never claims a removal that did not commit
/// (the D-051 in-transaction rule, pinned here in the settings
/// rollback test's shape).
///
/// Failures reach the log with their §10 code
/// ([`logging::exclusion_remove_failed`]); a successful removal is
/// the journal entry itself (the D-051 mirror policy — info+user+ok
/// is not mirrored to the file log).
#[tauri::command]
#[specta::specta]
pub(crate) async fn exclusion_remove<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<(), AppError> {
    exclusion_remove_impl(app, id)
        .await
        .inspect_err(logging::exclusion_remove_failed)
}

/// The body of [`exclusion_remove`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
async fn exclusion_remove_impl<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), AppError> {
    // SYS-005 (§5.4): a path exclusion is a project-changing write —
    // while a sync holds `sync_running`, the removal is refused with
    // `E_SYNC_RUNNING` before the database is even resolved (see
    // `reject_during_sync`).
    reject_during_sync(&app)?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            // The by-id lookup: the store's public face is the ordered
            // list (D-093 — no by-id read), which is exactly the data
            // the exclusions screen itself renders, so the find is
            // bounded by the screen's own size.
            let exclusions = eunomia_store::projects::list_exclusions(transaction)
                .map_err(projects_store_to_app_error)?;
            let Some(exclusion) = exclusions.iter().find(|row| row.id == id) else {
                // The typed refusal: caller input that names no row —
                // the honest §10 fit of the frozen registry (no
                // generic not-found code exists; the D-037 fallback
                // would misname a stale screen as a database
                // problem). Nothing was written.
                return Err(rejected_field("id", &id, "no exclusion with this id"));
            };
            // §6.4's physical delete. The store's own NotFound cannot
            // fire here — the row was just read inside this same
            // transaction on the one connection (D-037) — and if it
            // ever does anyway, the shared mapper's fallback keeps
            // the family label instead of guessing.
            eunomia_store::projects::delete_exclusion(transaction, &id)
                .map_err(projects_store_to_app_error)?;
            // The journal entry inside the operation's own transaction
            // (D-051): `exclusion.removed` — the D-106 follow-up shape
            // (D-119): the entity columns name the removed row, the
            // File detail carries its path; no `project_id` (no
            // project row is involved).
            let mut entry = LogEntry::new(
                Action::ExclusionRemoved,
                Level::Info,
                Visibility::User,
                Outcome::Ok,
            );
            entry.entity = Some(Entity {
                kind: EntityType::Exclusion,
                id: exclusion.id.as_str(),
            });
            entry.details = Some(Details::File {
                path: PathBuf::from(&exclusion.path),
            });
            journal_and_record(transaction, &entry, mirror)
                .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))?;
            Ok(())
        })
        .await
}

// ---------------------------------------------------------------------------
// `projects_reorder` (T-080, §7.10 Projects module, §7.1 PRJ-019/020,
// DB-005, LOG-001…004, D-051, D-093)
// ---------------------------------------------------------------------------

/// The three D-093 mismatch forms of a reorder input, counted at the
/// command's own boundary — the active-set twin of the store's
/// [`ProjectsError::ReorderMismatch`] payload (the same three numbers,
/// judged before any write runs).
#[derive(Debug)]
struct ReorderForms {
    /// Input ids that name no active project (an unknown id, or an
    /// archived one — a stale screen's list).
    unknown: Vec<String>,
    /// Active projects the input omits.
    missing: usize,
    /// Ids the input repeats.
    duplicates: usize,
}

impl ReorderForms {
    /// Whether any form is present — the one condition that refuses
    /// the reorder.
    fn any(&self) -> bool {
        !self.unknown.is_empty() || self.missing > 0 || self.duplicates > 0
    }
}

/// Builds the full-table permutation a reorder writes from the stored
/// order and the UI's active list (PRJ-019/020): the new active order
/// is zipped into the stored table order — every slot the stored table
/// fills with an **active** project receives the next id of the input,
/// and every archived row keeps exactly its own slot and `sort_order`
/// (the least destructive reading of D-093/§6.4: archive/restore
/// already keep a row's position, and a column drag must not move the
/// rows the matrix does not even render).
///
/// Returns the permutation plus how many positions actually change —
/// the no-op verdict that keeps a replayed drag from writing (and
/// journaling) anything — or the three mismatch forms when the input
/// does not name the active set exactly once each.
fn composed_reorder<'a>(
    stored: &[(&'a str, bool)],
    ordered_ids: &'a [String],
) -> Result<(Vec<&'a str>, usize), ReorderForms> {
    let mut seen: std::collections::HashSet<&str> =
        std::collections::HashSet::with_capacity(ordered_ids.len());
    let mut duplicates = 0usize;
    for id in ordered_ids {
        if !seen.insert(id.as_str()) {
            duplicates += 1;
        }
    }
    let active: std::collections::HashSet<&str> = stored
        .iter()
        .filter(|(_, is_active)| *is_active)
        .map(|(id, _)| *id)
        .collect();
    let unknown: Vec<String> = ordered_ids
        .iter()
        .filter(|id| !active.contains(id.as_str()))
        .cloned()
        .collect();
    let missing = active.difference(&seen).count();
    let forms = ReorderForms {
        unknown,
        missing,
        duplicates,
    };
    if forms.any() {
        return Err(forms);
    }
    let mut input = ordered_ids.iter().map(String::as_str);
    let mut permutation: Vec<&str> = Vec::with_capacity(stored.len());
    let mut changed = 0usize;
    for (id, is_active) in stored {
        let new_id = if *is_active {
            input
                .next()
                .expect("the input names exactly the active set")
        } else {
            *id
        };
        if *id != new_id {
            changed += 1;
        }
        permutation.push(new_id);
    }
    Ok((permutation, changed))
}

/// A `projects_reorder` input rejection: `E_VALIDATION` in the
/// field/value/reason shape (the [`rejected_field`] builder's list
/// form), with the reason naming all three counts. The value echoes
/// the offending caller ids — capped, so a buggy caller's unbounded
/// list cannot bloat the envelope or its log line — or, when the
/// offending form is missing-only, the count of ids the caller did
/// send; stored ids never travel on these surfaces (the D-096 rule:
/// `params` and the log line are exactly what the localization and
/// the diagnostics read).
fn rejected_reorder(forms: &ReorderForms, sent: usize) -> AppError {
    // The per-id bound (UTF-8 code points, so a multi-byte id cannot
    // panic the cut): a real project id is a 36-char UUIDv7, which
    // passes intact — only an absurdly long caller string is cut.
    const ECHO_LIMIT: usize = 5;
    const ID_CHARS: usize = 64;
    let value = if forms.unknown.is_empty() {
        format!("{sent} ids sent")
    } else {
        let echo = forms.unknown[..forms.unknown.len().min(ECHO_LIMIT)]
            .iter()
            .map(|id| {
                let bounded: String = id.chars().take(ID_CHARS).collect();
                bounded
            })
            .collect::<Vec<_>>()
            .join(", ");
        if forms.unknown.len() > ECHO_LIMIT {
            format!("{echo} (+{} more)", forms.unknown.len() - ECHO_LIMIT)
        } else {
            echo
        }
    };
    rejected_field(
        "ordered_ids",
        &value,
        &format!(
            "the list must name every active project exactly once: \
             {} not an active project, {} missing, {} repeated",
            forms.unknown.len(),
            forms.missing,
            forms.duplicates
        ),
    )
}

/// Persists a new column order (§7.10 Projects module
/// `projects_reorder`; §7.1 PRJ-019/020: the order is changed by
/// dragging a column or through the "Move left / Move right" menu, and
/// "the order is saved right away" — the AC pair: the order is kept
/// after a restart).
///
/// `ordered_ids` is the complete list of **active** project ids in the
/// new order — the columns the matrix renders, exactly the ids
/// `projects_list`'s default active read serves (PRJ-019/020 reorders
/// columns; the archived screen is not a column). Positions are
/// table-wide (DB-005, D-093), so the command composes the full
/// permutation inside its own transaction: the new active order is
/// zipped into the stored table order with every archived row keeping
/// its own slot ([`composed_reorder`] — the D-093 "splices the move
/// in" recipe over `list(ListScope::All)`), and the store's
/// [`reorder`](eunomia_store::projects::reorder) renumbers the whole
/// table `1..=N`.
///
/// One transaction (D-037/D-051, §6.9 "an entity is never saved
/// partly"): the ordered read, the composition, the renumbering and
/// the LOG-001…004 journal entry — `project.changed` ("changing
/// projects") at info/user/ok with [`Details::Bulk`] carrying how many
/// positions moved, and no entity or project id: a reorder is one fact
/// about many projects at once, the bulk parenthetical's shape. A
/// failure between the writes rolls both back (the journal never
/// claims an order that did not commit).
///
/// Idempotent (the replayed-drag rule): a list that composes to the
/// stored order is a **verified no-op** — nothing is written and
/// nothing is journaled (the journal must not claim a change that
/// never happened, D-051), so re-sending the same order as many times
/// as the UI retries converges with zero side effects. The shortcut
/// yields only while the stored positions are the gapless `1..=N`
/// DB-005 asks for: a tampered table is renumbered by the same call
/// that serves a drag (the one writer that restores the invariant).
///
/// A list that does not name the active set exactly once each — an
/// unknown or archived id, a missing active, a repeated id (a stale
/// screen's list) — is the typed `E_VALIDATION` refusal naming all
/// three counts ([`rejected_reorder`]): the whole operation is
/// rejected before the first write, and the table is provably
/// untouched. The store's own `ReorderMismatch` cannot follow a
/// passing validation (one connection serializes the read and the
/// write, D-037) but is mapped through the same refusal if it ever
/// fires anyway — convergence, never a masked conflict (the D-103
/// duplicate-race rule). While a sync holds the global `sync_running`
/// flag, the drag is refused before any of this with the typed
/// `E_SYNC_RUNNING` envelope (SYS-005, [`reject_during_sync`]) — the
/// table is untouched, and the UI's re-send after the run ends
/// converges on the then-current order.
///
/// Failures reach the log with their §10 code
/// ([`logging::projects_reorder_failed`]); a successful reorder is the
/// journal entry itself (the D-051 mirror policy — info+user+ok is not
/// mirrored to the file log).
#[tauri::command]
#[specta::specta]
pub(crate) async fn projects_reorder<R: Runtime>(
    app: AppHandle<R>,
    ordered_ids: Vec<String>,
) -> Result<(), AppError> {
    projects_reorder_impl(app, ordered_ids)
        .await
        .inspect_err(logging::projects_reorder_failed)
}

/// The body of [`projects_reorder`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
async fn projects_reorder_impl<R: Runtime>(
    app: AppHandle<R>,
    ordered_ids: Vec<String>,
) -> Result<(), AppError> {
    // SYS-005 (§5.4): the column order is project-changing state —
    // while a sync holds `sync_running`, the drag is refused with
    // `E_SYNC_RUNNING` before the database is even resolved (see
    // `reject_during_sync`); the UI re-sends it when the run ends.
    reject_during_sync(&app)?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            // D-093: positions are table-wide, so the whole table in
            // its current order is the base the move is spliced into —
            // `list(Active)` alone is never a valid permutation.
            let rows = eunomia_store::projects::list(transaction, ListScope::All)
                .map_err(projects_store_to_app_error)?;
            let stored: Vec<(&str, bool)> = rows
                .iter()
                .map(|project| {
                    (
                        project.id.as_str(),
                        matches!(project.state, ProjectState::Active),
                    )
                })
                .collect();
            let (permutation, changed) =
                composed_reorder(&stored, &ordered_ids).map_err(|forms| {
                    // The typed refusal: caller input that does not
                    // name the active set — nothing was written.
                    rejected_reorder(&forms, ordered_ids.len())
                })?;
            if changed == 0 {
                // The replayed-drag no-op — but only when the stored
                // positions are ALREADY the gapless `1..=N` DB-005
                // requires: a tampered, non-gapless table falls
                // through to the renumbering, which is the one writer
                // that restores the invariant. No shipped write path
                // can produce such a table (creation appends `MAX + 1`
                // and archive/restore keep positions, D-093) — the
                // guard exists so the shortcut never preserves damage.
                let gapless = rows.iter().enumerate().all(|(index, row)| {
                    row.sort_order == i64::try_from(index + 1).expect("a table's length fits i64")
                });
                if gapless {
                    return Ok(());
                }
            }
            // DB-005's renumbering, still inside the operation's one
            // transaction. A `ReorderMismatch` here is the
            // store-contract twin of the validation above (normally
            // pre-empted — the one connection serializes the read and
            // the write, D-037): the same typed refusal, so a caller
            // retry converges instead of meeting a misnamed fallback.
            eunomia_store::projects::reorder(transaction, &permutation).map_err(
                |error| match error {
                    ProjectsError::ReorderMismatch {
                        unknown,
                        missing,
                        duplicates,
                    } => rejected_reorder(
                        &ReorderForms {
                            unknown,
                            missing,
                            duplicates,
                        },
                        permutation.len(),
                    ),
                    other => projects_store_to_app_error(other),
                },
            )?;
            // LOG-001…004 ("changing projects") inside the operation's
            // own transaction (D-051): one entry for the whole reorder,
            // the bulk parenthetical's shape — the count of POSITIONS
            // that moved rides `Details::Bulk`; no entity and no
            // project id, because the change is about many projects at
            // once and the Activity window's project filter must not
            // mis-attribute it to one of them. The tampered-table
            // repair path (a non-gapless table renumbered with zero
            // positions moved) journals the same entry with `changed:
            // 0` — kept deliberately: the operation DID rewrite the
            // table, and a silent database rewrite with no journal
            // trace would defeat the journal's audit purpose (the
            // round-2 review's alternative, skipped here on purpose).
            let mut entry = LogEntry::new(
                Action::ProjectChanged,
                Level::Info,
                Visibility::User,
                Outcome::Ok,
            );
            entry.details = Some(Details::Bulk {
                changed: u64::try_from(changed).expect("a table wider than u64 rows is impossible"),
            });
            journal_and_record(transaction, &entry, mirror)
                .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))?;
            Ok(())
        })
        .await
}

// ---------------------------------------------------------------------------
// `library_get` (T-083, §7.10 Library module, §7.3 LIB-001/008/014,
// spec-table D-14, LIB-032; D-187; the DTOs, the read and the assembly
// live in `library_tree.rs` since T-593/D-565)
// ---------------------------------------------------------------------------

/// Serves the instruction library's tree (§7.10 Library module
/// `library_get`, §7.3): every row LIB-001/008 names — instructions
/// (name, number of variants, creation and change dates, state) and
/// headings (level, the LIB-032 skip flag) — in `position` order,
/// with the variants inline (LIB-014's emptiness flag, DB-010's main
/// flag) and the project labels of the assignments (D-187 for the
/// three readings this command fixed).
///
/// A pure read: one `Db::run` transaction gathers the four lists (the
/// items, the active variants, the active projects and their
/// assignments — one snapshot, D-037) plus the hidden-scope count
/// (`hidden_count`, D-200 — the answer's D-14 number), and the
/// assembly is linear
/// Rust over data already in memory (rule 6): the label join walks
/// the projects once, the variant grouping walks the variants once,
/// and the skip walk is `eunomia_core::gaps::heading_level_gaps` over
/// the served items. No SYS-005 gate (SYS-005 names the
/// project-*changing* commands), no journal (D-051: reads journal
/// nothing), no file I/O (nothing is probed — the availability flags
/// are `projects_list`'s own).
///
/// `include_hidden` follows the `projects_list` precedent: `null`
/// (omitted) and `false` serve the visible library, `true` widens to
/// the whole table (D-14's "Show hidden"). Headings are always active
/// (§6.2), so the flag only ever adds instruction rows.
#[tauri::command]
#[specta::specta]
pub(crate) async fn library_get<R: Runtime>(
    app: AppHandle<R>,
    include_hidden: Option<bool>,
) -> Result<LibraryGetResult, AppError> {
    library_get_impl(app, include_hidden)
        .await
        .inspect_err(logging::library_get_failed)
}

// ---------------------------------------------------------------------------
// `markdown_preview` (T-056, §7.10 Library module, SEC-005, D-15, D-009)
// ---------------------------------------------------------------------------

/// Renders the editor's Markdown into sanitized preview HTML with the
/// Markdown warnings alongside (§7.10 Library module `markdown_preview`,
/// the D-009 name registry; SEC-005, D-15, §7.3 LIB-002/009…016).
///
/// Stateless and **non-database**: it reads no managed state and does
/// no I/O, so there is nothing to route through [`Db::run`] — but the
/// render IS executor-disciplined work (SYS-001, T-627): the two-pass
/// pipeline (pulldown-cmark, then html5ever) is CPU work of
/// input-proportional duration over `text`, so the whole body runs in
/// ONE [`tauri::async_runtime::spawn_blocking`] hop on the blocking
/// pool — the cap check included, so even the linear length count
/// never runs on an async worker. This supersedes D-083's inline
/// reading (its premise priced the render against the editor's
/// caller-side ceiling, which nothing enforces on the wire). It
/// answers in any mode, recovery included.
///
/// Two surfaces, one cap rule (D-558, the owner ruling of 2026-12-12):
/// `source` names the caller's surface, and the §6.9 LENGTH cap binds
/// only the arbitrary-user-text one. `None`/`draft` — the editor's
/// live draft and every other unbounded IPC surface: text over the
/// stored cap ([`VARIANT_TEXT_LIMIT`], the same constant the save
/// validators and migration 0001's `length(content) <= 262144` CHECK
/// share) is refused with the typed `E_VALIDATION` naming `text` and
/// the measured `length` (rule 6/8: class-only params, the overflowing
/// content never rides the envelope). `build_preview` — the MAIN-033
/// File-preview surface, whose input is `project_build_preview`'s
/// store-composed aggregate: each composed field was capped at save
/// time by the same validators, so the aggregate's boundary is the
/// per-field caps plus fixed literals (the D-558 arithmetic), and the
/// IPC cap does not apply — a cap here would refuse a legitimate
/// render of a large project. The flag is a closed enum, not text: it
/// extends no wire contract for arbitrary text, and the draft
/// surface's contract is byte-for-byte the one T-627 landed.
///
/// Everything else stays D-083's as-is reading on purpose: this is the
/// preview of whatever text the surface holds, and the save path (the
/// validating constructors of the instruction/variant tasks) is where
/// NUL and reserved markers are enforced — the preview renders the
/// text, it does not validate it. The warnings follow that same
/// reading (D-15: "warnings only … does not block writing"), computed
/// in the same single parse pass as the HTML. Every failure crosses
/// [`logging::markdown_preview_failed`] (§10's every-error rule).
///
/// # Errors
///
/// `E_VALIDATION` for `draft`-surface text over the stored cap; the
/// blocking pool's join failure maps through
/// [`db::join_failure_to_app_error`] (the panic/cancellation fallback
/// — the pipeline itself is total).
#[tauri::command]
#[specta::specta]
pub(crate) async fn markdown_preview(
    text: String,
    source: Option<PreviewSource>,
) -> Result<MarkdownPreview, AppError> {
    let exempt = source == Some(PreviewSource::BuildPreview);
    let joined = tauri::async_runtime::spawn_blocking(move || {
        if !exempt {
            let length = text.chars().count();
            if length > VARIANT_TEXT_LIMIT {
                return Err(preview_text_too_long(length));
            }
        }
        Ok(preview_render(text))
    })
    .await;
    joined
        .map_err(db::join_failure_to_app_error)
        .and_then(|rendered| rendered)
        .inspect_err(logging::markdown_preview_failed)
}

/// The caller surfaces of [`markdown_preview`] (D-558, the owner
/// ruling of 2026-12-12): which side sends the text decides whether
/// the §6.9 IPC cap applies. A closed enum — never a string — so the
/// wire gains no free-text vocabulary, and the flag's only legitimate
/// sender is the File-preview dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PreviewSource {
    /// The editor's live draft (and every other arbitrary-user-text
    /// surface): the §6.9 IPC cap applies. The `None` spelling of the
    /// argument answers `draft` — T-627's original, unchanged
    /// contract.
    Draft,
    /// The MAIN-033 File-preview surface: the text is
    /// `project_build_preview`'s store-composed aggregate, each
    /// composed field capped at save time, so the IPC cap does not
    /// apply (the D-558 arithmetic — the aggregate's bound is the
    /// per-field caps plus fixed literals).
    BuildPreview,
}

/// The private render half of [`markdown_preview`] — the two-pass
/// pipeline with NO cap: the pure function the command shell calls
/// inside its blocking hop (the boundary-discipline shape; the cap is
/// the shell's boundary rule over the `draft` surface, and
/// `build_preview` rides this half exempt).
fn preview_render(text: String) -> MarkdownPreview {
    let preview = markdown::preview(&text);
    MarkdownPreview {
        html: preview.html,
        warnings: preview.warnings,
    }
}

/// The `markdown_preview` cap refusal: the `E_VALIDATION` shape of the
/// store's `VariantTextTooLong` mapper — the field, the rule and the
/// measured number, NO value echo (the overflowing text is exactly the
/// unbounded caller input rule 6/8 keeps off the wire and the log; the
/// D-115/D-553 echo discipline for unbounded content).
fn preview_text_too_long(length: usize) -> AppError {
    let mut error = AppError::new(ErrorCode::Validation);
    error.params.insert("field".to_owned(), "text".to_owned());
    error.params.insert(
        "reason".to_owned(),
        format!("preview text is at most {VARIANT_TEXT_LIMIT} characters"),
    );
    error.params.insert("length".to_owned(), length.to_string());
    error
}

// ---------------------------------------------------------------------------
// `app_info` (T-031, §7.10 System module, §7.9 UPD-005/REL-004, §5.5)
// ---------------------------------------------------------------------------

/// The app identifier (UPD-005/REL-004/D-020): the bundle ID and the
/// last path component of the data directory on every OS (§5.5). A
/// spec literal, deliberately not a runtime read of
/// `app.config().identifier`: the identifier is a build-time constant
/// of this app, and the runtime config would answer with the mock
/// runtime's own default in the IPC tests, making the spec value
/// unpinnable there. A unit test pins the literal equal to the
/// `tauri.conf.json` field (the config's home, D-020), so the command
/// cannot drift from the config that actually locates the data
/// directory.
const APP_IDENTIFIER: &str = "pro.yepbro.eunomiasync";

/// The repository link (UPD-005/REL-004): a spec literal — no
/// `repository` field exists in `Cargo.toml` or `tauri.conf.json`
/// today (so `env!("CARGO_PKG_REPOSITORY")` would be empty), and the
/// spec fixes the URL itself.
const REPOSITORY_URL: &str = "https://github.com/yepbro/EunomiaSync";

/// The pure half of the NFR-023 root seam: root is uid `0` on every
/// Unix, so the predicate is one comparison. A free function over a
/// raw `u32` (not a libc type) so it is testable on every platform.
/// Production code uses it on Linux alone (the platform twin of
/// [`running_as_root`] answers `false` without a uid), so the gate
/// keeps it in Linux builds and every test build — a non-Linux
/// release build drops it instead of carrying dead code.
#[cfg(any(test, target_os = "linux"))]
pub(crate) fn is_root(uid: u32) -> bool {
    uid == 0
}

/// The uid the OS gives files this process creates — the **effective**
/// user id (`geteuid`, the `id -u` answer). Chosen over the real uid
/// because NFR-023's rationale is ownership — "the created files will
/// be owned by root" follows the effective uid — and because the two
/// coincide for every launch path a desktop app really has (direct,
/// `sudo`, `pkexec`); see the task's DECISIONS.md entry. The real read
/// is Linux only (NFR-023 scopes the root warning there, and with it
/// the crate's single `unsafe` block lives only there).
#[cfg(target_os = "linux")]
pub(crate) fn current_uid() -> u32 {
    // SAFETY: `geteuid` is a pure libc query — async-signal-safe, no
    // arguments to validate, no failure mode, nothing held across the
    // call: it answers the calling process's effective user id and can
    // do nothing else.
    unsafe { libc::geteuid() }
}

/// The off-Linux twin of [`current_uid`]: no uid is read there (the
/// platform twin of [`running_as_root`] never looks at one), so the
/// `0` is inert — a placeholder that keeps the command body
/// platform-uniform, not a sentinel the caller must interpret.
#[cfg(not(target_os = "linux"))]
pub(crate) fn current_uid() -> u32 {
    0
}

/// The NFR-023 policy for a given uid: on Linux — the only platform
/// the spec assigns a root warning to — the flag is the root
/// predicate; the uid is the launch's effective id the command reads.
#[cfg(target_os = "linux")]
pub(crate) fn running_as_root(uid: u32) -> bool {
    is_root(uid)
}

/// The non-Linux half of the NFR-023 platform semantics: the spec
/// assigns the root warning to Linux alone, so the flag is `false` on
/// Windows and macOS regardless of uid — by this compile-time branch,
/// not by an untested convention. (macOS could detect root the same
/// way; the spec's letter wins. Recorded in the task's DECISIONS.md
/// entry.)
#[cfg(not(target_os = "linux"))]
pub(crate) fn running_as_root(_uid: u32) -> bool {
    false
}

/// The About window's fact sheet (§7.10 System module `app_info`;
/// UPD-005: version, identifier, author, license, repository link;
/// the §5.5 pair: the data directory and whether this launch created
/// the database from scratch).
///
/// Field sources, one each — see the task's DECISIONS.md entry for
/// the full rationale: `version` is the src-tauri crate version
/// (`CARGO_PKG_VERSION`, which `tauri.conf.json` mirrors — pinned by
/// a unit test), `identifier` and `repository` are the spec literals
/// above, `author` is `CARGO_PKG_AUTHORS` (the `src-tauri/Cargo.toml`
/// field D-020 names, `Den Brooks <denis@yepbro.pro>`), `license` is
/// `CARGO_PKG_LICENSE` (the workspace's `MIT OR Apache-2.0` — the
/// SPDX form of UPD-005/REL-004's "dual license: MIT License and
/// Apache License, Version 2.0", matching the `LICENSE-MIT`/
/// `LICENSE-APACHE` pair in the repository root), `data_dir` is the
/// resolved data-directory root (the managed [`data_dirs::DataRoot`],
/// D-049), and `db_created_fresh` is the launch-time fact
/// [`Db::open`] observed (see the command docs). `running_as_root`
/// (NFR-023) is the process's effective-uid fact — see the seam
/// functions above it. The path renders
/// through `display()` — a lossy display string for the About window;
/// the OS-level "open it" action goes through `app_open_data_folder`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct AppInfo {
    /// The app version (`CARGO_PKG_VERSION`; `tauri.conf.json`
    /// mirrors it).
    pub(crate) version: String,
    /// The bundle identifier `pro.yepbro.eunomiasync` (UPD-005,
    /// REL-004, D-020).
    pub(crate) identifier: String,
    /// The author, `Name <email>` (the Cargo manifest form of
    /// UPD-005's "Den Brooks, denis@yepbro.pro").
    pub(crate) author: String,
    /// The license as an SPDX expression (`MIT OR Apache-2.0` — the
    /// dual license of UPD-005/REL-004).
    pub(crate) license: String,
    /// The repository link (UPD-005/REL-004).
    pub(crate) repository: String,
    /// The data-directory root resolved at startup (§5.5), as a
    /// display string.
    pub(crate) data_dir: String,
    /// Whether this launch created the database from scratch (§5.5
    /// tip: deleted data → "the app starts with an empty DB and says
    /// so"). `false` without a running database (recovery mode): no
    /// fresh database was created, and the recovery screen — not this
    /// flag — is the honest state display.
    pub(crate) db_created_fresh: bool,
    /// Whether this launch runs with root privileges on Linux (NFR-023)
    /// — the fact behind the UI warning "the created files will be
    /// owned by root". `false` on every other platform: the spec
    /// assigns the warning to Linux alone (the compile-time branch is
    /// [`running_as_root`]).
    pub(crate) running_as_root: bool,
}

/// Serves the About window's facts (§7.10 System module `app_info`).
///
/// A **non-database** command by construction: every field is a
/// compile-time constant or a managed-state read, so there is no
/// blocking work and nothing to route through [`Db::run`] (SYS-001's
/// executor policy is for DB/file operations; this one has neither —
/// the D-049 `DataRoot` pattern instead). It answers in any mode,
/// recovery included: the About window must not depend on a healthy
/// database, and `db_created_fresh` degrades to `false` there rather
/// than failing the whole sheet.
///
/// The only reachable failure is the missing `DataRoot` state (an
/// uninitialized-app bug — the state is managed before anything that
/// could fail); it answers the D-037 fallback shape with a
/// `DataRootMissing` diagnostic, like the recovery commands.
#[tauri::command]
#[specta::specta]
pub(crate) async fn app_info<R: Runtime>(app: AppHandle<R>) -> Result<AppInfo, AppError> {
    app_info_impl(&app, current_uid()).inspect_err(logging::app_info_failed)
}

/// The body of [`app_info`], split so the one logging edge covers its
/// every failure path (the `activity_list` shape). `uid` is the
/// process's effective id the command read — a parameter (not a read
/// inside) so the tests can drive both halves of the root flag's
/// truth table without becoming root themselves.
pub(crate) fn app_info_impl<R: Runtime>(app: &AppHandle<R>, uid: u32) -> Result<AppInfo, AppError> {
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        identifier: APP_IDENTIFIER.to_owned(),
        author: env!("CARGO_PKG_AUTHORS").to_owned(),
        license: env!("CARGO_PKG_LICENSE").to_owned(),
        repository: REPOSITORY_URL.to_owned(),
        data_dir: data_root(app)?.display().to_string(),
        db_created_fresh: app
            .try_state::<Db>()
            .is_some_and(|database| database.created_fresh()),
        running_as_root: running_as_root(uid),
    })
}

// ---------------------------------------------------------------------------
// `dialog_pick_folder` (T-073, §7.10 System module, §5.6 SEC-001/SEC-003,
// §5.3, D-009)
// ---------------------------------------------------------------------------

/// Opens the system folder picker from Rust (§7.10 System module
/// `dialog_pick_folder`, the D-009 fixed name; §5.6) and remembers
/// the picked folder for the session: the answer is the picked path
/// in its canonical form (DB-030 — the form
/// `project_add_manual`/`scan_start` register and probe), or
/// `None` when the user cancelled, in which case nothing is
/// remembered.
///
/// SEC-001: the dialog plugin is invoked from this Rust command only
/// — the webview holds no `dialog:` permission
/// (`capabilities/default.json` grants only the event-subscription
/// pair `core:event:allow-listen`/`-unlisten`), so this command
/// is the single path from the UI to the native picker. That is
/// exactly what lets SEC-003 work: every folder the UI may later name
/// passed through here (and landed in the session allowlist) or is a
/// registered project — [`session_paths::validate_ui_path`] enforces
/// the pair for every path the UI sends.
///
/// The plugin call is the one untestable seam here (it opens a real
/// desktop dialog; the same treatment `app_open_data_folder` gives
/// its opener call): the whole flow lives in
/// [`dialog_pick_folder_with`] behind the `pick` parameter, the
/// production seam is [`plugin_pick_folder`], and the wiring is
/// pinned textually (the registration pin in `ipc_tests.rs`).
#[tauri::command]
#[specta::specta]
pub(crate) async fn dialog_pick_folder<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Option<String>, AppError> {
    dialog_pick_folder_with(app, plugin_pick_folder::<R>)
        .await
        .inspect_err(logging::dialog_pick_folder_failed)
}

/// The body of [`dialog_pick_folder`], split so the one logging edge
/// covers every failure path (the `activity_list` shape) and so the
/// tests drive the whole flow with their own `pick` closure (the
/// plugin seam, module docs above).
///
/// The picker parks its calling thread for as long as the dialog is
/// open, and canonicalizing the fresh pick is a metadata walk — both
/// are blocking work and run on the blocking pool (SYS-001), never on
/// an async worker. The pick is canonicalized **before** it is
/// remembered and answered, so the allowlist only ever holds canonical
/// forms (SEC-003 compares canonical to canonical); a pick whose
/// folder vanished in that window is
/// [`picked_folder_vanished`]'s typed answer, and a pick whose
/// canonical form is not valid UTF-8 is the D-086-addendum encoding
/// rejection ([`rejected_non_utf8_path`]) — the dialog boundary the
/// owner's ruling places the refusal at, so no unrepresentable folder
/// ever reaches the allowlist or the wire answer. Nothing is
/// remembered for either refusal.
pub(crate) async fn dialog_pick_folder_with<R, F>(
    app: AppHandle<R>,
    pick: F,
) -> Result<Option<String>, AppError>
where
    R: Runtime,
    F: FnOnce(&AppHandle<R>) -> Result<Option<PathBuf>, AppError> + Send + 'static,
{
    let session_owner = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let picked = pick(&app)?;
        match picked {
            None => Ok(None),
            Some(raw) => eunomia_fs::paths::canonicalize(&raw)
                .map(Some)
                .map_err(|source| {
                    // The pick bookkeeping's two refusals (the D-086
                    // addendum keeps them apart): a folder that cannot be
                    // RESOLVED is the vanish race's E_PROJECT_UNAVAILABLE;
                    // a folder whose canonical form is not valid UTF-8 is
                    // the encoding rejection — the dialog boundary the
                    // owner's ruling places it at. Neither is remembered.
                    match &source {
                        eunomia_fs::paths::CanonicalizeError::NotUtf8 { .. } => {
                            rejected_non_utf8_path(&raw.to_string_lossy())
                        }
                        eunomia_fs::paths::CanonicalizeError::Io { source, .. } => {
                            picked_folder_vanished(&raw, source)
                        }
                    }
                }),
        }
    })
    .await
    .map_err(db::join_failure_to_app_error)??;
    let Some(canonical) = picked else {
        // Cancel: the allowlist must not grow, and the honest answer
        // to the UI is "nothing was picked" (§7.10: "nothing on
        // cancel").
        return Ok(None);
    };
    session_paths::remember_pick(&session_owner, canonical.clone())?;
    Ok(Some(canonical.display().to_string()))
}

/// The production picker seam: the dialog plugin's Rust-side API
/// (SEC-001 — never the webview's), `blocking_pick_folder`, mapped
/// onto the command's internal `Option<PathBuf>` answer. The plugin
/// answer's `FilePath` is converted with `into_path()` (a `file://`
/// URL spelling becomes the path it names; desktop pickers answer
/// plain paths, the conversion is the documented safety net), and a
/// conversion failure takes the [`dialog_error_to_app_error`]
/// fallback. The plugin requires being registered
/// (`tauri_plugin_dialog::init()` in `lib.rs`, pinned by
/// `config_tests.rs`) — an unregistered call would panic in the
/// plugin's state lookup, which is why this seam is never driven in
/// tests.
#[cfg(desktop)]
fn plugin_pick_folder<R: Runtime>(app: &AppHandle<R>) -> Result<Option<PathBuf>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    match app.dialog().file().blocking_pick_folder() {
        None => Ok(None),
        Some(picked) => picked
            .into_path()
            .map(Some)
            .map_err(|error| dialog_error_to_app_error(&error.to_string())),
    }
}

/// The non-desktop twin of [`plugin_pick_folder`] (the
/// `running_as_root` platform-twin pattern): the plugin's folder
/// picker is a desktop API (`#[cfg(desktop)]` on the crate method),
/// and every build this app ships is desktop (the single-instance
/// plugin is desktop-gated the same way). The twin keeps the command
/// compilable for a hypothetical mobile target and answers the
/// recorded fallback instead of opening anything.
#[cfg(not(desktop))]
fn plugin_pick_folder<R: Runtime>(_app: &AppHandle<R>) -> Result<Option<PathBuf>, AppError> {
    Err(dialog_error_to_app_error(
        "the system folder picker is not available on this platform",
    ))
}

/// Maps a dialog-plugin failure to the §7.10 wire form — the
/// `opener_error_to_app_error` shape: the §10 registry has no
/// "dialog failed" code, so the failure lands on the recorded D-037
/// fallback (the least harmful effect — the user retries the button)
/// with the plugin's own text in `details`. Takes the rendered text
/// (not a typed plugin error) because the only reachable typed error
/// is `tauri_plugin_fs::Error` — the plugin re-exports the type from
/// `tauri-plugin-fs`, and naming it would add a direct
/// `tauri-plugin-fs` edge this command does not need.
/// `pub(crate)` for the seam's tests, the opener mapping's shape.
pub(crate) fn dialog_error_to_app_error(error_text: &str) -> AppError {
    d037_fallback("DialogError", error_text)
}

/// The §10 mapping for a pick whose folder cannot be RESOLVED by the
/// OS: the dialog only returns existing folders, so this is the race
/// where the folder moved, was deleted or lost read access between
/// the pick and the bookkeeping — §10's `E_PROJECT_UNAVAILABLE` row
/// ("The project folder moved, was deleted, or cannot be read") is
/// exactly the fact. The picked path travels in `params` (SEC-008:
/// paths may) and the OS refusal in `details`
/// ([`AppError::with_os_error`], §10's first-class log fact). Nothing
/// is remembered for a vanished pick. Takes the io failure directly
/// (the caller has already destructured the `Io` variant apart from
/// the OTHER refusal the bookkeeping can meet — a canonical form that
/// is not valid UTF-8, which is [`rejected_non_utf8_path`]'s encoding
/// envelope instead, the D-086 addendum boundary).
fn picked_folder_vanished(picked: &Path, source: &std::io::Error) -> AppError {
    let mut app_error = AppError::new(ErrorCode::ProjectUnavailable);
    app_error
        .params
        .insert("path".to_owned(), picked.display().to_string());
    app_error.with_os_error(source)
}

// ---------------------------------------------------------------------------
// `instruction_create` / `instruction_update` / `instruction_hide` /
// `instruction_restore` (T-328, §7.10 Library module, §7.3 LIB-002,
// LIB-005…007/012, MAIN-012…014, §6.4, §6.9, DB-005/DB-010/DB-013/
// DB-016, §8 S3, §9.8 ALG-070…072, spec decision D-11; the five
// readings and the composition rules are recorded in DECISIONS.md
// D-188). Since T-379 the three id commands answer the UPDATED
// instruction row — the `library_get` form, derived through the same
// assembly inside the command's own transaction (the owner
// consistency ruling: these three change the visible tree; the rest
// of the mutation family stays unit).
// ---------------------------------------------------------------------------

/// The `instruction_create` command (§7.10 Library module, LIB-002,
/// §8 S3): the create dialog's save — one instruction, its main
/// variant named `Main`, placed in the picked section — validated
/// through the §6.9 field validators (DB-016's marker line included),
/// written with its two `create` versions and its journal entry in
/// ONE transaction.
#[tauri::command]
#[specta::specta]
pub(crate) async fn instruction_create<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    text: String,
    section: Option<String>,
) -> Result<InstructionCreated, AppError> {
    instruction_create_impl(app, name, text, section)
        .await
        .inspect_err(logging::instruction_create_failed)
}

/// The `instruction_update` command (§7.10 Library module, §7.3,
/// ALG-070/071): the rename — validated, written with its `update`
/// version and journal entry in one transaction, and the verified
/// no-op when the name did not change (D-188). The answer is the
/// UPDATED row — the same [`LibraryInstructionEntry`] form
/// `library_get` serves (T-379's owner ruling: a rename changes the
/// visible tree, so the UI folds the row atomically out of the
/// answer instead of re-reading; the rest of the mutation family
/// stays unit, and `instruction_create` keeps its
/// [`InstructionCreated`] receipt — the payload precedent).
#[tauri::command]
#[specta::specta]
pub(crate) async fn instruction_update<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    name: String,
) -> Result<LibraryInstructionEntry, AppError> {
    instruction_update_impl(app, id, name)
        .await
        .inspect_err(logging::instruction_update_failed)
}
/// The `instruction_hide` command (§7.10 Library module, LIB-005,
/// §6.4, D-11/DB-013): the hide — variants and assignments stay, the
/// instruction leaves the build, the `hide` version and journal entry
/// land in one transaction, and a repeated hide is the verified
/// no-op (D-188). The answer is the row in its NEW `hidden` state —
/// the [`library_get`] form, labels kept (DB-013's assignments stay;
/// the widened read serves them) and `updated_at` restamped (the
/// store's own write; T-379).
#[tauri::command]
#[specta::specta]
pub(crate) async fn instruction_hide<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<LibraryInstructionEntry, AppError> {
    instruction_hide_impl(app, id)
        .await
        .inspect_err(logging::instruction_hide_failed)
}
/// The `instruction_restore` command (§7.10 Library module,
/// LIB-005…007/012): the restore — the instruction returns WITH its
/// assignments and its old position, the `restore` version and
/// journal entry land in one transaction, and a repeated restore is
/// the verified no-op (D-188). The answer is the restored row — the
/// [`library_get`] form back in its `active` state, `updated_at`
/// restamped (the store's own write; T-379).
#[tauri::command]
#[specta::specta]
pub(crate) async fn instruction_restore<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<LibraryInstructionEntry, AppError> {
    instruction_restore_impl(app, id)
        .await
        .inspect_err(logging::instruction_restore_failed)
}
#[cfg(test)]
mod tests {
    //! The seam tests of the pure mappings — the opener mapping and
    //! the `activity_list`/settings store-error mappings are pure, so
    //! they are tested directly; the opener call itself is the
    //! recorded untestable seam (module docs). The `sync://progress`
    //! reporter's throttle is pure over an injected clock, so its
    //! battery (the literal, the coalescing rule and the rate bound
    //! over simulated windows) lives here too — the scan
    //! `ProgressTracker` battery's shape (D-202).

    use super::*;
    use crate::errors::ErrorCode;

    #[test]
    fn a_dialog_failure_maps_to_the_fallback_code_with_its_text() {
        // Arrange: the seam takes the plugin error's rendered text
        // (the `tauri-plugin-fs` error type is not nameable without a
        // new dependency edge — see `dialog_error_to_app_error`).

        // Act
        let app_error = dialog_error_to_app_error("failed to convert file URL to path");

        // Assert: the D-037 fallback code, its default key, and the
        // plugin's own text in `details` (nothing free-text in
        // params) — the opener mapping's shape.
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("DialogError"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("failed to convert file URL to path")
        );
    }

    #[test]
    fn a_vanished_pick_maps_to_project_unavailable_with_the_os_facts() {
        // Arrange: a real canonicalization failure over a path that
        // does not exist — the only io shape the pick bookkeeping
        // fails with (the dialog returns existing folders; this is
        // the vanish race). The NotUtf8 refusal is deliberately NOT
        // this function's input: the caller routes it to the shared
        // encoding envelope (the D-086 addendum), pinned by its own
        // unit test.
        let vanished = Path::new("/definitely/not/here/eunomia-t073");
        let source = eunomia_fs::paths::canonicalize(vanished)
            .expect_err("a missing path must fail canonicalization");
        let io = source
            .io_error()
            .expect("an OS refusal carries its io error");

        // Act
        let app_error = picked_folder_vanished(vanished, io);

        // Assert: §10's E_PROJECT_UNAVAILABLE row, the picked path in
        // params (SEC-008: paths may), and the OS refusal in details.
        assert_eq!(app_error.code, ErrorCode::ProjectUnavailable);
        assert_eq!(app_error.message_key, "errors.project_unavailable");
        assert_eq!(
            app_error.params.get("path").map(String::as_str),
            Some("/definitely/not/here/eunomia-t073")
        );
        let details = app_error.details.expect("the OS refusal travels");
        assert!(details.os_code.is_some(), "the raw OS code is present");
        assert!(details.os_message.is_some());
    }

    #[test]
    fn an_opener_failure_maps_to_the_fallback_code_with_its_text() {
        // Arrange: a real opener error — errno 13 wrapped the way the
        // plugin wraps a failed `Command::spawn`.
        let opener_error = tauri_plugin_opener::Error::Io(std::io::Error::from_raw_os_error(13));

        // Act
        let app_error = opener_error_to_app_error(&opener_error);

        // Assert: the D-037 fallback code, its default key, and the
        // opener's own text in `details` (nothing free-text in params).
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("OpenerError"));
        assert!(
            details
                .os_message
                .as_deref()
                .is_some_and(|message| message.contains("13")),
            "the OS code travels in the message text, got: {:?}",
            details.os_message
        );
    }

    // ---- `projects_reorder` seam tests (T-080) -------------------------

    #[test]
    fn a_reorder_splices_the_active_order_around_the_archived_slots() {
        // The composition rule (D-093's table-wide positions): the
        // stored order [A1, Ar1, A2, Ar2, A3] (actives and archived
        // interleaved, archived at their own slots) with the UI's
        // active order [A3, A1, A2] composes to [A3, Ar1, A1, Ar2, A2]
        // — every active slot takes the next input id in sequence, the
        // archived rows keep their exact positions — with exactly the
        // three active positions counted as changed.
        let stored = [
            ("a1", true),
            ("r1", false),
            ("a2", true),
            ("r2", false),
            ("a3", true),
        ];
        let input = ["a3", "a1", "a2"].map(str::to_owned);

        let (permutation, changed) = composed_reorder(&stored, &input).expect("a valid active set");

        assert_eq!(permutation, ["a3", "r1", "a1", "r2", "a2"]);
        assert_eq!(changed, 3, "only the three active slots moved");
    }

    #[test]
    fn a_reorder_that_composes_to_the_stored_order_is_a_verified_noop() {
        // The replayed-drag rule: re-sending the current active order
        // composes to the stored permutation — zero positions change,
        // so the command writes and journals nothing. The single-active
        // and empty-table shapes are the same rule's boundaries (one
        // column cannot move; an empty matrix has nothing to move).
        let stored: [(&str, bool); 3] = [("a1", true), ("r1", false), ("a2", true)];
        let same = ["a1", "a2"].map(str::to_owned);
        let (_, changed) = composed_reorder(&stored, &same).expect("the current order is valid");
        assert_eq!(changed, 0);

        let single = [("only", true)];
        let (_, changed) =
            composed_reorder(&single, &["only".to_owned()]).expect("the single column is valid");
        assert_eq!(changed, 0);

        let empty: [(&str, bool); 0] = [];
        let (permutation, changed) =
            composed_reorder(&empty, &[]).expect("an empty matrix accepts its empty order");
        assert_eq!(permutation, Vec::<&str>::new());
        assert_eq!(changed, 0);
    }

    #[test]
    fn every_reorder_mismatch_form_is_counted_before_any_write() {
        // The three D-093 forms at the command's active-set boundary:
        // an unknown id (never a project), an archived id (a project,
        // but not an active one — the stale-screen shape), a missing
        // active, and a repeated id — each counted, none written.
        let stored = [("a1", true), ("r1", false), ("a2", true)];

        // An unknown id is `unknown` (and the actives it displaced are
        // `missing`).
        let forms = composed_reorder(&stored, &["a1".to_owned(), "ghost".to_owned()])
            .expect_err("an unknown id must be rejected");
        assert_eq!(forms.unknown, ["ghost".to_owned()]);
        assert_eq!(forms.missing, 1, "a2 is absent from the list");
        assert_eq!(forms.duplicates, 0);
        assert!(forms.any());

        // An archived id is the same `unknown` bucket at this boundary:
        // it names no active project.
        let forms = composed_reorder(&stored, &["r1".to_owned(), "a2".to_owned()])
            .expect_err("an archived id must be rejected");
        assert_eq!(forms.unknown, ["r1".to_owned()]);
        assert_eq!(forms.missing, 1, "a1 is absent from the list");
        assert_eq!(forms.duplicates, 0);

        // A repeated id is counted on its own.
        let forms = composed_reorder(
            &stored,
            &["a1".to_owned(), "a2".to_owned(), "a2".to_owned()],
        )
        .expect_err("a repeated id must be rejected");
        assert!(forms.unknown.is_empty());
        assert_eq!(forms.missing, 0);
        assert_eq!(forms.duplicates, 1);

        // The empty list against a non-empty active set is the pure
        // missing form.
        let forms = composed_reorder(&stored, &[]).expect_err("an empty list must be rejected");
        assert!(forms.unknown.is_empty());
        assert_eq!(forms.missing, 2);
        assert_eq!(forms.duplicates, 0);
    }

    #[test]
    fn a_reorder_refusal_carries_the_field_the_offending_ids_and_the_counts() {
        // The `rejected_field` shape, list form: the field names the
        // whole input, the value echoes only the offending CALLER ids
        // (never stored ones — the D-096 rule), and the reason names
        // all three counts so one assertion shape covers every form.
        let forms = ReorderForms {
            unknown: vec!["ghost".to_owned(), "r1".to_owned()],
            missing: 2,
            duplicates: 1,
        };

        let app_error = rejected_reorder(&forms, 5);

        assert_eq!(app_error.code, ErrorCode::Validation);
        assert_eq!(app_error.message_key, "errors.validation");
        assert_eq!(
            app_error.params.get("field").map(String::as_str),
            Some("ordered_ids")
        );
        assert_eq!(
            app_error.params.get("value").map(String::as_str),
            Some("ghost, r1"),
            "the value echoes the offending caller ids"
        );
        assert_eq!(
            app_error.params.get("reason").map(String::as_str),
            Some(
                "the list must name every active project exactly once: \
                 2 not an active project, 2 missing, 1 repeated"
            )
        );

        // The missing-only form: no caller id offends, so the value
        // names what the caller DID send (the empty-list boundary).
        let forms = ReorderForms {
            unknown: Vec::new(),
            missing: 2,
            duplicates: 0,
        };
        let app_error = rejected_reorder(&forms, 0);
        assert_eq!(
            app_error.params.get("value").map(String::as_str),
            Some("0 ids sent")
        );

        // The echo is capped: a buggy caller's unbounded unknown list
        // cannot bloat the envelope or its log line — neither by count…
        let forms = ReorderForms {
            unknown: (0..8).map(|index| format!("ghost-{index}")).collect(),
            missing: 0,
            duplicates: 0,
        };
        let app_error = rejected_reorder(&forms, 8);
        assert_eq!(
            app_error.params.get("value").map(String::as_str),
            Some("ghost-0, ghost-1, ghost-2, ghost-3, ghost-4 (+3 more)")
        );
        // …nor by a single arbitrarily long id (each is cut at 64 code
        // points; a real UUIDv7 id passes intact).
        let forms = ReorderForms {
            unknown: vec!["x".repeat(100)],
            missing: 0,
            duplicates: 0,
        };
        let app_error = rejected_reorder(&forms, 1);
        let expected = "x".repeat(64);
        assert_eq!(
            app_error.params.get("value").map(String::as_str),
            Some(expected.as_str())
        );
    }

    #[test]
    #[allow(clippy::print_stderr)] // the root-skip notice below prints deliberately
    fn the_availability_reasons_carry_the_d084_verdict_classes() {
        // The wire spellings of the D-084 verdicts: every arm of
        // `availability_of` mapped from a real fixture, so a
        // copy-paste regression in the spelling table fails here. The
        // `missing` arm is additionally pinned end-to-end by the IPC
        // test's never-created folder; these fixtures cover the other
        // three.
        use std::fs;
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");

        // A healthy repository: available, no reason.
        let repo = temp.path().join("repo");
        fs::create_dir_all(repo.join(".git")).expect("the fixture repository must be creatable");
        assert_eq!(availability_of(&repo), (true, None));

        // A readable folder without `.git`: NoGitEntry.
        let plain = temp.path().join("plain");
        fs::create_dir_all(&plain).expect("the plain folder must be creatable");
        assert_eq!(
            availability_of(&plain),
            (false, Some("no_git_entry".to_owned()))
        );

        // A plain file at the registered path: NotADirectory.
        let file = temp.path().join("file");
        fs::write(&file, b"not a folder").expect("the fixture file must be creatable");
        assert_eq!(
            availability_of(&file),
            (false, Some("not_a_directory".to_owned()))
        );

        // A folder that cannot be listed: NotReadable — the mode-bit
        // fixture the eunomia-fs suite uses, root-gated the same way
        // (mode bits are not enforced for root, so the precondition
        // cannot be set up there).
        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            let locked = temp.path().join("locked");
            fs::create_dir_all(&locked).expect("the locked fixture must be creatable");
            let untestable = fs::metadata(&locked).is_ok_and(|metadata| metadata.uid() == 0);
            if untestable {
                // A skip-notice: test-only stderr printing (the crate's
                // `deny(clippy::print_stderr)` covers production code;
                // the allow sits on the test fn below for the same
                // reason).
                eprintln!(
                    "skipping the not_readable arm: running as root — mode \
                     bits are not enforced, the precondition cannot be set up"
                );
            } else {
                fs::set_permissions(&locked, fs::Permissions::from_mode(0o000))
                    .expect("removing all mode bits must work");
                let verdict = availability_of(&locked);
                // Restore even when the assertion below panics, so
                // TempDir's teardown can remove the directory.
                fs::set_permissions(&locked, fs::Permissions::from_mode(0o755))
                    .expect("restoring mode bits must work");
                assert_eq!(
                    verdict,
                    (false, Some("not_readable".to_owned())),
                    "a 000-mode folder must map to the not_readable reason"
                );
            }
        }
    }

    // ---- `project_add_manual` seam tests (T-074) -----------------------
    // ---- `app_info` field-source pins (T-031) --------------------------

    /// Parses the bundled `tauri.conf.json` — the config tauri compiles
    /// into the binary — for the drift pins below.
    fn bundled_config() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json must parse as JSON")
    }

    #[test]
    fn the_identifier_literal_matches_the_bundled_app_config() {
        // `APP_IDENTIFIER` is a spec literal (UPD-005/REL-004), while the
        // config field is what actually locates the data directory
        // (D-020); this pin keeps the two from drifting apart silently —
        // changing either one alone fails here.
        let config = bundled_config();
        assert_eq!(
            config["identifier"],
            serde_json::json!(APP_IDENTIFIER),
            "the app_info identifier literal and the tauri.conf.json \
             identifier must agree (D-020)"
        );
    }

    #[test]
    fn the_crate_version_matches_the_bundled_app_config() {
        // `app_info` serves `CARGO_PKG_VERSION` while the bundler and the
        // updater read `tauri.conf.json`'s `version` — two declarations of
        // one fact that must not drift: a bump of either alone fails here.
        let config = bundled_config();
        assert_eq!(
            config["version"],
            serde_json::json!(env!("CARGO_PKG_VERSION")),
            "the src-tauri crate version and the tauri.conf.json version \
             must agree"
        );
    }

    // ---- `running_as_root` seam tests (T-032, NFR-023) ---------------

    #[test]
    fn uid_zero_is_root_and_regular_uids_are_not() {
        // The card's acceptance pair ("under root true, under a regular
        // user false"), driven through the seam — the test suite cannot
        // become root itself. Uid 0 is root on every Unix; 1000 is the
        // first regular user on a default Linux install; 65534 is
        // `nobody`, the largest typical uid — a one-comparison
        // predicate's whole truth table is its boundary values.
        assert!(is_root(0), "uid 0 is root");
        assert!(!is_root(1000), "a regular user's uid is not root");
        assert!(!is_root(65534), "`nobody`'s uid is not root");
    }

    // The wiring pin that used to sit here (`running_as_root() ==
    // is_root(current_uid())`) was vacuous in an unprivileged run —
    // both sides read false, so a hardcoded-false flag passed it. The
    // round-1 review replaced it: `app_info_impl` now takes the uid as
    // a parameter, and the IPC tests drive both halves with chosen
    // uids (see `the_sheets_root_flag_answers_the_uid`), which a
    // hardcoded flag fails in either direction.

    #[test]
    #[cfg(not(target_os = "linux"))]
    fn the_flag_is_false_off_linux() {
        // NFR-023's platform scope, pinned where it applies: outside
        // Linux the flag is false by the compile-time branch. This
        // test runs only under a non-Linux test build — today's CI
        // matrix builds but does not test the Windows/macOS legs, so
        // it is dormant on this machine and the Linux CI (recorded in
        // the task's DECISIONS.md entry); it exists to pin the
        // semantics for any future non-Linux test run.
        assert!(
            !running_as_root(0),
            "NFR-023 assigns the root warning to Linux alone — even uid 0 \
             does not raise it elsewhere"
        );
    }

    /// The D-553 clamp cap, spelled here as an independent literal
    /// for the settings builder's clamp tests (the twin of the
    /// `app_support.rs` suite's local const — the oracle is the
    /// number, not the production constant).
    const PARAM_ECHO_CODE_POINTS: usize = 1024;

    #[test]
    fn rejected_setting_clamps_the_value_and_reason_echoes() {
        // The settings-family twin of the same builder discipline: a
        // multi-megabyte `settings_set` value (the audit's rotation
        // scenario) echoes bounded, never whole.
        let long_value = "v".repeat(PARAM_ECHO_CODE_POINTS + 9000);
        let long_reason = "r".repeat(PARAM_ECHO_CODE_POINTS + 9000);
        let refused = rejected_setting("ui.language", &long_value, &long_reason);
        let value = refused.params.get("value").expect("the value echoes");
        assert!(
            value.ends_with("(+9000 more code points)"),
            "the value echo is bounded, got: {}…",
            &value[..80]
        );
        let reason = refused.params.get("reason").expect("the reason echoes");
        assert!(
            reason.ends_with("(+9000 more code points)"),
            "the reason echo is bounded, got: {}…",
            &reason[..80]
        );
    }

    #[test]
    fn rejected_setting_clamps_the_key_echo() {
        // The round-1 P1-1 fix, red-first: the audit's site list said
        // "key and value raw" — an UNKNOWN key is the caller's own
        // unbounded text, and it echoed whole into `params.key` (and
        // from there into the `settings_set_failed` log line).
        let long_key = "k".repeat(PARAM_ECHO_CODE_POINTS + 4000);
        let refused = rejected_setting(&long_key, "1", "unknown setting key (spec 6.5)");
        let key = refused.params.get("key").expect("the key echoes");
        assert!(
            key.ends_with("(+4000 more code points)"),
            "the key echo is bounded, got: {}…",
            &key[..80]
        );
        // A valid key rides whole (the clamp is a bound, not a cut).
        let valid = rejected_setting("ui.language", "\"en\"", "unknown setting key (spec 6.5)");
        assert_eq!(
            valid.params.get("key").map(String::as_str),
            Some("ui.language")
        );
    }
}
