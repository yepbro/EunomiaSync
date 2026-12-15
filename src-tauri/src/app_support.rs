//! The command support layer (T-593, the audit's part-4 P2 split):
//! the state lookups, shared builders and single-copy mappers every
//! command module needs — the items `commands.rs` owned while it was
//! the only command module, now their own seam so the IPC wrappers
//! and the domain modules import them instead of importing the
//! whole command surface (D-565).
//!
//! What lives here: the managed-state accessors (`data_root`,
//! `managed_db`, `managed_sync_flag`, `reject_during_sync`) answering
//! a missing state through
//! [`crate::session_state::SessionState::missing`] (the D-037
//! fallback posture, T-737); the §7.10 `E_SYNC_RUNNING` envelope
//! (`sync_running_refusal`, shared by the gate and the scan commit);
//! the shared `E_VALIDATION` builder `rejected_field` with the D-553
//! builder-level clamps (`bounded_param`, `bounded_echo`) and the
//! one wire-count conversion `wire_i32`; the journaling pairing seam
//! `journal_and_record` (T-391, D-228) and the typed §10 code
//! conversion `registry_code`; the shared dirty-verdict read
//! `dirty_verdict` (T-254's DB-021 display verdict over the
//! recalculation service's session cache, D-591);
//! `projects_store_to_app_error` — the single-copy projects mapper
//! D-564 kept out of `store_errors.rs` by D-149's second-copy
//! ruling, whose home this module is since the split; the one
//! class-only path-text refusal mapper `path_text_or_fallback`
//! (T-648/D-642) and the shared repository-admission preamble
//! `admit_repo_root` (the SEC-003 gate plus the blocking `.git`
//! root walk, T-648/D-642) the add and relink flows both run. The
//! multi-copy store-error families
//! stay consolidated in [`crate::store_errors`]; the `db.rs`
//! sync-run pair keeps its D-149 home.
//!
//! Layering: imported by `commands.rs`, every service and command
//! module, and `store_errors.rs` (the builders); imports only the
//! state modules (`data_dirs`, `db`, the dirty service's
//! `dirty_recalc`, `session_state`, `sync::running`), the two
//! reciprocal domain edges
//! these single-copy helpers need (`session_paths` for the SEC-003
//! gate, `project_register` for the root-lookup mapper — both
//! already import this module; the D-591 reciprocal-edge precedent),
//! the error module, the logging mirror and the store — never a
//! command module.

use std::num::TryFromIntError;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

use eunomia_store::action_log::LogEntry;
use eunomia_store::action_log::insert;
use eunomia_store::projects::{ProjectState, ProjectsError};
use eunomia_store::storage::StorageError;

use crate::data_dirs;
use crate::db::{self, Db};
use crate::dirty_recalc::DirtyState;
use crate::errors::{AppError, ErrorCode, d037_fallback};
use crate::journal_mirror;
use crate::session_state::SessionState;

/// The data-directory root as resolved at startup. The state is
/// managed before the database step, so in recovery mode (the state
/// these commands exist for) it is always present; its absence is an
/// uninitialized-app bug, and the honest wire answer is the D-037
/// fallback shape with a diagnostic — not a panic, and not a silent
/// default directory.
/// The data directory the startup resolved and manages as
/// [`data_dirs::DataRoot`] — the one spelling every command that needs
/// the layout reads (`app_open_data_folder`, the recovery commands,
/// `backup_save`'s copy lookup). `pub(crate)`: the `backups` module
/// reuses it (the D-149 one-spelling law).
pub(crate) fn data_root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    SessionState::missing::<data_dirs::DataRoot, R>(
        app,
        "DataRootMissing",
        "the data directory was not resolved at startup",
    )
    .map(|root| root.0.clone())
}

/// The managed [`Db`] every database command needs, with the honest
/// no-database answer (recovery mode): the recorded D-037 fallback
/// with a diagnostic naming the state — not a panic, and not a
/// pretend-empty result (an empty page, default settings) that would
/// lie about the journal/the settings table being empty.
/// `pub(crate)`: the SEC-003 check (`session_paths::validate_ui_path`)
/// shares the same honest answer for its repository half.
///
/// T-440 (D-397): a startup that refused the database for a TYPED
/// §10 situation — `E_DB_TOO_NEW` (DB-004) or the UPD-004
/// rolled-back migration — parks that refusal as the managed
/// [`crate::StartupDbRefusal`], and this lookup answers the parked
/// envelope instead of the anonymous fallback: the session's
/// no-database REASON is known, so every database command (the
/// frontend startup probe's `projects_list` read among them) carries
/// the verdict the message screens render. The running database
/// always outranks the slot (checked first), so a session that later
/// recovered through `db_recreate`/`db_restore_backup` simply stops
/// answering the refusal — the shadowing is the honesty, not a
/// staleness bug (there is no `unmanage`; tauri keeps the first of a
/// type).
pub(crate) fn managed_db<R: Runtime>(app: &AppHandle<R>) -> Result<Db, AppError> {
    if let Some(state) = app.try_state::<Db>() {
        return Ok(state.inner().clone());
    }
    if let Some(refusal) = app.try_state::<crate::StartupDbRefusal>() {
        return Err(refusal.0.clone());
    }
    SessionState::missing::<Db, R>(app, "NoDatabase", "no database is running (recovery mode?)")
        .map(|db| db.inner().clone())
}

/// The §7.10 envelope of the `E_SYNC_RUNNING` refusal (§10's row:
/// "A second run, or a project edit during a sync" → "Command
/// rejected"): the code with its default `message_key`, empty params
/// and no details. Empty on purpose: the §10 row names no path,
/// project or field for this situation — the message is the same
/// "a sync is in progress, wait for it to finish" whatever the
/// command was — and there is no OS fact to attach (the refusal is a
/// policy answer, not a failure of the system). `pub(crate)`: the
/// IPC tests tie this envelope to the seam refusal the sync pipeline
/// (T-112+) will render the same way.
pub(crate) fn sync_running_refusal() -> AppError {
    AppError::new(ErrorCode::SyncRunning)
}

/// The managed global flag, with the honest missing-state answer (the
/// `managed_db`/`managed_session` shape): the state is managed by
/// `setup` before anything that could fail, so its absence is an
/// uninitialized-app bug — the recorded D-037 fallback with a
/// diagnostic naming it, not a panic, and not a silently-permissive
/// gate. The returned [`tauri::State`] derefs to `&SyncRunning`, so
/// callers use the seam directly. `pub(crate)`: the `sync_status`
/// command (T-121, `sync/reads.rs`) reads the flag through the same
/// fallback-carrying lookup — one truth with the gate.
pub(crate) fn managed_sync_flag<'a, R: Runtime>(
    app: &'a AppHandle<R>,
) -> Result<tauri::State<'a, crate::sync::running::SyncRunning>, AppError> {
    SessionState::missing::<crate::sync::running::SyncRunning, R>(
        app,
        "SyncRunningMissing",
        "the sync-running flag was not managed at startup",
    )
}

/// The SYS-005 gate every project-*changing* command runs as its
/// first act: while a sync holds the global `sync_running` flag
/// (SYS-004), the command answers the typed `E_SYNC_RUNNING`
/// refusal instead of mutating — "commands that change projects …
/// return `E_SYNC_RUNNING` during a sync". Today that is
/// [`project_add_manual`], [`exclusion_remove`],
/// [`projects_reorder`], — since T-077, it creates project rows —
/// `scan_commit` (`scan.rs`), — since T-108 —
/// [`crate::project_archive::project_archive`], — since T-109 —
/// [`crate::project_restore::project_restore`], — since T-110 —
/// [`crate::project_relink::project_relink`], and — since T-106 —
/// [`crate::project_update::project_update`]: the mutation commands
/// that exist; the
/// spec's `project_remove` and P1 `backup_restore` join this gate as
/// they land. Reads are never
/// gated (SYS-005 names the changing commands only).
///
/// A **check**, not an acquire: only the sync pipeline holds the
/// guard (`crate::sync::state::begin_sync`, `sync/running.rs` module
/// docs) — the flag
/// means "a sync is running", and a mutation holding it would make
/// the status lie and block a sync start behind an edit. The check
/// is a plain atomic load, deliberately the cheapest act of the
/// command: during a sync the refusal is the answer whatever the
/// input is (the mode gate precedes per-input validation — SEC-003
/// for the add flow — which a foreign path still never passes, it
/// just meets the mode answer first), and a command that slips in
/// just before a sync starts commits cleanly on either side of the
/// snapshot: the D-037 executor serializes it against the snapshot
/// read on the one connection.
///
/// `pub(crate)`: the scan commit (`scan.rs`) runs the same gate as
/// its first act.
pub(crate) fn reject_during_sync<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    if managed_sync_flag(app)?.is_running() {
        return Err(sync_running_refusal());
    }
    Ok(())
}

/// The strict UTF-8 path text for a stored or derived path whose text
/// is UTF-8 by construction ([`eunomia_fs::paths::path_text`]), mapped
/// to the one recorded class-only D-037 refusal when that invariant is
/// broken (T-648/D-642). The fallback carries `TargetPathNotUtf8` as
/// `os_kind` and the fixed sentence below — no path bytes, empty
/// params (SEC-008) — the single spelling phase 0's record join,
/// phase 2's backup `source_path`, `project_build_preview` and
/// `project_target_path` share.
pub(crate) fn path_text_or_fallback(path: &Path) -> Result<String, AppError> {
    eunomia_fs::paths::path_text(path).map_err(|_| {
        d037_fallback(
            "TargetPathNotUtf8",
            "a built target path is not valid UTF-8 — the stored \
             project path and the file name are UTF-8 by construction",
        )
    })
}

/// The admitted picked-folder pair the two repository-admitting flows
/// share: the SEC-003-validated canonical pick and the repository root
/// the `.git` walk resolved from it (T-648/D-642). The add flow's
/// PRJ-003 subfolder offer compares the two; the relink flow consumes
/// the root alone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RepoAdmission {
    /// The canonical form `session_paths::validate_ui_path` admitted.
    pub(crate) picked: PathBuf,
    /// The nearest repository root `find_git_root` resolved from it.
    pub(crate) root: PathBuf,
}

/// The repository-admission preamble both picked-folder flows run
/// before their database work: the SEC-003 UI-path gate
/// ([`crate::session_paths::validate_ui_path`] — canonical form or the
/// typed refusal), then the `.git` root walk on the blocking pool
/// (SYS-001) mapped through the shared join-failure and root-lookup
/// mappers (D-090's split). The SYS-005 `reject_during_sync` gate
/// stays each command's own first act; this helper owns the input
/// gate and the root probe that were duplicated verbatim
/// (T-648/D-642).
pub(crate) async fn admit_repo_root<R: Runtime>(
    app: &AppHandle<R>,
    path: &str,
) -> Result<RepoAdmission, AppError> {
    let picked = crate::session_paths::validate_ui_path(app, path).await?;
    let walked = picked.clone();
    let root =
        tauri::async_runtime::spawn_blocking(move || eunomia_fs::paths::find_git_root(&walked))
            .await
            .map_err(db::join_failure_to_app_error)?
            .map_err(|source| crate::project_register::repo_lookup_failed(&source))?;
    Ok(RepoAdmission { picked, root })
}

/// The one store-integer → wire-`i32` conversion (T-386, the D-274
/// one-spelling policy — T-378's fallback consolidation applied to the
/// wire counts): every count and position bound for the wire's i32
/// narrows HERE, whatever integer the source carries — the store's
/// row facts arrive as i64, an in-memory count (the dirty chips'
/// iterator count, D-217) as usize. Specta forbids BigInt-style wire
/// types (precision loss), and the counts this app moves (a run's
/// projects, the dirty chips, the library's rows) are nowhere near
/// the bound, so the posture is the reasoned panic — try_from +
/// expect (D-138's `wire_count` conversion, D-217's chips reading;
/// born from T-121's honest note) — NEVER a clamp (a clamp would
/// silently answer a wrong count on the wire; the panic is the honest
/// impossible-state answer) and never an `Err` (a display read grows
/// no failure mode for arithmetic that cannot happen). The
/// `TryFromIntError` equality bound keeps the failure mode the single
/// narrowing error every source shares. The `domain` label carries
/// the call site's own reasoned-expect sentence, so the diagnostics
/// stay subject-specific and every migrated site keeps its exact
/// text (the label names a count class, never a stored value — rule
/// 8's discipline at the label too); `&'static str` makes that
/// discipline compile-time — every site passes a literal, and a
/// derived label needs a deliberate conversion. The u32 twin on the
/// `sync://progress` wire is the private `progress_count` beside the
/// reporter (`sync/progress.rs`).
pub(crate) fn wire_i32<T>(count: T, domain: &'static str) -> i32
where
    i32: TryFrom<T, Error = TryFromIntError>,
{
    i32::try_from(count).expect(domain)
}

/// The one saturating narrowing to the wire's `u32` (T-632, D-627):
/// specta forbids 64-bit integers on the TS wire (D-049), so a store
/// count/position beyond `u32::MAX` (or below zero) saturates to
/// `u32::MAX` and the row stays on the wire — the shape
/// `db_verify`'s local helper carried before T-632 consolidated
/// every production `try_from(..).unwrap_or(u32::MAX)` spelling
/// here. Generic over the source integer (`i64` store cells,
/// `usize` counts alike); the bound is the plain `TryFrom` failure
/// mode the saturation absorbs.
pub(crate) fn narrow_u32<T>(value: T) -> u32
where
    u32: TryFrom<T>,
{
    u32::try_from(value).unwrap_or(u32::MAX)
}

/// The D-115 bounded echo: caller input echoed into an error envelope
/// is capped at 64 code points, with the truncation named — a §6.9
/// VIOLATING value is unbounded by definition (a 300 000-character
/// text, a gigabyte "name"), and it must ride neither the wire
/// envelope nor the §10 log line. The mock layer mirrors the same cap.
/// `pub(crate)`: the id-addressed project commands outside this file
/// (`project_archive.rs`, T-108; `project_restore.rs`, T-109) refuse
/// an unknown row id with the same bounded echo — one shape for a
/// caller-supplied id on the rule-8 surfaces (the `exclusion_remove`
/// spelling stays as the older, short-id form).
pub(crate) fn bounded_echo(value: &str) -> String {
    const ECHO_CODE_POINTS: usize = 64;
    clamp_code_points(value, ECHO_CODE_POINTS)
}

/// The one code-point clamp device (D-622, consolidated at the T-628
/// round-1 review): the first `cap` code points plus the exact count
/// of the rest (`(+N more code points)`), so the cut is always named,
/// never silent. `bounded_echo` (64), `bounded_param` (1024) and the
/// updater's notes bound (16,384, D-622) are thin spellings of this
/// one shape at their own caps — the marker text lives here only.
/// Linear in the input length (one count, one take).
pub(crate) fn clamp_code_points(value: &str, cap: usize) -> String {
    let total = value.chars().count();
    if total <= cap {
        value.to_owned()
    } else {
        let bounded: String = value.chars().take(cap).collect();
        format!("{bounded} (+{} more code points)", total - cap)
    }
}

/// An `activity_list` input rejection: `E_VALIDATION` with the field,
/// the offending value and the reason as params (UI-011's "where" for
/// a rejected filter; the default `errors.validation` key, the same
/// shape the recovery commands' rejections use). `pub(crate)`: the
/// SEC-003 check (`session_paths::rejected_ui_path`) builds its
/// rejection through this one builder — a single copy of the wire
/// shape (the `managed_db` reuse pattern).
///
/// The `field`, `value` and `reason` params are CLAMPED here (D-553):
/// the builder is the one place every rejection echo flows through, so
/// the bound lives with it — a §6.9-violating value is unbounded by
/// definition (a multi-megabyte id, path or settings value), and it
/// must ride neither the wire envelope nor the §10 log line (the
/// 5 × 10 MB rotation bound is a bound on file count, not line
/// size). The cap is [`PARAM_ECHO_CODE_POINTS`] — larger than
/// D-115's 64-code-point name echo (paths and ids keep their
/// diagnostic value), small enough that no caller input can rotate
/// the log; sites that pre-bound with [`bounded_echo`] (≤ 64 code
/// points plus its marker) are far under the cap and unchanged. The
/// `field` clamp is defense in depth for the same reason (the
/// round-1 P1-1 fix: every current site passes a literal, and a
/// future one passing caller text stays bounded).
pub(crate) fn rejected_field(field: &str, value: &str, reason: &str) -> AppError {
    let mut error = AppError::new(ErrorCode::Validation);
    error
        .params
        .insert("field".to_owned(), bounded_param(field));
    error
        .params
        .insert("value".to_owned(), bounded_param(value));
    error
        .params
        .insert("reason".to_owned(), bounded_param(reason));
    error
}

/// The D-553 builder-level clamp cap: the payload bound
/// [`rejected_field`] and [`rejected_setting`] apply to their `value`
/// and `reason` params. 1024 code points — large enough that every
/// real path, id and reason rides whole, small enough that a hostile
/// multi-megabyte echo cannot become a megabyte-scale log line.
const PARAM_ECHO_CODE_POINTS: usize = 1024;

/// The D-553 builder-level clamp, D-115's device at the builder's own
/// larger cap: the first 1024 code points plus the count of the rest.
/// Applied inside the two `E_VALIDATION` builders so every call site
/// inherits the bound without each spelling its own. `pub(crate)`
/// since T-591: the store-error seam's settings-write and query-bound
/// arms share the builder-level bound (the same clamp, one spelling).
pub(crate) fn bounded_param(value: &str) -> String {
    clamp_code_points(value, PARAM_ECHO_CODE_POINTS)
}

/// Converts an [`ErrorCode`] into the store's validating §10
/// newtype (D-553) — the typed code the sync-run writers take. Every
/// `ErrorCode` literal is registry-shaped (pinned by the errors
/// suite: each of the twenty-two literals round-trips through the
/// `E_*` shape), so the `expect` is the reasoned-posture conversion,
/// never a runtime risk — the same justification the journal sites'
/// `FailureCode::new` comments carry.
pub(crate) fn registry_code(code: ErrorCode) -> eunomia_store::action_log::FailureCode {
    eunomia_store::action_log::FailureCode::new(code.as_str())
        .expect("every ErrorCode literal is registry-shaped (the errors suite pin)")
}

/// The one journaling entry point (T-391, the T-324 round-1 review's
/// P2-1 follow-up, D-228's recorded pairing hole): a journaled
/// operation inserts its row through [`insert`](eunomia_store::action_log::insert)
/// AND records the entry into the transaction's
/// [`MirrorBuffer`](crate::journal_mirror::MirrorBuffer) as ONE pair — the
/// manual two-line shape it replaced let a site do half a pair (a row
/// without its mirror, or a mirror without its row); a site routing
/// through here physically cannot. The guarantee is scoped honestly:
/// the raw [`insert`] stays reachable by design (the deliberate
/// non-sites below), so an insert-WITHOUT-record site remains
/// writable — the structural pins hold the record half (the unity
/// pin's spelling) and the order (the failure-arm pin), not the row
/// half; that residual gap is recorded in D-291's blind-spot list,
/// and a new app-layer site reaching for the raw [`insert`] for a
/// PAIR is the review-visible drift the pins deliberately do not
/// cover. The order is the sites' existing one — insert, THEN
/// record: a failed insert surfaces through `?` before the record
/// runs, so the buffer never holds an entry for a row that does not
/// exist (the executor's flush would emit a mirror line naming a
/// non-row — D-051's lie, one layer earlier). The record itself only
/// buffers: the flush still happens exclusively after the commit,
/// executor-owned (D-228's boundary, unchanged). Returns
/// [`insert`]'s own `Result` — the rowid and the store error
/// verbatim — so every caller keeps its existing error mapping
/// (`store_errors::storage_to_app_error`'s `ActivityLogReads`
/// family at the app-layer sites, the `journal.failures` swallow in
/// `sync::phase4`) and every diagnostic text stays byte-identical.
///
/// Not every journal insert pairs (the
/// recovery sweep's deliberately unmirrored `sync.run_interrupted`,
/// D-244 — store-side, below the buffer's app-layer home; the tests'
/// fixture seeds): those stay on the raw [`insert`], and this
/// helper's doc is the record of why. `pub(crate)`: the pairing
/// contract spans the app layer — every PAIRING site routes through
/// here, several indirectly through the in-transaction helpers that
/// are themselves callers (`register_project`, `journal_instruction`,
/// `headings::journal`, `assignments::journal`,
/// `variants::journal_variant`; the structural unity pin in
/// `ipc_tests.rs` holds the one-record-spelling claim, and a closure
/// that journals nothing correctly reaches neither).
pub(crate) fn journal_and_record(
    transaction: &rusqlite::Transaction<'_>,
    entry: &LogEntry<'_>,
    mirror: &mut journal_mirror::MirrorBuffer,
) -> Result<i64, StorageError> {
    let id = insert(transaction, entry)?;
    mirror.record(entry);
    Ok(id)
}

/// DB-021's verdict as `projects_list` serves it (MAIN-028; D-121's
/// routed follow-up, closed by T-254): the row-decidable DB-014 half
/// plus the live flag read from the session cache the
/// `state://dirty` service maintains.
///
/// An archived project is never counted as dirty (DB-014 — the
/// rule's only half the §6.2 row decides alone, decided here
/// whatever a stale cache entry might still say). An active
/// project's verdict is the [`DirtyState`] cache's last recorded
/// value — the same map the service diffs its next `state://dirty`
/// event against, so a read is always consistent with the cache the
/// service last recorded. The event itself is at-least-once and may
/// carry a superseded change the cache no longer holds (the
/// service's overlap contract), so a consumer reconciling the two
/// treats this read as the truth — the event updates, the read
/// corrects. The divergence is transient in both directions: the
/// event may lead the cache by the service's emit→record window, and
/// the read lags it exactly that long — the next read settles either
/// way. A project the cache has not observed yet reads as the
/// baseline **clean** (D-121's diff rule: absent ≡ clean), and so
/// does a missing state entirely — `setup` manages it before
/// anything that could fail (recovery mode included), so its absence
/// is an uninitialized-app bug, and the honest degraded answer is
/// the clean baseline, not a failed read over a display flag.
///
/// The lookups are per row, not one atomic snapshot (the round-1
/// review's note): a concurrent pass recording between two rows can
/// mix pre- and post-pass verdicts in one response — every value
/// still a verdict the cache truthfully held, and cheaper than a
/// map clone per read; the next read (or event) settles it.
/// `pub(crate)`: the `sync_status` command (T-121, `sync/reads.rs`)
/// aggregates the SAME verdicts into the panel's dirty count — one
/// truth with the column and the event, never a second derivation.
pub(crate) fn dirty_verdict(
    cache: Option<&DirtyState>,
    project: &eunomia_store::projects::Project,
) -> bool {
    match project.state {
        // DB-014: an archived project takes part in no sync and is
        // never counted as dirty — the rule's only row-decidable
        // half, checked before the cache so a stale entry (archived
        // after the last pass, before the next one prunes it) cannot
        // leak a dot onto an archived column.
        ProjectState::Archived => false,
        // Active: the service's last known verdict, clean baseline
        // for the not-yet-observed.
        ProjectState::Active => cache
            .map(|cache| cache.last_verdict(&project.id))
            .unwrap_or(false),
    }
}

/// Maps a store failure of the `projects_list` read onto the §7.10
/// wire — the D-093 boundary: this is the first command consuming the
/// projects repository, and it maps [`ProjectsError`] beside the
/// `StorageError` shapes the commands above already unwrap (folding
/// the two store error families together stays a recorded follow-up
/// for a store-side task allowed to edit `src-tauri`). SQLite
/// failures go through the shared base classifier; everything else is
/// the recorded D-037 fallback — `E_DB_CORRUPT` remains the lie
/// D-037 rejected (one bad cell must not force the destructive
/// recovery screen). `pub(crate)`: the IPC tests map their store
/// errors through it too, and the unit tests drive its arms
/// directly (the mapper's single-copy home is this module by
/// D-149's ruling — D-564 kept it out of `store_errors.rs`, and
/// T-593/D-565 moved it here from `commands.rs`; the multi-copy
/// families live in `crate::store_errors` since T-591).
pub(crate) fn projects_store_to_app_error(error: ProjectsError) -> AppError {
    match error {
        ProjectsError::Sql(source) => db::sqlite_error_to_app_error(source),
        // A stored cell outside its closed vocabulary: corruption, not
        // caller input — the fallback with the family's corrupt label
        // and a class-only diagnostic naming the column, never the
        // stored value (the T-027 round-2 rule: a tampered cell is
        // arbitrary database text, and `params`/`os_message` are
        // exactly the surfaces the log line and the localized message
        // read).
        error @ ProjectsError::Member { .. } => {
            d037_fallback("ProjectsCorrupt", &error.to_string())
        }
        // The write-path outcomes a command consuming this mapper does
        // not map itself (`exclusion_remove` pre-empts its one by-id
        // outcome — NotFound — with the typed refusal before the
        // mapper runs, and `projects_reorder` maps its own
        // `ReorderMismatch` the same way); if one ever arrives anyway,
        // the same fallback keeps the family label and class-only text
        // — never the `path_key` or id, which are stored,
        // path-derived identifiers on the same SEC-008 surfaces.
        write_outcome => d037_fallback(
            "ProjectsError",
            match &write_outcome {
                ProjectsError::DuplicatePathKey { .. } => {
                    "a duplicate path key conflict reached a command that does not map it"
                }
                ProjectsError::NotFound { .. } => {
                    "a by-id write outcome reached a command that does not map it"
                }
                ProjectsError::ReorderMismatch { .. } => {
                    "a reorder mismatch reached a command that does not map it"
                }
                ProjectsError::Member { .. } | ProjectsError::Sql(_) => {
                    "an unexpected projects store outcome"
                }
            },
        ),
    }
}

#[cfg(test)]
mod tests {
    //! The support layer's pure seam tests: the projects mapper's
    //! arms, the echo clamps (D-115/D-553) and the wire-count
    //! conversion — the batteries that lived in `commands.rs`'s test
    //! module beside the items, moved with them (T-593/D-565).

    use super::*;
    use crate::errors::ErrorCode;

    // ---- `projects_list` store-error mapping pins (T-072) --------------

    #[test]
    fn a_corrupt_projects_cell_maps_to_the_fallback_with_its_own_label() {
        // Arrange: the store's corrupt-cells rejection — a stored
        // vocabulary member outside the CHECK vocabulary (the D-039
        // policy; only corruption or a newer app version can produce
        // it, the CHECKs make the API path unreachable).
        let stored = ProjectsError::Member { column: "state" };

        // Act
        let app_error = projects_store_to_app_error(stored);

        // Assert: the D-037 fallback with the `ProjectsCorrupt`
        // diagnostic — NOT E_VALIDATION (the §10 row would blame the
        // user's input for database corruption) and NOT E_DB_CORRUPT
        // (one bad cell must not force the destructive recovery
        // screen), and no raw cell on any surface the log line or the
        // localized message reads: `params` empty, `os_message` the
        // fixed column-only diagnostic (the T-027 round-2 rule).
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty(), "no raw cell travels in params");
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("ProjectsCorrupt"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a stored state cell is outside its vocabulary"),
            "the diagnostic names the column and class only"
        );
    }

    #[test]
    fn unreachable_write_outcomes_map_to_the_fallback_without_stored_text() {
        // Arrange: the three write-path outcomes a list read cannot
        // produce, each carrying a stored, path-derived identifier.
        let outcomes = [
            ProjectsError::DuplicatePathKey {
                path_key: "/repos/secret-project".to_owned(),
            },
            ProjectsError::NotFound {
                id: "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned(),
            },
            ProjectsError::ReorderMismatch {
                unknown: vec!["0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned()],
                missing: 1,
                duplicates: 0,
            },
        ];

        // Act
        for outcome in outcomes {
            let app_error = projects_store_to_app_error(outcome);

            // Assert: the same D-037 fallback with the family label and
            // class-only text — the identifier never reaches `params`
            // or `os_message` (SEC-008's surfaces; a stored id or
            // path_key is database text, exactly what the rule keeps
            // off the wire).
            assert_eq!(app_error.code, ErrorCode::DbLocked);
            assert_eq!(app_error.message_key, "errors.db_locked");
            assert!(app_error.params.is_empty());
            let details = app_error.details.expect("the details carry the cause");
            assert_eq!(details.os_kind.as_deref(), Some("ProjectsError"));
            let message = details.os_message.expect("the diagnostic is present");
            assert!(
                !message.contains("/repos/secret-project") && !message.contains("0193a2bb"),
                "no stored identifier travels in the diagnostic, got: {message}"
            );
        }
    }

    #[test]
    fn the_narrow_u32_saturates_out_of_range_and_passes_in_range() {
        // T-632/D-627 reading D: the one wire narrowing — in-range
        // values pass through (both source shapes), an overflow
        // saturates to u32::MAX, and a negative store cell (absurd
        // data) saturates the same way instead of wrapping.
        assert_eq!(narrow_u32(0i64), 0);
        assert_eq!(narrow_u32(42i64), 42);
        assert_eq!(narrow_u32(i64::from(u32::MAX)), u32::MAX);
        assert_eq!(narrow_u32(i64::from(u32::MAX) + 1), u32::MAX);
        assert_eq!(narrow_u32(-1i64), u32::MAX);
        assert_eq!(narrow_u32(7usize), 7);
        assert_eq!(narrow_u32(usize::MAX), u32::MAX);
    }

    #[test]
    fn the_bounded_echo_caps_at_sixty_four_code_points_and_names_the_rest() {
        // The D-115 cap, directly: a short value rides whole; a long
        // one carries its first 64 code points and the count of the
        // rest — never the whole unbounded input.
        assert_eq!(bounded_echo("short"), "short");
        let long = "x".repeat(300);
        let echoed = bounded_echo(&long);
        assert!(echoed.starts_with(&"x".repeat(64)));
        assert!(echoed.ends_with("(+236 more code points)"), "got: {echoed}");
    }

    /// The D-553 clamp cap: the builder-level bound the two
    /// `E_VALIDATION` builders apply — larger than D-115's 64-code-
    /// point name echo (paths and ids keep their diagnostic value),
    /// small enough that a megabyte-scale caller echo cannot become a
    /// megabyte-scale log line (the 5 × 10 MB rotation bound is a
    /// bound on file count, not line size).
    const PARAM_ECHO_CODE_POINTS: usize = 1024;

    #[test]
    fn rejected_field_clamps_the_value_and_reason_echoes() {
        // The single-builder clamp (D-553): every `rejected_field`
        // site — the ten-plus the audit found unbounded (variant ids,
        // scan paths, session paths, activity filters) — routes its
        // echo through here, so the builder itself owns the bound.
        // A short value rides whole; a long one carries its first
        // 1024 code points and the count of the rest.
        let short = rejected_field("id", "short", "no row with this id");
        assert_eq!(short.params.get("value").map(String::as_str), Some("short"));
        assert_eq!(
            short.params.get("reason").map(String::as_str),
            Some("no row with this id")
        );

        let long_value = "v".repeat(PARAM_ECHO_CODE_POINTS + 5000);
        let long_reason = "r".repeat(PARAM_ECHO_CODE_POINTS + 5000);
        let refused = rejected_field("path", &long_value, &long_reason);
        let value = refused.params.get("value").expect("the value echoes");
        assert!(
            value.starts_with(&"v".repeat(PARAM_ECHO_CODE_POINTS)),
            "the echo keeps the cap's head"
        );
        assert!(
            value.ends_with("(+5000 more code points)"),
            "the echo names what was cut, got: {}…",
            &value[..80]
        );
        let reason = refused.params.get("reason").expect("the reason echoes");
        assert!(
            reason.ends_with("(+5000 more code points)"),
            "the reason is bounded by the same cap, got: {}…",
            &reason[..80]
        );
    }

    #[test]
    fn the_clamp_counts_code_points_not_bytes() {
        // The round-1 P3-5 fix: the cap's semantics are code points
        // (D-115's device) — a byte-based regression
        // (`value.len()`/`bytes().take()`) would pass the ASCII cases
        // above while mangling multi-byte input near the cap. The
        // snowman is 3 UTF-8 bytes per code point, so the two counts
        // disagree by 3× exactly here.
        let multi_byte = "\u{2603}".repeat(PARAM_ECHO_CODE_POINTS + 300);
        let refused = rejected_field("path", &multi_byte, "must exist");
        let value = refused.params.get("value").expect("the value echoes");
        let head_code_points = value.chars().take_while(|ch| *ch != ' ').count();
        assert_eq!(
            head_code_points, PARAM_ECHO_CODE_POINTS,
            "the echo's head is exactly the cap in CODE POINTS, got {head_code_points}"
        );
        assert!(
            value.ends_with("(+300 more code points)"),
            "the marker counts code points, got: {}…",
            &value[value.len().saturating_sub(80)..]
        );
    }

    // -----------------------------------------------------------------------
    // The wire-count conversion (T-386, D-286): the helper's own
    // behavior — the identity over the in-range span and the domain
    // label riding the reasoned panic verbatim. The one-spelling claim
    // over the workspace is pinned structurally in `ipc_tests.rs`
    // (the pin's needles must not live in the file they scan).
    // -----------------------------------------------------------------------

    #[test]
    fn wire_i32_answers_the_in_range_store_integer_unchanged() {
        // The conversion is total over i32's own span: the source
        // integer passes through with value and sign untouched, from
        // BOTH source kinds the sites use (the store's i64 row facts,
        // the in-memory usize count). The boundaries are asserted as
        // literals, never derived (the suite's
        // mutation-honesty trick). A posture change to a clamp or a
        // saturating conversion stays green HERE by design — a clamp
        // is identity over the in-range span — and reddens the panic
        // pin and the unity pin instead (D-286's M2).
        assert_eq!(wire_i32(0_i64, "test"), 0);
        assert_eq!(wire_i32(41_i64, "test"), 41);
        assert_eq!(wire_i32(2_147_483_647_i64, "test"), 2_147_483_647);
        assert_eq!(wire_i32(-2_147_483_648_i64, "test"), -2_147_483_648);
        assert_eq!(wire_i32(41_usize, "test"), 41);
        assert_eq!(wire_i32(2_147_483_647_usize, "test"), 2_147_483_647);
    }

    #[test]
    #[should_panic(expected = "the domain label rides the panic verbatim")]
    fn wire_i32_panics_with_the_call_site_label_verbatim() {
        // The posture's diagnostic contract: the panic message opens
        // with the CALL SITE's own sentence (`expect` prefixes it; the
        // `TryFromIntError` detail follows), so a genericized or
        // reworded label reddens here — the subject-specific
        // diagnostic is pinned behavior, not prose.
        wire_i32(
            2_147_483_648_i64,
            "the domain label rides the panic verbatim",
        );
    }

    // ---- T-648/D-642: the one path-text refusal and admission preamble ----

    #[test]
    fn path_text_or_fallback_returns_valid_text_and_refuses_with_the_one_wire_os_kind() {
        assert_eq!(
            path_text_or_fallback(Path::new("/repos/demo/AGENTS.md")).expect("valid path text"),
            "/repos/demo/AGENTS.md"
        );
        #[cfg(unix)]
        {
            use std::ffi::OsStr;
            use std::os::unix::ffi::OsStrExt;
            let broken = Path::new(OsStr::from_bytes(b"/repos/\xff\xfe.md"));
            let error = path_text_or_fallback(broken).expect_err("the broken path must be refused");
            assert_eq!(error.code, ErrorCode::DbLocked);
            assert_eq!(error.message_key, "errors.db_locked");
            assert!(error.params.is_empty(), "no broken bytes in params");
            // The wire envelope carries the one os_kind label and no
            // bytes of the broken path (SEC-008).
            let wire = serde_json::to_value(&error).expect("AppError serializes");
            assert_eq!(
                wire["details"]["os_kind"],
                serde_json::json!("TargetPathNotUtf8")
            );
            assert_eq!(wire["params"], serde_json::json!({}));
            assert!(
                !wire.to_string().contains('\u{fffd}'),
                "no broken path bytes on the wire: {wire}"
            );
            let details = error.details.expect("the refusal carries details");
            assert_eq!(details.os_code, None);
            assert_eq!(
                details.os_message.as_deref(),
                Some(
                    "a built target path is not valid UTF-8 — the stored \
                     project path and the file name are UTF-8 by construction"
                )
            );
        }
    }

    #[test]
    fn admit_repo_root_returns_the_canonical_pick_and_its_repository_root() {
        use std::fs;
        let temp = tempfile::tempdir().expect("a temp directory");
        let repo = temp.path().join("repo");
        fs::create_dir_all(repo.join(".git")).expect("the .git fixture");
        let subfolder = repo.join("packages").join("inner");
        fs::create_dir_all(&subfolder).expect("the subfolder fixture");
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("the mock app builds");
        app.manage(crate::session_paths::SessionPaths::new());
        let picked =
            eunomia_fs::paths::canonicalize(&subfolder).expect("the fixture canonicalizes");
        crate::session_paths::remember_pick(app.handle(), picked.clone())
            .expect("the pick is remembered");
        let admission = tauri::async_runtime::block_on(admit_repo_root(
            app.handle(),
            &subfolder.display().to_string(),
        ))
        .expect("the picked subfolder is admitted");
        assert_eq!(admission.picked, picked);
        assert_eq!(
            admission.root,
            eunomia_fs::paths::canonicalize(&repo).expect("the root canonicalizes"),
            "the walk resolves the nearest repository root, not the pick"
        );
        // Windows teardown rule: the app's managed state drops first.
        drop(app);
        drop(temp);
    }

    #[test]
    fn admit_repo_root_maps_a_folder_outside_any_repository_to_e_not_a_repo() {
        use std::fs;
        let temp = tempfile::tempdir().expect("a temp directory");
        let plain = temp.path().join("plain");
        fs::create_dir_all(&plain).expect("the plain folder fixture");
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("the mock app builds");
        app.manage(crate::session_paths::SessionPaths::new());
        let picked = eunomia_fs::paths::canonicalize(&plain).expect("the fixture canonicalizes");
        crate::session_paths::remember_pick(app.handle(), picked.clone())
            .expect("the pick is remembered");
        let error = tauri::async_runtime::block_on(admit_repo_root(
            app.handle(),
            &plain.display().to_string(),
        ))
        .expect_err("a folder outside any repository is not admitted");
        assert_eq!(error.code, ErrorCode::NotARepo);
        assert_eq!(
            error.params.get("path").map(String::as_str),
            picked.to_str(),
            "the refused path is the canonical pick"
        );
        assert!(error.details.is_none());
        // Windows teardown rule: the app's managed state drops first.
        drop(app);
        drop(temp);
    }
}
