//! The sync pipeline's phase 2 — backups (spec §9.4 phase 2, §7.6
//! BKP-001…011 via the fs crate, §10's `E_BACKUP_FAILED` row, OUT-006/
//! OUT-019; task T-115): for every project phase 1 said the run will
//! write AND whose target file exists, copy that file into the §5.5
//! backups tree through [`eunomia_fs::backup`] — which verifies the
//! copy's size and SHA-256 before it counts (BKP-010) — and record
//! each copy in `backup_records` through the new
//! [`eunomia_store::backup_records`] writer. Any error aborts the
//! whole run before a single target byte moves — with one ruled
//! exception (T-640/D-629): a target deleted between preflight and
//! its copy is the creation case, not an abort (below).
//!
//! **Who gets a copy (§9.4 phase 2 step 1's two conditions).** "For
//! each project that will be written and whose target file exists":
//! the first half is phase 1's `ready` verdict (§9.4's own words —
//! `unchanged` projects are not written, and `skipped` ones were
//! refused), the second is [`ReadyProject::existing_size`] being
//! `Some` (OUT-005's creation case: a project whose target does not
//! exist yet has nothing to back up — the write creates the file).
//! `unchanged`/`skipped` projects therefore never reach the copy
//! loop, and a run whose eligible list is EMPTY performs no copy, no
//! record and no abort-adjacent work at all — the run continues
//! (§9.4's pipeline has no step for "nothing to back up" because
//! zero copies cannot fail).
//!
//! **The vanished target (T-640/D-629).** Eligibility above is
//! phase 1's fact, frozen at preflight; the file can still vanish
//! between that read and this phase's copy (an editor saves by
//! rename, `git` cleans the tree). The fs operation answers that as
//! [`BackupError::SourceFailed`] with an `io::ErrorKind::NotFound`
//! origin — the entry gate's stat or the one open found nothing
//! there ([`source_vanished`]). That one refusal class is the
//! creation case: the copy loop moves on with no copy, no record and
//! no journal entry for the project (nothing was copied to record),
//! exactly as a project whose target never existed was always
//! treated. The vanished project still reaches phase 3 on its
//! phase-1 plan — a whole-file write creates the file; a scheme-B
//! splice recreates it from the snapshot (D-242's accepted mid-run
//! deletion outcome, now independent of which side of the copy the
//! deletion landed on). Every other refusal keeps the abort below
//! byte-identical: `SourceFailed` of any other kind (permission
//! denied included), `CopyFailed` — a `NotFound` there is a
//! backup-side failure, never the target — `VerifyFailed`,
//! `SourceNotFile`, and the name/folder classes.
//!
//! **Dedup rides the store's lookup (BKP-010) — and writes no row.**
//! Before each copy the phase's one read transaction asks
//! [`backup_records::last_checked`] for the newest checked copy of
//! the "project and file" pair and hands its digest to the fs
//! operation as `last_backup_sha256_hex` — but only after the copy
//! loop has verified the recorded copy's FILE still exists on the
//! blocking pool: an `ok` row can outlive its file (D-122's recorded
//! window — a user-deleted backups tree, a quarantined copy), and a
//! dedup over a missing file would send phase 3 into its write with
//! no restore point, exactly what BKP-005's "no forced write without
//! a backup" forbids. A vanished copy therefore loses its dedup
//! claim: the phase hands the fs operation no digest and a fresh
//! copy is made (D-091's own docs place the existence question on
//! the caller). An equal digest then returns
//! [`BackupOutcome::Deduplicated`] — no file, no folders — and the
//! bookkeeping stays with the EXISTING row: the schema's UNIQUE
//! `backup_path` column is one row per copy, and a dedup decision
//! creates no copy. BKP-010's "the record points to the existing
//! one" is therefore read as "the pair's record-pointer resolves to
//! the existing copy" — the existing `ok` row already documents it
//! (its own run, its own stamp), and a second row over the same file
//! cannot exist. A dedup decision therefore leaves nothing new
//! behind — no file, no row, no journal entry — and the committed
//! rows are the run's record: the phase returns nothing on success
//! (the run's summary and `backups_list` read the committed rows
//! back, D-217's read-the-rows posture).
//!
//! **The composition, D-130-shaped** (two transactions around a
//! blocking pass — the phase 0/1 pattern):
//!
//! 1. ONE read transaction: each eligible pair's last checked
//!    digest. The project facts (name, scheme, base name) ride
//!    phase 1's ready verdicts from the snapshot (T-635/D-624) —
//!    no `projects` row is re-read here, so a mutation committing
//!    after the snapshot cannot rename this run's backups under
//!    content built with the old name/scheme. The
//!    `source_path` spelling stored in every record is the RESOLVED
//!    path's text — D-122's one-stable-spelling contract; a resolved
//!    path that is not UTF-8 is the class-only refusal (the phase-0
//!    `target_path_text` family), never a lossy copy.
//! 2. The copy loop on `spawn_blocking` AFTER the transaction
//!    (SYS-001, the D-096 ordering — three streaming passes per file
//!    over possibly dead volumes must never hold the one database
//!    lock), through the injected `backup` operation: production
//!    closes over [`eunomia_fs::backup::backup_target_file`] itself;
//!    tests substitute failing copies (the D-089 free-space seam
//!    pattern — the fault points of spec 15.1 T-F1 live behind the fs
//!    crate's own `fault-injection` feature, which release builds
//!    never enable, so the app layer's seam is the honest injector).
//!    The loop stops at the first error that is not the
//!    vanished-target case (the module docs) and keeps what it made.
//! 3. ONE write transaction: every CREATED copy's record lands `ok`
//!    (§9.4 phase 2 step 1: "add a record to `backup_records`"; the
//!    BKP-010 check already passed inside the fs operation), with one
//!    `created_at` for the whole run (D-061: the run's instant is a
//!    parameter, resolved once into the `BackupTime` the copy names
//!    carry and the DB-002 stamp the records carry — record and name
//!    cannot disagree). The same transaction journals one
//!    `backup.created` entry per CREATED record (T-124/D-223:
//!    LOG-001…004's "backup creation" gains its first producer — the
//!    entity is the record's UUIDv7 id, the project column names the
//!    project, and `Details::File` carries the copy's on-disk path,
//!    D-119's own convention note). Dedup decisions write no row and
//!    no entry (the module docs' UNIQUE ruling — no copy was
//!    created; the existing row already documents the pair).
//!
//! **The abort path (§9.4 phase 2 step 2, BKP-005/009).** Any copy or
//! verify error other than the vanished-target case above:
//!
//! * the copies THIS run created are physically deleted first — on
//!   the blocking pool, `NotFound` already converged (D-091's
//!   `remove_copy` ruling), §9.5's transient-hold ladder applied
//!   (100/300/900 ms on a sharing violation or access denied ON
//!   WINDOWS, the shared `eunomia-fs` primitive since T-596/D-562 —
//!   the same backoff the retention prunes ride; on Unix the removal
//!   runs once, the raw 32/5 this module used to match un-gated
//!   being EPIPE and EIO there), and the failed copy's
//!   own leftover partial bytes (`cleanup: Some`, the fs operation's
//!   retrier handshake) swept with them; a deletion the filesystem
//!   still refuses leaves that copy's record `ok` (a verified live
//!   copy is a fact, not debris — the same never-lying-mark rule
//!   D-122 fixed for `pruned`) and the refusal rides the run row's
//!   details as a class-only count;
//! * ONE write transaction then writes the whole verdict: the
//!   created-but-deleted copies' records land AS `discarded` (§6.4's
//!   history-of-a-gone-copy status — born terminal, because the
//!   alternative, insert-`ok`-then-mark, spends a transaction to
//!   reach the same cells), [`abort_run`] finishes the run `aborted`
//!   with `E_BACKUP_FAILED` and the ABORT's own instant as
//!   `finished_at` — the injected `abort_clock`, read once right
//!   before this transaction, never the run's backup instant (which
//!   would strike the whole copy pass and sweep out of the run's
//!   duration: a slow backup that aborts read as a run of zero
//!   duration, T-325) — and [`reset_projects_not_started`]
//!   returns every non-`skipped` verdict to `not_started`
//!   ("the last sync of every project stays unchanged" is OUT-020's
//!   `last_synced_at`/`last_synced_hash`, which no code path here
//!   touches — the reset keeps the run's OWN rows honest). The same
//!   transaction journals the run's `sync.run_aborted` entry (S10's
//!   "cancel entry", T-124/D-223): error/error, the `sync_run`
//!   entity, the FAILING project in the project column, and
//!   `Details::Failure` with §10's complete field list — the code,
//!   the failed copy's source path, the OS code
//!   (`BackupError::os_code`). No creation entries on this path:
//!   the copies were swept before any record committed, and an entry
//!   claiming a created backup for a born-deleted copy would lie;
//! * the caller hears the typed `E_BACKUP_FAILED` envelope whose
//!   `details` carry BKP-005's field list: the project NAME (the one
//!   §10 message the spec explicitly demands it in — the ruling this
//!   module records against the class-only default), the source path,
//!   the backups folder, the OS code (`BackupError::os_code`) and
//!   error type, the cause (`BackupError`'s Display), and §10's
//!   recommendation ("Fix the cause from the error text and retry").
//!   The run ROW's `details` stay class-only (project id, error type,
//!   paths, OS facts — no stored name text; SEC-008).
//!
//! A failure of the record or abort TRANSACTION itself is not a
//! backup error: the store error propagates as-is (the D-131 posture
//! — every `Err` before the abort leaves the run row `running`, the
//! crash-recovery rule's case), and on the record path the phase
//! first deletes the copies it made (they would be unreferenced
//! debris otherwise; best-effort, the D-091 sweep posture). A process
//! death between the file deletions and the abort transaction leaves
//! deleted files, no records and a `running` row — the startup
//! `interrupted` recovery's case, the same window D-122 recorded for
//! its delete-first order.
//!
//! **After this phase succeeds, the run cannot be canceled** (§9.4
//! phase 2 step 3): phase 2's `Ok` is the pipeline's point of no
//! return — everything after it (the write phase) is §9.4's own
//! forward march. The cancellation policy itself belongs to the
//! `sync_run` command (T-118), exactly as D-130/D-131 recorded.
//!
//! **Idempotence by convergence.** A retried run after an abort
//! starts phase 0 anew: the aborted run's rows are history (its
//! records `discarded`, its files gone), the eligible list is
//! re-derived, and a leftover copy that survived a refused deletion
//! is simply the pair's newest checked copy — the retry's dedup
//! lookup points at it (BKP-010's own acceptance). Nothing in this
//! phase requires recognizing a previous attempt's state.

use std::path::{Path, PathBuf};

use jiff::Timestamp;

use eunomia_core::backup_name::{BACKUPS_LAYOUT_ROOT, BackupTime, backup_dir_name, backup_os_path};
use eunomia_core::project::{BaseName, ProjectId, Scheme};
use eunomia_fs::backup::{BackupCopy, BackupError, BackupOutcome, BackupTarget};
use eunomia_store::action_log::{
    Action, Details, Entity, EntityType, FailureCode, Level, LogEntry, Outcome, Visibility,
};
use eunomia_store::backup_records::{
    BackupRecordStatus, CheckedCopy, NewBackupRecord, insert as insert_record, last_checked,
};
use eunomia_store::sync_runs::{AbortDetails, abort_run, reset_projects_not_started};

use crate::app_support::registry_code;
use crate::db::{
    Db, backup_records_to_app_error, join_failure_to_app_error, sync_runs_to_app_error,
};
use crate::errors::{AppError, ErrorCode, ErrorDetails, d037_fallback};
use crate::store_errors::{StorageFamily, storage_to_app_error};
use crate::sync::phase1::{Phase1Outcome, PreflightVerdict};
use crate::sync::spawn_blocking;

/// One eligible project's copy inputs — everything the blocking copy
/// loop needs, owned (the loop moves onto the pool, SYS-001).
struct EligibleBackup {
    /// The project row id (also the `ProjectId` the name builders
    /// gate; DB UUIDv7s always pass, D-080).
    project_id: ProjectId,
    /// The raw project name — the builders clean it into the slug.
    project_name: String,
    /// The snapshot project's scheme, verbatim from phase 1's
    /// ready verdict (the backup file name's first input, SEC-006).
    scheme: Scheme,
    /// The target's base name (the enum file name's other half).
    base_name: BaseName,
    /// The resolved target file — the copy's source (§9.4 phase 1
    /// step 2 resolved it; the fs operation opens what it is given).
    source: PathBuf,
    /// The resolved path's text — the record's `source_path`
    /// (D-122's one stable spelling per file).
    source_text: String,
    /// The pair's newest checked copy, from the phase's read
    /// transaction (BKP-010's dedup input).
    last_checked: Option<CheckedCopy>,
}

/// What the blocking copy pass came to.
enum CopyPass {
    /// Every eligible project's copy was made (or deduped): the
    /// record inputs the success transaction inserts.
    Done(Vec<NewRecordInput>),
    /// One copy failed: the typed error, the failing project's facts
    /// (BKP-005's message fields — boxed to keep the pass enum's
    /// other arm small), and everything made so far.
    Failed {
        error: BackupError,
        failed: Box<EligibleBackup>,
        made: Vec<NewRecordInput>,
    },
}

/// One record-shaped fact the pass produced — the input both write
/// transactions share, with the status decided by the path that
/// writes it (`ok` on success, `discarded`/`ok` by the abort sweep's
/// deletion outcome).
struct NewRecordInput {
    project_id: String,
    source_text: String,
    backup_path: String,
    /// The run's one DB-002 stamp (D-061: resolved once, shared by
    /// every record and every copy name of the run).
    created_at: String,
    size_bytes: i64,
    sha256_hex: String,
    /// The on-disk copy a `Created` fact must be able to delete on
    /// the abort path; `None` for dedup claims (the referenced copy
    /// is another run's — §9.4's "the copies of this run").
    copy_path: Option<PathBuf>,
}

/// Runs §9.4 phase 2 end to end over phase 1's outcome, with the
/// abort's clock injected — the seam T-325 added, and since T-346 the
/// ONE entry: the command hands the run its own `SyncRunSeams.
/// abort_clock` (D-197), so there is no wrapping production entry
/// anymore; the tests pass the real clock (`Timestamp::now`) where
/// production used to spell it. Takes `&Db` since T-611/D-597 (the
/// audit's proposal 10): the caller owns the resolution —
/// `sync::run::sync_run_with` in production, the suites in tests —
/// and this function names no tauri type (the recovery-mode
/// `NoDatabase` refusal belongs to the callers; phase 0's entry owns
/// it for the pipeline).
///
/// One read transaction (the dedup digests; the project facts ride
/// phase 1's ready verdicts), the copy
/// loop on the blocking pool through the injected `backup`
/// operation, and one write transaction for the records — or, on any
/// copy error other than the vanished-target case (the module docs:
/// `SourceFailed` with `NotFound` continues the loop with no copy
/// and no record for that project, T-640/D-629), the §9.4 phase 2
/// step 2 abort (delete this run's copies, one transaction writing
/// the `discarded` history, the aborted run and the per-project
/// reset, then the typed `E_BACKUP_FAILED` envelope).
///
/// `data_dir` is the app's data directory (the §5.5 tree's root —
/// production passes the managed `DataRoot`'s path; the tests point
/// it at a temp root). `backup` is the copy operation — production
/// passes [`backup_target_file`] itself; the tests inject the spec
/// 15.1 failure points. `now` is the run's backup instant (D-061):
/// one [`Timestamp`] resolves into the `BackupTime` of every copy
/// name and the DB-002 `created_at` of every record.
///
/// `abort_clock` answers the ABORT's instant. It is consulted at most
/// once, on the abort path only — after the sweep, right before the
/// verdict transaction, the moment the row goes terminal (the phase-1
/// abort's and the command's `stop_run`'s posture) — and its answer,
/// in the same DB-002 spelling, is the aborted run's `finished_at`.
/// It is deliberately a SECOND instant of the run, not one derived
/// from `now`: the copy pass and the sweep are the run's time too, so
/// a `finished_at` equal to the backup instant strikes them out of
/// the run's duration — a slow backup that aborts read as a run of
/// zero duration (the 2026-11-23 project review's P3-2, T-325; the
/// same point D-132's round-1 P3-1 had declined, reversed).
/// [`FnOnce`], because one run aborts at most once. The read point is
/// pinned: the suite's clock answers one instant while a swept copy
/// is still on disk and a later one once it is gone.
///
/// # Errors
///
/// - The typed `E_BACKUP_FAILED` envelope (BKP-005's fields in
///   `details`) after the run row went `aborted` and the rows were
///   reset — §9.4 phase 2 step 2, minus the vanished-target case
///   the module docs carve out (T-640/D-629: a `SourceFailed` over
///   `NotFound` continues the run with no copy for that project).
/// - The classified store errors of the transactions (a failed
///   transaction leaves the run row `running` — the crash-recovery
///   rule's case; the copies such a failure orphaned are deleted
///   best-effort on the way out).
pub(crate) async fn run_with_abort_clock<B>(
    database: &Db,
    phase1: &Phase1Outcome,
    data_dir: &Path,
    backup: B,
    now: Timestamp,
    abort_clock: impl FnOnce() -> Timestamp,
) -> Result<(), AppError>
where
    B: Fn(&BackupTarget<'_>) -> Result<BackupOutcome, BackupError> + Send + 'static,
{
    // Step A — eligibility (§9.4 phase 2 step 1's two conditions),
    // from the verdicts phase 1 already produced.
    let eligible = phase1
        .projects
        .iter()
        .filter_map(|(project_id, verdict)| match verdict {
            PreflightVerdict::Ready(ready) if ready.existing_size.is_some() => {
                Some((project_id.clone(), ready))
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    if eligible.is_empty() {
        // Zero copies cannot fail (§9.4 has no step for it): the run
        // continues, and there is nothing to report — the committed
        // rows hold no backup for this run.
        return Ok(());
    }

    // The run's one backup instant (D-061): the copy names' stamp and
    // the records' `created_at` both derive from it. The stamp's civil
    // fields come from the core conversion (`BackupTime::from_timestamp`,
    // D-542) — the shell no longer decomposes the instant itself.
    let created_at = db002_stamp(now);
    let backup_time = BackupTime::from_timestamp(now);

    // Step B — ONE read transaction: the dedup digests. The
    // project facts (name, scheme, base name) come from phase 1's
    // ready verdicts — the snapshot's own values (T-635/D-624), no
    // `projects` re-read. The inputs are owned (`Db::run`'s
    // executor closure is `'static`): the id, the resolved source
    // path, the snapshot name and settings per eligible project.
    let prepared = eligible
        .iter()
        .map(|(project_id, ready)| {
            (
                project_id.clone(),
                ready.resolved_path.clone(),
                ready.name.clone(),
                ready.settings,
            )
        })
        .collect::<Vec<_>>();
    // The loop borrows `prepared` (round-1 P3-2 declined, round-2
    // wording): by-value consumption inside the closure is not
    // retry-safe — `Db::run`'s closure is `FnMut` and a busy retry
    // re-invokes it (`db.rs`), so a literal move of the capture
    // fails to compile, and a `mem::take`/`drain` variant that does
    // compile would empty the captured inputs on a retry and
    // silently skip every backup. The per-attempt clones into the
    // returned facts are forced by that contract. The copies are
    // the short id/name and the path, never the managed text.
    let facts = database
        .run(move |transaction| {
            let mut facts = Vec::with_capacity(prepared.len());
            for (project_id, resolved, name, settings) in &prepared {
                let source_text = path_text(resolved)?;
                let last = last_checked(transaction, project_id, &source_text)
                    .map_err(backup_records_to_app_error)?;
                facts.push(EligibleBackup {
                    project_id: ProjectId::new(project_id.clone()),
                    project_name: name.clone(),
                    scheme: settings.scheme,
                    base_name: settings.base_name,
                    source: resolved.clone(),
                    source_text,
                    last_checked: last,
                });
            }
            Ok(facts)
        })
        .await?;

    // Step C — the copy loop on the blocking pool (SYS-001: three
    // streaming passes per file; nothing here may hold the lock).
    let pass = {
        let data_dir = data_dir.to_owned();
        // The run's backup stamp moves onto the pool with the loop:
        // every record it makes carries it. The abort path below reads
        // its OWN instant (T-325) — the backup stamp is not the run's
        // end.
        let pass_handle =
            spawn_blocking(move || copy_pass(facts, &data_dir, backup_time, created_at, backup));
        pass_handle.await.map_err(join_failure_to_app_error)?
    };

    match pass {
        CopyPass::Done(records) => {
            // Step D — ONE write transaction: every CREATED copy's
            // record lands `ok` (the BKP-010 check passed inside the
            // fs operation; dedup decisions write no row — the module
            // docs' UNIQUE ruling), and one `backup.created` journal
            // entry per record rides the same transaction
            // (T-124/D-223: LOG-001…004's "backup creation", the
            // entity naming the record, `Details::File` carrying the
            // copy's on-disk path — D-119's BackupCreated convention).
            // The orphan list is taken before the move: a failed
            // transaction must still be able to clean the copies up.
            let orphan_copies = records
                .iter()
                .filter_map(|record| record.copy_path.clone())
                .collect::<Vec<_>>();
            let run_id = phase1.run_id.clone();
            let written = database
                .run_with_mirror(move |transaction, mirror| {
                    for record in &records {
                        let record_id = insert_record(
                            transaction,
                            &record_input(record, &run_id, BackupRecordStatus::Ok),
                        )
                        .map_err(backup_records_to_app_error)?;
                        // The creation entry beside the record it
                        // describes — same transaction, so a refused
                        // journal insert rolls the record back with
                        // it. `copy_path` is `Some` for every record
                        // the pass made (dedup claims never reach
                        // this list); the T-324/D-228 mirror records
                        // inside the closure and flushes only after
                        // the commit.
                        let mut entry = LogEntry::new(
                            Action::BackupCreated,
                            Level::Info,
                            Visibility::User,
                            Outcome::Ok,
                        );
                        entry.entity = Some(Entity {
                            kind: EntityType::Backup,
                            id: record_id.as_str(),
                        });
                        entry.project_id = Some(record.project_id.as_str());
                        entry.sync_run_id = Some(run_id.as_str());
                        entry.details = record.copy_path.as_deref().map(|copy| Details::File {
                            path: copy.to_path_buf(),
                        });
                        crate::app_support::journal_and_record(transaction, &entry, mirror)
                            .map_err(|error| {
                                storage_to_app_error(error, StorageFamily::ActivityLogReads)
                            })?;
                    }
                    Ok(())
                })
                .await;
            if let Err(error) = written {
                // The transaction rolled back: no records exist, and
                // the copies must not linger unreferenced — the
                // best-effort D-091 sweep posture. The store error is
                // the honest answer; the run row stays `running`
                // (the crash-recovery rule's case).
                let _ = spawn_blocking(move || {
                    for copy_path in &orphan_copies {
                        let _ = remove_copy(copy_path);
                    }
                })
                .await;
                return Err(error);
            }
            Ok(())
        }
        CopyPass::Failed {
            error,
            failed,
            made,
        } => {
            // Step E — §9.4 phase 2 step 2. The physical deletions
            // first (a `discarded` record over a live file is the
            // lying mark D-122's order exists to avoid); a refused
            // deletion keeps that copy's record `ok` (a verified live
            // copy) and rides the run row's details. The sweep covers
            // both debris kinds: this run's verified copies, and the
            // FAILED copy's partial bytes the fs operation could not
            // remove itself (`cleanup: Some` — its docs name this
            // sweep as the retrier, D-091/BKP-005).
            let lingering = lingering_copy_path(&error).map(Path::to_owned);
            let deletions = {
                let mut copies = made
                    .iter()
                    .filter_map(|record| record.copy_path.clone())
                    .collect::<Vec<_>>();
                copies.extend(lingering);
                let delete_handle = spawn_blocking(move || {
                    copies
                        .into_iter()
                        .map(|copy_path| (copy_path.clone(), remove_copy(&copy_path).is_ok()))
                        .collect::<Vec<_>>()
                });
                delete_handle.await.map_err(join_failure_to_app_error)?
            };

            // ONE write transaction: the discarded history (and the
            // `ok` rows of copies the filesystem refused to delete),
            // the aborted run, and the per-project reset — one
            // verdict, atomically. A refused deletion is a class-only
            // count in the details, so an operator reading the row
            // understands the `ok` record inside an aborted run.
            let refused = deletions
                .iter()
                .filter(|(path, gone)| {
                    !gone
                        && made
                            .iter()
                            .any(|record| record.copy_path.as_deref() == Some(path.as_path()))
                })
                .count();
            let run_id = phase1.run_id.clone();
            // The typed abort payload (D-553): the failing project's
            // machine id, the copy refusal's class (the §10 "error
            // type" table below), and the count of this run's copies
            // the sweep could not delete — class-only facts for the
            // row's details cell, so an operator reading an aborted
            // run understands the `ok` records inside it.
            let abort_details = AbortDetails::BackupFailed {
                project_id: failed.project_id.to_string(),
                class: error_kind(&error),
                // The §10 "path" fact of the abort (D-132's "the
                // error's paths"): the failing copy's source path,
                // frozen in the outcome — the one path-fact the old
                // free-text details carried that the summary row
                // keeps (the round-1 P3-1 fix).
                source_path: failed.source.display().to_string(),
                refused_copies: refused,
            };
            // The abort's own instant (T-325), read ONCE here: after
            // the sweep, right before the verdict transaction — the
            // moment the row goes terminal. Never the backup instant
            // `now`: the copy pass and the sweep are the run's time
            // too, so a sweep riding §9.5's ladder (up to 1.3 s per
            // copy) is inside the stamp by the same rule.
            let finished_at = db002_stamp(abort_clock());
            // The cancel entry's §10 facts (T-124/D-223, reading 3),
            // cloned out before the `'static` closure: the failing
            // project, the failed copy's source path, and the OS code
            // behind the failure — §10's complete field list, the
            // one the envelope's `details` half also carries.
            let failed_project = failed.project_id.to_string();
            let failed_source = failed.source.clone();
            let failed_os_code = error.os_code();
            let aborted = database
                .run_with_mirror(move |transaction, mirror| {
                    for record in &made {
                        let deleted = record.copy_path.as_deref().is_some_and(|path| {
                            deletions
                                .iter()
                                .any(|(deleted_path, gone)| *gone && deleted_path.as_path() == path)
                        });
                        let status = if deleted {
                            BackupRecordStatus::Discarded
                        } else {
                            // The copy is still on disk and verified —
                            // `ok` is the only honest status; the next
                            // run's dedup may even claim it.
                            BackupRecordStatus::Ok
                        };
                        insert_record(transaction, &record_input(record, &run_id, status))
                            .map_err(backup_records_to_app_error)?;
                    }
                    abort_run(
                        transaction,
                        &run_id,
                        &finished_at,
                        Some(&registry_code(ErrorCode::BackupFailed)),
                        &abort_details,
                    )
                    .map_err(sync_runs_to_app_error)?;
                    reset_projects_not_started(transaction, &run_id)
                        .map_err(sync_runs_to_app_error)?;
                    // S10's cancel entry (T-124/D-223): the aborted
                    // row, the discarded history and the journal
                    // claim commit as one set — error/error, the
                    // sync_run entity, the FAILING project in the
                    // project column (§10's "project", BKP-005's
                    // attributable cause), and `Details::Failure`
                    // with §10's complete field list. NO creation
                    // entries on this path: this run's copies were
                    // deleted before any record committed, and an
                    // entry saying "backup created" for a copy
                    // born-deleted would lie. The T-324/D-228 mirror
                    // records inside the closure; the executor
                    // flushes it with this abort transaction's own
                    // commit (the fail-then-log shape, D-051 — the
                    // failed copy pass rolled back, this transaction
                    // is where the error's durable claims land).
                    let mut entry = LogEntry::new(
                        Action::SyncRunAborted,
                        Level::Error,
                        Visibility::User,
                        Outcome::Error,
                    );
                    entry.entity = Some(Entity {
                        kind: EntityType::SyncRun,
                        id: run_id.as_str(),
                    });
                    entry.project_id = Some(failed_project.as_str());
                    entry.sync_run_id = Some(run_id.as_str());
                    // The degraded `.ok()` posture the wrapper's and
                    // phase 4's entries document: a literal outside
                    // the §10 registry shape (only tampering — the
                    // literal is compile-time and registry-pinned by
                    // the errors suite) keeps the entry at the cost
                    // of the details.
                    entry.details =
                        FailureCode::new(ErrorCode::BackupFailed.as_str())
                            .ok()
                            .map(|code| Details::Failure {
                                code,
                                path: Some(failed_source.clone()),
                                os_code: failed_os_code,
                            });
                    crate::app_support::journal_and_record(transaction, &entry, mirror).map_err(
                        |error| storage_to_app_error(error, StorageFamily::ActivityLogReads),
                    )?;
                    Ok(())
                })
                .await;
            // The files are already gone and the records never landed
            // on this path; a failed abort transaction leaves the run
            // row `running` — the honest crash-window posture the
            // module docs record.
            aborted?;

            Err(backup_failed_envelope(&failed, data_dir, &error))
        }
    }
}

/// The copy loop: one `backup` call per eligible project, in
/// `sort_order`, stopping at the first error and keeping what it
/// made — the input of whichever write transaction follows. The one
/// refusal that does not stop the loop is the vanished target
/// ([`source_vanished`], T-640/D-629): that project contributes no
/// [`NewRecordInput`] and the pass moves to the next fact — the
/// creation case, with phase 3 writing the file from the plan.
///
/// The dedup input is honest about the disk, not just the record
/// (BKP-005's "no forced write without a backup"): a pair whose
/// newest checked copy's FILE is gone (the user deleted the backups
/// tree, an antivirus quarantined a copy — D-122's recorded window
/// where an `ok` row outlives its file) does not dedup — the phase
/// drops the digest, the fs operation makes a fresh copy, and the
/// write always has a restore point behind it. The check runs BOTH
/// before the call (the digest is handed over only over an existing
/// file) and AFTER a dedup decision (the recorded copy can vanish
/// inside the source-hash window — the round-2 residual TOCTOU; a
/// vanished copy re-copies with no digest). `eunomia-fs`'s own docs
/// place exactly this question on the caller ("whether the existing
/// copy is still on disk is the store's record question", D-091).
fn copy_pass<B>(
    facts: Vec<EligibleBackup>,
    data_dir: &Path,
    time: BackupTime,
    created_at: String,
    backup: B,
) -> CopyPass
where
    B: Fn(&BackupTarget<'_>) -> Result<BackupOutcome, BackupError>,
{
    let mut made = Vec::new();
    for fact in facts {
        // A recorded copy that no longer exists is not a dedup
        // target: hand the fs operation no digest and let it make a
        // fresh copy (the module docs' no-forced-write ruling). The
        // probe walks the shared layout→OS helper — the stored cell
        // is a §5.5 layout string, and the on-disk spelling is the
        // helper's contract, never this module's own join. The
        // helper's gate is the layer this site was missing (D-264's
        // census: no pre-join grammar gate of its own): a corrupt
        // cell that would resolve OUTSIDE the data directory in
        // std's component model is the typed refusal, which here
        // counts as "no file" — the
        // digest is dropped and the mandatory copy is made (D-349:
        // in that model a tampered `backup_path` can no longer probe
        // outside the tree or false-dedup the write's restore point
        // away; the Windows normalization boundary is the helper's
        // own docs, stated there).
        let dedup_input = fact.last_checked.as_ref().filter(|checked| {
            backup_os_path(data_dir, &checked.backup_path).is_ok_and(|path| path.is_file())
        });
        let outcome = backup(&BackupTarget {
            source: &fact.source,
            data_dir,
            project_id: &fact.project_id,
            project_name: &fact.project_name,
            scheme: fact.scheme,
            base_name: fact.base_name,
            time,
            last_backup_sha256_hex: dedup_input.map(|checked| checked.sha256_hex.as_str()),
        });
        match outcome {
            Ok(BackupOutcome::Created(copy)) => {
                made.push(NewRecordInput {
                    project_id: fact.project_id.to_string(),
                    source_text: fact.source_text.clone(),
                    backup_path: copy.relative_path.clone(),
                    created_at: created_at.clone(),
                    size_bytes: size_bytes(copy.size),
                    sha256_hex: copy.sha256_hex.clone(),
                    copy_path: Some(copy.path.clone()),
                });
            }
            Ok(BackupOutcome::Deduplicated { .. }) => {
                // The dedup decision is only as good as the copy it
                // points at: re-check the file AFTER the decision —
                // the recorded copy can vanish between the pre-call
                // gate and the digest comparison (the round-2
                // residual TOCTOU: a quarantine or cleanup inside
                // the source-hash window), and a dedup over a
                // missing copy would send phase 3 into its write
                // with no restore point. Vanished → drop the digest
                // and copy for real.
                let checked =
                    dedup_input.expect("a dedup outcome implies the digest the lookup supplied");
                // The same gate as the pre-call probe above: the
                // helper's typed refusal counts as "no file" (a
                // corrupt cell cannot re-enter here — the pre-call
                // filter already dropped it — and a refused layout
                // re-copies rather than dedups, the safe direction).
                if backup_os_path(data_dir, &checked.backup_path).is_ok_and(|path| path.is_file()) {
                    // The dedup stands: no `NewRecordInput` — the
                    // schema's UNIQUE `backup_path` keeps one row per
                    // copy, and the existing row already documents
                    // this one (the module docs' ruling); the
                    // operation's size/digest answer is the lookup's
                    // own fact, nothing new to record.
                } else {
                    match rebackup_without_digest(&backup, &fact, data_dir, time) {
                        Ok(copy) => {
                            made.push(NewRecordInput {
                                project_id: fact.project_id.to_string(),
                                source_text: fact.source_text.clone(),
                                backup_path: copy.relative_path.clone(),
                                created_at: created_at.clone(),
                                size_bytes: size_bytes(copy.size),
                                sha256_hex: copy.sha256_hex.clone(),
                                copy_path: Some(copy.path.clone()),
                            });
                        }
                        Err(error) if source_vanished(&error) => {
                            // The source vanished between the dedup
                            // decision and this fallback copy
                            // (T-640/D-629): the creation case — no
                            // record input, and the pass moves on to
                            // the next fact.
                        }
                        Err(error) => {
                            return CopyPass::Failed {
                                error,
                                failed: Box::new(fact),
                                made,
                            };
                        }
                    }
                }
            }
            Err(error) if source_vanished(&error) => {
                // The target vanished between phase 1's read and
                // this copy (T-640/D-629, the owner's ruling): the
                // creation case. No copy was made, so no record
                // input and no journal entry may claim one — the
                // loop moves on, and phase 3 writes the file from
                // the phase-1 plan exactly as it writes a target
                // that never existed.
            }
            Err(error) => {
                return CopyPass::Failed {
                    error,
                    failed: Box::new(fact),
                    made,
                };
            }
        }
    }
    CopyPass::Done(made)
}

/// The vanished-dedup fallback: one more `backup` call with NO
/// digest, which can only produce a fresh copy — a `Deduplicated`
/// answer without a supplied digest names the injected operation's
/// contract (production's `backup_target_file` dedups only against
/// the digest it was handed), the P3-5 posture again.
fn rebackup_without_digest<B>(
    backup: &B,
    fact: &EligibleBackup,
    data_dir: &Path,
    time: BackupTime,
) -> Result<BackupCopy, BackupError>
where
    B: Fn(&BackupTarget<'_>) -> Result<BackupOutcome, BackupError>,
{
    match backup(&BackupTarget {
        source: &fact.source,
        data_dir,
        project_id: &fact.project_id,
        project_name: &fact.project_name,
        scheme: fact.scheme,
        base_name: fact.base_name,
        time,
        last_backup_sha256_hex: None,
    })? {
        BackupOutcome::Created(copy) => Ok(copy),
        BackupOutcome::Deduplicated { .. } => {
            unreachable!("no digest supplied: the operation has nothing to dedup against")
        }
    }
}

/// Shapes one store record from a pass fact and the status the
/// calling path decided.
fn record_input<'a>(
    record: &'a NewRecordInput,
    run_id: &'a str,
    status: BackupRecordStatus,
) -> NewBackupRecord<'a> {
    NewBackupRecord {
        project_id: &record.project_id,
        sync_run_id: Some(run_id),
        source_path: &record.source_text,
        backup_path: &record.backup_path,
        size_bytes: record.size_bytes,
        sha256_hex: &record.sha256_hex,
        status,
        created_at: &record.created_at,
    }
}

/// Removes one copy file, `NotFound` counting as converged (D-091's
/// `remove_copy` ruling) and everything else through §9.5's
/// transient-hold ladder — the shared `eunomia-fs` primitive since
/// T-596 (D-562: a sharing violation or access denied is retried
/// after 100/300/900 ms ON WINDOWS — a freshly written copy is
/// exactly what an antivirus scanner holds; on Unix the removal runs
/// once, the raw 32/5 this module used to match un-gated being
/// EPIPE and EIO there, I/O errors no §9.5 schedule belongs to).
fn remove_copy(copy_path: &Path) -> std::io::Result<()> {
    // The closure, not the bare fn item: `std::fs::remove_file` is
    // generic over the argument's lifetime and a bare fn item does
    // not implement the higher-ranked `Fn(&Path)` bound.
    remove_copy_with(|path| std::fs::remove_file(path), copy_path)
}

/// The ladder over an injectable single-attempt removal — the seam
/// the unit tests drive (a closure counting calls and answering
/// transient holds), so the retry semantics are pinned without
/// staging real antivirus interference. The D-091 "raced away is
/// converged" arm is this caller's own policy, folded into the
/// closure the shared ladder runs per attempt; the ladder itself
/// owns nothing but the §9.5 schedule and the platform split.
fn remove_copy_with(
    remove: impl Fn(&Path) -> std::io::Result<()>,
    copy_path: &Path,
) -> std::io::Result<()> {
    eunomia_fs::atomic::retry_transient_holds(|| match remove(copy_path) {
        // Raced away: converged, not a failure (D-091).
        Err(source) if source.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    })
}

/// The vanished-target refusal (T-640/D-629, the owner's ruling):
/// the backup operation's `SourceFailed` over an `io::Error` of kind
/// `NotFound` — the source path was not there when the snapshot
/// looked (the entry gate's stat and the one open are its realistic
/// sites; the held handle makes a later disappearance a copy of the
/// snapshot's inode, not this refusal). Phase 2 reads it as the
/// creation case: nothing exists to back up, so the project owes no
/// copy and the run continues. Every other refusal — a
/// `SourceFailed` of any other kind, and every other variant
/// whatever its OS kind — keeps the abort path: a `NotFound` inside
/// `CopyFailed` is a backup-side failure (the data directory, the
/// copy path), never the target's absence.
fn source_vanished(error: &BackupError) -> bool {
    matches!(
        error,
        BackupError::SourceFailed { source, .. }
            if source.kind() == std::io::ErrorKind::NotFound
    )
}

/// The partial bytes a FAILED copy left behind and could not remove
/// itself: the fs operation's `cleanup: Some` handshake (D-091 — its
/// docs name the run's discarded-copies sweep, this module, as the
/// retrier). `None` when the failed operation cleaned up after
/// itself (or never created anything).
fn lingering_copy_path(error: &BackupError) -> Option<&Path> {
    match error {
        BackupError::CopyFailed {
            path,
            cleanup: Some(_),
            ..
        } => Some(path),
        BackupError::VerifyFailed(failed) if failed.cleanup.is_some() => Some(&failed.path),
        _ => None,
    }
}

/// A file size as the store's INTEGER column binds it: `i64`. A real
/// file's length always fits (no filesystem sizes a volume beyond
/// 2^63 bytes); the arm is the reasoned-invariant posture the store
/// repositories keep, not a clamp that would write a lying size.
fn size_bytes(size: u64) -> i64 {
    i64::try_from(size).expect("a filesystem length cannot exceed i64::MAX")
}

/// The DB-002 UTC millisecond stamp of a run instant — the exact
/// `values::now_utc` spelling (`%Y-%m-%dT%H:%M:%S%.3fZ`, truncating),
/// mirrored here because the store helper reads the real clock and
/// this module's contract is the injected instant (D-061). Pinned by
/// the phase tests against a fixed timestamp. `pub(crate)` since
/// D-197: the command's `stop_run` stamps the seam's instant through
/// it, so the command reuses this spelling instead of growing a
/// fourth private copy (phases 3 and 4 keep their own — not the
/// family's shared one, only the command's reuse).
pub(crate) fn db002_stamp(now: Timestamp) -> String {
    now.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// The resolved path's text (D-122's one stable spelling), or the
/// class-only refusal for a path that is not UTF-8 — the phase-0
/// `target_path_text` family: the stored root is canonical and the
/// resolution adds static ASCII names, so a miss names broken bytes
/// the record must never guess around.
fn path_text(path: &Path) -> Result<String, AppError> {
    path.to_str().map(str::to_owned).ok_or_else(|| {
        d037_fallback(
            "ResolvedPathNotUtf8",
            "a resolved target path is not valid UTF-8 — the stored \
             project path and the file name are UTF-8 by construction",
        )
    })
}

/// The typed `E_BACKUP_FAILED` envelope with BKP-005's field list,
/// split across the two surfaces the frozen error UI renders: the
/// user-visible half is `params` (`project`, `path` — UI-011's
/// "Where" row interpolates exactly these), the diagnostic half is
/// `details` (the backups folder, OS code and error type, the cause,
/// §10's recommendation — one composed line the collapsed Details
/// section shows). The project NAME rides the envelope (not the run
/// row) — the spec explicitly demands it in THIS message, the one
/// ruling that outweighs the class-only default (SEC-008's own
/// scope: diagnostics, not wire answers).
fn backup_failed_envelope(
    failed: &EligibleBackup,
    data_dir: &Path,
    error: &BackupError,
) -> AppError {
    // The backups folder: the project's own §5.5 folder, spelled by
    // the pure builder (the path exists whether or not the copy ever
    // created it); the root is the total-function fallback for the
    // unreachable name refusal.
    let folder = backup_dir_name(&failed.project_id, &failed.project_name)
        .map(|dir| data_dir.join(BACKUPS_LAYOUT_ROOT).join(dir))
        .unwrap_or_else(|_| data_dir.join(BACKUPS_LAYOUT_ROOT));
    let message = format!(
        "project {}: backing up {} into {} failed: {error}. \
         Fix the cause from the error text and run the sync again.",
        failed.project_name,
        failed.source.display(),
        folder.display(),
    );
    let mut envelope = AppError::new(ErrorCode::BackupFailed);
    envelope
        .params
        .insert("project".to_owned(), failed.project_name.clone());
    envelope
        .params
        .insert("path".to_owned(), failed.source.display().to_string());
    envelope.details = Some(ErrorDetails {
        os_code: error.os_code(),
        os_kind: Some(error_kind(error).to_owned()),
        os_message: Some(message),
    });
    envelope
}

/// The error type behind a backup failure — BKP-005's "OS code or
/// error type" half, from the typed variant (the OS code rides
/// `details.os_code`).
fn error_kind(error: &BackupError) -> &'static str {
    match error {
        BackupError::NameFailed { .. } => "NameFailed",
        BackupError::FolderCreateFailed { .. } => "FolderCreateFailed",
        BackupError::SourceFailed { .. } => "SourceFailed",
        // T-589/D-532's entry-kind gate: its own discriminable class
        // on the BKP-005 "OS code or error type" line (no OS code —
        // the entry was probed and answered).
        BackupError::SourceNotFile { .. } => "SourceNotFile",
        BackupError::CopyFailed { .. } => "CopyFailed",
        BackupError::VerifyFailed { .. } => "VerifyFailed",
    }
}

#[cfg(test)]
mod tests {
    //! The pure halves: the run-instant stamps (pinned against
    //! literal oracles — the DB-002 spelling and the BKP-001 civil
    //! fields), the error-kind table, and the size conversion. The
    //! phase behavior (eligibility, records, the abort verdict, the
    //! envelope fields) lives in `sync_phase2_tests.rs`, which owns
    //! its mock app harness.

    use super::*;
    use eunomia_core::creation_marker::MarkerTime;

    /// A fixed run instant — 2026-11-21T10:30:00.123Z.
    fn fixed_now() -> Timestamp {
        "2026-11-21T10:30:00.123Z"
            .parse()
            .expect("the fixed instant must parse")
    }

    /// The DB-002 stamp: the exact 24-character UTC millisecond
    /// spelling, truncated (not rounded) — the `values::now_utc`
    /// contract mirrored.
    #[test]
    fn the_db002_stamp_is_the_values_spelling() {
        assert_eq!(db002_stamp(fixed_now()), "2026-11-21T10:30:00.123Z");
        // Truncation, not rounding: a fourth fractional digit drops.
        let extra = "2026-11-21T10:30:00.1239Z"
            .parse::<Timestamp>()
            .expect("the four-digit instant must parse");
        assert_eq!(db002_stamp(extra), "2026-11-21T10:30:00.123Z");
    }

    /// The BKP-001 stamp: the UTC civil fields the core builders
    /// format, with the millisecond from the timestamp's subsecond —
    /// the core conversion's (`BackupTime::from_timestamp`) own
    /// oracle, the same values pinned there against the same
    /// instant.
    #[test]
    fn the_backup_time_is_the_utc_civil_fields() {
        assert_eq!(
            BackupTime::from_timestamp(fixed_now()),
            BackupTime {
                time: MarkerTime {
                    year: 2026,
                    month: 11,
                    day: 21,
                    hour: 10,
                    minute: 30,
                    second: 0,
                },
                millisecond: 123,
            }
        );
    }

    /// The transient-hold ladder's Windows mechanics over the
    /// injectable seam (§9.5): two transient holds (os 32) are
    /// answered through the pauses and the third attempt succeeds.
    /// Windows-only since T-596/D-562 — the shared ladder's Unix arm
    /// runs the removal once (the rule-3 pin below); the loop's own
    /// mechanics are otherwise pinned by `eunomia-fs`'s simulated
    /// channel. The CI Windows leg runs this.
    #[test]
    #[cfg(windows)]
    fn the_removal_ladder_retries_transient_holds_only() {
        use std::cell::Cell;
        let path = Path::new("/data/backups/p/x.bak");
        let transient_calls = Cell::new(0);
        let outcome = remove_copy_with(
            |_| {
                if transient_calls.get() < 2 {
                    transient_calls.set(transient_calls.get() + 1);
                    Err(std::io::Error::from_raw_os_error(32))
                } else {
                    Ok(())
                }
            },
            path,
        );
        assert!(outcome.is_ok());
        assert_eq!(
            transient_calls.get() + 1,
            3,
            "two holds answered, third attempt succeeds"
        );
    }

    /// The ladder's platform-neutral halves over the injectable
    /// seam: a non-transient refusal (28) is answered after one
    /// attempt with its code intact, and a raced-away copy (NotFound)
    /// is converged success (D-091) — true on every platform, loop
    /// or no loop.
    #[test]
    fn a_non_transient_removal_refusal_surfaces_and_a_raced_away_copy_converges() {
        use std::cell::Cell;
        let path = Path::new("/data/backups/p/x.bak");

        // A non-transient refusal: ONE attempt (28 is neither of the
        // spec's two codes anywhere), the error passing through
        // untouched (its code survives).
        let calls = Cell::new(0);
        let refusal = remove_copy_with(
            |_| {
                calls.set(calls.get() + 1);
                Err(std::io::Error::from_raw_os_error(28))
            },
            path,
        )
        .expect_err("a permanent refusal must surface");
        assert_eq!(calls.get(), 1, "a non-hold code never retries");
        assert_eq!(refusal.raw_os_error(), Some(28));

        // Raced away: converged (D-091), not a failure.
        assert!(
            remove_copy_with(
                |_| Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "raced away"
                )),
                path,
            )
            .is_ok()
        );
    }

    /// The transient-hold ladder's bounded tail: a hold past the
    /// third pause surfaces the refusal instead of retrying forever
    /// (Windows; the CI leg runs the real sleeps there) — on Unix
    /// the same refusal surfaces at once, the ladder's single-attempt
    /// arm (rule 3, pinned by the test below).
    #[test]
    fn the_removal_ladder_is_bounded() {
        let path = Path::new("/data/backups/p/x.bak");
        let refusal = remove_copy_with(|_| Err(std::io::Error::from_raw_os_error(5)), path)
            .expect_err("an eternal hold must surface after the ladder");
        assert_eq!(refusal.raw_os_error(), Some(5));
    }

    /// Rule 3 (platform facts behind cfg gates): on Unix the raw os
    /// codes 32 and 5 are EPIPE and EIO — the copy removal runs once
    /// and the refusal surfaces at once, not through the §9.5
    /// schedule (the pre-T-596 shape: the ungated local match
    /// retried them three times over 1.3 s).
    #[test]
    #[cfg(not(windows))]
    fn epipe_and_eio_removals_surface_at_once_on_unix() {
        use std::cell::Cell;
        let path = Path::new("/data/backups/p/x.bak");
        for code in [32, 5] {
            let calls = Cell::new(0);
            let refusal = remove_copy_with(
                |_| {
                    calls.set(calls.get() + 1);
                    Err(std::io::Error::from_raw_os_error(code))
                },
                path,
            )
            .expect_err("an I/O refusal surfaces at once on Unix");
            assert_eq!(calls.get(), 1, "EPIPE/EIO are not retried on Unix (rule 3)");
            assert_eq!(refusal.raw_os_error(), Some(code));
        }
    }

    /// Every typed backup failure carries its error kind — BKP-005's
    /// "error type" half, mapped arm by arm.
    #[test]
    fn every_backup_error_names_its_kind() {
        let io = || std::io::Error::from_raw_os_error(28);
        let verify = BackupError::VerifyFailed(eunomia_fs::backup::VerifyFailed {
            path: PathBuf::from("/data/backups/p/x.bak"),
            expected_size: 3,
            expected_sha256_hex: "0".repeat(64),
            mismatch: eunomia_fs::backup::VerifyMismatch::Size { actual_size: 2 },
            cleanup: None,
        });
        for (error, kind) in [
            (
                BackupError::NameFailed {
                    source: eunomia_core::backup_name::BackupNameError::UnsafeProjectId,
                },
                "NameFailed",
            ),
            (
                BackupError::FolderCreateFailed {
                    path: PathBuf::from("/data/backups"),
                    source: io(),
                },
                "FolderCreateFailed",
            ),
            (
                BackupError::SourceFailed {
                    path: PathBuf::from("/r/AGENTS.md"),
                    source: io(),
                },
                "SourceFailed",
            ),
            // T-589/D-532's entry-kind gate: its own discriminable
            // class (no OS call failed).
            (
                BackupError::SourceNotFile {
                    path: PathBuf::from("/r/AGENTS.md"),
                },
                "SourceNotFile",
            ),
            (
                BackupError::CopyFailed {
                    path: PathBuf::from("/data/backups/p/x.bak"),
                    source: io(),
                    cleanup: None,
                },
                "CopyFailed",
            ),
            (verify, "VerifyFailed"),
        ] {
            assert_eq!(error_kind(&error), kind, "error={error:?}");
        }
    }

    /// The resolved-path refusal (`path_text`): the ordinary path
    /// reads back; a non-UTF-8 path on Unix answers the recorded
    /// D-037 fallback with the class-only label and fixed sentence —
    /// no bytes of the broken path enter the diagnostic (SEC-008,
    /// the phase-0 `target_path_text` twin).
    #[test]
    fn the_resolved_path_text_reads_or_refuses_class_only() {
        assert_eq!(
            path_text(Path::new("/repos/demo/AGENTS.md")),
            Ok("/repos/demo/AGENTS.md".to_owned())
        );
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            let broken = Path::new(std::ffi::OsStr::from_bytes(b"/repos/\xff\xfe.md"));
            let error = path_text(broken).expect_err("the broken path must be refused");
            assert_eq!(error.code, ErrorCode::DbLocked);
            let details = error.details.expect("the refusal carries details");
            assert_eq!(details.os_code, None);
            assert_eq!(details.os_kind.as_deref(), Some("ResolvedPathNotUtf8"));
            assert_eq!(
                details.os_message.as_deref(),
                Some(
                    "a resolved target path is not valid UTF-8 — the stored \
                     project path and the file name are UTF-8 by construction"
                )
            );
        }
    }

    /// The vanished-target classifier (T-640/D-629): exactly one
    /// refusal class reads as the creation case — `SourceFailed`
    /// over a `NotFound` origin. Every neighbour stays an abort:
    /// another OS kind on the same variant (permission denied), the
    /// same `NotFound` kind on a backup-side variant (a `CopyFailed`
    /// is the data directory's failure, never the target's), the
    /// no-OS-fact variant, and a verification refusal whose unreadable
    /// copy happens to answer `NotFound`. The oracle is the ruling's
    /// own class pair, spelled as literals — widening the classifier
    /// to every `SourceFailed` (or narrowing it to nothing) reddens
    /// exactly the rows it touches.
    #[test]
    fn only_a_not_found_source_failure_reads_as_vanished() {
        use eunomia_fs::backup::{VerifyFailed, VerifyMismatch};

        let io = |kind: std::io::ErrorKind| std::io::Error::new(kind, "test fixture");
        let source_path = || PathBuf::from("/r/AGENTS.md");
        for (error, vanished) in [
            (
                BackupError::SourceFailed {
                    path: source_path(),
                    source: io(std::io::ErrorKind::NotFound),
                },
                true,
            ),
            (
                BackupError::SourceFailed {
                    path: source_path(),
                    source: io(std::io::ErrorKind::PermissionDenied),
                },
                false,
            ),
            (
                BackupError::CopyFailed {
                    path: PathBuf::from("/data/backups/p/x.bak"),
                    source: io(std::io::ErrorKind::NotFound),
                    cleanup: None,
                },
                false,
            ),
            (
                BackupError::FolderCreateFailed {
                    path: PathBuf::from("/data/backups"),
                    source: io(std::io::ErrorKind::NotFound),
                },
                false,
            ),
            (
                BackupError::SourceNotFile {
                    path: source_path(),
                },
                false,
            ),
            (
                BackupError::VerifyFailed(VerifyFailed {
                    path: PathBuf::from("/data/backups/p/x.bak"),
                    expected_size: 3,
                    expected_sha256_hex: "abc".to_owned(),
                    mismatch: VerifyMismatch::Unreadable {
                        source: io(std::io::ErrorKind::NotFound),
                    },
                    cleanup: None,
                }),
                false,
            ),
        ] {
            assert_eq!(
                source_vanished(&error),
                vanished,
                "error={error:?} must read vanished={vanished}"
            );
        }
    }
}
