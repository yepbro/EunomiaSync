//! The sync driver, moved from `commands.rs` (T-593/D-565): the
//! §9.4 composition `sync_run_with` (the thin `sync_run` command in
//! `commands.rs` delegates here), the P3-4 error wrapper, the
//! user-shaped stops, the committed-rows summary read, the
//! SyncRunSeams injection bundle, and — since T-611/D-597, the
//! de-Tauri — the production `state://dirty` seam closure's body
//! (`production_dirty`, moved from `phase4.rs`: the caller layer is
//! where the app handle stays). D-138/D-197's contracts move
//! verbatim.

use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};

use jiff::Timestamp;

use eunomia_fs::atomic::{AtomicWriteError, WrittenFile};
use eunomia_fs::backup::{BackupError, BackupOutcome, BackupTarget};
use eunomia_store::action_log::{Action, Entity, EntityType, Level, LogEntry, Outcome, Visibility};
use eunomia_store::sync_runs::{AbortDetails, abort_run};

use crate::app_support::{data_root, journal_and_record, managed_db, registry_code, wire_i32};
use crate::availability;
use crate::db;
use crate::errors::{AppError, d037_fallback};
use crate::file_watch;
use crate::logging;
use crate::store_errors::{StorageFamily, storage_to_app_error};
use crate::sync::progress::{
    ProgressClock, SyncPhaseWire, SyncProgressReporter, emit_sync_progress, progress_count,
};
use crate::sync::state::{CancelLease, CancelToken, SyncCancelSlot, SyncWriteGate};
use crate::sync::{phase0, phase1, phase2, phase3, phase4};

// ---------------------------------------------------------------------------
// `sync_run` (T-118, §7.10 Sync module, §9.4 the pipeline, D-25/D-130…D-134)
// ---------------------------------------------------------------------------

/// The `sync_run` command's wire answer (§7.10 Sync module, §9.4 phase 1
/// step 6 and phase 4 step 5): either the D-25 confirmation request, or
/// the finished run's summary.
///
/// The two variants are the command's only outcomes besides `Err`:
/// a run that reaches phase 2 cannot be stopped (§9.4 phase 2 step 3),
/// so there is no "cancelled while writing" member — a cancel lands
/// before the backups and comes back as the `aborted` verdict of
/// [`SyncRunOutcome::Completed`], the same verdict a `success`/
/// `partial`/`failed` run answers with (the store's §6.2 vocabulary
/// literal, read back from the run row).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub(crate) enum SyncRunOutcome {
    /// §9.4 phase 1 step 6 (D-25): the build is empty over a non-empty
    /// file for at least one project, `confirm_empty` was not `true`,
    /// and the run stopped before the backups — nothing was written,
    /// no backup was made, the flag is free, and the UI re-calls the
    /// command with `confirm_empty=true` after the user confirms (a
    /// full new run) or simply does not (declining cancels the whole
    /// run — this run's row is already terminal).
    NeedsConfirmation {
        /// The ids of the projects awaiting confirmation, in
        /// `sort_order` — [`Phase1Outcome::needs_confirmation`]'s
        /// list. Ids, not names: the dialog maps them through the
        /// projects the matrix already renders, so no project name
        /// text rides the wire twice.
        projects: Vec<String>,
    },
    /// The run reached a terminal status (`success`/`partial`/`failed`
    /// — phase 4's counted verdict — or `aborted` — a stop before the
    /// backups), and the summary is the committed rows read back.
    Completed { summary: SyncRunSummary },
}

/// One finished (or stopped) sync run's summary — §9.4's verdict with
/// MAIN-024's counter chips and per-project rows, read back from the
/// run's committed rows (the same counted truth [`finish_run`] wrote)
/// so the answer cannot disagree with the database.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct SyncRunSummary {
    /// The run row's id (UUIDv7 TEXT, DB-002).
    pub(crate) run_id: String,
    /// The run's verdict — the store's §6.2 status literal
    /// (`success`/`partial`/`failed`/`aborted`; `interrupted` reaches
    /// this DTO only through the cold-start reader, `sync_last_result`
    /// over a crash-recovered attempt's row — T-121).
    pub(crate) verdict: String,
    /// When the run started (DB-002), the flag-take moment phase 0
    /// recorded.
    pub(crate) started_at: String,
    /// When the run reached its terminal status (DB-002); `None` never
    /// reaches this DTO (a terminal row always carries it).
    pub(crate) finished_at: Option<String>,
    /// The per-status counters, exactly the row's cells: MAIN-024's
    /// "Written", "Unchanged", "Skipped", "Failed" chips. `i32` on the
    /// wire (specta forbids BigInt-style types); the store's i64
    /// counts of projects always fit.
    pub(crate) projects_total: i32,
    pub(crate) projects_written: i32,
    pub(crate) projects_unchanged: i32,
    pub(crate) projects_skipped: i32,
    pub(crate) projects_failed: i32,
    /// The run row's free-text `details` cell — the §9.4 empty-run
    /// message on a `success` over no active projects; the abort
    /// lines this command writes on its stopped-run paths.
    pub(crate) details: Option<String>,
    /// Every project's outcome, in `sort_order` — the skip and error
    /// rows MAIN-024 renders with their `E_*` code.
    pub(crate) projects: Vec<SyncRunProjectEntry>,
}

/// One project's outcome inside the summary — the `sync_run_projects`
/// row's cells on the wire (§6.2 status literal + the §10 code of a
/// refusal).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct SyncRunProjectEntry {
    /// The project row id.
    pub(crate) project_id: String,
    /// The row's status literal (`written`/`unchanged`/`skipped`/
    /// `failed`/`not_started`).
    pub(crate) status: String,
    /// The target path phase 0 built for (§9.4 phase 1 step 2's
    /// spelling, before symlink resolution).
    pub(crate) target_path: Option<String>,
    /// The §10 code of a `skipped`/`failed` outcome.
    pub(crate) error_code: Option<String>,
    /// The short, class-only message of a refusal (paths and codes
    /// only, never file content — SEC-008).
    pub(crate) error_message: Option<String>,
}

/// The injected pipeline operations of [`sync_run_with`] — the
/// phase-2/3 `D-089 injector pattern` bundled for one call site:
/// production closes over the real `eunomia-fs` operations, the tests
/// substitute the fault points of spec 15.1 (a failing copy, a parked
/// or refusing write). The other phase seams (free space, the marker
/// clock, the dirty pass) stay un-injected here: their fault behavior
/// is pinned by the phases' own suites, and no command-level test in
/// this task needs to reach through them.
pub(crate) struct SyncRunSeams {
    /// Phase 2's copy operation — production
    /// [`backup_target_file`](eunomia_fs::backup::backup_target_file).
    pub(crate) backup: BackupOp,
    /// Phase 3's §9.5 write operation — production
    /// [`eunomia_fs::atomic::write_target_file_anchored`] (the D-364
    /// anchored entry: the preflight-verified target is re-verified at
    /// the write).
    pub(crate) write: WriteOp,
    /// The ABORT's clock (D-197, the command-level shape of D-185's
    /// semantics): consulted at most once per run, on the abort paths
    /// the command drives ITSELF — the D-25 gate's stop and the cancel
    /// checkpoint's stop (both through [`stop_run`]) and phase 2's
    /// abort ([`phase2::run_with_abort_clock`]) — answering the
    /// instant the run row goes terminal. Production is the real
    /// clock; the tests answer a fixed instant, which makes the
    /// abort's stamp an oracle instead of a presence check. The
    /// post-phase-0 `Err` wrapper (`pipeline_refusal`) keeps the real
    /// clock: it is the best-effort corpse cleanup on a path whose
    /// FIRST error is the answer.
    pub(crate) abort_clock: AbortClock,
    /// The PROGRESS clock (T-119, SYS-003's rate limit — the D-197
    /// abort-clock pattern applied to the `sync://progress` seam):
    /// [`SyncProgressReporter`] consults it on every report — the
    /// four phase-boundary reports and phase 3's per-write reports —
    /// and the spacing it observes bounds the emissions at ten per
    /// second. Production is the real clock; the tests answer
    /// simulated instants (a frozen clock, a jumping one), which
    /// makes the rate bound a property of simulated windows, never
    /// wall seconds (the D-140 posture).
    pub(crate) progress_clock: ProgressClock,
}

/// Phase 2's injected copy operation (the `SyncRunSeams::backup` arm).
type BackupOp = Arc<dyn Fn(&BackupTarget<'_>) -> Result<BackupOutcome, BackupError> + Send + Sync>;

/// Phase 3's injected §9.5 write operation (the `SyncRunSeams::write`
/// arm) — `Sync` because phase 3 shares it over an `Arc` across the
/// per-project blocking closures.
type WriteOp = Arc<dyn Fn(&Path, &[u8]) -> Result<WrittenFile, AtomicWriteError> + Send + Sync>;

/// The abort clock (the `SyncRunSeams::abort_clock` arm) — `Sync` for
/// the same structural reason as the other two arms: the seam struct
/// crosses the command's await points whole.
type AbortClock = Arc<dyn Fn() -> Timestamp + Send + Sync>;

impl SyncRunSeams {
    /// The production seams: the real `eunomia-fs` operations and the
    /// real clocks for the abort's instant and the progress rate.
    pub(crate) fn production() -> Self {
        Self {
            backup: Arc::new(eunomia_fs::backup::backup_target_file),
            write: Arc::new(eunomia_fs::atomic::write_target_file_anchored),
            abort_clock: Arc::new(Timestamp::now),
            progress_clock: Arc::new(std::time::Instant::now),
        }
    }
}

/// The body of [`sync_run`], split the `dialog_pick_folder_with` way so
/// the one logging edge covers every failure path and the tests drive
/// the pipeline with their own cancel token and seams.
///
/// **The composition, §9.4's own order.**
///
/// 0. The cancel-token publication (T-258) — the token is placed in
///    the managed [`SyncCancelSlot`] BEFORE phase 0's flag take (a
///    cancel latched during the snapshot build is honored at the
///    check point; a token whose take is refused is a harmless latch
///    the [`CancelLease`] clears on the way out), and the lease holds
///    the clearing duty for every exit below. The OWNED half of the
///    publication moved inside phase 0 (T-636/D-549): the flag holder
///    re-asserts ownership immediately after the take, so a lost
///    start's exit can never empty the slot mid-run.
/// 1. Phase 0 ([`phase0::run_with_token`]) — the flag-guarded
///    start: a
///    second run meets the typed `E_SYNC_RUNNING` refusal here, the
///    snapshot is built in one read transaction, and the `running` row
///    is recorded. The outcome (the [`crate::sync::running::SyncGuard`]
///    included) is held for the run: whatever path this function takes
///    out — confirmation, cancel, error, finish — the guard's RAII
///    drop is §9.4 phase 4 step 5's "Reset `sync_running`"
///    (D-123's contract, `Phase0Outcome`'s field), and on the finish
///    path the drop is explicit at phase 4's own end, BEFORE the
///    never-fatal aftermath, so an after-run seam that never returns
///    cannot wedge SYS-004 behind a finished run (the round-1 P2-2
///    fix).
/// 2. DB-032's "before a sync" availability checkpoint
///    ([`availability::recheck_and_emit`]) — after the flag, before
///    phase 1: the mutations are gated, so the pass reads a stable
///    project list; its diff is the event's business (phase 1's
///    per-project probes stay the run's own gate), its failure refuses
///    the run.
/// 3. Phase 1 — preflight, over the built content; then the D-25 gate:
///    a non-empty [`Phase1Outcome::needs_confirmation`] list without
///    `confirm_empty=true` answers
///    [`SyncRunOutcome::NeedsConfirmation`] with the list, the run row
///    terminal `aborted`, and nothing else changed (no file, no
///    backup, no stamp) — the UI's confirm re-calls the command as a
///    full new run.
/// 4. The cancel check point — the one place the token is consulted,
///    before phase 2; a latched token aborts the run (the D-131
///    `E_DISK_FULL` tail shape: the row goes `aborted`, phase 1's
///    verdicts stay) and answers the `aborted` summary.
/// 5. Phases 2 → 3 → 4 — backups, the per-project writes, the finish;
///    after phase 2 no stop exists (§9.4's own point of no return).
/// 6. The watcher's after-sync refresh
///    ([`file_watch::refresh_after_sync`], SYS-008 — fire-and-forget
///    since T-589/D-532: the answer never waits on the watch service)
///    and the finish's never-fatal reports (D-134): reported through
///    [`logging::sync_run_degraded`], never `Err` — the verdict is
///    committed, and the next trigger retries everything that refused.
/// 7. The summary — the committed rows read back ([`summary_of`]).
///
/// **The progress emissions (T-119, SYS-003, D-202).** Throughout the
/// run, [`SyncProgressReporter`] emits the `sync://progress` event:
/// one report immediately before each of phases 1–4 begins (only
/// when the run reaches the phase — the availability checkpoint's
/// refusal, the D-25 gate and the cancel point all stop the run
/// BEFORE the phase their report would announce), plus one report
/// per write through the WRAPPED [`SyncRunSeams::write`] operation —
/// the only place k moves within a phase. `done` counts terminal §9.4
/// verdicts, `total` is phase 0's project count, and the reporter's
/// rate gate bounds the whole stream at ten emissions per second
/// (the clock is the seam's [`SyncRunSeams::progress_clock`]). A
/// refused emission is display-only degradation — logged, never
/// fatal. Nothing emits after the finish boundary: the terminal
/// state is the ANSWER, the summary (the scan posture).
///
/// **The error wrapper (the P3-4 ruling, D-133's recorded follow-up).**
/// An `Err` after phase 0 whose run row is still `running` gets its
/// terminal status: [`abort_run`] with the error's own §10 literal and
/// a class-only stage line, decided by the ROW's state inside the one
/// transaction — never by the error's code, which proves nothing about
/// the row (the shared SQL classifier maps `SQLITE_FULL` to
/// `E_DISK_FULL` from any phase's transaction; the round-1 P1 fix).
/// The abort is best-effort — a refused abort (the store that just
/// failed failing again) leaves the row `running`, is logged through
/// the degraded edge, and returns the ORIGINAL error; that row is
/// exactly what the startup `interrupted` recovery exists for. No
/// per-project reset rides these aborts: the phase-2 reset belongs to
/// the backup abort's own transaction (§9.4 phase 2 step 2), and a
/// `written`/`unchanged` row claims what actually happened (the
/// D-131 tail posture, spelled for every stop point).
pub(crate) async fn sync_run_with<R: Runtime>(
    app: AppHandle<R>,
    confirm_empty: Option<bool>,
    cancel: CancelToken,
    seams: SyncRunSeams,
) -> Result<SyncRunOutcome, AppError> {
    // The data-directory root phases 1 (free space) and 2/4 (the §5.5
    // tree) need — resolved before the flag so a missing `DataRoot`
    // (an uninitialized-app bug) does not churn the flag at all.
    let data_dir = data_root(&app)?;

    // Step 0 — publish the cancel token (T-258, D-138's recorded
    // follow-up): the managed slot the `sync_cancel` command
    // reads. BEFORE the flag take (the missed-cancel window closes:
    // phase 0's snapshot build takes real time, and a cancel arriving
    // over it must find the latch), set-if-empty (a refused second
    // start never evicts the live run's token). The lease is the
    // clearing half: every exit of this function — including the
    // `Err`s below and a panic's unwind — drops it, and the finish
    // path drops it explicitly beside the guard. The publication's
    // OWNED half moved inside phase 0 (T-636/D-549) — see step 1.
    app.state::<SyncCancelSlot>().publish(&cancel);
    let _cancel_lease = CancelLease {
        app: app.clone(),
        token: cancel.clone(),
    };

    // Step 1 — phase 0, with the flag holder's publication inside it
    // (T-636/D-549): the take and the owned re-assertion are now one
    // await-free span, so the pre-take race's loser clears nothing
    // and the slot holds THIS run's token from the publication (a
    // few instructions after the take) to the answer. An `Err`
    // here leaves no run row (the flag is RAII-released inside the
    // phase), so there is nothing to abort.
    let phase0 = phase0::run_with_token(&app, &cancel).await?;
    let run_id = phase0.run.id.clone();

    // The one Db resolution phases 1–4 share (T-611/D-597, the
    // audit's proposal 10: their signatures take `&Db`): phase 0's
    // entry proved the managed state on its way in (it owns its own
    // resolution — the deviation record), and the state map is
    // append-only, so this lookup cannot refuse where the four
    // per-phase resolutions it replaces could not either. The
    // pipeline's recovery-mode `NoDatabase` stays phase 0's answer.
    // The round-1 P3 posture: a refusal here (unreachable, but the
    // pre-change shape would have routed it through the wrapper)
    // gets the same terminal-row treatment any post-phase-0 `Err`
    // does — never a bare `?` that leaves the run row `running`.
    let database = match managed_db(&app) {
        Ok(database) => database,
        Err(error) => {
            return Err(pipeline_refusal(&app, &run_id, "the database resolution", error).await);
        }
    };

    // The run's progress reporter (T-119, SYS-003): the rate-bounded
    // `sync://progress` seam the four phase-boundary reports and
    // phase 3's per-write reports consult, over the seam's injected
    // clock (D-202). Shared behind an `Arc` because the write
    // wrapper's closure — phase 3's own injection point — reports
    // from the blocking pool.
    let progress = Arc::new(SyncProgressReporter::new(Arc::clone(&seams.progress_clock)));
    // MAIN-026's N: the run's active project count, fixed at phase 0
    // — the one scale the live "k of N" region reads for the whole
    // run (captured before the outcome is destructured below).
    let progress_total = progress_count(phase0.projects.len());

    // Step 2 — DB-032's "before a sync" checkpoint. The diff is the
    // event's business; a refusal stops the run (a pass that could not
    // see the project list cannot be "before a sync").
    if let Err(error) = availability::recheck_and_emit(&app).await {
        return Err(pipeline_refusal(&app, &run_id, "the availability checkpoint", error).await);
    }

    // The preflight boundary (T-119): the run is live and phase 1 is
    // the phase it is in — MAIN-026's region opens at zero. Emitted
    // AFTER the availability checkpoint on purpose: a refusal there
    // stops the run before preflight, and an emission names a phase
    // the run actually reached (D-202's boundary-truthfulness rule).
    emit_sync_progress(&app, &progress, SyncPhaseWire::Preflight, 0, progress_total);

    // Step 3 — phase 1 over the built content. The free-space seam is
    // the production closure the phase's docs prescribe. Phase 0's
    // outcome splits HERE (T-635/D-624): the guard stays this
    // function's lease to the finish below, and the run id +
    // built projects move into phase 1 BY VALUE — no clone of the
    // built snapshot survives into preflight.
    let phase0::Phase0Outcome {
        guard,
        run,
        projects,
    } = phase0;
    let run_id = run.id;
    let free_probe = {
        let dir = data_dir.clone();
        move || eunomia_fs::free_space::free_bytes(&dir)
    };
    let phase1 = match phase1::run(
        &database,
        run_id.clone(),
        projects,
        free_probe,
        std::time::SystemTime::now(),
    )
    .await
    {
        Ok(outcome) => outcome,
        Err(error) => {
            return Err(pipeline_refusal(&app, &run_id, "the preflight", error).await);
        }
    };

    // The run's decided-so-far count (k, D-202): phase 1's terminal
    // verdicts — every `skipped`/`unchanged` project; the `ready`
    // projects join the count as phase 3 writes them. Computed once:
    // the backups and write boundaries and every per-write report
    // read the same base.
    let progress_decided = progress_count(
        phase1
            .projects
            .iter()
            .filter(|(_, verdict)| {
                !matches!(verdict, crate::sync::phase1::PreflightVerdict::Ready(_))
            })
            .count(),
    );

    // §10's per-project skip lines over the outcome's structured OS
    // facts (the store row has no column for them — D-131's round-1
    // P3-5 added the details for exactly this consumption), logged
    // HERE — right after the phase — so every later exit (the D-25
    // gate, the cancel stop, a phase-2/3 `Err`) still carries them:
    // phase 4 journals only finished runs (the round-2 P3 fix).
    for (_project_id, verdict) in &phase1.projects {
        if let crate::sync::phase1::PreflightVerdict::Skipped {
            code,
            message,
            details,
            ..
        } = verdict
        {
            logging::sync_project_refused(
                false,
                *code,
                details.as_ref().and_then(|facts| facts.os_code),
                details.as_ref().and_then(|facts| facts.os_kind.as_deref()),
                message,
            );
        }
    }

    // The D-25 gate (§9.4 phase 1 step 6): a non-empty confirmation
    // list without the flag answers the list and stops the run — the
    // aborted row is this command's recorded reading of "changes
    // nothing": §9.4's phrase is about the target files (phase 1's
    // own header), while a `running` row behind a released flag would
    // lie about the app's state until the next restart.
    let confirmation = phase1.needs_confirmation();
    if !confirmation.is_empty() && confirm_empty != Some(true) {
        let stop_details = AbortDetails::EmptyBuildConfirmation {
            count: confirmation.len(),
        };
        stop_run(
            &app,
            &run_id,
            None,
            &stop_details,
            crate::sync::phase2::db002_stamp((seams.abort_clock)()),
            UserStop::ConfirmationGate,
        )
        .await?;
        logging::sync_run_aborted(&stop_details);
        return Ok(SyncRunOutcome::NeedsConfirmation {
            projects: confirmation.iter().map(|id| (*id).to_owned()).collect(),
        });
    }

    // Step 4 — the cancel check point: the one consultation, before
    // phase 2 (§9.4 phase 2 step 3's point of no return). The stop is
    // the D-131 tail shape — the row `aborted`, the verdicts phase 1
    // wrote stay — and the answer is the `aborted` summary, not an
    // `Err`: the user asked for this. The stop transaction journals
    // the run's `sync.run_cancelled` entry (T-337/D-234): the owner
    // ruling's "an interrupted (cancelled) run leaves a cancel entry"
    // — S10's own backup-failure flow was T-124's error abort; this
    // is its user-shaped twin.
    if cancel.is_cancelled() {
        let stop_details = AbortDetails::CancelledByUser;
        stop_run(
            &app,
            &run_id,
            None,
            &stop_details,
            crate::sync::phase2::db002_stamp((seams.abort_clock)()),
            UserStop::CancelPoint,
        )
        .await?;
        logging::sync_run_aborted(&stop_details);
        let summary = summary_of(&app, &run_id).await?;
        return Ok(SyncRunOutcome::Completed { summary });
    }

    // The point of no return is PASSED (§9.4 phase 2 step 3): the
    // consultation above has read the token, and from here to the
    // answer no stop exists. The KNOWLEDGE mark (T-120, D-210): the
    // one write the `sync_cancel` command's answer reads — placed
    // immediately after the consultation, so the mark answers "this
    // run's cancel window closed". Never a second consultation, never
    // a gate the pipeline reads: the token stays the single
    // cancellation channel. Only the flag holder reaches here, and
    // this run's lease resets the flag with the token at the exit.
    app.state::<SyncCancelSlot>().mark_past_point_of_no_return();

    // The backups boundary (T-119): phase 1's verdicts are decided
    // rows, so k opens at the decided count. Emitted after the gate
    // and the cancel point — a run stopped at either never reached
    // the backups, and an emission names a phase the run reached
    // (D-202's boundary-truthfulness rule, pinned by the gate test).
    emit_sync_progress(
        &app,
        &progress,
        SyncPhaseWire::Backups,
        progress_decided,
        progress_total,
    );

    // Step 5 — phases 2 → 3 → 4, each refusing through the wrapper.
    // Phase 2 gets the SAME abort clock as the command's own stops
    // (D-197): the D-25 gate's stop, this cancel checkpoint and the
    // backup abort — the three abort paths the command drives itself —
    // all answer the one seam, so an interrupted run's stamp is one
    // injectable fact at any of them. The backup instant stays the
    // real clock — it is the run's own instant, not the seam's.
    let backup = Arc::clone(&seams.backup);
    let abort_clock = Arc::clone(&seams.abort_clock);
    if let Err(error) = phase2::run_with_abort_clock(
        &database,
        &phase1,
        &data_dir,
        move |target| backup(target),
        Timestamp::now(),
        move || abort_clock(),
    )
    .await
    {
        return Err(pipeline_refusal(&app, &run_id, "the backups", error).await);
    }

    // The write boundary (T-119): phase 2 decided no verdicts (a
    // backup copies bytes, never a row), so k still reads the
    // phase-1 count; the per-write reports below advance it.
    emit_sync_progress(
        &app,
        &progress,
        SyncPhaseWire::Write,
        progress_decided,
        progress_total,
    );

    // Phase 3's write operation, WRAPPED for progress (T-119, D-202):
    // the command owns the composition, so the wrapper lives here —
    // phase 3 calls the seam it always called, and each completed
    // write reports k advancing one project at a time. A write
    // ATTEMPT decides its project (success and failure both produce
    // a row), so the counter counts attempts; a phase-3 `Err` (the
    // join wrapper's case) aborts the run past this point and no
    // further emission happens — the row's terminal state is the
    // answer's. The closure runs on the blocking pool, so the
    // reporter rides an `Arc` and the emit is display-only (a
    // refusal is logged, never fatal — the scan callback's posture).
    // Phase 3's write-in-flight gate (T-123, D-219): the panicking
    // lookup stays loud, at the caller since T-611/D-597 — the phase
    // takes the gate as a parameter (the audit's "one state lookup",
    // bridged) and the confirmed exit's wait reads the same managed
    // object this hands it.
    let write_gate = app.state::<SyncWriteGate>();
    let write = Arc::clone(&seams.write);
    let write_progress = Arc::clone(&progress);
    let writes_seen = Arc::new(std::sync::atomic::AtomicU32::new(0));
    let progress_app = app.clone();
    let phase3 = match phase3::run(
        &database,
        &write_gate,
        &phase1,
        move |target: &Path, contents: &[u8]| {
            let outcome = write(target, contents);
            let completed = 1 + writes_seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            emit_sync_progress(
                &progress_app,
                &write_progress,
                SyncPhaseWire::Write,
                progress_decided.saturating_add(completed),
                progress_total,
            );
            outcome
        },
        eunomia_core::marker_clock::now_marker_clock,
        Timestamp::now(),
    )
    .await
    {
        Ok(outcome) => outcome,
        Err(error) => {
            return Err(pipeline_refusal(&app, &run_id, "the write phase", error).await);
        }
    };

    // §10's per-project failure lines (the skip loop already ran right
    // after phase 1 — the two loops read disjoint sets: phase 3
    // processes only `ready` projects).
    for (_project_id, outcome) in &phase3.results {
        if let crate::sync::phase3::WriteOutcome::Failed {
            code,
            message,
            details,
            ..
        } = outcome
        {
            logging::sync_project_refused(
                true,
                *code,
                details.as_ref().and_then(|facts| facts.os_code),
                details.as_ref().and_then(|facts| facts.os_kind.as_deref()),
                message,
            );
        }
    }

    // The finish boundary (T-119): phase 3 decided every remaining
    // project — k has reached N. Nothing emits AFTER this: the
    // terminal state rides the command's answer (the summary), the
    // scan posture (D-202).
    emit_sync_progress(
        &app,
        &progress,
        SyncPhaseWire::Finish,
        progress_total,
        progress_total,
    );

    // The dirty seam through a closure that owns its handle
    // (T-611/D-597): the phase's seam is argument-less — the caller
    // layer is where the app stays — so the production closure
    // captures the cloned handle itself and the future it returns
    // owns that clone (the phase-4 test seams' shape, with the Db
    // captured the same way).
    let dirty_seam = {
        let app = app.clone();
        move || async move { production_dirty(&app).await }
    };
    // Phase 1's outcome rides along (T-124/D-223): phase 4 reads the
    // skipped verdicts' OS facts from it — the one §10 field the
    // committed rows cannot store.
    let phase4 = match phase4::run(
        &database,
        &phase1,
        &phase3,
        &data_dir,
        Timestamp::now(),
        dirty_seam,
    )
    .await
    {
        Ok(outcome) => outcome,
        Err(error) => {
            return Err(pipeline_refusal(&app, &run_id, "the finish", error).await);
        }
    };

    // §9.4 phase 4 step 5's reset happens HERE, at the run's own end:
    // the guard leaves the pipeline before the never-fatal aftermath
    // (SYS-008's refresh) and the summary read, so a seam that never
    // returns cannot wedge SYS-004 behind a finished run (the round-1
    // P2-2 fix). The cancel lease drops the same way, beside it: a
    // wedged after-run seam must not leave a published token behind a
    // finished run either. An `Err` above unwinds through the guard's
    // Drop — and the lease's — the same release.
    drop(guard);
    drop(_cancel_lease);

    // Step 6 — the never-fatal aftermath: the watcher's after-sync
    // refresh (SYS-008), FIRE-AND-FORGET since T-589/D-532: the run
    // row is terminal and the SYS-004 flag is released above, so
    // nothing about this command's answer may wait on the watch
    // service — the permit is pushed onto the bus and a wedged or
    // missing service degrades silently (a failed pass is the
    // service's own §10 line, D-155; the `watch` member this step
    // used to add to `sync_run_degraded` is retired with the await).
    // The finish's three reports (D-134) follow.
    file_watch::refresh_after_sync(&app);
    if !phase4.retention.failures.is_empty()
        || !phase4.journal.failures.is_empty()
        || phase4.dirty.failure.is_some()
    {
        logging::sync_run_degraded(
            &phase4.retention.failures,
            &phase4.journal.failures,
            phase4.dirty.failure,
        );
    }

    // Step 7 — the summary off the committed rows.
    let summary = summary_of(&app, &run_id).await?;
    Ok(SyncRunOutcome::Completed { summary })
}

/// The production `state://dirty` seam (phase 4's argument-less
/// `dirty` closure's body): D-121's after-sync recalculation point —
/// the same pass the commit seam schedules, awaited directly so §9.4
/// phase 4 step 5's "send `state://dirty`" and the 150 ms-debounced
/// trigger share every line of the computation. The pass's change
/// list is dropped at the seam — the event carried it; the seam's
/// contract is that the pass ran and refused-or-not.
///
/// Lives here — the caller layer, where the app stays — since
/// T-611/D-597 (the audit's proposal 10): the seam is app-bound by
/// nature (`recalc_and_emit` reads the managed `DirtyState` and
/// emits through the handle, not just the database), so it cannot
/// take `&Db` like the phases; the move keeps `phase4.rs` free of
/// tauri names. `pub(crate)`: the `sync_run_with` closure above is
/// the whole caller (grep-verified; the phase-4 tests inject their
/// own counting seams).
pub(crate) async fn production_dirty<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    crate::dirty_recalc::recalc_and_emit(app).await?;
    Ok(())
}

/// The P3-4 error wrapper (see [`sync_run_with`]'s docs): give a
/// post-phase-0 `Err` its terminal run row when the run is not
/// already terminal, then hand the ORIGINAL error back — the store's
/// refusal of the abort itself is reported, never swapped in (the
/// first error names the cause; the second only compounds it).
///
/// When the abort lands (T-124/D-223, reading 4b), the same
/// transaction journals the run's `sync.run_aborted` entry —
/// fail-then-log, D-051's read over this pipeline: the failed
/// phase's own transaction rolled back, so the abort transaction IS
/// where the error's durable journal claim lands, carrying the
/// ORIGINAL error's §10 code and OS code (its `details` half; a
/// refusal no OS fact backs journals the code alone). A row already
/// terminal answers `Ok(false)` with no second entry (the phase's
/// own in-phase abort already wrote both the row and its entry); a
/// refused abort leaves the row `running` and journals nothing — no
/// claim of an outcome that never landed.
///
/// **The decision is the row's state, never the error's code** (the
/// round-1 P1 fix): a code like `E_DISK_FULL` proves nothing about the
/// row — the shared SQL classifier maps `SQLITE_FULL` to it from ANY
/// phase's transaction, all of which leave the row `running`. The two
/// phases that DO write their terminal row before returning an error
/// (phase 1's free-space tail, phase 2's backup abort) are recognized
/// by exactly that row state inside the abort transaction, so a
/// second abort can never meet the store's wrong-state refusal.
/// `pub(crate)`: the behavior suite drives it directly (the
/// classifier-shaped `E_DISK_FULL` over a `running` row).
pub(crate) async fn pipeline_refusal<R: Runtime>(
    app: &AppHandle<R>,
    run_id: &str,
    stage: &'static str,
    error: AppError,
) -> AppError {
    let code = registry_code(error.code);
    let os_code = error.details.as_ref().and_then(|facts| facts.os_code);
    let stage = AbortDetails::PipelineStop {
        stage,
        code: code.clone(),
    };
    match stop_run_if_running(app, run_id, Some(&code), &stage, os_code).await {
        Ok(_) => error,
        Err(abort_error) => {
            // The best-effort half: the row stays `running` — the
            // startup `interrupted` recovery's case — and BOTH facts
            // reach the log (the command edge logs the original; this
            // line names the abort that could not land, its own edge
            // because the run did NOT finish — the round-2 P2 fix).
            logging::sync_run_abort_refused(abort_error.code);
            error
        }
    }
}

/// Which user-shaped stop [`stop_run`] is writing — the journaling
/// decision the stop's own kind makes (T-337/D-234). The CANCEL
/// point's stop journals the run's `sync.run_cancelled` entry inside
/// the stop's own transaction (the row and its journal claim commit
/// as one set, the D-194 rule the abort family already follows); the
/// D-25 gate's stop journals nothing — the gate is a question, not a
/// cancel, and the decline that "cancels the whole run" (§9.4 phase 1
/// step 6) rides no code path (the row is already terminal when the
/// user declines; an entry would claim a decision that had not
/// happened, and the confirm re-call is a full new run with its own
/// bracket).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UserStop {
    /// §9.4's single consultation stopped the run: the user's cancel,
    /// through `sync_cancel`'s latched token.
    CancelPoint,
    /// The D-25 empty-build gate: the run stops to ask, the answer is
    /// `NeedsConfirmation`.
    ConfirmationGate,
}

/// Writes a user-shaped stop's terminal row: `aborted` with the
/// caller-supplied `finished_at` — the abort clock's answer in the
/// DB-002 spelling (D-197) — and a class-only details line. The `code`
/// is the §10 literal of
/// what stopped the run where one exists (the P3-4 wrapper passes the
/// error's own code); the two user-shaped stops — the D-25 gate, the
/// cancel point — are decisions, not §10 situations, and pass the
/// empty literal: the store's writer takes `&str` (NULL is not an
/// input it offers), so "" is the no-code spelling and the first run
/// reader's reading is pinned at [`run_error_code_or_none`] (D-138's
/// obligation, landed as the one seam — T-258).
///
/// The `stop` kind decides the journaling (see [`UserStop`]): the
/// cancel point's stop also journals the run's `sync.run_cancelled`
/// entry — info/user/skipped, the `sync_run` entity, `sync_run_id`
/// set, no details — INSIDE this same transaction through
/// `run_with_mirror` + `journal_and_record` (D-228's buffer, flushed
/// with the stop's own commit). The unmirrored shape is deliberate
/// (D-051's policy table): the file log already carries this stop's
/// own facade line (`logging::sync_run_aborted`'s info line with the
/// class-only reason — a decision, not a failure), and a mirrored
/// journal twin would double the file's volume with a duplicate; no
/// `Details::Failure` exists for the entry because §10 has no code
/// that names a user decision (D-138's `""` literal, D-210's
/// declined-cancel ruling), and the closed `Details` enum has no
/// free-text route for the reason (SEC-008).
async fn stop_run<R: Runtime>(
    app: &AppHandle<R>,
    run_id: &str,
    code: Option<&eunomia_store::action_log::FailureCode>,
    details: &AbortDetails,
    finished_at: String,
    stop: UserStop,
) -> Result<(), AppError> {
    let run_id = run_id.to_owned();
    let code = code.cloned();
    let details = details.clone();
    let journal_cancel = stop == UserStop::CancelPoint;
    managed_db(app)?
        .run_with_mirror(move |tx, mirror| {
            abort_run(tx, &run_id, &finished_at, code.as_ref(), &details)
                .map_err(db::sync_runs_to_app_error)?;
            // The cancel point's journal claim (T-337/D-234): the
            // run's bracket gains its closing half inside the stop's
            // own transaction, after the row it describes — the
            // D-194 one-set rule the abort family follows. The gate
            // arm records nothing (the enum's doc records why), so
            // its buffer stays empty and the flush emits nothing —
            // the plain-`run` behavior by construction.
            if journal_cancel {
                let mut entry = LogEntry::new(
                    Action::SyncRunCancelled,
                    Level::Info,
                    Visibility::User,
                    Outcome::Skipped,
                );
                entry.entity = Some(Entity {
                    kind: EntityType::SyncRun,
                    id: run_id.as_str(),
                });
                entry.sync_run_id = Some(run_id.as_str());
                journal_and_record(tx, &entry, mirror).map_err(|error| {
                    storage_to_app_error(error, StorageFamily::ActivityLogReads)
                })?;
            }
            Ok(())
        })
        .await
}

/// The P3-4 wrapper's abort: [`stop_run`]'s row write, decided by the
/// ROW's state inside the one transaction — a row no longer
/// `running` (a phase's own in-phase abort, a finish that raced)
/// answers `Ok(false)` untouched; only a still-`running` corpse is
/// aborted. Returns whether the abort landed.
///
/// When it lands, the same transaction journals the run's
/// `sync.run_aborted` entry (T-124/D-223, reading 4b): error/error,
/// the `sync_run` entity, and `Details::Failure` with the ORIGINAL
/// error's §10 code and OS code — the `code`/`os_code` pair
/// [`pipeline_refusal`] extracted from it (fail-then-log: the failed
/// phase's transaction rolled back, and this abort transaction is
/// where the error's durable journal claim lands). No path: §10
/// names the path "of the file the failure is about", and a
/// pipeline-level stop is about the run, not one file (the failed
/// phase's own per-project entries carry their paths when they
/// exist). `os_code` is the error's own fact — `None` for a store
/// error or any refusal no syscall backs, absent from the JSON then.
async fn stop_run_if_running<R: Runtime>(
    app: &AppHandle<R>,
    run_id: &str,
    code: Option<&eunomia_store::action_log::FailureCode>,
    details: &AbortDetails,
    os_code: Option<i32>,
) -> Result<bool, AppError> {
    let run_id = run_id.to_owned();
    let code = code.cloned();
    let details = details.clone();
    let finished_at = eunomia_store::values::now_utc();
    managed_db(app)?
        .run_with_mirror(move |tx, mirror| {
            let running = eunomia_store::sync_runs::get(tx, &run_id)
                .map_err(db::sync_runs_to_app_error)?
                .is_some_and(|row| row.status == eunomia_store::sync_runs::SyncRunStatus::Running);
            if !running {
                return Ok(false);
            }
            abort_run(tx, &run_id, &finished_at, code.as_ref(), &details)
                .map_err(db::sync_runs_to_app_error)?;
            // The error abort's journal claim (T-124/D-223): inside
            // the abort's own transaction, after the row it
            // describes — the `code`/`os_code` pair is the original
            // error's, and the shape failure of a non-§10 `code`
            // (tampering only — every `ErrorCode` literal is registry
            // shaped, pinned by the errors suite) keeps the entry at
            // the cost of the payload. The T-324/D-228 mirror records
            // inside the closure; the executor flushes it with this
            // abort transaction's own commit (the fail-then-log
            // shape, D-051 — the failed phase rolled back, this
            // transaction is where the error's durable claims land).
            let mut entry = eunomia_store::action_log::LogEntry::new(
                eunomia_store::action_log::Action::SyncRunAborted,
                eunomia_store::action_log::Level::Error,
                eunomia_store::action_log::Visibility::User,
                eunomia_store::action_log::Outcome::Error,
            );
            entry.entity = Some(eunomia_store::action_log::Entity {
                kind: eunomia_store::action_log::EntityType::SyncRun,
                id: run_id.as_str(),
            });
            entry.sync_run_id = Some(run_id.as_str());
            // The typed code IS the validated form now (D-553) — the
            // degraded `.ok()` posture the wrapper's and phase 4's
            // entries document stays for shape parity, but the code
            // this closure holds already passed the registry gate.
            entry.details =
                code.clone()
                    .map(|failure_code| eunomia_store::action_log::Details::Failure {
                        code: failure_code,
                        path: None,
                        os_code,
                    });
            journal_and_record(tx, &entry, mirror)
                .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))?;
            Ok(true)
        })
        .await
}

/// D-138's first-reader obligation, landed as the one seam (T-258):
/// the RUN row's `error_code` cell spells "no code" TWO ways — `NULL`
/// ([`finish_run`]'s verdicts, the startup `interrupted` sweep) and
/// the empty literal `""` (the two user-shaped stops, whose store
/// writer writes its typed no-code input as the empty literal,
/// D-553; no §10 code names a user decision). The first
/// reader of the cell — the `sync_last_result` command (§7.10, T-121,
/// `sync/reads.rs`) — collapses both spellings to "no code" through
/// this seam, and every later reader reuses it instead of
/// re-deciding the spelling. The PER-PROJECT rows' codes are not
/// this helper's business: a `skipped`/`failed` row carries a real
/// §10 literal by definition, and phase 4's journal already
/// shape-checks those against §10.
pub(crate) fn run_error_code_or_none(error_code: Option<&str>) -> Option<&str> {
    match error_code {
        None | Some("") => None,
        Some(code) => Some(code),
    }
}

/// Reads one run's committed truth back as the wire summary — the
/// verdict and counters `finish_run` wrote (or the abort this command
/// wrote), and every per-project row in `sort_order`. Called only over
/// terminal rows (the finish, the cancel stop), so a missing row here
/// names a broken invariant, not a data state. `pub(crate)`: the
/// `sync_last_result` command (T-121, `sync/reads.rs`) reuses the
/// same committed-rows read over the last attempt's row — one DTO,
/// one read shape (D-217's ruling).
pub(crate) async fn summary_of<R: Runtime>(
    app: &AppHandle<R>,
    run_id: &str,
) -> Result<SyncRunSummary, AppError> {
    let run_id = run_id.to_owned();
    managed_db(app)?
        .run(move |tx| {
            let run = eunomia_store::sync_runs::get(tx, &run_id)
                .map_err(db::sync_runs_to_app_error)?
                .ok_or_else(run_row_missing_refusal)?;
            let rows = eunomia_store::sync_runs::list_projects(tx, &run_id)
                .map_err(db::sync_runs_to_app_error)?;
            Ok(SyncRunSummary {
                run_id: run.id,
                verdict: run.status.as_str().to_owned(),
                started_at: run.started_at,
                finished_at: run.finished_at,
                // The store's i64 counts of projects on the wire's
                // i32 — a run cannot hold two billion projects; the
                // reasoned-panic posture over that bound, the
                // `size_bytes` shape.
                projects_total: wire_i32(
                    run.projects_total,
                    "a run's project count fits the wire's i32",
                ),
                projects_written: wire_i32(
                    run.projects_written,
                    "a run's project count fits the wire's i32",
                ),
                projects_unchanged: wire_i32(
                    run.projects_unchanged,
                    "a run's project count fits the wire's i32",
                ),
                projects_skipped: wire_i32(
                    run.projects_skipped,
                    "a run's project count fits the wire's i32",
                ),
                projects_failed: wire_i32(
                    run.projects_failed,
                    "a run's project count fits the wire's i32",
                ),
                details: run.details,
                projects: rows
                    .into_iter()
                    .map(|row| SyncRunProjectEntry {
                        project_id: row.project_id,
                        status: row.status.as_str().to_owned(),
                        target_path: row.target_path,
                        error_code: row.error_code,
                        error_message: row.error_message,
                    })
                    .collect(),
            })
        })
        .await
}

/// The class-only refusal for a run row that vanished between its
/// terminal write and the summary read (the FK keeps the row alive;
/// a miss names a broken invariant — the D-037 class-only
/// refusal family).
fn run_row_missing_refusal() -> AppError {
    d037_fallback(
        "SyncRunRowMissing",
        "the run row the summary was about is missing from the sync_runs table",
    )
}

#[cfg(test)]
mod tests {
    //! The run seam's pure refusal tests — moved from `commands.rs`'s
    //! test module with the driver (T-593/D-565).

    use super::*;
    use crate::errors::ErrorCode;

    #[test]
    fn the_run_row_missing_refusal_is_the_d037_envelope_with_its_own_label() {
        // Arrange & Act: the invariant refusal a vanished run row
        // answers `sync_run_summary` with (the FK keeps the row
        // alive, so the arm names a broken invariant).
        let error = run_row_missing_refusal();

        // Assert: the recorded D-037 fallback with the arm's own
        // class-only label and fixed sentence — literal oracles.
        assert_eq!(error.code, ErrorCode::DbLocked);
        assert_eq!(error.message_key, "errors.db_locked");
        assert!(error.params.is_empty());
        let details = error.details.expect("the refusal carries details");
        assert_eq!(details.os_code, None);
        assert_eq!(details.os_kind.as_deref(), Some("SyncRunRowMissing"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("the run row the summary was about is missing from the sync_runs table")
        );
    }
}
