//! Behavior tests of the sync pipeline's phase 2 (T-115, §9.4 phase
//! 2, §7.6, §10's `E_BACKUP_FAILED` row, OUT-006/OUT-019).
//!
//! The suite drives the phase through its ONE entry —
//! [`phase2::run_with_abort_clock`] (since T-346 the command
//! supplies its `SyncRunSeams.abort_clock` to it; the tests pass the
//! real clock where production spells its own) — over a real phase-1
//! outcome produced by [`phase0::run`] + [`phase1::run`] —
//! against REAL
//! project folders and REAL §5.5 backup trees in a temp root, so
//! every copy on the success path is `eunomia-fs`'s own verified
//! operation answering over a real fixture. The failure points of
//! spec 15.1
//! (T-F1's run-level half) are injected through the phase's `backup`
//! seam (the D-089 pattern): a stateful closure delegates to the REAL
//! `backup_target_file` until the failing call, then answers with the
//! typed error — so the copies that must be swept away on the abort
//! path are real files on disk, exactly the debris production would
//! face.
//!
//! Pinned behavior:
//!
//! * the success path: one verified copy per eligible project under
//!   the builder-spelled §5.5 name (the fixed instant's stamp), one
//!   `ok` record per copy (size, SHA-256 — pinned against the FIPS
//!   180-2 "abc" oracle — resolved `source_path`, the run's one
//!   `created_at`), the run still `running`, the project rows still
//!   `not_started`, no target byte moved, no `last_synced` touch;
//! * BKP-010's dedup: a source digest equal to the pair's last
//!   checked copy makes no file and a record pointing at the existing
//!   copy's path;
//! * every injected failure (a copy error, a size mismatch, a digest
//!   mismatch) aborts the run the §9.4 phase 2 step 2 way: the run
//!   row `aborted` with `E_BACKUP_FAILED`, this run's copies
//!   physically deleted with `discarded` history rows, the
//!   non-`skipped` verdicts reset to `not_started`, `last_synced`
//!   untouched, every target byte verbatim — and the caller hears
//!   the typed envelope carrying ALL of BKP-005's fields (project
//!   name, source path, backups folder, OS code and error type,
//!   cause, recommendation);
//! * the aborted run's `finished_at` is the ABORT's own instant — the
//!   clock seam's answer after the sweep, later than the records'
//!   `created_at`, never the run's backup instant (T-325); production
//!   supplies the real clock through the command's
//!   `SyncRunSeams.abort_clock` (D-197);
//! * a deletion the filesystem refuses on the abort path keeps that
//!   copy's record `ok` over the live file — the never-lying-mark
//!   rule (D-122's prune posture, applied to `discarded`);
//! * eligibility: a `ready` project without a target file (OUT-005's
//!   creation case), an `unchanged` project and a `skipped` project
//!   get no copy, no record and no folder — and a run with NOTHING to
//!   back up performs no copy at all and continues.
//! * the vanished target (T-640/D-629): a target deleted between
//!   preflight and its copy rides phase 2 as the creation case — no
//!   copy, no record, no abort, phase 3 writes the file from the
//!   plan — at BOTH apply sites (the initial copy, and the
//!   digest-free re-copy a vanished dedup record starts), while a
//!   `SourceFailed` of any other kind (permission denied) still
//!   aborts the run `E_BACKUP_FAILED`;
#![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::SystemTime;

use tauri::Manager;
use tauri::test::{mock_builder, mock_context, noop_assets};

use eunomia_core::backup_name::{BackupTime, backup_dir_name, backup_relative_path};
use eunomia_core::creation_marker::MarkerTime;
use eunomia_core::marker_clock::MarkerClock;
use eunomia_core::project::{BaseName as CoreBaseName, ProjectId, Scheme as CoreScheme};
use eunomia_fs::backup::{
    BackupError, BackupOutcome, BackupTarget, VerifyFailed, VerifyMismatch, backup_target_file,
};
use eunomia_store::backup_records::{BackupRecordStatus, NewBackupRecord, insert as insert_record};
use eunomia_store::projects::NewProject;
use eunomia_store::settings::BaseName;
use eunomia_store::sync_runs::{SyncRunProjectStatus, SyncRunStatus};

use crate::data_dirs;
use crate::db::Db;
use crate::db::sync_runs_app_error_for_tests;
use crate::dirty_recalc::library_seed_error_for_tests;
use crate::errors::{AppError, ErrorCode, ErrorDetails, bounded_os_message};
use crate::sync::phase0;
use crate::sync::phase1::{self, Phase1Outcome};
use crate::sync::phase2;
use crate::sync::running::SyncRunning;

/// The ALG-032 example marker, verbatim (the phase-1 suite's fixture
/// shape — a marker line of the exact form ALG-033 strips).
const MARKER: &str = "<!-- Created by EunomiaSync 2026-11-17 14:03:22 Europe/Prague +01:00 -->";

/// The FIPS 180-2 vector for "abc" — the independent SHA-256 oracle
/// for the fixture content (re-checked with Python's hashlib).
const ABC_DIGEST: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

/// The run's fixed backup instant — 2026-11-21T10:30:00.123Z. One
/// value pins two spellings at once: the record `created_at`
/// (DB-002) and the copy name's stamp (BKP-001).
fn fixed_now() -> jiff::Timestamp {
    "2026-11-21T10:30:00.123Z"
        .parse()
        .expect("the fixed instant must parse")
}

/// The `created_at` every record of a run shares (the fixed instant's
/// DB-002 spelling).
const CREATED_AT: &str = "2026-11-21T10:30:00.123Z";

/// The failure's fixed instant — right after the copy pass, before
/// the sweep: 46.877 s after the backup instant. The value a clock
/// read AT the failure would stamp, and the one the phase must not
/// (T-325: the read point is after the sweep).
fn failed_now() -> jiff::Timestamp {
    "2026-11-21T10:30:47.000Z"
        .parse()
        .expect("the fixed failure instant must parse")
}

/// The failure instant's DB-002 spelling (the twin of [`failed_now`]).
const FAILED_AT: &str = "2026-11-21T10:30:47.000Z";

/// The abort's fixed instant — the failure's instant plus the sweep's
/// 500 ms, 47.377 s after the backup instant: a slow backup whose copy
/// pass fails late, then a sweep of its own (T-325's scenario).
fn fixed_abort_now() -> jiff::Timestamp {
    "2026-11-21T10:30:47.500Z"
        .parse()
        .expect("the fixed abort instant must parse")
}

/// The abort instant's DB-002 spelling — the `finished_at` an aborted
/// run carries in the seam-driven tests. A literal, never an output
/// of the module under test.
const ABORTED_AT: &str = "2026-11-21T10:30:47.500Z";

/// The copy the abort sweep deletes in the stamp tests: the `abc`
/// fixture's copy under the fixed instant's name (the FIPS digest's
/// hash8 — the name `ready_projects_…` pins as a literal).
const SWEPT_COPY_NAME: &str = "AGENTS.md.20261121T103000123Z.ba7816bf.bak";

// ---- the harness ------------------------------------------------------

/// A mock app in the healthy state the phase serves (the
/// `sync_phase1_tests.rs` harness shape: mock runtime, a fresh
/// database in a temp data root, the `SyncRunning` flag managed),
/// plus the `repos/` root the fixtures live under. The data root IS
/// the backups `data_dir` the tests pass to the phase.
fn phase2_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    PathBuf,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database =
        Db::open(temp.path()).expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(SyncRunning::new());
    let repos = temp.path().join("repos");
    fs::create_dir(&repos).expect("the repos root must be creatable");
    (temp, app, repos)
}

/// The managed database handle.
fn database_of(app: &tauri::App<tauri::test::MockRuntime>) -> Db {
    app.state::<Db>().inner().clone()
}

/// The run repository's row through the app's database.
fn run_row_of(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> eunomia_store::sync_runs::SyncRun {
    let database = database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::sync_runs::get(tx, &run_id)
            .map_err(sync_runs_app_error_for_tests)
            .map(|row| row.expect("the run row this suite recorded must persist"))
    }))
    .expect("reading the run row must work")
}

/// A DB-002 stamp as an instant: the tests compare stamps as
/// instants, never as text.
fn instant_of(stamp: &str) -> jiff::Timestamp {
    stamp
        .parse()
        .unwrap_or_else(|error| panic!("a DB-002 stamp must parse, got {stamp:?}: {error}"))
}

/// The run repository's per-project rows, in `sort_order`.
fn run_rows_of(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> Vec<eunomia_store::sync_runs::SyncRunProject> {
    let database = database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::sync_runs::list_projects(tx, &run_id).map_err(sync_runs_app_error_for_tests)
    }))
    .expect("reading the run's rows must work")
}

/// One `backup_records` row, read straight back.
struct RecordRow {
    id: String,
    project_id: String,
    source_path: String,
    backup_path: String,
    size_bytes: i64,
    sha256: String,
    status: String,
    created_at: String,
}

/// Every `backup_records` row of one run — the phase's records, read
/// through the app's own database.
fn records_of(app: &tauri::App<tauri::test::MockRuntime>, run_id: &str) -> Vec<RecordRow> {
    let database = database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let mut statement = tx
            .prepare(
                "SELECT id, project_id, source_path, backup_path, size_bytes, sha256, \
                        status, created_at \
                   FROM backup_records WHERE sync_run_id = ?1 ORDER BY created_at, id",
            )
            .map_err(crate::db::sqlite_error_to_app_error)?;
        let rows = statement
            .query_map([&run_id], |row| {
                Ok(RecordRow {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    source_path: row.get(2)?,
                    backup_path: row.get(3)?,
                    size_bytes: row.get(4)?,
                    sha256: row.get(5)?,
                    status: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })
            .map_err(crate::db::sqlite_error_to_app_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(rows)
    }))
    .expect("reading the run's backup records must work")
}

/// Creates a real repository folder (`repos/repo-<n>` with a `.git`
/// directory) and seeds its project row — the phase-1 harness shape.
/// Returns `(project_id, repo_path)`.
fn seed_repo_project(
    app: &tauri::App<tauri::test::MockRuntime>,
    repos: &Path,
    n: usize,
    scheme: eunomia_store::settings::Scheme,
    base_name: BaseName,
) -> (String, PathBuf) {
    let repo = repos.join(format!("repo-{n}"));
    fs::create_dir(&repo).expect("the repository folder must be creatable");
    fs::create_dir(repo.join(".git")).expect("the .git directory must be creatable");
    let canonical =
        eunomia_fs::paths::canonicalize(&repo).expect("canonicalizing the fresh repo must work");
    let path = Box::leak(canonical.to_string_lossy().into_owned().into_boxed_str());
    let id = tauri::async_runtime::block_on(database_of(app).run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &NewProject {
                path,
                path_key: path,
                name: Box::leak(format!("Project {n}").into_boxed_str()),
                label: Box::leak(format!("P{n}").into_boxed_str()),
                color: "blue",
                description: "",
                added_via: eunomia_store::projects::AddedVia::Manual,
                scheme,
                base_name,
                extra_local: eunomia_store::settings::ExtraFile {
                    enabled: false,
                    position: eunomia_store::settings::Position::End,
                },
                extra_project: eunomia_store::settings::ExtraFile {
                    enabled: false,
                    position: eunomia_store::settings::Position::End,
                },
            },
        )
        .map(|project| project.id)
        .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding a project through the repository must work");
    (id, canonical)
}

/// Seeds one active instruction with its main variant and assigns it
/// to the project: the project's built managed text is then `content`
/// verbatim (the phase-1 harness shape, process-unique titles).
fn seed_assigned_instruction(
    app: &tauri::App<tauri::test::MockRuntime>,
    project_id: &str,
    content: &'static str,
) {
    static SEEDED: AtomicUsize = AtomicUsize::new(0);
    let seeded = SEEDED.fetch_add(1, Ordering::Relaxed);
    let title: &'static str = Box::leak(format!("Be brief {seeded}").into_boxed_str());
    let project_id = project_id.to_owned();
    tauri::async_runtime::block_on(database_of(app).run(move |tx| {
        let item = eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title },
        )
        .map_err(library_seed_error_for_tests)?;
        let variant = eunomia_store::library::create_variant(
            tx,
            &eunomia_store::library::NewVariant {
                instruction_id: &item.id,
                name: "Main",
                content,
                is_main: true,
            },
        )
        .map_err(library_seed_error_for_tests)?;
        eunomia_store::library::assign(
            tx,
            &eunomia_store::library::NewAssignment {
                project_id: &project_id,
                instruction_id: &item.id,
                variant_id: &variant.id,
            },
        )
        .map_err(library_seed_error_for_tests)?;
        Ok(())
    }))
    .expect("seeding the assigned instruction must work");
}

/// Runs phases 0 and 1 back to back (the plenty-everywhere probe, the
/// real clock) and drops phase 0's flag lease — the composition every
/// phase-2 drive starts from.
fn preflight_ok(app: &tauri::App<tauri::test::MockRuntime>) -> Phase1Outcome {
    let phase0 = tauri::async_runtime::block_on(phase0::run(app.handle()))
        .expect("phase 0 must run over the seeded database");
    let phase0::Phase0Outcome {
        guard: _guard,
        run,
        projects,
    } = phase0;
    let outcome = tauri::async_runtime::block_on(phase1::run(
        &database_of(app),
        run.id,
        projects,
        || Ok(u64::MAX),
        SystemTime::now(),
    ))
    .expect("phase 1 must pass");
    drop(_guard);
    outcome
}

/// Drives phase 2 with the REAL copy operation and the fixed instant.
fn run_phase2(
    app: &tauri::App<tauri::test::MockRuntime>,
    phase1: &Phase1Outcome,
    data_dir: &Path,
) -> Result<(), AppError> {
    tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(app),
        phase1,
        data_dir,
        backup_target_file,
        fixed_now(),
        jiff::Timestamp::now,
    ))
}

/// The write phase's marker line at this suite's fixed instant
/// (2026-11-21T10:30:00.123Z is 11:30:00 in Prague, +01:00 — the
/// phase-3 suite's literal, the same instant this suite fixes):
/// the byte-exact expectation for the files the phase-3 drives
/// below write.
const WRITE_MARKER_LINE: &str =
    "<!-- Created by EunomiaSync 2026-11-21 11:30:00 Europe/Prague +01:00 -->";

/// The run's fixed marker clock for the phase-3 drives below.
fn fixed_marker_clock() -> MarkerClock {
    MarkerClock::from_instant(
        fixed_now(),
        jiff::tz::TimeZone::get("Europe/Prague").expect("Europe/Prague is in the tzdb"),
    )
}

/// Drives phase 3 with the REAL §9.5 operation and the fixed clock
/// over a local write gate (the phase-3 suite manages its gate on
/// the mock app; here the gate is a plain local the phase borrows).
fn run_phase3(app: &tauri::App<tauri::test::MockRuntime>, phase1: &Phase1Outcome) {
    let gate = crate::sync::state::SyncWriteGate::new();
    tauri::async_runtime::block_on(crate::sync::phase3::run(
        &database_of(app),
        &gate,
        phase1,
        eunomia_fs::atomic::write_target_file_anchored,
        fixed_marker_clock,
        fixed_now(),
    ))
    .expect("phase 3 must succeed over the healthy fixtures");
}

/// A stateful injected copy operation: delegates to the REAL
/// `backup_target_file` until the `fail_at`-th call (1-based), then
/// answers with `error` — real copies exist on disk before the
/// failure, exactly the debris the abort sweep must remove. The
/// `before_fail` hook runs right before the failing answer (the
/// undeletable-copy fixture's chmod). The one-shot payload rides a
/// `Mutex<Option<_>>` because the phase calls through `Fn` (the
/// injector runs once and then only delegates).
fn injected_backup(
    fail_at: usize,
    error: BackupError,
    before_fail: Option<Box<dyn FnOnce() + Send>>,
) -> impl Fn(&BackupTarget<'_>) -> Result<BackupOutcome, BackupError> + Send {
    let calls = AtomicUsize::new(0);
    let error = std::sync::Mutex::new(Some(error));
    let hook = std::sync::Mutex::new(before_fail);
    move |target| {
        if calls.fetch_add(1, Ordering::Relaxed) + 1 == fail_at {
            if let Some(hook) = hook
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .take()
            {
                hook();
            }
            return Err(error
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .take()
                .expect("the injector fails at most once"));
        }
        backup_target_file(target)
    }
}

/// The old-sync A/C file form of `managed` (ALG-030) — the file a
/// previous run's write phase left, and the content an `unchanged`
/// fixture needs (the phase-1 suite's helper).
fn old_sync_file(managed: &str) -> String {
    if managed.is_empty() {
        format!("{MARKER}\n")
    } else {
        format!("{managed}\n\n{MARKER}\n")
    }
}

/// The project's §5.5 backup folder under the data root.
fn project_backup_folder(data_dir: &Path, project_id: &str, n: usize) -> PathBuf {
    data_dir.join("backups").join(
        backup_dir_name(
            &ProjectId::new(project_id.to_owned()),
            &format!("Project {n}"),
        )
        .expect("the DB-seeded id and name always pass the builders"),
    )
}

/// Every `.bak` file anywhere under the data root's `backups/` tree.
fn every_copy(data_dir: &Path) -> Vec<PathBuf> {
    fn walk(folder: &Path, out: &mut Vec<PathBuf>) {
        let entries = match fs::read_dir(folder) {
            Ok(entries) => entries,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|extension| extension == "bak") {
                out.push(path);
            }
        }
    }
    let mut copies = Vec::new();
    walk(&data_dir.join("backups"), &mut copies);
    copies.sort();
    copies
}

/// The run's journal entries, newest first, filtered to the run —
/// the assertion-side read over the real repository (the phase-4
/// suite's `journal_of` shape).
fn journal_of(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> Vec<eunomia_store::action_log::LogRecord> {
    let database = database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::action_log::recent(tx, 100).map_err(|error| {
            crate::db::sqlite_error_to_app_error(match error {
                eunomia_store::storage::StorageError::Sql(sql) => sql,
                other => rusqlite::Error::InvalidParameterName(other.to_string()),
            })
        })
    }))
    .expect("reading the journal must work")
    .into_iter()
    .filter(|record| record.sync_run_id.as_deref() == Some(run_id.as_str()))
    .collect()
}

// ---- the success path -------------------------------------------------

#[test]
fn ready_projects_with_files_get_verified_copies_and_ok_records() {
    let (temp, app, repos) = phase2_app();
    let (first, first_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (second, second_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::C,
        BaseName::ClaudeMd,
    );
    seed_assigned_instruction(&app, &first, "Be brief.");
    seed_assigned_instruction(&app, &second, "Also be kind.");
    let first_target = first_repo.join("AGENTS.md");
    let second_target = second_repo.join("CLAUDE.project.md");
    fs::write(&first_target, b"abc").expect("writing the fixture must work");
    fs::write(&second_target, b"abc").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    run_phase2(&app, &phase1, temp.path()).expect("phase 2 must succeed");

    // The files: builder-spelled §5.5 names under the project
    // folders — the fixed instant's stamp and the digest's hash8,
    // pinned as literals (never derived from the module's helpers).
    let first_name = "AGENTS.md.20261121T103000123Z.ba7816bf.bak";
    let second_name = "CLAUDE.project.md.20261121T103000123Z.ba7816bf.bak";
    let first_copy = project_backup_folder(temp.path(), &first, 1).join(first_name);
    let second_copy = project_backup_folder(temp.path(), &second, 2).join(second_name);
    assert_eq!(
        every_copy(temp.path()),
        vec![first_copy.clone(), second_copy.clone()],
        "exactly the two copies exist, under their builder-spelled names"
    );
    assert_eq!(
        fs::read(&first_copy).expect("reading the copy must work"),
        b"abc",
        "the copy holds the source's bytes"
    );

    // The records: one `ok` row per copy, in the eligible projects'
    // sort_order — resolved source path, the FIPS-oracle digest and
    // size, the run's one created_at stamp (the run's backup record
    // lives in the committed rows).
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 2, "one record per copy");
    let first_source = eunomia_fs::paths::canonicalize(&first_target)
        .expect("the fixture target must canonicalize");
    assert_eq!(records[0].project_id, first);
    assert_eq!(
        records[0].source_path,
        first_source.to_str().expect("the canonical path is UTF-8"),
        "source_path is the resolved spelling (D-122's contract)"
    );
    assert_eq!(records[0].sha256, ABC_DIGEST);
    assert_eq!(records[0].size_bytes, 3);
    assert_eq!(records[0].status, "ok");
    assert_eq!(records[0].created_at, CREATED_AT);
    assert!(records[0].backup_path.ends_with(first_name));
    // The second record's own facts, pinned like the first's — the
    // deleted outcome loop covered BOTH rows' digest and size.
    assert_eq!(records[1].project_id, second);
    assert_eq!(records[1].sha256, ABC_DIGEST);
    assert_eq!(records[1].size_bytes, 3);
    assert!(records[1].backup_path.ends_with(second_name));
    assert_eq!(records[1].status, "ok");

    // The run and its rows: still phase 1's shape — phase 2 writes
    // no verdict of its own on success.
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running
    );
    for row in run_rows_of(&app, &phase1.run_id) {
        assert_eq!(row.status, SyncRunProjectStatus::NotStarted);
    }

    // "No target file is touched" — the sources are verbatim.
    assert_eq!(
        fs::read(&first_target).expect("reading the target back must work"),
        b"abc"
    );
    assert_eq!(
        fs::read(&second_target).expect("reading the target back must work"),
        b"abc"
    );

    // The journal (LOG-001…004's "backup creation", T-124/D-223): one
    // `backup.created` entry per CREATED copy, riding the records'
    // own transaction — the entity is the backup record itself
    // (its UUIDv7 id), the entry's project column names the
    // project, and `Details::File` carries the copy's on-disk path
    // (D-119's BackupCreated convention). Beside them, phase 0's
    // `sync.run_started` bracket opener (the newest-first order:
    // started first, then the two creations in sort_order).
    let journal = journal_of(&app, &phase1.run_id);
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action,
                record.level,
                record.result,
                record.project_id.as_deref()
            ))
            .collect::<Vec<_>>(),
        vec![
            (
                eunomia_store::action_log::Action::BackupCreated,
                eunomia_store::action_log::Level::Info,
                eunomia_store::action_log::Outcome::Ok,
                Some(second.as_str())
            ),
            (
                eunomia_store::action_log::Action::BackupCreated,
                eunomia_store::action_log::Level::Info,
                eunomia_store::action_log::Outcome::Ok,
                Some(first.as_str())
            ),
            (
                eunomia_store::action_log::Action::SyncRunStarted,
                eunomia_store::action_log::Level::Info,
                eunomia_store::action_log::Outcome::Ok,
                None
            ),
        ],
        "the run's journal: the start bracket plus one entry per copy"
    );
    // The entities name the backup records, and `Details::File`
    // carries each copy's on-disk path — the absolute fact, parallel
    // to the target-file entries' paths. Pairing by the project
    // column (the newest-first journal order is the reverse of the
    // records' insert order). The expected paths here are built the
    // way the OS spells them (per-component joins), and that is the
    // contract: the journal's path is the copy's NATIVE spelling —
    // CI run 46046771869 failed this very assert on the Windows leg
    // when the fs layer built the path from the §5.5 layout string
    // in one `join` (`backups/<dir>/<file>` kept its forward
    // slashes after the native prefix); `eunomia-fs`'s backup.rs
    // now pushes component by component, and this assert — plus the
    // fs layer's own spelling pin — keeps it that way.
    let records = records_of(&app, &phase1.run_id);
    let copies_by_project = [
        (first.as_str(), &first_copy),
        (second.as_str(), &second_copy),
    ];
    for entry in journal.iter().take(2) {
        // LOG-005's pin (round-2's finding): a creation is the
        // Activity window's own data — `user`, never `diagnostic`.
        assert_eq!(
            entry.visibility,
            eunomia_store::action_log::Visibility::User
        );
        let project_id = entry
            .project_id
            .as_deref()
            .expect("the entry names its project");
        let record = records
            .iter()
            .find(|record| record.project_id == project_id)
            .expect("the record of the entry's project exists");
        assert_eq!(
            entry.entity,
            Some((
                eunomia_store::action_log::EntityType::Backup,
                record.id.clone()
            )),
            "the entity is the backup record the entry rode with"
        );
        let details = entry.details.as_ref().expect("the entry carries the path");
        let copy_path = copies_by_project
            .iter()
            .find(|(id, _)| *id == project_id)
            .expect("the project's copy path is known")
            .1;
        assert_eq!(
            details
                .get("path")
                .and_then(serde_json::Value::as_str)
                .expect("the path is a string"),
            copy_path.display().to_string(),
            "Details::File carries the copy's on-disk path"
        );
    }
}

#[test]
fn a_source_matching_the_last_copy_dedups_into_the_existing_record() {
    // BKP-010's dedup, end to end: the store holds the pair's checked
    // copy with the same digest the fs operation will compute, so no
    // second file appears and this run's record POINTS AT the
    // existing copy's path ("the record points to the existing one").
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    fs::write(&target, b"abc").expect("writing the fixture must work");
    let resolved =
        eunomia_fs::paths::canonicalize(&target).expect("the fixture target must canonicalize");
    let source_path = resolved
        .to_str()
        .expect("the canonical path is UTF-8")
        .to_owned();

    // The pair's existing checked copy: a real file under a
    // builder-spelled name and its `ok` record, seeded through the
    // store's own writer (the go-live history shape). The record
    // references an earlier run row, created through the repository
    // the way phase 0 would have.
    let run_before = {
        let database = database_of(&app);
        let seed_source = source_path.clone();
        let seed_project = project.clone();
        tauri::async_runtime::block_on(database.run(move |tx| {
            eunomia_store::sync_runs::create_running(
                tx,
                "2026-11-20T09:00:00.000Z",
                &[eunomia_store::sync_runs::NewSyncRunProject {
                    project_id: &seed_project,
                    target_path: &seed_source,
                    build_hash: &"b".repeat(64),
                }],
            )
            .map_err(sync_runs_app_error_for_tests)
        }))
        .expect("seeding the earlier run must work")
        .id
    };
    let earlier_time = BackupTime {
        time: MarkerTime {
            year: 2026,
            month: 11,
            day: 20,
            hour: 9,
            minute: 0,
            second: 0,
        },
        millisecond: 0,
    };
    let earlier_path = backup_relative_path(
        &ProjectId::new(project.clone()),
        "Project 1",
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        earlier_time,
        ABC_DIGEST,
    )
    .expect("the builder accepts the fixture inputs");
    let earlier_copy = temp.path().join(&earlier_path);
    fs::create_dir_all(
        earlier_copy
            .parent()
            .expect("the builder's layout always has a parent"),
    )
    .expect("the earlier copy's folder must be creatable");
    fs::write(&earlier_copy, b"abc").expect("writing the earlier copy must work");
    let database = database_of(&app);
    let seed_input = (
        run_before.clone(),
        project.clone(),
        source_path.clone(),
        earlier_path.clone(),
    );
    tauri::async_runtime::block_on(database.run(move |tx| {
        insert_record(
            tx,
            &NewBackupRecord {
                project_id: &seed_input.1,
                sync_run_id: Some(&seed_input.0),
                source_path: &seed_input.2,
                backup_path: &seed_input.3,
                size_bytes: 3,
                sha256_hex: ABC_DIGEST,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-20T09:00:00.000Z",
            },
        )
        .map_err(|error| {
            let mut app_error = AppError::new(ErrorCode::DbLocked);
            app_error.details = Some(ErrorDetails {
                os_code: None,
                os_kind: Some("SeedRecord".to_owned()),
                os_message: Some(bounded_os_message(&error.to_string())),
            });
            app_error
        })
    }))
    .expect("seeding the earlier record must work");

    let phase1 = preflight_ok(&app);
    run_phase2(&app, &phase1, temp.path()).expect("phase 2 must succeed");

    // No second file: the tree holds exactly the earlier copy.
    assert_eq!(
        every_copy(temp.path()),
        vec![earlier_copy.clone()],
        "an identical file does not multiply copies"
    );
    // No new record: the UNIQUE `backup_path` column keeps one row
    // per copy, and the existing `ok` row already documents it — the
    // phase's run writes no row of its own for a dedup decision (the
    // source's size/digest and the existing copy's path are the
    // existing row's own facts, pinned by the seed and the `b"abc"`
    // fixture, with the digest and path re-read below).
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "a dedup decision writes no record"
    );
    // And no `backup.created` journal entry either (T-124/D-223): no
    // copy was created — the run's journal holds only phase 0's
    // start bracket (the existing row already documents the pair).
    assert_eq!(
        journal_of(&app, &phase1.run_id)
            .iter()
            .map(|record| record.action)
            .collect::<Vec<_>>(),
        vec![eunomia_store::action_log::Action::SyncRunStarted],
        "a dedup decision journals no creation"
    );
    let still_checked = tauri::async_runtime::block_on(database_of(&app).run({
        let project = project.clone();
        let source_path = source_path.clone();
        move |tx| {
            eunomia_store::backup_records::last_checked(tx, &project, &source_path).map_err(
                |error| {
                    let mut app_error = AppError::new(ErrorCode::DbLocked);
                    app_error.details = Some(ErrorDetails {
                        os_code: None,
                        os_kind: Some("LookupRecord".to_owned()),
                        os_message: Some(bounded_os_message(&error.to_string())),
                    });
                    app_error
                },
            )
        }
    }))
    .expect("the dedup lookup must work");
    assert_eq!(
        still_checked.map(|checked| (checked.sha256_hex, checked.backup_path)),
        Some((ABC_DIGEST.to_owned(), earlier_path.clone())),
        "the existing record remains the pair's one row"
    );
    // The target is untouched.
    assert_eq!(
        fs::read(&target).expect("reading the target back must work"),
        b"abc"
    );
}

#[test]
fn a_climbing_corrupt_cell_neither_probes_outside_nor_false_dedups() {
    // D-349's caller-level regression, through the phase's real
    // entry: the dedup probe is the one layout→OS site with no
    // pre-join grammar gate (D-264's census), so a tampered
    // `backup_path` cell — "backups/../../…" — reached the OS as a
    // path resolving OUTSIDE the data directory: an `is_file` probe
    // at an arbitrary location, and a digest match against the
    // escaped file answered `Deduplicated`, suppressing the
    // mandatory backup before phase 3's write (the data-loss half
    // of the P0). The escape is planted for REAL: a file with the
    // source's exact bytes sits exactly where the unvalidated join
    // resolves — one level above the data directory, inside the
    // temp root — and the seeded record's digest matches it, the
    // exact bait a false dedup would take. The helper's typed
    // refusal makes the probe answer "not a dedup target": the
    // digest is dropped and the copy is made for real, inside the
    // data directory's own tree.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    fs::write(&target, b"abc").expect("writing the fixture must work");
    let resolved =
        eunomia_fs::paths::canonicalize(&target).expect("the fixture target must canonicalize");
    let source_path = resolved
        .to_str()
        .expect("the canonical path is UTF-8")
        .to_owned();

    // The data directory is its own subfolder of the temp root, so
    // the climb lands one level above it — outside the data
    // directory, inside the temp root, never in the OS's shared
    // temporary areas. The `backups` tree inside it exists BEFORE
    // the run, the way a real data root with backup history does:
    // the kernel resolves the climb component by component, so a
    // missing `backups` folder would ENOENT the probe before it
    // ever reached the planted file (the falsifiability lesson of
    // this test's first draft — the mutation run caught it).
    let data_dir = temp.path().join("data");
    fs::create_dir_all(data_dir.join("backups"))
        .expect("the data directory's backups root must be creatable");
    let corrupt_cell = "backups/../../escaped.bak";
    fs::write(temp.path().join("escaped.bak"), b"abc")
        .expect("planting the escaped file must work");
    seed_earlier_record(&app, &project, &source_path, corrupt_cell);

    let phase1 = preflight_ok(&app);
    run_phase2(&app, &phase1, &data_dir).expect("phase 2 must succeed");

    // The probe outside the tree never paid off: the data
    // directory's tree holds exactly the fresh copy, at exactly the
    // path the run's record names — and the row stores the fresh
    // copy's digest.
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1, "exactly the fresh copy's record");
    assert_eq!(records[0].sha256, ABC_DIGEST, "the fresh copy's digest");
    assert_eq!(
        every_copy(&data_dir),
        vec![data_dir.join(&records[0].backup_path)],
        "the fresh copy is the tree's only copy, exactly where the row says"
    );
    // The planted file outside the data directory is untouched.
    assert_eq!(
        fs::read(temp.path().join("escaped.bak")).expect("the planted file must stay readable"),
        b"abc",
        "nothing outside the data directory was touched"
    );
    // And the pair's checked copy after the run is the fresh one
    // (the newer `ok` row wins the lookup), never the planted
    // escape.
    let still_checked = tauri::async_runtime::block_on(database_of(&app).run({
        let project = project.clone();
        let source_path = source_path.clone();
        move |tx| {
            eunomia_store::backup_records::last_checked(tx, &project, &source_path).map_err(
                |error| {
                    let mut app_error = AppError::new(ErrorCode::DbLocked);
                    app_error.details = Some(ErrorDetails {
                        os_code: None,
                        os_kind: Some("LookupRecord".to_owned()),
                        os_message: Some(bounded_os_message(&error.to_string())),
                    });
                    app_error
                },
            )
        }
    }))
    .expect("the dedup lookup must work");
    assert_eq!(
        still_checked.map(|checked| (checked.sha256_hex, checked.backup_path)),
        Some((ABC_DIGEST.to_owned(), records[0].backup_path.clone())),
        "the corrupt cell is no longer the pair's answer"
    );
    // The target is untouched.
    assert_eq!(
        fs::read(&target).expect("reading the target back must work"),
        b"abc"
    );
}

// ---- the snapshot-carried facts (T-635/D-624) ---------------------------

#[test]
fn a_project_row_mutated_after_phase1_does_not_rename_the_backup() {
    // T-635/D-624's phase-2 N+1 pin: the backup's §5.5 name is
    // built from phase 1's ready-verdict facts (the snapshot's
    // name/scheme/base name), never from a `projects` re-read.
    // The row is mutated between phase 1 and phase 2 (name,
    // scheme A→B, base name AGENTS.md→CLAUDE.md); under a re-read
    // the copy would land under the mutated slug with a
    // `CLAUDE.md.…` file name. The read-back asserts the mutation
    // really landed, so the pin cannot pass vacuously.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    fs::write(repo.join("AGENTS.md"), b"abc").expect("writing the fixture target must work");

    let phase0 = tauri::async_runtime::block_on(phase0::run(app.handle()))
        .expect("phase 0 must run over the seeded database");
    let phase0::Phase0Outcome {
        guard: _guard,
        run,
        projects,
    } = phase0;
    let phase1 = tauri::async_runtime::block_on(phase1::run(
        &database_of(&app),
        run.id,
        projects,
        || Ok(u64::MAX),
        SystemTime::now(),
    ))
    .expect("phase 1 must pass");

    let mutated_id = project.clone();
    tauri::async_runtime::block_on(database_of(&app).run(move |tx| {
        tx.execute(
            "UPDATE projects SET scheme = 'B', base_name = 'CLAUDE.md', \
             name = 'Mutated Name' WHERE id = ?1",
            rusqlite::params![mutated_id],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("mutating the project row must work");
    let readback_id = project.clone();
    let mutated = tauri::async_runtime::block_on(database_of(&app).run(move |tx| {
        eunomia_store::projects::get(tx, &readback_id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("reading the mutated row must work")
    .expect("the seeded project row must persist");
    assert_eq!(mutated.name, "Mutated Name");
    assert_eq!(mutated.scheme, eunomia_store::settings::Scheme::B);
    assert_eq!(mutated.base_name, BaseName::ClaudeMd);

    run_phase2(&app, &phase1, temp.path()).expect("phase 2 must succeed");

    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1, "one copy made");
    let snapshot_dir = backup_dir_name(&ProjectId::new(project.clone()), "Project 1")
        .expect("the snapshot name passes the builders");
    let mutated_dir = backup_dir_name(&ProjectId::new(project.clone()), "Mutated Name")
        .expect("the mutated name passes the builders");
    assert_ne!(snapshot_dir, mutated_dir, "the two slugs really differ");
    assert!(
        records[0].backup_path.contains(&snapshot_dir),
        "the copy lands under the SNAPSHOT name's folder, got {}",
        records[0].backup_path
    );
    assert!(
        !records[0].backup_path.contains(&mutated_dir),
        "the mutated name never enters the backup path, got {}",
        records[0].backup_path
    );
    assert!(
        records[0]
            .backup_path
            .ends_with("AGENTS.md.20261121T103000123Z.ba7816bf.bak"),
        "the snapshot scheme/base name spell the file name, got {}",
        records[0].backup_path
    );
}

// ---- the abort path (§9.4 phase 2 step 2) -----------------------------

/// Seeds the pair's earlier checked-copy RECORD through the store's
/// own writer (the go-live history shape), referencing an earlier
/// run row. Returns the earlier run's id.
fn seed_earlier_record(
    app: &tauri::App<tauri::test::MockRuntime>,
    project_id: &str,
    source_path: &str,
    earlier_path: &str,
) -> String {
    let database = database_of(app);
    let seed_input = (
        project_id.to_owned(),
        source_path.to_owned(),
        earlier_path.to_owned(),
    );
    tauri::async_runtime::block_on(database.run(move |tx| {
        let run = eunomia_store::sync_runs::create_running(
            tx,
            "2026-11-20T09:00:00.000Z",
            &[eunomia_store::sync_runs::NewSyncRunProject {
                project_id: &seed_input.0,
                target_path: &seed_input.1,
                build_hash: &"b".repeat(64),
            }],
        )
        .map_err(sync_runs_app_error_for_tests)?;
        insert_record(
            tx,
            &NewBackupRecord {
                project_id: &seed_input.0,
                sync_run_id: Some(&run.id),
                source_path: &seed_input.1,
                backup_path: &seed_input.2,
                size_bytes: 3,
                sha256_hex: ABC_DIGEST,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-20T09:00:00.000Z",
            },
        )
        .map_err(|error| {
            let mut app_error = AppError::new(ErrorCode::DbLocked);
            app_error.details = Some(ErrorDetails {
                os_code: None,
                os_kind: Some("SeedRecord".to_owned()),
                os_message: Some(bounded_os_message(&error.to_string())),
            });
            app_error
        })?;
        Ok(run.id)
    }))
    .expect("seeding the earlier record must work")
}

#[test]
fn a_copy_error_aborts_the_run_sweeps_the_copies_and_resets_the_rows() {
    // The card's criterion: a simulated copy error changes no file,
    // aborts the run with E_BACKUP_FAILED, and the envelope carries
    // every BKP-009/005 field. The fixture is the full verdict mix —
    // a healthy copy that must be swept, the failing project, a
    // `skipped` one (unavailable) and an `unchanged` one — so the
    // reset rule ("not_started except skipped") is pinned by the rows
    // themselves.
    let (temp, app, repos) = phase2_app();
    let (healthy, healthy_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (failing, failing_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (gone, _gone_repo) = seed_repo_project(
        &app,
        &repos,
        3,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (same, same_repo) = seed_repo_project(
        &app,
        &repos,
        4,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &healthy, "Be brief.");
    seed_assigned_instruction(&app, &failing, "Be terse.");
    seed_assigned_instruction(&app, &gone, "Be gone.");
    seed_assigned_instruction(&app, &same, "Be same.");
    let healthy_target = healthy_repo.join("AGENTS.md");
    let failing_target = failing_repo.join("AGENTS.md");
    let same_target = same_repo.join("AGENTS.md");
    fs::write(&healthy_target, b"old healthy bytes").expect("writing the fixture must work");
    fs::write(&failing_target, b"old failing bytes").expect("writing the fixture must work");
    fs::write(&same_target, old_sync_file("Be same.")).expect("writing the fixture must work");
    fs::remove_dir_all(repos.join("repo-3")).expect("removing the folder must work");

    let phase1 = preflight_ok(&app);
    // The verdict mix, asserted before the abort rewrites the rows.
    let rows_before = run_rows_of(&app, &phase1.run_id);
    assert_eq!(rows_before[0].status, SyncRunProjectStatus::NotStarted);
    assert_eq!(rows_before[1].status, SyncRunProjectStatus::NotStarted);
    assert_eq!(rows_before[2].status, SyncRunProjectStatus::Skipped);
    assert_eq!(rows_before[3].status, SyncRunProjectStatus::Unchanged);

    // The injection: the SECOND eligible copy (the failing project's)
    // answers with the typed write-path error (T-F1's shape).
    let failing_source = eunomia_fs::paths::canonicalize(&failing_target)
        .expect("the fixture target must canonicalize");
    let injection = injected_backup(
        2,
        BackupError::CopyFailed {
            path: PathBuf::from("/data/backups/failing/x.bak"),
            source: std::io::Error::from_raw_os_error(28),
            cleanup: None,
        },
        None,
    );
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        fixed_abort_now,
    ))
    .expect_err("the copy error must abort the run");

    // The envelope: E_BACKUP_FAILED with EVERY BKP-005 field. The
    // user-visible half is `params` (UI-011's "Where" row), the
    // diagnostic half is `details`' composed line.
    assert_eq!(refusal.code, ErrorCode::BackupFailed);
    assert_eq!(
        refusal.params.get("project").map(String::as_str),
        Some("Project 2"),
        "the project param feeds the UI's Where row"
    );
    assert_eq!(
        refusal.params.get("path").map(String::as_str),
        Some(
            failing_source
                .to_str()
                .expect("the canonical path is UTF-8")
        ),
        "the path param feeds the UI's Where row"
    );
    let details = refusal.details.expect("the envelope carries details");
    assert_eq!(details.os_code, Some(28), "the OS code (errno 28)");
    assert_eq!(
        details.os_kind.as_deref(),
        Some("CopyFailed"),
        "the error type"
    );
    let message = details.os_message.expect("the BKP-005 message");
    let failing_folder = project_backup_folder(temp.path(), &failing, 2);
    for field in [
        ("project name", "Project 2".to_owned()),
        ("source path", failing_source.display().to_string()),
        ("backups folder", failing_folder.display().to_string()),
        ("cause", "cannot write the backup copy".to_owned()),
        ("recommendation", "run the sync again".to_owned()),
    ] {
        assert!(
            message.contains(&field.1),
            "the message must carry the {} ({:?}); message: {message}",
            field.0,
            field.1
        );
    }

    // This run's copies are deleted — the healthy project's real copy
    // is gone from disk, and its record is the `discarded` history.
    assert!(
        every_copy(temp.path()).is_empty(),
        "the copies of this run are deleted"
    );
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1, "only the made copy gets a record");
    assert_eq!(records[0].project_id, healthy);
    assert_eq!(records[0].status, "discarded");

    // The run row: aborted with the §10 literal and the abort's own
    // stamp — the clock seam's answer (T-325), never the backup
    // instant the records carry.
    let run = run_row_of(&app, &phase1.run_id);
    assert_eq!(run.status, SyncRunStatus::Aborted);
    assert_eq!(run.error_code.as_deref(), Some("E_BACKUP_FAILED"));
    assert_eq!(run.finished_at.as_deref(), Some(ABORTED_AT));
    assert!(
        run.details
            .as_deref()
            .is_some_and(|details| details.contains(&failing)),
        "the row's class-only details carry the failing project's id: {:?}",
        run.details
    );
    // The SEC-008 split: the stored row carries the id and the OS
    // facts, never the project NAME (that rides the envelope).
    assert!(
        !run.details
            .as_deref()
            .is_some_and(|details| details.contains("Project 2")),
        "the run row's details must not carry the project name: {:?}",
        run.details
    );
    // Every deletion succeeded on this path — the refused-deletion
    // count appears only when a copy survived the sweep.
    assert!(
        !run.details
            .as_deref()
            .is_some_and(|details| details.contains("could not be deleted")),
        "a fully swept run carries no refusal note: {:?}",
        run.details
    );

    // The rows: every verdict except `skipped` is back to
    // `not_started` — the `unchanged` verdict included.
    let rows = run_rows_of(&app, &phase1.run_id);
    assert_eq!(rows[0].status, SyncRunProjectStatus::NotStarted);
    assert_eq!(rows[1].status, SyncRunProjectStatus::NotStarted);
    assert_eq!(
        rows[2].status,
        SyncRunProjectStatus::Skipped,
        "the skipped verdict survives (§9.4's except-skipped)"
    );
    assert_eq!(rows[3].status, SyncRunProjectStatus::NotStarted);

    // S10's cancel entry (T-124/D-223): the abort transaction writes
    // the `sync.run_aborted` journal entry — error/error, the
    // sync_run entity, the FAILING project's id in the project
    // column (§10's "project"), and `Details::Failure` carrying
    // §10's complete field list: the code, the path (the failing
    // copy's source), and the OS code (errno 28). NO creation
    // entries: this run's copies were deleted before any record
    // committed, and an entry claiming a created backup for a
    // born-deleted copy would lie (the `discarded` record row is
    // the DB's history of the sweep).
    let journal = journal_of(&app, &phase1.run_id);
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action,
                record.level,
                record.result,
                record.project_id.as_deref()
            ))
            .collect::<Vec<_>>(),
        vec![
            (
                eunomia_store::action_log::Action::SyncRunAborted,
                eunomia_store::action_log::Level::Error,
                eunomia_store::action_log::Outcome::Error,
                Some(failing.as_str())
            ),
            (
                eunomia_store::action_log::Action::SyncRunStarted,
                eunomia_store::action_log::Level::Info,
                eunomia_store::action_log::Outcome::Ok,
                None
            ),
        ],
        "the aborted run's journal: the start bracket and the cancel entry, nothing else"
    );
    assert_eq!(
        journal[0].entity,
        Some((
            eunomia_store::action_log::EntityType::SyncRun,
            phase1.run_id.clone()
        ))
    );
    assert_eq!(
        journal[0].details,
        Some(serde_json::json!({
            "code": "E_BACKUP_FAILED",
            "path": failing_source.display().to_string(),
            "os_code": 28
        })),
        "§10's field list: code, path, OS code"
    );
    // LOG-005's pin (round-2's finding): the cancel entry is the
    // Activity window's own data — `user`, never `diagnostic`.
    assert_eq!(
        journal[0].visibility,
        eunomia_store::action_log::Visibility::User
    );

    // OUT-020: the last-sync facts of every project stay untouched,
    // and no target byte moved.
    for (project, target, bytes) in [
        (&healthy, &healthy_target, b"old healthy bytes".as_slice()),
        (&failing, &failing_target, b"old failing bytes".as_slice()),
        (&same, &same_target, old_sync_file("Be same.").as_bytes()),
    ] {
        assert_eq!(
            fs::read(target).expect("reading the target back must work"),
            bytes,
            "no target file is touched"
        );
        let stored = tauri::async_runtime::block_on(database_of(&app).run({
            let project = project.clone();
            move |tx| {
                let row = tx
                    .query_row(
                        "SELECT last_synced_at, last_synced_hash FROM projects WHERE id = ?1",
                        [&project],
                        |row| {
                            Ok((
                                row.get::<_, Option<String>>(0)?,
                                row.get::<_, Option<String>>(1)?,
                            ))
                        },
                    )
                    .map_err(crate::db::sqlite_error_to_app_error)?;
                Ok(row)
            }
        }))
        .expect("reading the project's sync facts must work");
        assert_eq!(
            stored,
            (None, None),
            "the last sync of every project stays unchanged"
        );
    }
}

#[test]
fn a_refused_creation_journal_insert_rolls_the_records_back_and_sweeps_the_copies() {
    // The D-194 one-transaction proof for the creation entries
    // (T-124/D-223): the `backup.created` insert rides Step D's
    // records transaction, so a refused insert (the
    // reject-every-journal-entry trigger, the assignments suite's
    // proof shape) leaves NO record row, and the orphan sweep deletes
    // the copies a rolled-back transaction must not leave
    // unreferenced (the D-091 posture). Phase 0's start bracket is
    // the only journal row the run keeps, and the run row stays
    // `running` — the crash-recovery rule's case.
    let (temp, app, repos) = phase2_app();
    let (first, first_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (second, second_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::C,
        BaseName::ClaudeMd,
    );
    seed_assigned_instruction(&app, &first, "Be brief.");
    seed_assigned_instruction(&app, &second, "Also be kind.");
    fs::write(first_repo.join("AGENTS.md"), b"abc").expect("writing the fixture must work");
    fs::write(second_repo.join("CLAUDE.project.md"), b"abc")
        .expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    // The trigger is planted AFTER phases 0/1 (their transactions are
    // done and committed); it rejects every action_log insert.
    let database = database_of(&app);
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute(
            "CREATE TRIGGER reject_creation_journal BEFORE INSERT ON action_log
             BEGIN SELECT RAISE(ABORT, 'test: reject the creation entries'); END;",
            [],
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("planting the rejection trigger must work");

    let error = run_phase2(&app, &phase1, temp.path())
        .expect_err("a refused journal insert must fail the records transaction");
    // RAISE(ABORT) → SQLITE_CONSTRAINT → the shared base classifier's
    // E_VALIDATION (the phase-0 proof's classification).
    assert_eq!(error.code, ErrorCode::Validation);

    // No record survived the rollback, and the sweep removed the
    // copies (no orphaned bytes behind a refused transaction).
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "no backup record survived the refused journal insert"
    );
    assert!(
        every_copy(temp.path()).is_empty(),
        "the orphan sweep removed the copies the rolled-back records left"
    );
    // The run's journal holds exactly phase 0's bracket, and the run
    // row stays `running` — the honest crash-window posture.
    assert_eq!(
        journal_of(&app, &phase1.run_id)
            .iter()
            .map(|record| record.action)
            .collect::<Vec<_>>(),
        vec![eunomia_store::action_log::Action::SyncRunStarted],
        "no creation entry survived the refused insert"
    );
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running,
        "the run row stays running (the crash-recovery rule's case)"
    );
}

#[test]
fn a_refused_cancel_entry_rolls_the_whole_abort_verdict_back() {
    // The D-194 one-transaction proof for the abort path (T-124/D-223,
    // reading 3's own words: "the aborted row, the discarded history
    // and the journal claim commit or vanish as one set"): a refused
    // cancel entry rolls the aborted row, the discarded records and
    // the per-project reset back with it — the run row stays
    // `running`, the records never landed, and the phase's answer is
    // the insert's refusal (not the E_BACKUP_FAILED envelope, whose
    // row never committed).
    let (temp, app, repos) = phase2_app();
    let (healthy, healthy_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (failing, failing_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &healthy, "Be brief.");
    seed_assigned_instruction(&app, &failing, "Be terse.");
    let healthy_target = healthy_repo.join("AGENTS.md");
    let failing_target = failing_repo.join("AGENTS.md");
    fs::write(&healthy_target, b"old healthy bytes").expect("writing the fixture must work");
    fs::write(&failing_target, b"old failing bytes").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    // The trigger is planted after phases 0/1; the copies are made on
    // the blocking pool (the trigger cannot touch them), and the
    // abort transaction's journal insert is what it refuses.
    let database = database_of(&app);
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute(
            "CREATE TRIGGER reject_cancel_journal BEFORE INSERT ON action_log
             BEGIN SELECT RAISE(ABORT, 'test: reject the cancel entry'); END;",
            [],
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("planting the rejection trigger must work");

    // The injection: the SECOND eligible copy fails (the failing
    // project's), so the healthy copy was already made — the debris
    // the sweep must still remove.
    let injection = injected_backup(
        2,
        BackupError::CopyFailed {
            path: PathBuf::from("/data/backups/failing/x.bak"),
            source: std::io::Error::from_raw_os_error(28),
            cleanup: None,
        },
        None,
    );
    let error = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        fixed_abort_now,
    ))
    .expect_err("a refused cancel entry must fail the abort transaction");

    // The refusal is the INSERT's (E_VALIDATION), not the backup
    // envelope: the aborted row the envelope describes never
    // committed — the one-transaction rule working in reverse.
    assert_eq!(
        error.code,
        ErrorCode::Validation,
        "the journal insert's refusal is the answer, not the uncommitted envelope"
    );
    // The whole verdict vanished: no discarded history, the run row
    // still `running`, the journal exactly phase 0's bracket.
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "no discarded record survived the refused cancel entry"
    );
    assert!(
        every_copy(temp.path()).is_empty(),
        "the sweep still removed this run's copies"
    );
    assert_eq!(
        journal_of(&app, &phase1.run_id)
            .iter()
            .map(|record| record.action)
            .collect::<Vec<_>>(),
        vec![eunomia_store::action_log::Action::SyncRunStarted],
        "no cancel entry survived the refused insert"
    );
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running,
        "the run row stays running — the abort vanished with its journal claim"
    );
}

#[test]
fn an_abort_after_a_measurable_pause_stamps_finished_at_after_created_at() {
    // T-325's criterion, over the clock seam: the aborted run's
    // `finished_at` is the ABORT's instant. The clock models a slow
    // backup and has one answer per moment of the abort, keyed on what
    // the phase itself has done by then: the backup instant until the
    // failing copy has answered; the failure's instant while the swept
    // copy is still on disk (the copy pass is over, the sweep has not
    // run); the after-sweep instant once the sweep deleted it. The
    // phase must read the LAST one — after the sweep, right before the
    // verdict transaction, the documented read point — so the copy
    // pass's time AND the sweep's land inside the run's duration. A
    // phase that read its clock at its entry, at the failure, or that
    // stamped the backup instant, records the pause as zero or short.
    let (temp, app, repos) = phase2_app();
    let (healthy, healthy_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (failing, failing_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &healthy, "Be brief.");
    seed_assigned_instruction(&app, &failing, "Be terse.");
    fs::write(healthy_repo.join("AGENTS.md"), b"abc").expect("writing the fixture must work");
    fs::write(failing_repo.join("AGENTS.md"), b"old failing bytes")
        .expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    // The clock's first state is the failing copy's own answer: the
    // flag flips right before the injector refuses (the blocking pool),
    // and the phase reads the clock after that join. Its other two
    // states are the swept copy's presence on disk — the deletion is
    // joined before the read point too, so neither state can race.
    let failed = Arc::new(AtomicBool::new(false));
    let hook_flag = Arc::clone(&failed);
    let injection = injected_backup(
        2,
        BackupError::CopyFailed {
            path: PathBuf::from("/data/backups/failing/x.bak"),
            source: std::io::Error::from_raw_os_error(28),
            cleanup: None,
        },
        Some(Box::new(move || {
            hook_flag.store(true, Ordering::Release);
        })),
    );
    let swept_copy = project_backup_folder(temp.path(), &healthy, 1).join(SWEPT_COPY_NAME);
    let clock_path = swept_copy.clone();
    let clock_flag = Arc::clone(&failed);
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        move || {
            if !clock_flag.load(Ordering::Acquire) {
                fixed_now()
            } else if clock_path.exists() {
                failed_now()
            } else {
                fixed_abort_now()
            }
        },
    ))
    .expect_err("the copy error must abort the run");
    assert_eq!(refusal.code, ErrorCode::BackupFailed);
    assert!(
        failed.load(Ordering::Acquire),
        "the fixture's precondition: the failing copy answered"
    );

    // The run row: aborted, and its `finished_at` is later than the
    // records' `created_at` — the card's criterion, compared as
    // instants.
    let run = run_row_of(&app, &phase1.run_id);
    assert_eq!(run.status, SyncRunStatus::Aborted);
    let finished_at = run
        .finished_at
        .as_deref()
        .unwrap_or_else(|| panic!("an aborted run is finished, got {run:?}"));
    assert!(
        instant_of(finished_at) > instant_of(CREATED_AT),
        "T-325: an abort after a measurable pause writes finished_at later than \
         created_at, got {finished_at} against {CREATED_AT}"
    );
    // And it is exactly the clock's answer AFTER the sweep — a
    // literal, never a helper of the module under test. The failure's
    // own instant is what a read BEFORE the sweep would stamp.
    assert_eq!(
        run.finished_at.as_deref(),
        Some(ABORTED_AT),
        "the stamp is the abort clock's answer after the sweep (a read at the \
         failure would stamp {FAILED_AT})"
    );

    // D-061 is untouched: the abort stamp is a SECOND instant of the
    // run. The swept copy's `discarded` record still carries the
    // backup instant — its `created_at` and the copy name's BKP-001
    // stamp agree, and neither moved to the abort's. The record is
    // also the proof the copy existed to be swept (the clock's middle
    // state was reachable).
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1, "only the made copy gets a record");
    assert_eq!(records[0].project_id, healthy);
    assert_eq!(records[0].status, "discarded");
    assert_eq!(records[0].created_at, CREATED_AT);
    assert!(
        records[0].backup_path.ends_with(SWEPT_COPY_NAME),
        "the copy name keeps the backup instant's stamp: {:?}",
        records[0].backup_path
    );
    assert!(
        !swept_copy.exists(),
        "the sweep deleted the copy before the row went terminal"
    );
}

#[test]
fn the_seam_is_consulted_and_its_answer_stored_even_over_the_real_clock() {
    // T-325's surviving half, reworded for the T-346 shape: the entry
    // takes the abort clock as a parameter, and production passes the
    // command's own seam (D-197) — this test drives the entry with the
    // real clock the way the command's default does, and the row must
    // carry an instant read between this test's own two readings of
    // the clock (compared at the DB-002 millisecond, since the stamp
    // truncates — no sleep is involved), and NOT the injected backup
    // instant, which is deliberately set far in the past so the
    // ordering cannot depend on the day the suite runs.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    fs::write(repo.join("AGENTS.md"), b"abc").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    let injection = injected_backup(
        1,
        BackupError::CopyFailed {
            path: PathBuf::from("/data/backups/p/x.bak"),
            source: std::io::Error::from_raw_os_error(28),
            cleanup: None,
        },
        None,
    );
    let backup_instant: jiff::Timestamp = "2000-01-01T00:00:00.000Z"
        .parse()
        .expect("the fixed instant must parse");

    let before = jiff::Timestamp::now();
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        backup_instant,
        jiff::Timestamp::now,
    ))
    .expect_err("the copy error must abort the run");
    let after = jiff::Timestamp::now();

    assert_eq!(refusal.code, ErrorCode::BackupFailed);
    let run = run_row_of(&app, &phase1.run_id);
    assert_eq!(run.status, SyncRunStatus::Aborted);
    let finished_at = run
        .finished_at
        .as_deref()
        .expect("an aborted run is finished");
    assert_eq!(
        finished_at.len(),
        24,
        "the DB-002 shape, got {finished_at:?}"
    );
    let finished = instant_of(finished_at);
    assert!(
        before.as_millisecond() <= finished.as_millisecond()
            && finished.as_millisecond() <= after.as_millisecond(),
        "the production abort stamp is read inside the run: got {finished_at} \
         for a run between {before} and {after}"
    );
    assert!(
        finished > backup_instant,
        "the card's criterion on the production path: finished_at is later \
         than the backup instant, got {finished_at}"
    );
}

#[test]
fn a_size_or_digest_mismatch_aborts_the_run_the_same_way() {
    // BKP-010's check failures are §10's E_BACKUP_FAILED row too: a
    // size mismatch and a digest mismatch (the substituted damaged
    // copy's shape) each abort the run. The physical removal of the
    // corrupt copy is the fs operation's own contract (its suite
    // pins it); the phase's half is the verdict — run aborted, rows
    // reset, no records for a copy that never counted as created,
    // target verbatim.
    for (label, mismatch) in [
        ("size", VerifyMismatch::Size { actual_size: 999 }),
        (
            "digest",
            VerifyMismatch::Digest {
                actual_size: 3,
                actual_sha256_hex: "ff".repeat(64),
            },
        ),
    ] {
        let (temp, app, repos) = phase2_app();
        let (project, repo) = seed_repo_project(
            &app,
            &repos,
            1,
            eunomia_store::settings::Scheme::A,
            BaseName::AgentsMd,
        );
        seed_assigned_instruction(&app, &project, "Be brief.");
        let target = repo.join("AGENTS.md");
        fs::write(&target, b"abc").expect("writing the fixture must work");

        let phase1 = preflight_ok(&app);
        let injection = injected_backup(
            1,
            BackupError::VerifyFailed(VerifyFailed {
                path: PathBuf::from("/data/backups/p/x.bak"),
                expected_size: 3,
                expected_sha256_hex: ABC_DIGEST.to_owned(),
                mismatch,
                cleanup: None,
            }),
            None,
        );
        let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
            &database_of(&app),
            &phase1,
            temp.path(),
            injection,
            fixed_now(),
            jiff::Timestamp::now,
        ))
        .expect_err(&format!("the {label} mismatch must abort the run"));

        assert_eq!(refusal.code, ErrorCode::BackupFailed, "the {label} case");
        let details = refusal.details.expect("the envelope carries details");
        assert_eq!(details.os_kind.as_deref(), Some("VerifyFailed"));
        assert!(
            details.os_message.as_deref().is_some_and(
                |message| message.contains("Project 1") && message.contains("failed the check")
            ),
            "the {label} message names the project and the cause"
        );
        let run = run_row_of(&app, &phase1.run_id);
        assert_eq!(run.status, SyncRunStatus::Aborted, "the {label} case");
        assert_eq!(run.error_code.as_deref(), Some("E_BACKUP_FAILED"));
        assert!(
            records_of(&app, &phase1.run_id).is_empty(),
            "a copy that failed the check never gets a record ({label})"
        );
        assert_eq!(
            run_rows_of(&app, &phase1.run_id)[0].status,
            SyncRunProjectStatus::NotStarted
        );
        assert_eq!(
            fs::read(&target).expect("reading the target back must work"),
            b"abc",
            "no target file is touched ({label})"
        );
    }
}

#[cfg(unix)]
#[test]
fn a_deletion_the_filesystem_refuses_keeps_the_records_honest() {
    // The never-lying-mark rule: a copy whose file cannot be deleted
    // (the fixture turns the project's backup folder read-only before
    // the failing answer) keeps its `ok` record over the LIVE file —
    // `discarded` asserts the file is gone, and D-122's prune ruling
    // is the precedent. Root cannot stage this (mode bits are not
    // enforced), so the test skips loudly there (the house pattern).
    let (temp, app, repos) = phase2_app();
    let (healthy, healthy_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (failing, failing_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &healthy, "Be brief.");
    seed_assigned_instruction(&app, &failing, "Be terse.");
    fs::write(healthy_repo.join("AGENTS.md"), b"old healthy bytes")
        .expect("writing the fixture must work");
    fs::write(failing_repo.join("AGENTS.md"), b"old failing bytes")
        .expect("writing the fixture must work");
    let healthy_folder = project_backup_folder(temp.path(), &healthy, 1);
    // The fixture's owner uid is this process's (it created the temp
    // root): uid 0 means the tests run as root, where mode bits are
    // not enforced — the precondition cannot be staged, and the test
    // skips loudly instead of passing vacuously (the house pattern).
    let running_as_root = {
        use std::os::unix::fs::MetadataExt;
        fs::metadata(temp.path())
            .expect("the temp root must be statable")
            .uid()
            == 0
    };
    if running_as_root {
        eprintln!("skipping: running as root, mode bits are not enforced");
        return;
    }

    let phase1 = preflight_ok(&app);
    use std::os::unix::fs::PermissionsExt;
    let hook_folder = healthy_folder.clone();
    let injection = injected_backup(
        2,
        BackupError::SourceFailed {
            path: PathBuf::from("/repos/repo-2/AGENTS.md"),
            source: std::io::Error::from_raw_os_error(5),
        },
        Some(Box::new(move || {
            // The healthy copy exists by now; a read-only folder
            // refuses its removal (EACCES for this process).
            fs::set_permissions(&hook_folder, fs::Permissions::from_mode(0o500))
                .expect("loosening the folder must work");
        })),
    );
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        jiff::Timestamp::now,
    ))
    .expect_err("the failure must abort the run");
    assert_eq!(refusal.code, ErrorCode::BackupFailed);

    // The undeleted copy is still on disk, and its record is `ok` —
    // a verified live copy, not a lying `discarded` row.
    let copies = every_copy(temp.path());
    assert_eq!(copies.len(), 1, "the refused copy stays");
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].status, "ok");
    assert_eq!(
        records[0].backup_path,
        copies[0]
            .strip_prefix(temp.path())
            .ok()
            .and_then(|relative| relative.to_str())
            .expect("the copy lives under the data root"),
        "the ok record names the live copy"
    );
    // The run still aborted: one refused deletion does not un-fail
    // the backup phase — and the refusal rides the run row's details
    // as the class-only count (the round-1 P3-3 fix, pinned): the
    // operator reading the aborted row understands the `ok` record
    // inside it.
    let run = run_row_of(&app, &phase1.run_id);
    assert_eq!(run.status, SyncRunStatus::Aborted);
    assert!(
        run.details
            .as_deref()
            .is_some_and(|details| details.contains("could not be deleted")),
        "the refused-deletion count reaches the row's details: {:?}",
        run.details
    );
    // Restore the folder's rights so the temp teardown can clean it.
    fs::set_permissions(&healthy_folder, fs::Permissions::from_mode(0o700))
        .expect("restoring the folder's rights must work");
}

// ---- eligibility ------------------------------------------------------

#[test]
fn fileless_unchanged_and_skipped_projects_get_no_copy_and_the_run_continues() {
    // §9.4 phase 2 step 1's eligibility: only `ready` projects WITH
    // an existing file are backed up — the creation case (OUT-005),
    // `unchanged` and `skipped` get nothing. A run with NOTHING to
    // back up makes no copy at all, writes no record, and the run
    // continues (`running`): zero copies cannot fail.
    let (temp, app, repos) = phase2_app();
    let (fresh, fresh_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (same, same_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (gone, _gone_repo) = seed_repo_project(
        &app,
        &repos,
        3,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &fresh, "Be brief.");
    seed_assigned_instruction(&app, &same, "Be same.");
    seed_assigned_instruction(&app, &gone, "Be gone.");
    // `fresh` has NO target file (the creation case); `same` matches
    // its build; `gone`'s folder is removed.
    fs::write(same_repo.join("AGENTS.md"), old_sync_file("Be same."))
        .expect("writing the fixture must work");
    fs::remove_dir_all(repos.join("repo-3")).expect("removing the folder must work");

    let phase1 = preflight_ok(&app);
    run_phase2(&app, &phase1, temp.path()).expect("a backupless run must succeed, not abort");

    assert!(
        every_copy(temp.path()).is_empty(),
        "no copy exists anywhere in the tree"
    );
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "no record was written"
    );
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running,
        "the run continues past an empty backup list"
    );
    // The rows keep phase 1's verdicts; the creation-case target is
    // still absent (the write phase owns creating it).
    let rows = run_rows_of(&app, &phase1.run_id);
    assert_eq!(rows[0].status, SyncRunProjectStatus::NotStarted);
    assert_eq!(rows[1].status, SyncRunProjectStatus::Unchanged);
    assert_eq!(rows[2].status, SyncRunProjectStatus::Skipped);
    assert!(
        !fresh_repo.join("AGENTS.md").exists(),
        "phase 2 creates nothing"
    );
}

#[test]
fn a_vanished_recorded_copy_does_not_dedup() {
    // The round-1 review's P1-2, pinned: an `ok` record whose FILE is
    // gone (the user deleted the backups tree — D-122's recorded
    // window) must not send the run into phase 3 with no restore
    // point. The record's digest matches the source exactly (the
    // dedup shape), but the copy does not exist — so the phase makes
    // a FRESH copy under the run's own instant instead.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    fs::write(&target, b"abc").expect("writing the fixture must work");
    let resolved =
        eunomia_fs::paths::canonicalize(&target).expect("the fixture target must canonicalize");
    let source_path = resolved.to_str().expect("the canonical path is UTF-8");
    let earlier_path = backup_relative_path(
        &ProjectId::new(project.clone()),
        "Project 1",
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        BackupTime {
            time: MarkerTime {
                year: 2026,
                month: 11,
                day: 20,
                hour: 9,
                minute: 0,
                second: 0,
            },
            millisecond: 0,
        },
        ABC_DIGEST,
    )
    .expect("the builder accepts the fixture inputs");
    // The record exists, the copy does NOT.
    seed_earlier_record(&app, &project, source_path, &earlier_path);

    let phase1 = preflight_ok(&app);
    run_phase2(&app, &phase1, temp.path()).expect("phase 2 must succeed");

    // The fresh copy is real, on disk, under the RUN's instant — a
    // different name than the vanished one (whose folder was never
    // recreated); the run's record carries the fresh copy's facts.
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].status, "ok");
    assert_eq!(records[0].sha256, ABC_DIGEST);
    assert_ne!(records[0].backup_path, earlier_path);
    assert_eq!(
        every_copy(temp.path()),
        vec![temp.path().join(&records[0].backup_path)],
        "exactly the fresh copy exists, where the row says"
    );
}

#[test]
fn the_failed_copies_leftover_bytes_are_swept_with_the_run() {
    // The fs operation's `cleanup: Some` handshake (D-091): a failed
    // copy whose partial bytes it could not remove itself names the
    // file, and THIS sweep is the designated retrier — the staged
    // partial must not survive the aborted run as unreferenced
    // debris under a final backup name.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    fs::write(repo.join("AGENTS.md"), b"abc").expect("writing the fixture must work");
    // The leftover partial: a real file under a final-name-shaped
    // path inside the project's backup folder.
    let partial = project_backup_folder(temp.path(), &project, 1)
        .join("AGENTS.md.20261121T103000123Z.deadbeef.bak");
    fs::create_dir_all(
        partial
            .parent()
            .expect("the fixture folder always has a parent"),
    )
    .expect("the partial's folder must be creatable");
    fs::write(&partial, b"partial bytes").expect("writing the partial must work");

    let phase1 = preflight_ok(&app);
    let injection = injected_backup(
        1,
        BackupError::CopyFailed {
            path: partial.clone(),
            source: std::io::Error::from_raw_os_error(28),
            cleanup: Some(std::io::Error::from_raw_os_error(13)),
        },
        None,
    );
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        jiff::Timestamp::now,
    ))
    .expect_err("the copy error must abort the run");
    assert_eq!(refusal.code, ErrorCode::BackupFailed);

    assert!(
        !partial.exists(),
        "the failed copy's leftover bytes are swept with the run"
    );
    assert!(
        every_copy(temp.path()).is_empty(),
        "no copy of this run survives the abort"
    );
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "a copy that never counted as created gets no record"
    );
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Aborted
    );
}

#[test]
fn a_record_transaction_failure_cleans_the_copies_and_leaves_the_run_running() {
    // The success path's store-failure posture (D-132): the record
    // transaction fails (a stale record already claims the §5.5 name
    // the builders spell for this run — the split-window shape D-122
    // warns about, seeded under a historic source-path spelling so
    // the dedup lookup does not shortcut it), the transaction rolls
    // back, the copies are swept best-effort, and the store error is
    // the honest answer with the run row left `running` (the
    // crash-recovery rule's case).
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    fs::write(repo.join("AGENTS.md"), b"abc").expect("writing the fixture must work");
    // The exact §5.5 name this run's copy will receive (the fixed
    // instant and the FIPS digest spell it), claimed by a stale
    // record under a historic spelling of the source path.
    let claimed_path = backup_relative_path(
        &ProjectId::new(project.clone()),
        "Project 1",
        CoreScheme::A,
        CoreBaseName::AgentsMd,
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
        },
        ABC_DIGEST,
    )
    .expect("the builder accepts the fixture inputs");
    seed_earlier_record(
        &app,
        &project,
        "/historic/spelling/AGENTS.md",
        &claimed_path,
    );

    let phase1 = preflight_ok(&app);
    let error = run_phase2(&app, &phase1, temp.path())
        .expect_err("the UNIQUE claim must fail the record transaction");

    // The store error through the shared SQLite classifier, with the
    // constraint named — not a silent success, not a backup abort.
    assert_eq!(error.code, ErrorCode::Validation);
    assert!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref())
            .is_some_and(|kind| kind == "ConstraintViolation"),
        "the UNIQUE refusal is the typed constraint failure: {error:?}"
    );
    // The copies were swept: nothing survives under the backups tree
    // (the copy the fs operation made and the transaction orphaned).
    assert!(
        every_copy(temp.path()).is_empty(),
        "the orphaned copies are deleted best-effort"
    );
    // The run row stays `running` — the crash-recovery rule's case,
    // never a half-abort.
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running
    );
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "the rolled-back transaction wrote no records"
    );
    assert_eq!(
        run_rows_of(&app, &phase1.run_id)[0].status,
        SyncRunProjectStatus::NotStarted
    );
}

#[test]
fn a_copy_vanishing_inside_the_hash_window_is_made_fresh() {
    // The round-2 residual TOCTOU, pinned: the recorded copy exists
    // when the loop hands its digest over, and is GONE by the time
    // the operation answers `Deduplicated` (the injector deletes it
    // between the two moments — the quarantine-inside-the-hash
    // window). The phase must not accept the dedup: it re-copies
    // with no digest, so the write keeps a restore point.
    let (temp, app, repos) = phase2_app();
    let (project, repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    fs::write(&target, b"abc").expect("writing the fixture must work");
    let resolved =
        eunomia_fs::paths::canonicalize(&target).expect("the fixture target must canonicalize");
    let source_path = resolved.to_str().expect("the canonical path is UTF-8");
    let earlier_path = backup_relative_path(
        &ProjectId::new(project.clone()),
        "Project 1",
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        BackupTime {
            time: MarkerTime {
                year: 2026,
                month: 11,
                day: 20,
                hour: 9,
                minute: 0,
                second: 0,
            },
            millisecond: 0,
        },
        ABC_DIGEST,
    )
    .expect("the builder accepts the fixture inputs");
    seed_earlier_record(&app, &project, source_path, &earlier_path);
    let earlier_copy = temp.path().join(&earlier_path);
    fs::create_dir_all(
        earlier_copy
            .parent()
            .expect("the builder's layout always has a parent"),
    )
    .expect("the earlier copy's folder must be creatable");
    fs::write(&earlier_copy, b"abc").expect("writing the earlier copy must work");

    // The injector: call 1 "answers" the digest comparison honestly
    // (the source matches the recorded digest) but deletes the
    // recorded copy first — the vanishing inside the hash window.
    // Call 2 delegates to the real operation with whatever digest
    // the phase now supplies (None — the re-copy).
    let vanished = earlier_copy.clone();
    let calls = AtomicUsize::new(0);
    let injection = move |target: &BackupTarget<'_>| -> Result<BackupOutcome, BackupError> {
        if calls.fetch_add(1, Ordering::Relaxed) == 0 {
            fs::remove_file(&vanished).expect("the fixture vanishing must work");
            return Ok(BackupOutcome::Deduplicated {
                size: 3,
                sha256_hex: ABC_DIGEST.to_owned(),
            });
        }
        backup_target_file(target)
    };

    let phase1 = preflight_ok(&app);
    tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        jiff::Timestamp::now,
    ))
    .expect("the vanished copy must not fail the run");

    // The re-copy is real and recorded — never a dedup over a
    // missing file: the run's record carries the fresh copy's facts.
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].status, "ok");
    assert_ne!(records[0].backup_path, earlier_path);
    assert_eq!(
        every_copy(temp.path()),
        vec![temp.path().join(&records[0].backup_path)],
        "exactly the fresh copy exists (the vanished one is gone), \
         where the row says"
    );
}

// ---- the vanished target (T-640/D-629) ----------------------------------

/// The owner's ruling (option a) over a real deletion between a
/// real phase 1 and phase 2: the middle project's target is removed
/// after preflight froze its existence fact. Phase 2 must treat it
/// as the creation case — no copy, no record, no journal entry, no
/// abort — while the projects before AND after it are backed up
/// normally, and phase 3 then writes all three files, the vanished
/// one recreated byte-for-byte as a creation. An implementation
/// that aborts on any copy error reddens this on the phase-2 `Ok` —
/// the card's acceptance pin.
#[test]
fn a_target_deleted_between_preflight_and_backup_is_a_creation_not_an_abort() {
    let (temp, app, repos) = phase2_app();
    let (first, first_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (second, second_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (third, third_repo) = seed_repo_project(
        &app,
        &repos,
        3,
        eunomia_store::settings::Scheme::C,
        BaseName::ClaudeMd,
    );
    seed_assigned_instruction(&app, &first, "First build.");
    seed_assigned_instruction(&app, &second, "Second build.");
    seed_assigned_instruction(&app, &third, "Third build.");
    let first_target = first_repo.join("AGENTS.md");
    let second_target = second_repo.join("AGENTS.md");
    let third_target = third_repo.join("CLAUDE.project.md");
    fs::write(&first_target, b"stale first\n").expect("writing the fixture must work");
    fs::write(&second_target, b"stale second\n").expect("writing the fixture must work");
    fs::write(&third_target, b"stale third\n").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    // The deletion the card names: editor/`git` removes the middle
    // target between preflight and its backup copy.
    fs::remove_file(&second_target).expect("deleting the fixture target must work");

    run_phase2(&app, &phase1, temp.path())
        .expect("a vanished target is a creation case, not an abort (D-629)");

    // The records: exactly the two surviving projects', both `ok` —
    // the vanished project holds no record (there is no copy to
    // record), and both neighbours landed despite the gap before
    // them in the loop.
    let records = records_of(&app, &phase1.run_id);
    let mut recorded: Vec<&str> = records
        .iter()
        .map(|record| record.project_id.as_str())
        .collect();
    recorded.sort_unstable();
    let mut expected = vec![first.as_str(), third.as_str()];
    expected.sort_unstable();
    assert_eq!(
        recorded, expected,
        "only the surviving projects hold backup records"
    );
    assert!(
        records.iter().all(|record| record.status == "ok"),
        "both surviving records are `ok`"
    );
    assert_eq!(every_copy(temp.path()).len(), 2, "exactly two copies exist");

    // The journal tells the same truth: one `backup.created` per
    // surviving copy, no abort entry anywhere in the run.
    let journal = journal_of(&app, &phase1.run_id);
    let creations: Vec<Option<&str>> = journal
        .iter()
        .filter(|entry| entry.action == eunomia_store::action_log::Action::BackupCreated)
        .map(|entry| entry.project_id.as_deref())
        .collect();
    assert_eq!(creations.len(), 2, "one creation entry per surviving copy");
    assert!(
        creations.contains(&Some(first.as_str())) && creations.contains(&Some(third.as_str())),
        "the creation entries name the surviving projects: {creations:?}"
    );
    assert!(
        !journal
            .iter()
            .any(|entry| entry.action == eunomia_store::action_log::Action::SyncRunAborted),
        "no abort entry: the run continued"
    );

    // The run row and its verdicts: phase 2 wrote no verdict of its
    // own — still running, every project `not_started`, exactly as
    // after a healthy phase 2.
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running
    );
    for row in run_rows_of(&app, &phase1.run_id) {
        assert_eq!(row.status, SyncRunProjectStatus::NotStarted);
    }

    // Phase 3 writes all three: the survivors their new builds, the
    // vanished target recreated byte-for-byte as the creation case
    // writes it (ALG-030 around the run's marker).
    run_phase3(&app, &phase1);
    for row in run_rows_of(&app, &phase1.run_id) {
        assert_eq!(
            row.status,
            SyncRunProjectStatus::Written,
            "every project of the run finished written"
        );
    }
    assert_eq!(
        fs::read_to_string(&second_target).expect("reading the recreated target must work"),
        format!("Second build.\n\n{WRITE_MARKER_LINE}\n"),
        "the vanished target is recreated as a clean creation"
    );
    assert_eq!(
        fs::read_to_string(&first_target).expect("reading the first target must work"),
        format!("First build.\n\n{WRITE_MARKER_LINE}\n")
    );
    assert_eq!(
        fs::read_to_string(&third_target).expect("reading the third target must work"),
        format!("Third build.\n\n{WRITE_MARKER_LINE}\n")
    );
}

/// The scheme-B twin of the ruling (D-629 reading C): a B target
/// deleted between preflight and backup is recreated by phase 3's
/// splice from the phase-1 snapshot — the outside text preserved,
/// the old managed text replaced by the new build — while the other
/// project is backed up and written normally. A scheme-conditional
/// implementation (abort, or skip, for B) reddens this: the file
/// would not come back spliced.
#[test]
fn a_scheme_b_target_deleted_between_phases_is_recreated_from_the_snapshot() {
    let (temp, app, repos) = phase2_app();
    let (b_project, b_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::B,
        BaseName::AgentsMd,
    );
    let (other, other_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &b_project, "Be brief.");
    seed_assigned_instruction(&app, &other, "Second build.");
    let b_target = b_repo.join("AGENTS.md");
    let other_target = other_repo.join("AGENTS.md");
    fs::write(
        &b_target,
        "Intro.\n<!-- EUNOMIASYNC:BEGIN -->\nOld managed.\n<!-- EUNOMIASYNC:END -->\nTail.\n",
    )
    .expect("writing the fixture must work");
    fs::write(&other_target, b"stale other\n").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    fs::remove_file(&b_target).expect("deleting the fixture target must work");

    run_phase2(&app, &phase1, temp.path())
        .expect("a vanished scheme-B target is a creation case, not an abort (D-629)");

    let records = records_of(&app, &phase1.run_id);
    assert_eq!(
        records.len(),
        1,
        "only the surviving project holds a record"
    );
    assert_eq!(records[0].project_id, other);
    assert_eq!(records[0].status, "ok");
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running
    );

    run_phase3(&app, &phase1);
    for row in run_rows_of(&app, &phase1.run_id) {
        assert_eq!(row.status, SyncRunProjectStatus::Written);
    }

    // The B file is back: the snapshot's outside text byte-for-byte,
    // the marker pair intact, the new build inside, the old managed
    // text gone (the D-242 splice over a mid-run deletion).
    let recreated = fs::read_to_string(&b_target).expect("reading the recreated target must work");
    assert!(
        recreated.starts_with("Intro.\n<!-- EUNOMIASYNC:BEGIN -->\n"),
        "the head before the markers survives the recreation: {recreated:?}"
    );
    assert!(
        recreated.ends_with("<!-- EUNOMIASYNC:END -->\nTail.\n"),
        "the tail after the markers survives the recreation: {recreated:?}"
    );
    assert!(
        !recreated.contains("Old managed."),
        "the snapshot's old managed text is replaced: {recreated:?}"
    );
    let span = eunomia_core::block_markers::parse(&recreated)
        .expect("the recreated file parses as one marker pair");
    let managed_region = &recreated[span.managed_start..span.managed_end];
    assert!(
        managed_region.contains("Be brief."),
        "the managed region holds the new build: {managed_region:?}"
    );
}

/// The distinction pin (D-629 reading A): the SAME variant with a
/// different OS kind — permission denied opening the source — is
/// not a vanished target and keeps the §9.4 phase 2 step 2 abort:
/// `E_BACKUP_FAILED`, the run `aborted`, the verdicts reset, every
/// target verbatim. Widening the classifier to every `SourceFailed`
/// reddens this (the run would wrongly continue).
#[test]
fn a_source_refusal_other_than_not_found_still_aborts_the_run() {
    let (temp, app, repos) = phase2_app();
    let (first, first_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (second, second_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &first, "First build.");
    seed_assigned_instruction(&app, &second, "Second build.");
    let first_target = first_repo.join("AGENTS.md");
    let second_target = second_repo.join("AGENTS.md");
    fs::write(&first_target, b"stale first\n").expect("writing the fixture must work");
    fs::write(&second_target, b"stale second\n").expect("writing the fixture must work");

    let phase1 = preflight_ok(&app);
    let first_source = eunomia_fs::paths::canonicalize(&first_target)
        .expect("the fixture target must canonicalize");
    let injection = injected_backup(
        1,
        BackupError::SourceFailed {
            path: first_source,
            source: std::io::Error::new(std::io::ErrorKind::PermissionDenied, "test fixture"),
        },
        None,
    );
    let refusal = tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        fixed_abort_now,
    ))
    .expect_err("permission denied on the source must abort the run");

    assert_eq!(refusal.code, ErrorCode::BackupFailed);
    let details = refusal.details.expect("the envelope carries details");
    assert_eq!(
        details.os_kind.as_deref(),
        Some("SourceFailed"),
        "the envelope names the refusal's class"
    );
    let run = run_row_of(&app, &phase1.run_id);
    assert_eq!(run.status, SyncRunStatus::Aborted);
    assert_eq!(run.error_code.as_deref(), Some("E_BACKUP_FAILED"));
    assert_eq!(run.finished_at.as_deref(), Some(ABORTED_AT));
    assert!(
        records_of(&app, &phase1.run_id).is_empty(),
        "no copy was made, so no record lands"
    );
    assert!(every_copy(temp.path()).is_empty(), "no copy exists on disk");
    for row in run_rows_of(&app, &phase1.run_id) {
        assert_eq!(
            row.status,
            SyncRunProjectStatus::NotStarted,
            "the abort resets every verdict (§9.4 phase 2 step 2)"
        );
    }
    // No target byte moved.
    assert_eq!(
        fs::read(&first_target).expect("reading the target back must work"),
        b"stale first\n"
    );
    assert_eq!(
        fs::read(&second_target).expect("reading the target back must work"),
        b"stale second\n"
    );
    // The abort journal entry exists and names the first project.
    let journal = journal_of(&app, &phase1.run_id);
    let aborts: Vec<_> = journal
        .iter()
        .filter(|entry| entry.action == eunomia_store::action_log::Action::SyncRunAborted)
        .collect();
    assert_eq!(aborts.len(), 1, "the abort is journaled once");
    assert_eq!(aborts[0].project_id.as_deref(), Some(first.as_str()));
}

/// The ruling's SECOND apply site (D-629; the round-1 review's P2 —
/// the rebackup arm of `copy_pass`, reached only when a recorded
/// copy vanishes inside the hash window AND the source is gone by
/// the digest-free re-copy): the source vanishing between the dedup
/// decision and that fallback copy is the creation case there too —
/// no record for the vanished project, no abort, the NEXT fact in
/// the loop still copied. Call 2 delegates to the REAL operation
/// with the source already deleted, so the refusal is the fs
/// crate's own `SourceFailed` over a real `NotFound` (the entry
/// gate's stat), never a fabricated variant — the real error class
/// is the oracle. Phase 3 then recreates the vanished target from
/// the plan, the same creation form the acceptance drive pins.
/// Removing the vanished guard on the rebackup arm (only that arm)
/// reddens exactly this test: the run would abort.
#[test]
fn a_target_vanishing_between_the_dedup_decision_and_the_recopy_is_a_creation() {
    let (temp, app, repos) = phase2_app();
    let (first, first_repo) = seed_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    let (second, second_repo) = seed_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        BaseName::AgentsMd,
    );
    seed_assigned_instruction(&app, &first, "First build.");
    seed_assigned_instruction(&app, &second, "Second build.");
    let first_target = first_repo.join("AGENTS.md");
    let second_target = second_repo.join("AGENTS.md");
    fs::write(&first_target, b"abc").expect("writing the fixture must work");
    fs::write(&second_target, b"stale second\n").expect("writing the fixture must work");

    // The dedup premise (the hash-window test's fixture): an earlier
    // checked record whose copy is on disk when the loop probes it.
    let resolved = eunomia_fs::paths::canonicalize(&first_target)
        .expect("the fixture target must canonicalize");
    let source_path = resolved.to_str().expect("the canonical path is UTF-8");
    let earlier_path = backup_relative_path(
        &ProjectId::new(first.clone()),
        "Project 1",
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        BackupTime {
            time: MarkerTime {
                year: 2026,
                month: 11,
                day: 20,
                hour: 9,
                minute: 0,
                second: 0,
            },
            millisecond: 0,
        },
        ABC_DIGEST,
    )
    .expect("the builder accepts the fixture inputs");
    seed_earlier_record(&app, &first, source_path, &earlier_path);
    let earlier_copy = temp.path().join(&earlier_path);
    fs::create_dir_all(
        earlier_copy
            .parent()
            .expect("the builder's layout always has a parent"),
    )
    .expect("the earlier copy's folder must be creatable");
    fs::write(&earlier_copy, b"abc").expect("writing the earlier copy must work");

    let phase1 = preflight_ok(&app);

    // The injector: call 1 answers the digest comparison with
    // Deduplicated and deletes the recorded copy — the vanishing
    // inside the hash window that starts the digest-free re-copy.
    // Call 2 (that re-copy) happens after the SOURCE itself
    // vanished, and delegates to the REAL operation. Call 3 (the
    // second project) delegates untouched.
    let vanished_copy = earlier_copy.clone();
    let vanished_source = first_target.clone();
    let calls = AtomicUsize::new(0);
    let injection = move |target: &BackupTarget<'_>| -> Result<BackupOutcome, BackupError> {
        match calls.fetch_add(1, Ordering::Relaxed) {
            0 => {
                fs::remove_file(&vanished_copy).expect("the fixture vanishing must work");
                Ok(BackupOutcome::Deduplicated {
                    size: 3,
                    sha256_hex: ABC_DIGEST.to_owned(),
                })
            }
            1 => {
                fs::remove_file(&vanished_source).expect("deleting the fixture target must work");
                backup_target_file(target)
            }
            _ => backup_target_file(target),
        }
    };

    tauri::async_runtime::block_on(phase2::run_with_abort_clock(
        &database_of(&app),
        &phase1,
        temp.path(),
        injection,
        fixed_now(),
        jiff::Timestamp::now,
    ))
    .expect("a target vanishing between the dedup decision and the re-copy is a creation");

    // The vanished project holds no record for THIS run (the seeded
    // row belongs to the earlier run); the next fact was still
    // copied — the pass moved on; no abort entry exists.
    let records = records_of(&app, &phase1.run_id);
    assert_eq!(
        records.len(),
        1,
        "only the surviving project holds a record for this run"
    );
    assert_eq!(records[0].project_id, second);
    assert_eq!(records[0].status, "ok");
    assert_eq!(every_copy(temp.path()).len(), 1, "exactly one copy exists");
    let journal = journal_of(&app, &phase1.run_id);
    assert!(
        !journal.iter().any(|entry| {
            entry.action == eunomia_store::action_log::Action::BackupCreated
                && entry.project_id.as_deref() == Some(first.as_str())
        }),
        "no creation entry for the vanished project"
    );
    assert!(
        !journal
            .iter()
            .any(|entry| entry.action == eunomia_store::action_log::Action::SyncRunAborted),
        "no abort entry: the run continued"
    );
    assert_eq!(
        run_row_of(&app, &phase1.run_id).status,
        SyncRunStatus::Running
    );

    // Phase 3 recreates the vanished target from the plan — the
    // same creation form the acceptance drive pins.
    run_phase3(&app, &phase1);
    assert_eq!(
        fs::read_to_string(&first_target).expect("reading the recreated target must work"),
        format!("First build.\n\n{WRITE_MARKER_LINE}\n"),
        "the vanished target is recreated as a clean creation"
    );
    assert_eq!(
        fs::read_to_string(&second_target).expect("reading the second target must work"),
        format!("Second build.\n\n{WRITE_MARKER_LINE}\n")
    );
}
