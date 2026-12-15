//! Mock-IPC behavior tests for the Backups module (T-125/T-353):
//! `backups_list` (BKP-004) through the mock IPC harness, and
//! `backup_save` (BKP-012) through the `backup_save_with` seam — the
//! `dialog_pick_folder_with` pattern: the tests drive the whole flow
//! with their own picker closure (the one untestable step is the OS
//! dialog), so the byte-for-byte export, every refusal and the cancel
//! path run against a real database, a real data root and real files.

use eunomia_core::backup_name::{BackupTime, backup_relative_path};
use eunomia_core::creation_marker::MarkerTime;
use eunomia_core::digest::Sha256Hex;
use eunomia_core::project::{BaseName as CoreBaseName, ProjectId, Scheme as CoreScheme};
use eunomia_store::backup_records::{
    BackupRecordStatus, NewBackupRecord, get, insert, list_for_project,
};
use eunomia_store::projects::{AddedVia, NewProject};
use eunomia_store::settings::{BaseName, ExtraFile, Position, Scheme};
use eunomia_store::sync_runs::{NewSyncRunProject, create_running};
use tauri::Manager;

use crate::backups::{BackupCopyPage, BackupCopyRecord};

fn backups_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("temp directory creates");
    crate::data_dirs::ensure_data_layout(temp.path()).expect("data layout creates");
    let database = crate::db::Db::open(temp.path()).expect("database opens");
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![crate::backups::backups_list,])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds");
    app.manage(database);
    (temp, app)
}

fn backups_app_without_db() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![crate::backups::backups_list,])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds")
}

/// The `backup_save` harness: a mock app whose `DataRoot` is the temp
/// root (the copy files live under it), the command registered with
/// the production wrapper — the tests drive [`backup_save_with`]
/// directly with their own picker (the `dialog_pick_folder` pattern),
/// and the refusals that never reach the seam also run over the IPC
/// wire through the registered wrapper.
fn save_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    std::path::PathBuf,
) {
    let temp = tempfile::tempdir().expect("temp directory creates");
    crate::data_dirs::ensure_data_layout(temp.path()).expect("data layout creates");
    let database = crate::db::Db::open(temp.path()).expect("database opens");
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![crate::backups::backup_save,])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds");
    app.manage(crate::data_dirs::DataRoot(temp.path().to_path_buf()));
    app.manage(database);
    let exports = temp.path().join("exports");
    (temp, app, exports)
}

fn save_app_without_db() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![crate::backups::backup_save,])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds")
}

/// The FIPS 180-2 "abc" vector — the independent digest oracle this
/// suite's seeded copies use (the content and the expected digest are
/// both literals from the standard's test vectors, never values the
/// command computed).
const ABC_BYTES: &[u8] = b"abc";
const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

/// Seeds one `ok` record whose copy file REALLY exists under the temp
/// data root with exactly `ABC_BYTES` content, the record's
/// `size_bytes`/`sha256` columns being that content's real facts (the
/// FIPS vector pinned first, so the row and the file agree the way a
/// pipeline-written row would). Returns the row's id, its §5.5
/// relative path, and the copy's absolute path.
fn seed_verifiable_copy(
    transaction: &rusqlite::Transaction<'_>,
    temp: &std::path::Path,
    project_id: &str,
    project_name: &str,
    run_id: &str,
) -> Result<(String, String, std::path::PathBuf), crate::errors::AppError> {
    // The oracle first: the digest of the vector content is the
    // vector's own expected value.
    let mut hasher = Sha256Hex::new();
    hasher.update(ABC_BYTES);
    let sha256 = hasher.finalize_hex();
    assert_eq!(sha256, ABC_SHA256, "the FIPS 180-2 'abc' vector must hold");

    let time = BackupTime {
        time: MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 12,
            minute: 0,
            second: 1,
        },
        millisecond: 0,
    };
    let backup_path = backup_relative_path(
        &ProjectId::new(project_id.to_owned()),
        project_name,
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        time,
        &sha256,
    )
    .expect("the builder accepts DB-shaped ids and 64-hex digests");
    let id = insert(
        transaction,
        &NewBackupRecord {
            project_id,
            sync_run_id: Some(run_id),
            source_path: "/repos/repo-1/AGENTS.md",
            backup_path: &backup_path,
            size_bytes: i64::try_from(ABC_BYTES.len()).expect("a small size"),
            sha256_hex: &sha256,
            status: BackupRecordStatus::Ok,
            created_at: "2026-11-21T12:00:01.000Z",
        },
    )
    .map_err(crate::db::backup_records_to_app_error)?;
    let copy_path = temp.join(&backup_path);
    std::fs::create_dir_all(copy_path.parent().expect("the §5.5 layout has a parent")).map_err(
        |source| {
            let mut error = crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
            error.details = Some(crate::errors::ErrorDetails {
                os_code: source.raw_os_error(),
                os_kind: Some("TestSetup".to_owned()),
                os_message: Some(crate::errors::bounded_os_message(&source.to_string())),
            });
            error
        },
    )?;
    std::fs::write(&copy_path, ABC_BYTES).map_err(|source| {
        let mut error = crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
        error.details = Some(crate::errors::ErrorDetails {
            os_code: source.raw_os_error(),
            os_kind: Some("TestSetup".to_owned()),
            os_message: Some(crate::errors::bounded_os_message(&source.to_string())),
        });
        error
    })?;
    Ok((id, backup_path, copy_path))
}

/// A test picker that records every consultation (the suggested names
/// it saw) and answers the pre-arranged destination: `None` for
/// `cancel`, `Some(path)` otherwise. The recording makes "the dialog
/// never opened" a falsifiable assertion on every refusal path.
struct RecordingPicker {
    seen: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    answer: Option<std::path::PathBuf>,
}

impl RecordingPicker {
    fn new(answer: Option<std::path::PathBuf>) -> Self {
        Self {
            seen: std::sync::Arc::new(std::sync::Mutex::new(Vec::new())),
            answer,
        }
    }

    /// The shared recording — hold it before [`Self::drive`] consumes
    /// the picker, read it after.
    fn recording(&self) -> std::sync::Arc<std::sync::Mutex<Vec<String>>> {
        std::sync::Arc::clone(&self.seen)
    }

    /// Drives [`crate::backups::backup_save_with`] over `app` with
    /// this picker (the whole flow minus the OS dialog — the
    /// `dialog_pick_folder_with` pattern).
    fn drive(
        self,
        app: &tauri::App<tauri::test::MockRuntime>,
        id: String,
    ) -> Result<Option<String>, crate::errors::AppError> {
        let seen = std::sync::Arc::clone(&self.seen);
        let answer = self.answer;
        let handle = app.handle().clone();
        tauri::async_runtime::block_on(crate::backups::backup_save_with(
            handle,
            id,
            move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, suggested: &str| {
                seen.lock()
                    .expect("the picker's recording lock")
                    .push(suggested.to_owned());
                Ok(answer)
            },
        ))
    }
}

fn database_of(app: &tauri::App<tauri::test::MockRuntime>) -> crate::db::Db {
    app.state::<crate::db::Db>().inner().clone()
}

fn main_webview(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> tauri::WebviewWindow<tauri::test::MockRuntime> {
    tauri::WebviewWindowBuilder::new(app, "main", Default::default())
        .build()
        .expect("mock main webview builds")
}

fn invoke_request(cmd: &str, body: serde_json::Value) -> tauri::webview::InvokeRequest {
    tauri::webview::InvokeRequest {
        cmd: cmd.into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost".parse().unwrap()
        } else {
            "tauri://localhost".parse().unwrap()
        },
        body: tauri::ipc::InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: tauri::test::INVOKE_KEY.to_string(),
    }
}

fn invoke<T: serde::de::DeserializeOwned>(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    cmd: &str,
    body: serde_json::Value,
) -> Result<T, serde_json::Value> {
    match tauri::test::get_ipc_response(webview, invoke_request(cmd, body)) {
        Ok(payload) => Ok(payload
            .deserialize::<T>()
            .expect("success payload deserializes into the backup DTO")),
        Err(error) => Err(error),
    }
}

fn seed_error(error: eunomia_store::projects::ProjectsError) -> crate::errors::AppError {
    crate::app_support::projects_store_to_app_error(error)
}

/// One full `backup_records` fixture row, distinct per `n`, with an
/// explicit DB-002 `created_at` so the listing's `created_at DESC`
/// order is observable (not only the id tiebreak).
#[derive(Clone)]
struct SeededRecord {
    id: String,
    sync_run_id: Option<String>,
    backup_path: String,
    size_bytes: i64,
    status: BackupRecordStatus,
    created_at: String,
}

/// One row's seed facts: `n` is the record's whole identity — the
/// digest, the §5.5 name's second field and the `created_at` stamp's
/// own second (the name and the record agree about when the copy was
/// made, the module's invariant) — while the status, the stamp text
/// and the size vary per row.
struct SeedRow {
    n: usize,
    status: BackupRecordStatus,
    created_at: &'static str,
    size_bytes: i64,
}

fn seed_record(
    transaction: &rusqlite::Transaction<'_>,
    project_id: &str,
    project_name: &str,
    run_id: Option<&str>,
    row: SeedRow,
) -> Result<SeededRecord, crate::errors::AppError> {
    let SeedRow {
        n,
        status,
        created_at,
        size_bytes,
    } = row;
    let sha256 = format!("{n:0>8}{}", "0".repeat(56));
    // The §5.5 layout path through the REAL core builders (the store
    // suite's D-122 fixture discipline), with the record's own
    // instant: the name's time component and `created_at` say the
    // same second.
    let time = BackupTime {
        time: MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 12,
            minute: 0,
            second: u8::try_from(n).expect("a small second field"),
        },
        millisecond: 0,
    };
    let backup_path = backup_relative_path(
        &ProjectId::new(project_id.to_owned()),
        project_name,
        CoreScheme::A,
        CoreBaseName::AgentsMd,
        time,
        &sha256,
    )
    .expect("the builder accepts DB-shaped ids and 64-hex digests");
    let id = insert(
        transaction,
        &NewBackupRecord {
            project_id,
            sync_run_id: run_id,
            source_path: "/repos/repo-1/AGENTS.md",
            backup_path: &backup_path,
            size_bytes,
            sha256_hex: &sha256,
            status,
            created_at,
        },
    )
    .map_err(crate::db::backup_records_to_app_error)?;
    Ok(SeededRecord {
        id,
        sync_run_id: run_id.map(str::to_owned),
        backup_path,
        size_bytes,
        status,
        created_at: created_at.to_owned(),
    })
}

fn seed_project(
    transaction: &rusqlite::Transaction<'_>,
    n: usize,
) -> Result<String, crate::errors::AppError> {
    let path: &'static str = Box::leak(format!("/repos/repo-{n}").into_boxed_str());
    eunomia_store::projects::create(
        transaction,
        &NewProject {
            path,
            path_key: path,
            name: Box::leak(format!("Project {n}").into_boxed_str()),
            label: Box::leak(format!("P{n}").into_boxed_str()),
            color: "blue",
            description: "",
            added_via: AddedVia::Manual,
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            extra_local: ExtraFile {
                enabled: false,
                position: Position::End,
            },
            extra_project: ExtraFile {
                enabled: false,
                position: Position::End,
            },
        },
    )
    .map(|project| project.id)
    .map_err(seed_error)
}

fn seed_run(
    transaction: &rusqlite::Transaction<'_>,
    project_id: &str,
    n: usize,
) -> Result<String, crate::errors::AppError> {
    create_running(
        transaction,
        Box::leak(format!("2026-11-21T12:00:0{n}.000Z").into_boxed_str()),
        &[NewSyncRunProject {
            project_id,
            target_path: "/repos/repo-1/AGENTS.md",
            build_hash: &"a".repeat(64),
        }],
    )
    .map(|run| run.id)
    .map_err(crate::db::sync_runs_to_app_error)
}

fn journal_of(database: &crate::db::Db) -> Vec<eunomia_store::action_log::LogRecord> {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(|tx| {
        eunomia_store::action_log::recent(tx, 1000).map_err(|error| {
            crate::store_errors::storage_to_app_error(
                error,
                crate::store_errors::StorageFamily::ActivityLogReads,
            )
        })
    }))
    .expect("journal reads")
}

#[test]
fn backups_list_returns_the_projects_history_newest_first() {
    let (_temp, app) = backups_app();
    let database = database_of(&app);
    // The seed: one project with a run, another project's row that
    // must not leak, and one row whose run is swept afterwards (the
    // §6.4 run cleanup — `ON DELETE SET NULL` leaves the honest
    // `None` link). The insert order mixes the timeline so an
    // insertion-ordered answer is caught.
    let seeded = tauri::async_runtime::block_on(database.run(|tx| {
        let project = seed_project(tx, 1)?;
        let other = seed_project(tx, 2)?;
        let run = seed_run(tx, &project, 1)?;
        let mut rows = Vec::new();
        for row in [
            SeedRow {
                n: 3,
                status: BackupRecordStatus::Pruned,
                created_at: "2026-11-21T12:00:03.000Z",
                size_bytes: 64,
            },
            SeedRow {
                n: 4,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:04.000Z",
                size_bytes: 64,
            },
            SeedRow {
                n: 2,
                status: BackupRecordStatus::Missing,
                created_at: "2026-11-21T12:00:02.000Z",
                size_bytes: 64,
            },
            SeedRow {
                n: 1,
                status: BackupRecordStatus::Discarded,
                created_at: "2026-11-21T12:00:01.000Z",
                size_bytes: 64,
            },
            // The saturation arm: an absurd size beyond u32::MAX still
            // answers the wire's u32 ceiling (D-049), newest overall.
            SeedRow {
                n: 5,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:05.000Z",
                size_bytes: 4_294_967_296,
            },
        ] {
            rows.push(seed_record(tx, &project, "Project 1", Some(&run), row)?);
        }
        seed_record(
            tx,
            &other,
            "Project 2",
            None,
            SeedRow {
                n: 9,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:09.000Z",
                size_bytes: 64,
            },
        )?;
        // The run of the oldest row is swept: its record keeps the
        // history with a NULL link (§6.4, the FK's SET NULL).
        let swept_run = seed_run(tx, &project, 2)?;
        let mut swept = seed_record(
            tx,
            &project,
            "Project 1",
            Some(&swept_run),
            SeedRow {
                n: 0,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:00.000Z",
                size_bytes: 64,
            },
        )?;
        tx.execute(
            "DELETE FROM sync_runs WHERE id = ?1",
            rusqlite::params![&swept_run],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        // The FK's `ON DELETE SET NULL` is the contract the row now
        // carries: the expectation follows it, not the stale seed.
        swept.sync_run_id = None;
        Ok((project, run, rows, swept))
    }))
    .expect("the seed transaction commits");
    let (project, run, rows, swept) = seeded;
    // The oracle: the fixture's own stamps, newest first (BKP-004's
    // newest-first listing, D-122's ordering).
    let mut expected = rows.clone();
    expected.push(swept.clone());
    expected.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    let webview = main_webview(&app);

    // The default page (no limit/offset sent): the whole fixture
    // history fits under DEFAULT_PAGE_LIMIT, so the default page IS
    // the whole history here.
    let listed: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project } }),
    )
    .expect("the listing succeeds");
    assert_eq!(
        listed.total,
        expected.len() as u32,
        "the total counts the project's whole history, the foreign row excluded"
    );

    // The full row shape, every field, newest first — the swept row's
    // run link is the honest `None`, the foreign project's row absent.
    let listed = listed.rows;
    assert_eq!(
        listed.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
        expected
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        "the whole history is newest first and strictly scoped"
    );
    for (row, want) in listed.iter().zip(expected.iter()) {
        assert_eq!(row.id, want.id);
        assert_eq!(row.sync_run_id, want.sync_run_id);
        assert_eq!(row.source_path, "/repos/repo-1/AGENTS.md");
        assert_eq!(row.backup_path, want.backup_path);
        assert_eq!(
            row.size_bytes,
            u32::try_from(want.size_bytes).unwrap_or(u32::MAX)
        );
        assert_eq!(row.status, want.status.as_str());
        assert_eq!(row.created_at, want.created_at);
    }
    assert_eq!(
        listed
            .iter()
            .map(|row| row.status.as_str())
            .collect::<Vec<_>>(),
        vec!["ok", "ok", "pruned", "missing", "discarded", "ok"],
        "every §6.2 CHECK status is listed"
    );
    assert_eq!(listed[0].size_bytes, u32::MAX, "the absurd size saturates");
    assert_eq!(
        listed[5].sync_run_id, None,
        "the swept run's row keeps its history with no run link"
    );
    assert_eq!(
        listed[0].sync_run_id.as_deref(),
        Some(run.as_str()),
        "the live run's rows name their run"
    );
    // The wire shape: the page carries exactly `rows` and `total`, and
    // a row carries exactly the seven BKP-004 columns, no extras.
    let raw: serde_json::Value = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project } }),
    )
    .expect("the raw listing succeeds");
    let mut page_keys = raw
        .as_object()
        .expect("the wire answer is a page object")
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    page_keys.sort_unstable();
    assert_eq!(
        page_keys,
        vec!["rows", "total"],
        "the page carries exactly the page field set"
    );
    let mut keys = raw
        .as_object()
        .expect("the wire answer is a page object")
        .get("rows")
        .expect("the page's rows")
        .as_array()
        .expect("the rows are an array")
        .first()
        .expect("the seeded rows list")
        .as_object()
        .expect("the row is a JSON object")
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    keys.sort_unstable();
    assert_eq!(
        keys,
        vec![
            "backup_path",
            "created_at",
            "id",
            "size_bytes",
            "source_path",
            "status",
            "sync_run_id",
        ],
        "the row carries exactly the BKP-004 field set"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the listing journals nothing"
    );
}

#[test]
fn backups_list_refuses_unknown_ids_and_answers_empty_for_known_or_archived_projects() {
    let (_temp, app) = backups_app();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(|tx| {
        let project = seed_project(tx, 1)?;
        let archived = seed_project(tx, 2)?;
        let run = seed_run(tx, &archived, 1)?;
        let record = seed_record(
            tx,
            &archived,
            "Project 2",
            Some(&run),
            SeedRow {
                n: 1,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:01.000Z",
                size_bytes: 64,
            },
        )?;
        eunomia_store::projects::archive(tx, &archived).map_err(seed_error)?;
        Ok((project, archived, record))
    }))
    .expect("the seed transaction commits");
    let (project, archived, record) = seeded;
    let webview = main_webview(&app);

    let unknown: Result<BackupCopyPage, serde_json::Value> = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": "missing" } }),
    );
    let unknown = unknown.expect_err("an unknown project id refuses");
    assert_eq!(unknown["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(unknown["params"]["field"], serde_json::json!("project_id"));
    assert_eq!(
        unknown["params"]["reason"],
        serde_json::json!("no project has this id")
    );

    let empty: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project } }),
    )
    .expect("a known project with no rows answers an empty page");
    assert_eq!(empty.rows, Vec::<BackupCopyRecord>::new());
    assert_eq!(empty.total, 0, "the empty page's total is the honest 0");

    let archived_page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": archived } }),
    )
    .expect("an archived project's history still lists (DB-014)");
    assert_eq!(archived_page.rows.len(), 1);
    assert_eq!(archived_page.total, 1);
    assert_eq!(archived_page.rows[0].id, record.id);
    assert_eq!(archived_page.rows[0].status, "ok");
    assert!(
        journal_of(&database).is_empty(),
        "the listing journals nothing"
    );
}

#[test]
fn backups_list_slices_the_history_and_counts_outside_the_page() {
    let (_temp, app) = backups_app();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(|tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        // Six rows on a real timeline, stamps 5 (newest) … 0
        // (oldest); the insert order is genuinely mixed (newest-first
        // would BE the answer's order and catch nothing) so a page
        // that rode the insertion order instead of the sort key is
        // caught. All `ok`: paging is status-blind (every §6.2 status
        // lists — the newest-first test owns that pin).
        for n in [3, 5, 0, 4, 1, 2] {
            seed_record(
                tx,
                &project,
                "Project 1",
                Some(&run),
                SeedRow {
                    n,
                    status: BackupRecordStatus::Ok,
                    created_at: Box::leak(format!("2026-11-21T12:00:0{n}.000Z").into_boxed_str()),
                    size_bytes: 64,
                },
            )?;
        }
        Ok(project)
    }))
    .expect("the seed transaction commits");
    let project = seeded;
    let webview = main_webview(&app);
    // The fixture's own stamps, newest first — the page windows are
    // asserted against the stamps, never against the code's answer.
    let newest_first_stamps: [&str; 6] = [
        "2026-11-21T12:00:05.000Z",
        "2026-11-21T12:00:04.000Z",
        "2026-11-21T12:00:03.000Z",
        "2026-11-21T12:00:02.000Z",
        "2026-11-21T12:00:01.000Z",
        "2026-11-21T12:00:00.000Z",
    ];
    // The stamps each page served, spelled through a helper so the
    // page assertions read as one shape.
    fn stamps_of(page: &BackupCopyPage) -> Vec<&str> {
        page.rows
            .iter()
            .map(|row| row.created_at.as_str())
            .collect()
    }

    // The first page: the two newest rows; the total counts the whole
    // history, the window notwithstanding.
    let page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project, "limit": 2 } }),
    )
    .expect("the first page succeeds");
    assert_eq!(page.total, 6, "the total counts the whole history");
    assert_eq!(
        stamps_of(&page),
        newest_first_stamps[0..2].to_vec(),
        "offset 0 is the newest page, newest first within it"
    );

    // The middle page: the window slides over the same sort key.
    let page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project, "limit": 2, "offset": 2 } }),
    )
    .expect("the middle page succeeds");
    assert_eq!(page.total, 6);
    assert_eq!(
        stamps_of(&page),
        newest_first_stamps[2..4].to_vec(),
        "the offset windows ride the created_at DESC, id DESC order"
    );

    // The last full-size page can overhang the tail: the remaining
    // row answers.
    let page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project, "limit": 2, "offset": 5 } }),
    )
    .expect("the tail page succeeds");
    assert_eq!(page.total, 6);
    assert_eq!(stamps_of(&page), vec![newest_first_stamps[5]]);

    // An offset past the tail: the honest empty page over an
    // unchanged total.
    let page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project, "limit": 2, "offset": 6 } }),
    )
    .expect("the past-tail page succeeds");
    assert!(
        page.rows.is_empty(),
        "an offset past the tail serves no rows"
    );
    assert_eq!(
        page.total, 6,
        "the empty page's total still counts the whole history"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the paging read journals nothing"
    );
}

#[test]
fn backups_list_serves_the_default_page_limit() {
    let (_temp, app) = backups_app();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(|tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        // Fifty-one rows — one past DEFAULT_PAGE_LIMIT — so the
        // default page is caught either way: a missing default (LIMIT
        // 0), a doubled one, or a dropped LIMIT all fail the count.
        // The stamps climb one second per row (all inside the seed
        // era's minute, which the name builder's `minute: 0` also
        // fixes — name stamp and `created_at` say the same second).
        for n in 0..=50 {
            seed_record(
                tx,
                &project,
                "Project 1",
                Some(&run),
                SeedRow {
                    n,
                    status: BackupRecordStatus::Ok,
                    created_at: Box::leak(
                        format!("2026-11-21T12:{:02}:{:02}.000Z", n / 60, n % 60).into_boxed_str(),
                    ),
                    size_bytes: 64,
                },
            )?;
        }
        Ok(project)
    }))
    .expect("the seed transaction commits");
    let project = seeded;
    let webview = main_webview(&app);

    let page: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project } }),
    )
    .expect("the default page succeeds");
    assert_eq!(
        page.rows.len(),
        50,
        "the absent limit serves DEFAULT_PAGE_LIMIT rows, not the dump"
    );
    assert_eq!(page.total, 51, "the total keeps counting past the page");
    // The default page rides the newest-first order: the newest row
    // first, the newest unserved row second... the last served row is
    // the 50th of the history.
    assert_eq!(page.rows[0].created_at, "2026-11-21T12:00:50.000Z");
    assert_eq!(page.rows[1].created_at, "2026-11-21T12:00:49.000Z");
    assert_eq!(page.rows[49].created_at, "2026-11-21T12:00:01.000Z");

    // The default's tail page: offset 50 serves the one remaining row.
    let tail: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": project, "offset": 50 } }),
    )
    .expect("the default tail page succeeds");
    assert_eq!(tail.rows.len(), 1);
    assert_eq!(tail.rows[0].created_at, "2026-11-21T12:00:00.000Z");
    assert_eq!(tail.total, 51);
    assert!(
        journal_of(&database).is_empty(),
        "the paging read journals nothing"
    );
}

#[test]
fn backups_list_refuses_out_of_range_page_bounds() {
    let (_temp, app) = backups_app();
    let webview = main_webview(&app);

    // limit 0 and limit past MAX: the typed E_VALIDATION naming the
    // field, the value and the reason (the `activity_list` shapes).
    for limit in [0, 501, -3] {
        let refused: Result<BackupCopyPage, serde_json::Value> = invoke(
            &webview,
            "backups_list",
            serde_json::json!({ "query": { "project_id": "p", "limit": limit } }),
        );
        let error = refused.expect_err("an out-of-range limit refuses");
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
        assert_eq!(error["params"]["field"], serde_json::json!("limit"));
        assert_eq!(
            error["params"]["value"],
            serde_json::json!(limit.to_string())
        );
        assert_eq!(
            error["params"]["reason"],
            serde_json::json!("must be between 1 and 500")
        );
    }

    // A negative offset refuses the same way, naming offset.
    let refused: Result<BackupCopyPage, serde_json::Value> = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": "p", "offset": -1 } }),
    );
    let error = refused.expect_err("a negative offset refuses");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("offset"));
    assert_eq!(error["params"]["value"], serde_json::json!("-1"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!("must be 0 or greater")
    );
}

#[test]
fn the_backups_command_answers_honestly_without_a_database() {
    let app = backups_app_without_db();
    let webview = main_webview(&app);
    let listed: Result<BackupCopyPage, serde_json::Value> = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": "p" } }),
    );
    let error = listed.expect_err("the listing refuses without a database");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn the_backups_command_is_registered_once_with_specta() {
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("backups::backups_list").count(),
        1,
        "lib.rs registers `backups::backups_list` once"
    );
}

/// The command maps the store's listing row onto the wire untouched:
/// every store column the tab reaches survives the mapping (the
/// scoping and error arms are the command's own, above).
#[test]
fn the_command_maps_the_store_listing_untouched() {
    let (_temp, app) = backups_app();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(|tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_record(
            tx,
            &project,
            "Project 1",
            Some(&run),
            SeedRow {
                n: 1,
                status: BackupRecordStatus::Pruned,
                created_at: "2026-11-21T12:00:01.000Z",
                size_bytes: 64,
            },
        )?;
        seed_record(
            tx,
            &project,
            "Project 1",
            Some(&run),
            SeedRow {
                n: 2,
                status: BackupRecordStatus::Ok,
                created_at: "2026-11-21T12:00:02.000Z",
                size_bytes: 64,
            },
        )?;
        Ok(project)
    }))
    .expect("the seed transaction commits");
    let store_project = seeded.clone();
    let store_page = tauri::async_runtime::block_on(database.run(move |tx| {
        list_for_project(tx, &store_project, u32::MAX, 0)
            .map_err(crate::db::backup_records_to_app_error)
    }))
    .expect("the store listing succeeds");
    assert_eq!(store_page.records.len(), 2);
    let webview = main_webview(&app);
    let listed: BackupCopyPage = invoke(
        &webview,
        "backups_list",
        serde_json::json!({ "query": { "project_id": seeded } }),
    )
    .expect("the listing succeeds");
    assert_eq!(listed.total as usize, store_page.records.len());
    let store_rows = &store_page.records;
    for (row, store_row) in listed.rows.iter().zip(store_rows.iter()) {
        assert_eq!(row.id, store_row.id);
        assert_eq!(row.sync_run_id, store_row.sync_run_id);
        assert_eq!(row.source_path, store_row.source_path);
        assert_eq!(row.backup_path, store_row.backup_path);
        assert_eq!(
            row.size_bytes,
            u32::try_from(store_row.size_bytes).unwrap_or(u32::MAX)
        );
        assert_eq!(row.status, store_row.status.as_str());
        assert_eq!(row.created_at, store_row.created_at);
    }
}

// ---- `backup_save` (BKP-012, T-353) ------------------------------------

#[test]
fn backup_save_writes_the_copy_byte_for_byte_to_the_chosen_path() {
    let (temp, app, exports) = save_app();
    let data_root = temp.path().to_path_buf();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        let (id, backup_path, copy_path) =
            seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)?;
        Ok((project, id, backup_path, copy_path))
    }))
    .expect("the seed transaction commits");
    let (project, id, backup_path, copy_path) = seeded;

    let destination = exports.join("chosen-name.md");
    let picker = RecordingPicker::new(Some(destination.clone()));
    let seen = picker.recording();

    let answer = picker.drive(&app, id.clone()).expect("the export succeeds");

    // The answer: the path actually written.
    assert_eq!(
        answer.as_deref(),
        Some(destination.display().to_string().as_str()),
        "the answer is the written path"
    );
    // BKP-012's acceptance: the saved file is byte-identical to the
    // copy — read both from disk, never compare in-memory oracles.
    let saved = std::fs::read(&destination).expect("the saved file exists");
    let copy = std::fs::read(&copy_path).expect("the copy file still exists");
    assert_eq!(saved, copy, "the saved file is byte-for-byte the copy");
    assert_eq!(saved, ABC_BYTES, "both files hold the seeded content");
    // The source copy is untouched.
    assert_eq!(
        std::fs::read(&copy_path).expect("the copy survives the export"),
        ABC_BYTES
    );
    // The dialog saw exactly the suggested name BKP-012 spells: the
    // copy's file stem, its creation stamp, the target's extension.
    assert_eq!(
        seen.lock().expect("the recording lock").as_slice(),
        ["AGENTS.backup-20261121T120001000Z.md"],
        "the suggested name is <stem>.backup-<stamp>.<ext> of the copy's own name"
    );
    // An export journals nothing and changes no row (BKP-012: no
    // backup record change, no SYS-005, no journal entry).
    assert!(
        journal_of(&database).is_empty(),
        "the export journals nothing"
    );
    let row = tauri::async_runtime::block_on(
        database.run(move |tx| get(tx, &id).map_err(crate::db::backup_records_to_app_error)),
    )
    .expect("the row reads back")
    .expect("the row exists");
    assert_eq!(
        row.status,
        BackupRecordStatus::Ok,
        "the row keeps its status"
    );
    assert_eq!(row.backup_path, backup_path, "the row keeps its path");
    assert_eq!(row.size_bytes, 3, "the row keeps its size");
    assert_eq!(row.sha256, ABC_SHA256, "the row keeps its digest");
    // No second row appeared: the project's whole history still holds
    // exactly the one row the seed wrote (the round-1 P3-4 fix — a
    // by-id read cannot see a second row, the listing can).
    let count_project = project;
    let count = tauri::async_runtime::block_on(database.run(move |tx| {
        list_for_project(tx, &count_project, u32::MAX, 0)
            .map_err(crate::db::backup_records_to_app_error)
    }))
    .expect("the listing reads back");
    assert_eq!(count.records.len(), 1, "the export added no row");
}

#[test]
fn backup_save_refuses_terminal_status_rows_before_the_dialog_opens() {
    // BKP-012: a terminal-status row refuses with
    // E_RESTORE_SOURCE_MISSING naming the record's status. The pruned
    // row's copy file is deliberately LEFT ON DISK (the lingering
    // shape retention cannot produce but tampering can): the STATUS is
    // the refusal's trigger — a mutation that skips it falls through
    // to the file arms and answers a different code, reddening here.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    // All three terminal statuses (the round-1 P2-2 fix: BKP-012 names
    // every one, and each must be pinned — a mutation that collapses
    // two of them would stay green over a single-status test).
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        let mut rows = Vec::new();
        for (n, status) in [
            (2, BackupRecordStatus::Pruned),
            (3, BackupRecordStatus::Missing),
            (4, BackupRecordStatus::Discarded),
        ] {
            let row = seed_record(
                tx,
                &project,
                "Project 1",
                Some(&run),
                SeedRow {
                    n,
                    status,
                    created_at: "2026-11-21T12:00:04.000Z",
                    size_bytes: 64,
                },
            )?;
            // Each terminal row's own copy file lingers on disk: the
            // STATUS is the refusal's trigger — a mutation that skips
            // it falls through to the file arms and answers a
            // different code, reddening here.
            let lingering = data_root.join(&row.backup_path);
            std::fs::create_dir_all(lingering.parent().expect("the §5.5 layout has a parent"))
                .map_err(|source| {
                    let mut error =
                        crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
                    error.details = Some(crate::errors::ErrorDetails {
                        os_code: source.raw_os_error(),
                        os_kind: Some("TestSetup".to_owned()),
                        os_message: Some(crate::errors::bounded_os_message(&source.to_string())),
                    });
                    error
                })?;
            std::fs::write(&lingering, b"leftover").map_err(|source| {
                let mut error = crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
                error.details = Some(crate::errors::ErrorDetails {
                    os_code: source.raw_os_error(),
                    os_kind: Some("TestSetup".to_owned()),
                    os_message: Some(crate::errors::bounded_os_message(&source.to_string())),
                });
                error
            })?;
            rows.push((row.id, status));
        }
        Ok(rows)
    }))
    .expect("the seed transaction commits");

    for (row_id, status) in seeded {
        let picker = RecordingPicker::new(Some(temp.path().join("never.md")));
        let seen = picker.recording();
        let refusal = picker
            .drive(&app, row_id.clone())
            .expect_err("a terminal-status row refuses the export");

        assert_eq!(
            refusal.code,
            crate::errors::ErrorCode::RestoreSourceMissing,
            "{status:?} refuses with the source-missing code"
        );
        assert_eq!(
            refusal.params.get("status").map(String::as_str),
            Some(status.as_str()),
            "the refusal names the record's status (BKP-012): {status:?}"
        );
        // The wire envelope's full shape (the serialized §7.10 form),
        // pinned on the first status only — the shape is one mapping.
        if status == BackupRecordStatus::Pruned {
            let wire = serde_json::to_value(&refusal).expect("the refusal serializes");
            assert_eq!(wire["code"], serde_json::json!("E_RESTORE_SOURCE_MISSING"));
            assert_eq!(
                wire["message_key"],
                serde_json::json!("errors.restore_source_missing")
            );
            assert_eq!(wire["params"]["status"], serde_json::json!("pruned"));
        }
        // The dialog never opened.
        assert!(
            seen.lock().expect("the recording lock").is_empty(),
            "the {status:?} refusal precedes the dialog"
        );
    }
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
}

#[test]
fn backup_save_refuses_an_unknown_id() {
    let (_temp, app, _exports) = save_app();
    let picker = RecordingPicker::new(None);
    let seen = picker.recording();

    let refusal = picker
        .drive(&app, "no-record-has-this-id".to_owned())
        .expect_err("an unknown id refuses");

    assert_eq!(refusal.code, crate::errors::ErrorCode::Validation);
    assert_eq!(refusal.params.get("field").map(String::as_str), Some("id"));
    assert_eq!(
        refusal.params.get("reason").map(String::as_str),
        Some("no backup record has this id")
    );
    assert!(
        seen.lock().expect("the recording lock").is_empty(),
        "the refusal precedes the dialog"
    );
}

#[test]
fn backup_save_answers_none_when_the_user_cancels() {
    // The cancel answer is `dialog_pick_folder`'s "nothing on cancel"
    // shape: `Ok(None)`, nothing written, nothing journaled.
    let (temp, app, exports) = save_app();
    let data_root = temp.path().to_path_buf();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, _copy_path) = seeded;

    let picker = RecordingPicker::new(None);
    let seen = picker.recording();
    let answer = picker.drive(&app, id).expect("a cancel is not an error");

    assert_eq!(answer, None, "nothing was saved");
    assert_eq!(
        seen.lock().expect("the recording lock").as_slice(),
        ["AGENTS.backup-20261121T120001000Z.md"],
        "the dialog did open, with the suggested name"
    );
    assert!(
        std::fs::read_dir(&exports)
            .expect("the exports folder lists")
            .next()
            .is_none(),
        "cancel writes nothing"
    );
    assert!(journal_of(&database).is_empty(), "cancel journals nothing");
}

#[test]
fn backup_save_refuses_when_the_copy_is_not_the_records_bytes() {
    // The verify-mismatch reading (D-203 (2), §9.5 semantics): a copy
    // whose bytes are not the record's size/sha256 columns is
    // E_VERIFY_FAILED — measured before the dialog and before any
    // destination byte moves, so the user is never asked where to put
    // bytes that are not the record's.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;
    // The copy on disk is substituted: same length, wrong bytes.
    std::fs::write(&copy_path, b"xyz").expect("the substituted copy writes");

    let picker = RecordingPicker::new(Some(temp.path().join("never.md")));
    let seen = picker.recording();
    let refusal = picker
        .drive(&app, id.clone())
        .expect_err("a copy that is not the record's bytes refuses");

    assert_eq!(refusal.code, crate::errors::ErrorCode::VerifyFailed);
    assert_eq!(
        refusal.params.get("id").map(String::as_str),
        Some(id.as_str())
    );
    assert_eq!(
        refusal
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("BackupExportVerifyFailed")
    );
    assert!(
        seen.lock().expect("the recording lock").is_empty(),
        "the refusal precedes the dialog — no destination was ever asked for"
    );
    // The substituted copy is left exactly as the disk holds it (the
    // export refuses; it does not "clean up" a copy it does not own).
    assert_eq!(
        std::fs::read(&copy_path).expect("the copy is untouched"),
        b"xyz"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
}

#[test]
fn backup_save_refuses_a_truncated_copy_before_the_dialog() {
    // The Size-arm twin of the same-size substitution above: the
    // record still names the FIPS "abc" bytes (3 bytes), but the
    // stored copy on disk is truncated to two BEFORE `backup_save`.
    // `check_copy_matches` refuses the short copy by its size arm
    // (BKP-010's size first), and the shell maps BOTH mismatch arms
    // through `export_verify_refusal` — E_VERIFY_FAILED with the
    // record id and the class-only kind, before the dialog and
    // before any destination byte moves. Mutation arm: redirecting
    // the `Size` arm to `source_read_refusal` reds this test.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;
    // Truncated BEFORE the command runs: the record still claims the
    // 3-byte FIPS vector, the file holds only two bytes.
    std::fs::write(&copy_path, b"ab").expect("the truncated copy writes");

    let destination = temp.path().join("never.md");
    let picker = RecordingPicker::new(Some(destination.clone()));
    let seen = picker.recording();
    let refusal = picker
        .drive(&app, id.clone())
        .expect_err("a truncated copy refuses before the dialog");

    assert_eq!(refusal.code, crate::errors::ErrorCode::VerifyFailed);
    assert_eq!(
        refusal.params.get("id").map(String::as_str),
        Some(id.as_str())
    );
    assert_eq!(
        refusal
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("BackupExportVerifyFailed")
    );
    assert!(
        seen.lock().expect("the recording lock").is_empty(),
        "the refusal precedes the dialog — no destination was ever asked for"
    );
    assert!(
        !destination.exists(),
        "nothing was written to the refused destination"
    );
    // The truncated copy is left exactly as the disk holds it (the
    // export refuses; it does not "clean up" a copy it does not own).
    assert_eq!(
        std::fs::read(&copy_path).expect("the copy is untouched"),
        b"ab"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn backup_save_refuses_when_the_ok_rows_file_is_gone_from_disk() {
    // The honest arm §10's row names: the row still says `ok`, the
    // file is gone — the export refuses with E_RESTORE_SOURCE_MISSING
    // and the record KEEPS its stored status (no `missing` transition;
    // that detection is §10's future task).
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, backup_path, copy_path) = seeded;
    std::fs::remove_file(&copy_path).expect("the copy is gone");

    let picker = RecordingPicker::new(Some(temp.path().join("never.md")));
    let seen = picker.recording();
    let refusal = picker
        .drive(&app, id.clone())
        .expect_err("a gone copy refuses");

    assert_eq!(refusal.code, crate::errors::ErrorCode::RestoreSourceMissing);
    assert_eq!(
        refusal.params.get("status").map(String::as_str),
        Some("ok"),
        "the record keeps its stored status, and the refusal names it"
    );
    assert!(
        refusal.params.contains_key("path"),
        "the gone copy's path travels in params (SEC-008: paths may)"
    );
    assert_eq!(
        refusal
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("NotFound")
    );
    assert!(
        seen.lock().expect("the recording lock").is_empty(),
        "the refusal precedes the dialog"
    );
    let row = tauri::async_runtime::block_on(
        database.run(move |tx| get(tx, &id).map_err(crate::db::backup_records_to_app_error)),
    )
    .expect("the row reads back")
    .expect("the row exists");
    assert_eq!(row.status, BackupRecordStatus::Ok, "no status flip");
    assert_eq!(row.backup_path, backup_path, "no row change at all");
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
}

#[test]
#[cfg(unix)]
fn backup_save_refuses_a_save_path_the_wire_cannot_carry() {
    // The round-1 P2-3 fix's pin: a destination whose text is not
    // valid UTF-8 (Unix `FilePath::into_path` can hand one back) is
    // refused BEFORE the write — no file lands at a location the
    // answer could only misname (`display()` would silently replace
    // the offending bytes). The D-086 dialog-boundary posture,
    // `dialog_pick_folder`'s twin.
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;

    let (temp, app, exports) = save_app();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, _copy_path) = seeded;

    // An ABSOLUTE destination under the temp root with a non-UTF-8
    // file name (the round-2 P2-1 fix: a bare relative name would be
    // refused by the §9.5 no-parent check anyway, so the "nothing was
    // written" half could not see a write-first mutation's output — a
    // writable parent makes the write POSSIBLE, and the refusal's job
    // is to prevent it).
    let destination = exports.join(OsString::from_vec(b"chosen-\xff.md".to_vec()));
    let picker = RecordingPicker::new(Some(destination.clone()));
    let refusal = picker
        .drive(&app, id)
        .expect_err("a path the wire cannot carry refuses");

    assert_eq!(refusal.code, crate::errors::ErrorCode::Validation);
    assert_eq!(
        refusal.params.get("field").map(String::as_str),
        Some("path")
    );
    assert!(
        refusal.params.contains_key("reason"),
        "the refusal names why the path is refused"
    );
    // Nothing was written: the exact destination does not exist (the
    // write never ran — the P2-3 claim, now falsifiable)…
    assert!(
        !destination.exists(),
        "the refused path was never written: {}",
        destination.display()
    );
    // …and no file with those bytes exists anywhere under the temp
    // root.
    let mut written = Vec::new();
    for entry in walkdir(temp.path()) {
        if entry.is_file()
            && entry
                .file_name()
                .is_some_and(|name| name.to_string_lossy().contains("chosen"))
        {
            written.push(entry);
        }
    }
    assert!(
        written.is_empty(),
        "the refused path was never written: {written:?}"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
}

/// Every path under `root`, recursively — the refusal tests' "nothing
/// was written" oracle (a plain walk; the scan machinery is the
/// feature under test elsewhere).
fn walkdir(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).expect("the temp tree lists") {
            let path = entry.expect("the entry reads").path();
            if path.is_dir() {
                stack.push(path);
            } else {
                found.push(path);
            }
        }
    }
    found
}

#[test]
fn backup_save_refuses_a_copy_corrupted_after_the_verify() {
    // D-551 reading 1, T-650/D-621 form: the written bytes are
    // verified against the record BEFORE the publish. The
    // pre-dialog check and the streaming write are two passes over
    // the file — not the same bytes — so the write seam's tee
    // compares its count and digest against the record before the
    // replace: a copy corrupted between the passes refuses
    // `E_VERIFY_FAILED` with nothing written. The dialog seam is
    // the natural interleave point (in production the dialog IS
    // the user think-time between the passes); the pin drives it
    // with a picker that corrupts the copy at the consultation
    // instant. The corruption is SAME-SIZE, so the written-bytes
    // size check passes and the DIGEST comparison — the tee arm —
    // is what catches the swap (removing the seam's pre-publish
    // gate lets the corrupt bytes land and reds this test).
    let (temp, app, exports) = save_app();
    let data_root = temp.path().to_path_buf();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;

    let destination = exports.join("chosen-name.md");
    let copy_for_picker = copy_path.clone();
    let destination_for_picker = destination.clone();
    let result = tauri::async_runtime::block_on(crate::backups::backup_save_with(
        app.handle().clone(),
        id,
        move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, _suggested: &str| {
            // Same size as the seeded FIPS "abc" bytes: the digest
            // arm of the write-time check is the one that fires.
            std::fs::write(&copy_for_picker, b"xyz")
                .expect("corrupting the copy at the dialog instant must work");
            Ok(Some(destination_for_picker))
        },
    ));
    let refusal = result.expect_err("a copy corrupted after the verify must refuse");

    assert_eq!(refusal.code, crate::errors::ErrorCode::VerifyFailed);
    assert!(
        !destination.exists(),
        "nothing was written to the chosen path"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn backup_save_refuses_a_copy_truncated_after_the_verify() {
    // The Size-arm twin of `backup_save_refuses_a_copy_corrupted_after_the_verify`
    // above: the picker truncates the copy at the dialog instant (the
    // between-passes interleave the dialog models), so the tee counts
    // two written bytes against the record's three. The written-bytes
    // COUNT check — the tee's Size arm — is what catches the short
    // stream before the publish, in contrast to the same-size swap
    // above, which passes the count and hits the tee's DIGEST arm.
    // Both arms refuse on the wire as `E_VERIFY_FAILED` with the
    // destination untouched; a regression that lets the tee's
    // pre-publish gate pass publishes the short bytes and step 6 only
    // reports the mismatch AFTER the destination exists — the
    // destination-not-exists pin is the falsifiable half.
    let (temp, app, exports) = save_app();
    let data_root = temp.path().to_path_buf();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;

    let destination = exports.join("chosen-name.md");
    let copy_for_picker = copy_path.clone();
    let destination_for_picker = destination.clone();
    let result = tauri::async_runtime::block_on(crate::backups::backup_save_with(
        app.handle().clone(),
        id,
        move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, _suggested: &str| {
            // Truncated at the dialog instant: fewer bytes than the
            // record's 3-byte FIPS "abc" vector — the tee's written-
            // bytes count (Size arm) fires.
            std::fs::write(&copy_for_picker, b"ab")
                .expect("truncating the copy at the dialog instant must work");
            Ok(Some(destination_for_picker))
        },
    ));
    let refusal = result.expect_err("a copy truncated after the verify must refuse");

    assert_eq!(refusal.code, crate::errors::ErrorCode::VerifyFailed);
    assert!(
        !destination.exists(),
        "nothing was written to the chosen path"
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn backup_save_refuses_a_copy_deleted_after_the_verify() {
    // The second pass's NotFound arm (round-1 P3-1): a copy deleted
    // at the dialog instant — the between-passes vanish race the
    // `source_read_refusal` family models — refuses
    // `E_RESTORE_SOURCE_MISSING` with the record's stored status, the
    // same envelope as the gone-before-the-check case, and nothing
    // is written.
    let (temp, app, exports) = save_app();
    let data_root = temp.path().to_path_buf();
    std::fs::create_dir(&exports).expect("the exports folder creates");
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;

    let destination = exports.join("chosen-name.md");
    let copy_for_picker = copy_path.clone();
    let destination_for_picker = destination.clone();
    let result = tauri::async_runtime::block_on(crate::backups::backup_save_with(
        app.handle().clone(),
        id,
        move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, _suggested: &str| {
            std::fs::remove_file(&copy_for_picker)
                .expect("deleting the copy at the dialog instant must work");
            Ok(Some(destination_for_picker))
        },
    ));
    let refusal = result.expect_err("a copy deleted after the verify must refuse");

    assert_eq!(refusal.code, crate::errors::ErrorCode::RestoreSourceMissing);
    assert_eq!(
        refusal.params.get("status").map(String::as_str),
        Some("ok"),
        "the record keeps its stored status, and the refusal names it"
    );
    assert!(
        !destination.exists(),
        "nothing was written to the chosen path"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
#[cfg(unix)]
fn backup_save_refuses_a_fifo_swapped_in_after_the_verify() {
    // Round-1 P2-1 (T-650/D-621 form): BOTH of the export's opens
    // pass an entry-kind gate — the pre-dialog check's gate lives
    // inside the fs crate's `check_copy_matches`, and the export's
    // own gate covers its post-dialog open; a special file swapped
    // in at the dialog instant must be refused before that open —
    // an open-for-read on an empty FIFO blocks (the D-131
    // host-verified fact), so a gate regression must fail THIS test
    // loudly instead of hanging the harness: the call runs on a
    // worker thread and the assertion waits behind a bounded receive
    // (the fs crate's own FIFO-gate test shape). The refusal is the
    // source-missing family, the record keeps its stored status.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;

    let picker_copy = copy_path.clone();
    let (settled, watchdog) = std::sync::mpsc::channel();
    let worker_app = app.handle().clone();
    let worker = std::thread::spawn(move || {
        let result = tauri::async_runtime::block_on(crate::backups::backup_save_with(
            worker_app,
            id,
            move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, _suggested: &str| {
                // The swap at the dialog instant: the pre-dialog
                // check has already streamed the regular file; the
                // entry behind the stored path is a FIFO now.
                std::fs::remove_file(&picker_copy).expect("removing the seeded copy must work");
                let status = std::process::Command::new("mkfifo")
                    .arg(&picker_copy)
                    .status()
                    .expect("running mkfifo must work");
                assert!(status.success(), "mkfifo must create the fixture");
                Ok(Some(std::env::temp_dir().join("never-t-642-swap.md")))
            },
        ));
        settled.send(result).expect("the channel must be alive");
    });
    let refusal = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
        Ok(result) => result.expect_err("a swapped-in FIFO must be refused"),
        Err(_) => panic!(
            "the post-dialog entry-kind gate regressed: the export did \
             not settle within 60 s — the FIFO open is blocking the export"
        ),
    };

    assert_eq!(refusal.code, crate::errors::ErrorCode::RestoreSourceMissing);
    assert_eq!(
        refusal.params.get("status").map(String::as_str),
        Some("ok"),
        "the record keeps its stored status, and the refusal names it"
    );
    // The worker finished its send; joining only reaps it.
    worker.join().expect("the export worker must not panic");
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
#[cfg(unix)]
fn backup_save_refuses_a_fifo_copy_instead_of_blocking() {
    // D-551 reading 2 (T-650/D-621 form): the check seam's
    // entry-kind gate (inside `check_copy_matches`) runs BEFORE
    // its open — an open-for-read on an empty FIFO blocks (the D-131
    // host-verified fact the watch-pass audit filed), so a gate
    // regression must fail THIS test loudly instead of hanging the
    // harness: the call runs on a worker thread and the assertion
    // waits behind a bounded receive (the fs crate's own
    // FIFO-gate test shape). The refusal is the source-missing family
    // (the copy cannot be read at all), the record keeps its stored
    // status.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, copy_path) = seeded;
    // The copy file becomes the FIFO fixture: the record's row and
    // the §5.5 layout path stay as seeded, the entry behind them does
    // not.
    std::fs::remove_file(&copy_path).expect("the seeded copy is replaced");
    let status = std::process::Command::new("mkfifo")
        .arg(&copy_path)
        .status()
        .expect("running mkfifo must work");
    assert!(status.success(), "mkfifo must create the fixture");

    let picker_copy = copy_path.clone();
    let (settled, watchdog) = std::sync::mpsc::channel();
    let worker_app = app.handle().clone();
    let worker = std::thread::spawn(move || {
        let result = tauri::async_runtime::block_on(crate::backups::backup_save_with(
            worker_app,
            id,
            move |_app: &tauri::AppHandle<tauri::test::MockRuntime>, _suggested: &str| {
                let _ = &picker_copy;
                Ok(Some(std::env::temp_dir().join("never-t-642.md")))
            },
        ));
        settled.send(result).expect("the channel must be alive");
    });
    let refusal = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
        Ok(result) => result.expect_err("a FIFO copy must be refused"),
        Err(_) => panic!(
            "the entry-kind gate regressed: the export did not settle \
             within 60 s — the FIFO open is blocking the export"
        ),
    };

    assert_eq!(refusal.code, crate::errors::ErrorCode::RestoreSourceMissing);
    assert_eq!(
        refusal.params.get("status").map(String::as_str),
        Some("ok"),
        "the record keeps its stored status, and the refusal names it"
    );
    assert!(
        refusal.params.contains_key("path"),
        "the refused copy's path travels in params (SEC-008: paths may)"
    );
    // The worker finished its send; joining only reaps it.
    worker.join().expect("the export worker must not panic");
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn backup_save_refuses_a_refused_write() {
    // §9.5's write failing maps through the shared `write_code` table
    // (D-203 (2)): a destination whose folder does not exist makes the
    // staging create fail — E_WRITE_FAILED, the destination path in
    // params, the OS facts in details.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)
    }))
    .expect("the seed transaction commits");
    let (id, _backup_path, _copy_path) = seeded;

    // A destination in a folder that does not exist: §9.5's staging
    // create refuses (the T-F7 shape), and the module's own tests
    // prove the old-file-stays-whole half; this pins the command's
    // mapping of the refusal.
    let destination = temp.path().join("no-such-folder").join("chosen.md");
    let picker = RecordingPicker::new(Some(destination.clone()));
    let refusal = picker
        .drive(&app, id)
        .expect_err("a refused write refuses the export");

    assert_eq!(refusal.code, crate::errors::ErrorCode::WriteFailed);
    assert_eq!(
        refusal.params.get("path").map(String::as_str),
        Some(destination.display().to_string().as_str())
    );
    assert!(
        journal_of(&database).is_empty(),
        "the refusal journals nothing"
    );
}

#[test]
fn backup_save_refuses_a_corrupt_backup_path_cell() {
    // A stored `backup_path` that does not spell the §5.5 grammar is
    // the corrupt-cell envelope (the `backup_records` Member posture):
    // the layout is validated BEFORE the join, so a tampered absolute
    // path never reaches the filesystem.
    let (temp, app, _exports) = save_app();
    let data_root = temp.path().to_path_buf();
    let database = database_of(&app);
    let seeded = tauri::async_runtime::block_on(database.run(move |tx| {
        let project = seed_project(tx, 1)?;
        let run = seed_run(tx, &project, 1)?;
        let (id, _path, _copy) = seed_verifiable_copy(tx, &data_root, &project, "Project 1", &run)?;
        tx.execute(
            "UPDATE backup_records SET backup_path = '/etc/passwd' WHERE id = ?1",
            rusqlite::params![&id],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(id)
    }))
    .expect("the seed transaction commits");
    let id = seeded;

    let picker = RecordingPicker::new(Some(temp.path().join("never.md")));
    let seen = picker.recording();
    let refusal = picker
        .drive(&app, id)
        .expect_err("a corrupt backup_path cell refuses");

    assert_eq!(refusal.code, crate::errors::ErrorCode::DbLocked);
    assert_eq!(
        refusal
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("BackupRecordsCorrupt")
    );
    assert_eq!(
        refusal
            .details
            .as_ref()
            .and_then(|details| details.os_message.as_deref()),
        Some("a stored backup_path cell does not spell a §5.5 backup name"),
        "the class-only sentence (D-423's fold's byte-identity oracle at \
         message granularity, the db twin's shape)"
    );
    assert!(
        seen.lock().expect("the recording lock").is_empty(),
        "the refusal precedes the dialog"
    );
}

#[test]
fn the_backup_save_command_answers_honestly_without_a_database() {
    let app = save_app_without_db();
    let webview = main_webview(&app);
    let saved: Result<Option<String>, serde_json::Value> =
        invoke(&webview, "backup_save", serde_json::json!({ "id": "any" }));
    let error = saved.expect_err("the export refuses without a database");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn the_backup_save_unknown_id_refusal_travels_the_wire() {
    // The registered production wrapper over the mock IPC harness:
    // the unknown-id refusal never reaches the dialog seam, so the
    // full wire envelope — code, message_key, params — is pinned end
    // to end through the registration the app ships.
    let (_temp, app, _exports) = save_app();
    let webview = main_webview(&app);
    let saved: Result<Option<String>, serde_json::Value> = invoke(
        &webview,
        "backup_save",
        serde_json::json!({ "id": "missing" }),
    );
    let error = saved.expect_err("an unknown id refuses over the wire");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!("no backup record has this id")
    );
}

#[test]
fn the_backup_save_command_is_registered_once_with_specta() {
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("backups::backup_save").count(),
        1,
        "lib.rs registers `backups::backup_save` once"
    );
}

// ---- the structural unity pin: one layout → OS helper -------------

/// The needle that matches a call of the shared helper
/// (`eunomia_core::backup_name::backup_os_path`), built with
/// `concat!` so the pin's own source text — a walked file — cannot
/// count itself (the D-235 pin's lesson; the import lines carry no
/// `(`, so only call sites match).
const HELPER_CALL: &str = concat!("backup_os_path", "(");

/// The four §5.5 layout → OS-path sites (grep-verified at T-393's
/// taking; D-236 named the class, the migration landed in it) with
/// the one-shot join shape each used to carry — the bypass spellings
/// the pin forbids, `concat!`-built for the same self-count reason.
/// The needle pairs are (file suffix within the workspace, required
/// helper calls, forbidden bypass spellings).
const SITES: [(&str, &str, usize, &[&str]); 4] = [
    (
        "crates/eunomia-fs/src/backup.rs",
        "the BackupCopy constructor",
        1,
        &[concat!("for component in relative_path", ".split('/')")],
    ),
    (
        "src-tauri/src/sync/phase2.rs",
        "the phase-2 dedup probe",
        2,
        &[concat!("data_dir.join(&checked", ".backup_path)")],
    ),
    (
        "crates/eunomia-store/src/backup_retention.rs",
        "the retention prune target",
        1,
        &[concat!("data_dir", ".join(relative)")],
    ),
    (
        "src-tauri/src/backups.rs",
        "the export's copy read",
        1,
        &[concat!("data_dir.join(&record", ".backup_path)")],
    ),
];

/// The layout vocabulary a bypass join would name in its argument:
/// the stored column (`backup_path`), the builder's local
/// (`relative_path`), the retention's former local (`relative`), the
/// layout itself (`layout`). The generic scan (layer 3) treats any
/// production `join(` whose argument window carries one of these as
/// a layout → OS join outside the helper — `concat!`-style self-
/// counting does not apply here: the vocabulary is common prose, so
/// the pin strips comments first and scans only code, and this test
/// file is exempt from layer 3 as a test file.
const JOIN_VOCABULARY: [&str; 4] = ["backup_path", "relative_path", "relative", "layout"];

/// The layer-3 test-file exemption, separator-agnostic on purpose: the
/// walker's own output MIXES separators — the roots are joined with
/// forward-slash literals (`src-tauri/../crates`,
/// `config_tests::workspace_rust_sources`) while `read_dir` appends the
/// platform's separator — so a Windows walk hands this filter
/// `…\src-tauri\../crates\eunomia-store\tests\backup_records.rs`, and CI
/// run 46183022482 reddened the pin exactly there: the raw
/// `contains("/tests/")` spelling matched only the Linux walk, the
/// store's tests directory slipped the exemption, and its legitimate
/// test-side `join` over `backup_path` tripped the vocabulary scan.
/// Both separators are split here rather than delegating to
/// `Path::components` because the pin below must drive the Windows
/// spellings on a Unix host, where `components` does not split `\`.
/// The Unix cost of the both-separator split is an over-exemption only
/// (a file whose NAME carries a literal `\tests\` would be skipped by
/// layer 3 — layers 1-2 are unaffected, and no walked workspace name
/// contains a backslash); the exemption's two arms keep their Linux
/// semantics: an exact `tests` path segment, or a `*_tests.rs` file
/// name.
fn is_test_source(file: &std::path::Path) -> bool {
    let text = file.to_string_lossy();
    let segments: Vec<&str> = text
        .split(['/', '\\'])
        .filter(|segment| !segment.is_empty())
        .collect();
    segments.contains(&"tests")
        || segments
            .iter()
            .any(|segment| segment.ends_with("_tests.rs"))
}

#[test]
fn every_backup_layout_os_path_site_goes_through_the_shared_helper() {
    // The D-236 lesson encoded as structure (T-393): the class of
    // bugs CI run 46046771869 caught — four sites spelling the §5.5
    // layout → OS-path transformation four ways, one of them the
    // one-shot string join that failed Windows — closes only when
    // every site calls the ONE helper. Source-scan form (the
    // sibling scans' precision): comments stripped — the prose
    // naming the needles lives in doc comments and must not trip
    // the pin — string literals kept (over-detection, a red pin, a
    // conscious edit). Three layers:
    //
    // 1. the helper has exactly ONE definition across the whole
    //    workspace (a duplicated helper is a second spelling of the
    //    class being closed);
    // 2. each of the four enumerated sites calls the helper its
    //    exact number of times and carries none of its former bypass
    //    spellings (the counts are file-wide, test code included —
    //    a test planting one of these shapes reddens the pin
    //    deliberately: a conscious edit, never a silent narrowing);
    // 3. a generic scan over every walked source's production
    //    prefix (test files exempt wholesale; a production file's
    //    `#[cfg(test)]` tail exempt — the house shape keeps tests
    //    last): a `join(` whose argument window names the layout
    //    vocabulary is a layout → OS join outside the helper — a
    //    new fifth site or a parallel spell beside a helper call —
    //    wherever it hides. A genuinely new site extends `SITES`
    //    and joins through the helper consciously; the scan does
    //    not pretend to know it in advance.
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );

    // Layer 1: one definition, workspace-wide.
    let definition_needle = concat!("pub fn backup_os_path", "(");
    let definitions = files
        .iter()
        .map(|file| {
            let text = std::fs::read_to_string(file).expect("a walked source must be readable");
            crate::config_tests::strip_comments(&text)
                .matches(definition_needle)
                .count()
        })
        .sum::<usize>();
    assert_eq!(
        definitions, 1,
        "the layout → OS transformation must have exactly ONE definition across \
         the workspace — a duplicated helper is a second spelling of the class \
         this pin closes"
    );

    // Layer 2: the four enumerated sites, exactly as migrated.
    for (suffix, role, required, forbidden) in SITES {
        let file = files
            .iter()
            .find(|file| file.ends_with(suffix))
            .unwrap_or_else(|| {
                panic!(
                    "the site file {suffix} ({role}) must exist — a moved or \
                        renamed site edits this pin consciously"
                )
            });
        let text = std::fs::read_to_string(file).expect("a site file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let calls = stripped.matches(HELPER_CALL).count();
        assert_eq!(
            calls, required,
            "{role} ({suffix}) must call the shared helper exactly {required} time(s); \
             a bypass spell (one-shot join, hand-rolled split) reddens this pin — \
             that is its purpose"
        );
        for needle in forbidden {
            assert_eq!(
                stripped.matches(needle).count(),
                0,
                "{role} ({suffix}) carries its own join spelling again ({needle:?}) — \
                 the transformation must go through backup_os_path"
            );
        }
    }

    // Layer 3: the generic bypass scan over production sources —
    // each file's production PREFIX (everything before its
    // `#[cfg(test)]` module: the house shape keeps tests last, so
    // the prefix is the production code; a test-world join or a
    // restructure edits this pin consciously). The exemption is
    // [`is_test_source`], separator-agnostic per its own record.
    for file in &files {
        if is_test_source(file) {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a walked source must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let production = stripped.split("#[cfg(test)]").next().unwrap_or("");
        let mut rest = production;
        while let Some(position) = rest.find(concat!("join", "(")) {
            // The argument window: the next 64 characters after the
            // paren (chars, not bytes — no UTF-8 boundary slicing).
            let window: String = rest[position + 5..].chars().take(64).collect();
            for word in JOIN_VOCABULARY {
                assert!(
                    !window.contains(word),
                    "{} joins over the layout vocabulary ({word}) — the layout → \
                     OS transformation must go through backup_os_path (a new site \
                     extends this pin's site table consciously)",
                    file.display()
                );
            }
            rest = &rest[position + 5..];
        }
    }
}

#[test]
fn the_layer_three_test_exemption_is_separator_agnostic() {
    // CI 46183022482 (windows-latest): the exemption's old
    // `contains("/tests/")` spelling let the store's tests directory
    // through the Windows walk — the pin reddened at layer 3 on
    // legitimate test-side joins. The Linux tree cannot produce the
    // Windows walk, so this pin drives the filter directly with BOTH
    // separator spellings; its first vector is the run's panic path
    // verbatim (the walker's mixed-separator output, an external
    // oracle), and every tests spelling — mixed, backslash,
    // forward-slash, and the `*_tests.rs` filename arm — must be
    // exempt while every production spelling stays scanned.
    let exempt = [
        r"D:\a\EunomiaSync\EunomiaSync\src-tauri\../crates\eunomia-store\tests\backup_records.rs",
        r"D:\a\EunomiaSync\EunomiaSync\crates\eunomia-store\tests\backup_records.rs",
        "/home/runner/work/EunomiaSync/crates/eunomia-store/tests/backup_records.rs",
        r"D:\a\EunomiaSync\EunomiaSync\src-tauri\src\backups_tests.rs",
        "/home/runner/work/EunomiaSync/src-tauri/src/backups_tests.rs",
    ];
    for path in exempt {
        assert!(
            is_test_source(std::path::Path::new(path)),
            "a tests path must be exempt under either separator spelling: {path}"
        );
    }
    let scanned = [
        r"D:\a\EunomiaSync\EunomiaSync\crates\eunomia-store\src\backup_retention.rs",
        r"D:\a\EunomiaSync\EunomiaSync\src-tauri\../crates\eunomia-fs\src\backup.rs",
        r"D:\a\EunomiaSync\EunomiaSync\src-tauri\src\sync\phase2.rs",
        r"D:\a\EunomiaSync\EunomiaSync\src-tauri\src\backups.rs",
        "/home/runner/work/EunomiaSync/src-tauri/src/backups.rs",
        "/home/runner/work/EunomiaSync/crates/eunomia-store/src/backup_retention.rs",
    ];
    for path in scanned {
        assert!(
            !is_test_source(std::path::Path::new(path)),
            "a production path must stay scanned under either separator spelling: {path}"
        );
    }

    // The wiring half: this pin drives the filter directly, so the
    // layer-3 loop's own call is pinned by source shape — the loop must
    // route its exemption through the helper, and the old
    // separator-sensitive spelling is forbidden file-wide (the
    // `concat!` split keeps this pin's own needle text from counting
    // itself — the D-235 lesson). A revert that re-inlines the old
    // closure AT THE CALL SITE — invisible to the filter vectors above
    // on the Linux walk — reddens here: the run's failure class stays
    // falsifiable on this tree end to end.
    let own = crate::config_tests::strip_comments(include_str!("backups_tests.rs"));
    assert_eq!(
        own.matches(concat!("if is_test_source", "(file)")).count(),
        1,
        "the layer-3 loop must route its exemption through \
         is_test_source — the filter this pin drives"
    );
    assert_eq!(
        own.matches(concat!("contains", "(\"/tests/\")")).count(),
        0,
        "the separator-sensitive spelling must not return anywhere in \
         this file (the run's failure was exactly this filter, inlined)"
    );
}
