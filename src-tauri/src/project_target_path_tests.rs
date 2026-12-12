//! Mock-IPC behavior tests for `project_target_path` (T-407, §7.10).
//!
//! The oracle is the card's own done-when: the answer is the §9.4
//! phase-1-step-2 target path — the ONE join spelling
//! `project_build_preview` answers its field with — carried by a
//! light read that looks the row up alone (no §9.1 snapshot, no
//! §9.2/§9.3 text built), journals nothing, stays readable during a
//! held sync, refuses an id no ACTIVE project answers with the
//! preview's envelope, and answers recovery mode honestly.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::Manager;
use tauri::test::{mock_builder, mock_context, noop_assets};

use eunomia_store::projects::NewProject;
use eunomia_store::settings::{BaseName, Scheme};

// ---- the harness ------------------------------------------------------

/// A mock app with the command registered over a fresh database in a
/// temp data root, and the `repos/` root the fixtures live under.
fn target_path_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    PathBuf,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    crate::data_dirs::ensure_data_layout(temp.path()).expect("the data layout must be creatable");
    let database =
        crate::db::Db::open(temp.path()).expect("a fresh database must open in the temp root");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::project_target_path::project_target_path
        ])
        .build(mock_context(noop_assets()))
        .expect("the mock app must build");
    app.manage(database);
    // The sync-running flag the held-sync pin's `begin_sync` reads
    // (the preview battery's shape).
    app.manage(crate::sync::running::SyncRunning::new());
    let repos = temp.path().join("repos");
    fs::create_dir(&repos).expect("the repos root must be creatable");
    (temp, app, repos)
}

/// A mock app with the command registered and NO database managed —
/// the recovery-mode shape.
fn databaseless_app() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::project_target_path::project_target_path
        ])
        .build(mock_context(noop_assets()))
        .expect("the mock app must build")
}

fn database_of(app: &tauri::App<tauri::test::MockRuntime>) -> crate::db::Db {
    app.state::<crate::db::Db>().inner().clone()
}

fn main_webview(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> tauri::WebviewWindow<tauri::test::MockRuntime> {
    tauri::WebviewWindowBuilder::new(app, "main", Default::default())
        .build()
        .expect("the mock main webview must build")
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
            .expect("the success payload deserializes into the command DTO")),
        Err(error) => Err(error),
    }
}

/// Invokes the target-path command over mock IPC.
fn invoke_target_path(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    project_id: &str,
) -> Result<crate::project_target_path::TargetPath, serde_json::Value> {
    invoke(
        webview,
        "project_target_path",
        serde_json::json!({ "projectId": project_id }),
    )
}

/// Maps a store seeding failure onto the app's wire shape (the
/// assignments suite's `seed_error`).
fn seed_error(error: eunomia_store::library::LibraryError) -> crate::errors::AppError {
    crate::db::sqlite_error_to_app_error(match error {
        eunomia_store::library::LibraryError::Sql(source) => source,
        other => rusqlite::Error::InvalidParameterName(other.to_string()),
    })
}

/// Seeds a project row over a real repo folder (`repos/repo-<n>`),
/// with the scheme and base name the caller pins. Returns
/// `(project_id, canonical_repo)`.
fn seed_repo_project(
    app: &tauri::App<tauri::test::MockRuntime>,
    repos: &Path,
    n: usize,
    scheme: Scheme,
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

/// The action_log row count — the read's no-journal pin's oracle.
fn journal_size(app: &tauri::App<tauri::test::MockRuntime>) -> i64 {
    tauri::async_runtime::block_on(database_of(app).run(|tx| {
        tx.query_row("SELECT COUNT(*) FROM action_log", [], |row| row.get(0))
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("the journal count must read")
}

// ---- the answer's spelling ---------------------------------------------

#[test]
fn the_answer_is_the_phase_1_step_2_path_spelling_scheme_a() {
    // The card's oracle: the path alone, spelled exactly as
    // `project_build_preview` spells its field — the stored
    // (canonical) root joined with the scheme's file name (§9.4
    // phase 1 step 2). The read leaves no file and no journal row
    // behind (reading is not an event, D-051).
    let (_temp, app, repos) = target_path_app();
    let (project, repo) = seed_repo_project(&app, &repos, 1, Scheme::A, BaseName::AgentsMd);
    let webview = main_webview(&app);
    let journal_before = journal_size(&app);

    let answer = invoke_target_path(&webview, &project)
        .expect("the path read over the active project must succeed");
    assert_eq!(
        journal_size(&app),
        journal_before,
        "a read journals nothing (D-051: reading is not an event)"
    );
    assert!(
        !repo.join("AGENTS.md").exists(),
        "the read writes no file — the next sync owns the target"
    );
    assert_eq!(
        answer.target_path,
        repo.join("AGENTS.md")
            .to_str()
            .expect("the target is UTF-8"),
        "the answer carries §9.4 phase 1 step 2's path spelling"
    );
}

#[test]
fn the_scheme_c_answer_is_the_stem_project_md_spelling() {
    // The one-spelling pin: scheme C's target is `<STEM>.project.md`
    // — the same conversion the sync's build and the preview's answer
    // spell (the D-149 join; a mutant that joins `base_name` under
    // every scheme reddens exactly here).
    let (_temp, app, repos) = target_path_app();
    let (project, repo) = seed_repo_project(&app, &repos, 2, Scheme::C, BaseName::ClaudeMd);
    let webview = main_webview(&app);

    let answer = invoke_target_path(&webview, &project)
        .expect("the path read over the scheme-C project must succeed");
    assert!(
        !repo.join("CLAUDE.project.md").exists(),
        "the read writes no file — the next sync owns the target"
    );
    assert_eq!(
        answer.target_path,
        repo.join("CLAUDE.project.md")
            .to_str()
            .expect("the target is UTF-8"),
        "scheme C's target is the <STEM>.project.md spelling"
    );
}

// ---- the refusals -------------------------------------------------------

#[test]
fn an_archived_or_unknown_id_is_the_preview_refusal() {
    // The card pins the envelope: the same one `project_build_preview`
    // refuses with — the typed `E_VALIDATION` naming `project_id`, the
    // caller's id echoed bounded (D-115's cap on the caller's
    // unbounded webview string), the class-only reason. The store's
    // by-id reader serves archived rows, so the state check is the
    // decision point: a mutant that drops it answers the archived arm.
    let (_temp, app, repos) = target_path_app();
    let (project, _repo) = seed_repo_project(&app, &repos, 3, Scheme::A, BaseName::AgentsMd);
    let project_id = project.clone();
    let _ = tauri::async_runtime::block_on(database_of(&app).run(move |tx| {
        eunomia_store::projects::archive(tx, &project)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("archiving the seeded project must work");
    let webview = main_webview(&app);

    for (id, expected_value) in [
        (project_id.as_str(), project_id.as_str()),
        ("no-such-project", "no-such-project"),
        // A 70-character id: the echo is bounded to 64 code points
        // plus the count (D-115's arithmetic).
        (
            &"x".repeat(70),
            &format!("{} (+6 more code points)", "x".repeat(64)),
        ),
    ] {
        let error = invoke_target_path(&webview, id)
            .expect_err("an id naming no active project must be refused");
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
        assert_eq!(error["params"]["field"], serde_json::json!("project_id"));
        assert_eq!(
            error["params"]["value"],
            serde_json::json!(expected_value),
            "the refusal echoes the caller's id bounded"
        );
        assert_eq!(
            error["params"]["reason"],
            serde_json::json!("no active project has this id")
        );
    }
}

// ---- cross-cutting pins -------------------------------------------------

#[test]
fn the_path_read_survives_a_world_the_snapshot_cannot_assemble() {
    // The card's performance point, made falsifiable: the route is
    // the row lookup alone — NOT the §9.1 snapshot. The world here
    // holds a bare active instruction (created without its main
    // variant — the DB-010 state), which `build_snapshot::read`
    // refuses with `Invalid`: exactly the weight this command must
    // not pay for a path. A mutant that routes the read through the
    // snapshot — the preview's old shape, whose error propagation or
    // active-list lookup this test's world breaks — reddens here; the
    // untouched project's row answers regardless.
    let (_temp, app, repos) = target_path_app();
    let (project, repo) = seed_repo_project(&app, &repos, 5, Scheme::A, BaseName::AgentsMd);
    tauri::async_runtime::block_on(database_of(&app).run(|tx| {
        eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title: "Bare" },
        )
        .map(|_| ())
        .map_err(seed_error)
    }))
    .expect("seeding the bare instruction must work");
    let webview = main_webview(&app);

    let answer = invoke_target_path(&webview, &project)
        .expect("the row-lookup read must not pay the snapshot's validation");
    assert_eq!(
        answer.target_path,
        repo.join("AGENTS.md")
            .to_str()
            .expect("the target is UTF-8"),
        "the path answers over a world the snapshot route would refuse"
    );
}

#[test]
fn the_read_is_readable_during_a_held_sync() {
    // §7.10's "a read, no SYS-005 gate" (the sentence this task adds
    // beside the preview's): while a sync holds the global flag, the
    // path read still answers — the moment-of-read fact a mid-run
    // `projects_list` serves the same way.
    let (_temp, app, repos) = target_path_app();
    let (project, repo) = seed_repo_project(&app, &repos, 4, Scheme::C, BaseName::AgentsMd);
    let webview = main_webview(&app);
    let guard =
        crate::sync::state::begin_sync(app.handle()).expect("the test's flag must be free to take");

    let answer = invoke_target_path(&webview, &project)
        .expect("the read is a read: no SYS-005 refusal while a sync runs");
    assert_eq!(
        answer.target_path,
        repo.join("AGENTS.project.md")
            .to_str()
            .expect("the target is UTF-8"),
        "the held-sync read still answers the scheme-C spelling"
    );

    drop(guard);
}

#[test]
fn the_read_answers_honestly_without_a_database() {
    // Recovery mode (no `Db` managed): the honest `NoDatabase`
    // fallback every database read shares — never a pretend path
    // about a database that is not running.
    let app = databaseless_app();
    let webview = main_webview(&app);

    let error = invoke_target_path(&webview, "any-project")
        .expect_err("the read must refuse without a database");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"), "{error}");
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn the_project_target_path_command_is_registered_with_the_specta_builder() {
    // The §7.10 Projects-module name, registered exactly once — the
    // D-034 wiring-pin rationale: without this, a dropped registration
    // would leave `export_bindings_are_up_to_date` green while it
    // silently rewrote the committed bindings without the command.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("project_target_path::project_target_path")
            .count(),
        1,
        "lib.rs must register the `project_target_path` command exactly once (§7.10, T-407)"
    );
}
