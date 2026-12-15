//! The sync pipeline's phase 1 — preflight (spec §9.4 phase 1, §10's
//! skip rows, D-09/D-24/D-25, OUT-008; task T-113): the per-project
//! gate run over phase 0's built content that decides, for
//! every active project in `sort_order`, whether the run will write
//! it (`ready`), already owns its file (`unchanged`, D-24/ALG-033),
//! or must leave it alone (`skipped`, one §10 row per refusal) — and
//! the closing free-space rule that can stop the whole run
//! (`aborted`/`E_DISK_FULL`) before a single byte moves.
//!
//! **"Preflight (changes nothing)" reads on the target files, not on
//! the run's database.** No project file is written, no backup copy
//! is created, and the only bytes the phase ever puts into a target
//! folder are the write-access probe's one staging file — created and
//! removed again by [`eunomia_fs::write_access`] itself (D-094: the
//! probe IS §9.4 step 3's "whether a temporary file can be created"),
//! sweepable debris if the process dies between its two halves. The
//! phase's one deletion is step 7's sweep of app-stale tmp files
//! (D-088). The run's own bookkeeping — `skipped`/`unchanged` rows
//! and, on the space shortage, the `aborted` run row — is the
//! database half of the run (§9.4's pipeline records its progress),
//! not a target-file change.
//!
//! **The seven steps, in §9.4's own order** ([`preflight_one`]):
//!
//! 1. Availability — [`check_project_available`] (D-084); a refusal
//!    skips with `E_PROJECT_UNAVAILABLE` (D-09: "the sync skips such
//!    a project and does not stop").
//! 2. The target path — [`resolve_target_path`] (D-092): symlink
//!    chains resolve to the real file (the `CLAUDE.md` → `AGENTS.md`
//!    case), a dangling link / loop skips with
//!    `E_TARGET_BROKEN_LINK`, a real path outside the root with
//!    `E_TARGET_OUTSIDE_ROOT`, a folder with `E_TARGET_IS_DIR`.
//! 3. Rights — [`check_write_access`] (D-094): a read-only existing
//!    file or a folder that refuses the staging probe skips with
//!    `E_NO_WRITE_ACCESS`.
//! 4. The existing file — read once; scheme B demands UTF-8
//!    (`E_NOT_UTF8`) and exactly one marker pair in order
//!    (`E_MARKERS_INVALID`, SYS-009: a deleted scheme-B target is the
//!    no-markers skip, not a creation). The step also assembles each
//!    project's write plan — the bytes phase 3 will lay down — in its
//!    markerless form (below).
//! 5. `sync.skip_identical` (§6.5) on and the content matches by
//!    ALG-033 → `unchanged` ([`contents_match`]; the marker line is
//!    dropped from both sides — the timestamp never decides).
//! 6. Empty build over a non-empty file → the project joins the D-25
//!    confirmation list the outcome carries ([`Phase1Outcome::
//!     needs_confirmation`]); the confirm/decline gate itself is the
//!    `sync_run` command's (T-118).
//! 7. The stale-tmp sweep ([`remove_stale_tmp_files`], D-088) in the
//!    resolved target's folder, keyed on the resolved name — the one
//!    housekeeping deletion, best-effort: a refused listing never
//!    skips a project that already earned its write, and its
//!    refusals warn class-only through the facade (T-619/D-541 —
//!    the OS facts of a refused listing, the counts of refused
//!    removals; a healthy sweep logs nothing).
//!
//! A `skipped` project stops at its own step — steps after the
//! refusal (the sweep included) do not run for it — and never stops
//! the run: the loop takes the next project (the card's criterion 1).
//!
//! **The markerless comparison basis.** ALG-032 stamps the creation
//! marker "once per run, at the start of the write phase", which
//! preflight precedes — so the phase cannot know the marker line it
//! would write, and deliberately does not guess one. What it builds
//! instead is the ALG-033 new side, through the core seams that own
//! the shapes (D-550, the D-145 posture: no local spelling of a
//! core builder remains in this module): schemes A and C take
//! `eunomia_core::target_file::markerless_from_managed` of the built
//! managed text; scheme B takes
//! `eunomia_core::assembly_b::markerless_block` — the managed block
//! the next splice writes between the markers, minus its marker
//! line. Step 5 compares it against the matching existing side: the
//! whole file for A/C, and for scheme B **the managed region only**
//! (`span.managed_start..span.managed_end`) — everything outside
//! the marker pair is the user's, and a marker-shaped line after
//! the end marker must not outvote the real one in ALG-033's
//! last-line drop (D-550's ruling; the whole-file comparison this
//! module once spelled had exactly that defect and read such a
//! project `ready` on every run, starving the BKP-010 dedup and
//! disagreeing with the watcher). The write plan rides the outcome
//! as a [`WritePlan`] — `WholeFile` (A/C) carries `managed` and
//! phase 3 rebuilds the whole file around the run's marker;
//! `Splice` (B) carries the read `content` and its parsed `span`
//! alongside `managed`, so phase 3 splices between the markers
//! WITHOUT re-reading the file (§9.4's reader is phase 1; TOCTOU
//! between phases is §9.4's own design — SYS-008's watcher owns
//! external edits, and the next sync converges). The variant IS
//! the scheme for phase 3's purposes: A and C share the whole-file
//! shape, so no third home for the scheme column is needed.
//!
//! **The entry-kind verdict (T-589/D-532).** A FIFO, socket or device
//! node named like a target would BLOCK this phase's sequential read
//! until a writer appears — hanging the run and its flag for the
//! process's life — so the entry kind is `resolve_target_path`'s own
//! verdict now (`TargetPathError::NotRegularFile`), not a second stat
//! this app layer re-derives between the containment check and the
//! read (the D-131 app-layer gate was a frozen-zone deviation, retired
//! by the verdict's move). The refusal maps to the unavailability
//! row's class-only message below; no §10 code names "wrong entry
//! kind", and the ruling (D-131, kept) is recorded with this task's
//! D-entry.
//!
//! **The free-space tail.** After the per-project cycle, the phase
//! sizes its `ready` projects' existing files (phase 2's future
//! copies) and asks the injected free-space source — the D-089 seam,
//! production closes over `free_bytes(&data_dir)`, tests substitute a
//! number — whether the data-directory volume holds their sum plus
//! the spec-fixed 20% margin ([`check_backup_space`]); the probe is a
//! statvfs syscall, so it runs on the blocking pool like every other
//! syscall of the phase (SYS-001). A definitive
//! shortage aborts the whole run: the run row goes `aborted` with
//! `E_DISK_FULL` (criterion 2), per-project rows keep the verdicts
//! phase 1 already wrote (nothing claims a write that did not
//! happen), and the phase answers the typed `E_DISK_FULL` envelope
//! with the free/required numbers in its details. The abort
//! transaction also writes the run's `sync.run_aborted` journal
//! entry (T-124/D-223): error/error, the `E_DISK_FULL` literal in
//! `Details::Failure` and nothing else — no path, project or OS
//! code, because a space comparison is about the volume, not one
//! project, and no syscall produced it (§10's fields ride when they
//! exist). A **failed probe**
//! is not a shortage: like `atomic`'s write-time check, it does not
//! block — phase 2's own backup failure (`E_BACKUP_FAILED`) is the
//! honest reporter of a volume that cannot take the copies. An empty
//! copy list skips the probe outright: zero required bytes cannot
//! come up short.
//!
//! **The step-5/step-6 order, and the idempotence edge.** §9.4 runs
//! the steps in order, so step 5 short-circuits step 6: a build that
//! matches by ALG-033 is `unchanged` even when the build is empty and
//! the file holds only the marker line — the file the next write
//! would produce byte for byte, which is D-24's own acceptance ("a
//! second sync with no edits changes no files"), not a D-25 wipe.
//! Step 6 therefore fires only on the `ready` path: an empty build
//! over an existing file with more than zero bytes. `skip_identical`
//! off moves that marker-only file to the confirmation list (the
//! file is "not empty" in the raw, size-based reading of D-25) — the
//! spelling recorded with this task's D-entry.
//!
//! **The scheme travels with the build (T-635/D-624).** The
//! snapshot's write settings (and the project's name) ride
//! [`BuiltProject`] from phase 0, so this phase branches — and
//! phase 2 names its backups — on the scheme the snapshot built
//! with, from the same snapshot moment as the content, hash and
//! target path. No `projects` row is re-read here: there is no
//! second home for the scheme any more, and the narrow race the
//! audit recorded (a mutation that passed the SYS-005 gate before
//! the flag rose committing between the snapshot and this phase —
//! old-scheme content with a new scheme) cannot mix moments inside
//! one run. The projects arrive BY VALUE ([`run`]'s `projects`
//! parameter) and each project's `managed` text MOVES into its
//! write plan — the clone chain this phase used to run
//! (`phase0.projects.clone()` plus a `managed.clone()` per plan)
//! is gone, so at most one owned copy of a project's text is live
//! per ready project.
//!
//! **Composed like phase 0** (D-130): one read transaction (the
//! `sync.skip_identical` setting alone), the per-project probes on the blocking
//! pool after it (SYS-001, the D-096 ordering — four-plus syscalls
//! per project over possibly dead drives must never hold the one
//! database lock), one write transaction applying every verdict, and
//! — only on the space shortage — a second write transaction for the
//! abort. Every `Err` before the abort leaves the run row exactly as
//! phase 0 wrote it (`running`): a failed preflight is the
//! crash-recovery rule's business, not a half-verdict.

use std::path::PathBuf;
use std::time::SystemTime;

use eunomia_core::assembly_b::markerless_block;
use eunomia_core::block_markers::{MarkerSpan, parse as parse_markers};
use eunomia_core::compare::contents_match;
use eunomia_core::project::{ProjectWriteSettings, Scheme};
use eunomia_core::target_file::markerless_from_managed;
use eunomia_fs::free_space::{self, FreeSpaceError};
use eunomia_fs::paths::{
    TargetPath, TargetPathError, check_project_available, resolve_target_path,
};
use eunomia_fs::temp_files::remove_stale_tmp_files;
use eunomia_fs::write_access::{WriteAccessError, check_write_access};
use eunomia_store::settings;
use eunomia_store::settings::SettingKey;
use eunomia_store::sync_runs::{
    AbortDetails, VerdictMessage, abort_run, mark_project_skipped, mark_project_unchanged,
};

use crate::app_support::registry_code;
use crate::db::{Db, join_failure_to_app_error, sync_runs_to_app_error};
use crate::errors::{AppError, ErrorCode, ErrorDetails, bounded_os_message};
use crate::logging;
use crate::store_errors::{StorageFamily, storage_to_app_error};
use crate::sync::phase0::PreparedProject;
use crate::sync::spawn_blocking;

/// The phase's product for one project: what §9.4 phase 1 decided and
/// everything phases 2–3 need to act on it. Not `Clone` — the verdict
/// owns its [`VerdictMessage`], whose `io::Error` facts are not
/// cloneable, and no consumer clones a verdict (the row writes render
/// their lines).
#[derive(Debug, PartialEq)]
pub(crate) enum PreflightVerdict {
    /// §9.4 phase 1 refused the project: the §10 code of the refusal
    /// and the closed message vocabulary for the run's row.
    Skipped {
        /// The §10 code (stored as its `"E_*"` literal).
        code: ErrorCode,
        /// The refusal's message — the store's closed
        /// [`VerdictMessage`] vocabulary (D-553: class, path and OS
        /// facts only, never file content, and never a free string).
        message: VerdictMessage,
        /// The structured OS facts behind the refusal, when an OS
        /// call produced it (`io_error()` → `from_io_error`): §10
        /// names the OS code a first-class fact of every error log
        /// line, and the store's row has no column for it — the
        /// outcome is where T-118's log line reads it from.
        details: Option<ErrorDetails>,
        /// The frozen snapshot target path phase 0 built and stored
        /// in `sync_run_projects.target_path` — the §10 path fact
        /// T-118's log line carries (T-639/D-638). It is the only
        /// honest path a skip can name: a step-1 refusal on an
        /// unavailable folder has no resolved path.
        target_path: PathBuf,
    },
    /// Step 5's D-24 verdict: the file already matches the build by
    /// ALG-033; phase 4 updates the project's sync stamp.
    Unchanged,
    /// The run will write the project in phase 3; [`ReadyProject`]
    /// carries where, what, and how large the phase-2 backup input
    /// is.
    Ready(ReadyProject),
}

/// Phase 3's write recipe for one `ready` project: everything the
/// write phase needs to lay down the final bytes once the run's
/// marker line exists (ALG-032 stamps it at the write phase's start).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum WritePlan {
    /// Schemes A and C — the whole-file rebuild: the final bytes are
    /// ALG-030's shape around `managed` and the marker
    /// (`managed` + a blank line + marker + one break, or just
    /// `marker` + the break when `managed` is empty). The read
    /// content never matters: the write replaces the whole file.
    WholeFile {
        /// The markerless managed text phase 0 built.
        managed: String,
    },
    /// Scheme B — the ALG-031 splice: everything outside the marker
    /// pair of the file phase 1 read survives byte for byte, so the
    /// read `content` and its parsed `span` travel here — §9.4's
    /// reader is phase 1, and phase 3 splices `managed` and the
    /// marker between the markers WITHOUT re-reading the file.
    Splice {
        /// The markerless managed text phase 0 built.
        managed: String,
        /// The existing file's whole text, as read in step 4.
        content: String,
        /// The one marker pair's span inside `content` (D-19).
        span: MarkerSpan,
    },
}

/// One `ready` project's preflight product (§9.4 phase 1 step 4's
/// "build the final bytes", in the markerless form the module docs
/// explain).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReadyProject {
    /// The snapshot project's display name (T-635/D-624: carried
    /// from the consumed [`BuiltProject`] so phase 2 names its
    /// backups — and its failure envelope — from the snapshot
    /// moment, with no `projects` re-read).
    pub(crate) name: String,
    /// The snapshot project's write settings, verbatim (phase 2's
    /// backup-name inputs: scheme + base name).
    pub(crate) settings: ProjectWriteSettings,
    /// The frozen snapshot target path phase 0 built and stored in
    /// `sync_run_projects.target_path`: the §10 path fact a phase-3
    /// failure line carries (T-639/D-638), distinct from
    /// [`Self::resolved_path`] (the symlink-resolved write target).
    pub(crate) target_path: PathBuf,
    /// The resolved write path (D-092): the real file behind any
    /// symlink, the path the atomic write renames over.
    pub(crate) resolved_path: PathBuf,
    /// The phase-3 write recipe (the scheme rides the variant:
    /// A and C share the whole-file shape, B splices).
    pub(crate) plan: WritePlan,
    /// The existing target file's size in bytes: `None` is the
    /// creation case (OUT-005 — a missing A/C target is written, not
    /// skipped); `Some(size)` feeds phase 2's backup list and this
    /// phase's free-space check.
    pub(crate) existing_size: Option<u64>,
    /// D-25: the build is empty and the existing file is not — the
    /// `sync_run` command (T-118) refuses to proceed past this list
    /// without `confirm_empty`.
    pub(crate) needs_confirmation: bool,
}

/// What phase 1 hands the pipeline: the run's id and every project's
/// verdict, in the snapshot's `sort_order` (§9.4 phase 1's "for each
/// active project, in order").
#[derive(Debug)]
pub(crate) struct Phase1Outcome {
    /// The run these verdicts belong to (the `sync_runs` id phase 0
    /// recorded).
    pub(crate) run_id: String,
    /// One `(project_id, verdict)` pair per active project of the
    /// run, in `sort_order`.
    pub(crate) projects: Vec<(String, PreflightVerdict)>,
}

impl Phase1Outcome {
    /// The D-25 confirmation list: every `ready` project whose build
    /// is empty over a non-empty existing file, in `sort_order` —
    /// the list §9.4 phase 1 step 6 says the `sync_run` command
    /// returns with `NeedsConfirmation` (T-118's gate).
    pub(crate) fn needs_confirmation(&self) -> Vec<&str> {
        self.projects
            .iter()
            .filter(|(_, verdict)| {
                matches!(
                    verdict,
                    PreflightVerdict::Ready(ReadyProject {
                        needs_confirmation: true,
                        ..
                    })
                )
            })
            .map(|(project_id, _)| project_id.as_str())
            .collect()
    }
}

/// Runs §9.4 phase 1 end to end over phase 0's built projects: one
/// read transaction for the `sync.skip_identical` setting alone, the
/// seven-step preflight per project on the blocking pool, one write
/// transaction applying the `skipped`/`unchanged` rows, and the
/// free-space tail. The projects arrive BY VALUE (T-635/D-624): the
/// caller split phase 0's outcome at the call site — the flag guard
/// stays caller-side, `run_id` and `projects` move in — so this
/// phase consumes the built content instead of cloning it, and each
/// `managed` text moves into its write plan.
///
/// `database` is the run's resolved handle since T-611/D-597 (the
/// audit's proposal 10): the caller — `sync::run::sync_run_with` in
/// production, the suites in tests — owns the resolution, and this
/// function names no tauri type (the recovery-mode `NoDatabase`
/// refusal belongs to the callers; phase 0's entry owns it for the
/// pipeline). `free_space` is the D-089 seam — the free bytes of the
/// data-directory volume, consulted at most once, only when some
/// `ready` project has an existing file to back up (production closes
/// over `free_space::free_bytes(&data_dir)`; tests substitute a
/// number). `now` is the step-7 sweep's clock (production passes
/// [`SystemTime::now`]; the tests shift it to age fixtures).
///
/// # Errors
///
/// - The typed `E_DISK_FULL` envelope after the run row went
///   `aborted` — the §9.4 tail rule (criterion 2); `details` carries
///   the free and required byte counts, numbers only.
/// - The classified store errors of the transactions — a failed
///   preflight leaves the run row `running`, the crash-recovery
///   rule's case.
pub(crate) async fn run<S>(
    database: &Db,
    run_id: String,
    projects: Vec<PreparedProject>,
    free_space: S,
    now: SystemTime,
) -> Result<Phase1Outcome, AppError>
where
    S: FnOnce() -> Result<u64, FreeSpaceError> + Send + 'static,
{
    run_with_abort_clock(
        database,
        run_id,
        projects,
        free_space,
        now,
        eunomia_store::values::now_utc,
    )
    .await
}

/// [`run`] with the abort's clock injected — the seam T-346 added,
/// the [`crate::sync::phase2::run_with_abort_clock`] shape over phase 1's own
/// stamp type.
///
/// `abort_clock` answers the ABORT's instant, in the DB-002 spelling
/// (phase 1's abort writes `values::now_utc()` directly — the string
/// is the phase's native stamp type, no jiff conversion anywhere in
/// it). It is consulted at most once, on the free-space abort path
/// only, right before the verdict transaction — the moment the row
/// goes terminal (the phase-2 abort's and the command's `stop_run`'s
/// posture, D-185's semantics). The read point is documented, not
/// pinned: the abort has no side effect before the stamp for a
/// second clock observation to discriminate (phase 2's read-point pin
/// uses the swept copy — phase 1 has no sweep), and a `FnOnce` clock
/// answers once.
///
/// # Errors
///
/// [`run`]'s.
pub(crate) async fn run_with_abort_clock<S>(
    database: &Db,
    run_id: String,
    projects: Vec<PreparedProject>,
    free_space: S,
    now: SystemTime,
    abort_clock: impl FnOnce() -> String,
) -> Result<Phase1Outcome, AppError>
where
    S: FnOnce() -> Result<u64, FreeSpaceError> + Send + 'static,
{
    // Step A — one read transaction: the `sync.skip_identical`
    // setting alone. Everything per-project (scheme, name, base
    // name) arrives on the by-value `projects` from the snapshot
    // (T-635/D-624) — no `projects` row is re-read here.
    let skip_identical = database
        .run(move |transaction| {
            // The typed read (D-537): the key→kind pairing is the
            // store's own rule, refused by the accessor — no caller
            // arm re-derives it.
            settings::get_bool(transaction, SettingKey::SyncSkipIdentical)
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))
        })
        .await?;

    // Step B — the per-project preflight on the blocking pool,
    // consuming the built projects by value (SYS-001: the probes
    // are file I/O; nothing here may hold the database lock). Each
    // project's `managed` moves into its write plan inside
    // `preflight_one`; the store-facing row id (D-603: `ProjectId`
    // in the build product, `String` across the store seam) is
    // taken before the value is consumed.
    let verdicts = {
        let build_handle = spawn_blocking(move || {
            projects
                .into_iter()
                .map(|project| {
                    let project_id = project.project_id.as_str().to_owned();
                    let verdict = preflight_one(project, skip_identical, now);
                    (project_id, verdict)
                })
                .collect::<Vec<_>>()
        });
        build_handle.await.map_err(join_failure_to_app_error)?
    };

    // Step C — one write transaction: every `skipped` and `unchanged`
    // verdict lands in its row; `ready` rows stay `not_started`
    // (phase 3 owns their transition). The closure takes its own
    // clone of the run id; the parameter stays for the abort tail
    // and the outcome below.
    let verdict_run_id = run_id.clone();
    let skipped_rows = verdicts
        .iter()
        .filter_map(|(project_id, verdict)| match verdict {
            PreflightVerdict::Skipped { code, message, .. } => {
                Some((project_id.clone(), registry_code(*code), message.render()))
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    let unchanged_ids = verdicts
        .iter()
        .filter(|(_, verdict)| matches!(verdict, PreflightVerdict::Unchanged))
        .map(|(project_id, _)| project_id.clone())
        .collect::<Vec<_>>();
    database
        .run(move |transaction| {
            for (project_id, code, message) in &skipped_rows {
                mark_project_skipped(transaction, &verdict_run_id, project_id, code, message)
                    .map_err(sync_runs_to_app_error)?;
            }
            for project_id in &unchanged_ids {
                mark_project_unchanged(transaction, &verdict_run_id, project_id)
                    .map_err(sync_runs_to_app_error)?;
            }
            Ok(())
        })
        .await?;

    // Step D — the free-space tail (§9.4's closing rule): the copies
    // are the `ready` projects' existing files — what phase 2 would
    // back up. An empty list skips the probe: zero bytes cannot come
    // up short (and a failed probe must not abort a backupless run).
    // The probe itself is a statvfs/GetDiskFreeSpaceExW syscall —
    // production closes over `free_bytes(&data_dir)` — so it runs on
    // the blocking pool like every other syscall of the phase
    // (SYS-001; a hung network volume must never hold the runtime).
    let copies = verdicts
        .iter()
        .filter_map(|(_, verdict)| match verdict {
            PreflightVerdict::Ready(ready) => ready.existing_size,
            _ => None,
        })
        .collect::<Vec<_>>();
    let probe = if copies.is_empty() {
        Ok(())
    } else {
        let probe_handle =
            spawn_blocking(move || free_space::check_backup_space(&copies, free_space));
        probe_handle
            .await
            .map_err(join_failure_to_app_error)?
            .map(|_| ())
    };
    if let Err(FreeSpaceError::NotEnoughSpace { free, required }) = probe {
        // The whole run aborts (criterion 2): the row records the
        // verdict with class-only numbers, then the caller hears the
        // typed envelope. A failed probe (`ProbeFailed`, Windows'
        // `ProbeUnavailable`) is deliberately NOT this arm — the
        // module docs' proceed ruling. The stamp is the ABORT's own
        // instant (D-185's semantics, T-346's seam): read right
        // before the verdict transaction, never derived from `now`.
        let numbers = format!("free {free} bytes, required {required} bytes");
        let finished_at = abort_clock();
        let abort_run_id = run_id.clone();
        let abort_code = registry_code(ErrorCode::DiskFull);
        let abort_details = AbortDetails::FreeSpace { free, required };
        database
            .run_with_mirror(move |transaction, mirror| {
                abort_run(
                    transaction,
                    &abort_run_id,
                    &finished_at,
                    Some(&abort_code),
                    &abort_details,
                )
                .map_err(sync_runs_to_app_error)?;
                // The journal's cancel entry (T-124/D-223, reading 4a):
                // the same transaction that aborts the row claims the
                // abort — error/error, the §10 literal in details, and
                // the honest partial field list (a space comparison
                // offers no path, project or OS code). The T-324/D-228
                // mirror records inside the closure; the executor
                // flushes it with this transaction's own commit (the
                // abort transaction commits by design — the
                // fail-then-log shape, D-051). The abort shape's one
                // writer is `journal::error_run_aborted` (D-633);
                // no project is involved (a space comparison is about
                // the run), and the degraded `.ok()` posture the
                // wrapper's and phase 4's entries document stays HERE,
                // at the payload's construction: a literal outside the
                // §10 registry shape (only tampering — the literal is
                // compile-time and registry-pinned by the errors
                // suite) keeps the entry at the cost of the details.
                crate::journal::error_run_aborted(
                    transaction,
                    mirror,
                    abort_run_id.as_str(),
                    None,
                    eunomia_store::action_log::FailureCode::new(ErrorCode::DiskFull.as_str())
                        .ok()
                        .map(|code| eunomia_store::action_log::Details::Failure {
                            code,
                            path: None,
                            os_code: None,
                        }),
                )?;
                Ok(())
            })
            .await?;
        let mut error = AppError::new(ErrorCode::DiskFull);
        error.details = Some(ErrorDetails {
            os_code: None,
            os_kind: Some("NotEnoughSpace".to_owned()),
            os_message: Some(bounded_os_message(&numbers)),
        });
        return Err(error);
    }

    Ok(Phase1Outcome {
        run_id,
        projects: verdicts,
    })
}

/// §9.4 phase 1's per-project core: the seven steps, in order, over
/// one prepared project. Synchronous and self-contained — the probes
/// are the `eunomia-fs` dependency calls (read-only reuse), the
/// decision is local, and a skip at any step exits before every later
/// step (a refused project has no sweep to run).
fn preflight_one(
    project: PreparedProject,
    skip_identical: bool,
    now: SystemTime,
) -> PreflightVerdict {
    // The value is consumed (T-635/D-624): `managed` MOVES into the
    // write plan below instead of being cloned out of a borrowed
    // project, and `name`/`settings` ride the ready verdict to
    // phase 2. The build hash already landed in phase 0's run row.
    let PreparedProject {
        project_id,
        name,
        settings,
        managed,
        target_path,
        build_hash: _,
    } = project;
    // The built target path decomposes into §9.4 step 2's inputs: the
    // root (`<root>`) and the file name — the same spelling phase 0
    // joined (the stored root is canonical, the name one of four
    // static ASCII literals, so both are UTF-8 by construction; a
    // miss is the class-only broken-invariant refusal).
    let Some(root) = target_path.parent() else {
        return skip_unavailable(VerdictMessage::BuiltTargetNoRoot, target_path);
    };
    let Some(file_name) = target_path.file_name().and_then(|name| name.to_str()) else {
        return skip_unavailable(VerdictMessage::BuiltTargetNoUtf8Name, target_path);
    };

    // Step 1 — availability (D-084/D-09). The mapping consumes the
    // typed verdict — its io::Error fields move into the message, and
    // the OS details derive from the message's own accessor.
    if let Err(error) = check_project_available(root) {
        let message = match error {
            eunomia_fs::paths::ProjectUnavailableError::Missing { source } => {
                VerdictMessage::FolderMissing { source }
            }
            eunomia_fs::paths::ProjectUnavailableError::NotADirectory => {
                VerdictMessage::FolderNotADirectory
            }
            eunomia_fs::paths::ProjectUnavailableError::NotReadable { source } => {
                VerdictMessage::FolderNotReadable { source }
            }
            eunomia_fs::paths::ProjectUnavailableError::NoGitEntry => {
                VerdictMessage::FolderNoGitEntry
            }
        };
        return skip_verdict(ErrorCode::ProjectUnavailable, message, target_path);
    }

    // Step 2 — the resolved target path (D-092): symlink chains,
    // containment, the folder verdict, and the entry-kind verdict
    // (T-589/D-532: `resolve_target_path` itself refuses a FIFO,
    // socket or device node named like a target — the refusal maps to
    // the unavailability row below, the D-131 ruling, so this phase no
    // longer re-derives the kind with a second stat between the
    // containment check and the read).
    let target = match resolve_target_path(root, file_name) {
        Ok(target) => target,
        Err(error) => return skip_target_refusal(error, target_path),
    };

    // Step 3 — write rights (D-094): the resolved path is the input.
    if let Err(error) = check_write_access(target.path()) {
        return skip_access_refusal(error, target_path);
    }

    // Step 4 — read the existing file and build the write plan.
    let existing = match std::fs::read(target.path()) {
        Ok(bytes) => Some(bytes),
        // The creation case (OUT-005): a missing A/C target is
        // written; scheme B answers it as the no-markers skip below
        // (SYS-009).
        Err(source) if source.kind() == std::io::ErrorKind::NotFound => None,
        // A refusal is not a verdict (D-090): the file exists but
        // cannot be read — §10 files that under E_PROJECT_UNAVAILABLE
        // ("no read rights"), never fabricated as a write-access
        // fact. Unreachable through mode bits (an unreadable file is
        // read-only-flagged and skips at step 3); the arm is the
        // total-function posture for ACL-shaped refusals.
        Err(source) => {
            return skip_verdict(
                ErrorCode::ProjectUnavailable,
                VerdictMessage::ExistingTargetNotReadable { source },
                target_path,
            );
        }
    };

    // Step 6's fact, read before `managed` moves into the plan:
    // D-25 on the ready path is an empty build over a file with
    // more than zero bytes (the module docs' order ruling). The
    // verdict is consumed only on the ready path below — the
    // step-5 `unchanged` return precedes it, as §9.4 orders.
    let needs_confirmation =
        managed.is_empty() && existing.as_ref().is_some_and(|bytes| !bytes.is_empty());

    let (markerless, plan, existing_size) = match settings.scheme {
        Scheme::B => {
            // The scheme-B gates: UTF-8 first (upstream of the marker
            // parser, whose input is `&str`), then exactly one marker
            // pair in order (D-19/§7.5).
            let content = match existing.as_deref() {
                Some(bytes) => match std::str::from_utf8(bytes) {
                    Ok(text) => text.to_owned(),
                    Err(_) => {
                        return skip_verdict(
                            ErrorCode::NotUtf8,
                            VerdictMessage::SchemeNotUtf8,
                            target_path,
                        );
                    }
                },
                // SYS-009: a deleted scheme-B target skips as usual —
                // the empty text has no markers, the honest refusal.
                None => String::new(),
            };
            let span = match parse_markers(&content) {
                Ok(span) => span,
                Err(error) => {
                    return skip_verdict(
                        ErrorCode::MarkersInvalid,
                        VerdictMessage::MarkersInvalid(error),
                        target_path,
                    );
                }
            };
            (
                markerless_block(&content, &span, &managed),
                WritePlan::Splice {
                    managed,
                    content,
                    span,
                },
                existing.as_ref().map(|bytes| bytes.len() as u64),
            )
        }
        Scheme::A | Scheme::C => {
            // The A/C comparison basis through the core seam that owns
            // the shape (D-550): the whole file's markerless form —
            // the tail `content_from_managed` writes, minus its
            // marker line (both schemes rebuild the same shape; their
            // target names already differ, and the scheme rides the
            // plan's variant, not this form).
            (
                markerless_from_managed(&managed),
                WritePlan::WholeFile { managed },
                existing.as_ref().map(|bytes| bytes.len() as u64),
            )
        }
    };

    // Step 5 — D-24/ALG-033: the marker line dropped from both sides,
    // the timestamp never decides. Scheme B's existing side is the
    // managed region only (D-550): everything outside the marker pair
    // is the user's text — a marker-shaped line after the end marker
    // must not outvote the real marker inside the block in the
    // last-line drop, or the project would read `changed` forever.
    // A/C compares the whole file: the app owns every byte of it.
    if skip_identical && let Some(bytes) = existing.as_deref() {
        let existing_side = match &plan {
            WritePlan::Splice { content, span, .. } => {
                &content.as_bytes()[span.managed_start..span.managed_end]
            }
            WritePlan::WholeFile { .. } => bytes,
        };
        if contents_match(existing_side, &markerless) {
            sweep_stale(&target, project_id.as_str(), now);
            return PreflightVerdict::Unchanged;
        }
    }

    // Step 7 — the stale-tmp sweep (D-088) in the resolved folder,
    // best-effort; then the ready product (step 6's fact computed
    // above, before `managed` moved).
    sweep_stale(&target, project_id.as_str(), now);
    PreflightVerdict::Ready(ReadyProject {
        name,
        settings,
        target_path,
        resolved_path: target.path().to_owned(),
        plan,
        existing_size,
        needs_confirmation,
    })
}

/// Step 7 for one target that reached it: delete the app's stale
/// staging files (older than an hour) keyed on the resolved name.
/// Best-effort by §9.4's own shape — the sweep is hygiene, not a
/// precondition — so neither a refused listing nor per-file failures
/// change the project's verdict. The refusals are not silent since
/// T-619 (D-541, §10's every-error rule): a refused listing warns
/// with the project id, the swept folder and the OS facts, per-file
/// refusals warn with the same attribution and the counts — machine
/// identity and filesystem paths only, never stored text (rule 8) —
/// `warn` because the sweep is hygiene and the next sync's sweep
/// retries whatever is left (the D-088 convergence rule). The report
/// the sweep used to return is the two counts the warn carries;
/// per-entry path and error detail would be diagnostics nobody
/// reads.
fn sweep_stale(target: &TargetPath, project_id: &str, now: SystemTime) {
    if let Some(folder) = target.path().parent() {
        match remove_stale_tmp_files(folder, target.file_name(), now) {
            Ok(report) if report.failed == 0 => {}
            Ok(report) => logging::sync_tmp_sweep_files_refused(
                project_id,
                folder,
                report.deleted,
                report.failed,
            ),
            Err(error) => {
                logging::sync_tmp_sweep_listing_failed(project_id, folder, error.io_error())
            }
        }
    }
}

/// Shapes a skip from its §10 facts: the code, the closed message
/// vocabulary (the row's `error_message`), and the frozen target path
/// the per-project log line names (T-639/D-638). The structured OS
/// details derive from the message's OWN [`VerdictMessage::io_error`]
/// — the same OS refusal the rendering interpolates (§10's
/// first-class log facts, read by T-118's log line off the outcome —
/// the store row has no column for them).
fn skip_verdict(
    code: ErrorCode,
    message: VerdictMessage,
    target_path: PathBuf,
) -> PreflightVerdict {
    let details = message.io_error().map(ErrorDetails::from_io_error);
    PreflightVerdict::Skipped {
        code,
        message,
        details,
        target_path,
    }
}

/// Step 2's refusal table (D-092): each typed verdict maps to its §10
/// row. A refused probe (`NotReadable`) is not one of §9.4's own
/// verdicts — the D-090 split — so it files under
/// `E_PROJECT_UNAVAILABLE`'s "folder cannot be inspected" situation
/// with the OS facts riding in the details; the ruling is recorded
/// with this task's D-entry. The entry-kind refusal (`NotRegularFile`,
/// T-589/D-532) files under the same unavailability row — no §10 code
/// names "wrong entry kind" — and its wire message is the D-131
/// class-only literal, spelled here at the layer that owns wire
/// messages rather than interpolating the fs `Display` (which carries
/// the path). The message is the closed [`VerdictMessage`]
/// vocabulary: the typed verdict's own facts (path, OS error), never
/// a composed string.
fn skip_target_refusal(error: TargetPathError, target_path: PathBuf) -> PreflightVerdict {
    // The mapping consumes the typed verdict — its io::Error fields
    // move into the message, and the OS details derive from the
    // message's own accessor.
    let code = match &error {
        TargetPathError::BrokenLink { .. } => ErrorCode::TargetBrokenLink,
        TargetPathError::OutsideRoot { .. } => ErrorCode::TargetOutsideRoot,
        TargetPathError::IsDir { .. } => ErrorCode::TargetIsDir,
        TargetPathError::NotReadable { .. } | TargetPathError::NotRegularFile { .. } => {
            ErrorCode::ProjectUnavailable
        }
    };
    let message = match error {
        TargetPathError::BrokenLink { path, source } => {
            VerdictMessage::TargetBrokenLink { path, source }
        }
        TargetPathError::OutsideRoot { root, path } => {
            VerdictMessage::TargetOutsideRoot { path, root }
        }
        TargetPathError::IsDir { path } => VerdictMessage::TargetIsDirectory { path },
        // The D-131 class-only literal: the path the fs `Display`
        // would carry stays out of the wire message for this one
        // verdict (the entry was probed and answered; the row's
        // `target_path` already names it).
        TargetPathError::NotRegularFile { .. } => VerdictMessage::TargetNotRegularFile,
        TargetPathError::NotReadable { path, source } => {
            VerdictMessage::TargetNotReadable { path, source }
        }
    };
    skip_verdict(code, message, target_path)
}

/// Step 3's refusal table (D-094): both rights verdicts are the §10
/// `E_NO_WRITE_ACCESS` fact; a probe failure ("could not check") is
/// not a rights verdict, and files under `E_PROJECT_UNAVAILABLE`'s
/// read-rights situation — most probe failures are a vanished or
/// dropped folder, which is that row's own list. The message is the
/// closed vocabulary's typed twin of each `Display`.
fn skip_access_refusal(error: WriteAccessError, target_path: PathBuf) -> PreflightVerdict {
    // The mapping consumes the typed verdict — its io::Error fields
    // move into the message, and the OS details derive from the
    // message's own accessor.
    let (code, message) = match error {
        WriteAccessError::FolderNotWritable { path, source } => (
            ErrorCode::NoWriteAccess,
            VerdictMessage::FolderNotWritable { path, source },
        ),
        WriteAccessError::FileReadOnly { path } => (
            ErrorCode::NoWriteAccess,
            VerdictMessage::TargetFileReadOnly { path },
        ),
        WriteAccessError::ProbeFailed { path, source } => (
            ErrorCode::ProjectUnavailable,
            VerdictMessage::WriteProbeFailed { path, source },
        ),
    };
    skip_verdict(code, message, target_path)
}

/// Step 1's shape for the built-path broken invariants: the §10 row
/// whose situation ("folder moved or deleted") is nearest to a target
/// path that cannot even be asked about, with the class-only message.
fn skip_unavailable(message: VerdictMessage, target_path: PathBuf) -> PreflightVerdict {
    skip_verdict(ErrorCode::ProjectUnavailable, message, target_path)
}

#[cfg(test)]
mod tests {
    //! The pure halves: the scheme-B markerless mirror against the
    //! real splice (the D-130 pin posture) and the refusal tables'
    //! every arm. The seven steps, the criteria and the database
    //! behavior live in `sync_phase1_tests.rs`, which owns its mock
    //! app harness.

    use tempfile::TempDir;

    use super::*;
    use crate::ipc_tests::{WarnCapture, warn_capture_subscriber};
    use std::fs;
    use std::path::Path;

    /// The refusal tables' every arm, with synthetic errors: each
    /// typed fs verdict must reach its §10 code — the mapping's
    /// oracle is the §10 table itself, spelled here as literals.
    #[test]
    fn the_refusal_tables_map_every_typed_verdict_to_its_code() {
        let io = || std::io::Error::from_raw_os_error(13);
        for (error, expected) in [
            (
                TargetPathError::BrokenLink {
                    path: "/r/l".to_owned(),
                    source: io(),
                },
                ErrorCode::TargetBrokenLink,
            ),
            (
                TargetPathError::OutsideRoot {
                    root: "/r".to_owned(),
                    path: "/elsewhere/x.md".to_owned(),
                },
                ErrorCode::TargetOutsideRoot,
            ),
            (
                TargetPathError::IsDir {
                    path: "/r/AGENTS.md".to_owned(),
                },
                ErrorCode::TargetIsDir,
            ),
            (
                TargetPathError::NotReadable {
                    path: "/r/AGENTS.md".to_owned(),
                    source: io(),
                },
                // The D-090 ruling: a refusal files under the
                // unavailability row, not a target verdict.
                ErrorCode::ProjectUnavailable,
            ),
            (
                TargetPathError::NotRegularFile {
                    path: "/r/AGENTS.md".to_owned(),
                },
                // T-589/D-532: the entry-kind verdict, the same
                // unavailability row (D-131's ruling).
                ErrorCode::ProjectUnavailable,
            ),
        ] {
            // The refusal's debug shape, captured before the call
            // consumes the error (its io::Error fields move into the
            // verdict's message).
            let shape = format!("{error:?}");
            let target = PathBuf::from("/r/AGENTS.md");
            let PreflightVerdict::Skipped {
                code, target_path, ..
            } = skip_target_refusal(error, target.clone())
            else {
                panic!("a step-2 refusal must skip: {shape}");
            };
            assert_eq!(code, expected, "error={shape}");
            assert_eq!(
                target_path, target,
                "the skip carries the frozen target path: {shape}"
            );
        }

        for (error, expected) in [
            (
                WriteAccessError::FolderNotWritable {
                    path: "/r/AGENTS.md".to_owned(),
                    source: io(),
                },
                ErrorCode::NoWriteAccess,
            ),
            (
                WriteAccessError::FileReadOnly {
                    path: "/r/AGENTS.md".to_owned(),
                },
                ErrorCode::NoWriteAccess,
            ),
            (
                WriteAccessError::ProbeFailed {
                    path: "/r/AGENTS.md".to_owned(),
                    source: io(),
                },
                // The D-094 ruling: "could not check" is not a rights
                // verdict — the unavailability row carries it.
                ErrorCode::ProjectUnavailable,
            ),
        ] {
            // The refusal's debug shape, captured before the call
            // consumes the error (its io::Error fields move into the
            // verdict's message).
            let shape = format!("{error:?}");
            let target = PathBuf::from("/r/AGENTS.md");
            let PreflightVerdict::Skipped {
                code, target_path, ..
            } = skip_access_refusal(error, target.clone())
            else {
                panic!("a step-3 refusal must skip: {shape}");
            };
            assert_eq!(code, expected, "error={shape}");
            assert_eq!(
                target_path, target,
                "the skip carries the frozen target path: {shape}"
            );
        }
    }

    // ---- the step-7 sweep's log wiring (T-619, D-541) ------------------

    /// Writes a staging-shaped file and backdates its modification
    /// time past the spec's one-hour window (hardcoded from spec 9.4,
    /// not derived from the crate's constant — the independent-oracle
    /// posture of the `temp_files` battery), making it a deletion
    /// candidate for a sweep whose `now` is the test's clock.
    fn stale_staging_file(folder: &Path, token: &str, now: SystemTime) -> PathBuf {
        use std::time::Duration;

        let path = folder.join(format!(".AGENTS.md.eunomia-{token}.tmp"));
        fs::write(&path, b"stale").expect("writing the fixture staging file must work");
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .expect("opening the fixture for set_times must work");
        file.set_times(
            std::fs::FileTimes::new().set_modified(now - Duration::from_secs(60 * 60 + 1)),
        )
        .expect("backdating the fixture's modification time must work");
        path
    }

    /// The fixture's owner uid is this process's effective uid: uid 0
    /// means the tests run as root, where mode bits are not enforced
    /// and an unwritable folder stays writable — the precondition of
    /// a permission test cannot be set up. The caller skips loudly
    /// instead of passing vacuously (the `temp_files` battery's
    /// helper, same shape).
    #[cfg(unix)]
    fn running_as_root_is_untestable(folder: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;

        fs::metadata(folder)
            .expect("the fixture folder must be statable")
            .uid()
            == 0
    }

    #[test]
    fn a_sweep_over_a_refused_folder_warns_the_refusal_class() {
        // T-619's acceptance: the sweep's refusal reaches the log
        // (§10's every-error rule, the audit's stale-tmp-sweep
        // finding). The refusal mechanism is real and root-proof on
        // every platform: the resolved target's parent folder — what
        // production's step 2 established — is swapped to a plain
        // file between the resolve and the sweep (the folder-died
        // mid-run shape), so `read_dir` refuses with the OS's
        // not-a-directory class. An implementation that discards the
        // sweep's result again reddens this test on the empty
        // capture (the mutation check).
        let temp = TempDir::new().expect("a temporary directory must be creatable");
        fs::write(temp.path().join("AGENTS.md"), b"managed")
            .expect("writing the fixture target must work");
        let target =
            resolve_target_path(temp.path(), "AGENTS.md").expect("a real file must resolve");

        // The swap: the folder becomes a file at the same path. The
        // fixture is unlinked explicitly after the capture (below):
        // the guard's `remove_dir_all` cannot remove a file (review
        // round 1's P3-4).
        fs::remove_dir_all(temp.path()).expect("removing the fixture folder must work");
        fs::write(temp.path(), b"not a folder")
            .expect("creating the file that stands where the folder was must work");

        let capture = WarnCapture::new();
        let subscriber = warn_capture_subscriber(&capture);
        tracing::subscriber::with_default(subscriber, || {
            sweep_stale(&target, "0198a1b2-sweep-test", SystemTime::now());
        });

        let log = capture.text();
        assert!(
            log.contains(" WARN ")
                && log.contains("project=\"0198a1b2-sweep-test\"")
                && log.contains("folder=")
                && log.contains("os_kind=NotADirectory")
                && log.contains("the stale-tmp sweep could not list the target folder"),
            "the refused listing must warn with the project, the folder and \
             the OS kind class, got: {log}"
        );
        // The fixture is unlinked explicitly: the swap left a FILE at
        // the TempDir's own root path, and the guard's `remove_dir_all`
        // cannot remove a non-directory (std answers ENOTDIR, and
        // `tempfile`'s Drop ignores it — review round 1's P3-4), so
        // the explicit unlink is the teardown.
        fs::remove_file(temp.path()).expect("removing the swapped-out fixture must work");
    }

    #[cfg(unix)]
    #[test]
    #[allow(clippy::print_stderr)] // the root-gated skip notice, test-only
    fn a_sweep_with_refused_deletions_warns_the_counts() {
        use std::os::unix::fs::PermissionsExt;

        // The per-file arm's wiring: an r-x folder lists fine, but
        // every unlink inside fails — TWO stale files are the point,
        // an implementation that aborted at the first failure would
        // count one. Dropping the counted warn (or counting less)
        // reddens this on the capture (the mutation check).
        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let now = SystemTime::now();
        fs::write(temp.path().join("AGENTS.md"), b"managed")
            .expect("writing the fixture target must work");
        let first = stale_staging_file(temp.path(), "00000001", now);
        let second = stale_staging_file(temp.path(), "00000002", now);
        let target =
            resolve_target_path(temp.path(), "AGENTS.md").expect("a real file must resolve");
        if running_as_root_is_untestable(temp.path()) {
            eprintln!(
                "skipping a_sweep_with_refused_deletions_warns_the_counts: \
                 running as root — mode bits are not enforced, the \
                 unwritable-folder precondition cannot be set up"
            );
            return;
        }
        fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o500))
            .expect("removing the write bits must work");

        let capture = WarnCapture::new();
        let subscriber = warn_capture_subscriber(&capture);
        tracing::subscriber::with_default(subscriber, || {
            sweep_stale(&target, "0198a1b2-sweep-test", now);
        });

        // Restore even when the assertions below panic, so TempDir's
        // teardown can remove the folder.
        fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o755))
            .expect("restoring the mode bits must work");

        let log = capture.text();
        assert!(
            log.contains(" WARN ")
                && log.contains("project=\"0198a1b2-sweep-test\"")
                && log.contains("deleted=0")
                && log.contains("failed=2")
                && log.contains("could not remove every stale staging file"),
            "the refused deletions must warn with the project and the counts, got: {log}"
        );
        assert!(
            first.exists() && second.exists(),
            "the refused files must stay on disk"
        );
    }

    #[test]
    fn a_healthy_sweep_logs_nothing_and_deletes_its_debris() {
        // The no-line policy's other half: a sweep that converged —
        // everything matched removed, nothing refused — stays silent,
        // so the warn stays an episode's fact, not a per-run noise
        // floor. The deletion itself is pinned by the file system
        // state (the D-088 scenario: the debris of a killed process
        // is gone on the next sync's sweep).
        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let now = SystemTime::now();
        fs::write(temp.path().join("AGENTS.md"), b"managed")
            .expect("writing the fixture target must work");
        let stale = stale_staging_file(temp.path(), "abcd1234", now);
        let target =
            resolve_target_path(temp.path(), "AGENTS.md").expect("a real file must resolve");

        let capture = WarnCapture::new();
        let subscriber = warn_capture_subscriber(&capture);
        tracing::subscriber::with_default(subscriber, || {
            sweep_stale(&target, "0198a1b2-sweep-test", now);
        });

        assert!(
            !stale.exists(),
            "the stale staging file must be deleted by the sweep"
        );
        assert_eq!(
            capture.text(),
            "",
            "a healthy sweep must log nothing, got: {}",
            capture.text()
        );
    }
}
