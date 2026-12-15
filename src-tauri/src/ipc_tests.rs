//! IPC round-trip tests for the recovery commands (T-024) and the
//! `activity_list` command (T-027) against the Tauri mock runtime —
//! the harness shape the removed `greet` tests used (D-037): a real
//! invoke through `tauri::test::get_ipc_response`, no windowing
//! system involved. Lives inside the lib crate because
//! `tauri::generate_handler!` requires the command's generated helper
//! macros, which are crate-private.
//!
//! The commands are runtime-generic, so the mock registration pins
//! `tauri::test::MockRuntime` — the same commands the app registers
//! for `tauri::Wry` in `specta_builder`.
//!
//! `app_open_data_folder` is deliberately NOT driven through the mock
//! IPC: its opener call spawns the real OS file manager (there is no
//! mock seam inside the plugin), which a test must not do. The
//! command's pure halves (path resolution, error mapping) are covered
//! by `commands.rs`'s own suite and the wiring pin in
//! `recovery_tests.rs`; the recorded untested seam is the opener call
//! itself (manual smoke runs).
//!
//! The tests that invoke the destructive commands — the recovery
//! round trips, the T-322 recovery batteries included — share the
//! process-wide `RECOVERY_OPERATION` gate with each other (tests run
//! in parallel inside one binary), so they serialize on their own
//! lock: a locked-out call would answer "recovery already in
//! progress" — the gate working as designed, but not what these tests
//! exist to observe.
//!
//! The `db_restore_arms…`/`db_recreate_arms…` batteries (T-322, P1-1
//! of the 2026-11-23 project review) pin the recovery tail's re-arm:
//! after a successful recovery the session runs the commit hook and
//! the four state services exactly as a healthy startup does — a
//! database commit drives the dirty recalculation onto
//! `state://dirty`, an external target-file change reaches
//! `state://file-changed`, the availability startup pass reports a
//! gone folder, and the retention task's startup run prunes an
//! over-limit journal — plus the one-shot semantics: a second
//! recovery in one session and a repeated call of the shared tail
//! arm nothing twice, and a failed recovery leaves the start unspent
//! for the retry.
//!
//! The `activity_list` tests build the healthy-app state instead (a
//! real `Db` managed over a temp root, seeded through the `Db::run`
//! executor the command itself uses) and pin the command's IPC
//! contract: the wire DTO, LOG-005's user-by-default visibility (the
//! card's acceptance criterion), the §7.10 error envelope of a
//! rejected filter, and the honest answer when no database is
//! running.
//!
//! The `settings_get`/`settings_set` tests use the same healthy-app
//! shape and pin the Settings contract (§7.10, §6.5, DEF-001…005,
//! LOG-001…004): the §6.5 defaults in table order, the
//! applies-without-a-restart round trip, the E_VALIDATION envelope of
//! every rejected change, the in-transaction journal (D-051) with its
//! rollback proof, the DEF-005 pin over a seeded project row, and the
//! corrupt-cell and no-database answers.
//!
//! The `app_info` tests (T-031, UPD-005/REL-004, §5.5) pin the About
//! window's fact sheet: every field against its spec oracle, every
//! state of `db_created_fresh` through the real `Db::open` seam
//! (missing file, 0-byte file, existing database), the no-database
//! answer (the command is non-DB by design and creates no database
//! file), and the missing-`DataRoot` fallback envelope; the recovery
//! round-trip tests above pin the flag's recreate/restore
//! consequences. The `running_as_root` tests (T-032, NFR-023) pin the
//! root-launch flag on the wire (with the environment's half asserted
//! conditionally) and both halves of the uid predicate through the
//! injected-uid sheet.
//!
//! The `markdown_preview` tests (T-056 the pipeline, T-057 the
//! warnings; §7.10 Library module, SEC-005, D-15) pin the acceptance
//! pair on the wire: a `<script>` block and an
//! external image (both spellings — Markdown `![alt](https://…)` and
//! raw `<img src="https://…">`) reach the command's result only as
//! escaped visible text, never as executable or referenceable markup;
//! plus the empty-input answer and the specta registration pin. The
//! renderer's own policy has its unit suite in `markdown.rs`; these
//! tests prove the command carries it over the real IPC envelope.
//!
//! The `projects_list` tests (T-072, §7.10 Projects module, §7.1,
//! §7.4 MAIN-028) use the healthy-app shape with the projects seeded
//! through the T-071 repository (the `Db::run` path a producing
//! command takes) and real `.git` folders for the availability probe:
//! the sort_order answer after a repository reorder, the
//! archived-filter widening with DB-014's never-dirty pin, the full
//! column-field set including the D-09 unavailable flag + reason, the
//! empty-database answer, the no-database honesty pin, the
//! corrupt-cell fallback envelope, and the registration pin.
//!
//! The parked-refusal tests (T-440, D-397 — D-332's round-1 P3-2
//! follow-up) pin the session the `setup` hook now produces when a
//! typed DB-open refusal parks its envelope (too-new, rolled-back
//! migration): the probes' envelope over IPC — the startup probe's
//! `projects_list` read answers the parked `E_DB_TOO_NEW` / UPD-004
//! wire forms (the envelopes the frontend's T-220 message screens
//! render), `app_info` keeps its any-mode facts answer, and a second
//! database command answers through the same `managed_db` funnel. The
//! corrupt recovery pose's boundary (no refusal parked → the
//! anonymous `NoDatabase` fallback) stays with the landed pins above.
//!
//! The `dialog_pick_folder` tests (T-073, §7.10 System module, §5.6
//! SEC-001/SEC-003) drive the command body through its picker seam
//! (`dialog_pick_folder_with`) — the plugin call itself opens a real
//! desktop dialog and is the recorded untestable seam (the
//! `app_open_data_folder` treatment), pinned as wiring by the
//! registration test. The SEC-003 check (`validate_ui_path`) is
//! driven directly: it is the reusable boundary the path-consuming
//! commands call, not a command of its own. Together
//! they pin the card's criterion — a path from nowhere is rejected —
//! plus both allowlist halves (session pick, registered project in
//! either state), the canonical-form matching (an aliased spelling of
//! a pick passes), the exact-folder boundary (a project's subfolder
//! is NOT the project), cancel (null, nothing remembered), the
//! vanish race, and the honest no-database/missing-state answers.
//!
//! The `project_add_manual` tests (T-074, §7.10 Projects module, §7.1
//! PRJ-001/003/004/010/012, scenario S1) drive the add flow end to
//! end over the mock runtime: the picks go through the T-073 dialog
//! seam (so SEC-003's session half is the real production path), the
//! repositories are real `.git` fixtures, and the seeding helpers of
//! the sections above write through the repositories the command
//! itself uses. The card's four acceptance cases are pinned by name —
//! repository root, subfolder (the PRJ-003 offer plus its
//! `accept_repo_root` confirm, and the nearest-root rule), adding
//! again (the duplicate message and the archive-restore offer, with
//! the database proven unchanged), and the non-Git folder
//! (`E_NOT_A_REPO`) — plus the SEC-003 gate ordering (a foreign
//! folder never reaches the `.git` check), the PRJ-012 copy from
//! changed `default.*` settings, the §6.9 write-access warning over
//! read-only fixtures, the honest no-database answer, and the
//! registration pin.
//!
//! The `exclusions_list`/`exclusion_remove` tests (T-078, §7.10
//! Projects module, §6.4 "Path exclusion", D-10/PRJ-013…018) pin the
//! D-10 "Excluded paths" screen's backend over the mock runtime: the
//! card's acceptance criterion composed with T-075's classifier end
//! to end (a real `.git` fixture whose path is excluded in the store
//! classifies `excluded`; after the command, the SAME scan +
//! classification classifies it `new`, §6.4's "the path is found by a
//! scan again" — the walker and classifier are driven directly, the
//! T-076 scan commands' own suite lives in `scan_tests.rs`), the
//! list's every field in the stable order, the empty-database and
//! honest no-database answers, the corrupt-cell fallback envelope,
//! the removal's one-transaction delete + journal (with the rollback
//! proof in the settings test's trigger shape), the typed
//! unknown-id refusal, and the registration pins.
//!
//! The `state://project-availability` tests (T-079, §7.10 events,
//! D-09/DB-032, D-084) drive the availability service over the mock
//! runtime with the event mounted the way `lib.rs`'s setup mounts it:
//! the card's acceptance criterion end to end (a real `.git` fixture
//! whose folder is moved away with `fs::rename` — the recheck marks
//! the project unavailable and the typed event carries exactly that
//! change; moving it back marks it available again), the diff-only
//! contract (a first healthy probe and an unchanged recheck emit
//! nothing — the baseline rule), DB-032's startup and window-focus
//! triggers through their seams (`spawn_recheck` awaited by handle,
//! `on_window_event` ruling on constructed window events), the
//! sync pipeline's direct entry, the in-flight coalescing
//! slot (both a real pass parked mid-run on the gated database and
//! the simpler externally-held slot), the empty active list, the
//! honest no-database answer, and the registration pins.
//!
//! The `projects_reorder` tests (T-080, §7.10 Projects module, §7.1
//! PRJ-019/020, DB-005, LOG-001…004) use the `projects_app` shape with
//! the projects seeded through the T-071 repository: the card's
//! acceptance criterion — the new order survives a real database
//! REOPEN (the managed `Db` is dropped, the same data root is opened
//! again through `Db::open`, and the stored `sort_order` still answers
//! the new column order) — plus the archived-rows composition rule
//! (their slots are untouched by a column drag), the one-transaction
//! journal with its rollback proof, the verified no-op of a re-sent
//! unchanged order, every typed refusal form with the table proven
//! untouched, the corrupt-cell fallback, the empty and single-column
//! boundaries, the honest no-database answer, and the registration
//! pin.
//!
//! The `sync_running` gate tests (T-105, §5.4 SYS-004/SYS-005, §7.4
//! MAIN-030, §9.4 phase 0/phase 4, §10 `E_SYNC_RUNNING`) drive the
//! global flag through the acquire seam the sync pipeline
//! (T-112+) calls: the card's criterion (a second start while
//! one runs is refused, and the refusal renders as the §7.10
//! `E_SYNC_RUNNING` envelope the commands answer with), each
//! project-changing command refused while an externally-held guard
//! keeps the flag up — with the read side proven alive, the tables
//! proven untouched, and the same call converging once the guard
//! drops — and the add flow's gate ordering (the mode gate precedes
//! SEC-003: during a sync even a validly-picked path meets
//! `E_SYNC_RUNNING`). The take-once/RAII/panic/parallel-race halves
//! of the seam itself live in `sync/running.rs`'s own suite.
//!
//! The instruction lifecycle tests (T-328, §7.10 Library module,
//! §7.3 LIB-002/LIB-005…007/012, §6.4, §6.9, DB-013/DB-016, §8 S3,
//! §9.8 ALG-070/071/072, spec decision D-11; DECISIONS.md D-188) use
//! the `library_app` healthy shape with the library seeded through
//! the T-081/T-082 repositories and the build asserted through the
//! §9.1 snapshot plus §9.2 builder the sync itself uses (the
//! independent oracle for "a hidden instruction is not in the
//! build"): the three absorbed cards' DoDs — the duplicate-name and
//! reserved-marker-line refusals with nothing written, the create
//! pair's one instruction version and one variant version, the
//! rename's `update` version with the same-name verified no-op, and
//! the hide/restore pair keeping the assignments while the build
//! excludes and regains the text — plus the D-188 section placement
//! (the end of the picked section's range, the root prefix end), the
//! ALG-072 caller contract (the §6.5 limit read in the operation's
//! own transaction), the idempotence of every lifecycle command, the
//! class-only duplicate arm of a refused restore (SEC-008: no stored
//! title travels), the boundary lengths of §6.9, and the
//! registration pins.
#![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

use tauri::Manager;
use tauri::test::{mock_builder, mock_context, noop_assets};

use std::time::{Duration, Instant};

use eunomia_core::project::Color;
use eunomia_core::project_validators::ProjectFieldError;
use eunomia_store::values::{is_db002_shape, now_utc};

use crate::data_dirs;

/// Waits until the DB-002 clock reads strictly past `stamp` — exactly
/// one tick of the stamp source, not a blind sleep.
///
/// Every stored stamp is written through `values::now_utc` (there is
/// no SQL-side time source), and that clock truncates to milliseconds
/// (D-035). A restamp oracle — a strict `>`, an `assert_ne!` between
/// two reads, or a no-op mirror pinning "no stamp churn" — compares
/// strings a fast runner (or an IPC round trip that fits in one
/// millisecond) can make equal. Polling the source itself waits the
/// one tick the oracle needs, and the deadline turns a frozen clock
/// into a clear panic instead of a hang. The precondition is asserted
/// on entry: `<=` is instant-ordered only for DB-002-shaped strings,
/// and a shapeless stamp would otherwise spin to the misleading
/// deadline panic.
///
/// Spelled per test file (D-630): the shared-module forms are blocked
/// this window — a `lib.rs` registration by the file-ownership split
/// and a `#[path]` declaration by T-341's no-path-attributes guard —
/// and per-file helpers are this suite's established convention; the
/// consolidation is a follow-up card.
fn wait_for_db002_tick(stamp: &str) {
    debug_assert!(
        is_db002_shape(stamp),
        "the tick wait compares DB-002 strings as instants; {stamp} is not one"
    );
    let deadline = Instant::now() + Duration::from_millis(100);
    while now_utc().as_str() <= stamp {
        if Instant::now() > deadline {
            panic!("the DB-002 clock did not move past {stamp} within 100 ms");
        }
        std::hint::spin_loop();
    }
}

/// Serializes this file's destructive-command tests against each other
/// (see the module docs): the production gate is `commands::
/// RECOVERY_OPERATION`, which parallel test bodies would contend on.
static IPC_RECOVERY_TESTS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A mock app with the recovery commands registered, in the
/// recovery-mode state the `setup` hook produces: the layout up, the
/// `DataRoot` published, no `Db` — and the session states the armed
/// services read (`DirtyState`, `FileWatchState`,
/// `AvailabilityState`) with their buses' receiving halves parked in
/// `StateServices` exactly where the hook parks them, plus the three
/// state events mounted the way the hook's first line mounts them
/// (the emit/listen round trip needs the `EventRegistry`, exactly
/// like every other harness here).
fn recovery_mode_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::db_backups_list,
            crate::commands::db_restore_backup,
            crate::commands::db_recreate,
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));
    let (dirty_state, dirty_triggers) = crate::dirty_recalc::DirtyState::new();
    app.manage(dirty_state);
    let (file_watch_state, file_watch_commands) = crate::file_watch::FileWatchState::new();
    app.manage(file_watch_state);
    app.manage(crate::availability::AvailabilityState::new());
    app.manage(crate::StateServices::parked(
        dirty_triggers,
        file_watch_commands,
    ));
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::availability::ProjectAvailabilityEvent,
            crate::dirty_recalc::DirtyEvent,
            crate::file_watch::FileChangedEvent,
        ])
        .mount_events(&app);
    (temp, app)
}

/// One invoke request for `cmd` with a JSON body (the same shape the
/// removed greet tests used; mirrors tauri's own `tauri::test`
/// doctest).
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

/// The mock `main` webview window the requests are delivered through
/// (the same construction the removed greet tests used).
fn main_webview(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> tauri::WebviewWindow<tauri::test::MockRuntime> {
    tauri::WebviewWindowBuilder::new(app, "main", Default::default())
        .build()
        .expect("failed to create the mock `main` webview window")
}

#[test]
fn db_backups_lists_the_copies_over_ipc() {
    // Arrange: two copies with distinct mtimes in the recovery-mode
    // data root, plus staging debris the listing must skip.
    let (temp, app) = recovery_mode_app();
    let backups = temp.path().join("db-backups");
    std::fs::write(backups.join("daily-20261117.sqlite3"), b"a copy")
        .expect("writing a copy must work");
    std::fs::write(backups.join("daily-20261118.sqlite3.tmp"), b"debris")
        .expect("writing debris must work");

    // Act
    let response = tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request("db_backups_list", serde_json::json!({})),
    )
    .expect("the listing must respond successfully");
    let listed: Vec<crate::recovery::DbBackupInfo> = response
        .deserialize()
        .expect("the listing must deserialize into the DTO");

    // Assert: the DTO over the wire — exactly the real copies.
    let names: Vec<&str> = listed.iter().map(|entry| entry.name.as_str()).collect();
    assert_eq!(names, ["daily-20261117.sqlite3"]);
    assert_eq!(listed[0].size_bytes, 6);
    assert!(
        listed[0].modified_utc.ends_with('Z'),
        "the mtime is UTC ISO-8601, got: {}",
        listed[0].modified_utc
    );
    drop(temp);
}

#[test]
fn db_restore_rejects_an_escape_attempt_with_the_spec_ten_error_envelope() {
    // Arrange: a healthy copy an escape would reach, so the rejection
    // demonstrably comes from the validation, not a missing file. The
    // argument travels under its wire name `backupName` (the tauri
    // command macro's casing; the generated bindings do the same on
    // the frontend side).
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    std::fs::write(
        temp.path()
            .join("db-backups")
            .join("daily-20261117.sqlite3"),
        b"a copy",
    )
    .expect("writing a copy must work");

    // Act
    let response = tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "backupName": "../daily-20261117.sqlite3" }),
        ),
    );

    // Assert: the rejected invoke's payload IS the §7.10 AppError
    // shape — code, message key, params — the pin D-034 recorded for
    // the first fallible command task.
    let error = response.expect_err("an escape attempt must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(
        error["params"],
        serde_json::json!({
            "name": "../daily-20261117.sqlite3",
            "reason": "not a plain file name",
        })
    );
    assert_eq!(error["details"], serde_json::json!(null));
    drop(temp);
}

#[test]
fn db_recreate_recovers_the_database_over_ipc() {
    // Arrange: the recovery-mode state — a damaged database at the
    // §5.5 path, rejected by the startup seam, no `Db` managed.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");
    assert!(
        app.try_state::<crate::db::Db>().is_none(),
        "recovery mode starts without a managed database"
    );

    // Act
    tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect("recreate must succeed over IPC")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert — the card's criterion through the real IPC path: the
    // damaged original is preserved under its pre-recovery name, the
    // database path holds a fresh working database, and the command
    // published it as managed state (§7.10: "…and reopens it") — the
    // same state a healthy startup would have managed.
    let backups = temp.path().join("db-backups");
    let mut preserved: Vec<String> = std::fs::read_dir(&backups)
        .expect("db-backups/ must be readable")
        .map(|entry| {
            entry
                .expect("every entry must be readable")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .filter(|name| name.starts_with("pre-recovery-"))
        .collect();
    preserved.sort();
    assert_eq!(
        preserved.len(),
        1,
        "exactly one preserved original, found: {preserved:?}"
    );
    assert_eq!(
        std::fs::read(backups.join(&preserved[0])).expect("the preserved file must be readable"),
        b"this is not a database at all",
        "the damaged original is preserved byte-identically"
    );
    assert!(
        db_path.is_file(),
        "a fresh database file exists at the §5.5 path"
    );
    let database = app
        .try_state::<crate::db::Db>()
        .expect("the recreated database is managed — the app continues without a restart");
    assert!(
        database.created_fresh(),
        "the recreate is a fresh bootstrap: the flag answers true (D-057)"
    );
    drop(temp);
}

#[test]
fn db_recreate_is_rejected_once_the_database_is_running() {
    // The recovery-mode guard over IPC: after a successful recovery
    // the same command must be rejected (E_VALIDATION) — a stale
    // screen retrying the button must not preserve and replace a
    // *working* database.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    std::fs::write(
        temp.path().join("db").join("eunomiasync.sqlite3"),
        b"this is not a database at all",
    )
    .expect("writing the damaged fixture must work");
    let webview = main_webview(&app);
    tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect("the first recreate must succeed")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Act
    let response = tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    );

    // Assert: the rejection, with its reason param.
    let error = response.expect_err("a second recreate must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!("a database is already running")
    );
    drop(temp);
}

#[test]
fn db_restore_applies_the_chosen_copy_over_ipc() {
    // The restore half of the card's criterion at the IPC level: from
    // recovery mode, the chosen copy becomes the database (the marker
    // row reads through the managed `Db`), the damaged original is
    // preserved, and the copy itself survives.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let backups = temp.path().join("db-backups");
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    // A valid copy holding a marker row (a real database file, the way
    // every copy scheme writes it), then the damaged live file.
    let scratch = temp.path().join("scratch.sqlite3");
    let connection =
        rusqlite::Connection::open(&scratch).expect("creating the copy fixture must work");
    connection
        .execute_batch("CREATE TABLE probe (name TEXT); INSERT INTO probe VALUES ('ipc-restore');")
        .expect("seeding the copy fixture must work");
    drop(connection);
    std::fs::copy(&scratch, backups.join("daily-20261117.sqlite3"))
        .expect("placing the copy must work");
    std::fs::remove_file(&scratch).expect("removing the scratch file must work");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");

    // Act
    tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "backupName": "daily-20261117.sqlite3" }),
        ),
    )
    .expect("restore must succeed over IPC")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert: the chosen copy's data is the database now, the damaged
    // original is preserved byte-identically, the copy survives, and
    // the reopened database is managed.
    let database = app
        .try_state::<crate::db::Db>()
        .expect("the restored database must be managed");
    let marker: String = tauri::async_runtime::block_on(database.run(|tx| {
        tx.query_row("SELECT name FROM probe", [], |row| row.get(0))
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("the restored database must answer queries");
    assert_eq!(marker, "ipc-restore");
    assert!(
        !database.created_fresh(),
        "the restored copy held a database: the flag answers false (D-057)"
    );
    let preserved: Vec<_> = std::fs::read_dir(&backups)
        .expect("db-backups/ must be readable")
        .map(|entry| {
            entry
                .expect("every entry must be readable")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .filter(|name| name.starts_with("pre-recovery-") && name.ends_with(".sqlite3"))
        .collect();
    assert_eq!(preserved.len(), 1, "one preserved original: {preserved:?}");
    assert_eq!(
        std::fs::read(backups.join(&preserved[0])).expect("the preserved file must be readable"),
        b"this is not a database at all"
    );
    assert!(
        backups.join("daily-20261117.sqlite3").exists(),
        "the chosen copy survives the restore"
    );
    drop(temp);
}

#[test]
fn db_restore_sweeps_the_corpse_rows_of_the_restored_copy() {
    // T-258's recovery-tail sweep: a restored copy may carry `running`
    // rows a dead process left (a daily copy taken mid-run by an
    // earlier process), and recovery mode is the one state where no
    // run can be live — no `Db` was managed until the command — so
    // the reopen tail runs the same §9.4 crash-recovery sweep as the
    // `setup` hook, and the corpse comes back `interrupted` with the
    // recovery stamp while a `success` row keeps its own shape.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let backups = temp.path().join("db-backups");
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    // A real daily copy carrying the crash shape — built the way
    // production writes copies (`VACUUM INTO` through the `Db` seam, a
    // self-contained file): one corpse row and one settled row seeded
    // through a scratch database of its own, then the copy is placed
    // as the chosen backup.
    let scratch_root = temp.path().join("scratch-root");
    crate::data_dirs::ensure_data_layout(&scratch_root)
        .expect("creating the scratch layout must work");
    let scratch_db =
        crate::db::Db::open(&scratch_root).expect("opening the scratch database must work");
    let seeding = scratch_db.clone();
    tauri::async_runtime::block_on(seeding.run(|tx| {
        tx.execute_batch(
            "INSERT INTO sync_runs (id, started_at, status) VALUES \
                 ('corpse', '2026-11-21T12:00:00.000Z', 'running'); \
             INSERT INTO sync_runs (id, started_at, finished_at, status) VALUES \
                 ('settled', '2026-11-21T11:00:00.000Z', \
                  '2026-11-21T11:01:00.000Z', 'success');",
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("seeding the crash-shaped copy must work");
    let copy = match scratch_db.ensure_daily_backup(
        "2026-11-20T12:00:00Z"
            .parse::<jiff::Timestamp>()
            .expect("the fixed fixture timestamp must parse"),
    ) {
        Ok(eunomia_store::storage::DailyBackupOutcome::Written(path)) => path,
        other => panic!("the scratch copy must be written, got {other:?}"),
    };
    drop(seeding); // the clone holds the Arc'd connection too — without this
    // drop the remove_dir_all below hits a Windows sharing violation
    // (code 32): the "leaked" open handle keeps the scratch DB locked
    // (CI 45064887502, windows-latest leg).
    drop(scratch_db);
    std::fs::rename(&copy, backups.join("daily-20261120.sqlite3"))
        .expect("placing the copy must work");
    std::fs::remove_dir_all(temp.path().join("scratch-root"))
        .expect("removing the scratch root must work");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");

    // Act
    tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "backupName": "daily-20261120.sqlite3" }),
        ),
    )
    .expect("restore must succeed over IPC")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert: the sweep ran in the reopen tail — the corpse is
    // `interrupted` with the recovery stamp and no code, the settled
    // row keeps its own terminal shape (raw SQL: the oracle is the
    // schema, not any DTO).
    let database = app
        .try_state::<crate::db::Db>()
        .expect("the restored database must be managed");
    let rows: Vec<(String, String, Option<String>, Option<String>)> =
        tauri::async_runtime::block_on(database.run(|tx| {
            let mut statement = tx
                .prepare(
                    "SELECT id, status, finished_at, error_code FROM sync_runs \
                          ORDER BY started_at",
                )
                .map_err(crate::db::sqlite_error_to_app_error)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                })
                .map_err(crate::db::sqlite_error_to_app_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(crate::db::sqlite_error_to_app_error)?;
            Ok(rows)
        }))
        .expect("reading the restored runs must work");
    let interrupted_at = rows
        .iter()
        .find(|(id, ..)| id == "corpse")
        .map(|(_, status, finished_at, error_code)| (status.as_str(), finished_at, error_code))
        .expect("the corpse row must survive the restore");
    assert_eq!(interrupted_at.0, "interrupted", "the tail swept the corpse");
    assert!(interrupted_at.1.is_some(), "the recovery moment is stamped");
    assert_eq!(interrupted_at.2, &None, "no §10 code names a process death");
    let settled = rows
        .iter()
        .find(|(id, ..)| id == "settled")
        .map(|(_, status, finished_at, _)| (status.as_str(), finished_at.clone()))
        .expect("the settled row must survive the restore");
    assert_eq!(settled.0, "success", "the sweep touched no terminal row");
    assert_eq!(
        settled.1.as_deref(),
        Some("2026-11-21T11:01:00.000Z"),
        "the settled row keeps its own finish stamp"
    );
    drop(temp);
}

// ---------------------------------------------------------------------------
// The recovery tail arms the state services (T-322 — P1-1 of the
// 2026-11-23 project review; D-121's "the recovery commands' task
// re-arms the services", discharged)
// ---------------------------------------------------------------------------
//
// Until T-322 a successful `db_restore_backup`/`db_recreate` published
// a live database and nothing else: no commit hook, no dirty service,
// no watcher, no availability startup pass, no retention task — the
// session silently under-reported unsaved and external changes until
// a restart. The recovery path now runs the same tail a healthy
// startup runs, and these tests drive it over mock IPC. The halves
// are the card's definition of done (a commit drives the dirty
// recalculation, an external target-file change emits
// `state://file-changed`) plus the other two services' startup runs,
// the one-shot semantics (a second recovery in one session, a failed
// recovery followed by a retry), and the shared tail itself.

/// Subscribes the typed listener the frontend's generated
/// `events.stateDirty` mirrors, returning the receiver every emitted
/// payload lands on (the `listen_file_changed` shape). Delivery to
/// Rust listeners is synchronous inside `emit`.
fn listen_dirty(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> std::sync::mpsc::Receiver<crate::dirty_recalc::DirtyEvent> {
    let (sender, receiver) = std::sync::mpsc::channel();
    tauri_specta::Event::listen(app, move |event| {
        let _ = sender.send(event.payload);
    });
    receiver
}

/// How long a test waits for one wire event it knows must come. The
/// production services debounce (150 ms dirty, 300 ms watch) and the
/// passes run on the global runtime, so the wait is real; the bound
/// is generous for a loaded runner and finite so a missing service
/// fails the test instead of hanging it.
const EVENT_DEADLINE: std::time::Duration = std::time::Duration::from_secs(5);

/// The `log.max_entries` value the restored copy carries — the §6.5
/// range's own floor, written through the settings repository.
const RECOVERY_JOURNAL_LIMIT: i64 = 1000;

/// How many journal rows the restored copy carries: over the limit by
/// a margin no off-by-one could hide.
const RECOVERY_JOURNAL_SEEDED: i64 = 1050;

/// The T-F13 fixture shape: the target file a sync would leave for a
/// scheme-A project whose build text is `body`, and the DB-020 hash it
/// would store — the real builder, the real marker, so the watch and
/// dirty oracles both read the world as "synced, matching".
fn synced_scheme_a(target: &std::path::Path, body: &str) -> (String, String) {
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let lines = eunomia_core::extra_files::extra_file_lines(
        eunomia_core::project::BaseName::AgentsMd,
        eunomia_core::project::ExtraFilePair {
            project: off,
            local: off,
        },
    );
    (
        eunomia_core::target_file::build_content(
            eunomia_core::project::Scheme::A,
            body,
            &lines,
            &eunomia_core::creation_marker::creation_marker_line(
                eunomia_core::creation_marker::MarkerTime {
                    year: 2026,
                    month: 11,
                    day: 21,
                    hour: 9,
                    minute: 30,
                    second: 5,
                },
                None,
                0,
            ),
        ),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            body,
        ),
    )
}

/// Seeds one project AND its first assigned instruction in ONE
/// transaction — the commit the dirty half of each test makes: a
/// never-synced project with a non-empty build is dirty on its first
/// observation (DB-021's first clause), so the recalculation the
/// commit triggers has a change to put on the wire. The display
/// fields are fixed (the `seed_watched_project` convention: the
/// dirty oracle reads none of them); the title is a parameter because
/// the library's titles are unique (DB-010). Returns the row id.
fn seed_assigned_project(
    database: &crate::db::Db,
    path: String,
    path_key: &'static str,
    title: &'static str,
    content: &'static str,
) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let new = column_project(&path, path_key, "Demo", "DEM", "red");
        let project = eunomia_store::projects::create(tx, &new)
            .map_err(crate::app_support::projects_store_to_app_error)?;
        let item = eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        let variant = eunomia_store::library::create_variant(
            tx,
            &eunomia_store::library::NewVariant {
                instruction_id: &item.id,
                name: "Main",
                content,
                is_main: true,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        eunomia_store::library::assign(
            tx,
            &eunomia_store::library::NewAssignment {
                project_id: &project.id,
                instruction_id: &item.id,
                variant_id: &variant.id,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        Ok(project.id)
    }))
    .expect("seeding the assigned project through the repositories must work")
}

/// Leaves the journal over its limit: `log.max_entries` at the range
/// floor through the settings repository, then
/// [`RECOVERY_JOURNAL_SEEDED`] user entries through the journal's own
/// writer in one transaction (the `activity_list` fixture shape).
fn seed_journal_over_the_limit(database: &crate::db::Db) {
    seed_setting(
        database,
        eunomia_store::settings::SettingKey::LogMaxEntries,
        eunomia_store::settings::SettingValue::Int(RECOVERY_JOURNAL_LIMIT),
    );
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        use eunomia_store::action_log::{Action, Level, LogEntry, Outcome, Visibility, insert};
        for _ in 0..RECOVERY_JOURNAL_SEEDED {
            insert(
                tx,
                &LogEntry::new(
                    Action::ProjectAdded,
                    Level::Info,
                    Visibility::User,
                    Outcome::Ok,
                ),
            )
            .map_err(|error| {
                crate::store_errors::storage_to_app_error(
                    error,
                    crate::store_errors::StorageFamily::ActivityLogReads,
                )
            })?;
        }
        Ok(())
    }))
    .expect("seeding the journal through its writer must work");
}

/// How many rows the journal holds — raw SQL: the oracle is the
/// schema, and the retention task's observable is the count itself.
fn journal_size(database: &crate::db::Db) -> i64 {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row("SELECT COUNT(*) FROM action_log", [], |row| row.get(0))
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("counting the journal must work")
}

/// Polls the journal until it holds `expected` rows, or the deadline
/// passes; answers the last count read — the caller's `assert_eq!`
/// names the shortfall, never a swallowed timeout.
fn wait_for_journal_size(database: &crate::db::Db, expected: i64) -> i64 {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    let mut counted = journal_size(database);
    while counted != expected && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(10));
        counted = journal_size(database);
    }
    counted
}

/// Waits until no availability recheck holds the in-flight slot —
/// the startup pass the recovery tail spawns must have finished
/// before a test triggers its own, or the coalescing slot would
/// swallow it (`spawn_recheck`'s contract).
fn wait_for_availability_slot(app: &tauri::App<tauri::test::MockRuntime>) {
    let slot = app.state::<crate::availability::AvailabilityState>();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while slot.running.is_taken() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(
        !slot.running.is_taken(),
        "the startup availability recheck never released its slot"
    );
}

/// The managed database handle, cloned AFTER the recovery published
/// it — the commit hook is a per-clone field (`Db::set_commit_hook`),
/// so a clone of the managed handle carries exactly the hook the
/// recovery installed: writes through it are the "a database commit"
/// the dirty half of each test makes.
fn recovered_database_of(app: &tauri::App<tauri::test::MockRuntime>) -> crate::db::Db {
    app.state::<crate::db::Db>().inner().clone()
}

/// Writes the session-identity probe: a `probe` table holding one
/// row, through the executor (a committed write — the test-only
/// table is no build input, so even through a hooked handle it
/// schedules no dirty pass since T-637/D-625). Replay-safe for the
/// executor's busy-retry: the table is dropped first.
fn write_probe_marker(database: &crate::db::Db, value: &'static str) {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute("DROP TABLE IF EXISTS probe", [])
            .and_then(|_| tx.execute("CREATE TABLE probe (name TEXT)", []))
            .and_then(|_| tx.execute("INSERT INTO probe (name) VALUES (?1)", [value]))
            .map(|_| ())
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("writing the probe marker must work");
}

/// Reads the probe table's single row — raw SQL: the oracle is what
/// the test itself wrote.
fn read_probe_marker(database: &crate::db::Db) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row("SELECT name FROM probe", [], |row| row.get(0))
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the probe marker must work")
}

/// One expected `state://dirty` diff entry — the typed payload's own
/// shape, spelled out per test, never computed from the code under
/// test.
fn dirty_change(project_id: &str, dirty: bool) -> crate::dirty_recalc::ProjectDirtyChange {
    crate::dirty_recalc::ProjectDirtyChange {
        project_id: project_id.to_owned(),
        dirty,
    }
}

#[test]
fn the_setup_hook_runs_the_shared_tail_and_the_recovery_path_mirrors_none_of_it() {
    // The wiring pin (the config_tests.rs style) for the two calls
    // that make the tail shared. Before T-322 the hook's BODY was the
    // wiring, so the other `lib.rs` scans meant "startup arms the
    // services"; now they only see the tail's body, and a hook that
    // opened its database and never called the tail would leave every
    // one of them green (T-322's round-1 review, P2-2). So: the hook
    // calls the tail exactly once, after the open, and nothing in the
    // hook follows the call; and the recovery path has no mirrored
    // tail of its own in `commands.rs` — it calls the same function.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    let call = "start_database_session(app.handle(), database);";
    for marker in ["db::Db::open(&data_dir)", call] {
        assert_eq!(
            lib.matches(marker).count(),
            1,
            "lib.rs must contain `{marker}` exactly once, live"
        );
    }
    let opened_at = lib.find("db::Db::open(&data_dir)").expect("checked above");
    let called_at = lib.find(call).expect("checked above");
    assert!(
        opened_at < called_at,
        "the hook must run the shared tail after the database opens"
    );
    let after_the_call = lib[called_at + call.len()..].trim_start();
    assert!(
        after_the_call.starts_with("Ok(())"),
        "nothing may follow the tail inside the hook — it is the hook's \
         whole post-open tail; got: {}",
        after_the_call.lines().next().unwrap_or_default()
    );

    let commands = crate::config_tests::strip_comments(include_str!("commands.rs"));
    assert_eq!(
        commands.matches("crate::start_database_session(").count(),
        1,
        "the recovery path must call the shared tail exactly once"
    );
    for mirrored in [
        "app.manage(",
        "set_commit_hook(",
        "mark_interrupted_runs(",
        "ensure_daily_backup(",
        "spawn_service(",
        "listen_availability(",
        "spawn_daily_cleanup(",
        "spawn_recheck(",
    ] {
        assert!(
            !commands.contains(mirrored),
            "commands.rs must not carry `{mirrored}` — the session tail has \
             one spelling, the shared function"
        );
    }
}

#[test]
fn the_two_unreachable_command_arms_route_through_the_shared_fallback_class_only() {
    // The structural pin (the D-263 source-scan discipline) for the
    // two belt arms of `project_register.rs` no test runtime can
    // stage: `project_add_manual`'s duplicate-race re-read arm (a
    // UNIQUE conflict whose row is gone on the re-read — the
    // one-connection executor leaves no window a trigger could open;
    // the arm lives in `register_project` since T-077/D-179) and
    // `occupied_colors`' palette arm (behind the module's private fn,
    // with no database harness in the module's own suite). The
    // envelope they answer is the shared builder's pinned shape
    // (`errors.rs`); what the runtime cannot observe is each arm's
    // own claim, so this pin holds it structurally: each arm's
    // diagnostic appears exactly once AS THE WHOLE STRING ARGUMENT —
    // the needle carries the argument's closing quote and comma, so
    // a suffix interpolation (`format!("…palette: {color:?}")`)
    // reddens the count just like a wholesale replacement — routed
    // through the shared `d037_fallback` with no `format!` in the
    // call. The stored identifier (a path_key, a color value) is
    // database text that must not travel (SEC-008). The pin lives
    // HERE and not in `project_register.rs`'s inline suite because
    // its needles must not live in the file it scans (D-274's round
    // against itself: the same pin in the module's own test mod
    // counts its own needle text and reddens).
    let commands = crate::config_tests::strip_comments(include_str!("project_register.rs"));
    for (name, diagnostic) in [
        (
            "the vanished-re-read arm",
            "a duplicate path key conflict vanished on the re-read\",",
        ),
        (
            "the occupied-colors palette arm",
            "a stored color cell is outside its palette\",",
        ),
    ] {
        assert_eq!(
            commands.matches(diagnostic).count(),
            1,
            "{name} must carry its class-only diagnostic exactly once, \
             as the whole argument"
        );
        // The shared builder call directly precedes the literal — the
        // arm routes through the ONE spelling with a bare literal
        // argument, not a local construction or an interpolated one.
        let at = commands.find(diagnostic).expect("checked above");
        let prefix = commands
            .get(at.saturating_sub(120)..at)
            .unwrap_or(commands.as_str());
        assert!(
            prefix.contains("d037_fallback(") && !prefix.contains("format!("),
            "{name} must route through the shared builder with a bare \
             literal, got prefix: {prefix:?}"
        );
    }
}

#[test]
fn the_wire_i32_conversion_has_one_spelling_in_the_workspace() {
    // The structural unity pin (T-386, the D-274 one-spelling law
    // applied to the wire-count conversion, T-378's shape): the
    // store's i64 narrows onto the wire's i32 through ONE helper,
    // `app_support::wire_i32` — the three per-site spellings it replaced
    // (`wire_count`, the dirty chips' inline conversion,
    // `wire_position`) were identical mechanics that drifted only by
    // their expect labels, and a fourth had already grown in
    // `headings.rs` by the time the card landed. Arrange & Act: every
    // workspace `.rs` source (comments stripped — the shared reader,
    // D-263's CRLF-safe fold). The `*_tests.rs` exemption is the
    // house's FILE-NAME rule, and this pin's needle text lives in one
    // — test code inside a SCANNED file is not exempt: commands.rs's
    // inline suite is scanned and stays green only because it never
    // spells the needle, so a new oracle there must not write
    // `i32::try_from` literally. The needle is the conversion's
    // `i32::try_from` spelling — any inline reappearance of THIS
    // spelling is the drift class (a re-inlined site, a new spelling
    // with a fresh label). Recorded blind spot (D-286's boundaries):
    // the same drift spelled `count.try_into().expect(...)` or a
    // fully-qualified `TryFrom::try_from` slips the needle — widening
    // it (bare `try_into` false-positives on the crates' legitimate
    // conversions) needs a recorded ruling, not a silent edit.
    // `progress_count`'s u32 twin is a different shape on a
    // different wire (ruled real in D-286); a non-wire i32 narrowing
    // would redden this pin too and needs a recorded ruling, not a
    // silent inline.
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let needle = "i32::try_from";
    let mut home = Vec::new();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let hits = stripped.matches(needle).count();
        if hits > 0 {
            home.push((file.clone(), hits));
        }
    }

    // Assert: exactly one conversion spelling, and it lives in
    // `app_support.rs` — the support layer, the wire conversions'
    // house since T-593/D-565 (`sync/reads.rs` and `headings.rs`
    // import from it).
    // Compared as `PathBuf`s, never as separator-joined strings — a
    // Windows checkout builds both sides with `\` and a hardcoded `/`
    // would redden this pin on the windows-latest leg alone (the
    // D-274 round-1 P1-1 class).
    let expected = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("app_support.rs");
    assert_eq!(
        home,
        vec![(expected, 1)],
        "the store-integer → wire-i32 conversion must have exactly one \
         spelling, `wire_i32` in app_support.rs — an inline `i32::try_from` \
         outside it is the drift class T-386 closed; route the count \
         through the shared helper instead"
    );
}

#[test]
fn the_wire_count_labels_survive_verbatim_at_their_call_sites() {
    // The card's central promise (T-386, the round-1 P2-3 fix): the
    // consolidation must not rewrite the diagnostics — each migrated
    // site keeps its exact reasoned-expect sentence as the domain
    // label. The passthrough MECHANIC is pinned behaviorally at the
    // helper (app_support.rs's should_panic pin); THIS pin holds the
    // production TEXTS themselves, structurally: comments stripped —
    // the shared reader — over the shipped sources (the `*_tests.rs`
    // files exempt), each sentence occurring EXACTLY at its migrated
    // sites' count, so a reworded, genericized, or dropped label
    // reddens. A legitimate new site sharing a sentence is a
    // conscious pin bump — the exact-once idiom's exactly-N form
    // (the sentences never overlap: each names a different count
    // class).
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let mut shipped = Vec::new();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        shipped.push(crate::config_tests::strip_comments(&text));
    }
    for (sentence, expected, site) in [
        (
            "a run's project count fits the wire's i32",
            5,
            "the sync-run summary's five counters",
        ),
        (
            "the active project count fits the wire's i32",
            1,
            "the dirty chip",
        ),
        (
            "the library's row count fits the wire's i32",
            2,
            "the instruction_create receipt and the heading row",
        ),
    ] {
        let hits: usize = shipped
            .iter()
            .map(|text| text.matches(sentence).count())
            .sum();
        assert_eq!(
            hits, expected,
            "{site}: the label `{sentence}` must survive verbatim at \
             exactly its {expected} migrated site(s) — a reworded or \
             dropped label is the drift class T-386 closed; a new site \
             sharing the sentence bumps this pin's count consciously"
        );
    }
}

#[test]
fn the_journal_and_record_pair_has_one_spelling_in_the_workspace() {
    // The structural unity pin (T-391, the T-386 one-spelling law
    // applied to the journal↔mirror pairing, D-228's recorded
    // follow-up): a journaled operation inserts its row AND records
    // the entry into the transaction's mirror buffer as ONE pair
    // through `app_support::journal_and_record` — the manual two-line
    // shape it replaced let a site do half a pair, and a re-inlined
    // pair is the drift class this pin exists to catch (a future
    // site writing the row and the mirror by hand). Arrange & Act:
    // every workspace `.rs` source (comments stripped — the shared
    // reader, D-263's CRLF-safe fold). The `*_tests.rs` exemption is
    // the house's FILE-NAME rule, and this pin's needle text lives
    // in none of the scanned production files' comments that matter
    // — comments are stripped, so a doc mention of the contract
    // never matches. The needle is the record half of the pair,
    // `mirror.record(` — the manual pairing's invariable spelling
    // across the 22 migrated sites (the closure parameter is named
    // `mirror` at every one; the helper's own body is the one
    // remaining spelling). Recorded blind spots (the T-386/D-286
    // discipline): a site naming its buffer binding something else
    // (`buf.record(`) or calling `MirrorBuffer::record`
    // fully-qualified slips this needle — widening it needs a
    // recorded ruling, not a silent edit. An insert-only site is
    // NOT the drift class and rightly never matches: the recovery
    // sweep's deliberately unmirrored `sync.run_interrupted` entry
    // (D-244, store-side, below the buffer's app-layer home) and
    // the tests' fixture seeds stay on the raw insert by design.
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let needle = "mirror.record(";
    let mut home = Vec::new();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let hits = stripped.matches(needle).count();
        if hits > 0 {
            home.push((file.clone(), hits));
        }
    }

    // Assert: exactly one pairing spelling, and it lives in
    // `app_support.rs` — the helper's body (the support layer since
    // T-593/D-565, the journaling error-mapper's existing house, the
    // T-386 home precedent). Compared as `PathBuf`s, never as
    // separator-joined strings (the D-274 round-1 P1-1 class).
    let expected = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("app_support.rs");
    assert_eq!(
        home,
        vec![(expected, 1)],
        "the journal↔mirror pairing must have exactly one spelling, \
         `journal_and_record` in app_support.rs — a manual \
         insert+`mirror.record` pair outside it is the drift class \
         T-391 closed; route the site through the shared helper \
         instead"
    );
}

#[test]
fn the_recovery_gate_is_taken_before_the_recovery_mode_guard() {
    // The order pin (the config_tests.rs style) for the window
    // T-322's round-1 review found (P2-1): the recovery-mode guard is
    // a check, and a check is a fact only at the moment it is made.
    // Taken before the gate, a call could pass it, wait, and take the
    // gate after a concurrent recovery had finished — then run over
    // that recovery's working database. The gate must come first, so
    // the guard and the whole operation sit in one uninterrupted
    // region. The interleaving itself cannot be staged on the mock
    // runtime (it is a preemption between two adjacent statements),
    // which is why the order is pinned as text.
    let commands = crate::config_tests::strip_comments(include_str!("commands.rs"));
    let start = commands
        .find("async fn run_recovery<R: Runtime>")
        .expect("the shared recovery body must exist");
    let body = &commands[start..];
    let gated_at = body
        .find("RECOVERY_OPERATION.try_lock()")
        .expect("the operation gate must be taken");
    let guarded_at = body
        .find("if app.try_state::<Db>().is_some() {")
        .expect("the recovery-mode guard must exist");
    assert!(
        gated_at < guarded_at,
        "the gate must be taken before the recovery-mode guard is checked"
    );
}

#[test]
fn db_restore_arms_the_state_services_over_the_restored_world() {
    // The card's definition of done, restore half, over mock IPC —
    // with the restored world carrying every service's startup
    // observable: a synced project (clean and matching), a project
    // whose folder is gone, and a journal over its limit. After
    // `db_restore_backup` the session must run exactly what a healthy
    // startup runs over that world.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let backups = temp.path().join("db-backups");
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    // The copy's world, built in a scratch root through the real
    // seams: the project row, its first instruction, the file a sync
    // would leave, the hash it would store.
    let alpha = repo_dir(temp.path(), "alpha");
    let target = alpha.join("AGENTS.md");
    let scratch_root = temp.path().join("scratch-root");
    crate::data_dirs::ensure_data_layout(&scratch_root)
        .expect("creating the scratch layout must work");
    let scratch =
        crate::db::Db::open(&scratch_root).expect("opening the scratch database must work");
    let project_id = seed_watched_project(
        &scratch,
        alpha.display().to_string(),
        "/alpha",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&scratch, project_id.clone(), "Style", "Be brief.");
    let (synced_file, synced_hash) = synced_scheme_a(&target, "Be brief.");
    std::fs::write(&target, &synced_file).expect("writing the synced fixture file must work");
    simulate_sync_hash(&scratch, project_id.clone(), synced_hash);
    let gone_id = seed_project(
        &scratch,
        temp.path().join("gone").display().to_string(),
        "/gone",
        "Gone",
        "GONE",
        "blue",
    );
    seed_journal_over_the_limit(&scratch);
    let copy = match scratch.ensure_daily_backup(
        "2026-11-22T12:00:00Z"
            .parse::<jiff::Timestamp>()
            .expect("the fixed fixture timestamp must parse"),
    ) {
        Ok(eunomia_store::storage::DailyBackupOutcome::Written(path)) => path,
        other => panic!("the scratch copy must be written, got {other:?}"),
    };
    // The scratch handles close before the root goes (the Windows
    // sharing-violation rule, CI 45064887502).
    drop(scratch);
    std::fs::rename(&copy, backups.join("daily-20261122.sqlite3"))
        .expect("placing the copy must work");
    std::fs::remove_dir_all(&scratch_root).expect("removing the scratch root must work");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");
    // The UI's listeners, subscribed while the recovery screen is
    // up — a listener that exists before the services start cannot
    // miss their startup events.
    let dirty_events = listen_dirty(&app);
    let file_events = listen_file_changed(&app);
    let availability_events = listen_availability(&app);

    // Act
    let webview = main_webview(&app);
    tauri::test::get_ipc_response(
        &webview,
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "backupName": "daily-20261122.sqlite3" }),
        ),
    )
    .expect("restore must succeed over IPC")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert — the four services' startup points over the restored
    // world. The availability recheck reports the gone folder at
    // startup (DB-032's first check point; the baseline rule makes a
    // first missing verdict news):
    assert_eq!(
        availability_events
            .recv_timeout(EVENT_DEADLINE)
            .expect("the startup availability recheck must report the gone folder"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&gone_id, false, Some("missing"))],
        },
        "the recovery armed the availability startup pass"
    );
    // The dirty and watch startup passes ran. The first dirty pass is
    // the service's own startup permit: it is queued before the
    // retention task below even exists, so the prune's commit cannot
    // be what this wait sees.
    wait_for_dirty_passes(&app, 1);
    wait_for_watch_passes(&app, 1);
    // The retention task's startup run prunes the over-limit journal
    // the copy carried (LOG-006's "at startup"):
    let database = recovered_database_of(&app);
    assert_eq!(
        wait_for_journal_size(&database, RECOVERY_JOURNAL_LIMIT),
        RECOVERY_JOURNAL_LIMIT,
        "the recovery armed the daily retention task — its startup \
         run must bring the journal back under log.max_entries"
    );
    // And the restored world is clean on both oracles: silent by
    // contract — through the startup passes and through the pass the
    // prune's commit triggers.
    assert!(
        dirty_events.try_recv().is_err(),
        "a clean restored world emits no dirty verdict at startup"
    );
    assert!(
        file_events.try_recv().is_err(),
        "a matching target file emits nothing at startup"
    );

    // The watch half of the criterion: the target file changes
    // outside the app and `state://file-changed` carries the project
    // as externally modified. The startup convergence first (CI
    // 45235995817, D-181: FSEvents can deliver the pre-spawn fixture
    // write late); its rewrites keep the file matching, so the wire
    // stays silent through them.
    let settled = converge_startup_watch(&app, &target);
    let external = "My own edit, made in an editor.\n";
    std::fs::write(&target, external).expect("the external edit must work");
    wait_for_watch_passes(&app, settled + 1);
    assert_eq!(
        next_flagged_changes(&file_events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the recovery armed the target-file watcher — the external edit \
         reached the wire through the debounced re-read"
    );
    assert_eq!(
        std::fs::read_to_string(&target).expect("the file must still be readable"),
        external,
        "a watch event never writes the file back (OUT-014)"
    );

    // The dirty half of the criterion: a database commit — the
    // library gains an instruction under the restored project, the
    // write path a library command takes — moves the build, and the
    // commit hook's debounced recalculation puts the dirty verdict on
    // the wire (DB-022's "after each committed transaction").
    let before = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    seed_assigned_instruction(&database, project_id.clone(), "Tone", "Be terse.");
    wait_for_dirty_passes(&app, before + 1);
    assert_eq!(
        dirty_events
            .recv_timeout(EVENT_DEADLINE)
            .expect("the commit's recalculation must report the dirty verdict"),
        crate::dirty_recalc::DirtyEvent {
            changes: vec![dirty_change(&project_id, true)],
        },
        "the recovery installed the commit hook — the commit drove a \
         recalculation pass and its diff reached the wire"
    );

    // Teardown order (the Windows rule): the app and its handles go
    // before the temp root. The armed retention task keeps a handle
    // of its own for the rest of the process by design, so on Windows
    // the root may be left behind — a leaked temp directory, never a
    // failed assertion.
    drop(app);
    drop(temp);
}

#[test]
fn db_recreate_arms_the_state_services_over_the_fresh_database() {
    // The recreate half of the criterion: the empty start is armed
    // the same way. The first thing a user does after it is add a
    // project and edit the library — one commit here, project and
    // first assignment together — and the dirty verdict must reach
    // the wire without a restart; the external edit of that project's
    // target file must reach it too once the watch set has caught up
    // through the awaited full-pass probe (the same pass a real
    // sync's after-sync trigger requests).
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");
    // The repository the commit registers, with the target file a
    // sync would leave for its one instruction — written BEFORE the
    // recovery, so the watcher's start is the same cold-start shape
    // production has.
    let beta = repo_dir(temp.path(), "beta");
    let target = beta.join("AGENTS.md");
    let (synced_file, _synced_hash) = synced_scheme_a(&target, "Be brief.");
    std::fs::write(&target, &synced_file).expect("writing the synced fixture file must work");
    let dirty_events = listen_dirty(&app);
    let file_events = listen_file_changed(&app);

    // Act
    let webview = main_webview(&app);
    tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect("recreate must succeed over IPC")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert: both startup passes ran over the empty database and
    // said nothing.
    wait_for_dirty_passes(&app, 1);
    wait_for_watch_passes(&app, 1);
    assert!(
        dirty_events.try_recv().is_err(),
        "an empty database has no dirty verdict to report"
    );
    assert!(
        file_events.try_recv().is_err(),
        "an empty database has no target file to report"
    );

    // The dirty half: the commit.
    let database = recovered_database_of(&app);
    let before = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    let project_id = seed_assigned_project(
        &database,
        beta.display().to_string(),
        "/beta",
        "Style",
        "Be brief.",
    );
    wait_for_dirty_passes(&app, before + 1);
    assert_eq!(
        dirty_events
            .recv_timeout(EVENT_DEADLINE)
            .expect("the commit's recalculation must report the new project"),
        crate::dirty_recalc::DirtyEvent {
            changes: vec![dirty_change(&project_id, true)],
        },
        "the commit drove a recalculation pass — a never-synced project \
         with a build is dirty on its first observation"
    );

    // The watch half: the watch set catches up through the seam the
    // sync pipeline calls, then the external edit lands on the wire.
    tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
        .expect("the full watch pass must succeed");
    let settled = converge_startup_watch(&app, &target);
    std::fs::write(&target, "My own edit, made in an editor.\n")
        .expect("the external edit must work");
    wait_for_watch_passes(&app, settled + 1);
    assert_eq!(
        next_flagged_changes(&file_events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the watcher is live after the recreate — the external edit \
         reached the wire"
    );

    // Teardown order (the Windows rule): the app and its handles go
    // before the temp root. The armed retention task keeps a handle
    // of its own for the rest of the process by design, so on Windows
    // the root may be left behind — a leaked temp directory, never a
    // failed assertion.
    drop(app);
    drop(temp);
}

#[test]
fn a_second_recovery_in_one_session_arms_no_second_set_of_services() {
    // Double recovery in one session: the recovery-mode guard
    // rejects the stale screen's retry (a working database is
    // managed), and the rejection must leave the armed services
    // exactly as they were. Every service begins with its own startup
    // trigger, which runs a pass at once — so over the idle empty
    // database a duplicated spawn would move a pass counter, and the
    // availability listener registered twice would turn one recheck
    // diff into two full watch passes. The silences below are named
    // by probe passes fired after each act (their acks and
    // payload-identified emissions the edges, the counters the
    // oracles), never by a wait that hopes nothing happens.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");
    let dirty_events = listen_dirty(&app);
    let webview = main_webview(&app);
    tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect("the first recreate must succeed")
    .deserialize::<()>()
    .expect("the success payload is the unit value");
    wait_for_dirty_passes(&app, 1);
    wait_for_watch_passes(&app, 1);
    wait_for_availability_slot(&app);
    // The settled baseline, deterministically: one probe pass per
    // service, fired after the observed startup chain and observed
    // through the very counters the act-window deltas below assert
    // against. Over this project-less world the queues are
    // otherwise empty — the availability recheck never emits an
    // empty diff, the retention startup deletes nothing (the commit
    // hook fires only on row-writing transactions) — so each probe
    // drains an empty queue, and each baseline read sits after an
    // observed pass. The availability lane is the one source this
    // cannot fully observe: the recheck task is spawned by the tail
    // and merely queued, and the slot poll sees it free until it
    // BEGINS — a recheck still queued-but-unpolled past the seeds
    // below would news-emit and run one extra watch pass, the
    // residual window the old fixed sleep covered by time (D-278's
    // round-1 record).
    let dirty_started = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    app.state::<crate::dirty_recalc::DirtyState>()
        .trigger(crate::dirty_recalc::Trigger::Immediate);
    wait_for_dirty_passes(&app, dirty_started + 1);
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the baseline probe pass must succeed");
    assert!(
        probe.is_empty(),
        "an empty world re-diffs to nothing: {probe:?}"
    );
    let dirty_settled = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    let watch_settled = app
        .state::<crate::file_watch::FileWatchState>()
        .pass_count();
    let database = recovered_database_of(&app);

    // Act: the retry.
    let error = tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect_err("a second recreate in the same session must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!("a database is already running")
    );

    // Assert: nothing started a second time — each silence named by
    // a probe pass fired AFTER the act: any pass the refusal RAN
    // notes ahead of the probe and shows in the count; a still-
    // pending permit the probe's pass already covers is absorbed by
    // the documented coalescing (not a hole — its recalculation ran
    // inside the absorbing pass, and the emission below still names
    // the seeded project alone); a second service's startup
    // Immediate would run at once and be observed. Dirty: the probe
    // is a real commit (a seeded project — never-synced with a build
    // is dirty on first observation, DB-021), whose pass emits the
    // diff the wire names; the payload-identified emission is the
    // edge (the loop emits before it counts), the catch-up wait
    // absorbs the one-statement gap, and the equality read after it
    // names the exact total. Watch: the probe is the awaited seam,
    // its ack the edge.
    let probe_project = seed_assigned_project(
        &database,
        temp.path().join("probe").display().to_string(),
        "/probe",
        "Probe",
        "Be brief.",
    );
    assert_eq!(
        dirty_events.recv_timeout(EVENT_DEADLINE).expect(
            "the probe commit's recalculation must report the \
                     seeded project"
        ),
        crate::dirty_recalc::DirtyEvent {
            changes: vec![dirty_change(&probe_project, true)],
        },
        "the probe pass emitted exactly the seeded project's dirty news"
    );
    wait_for_dirty_passes(&app, dirty_settled + 1);
    assert_eq!(
        app.state::<crate::dirty_recalc::DirtyState>().pass_count(),
        dirty_settled + 1,
        "the rejected retry started no second dirty service — the \
         probe's own pass is the only one (its startup trigger would \
         have run a pass that shows here)"
    );
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the silence probe pass must succeed");
    assert!(
        probe.is_empty(),
        "the refused retry left no watched world behind — the probe \
         re-diffs to nothing: {probe:?}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        watch_settled + 1,
        "the rejected retry started no second watch service — the \
         probe's own pass is the only one"
    );
    // And the one set that exists still answers — the listener
    // exactly once: a recheck that reports the now-two missing
    // folders (the probe project's and the gone one below) reaches
    // the watch service as ONE full pass per diff (neither folder is
    // watched, so the listener is the pass's only source).
    seed_project(
        &database,
        temp.path().join("gone").display().to_string(),
        "/gone",
        "Gone",
        "GONE",
        "blue",
    );
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("the recheck must not fail");
    wait_for_watch_passes(&app, watch_settled + 2);
    // The exact count, deterministically: the probe pass fired after
    // the recheck's — the listener fires its Refresh synchronously
    // inside the emit, so a second registration's Refresh would sit
    // ahead of this probe and run its own full pass (Refreshes never
    // coalesce with each other); the ack proves every command queued
    // before it completed, and the count names them all: the refused
    // retry's probe (+1), the recheck's one pass (+1), this probe
    // (+1).
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the listener probe pass must succeed");
    assert!(
        probe.is_empty(),
        "the missing-folder projects are unwatched — the probe \
         re-diffs to nothing: {probe:?}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        watch_settled + 3,
        "exactly one full pass per availability diff — the listener is \
         registered once, and still registered (after the recheck's \
         own pass, the probe's is the only one)"
    );

    // Teardown order (the Windows rule): the app and its handles go
    // before the temp root. The armed retention task keeps a handle
    // of its own for the rest of the process by design, so on Windows
    // the root may be left behind — a leaked temp directory, never a
    // failed assertion.
    drop(app);
    drop(temp);
}

#[test]
fn a_failed_recovery_arms_nothing_and_a_later_recovery_still_arms() {
    // The start is spent by a recovery that succeeds, never by one
    // that fails: a restore of a copy that is not there is rejected
    // before anything is touched, and the session must still be
    // unarmed — then the user's next attempt (the other command)
    // must arm it exactly as a first success would. A start consumed
    // on the failure path would leave the retry managing a live
    // database with no services, the very defect T-322 closes.
    let _serial = IPC_RECOVERY_TESTS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (temp, app) = recovery_mode_app();
    let db_path = temp.path().join("db").join("eunomiasync.sqlite3");
    std::fs::write(&db_path, b"this is not a database at all")
        .expect("writing the damaged fixture must work");
    let beta = repo_dir(temp.path(), "beta");
    let dirty_events = listen_dirty(&app);
    let file_events = listen_file_changed(&app);
    let webview = main_webview(&app);

    // Act 1: the failed attempt.
    let error = tauri::test::get_ipc_response(
        &webview,
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "backupName": "daily-19990101.sqlite3" }),
        ),
    )
    .expect_err("a restore of a missing copy must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));

    // Assert: nothing was published or started.
    assert!(
        app.try_state::<crate::db::Db>().is_none(),
        "the failed recovery published no database"
    );
    assert_eq!(
        app.state::<crate::dirty_recalc::DirtyState>().pass_count(),
        0,
        "the failed recovery started no dirty service"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        0,
        "the failed recovery started no watch service"
    );

    // Act 2: the retry through the other command.
    tauri::test::get_ipc_response(
        &webview,
        invoke_request("db_recreate", serde_json::json!({})),
    )
    .expect("the recreate after the failed restore must succeed")
    .deserialize::<()>()
    .expect("the success payload is the unit value");

    // Assert: armed like a first success — both startup passes ran,
    // and a commit still drives the recalculation onto the wire.
    wait_for_dirty_passes(&app, 1);
    wait_for_watch_passes(&app, 1);
    assert!(
        dirty_events.try_recv().is_err() && file_events.try_recv().is_err(),
        "the empty start is silent on both wires"
    );
    let database = recovered_database_of(&app);
    let before = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    let project_id = seed_assigned_project(
        &database,
        beta.display().to_string(),
        "/beta",
        "Style",
        "Be brief.",
    );
    wait_for_dirty_passes(&app, before + 1);
    assert_eq!(
        dirty_events
            .recv_timeout(EVENT_DEADLINE)
            .expect("the commit after the retry must reach the wire"),
        crate::dirty_recalc::DirtyEvent {
            changes: vec![dirty_change(&project_id, true)],
        },
        "the retry armed the commit hook and the dirty service"
    );

    // Teardown order (the Windows rule): the app and its handles go
    // before the temp root. The armed retention task keeps a handle
    // of its own for the rest of the process by design, so on Windows
    // the root may be left behind — a leaked temp directory, never a
    // failed assertion.
    drop(app);
    drop(temp);
}

#[test]
fn the_shared_tail_publishes_a_database_and_arms_the_services_once_per_session() {
    // The tail as the `setup` hook drives it. The hook itself cannot run
    // on the mock runtime (it lives inside `run()`), so this is the
    // test that calls the shared function the way the hook does —
    // a first call over a freshly opened database must publish it and
    // arm the services — and then the way nothing in production can:
    // a second call with another database must change nothing. The
    // commands' guards keep that second call unreachable (the hook
    // runs once, the recovery refuses while a database runs — pinned
    // over IPC above); this pins the tail's own half of the one-shot
    // contract, the layer that would still hold if a guard regressed.
    let (temp, app) = recovery_mode_app();
    let dirty_events = listen_dirty(&app);

    // Act 1: the startup-shaped call.
    let database =
        crate::db::Db::open(temp.path()).expect("opening the session database must work");
    crate::start_database_session(app.handle(), database);

    // Assert: published and armed — both startup passes ran, and the
    // managed handle is this call's: it answers the marker written
    // through it.
    wait_for_dirty_passes(&app, 1);
    wait_for_watch_passes(&app, 1);
    let managed = recovered_database_of(&app);
    // The read PRECEDES the write it measures — the mirror of the
    // composed-offset drift the first draft made at the recheck
    // count: a counter read after the write could already include
    // the write's own pass and send the wait below chasing a pass
    // that never comes.
    let before_marker = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    write_probe_marker(&managed, "first");
    assert_eq!(read_probe_marker(&managed), "first");
    wait_for_availability_slot(&app);
    // The settled baseline, deterministically (the one-shot recovery
    // test's probe shape): two explicit probe passes drain whatever
    // could be queued. The marker write above is itself a commit
    // through the hooked handle, but its row lands in the test-only
    // `probe` table (and its DDL raises no update hook) — neither is
    // a build input, so under the scoped trigger
    // (T-637/D-625) it schedules no recalculation pass and the
    // probes carry the drain alone. Over this project-less world
    // the queues are otherwise empty: the retention startup deletes
    // nothing (and could only touch bookkeeping tables, which the
    // scoped hook ignores anyway) and the recheck never emits an
    // empty diff. The availability lane is the one source this
    // cannot fully observe: the recheck task is spawned by the tail
    // and merely queued, and the slot poll sees it free until it
    // BEGINS — a recheck still queued-but-unpolled past the seeds
    // below would news-emit and run one extra watch pass, the
    // residual window the old fixed sleep covered by time (D-278's
    // round-1 record). The counts are read only after observed
    // completions.
    app.state::<crate::dirty_recalc::DirtyState>()
        .trigger(crate::dirty_recalc::Trigger::Immediate);
    wait_for_dirty_passes(&app, before_marker + 1);
    app.state::<crate::dirty_recalc::DirtyState>()
        .trigger(crate::dirty_recalc::Trigger::Immediate);
    wait_for_dirty_passes(&app, before_marker + 2);
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the baseline probe pass must succeed");
    assert!(
        probe.is_empty(),
        "a project-less world re-diffs to nothing: {probe:?}"
    );
    let dirty_settled = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    let watch_settled = app
        .state::<crate::file_watch::FileWatchState>()
        .pass_count();

    // Act 2: the repeated start over another database.
    let other_root = temp.path().join("other-root");
    crate::data_dirs::ensure_data_layout(&other_root).expect("creating the other layout must work");
    let other = crate::db::Db::open(&other_root).expect("opening the other database must work");
    write_probe_marker(&other, "second");
    crate::start_database_session(app.handle(), other);

    // Assert: the session kept its first database and its one set of
    // services — the second database was not published, and no
    // service started again. Each silence is named by a probe pass
    // fired AFTER the second call: any pass the repeated call RAN
    // notes ahead of the probe and shows in the count; a still-
    // pending permit is absorbed by the documented coalescing (its
    // recalculation ran inside the absorbing pass); a second
    // service's startup Immediate would run at once and be observed.
    // The dirty probe is the commit below (a seeded project —
    // never-synced with a build is dirty on first observation), its
    // payload-identified emission the edge (the loop emits before it
    // counts); the watch probe is the awaited seam, its ack the edge.
    // The marker is read through a handle fetched AFTER the second
    // call — the state as it is now, not a clone taken before it (a
    // clone of the first handle would answer "first" whatever the
    // second call did): had the second database been published, this
    // read would answer "second".
    let beta = repo_dir(temp.path(), "beta");
    let project_id = seed_assigned_project(
        &managed,
        beta.display().to_string(),
        "/beta",
        "Style",
        "Be brief.",
    );
    assert_eq!(
        dirty_events
            .recv_timeout(EVENT_DEADLINE)
            .expect("the commit must reach the wire after the repeated start"),
        crate::dirty_recalc::DirtyEvent {
            changes: vec![dirty_change(&project_id, true)],
        },
        "the first call's commit hook and service still serve the session"
    );
    wait_for_dirty_passes(&app, dirty_settled + 1);
    assert_eq!(
        app.state::<crate::dirty_recalc::DirtyState>().pass_count(),
        dirty_settled + 1,
        "the second call armed no second dirty service — the commit \
         probe's own pass is the only one (its startup trigger would \
         have run a pass that shows here)"
    );
    assert_eq!(
        read_probe_marker(&recovered_database_of(&app)),
        "first",
        "the second database was not published — the first stays the session's"
    );
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the silence probe pass must succeed");
    assert!(
        probe.is_empty(),
        "a project-less world is unwatched — the probe re-diffs to \
         nothing: {probe:?}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        watch_settled + 1,
        "the second call armed no second watch service — the probe's \
         own pass is the only one"
    );

    // Teardown order (the Windows rule): the app and its handles go
    // before the temp root. The armed retention task keeps a handle
    // of its own for the rest of the process by design, so on Windows
    // the root may be left behind — a leaked temp directory, never a
    // failed assertion.
    drop(app);
    drop(temp);
}

#[test]
fn a_payload_without_the_backup_name_is_rejected() {
    // The command argument's wire name is `backupName`; anything else
    // must be rejected by the invoke layer itself (the same shape the
    // greet tests pinned for the argument contract).
    let (temp, app) = recovery_mode_app();
    let outcome = tauri::test::get_ipc_response(
        &main_webview(&app),
        invoke_request(
            "db_restore_backup",
            serde_json::json!({ "wrong": "payload" }),
        ),
    );
    assert!(
        outcome.is_err(),
        "a payload without `backupName` must be rejected"
    );
    drop(temp);
}

// ---------------------------------------------------------------------------
// `activity_list` (T-027, §7.10 History module, §7.7 UI row)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state `activity_list` serves: the
/// `activity_list` command registered and a real `Db` managed over a
/// fresh temp root — the state the `setup` hook produces on a normal
/// launch (layout up, database open and managed).
fn activity_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::activity_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    (temp, app)
}

/// A mock app with `activity_list` registered but **no** `Db` managed —
/// the recovery-mode state from the Activity window's point of view:
/// the layout exists, the command answers, but there is no journal to
/// serve from.
fn database_less_activity_app() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::activity_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app")
}

/// Seeds one journal entry through the `Db::run` executor (the exact
/// path a producing command takes) with its `ts` cell pinned to a
/// chosen DB-002 value — the read filters must be assertable against
/// chosen times, and `ts` is `insert`'s own stamp (D-051).
fn seed_activity_entry(
    database: &crate::db::Db,
    ts: &str,
    action: eunomia_store::action_log::Action,
    visibility: eunomia_store::action_log::Visibility,
    result: eunomia_store::action_log::Outcome,
    project_id: Option<&str>,
) {
    use eunomia_store::action_log::{LogEntry, insert};
    let ts = ts.to_owned();
    let project_id = project_id.map(str::to_owned);
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let mut entry = LogEntry::new(
            action,
            eunomia_store::action_log::Level::Info,
            visibility,
            result,
        );
        entry.project_id = project_id.as_deref();
        let id = insert(tx, &entry).map_err(|error| {
            crate::store_errors::storage_to_app_error(
                error,
                crate::store_errors::StorageFamily::ActivityLogReads,
            )
        })?;
        tx.execute(
            "UPDATE action_log SET ts = ?1 WHERE id = ?2",
            rusqlite::params![ts, id],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("seeding a journal entry through the executor must work");
}

/// Invokes `activity_list` with `body` as the `query` argument, over
/// the app's existing `main` webview (the mock window is created once
/// per test — a second `WebviewWindowBuilder` call on the same app
/// fails with `WebviewLabelAlreadyExists`).
fn invoke_activity_list(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    body: serde_json::Value,
) -> Result<crate::commands::ActivityPage, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("activity_list", serde_json::json!({ "query": body })),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::commands::ActivityPage>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

#[test]
fn activity_list_serves_a_filtered_page_over_ipc() {
    // Arrange: three entries — an error inside the day's range on the
    // alpha project, a same-day ok outside the result filter, and a
    // next-day entry the date filter excludes. The oldest (alpha,
    // error) entry carries details, entity and run ids so the wire
    // DTO round-trips every column.
    let (temp, app) = activity_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    use eunomia_store::action_log::{
        Action, Details, Entity, EntityType, FailureCode, Outcome, Visibility,
    };
    {
        use eunomia_store::action_log::{Level, LogEntry, insert};
        let database = database.clone();
        tauri::async_runtime::block_on(database.run(move |tx| {
            let mut entry = LogEntry::new(
                Action::SyncProjectResult,
                Level::Error,
                Visibility::User,
                Outcome::Error,
            );
            entry.entity = Some(Entity {
                kind: EntityType::Project,
                id: "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f",
            });
            entry.project_id = Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f");
            entry.sync_run_id = Some("0193a2cc-2222-7333-9c6d-1a2b3c4d5e6f");
            entry.details = Some(Details::Failure {
                code: FailureCode::new("E_SYNC_RUNNING").expect("the registry shape holds"),
                path: None,
                os_code: None,
            });
            let id = insert(tx, &entry).map_err(|error| {
                crate::store_errors::storage_to_app_error(
                    error,
                    crate::store_errors::StorageFamily::ActivityLogReads,
                )
            })?;
            tx.execute(
                "UPDATE action_log SET ts = ?1 WHERE id = ?2",
                rusqlite::params!["2026-11-10T08:00:00.000Z", id],
            )
            .map_err(crate::db::sqlite_error_to_app_error)?;
            Ok(())
        }))
        .expect("seeding the detailed entry must work");
    }
    seed_activity_entry(
        &database,
        "2026-11-10T09:00:00.000Z",
        Action::ProjectAdded,
        Visibility::User,
        Outcome::Ok,
        Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f"),
    );
    seed_activity_entry(
        &database,
        "2026-11-11T09:00:00.000Z",
        Action::ProjectAdded,
        Visibility::User,
        Outcome::Error,
        Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f"),
    );

    // Act: the §7.7 UI row's filters — date range, project, type,
    // result — with an explicit page size.
    let webview = main_webview(&app);
    let page = invoke_activity_list(
        &webview,
        serde_json::json!({
            "from_ts": "2026-11-10T00:00:00.000Z",
            "to_ts": "2026-11-10T23:59:59.999Z",
            "project_id": "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f",
            "actions": ["sync.project_result", "project.added"],
            "result": "error",
            "limit": 10,
        }),
    )
    .expect("the filtered query must succeed");

    // Assert: exactly the one entry every filter agrees on, in the
    // wire DTO's shape — snake_case fields, closed-vocabulary strings
    // in their stored spellings, details as canonical JSON text.
    assert_eq!(page.entries.len(), 1);
    assert_eq!(page.total, 1, "total counts the filters' matches");
    let entry = &page.entries[0];
    assert_eq!(entry.ts, "2026-11-10T08:00:00.000Z");
    assert_eq!(entry.level, "error");
    assert_eq!(entry.visibility, "user");
    assert_eq!(entry.action, "sync.project_result");
    assert_eq!(entry.entity_type, Some("project".to_owned()));
    assert_eq!(
        entry.entity_id,
        Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned())
    );
    assert_eq!(
        entry.project_id,
        Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned())
    );
    assert_eq!(
        entry.sync_run_id,
        Some("0193a2cc-2222-7333-9c6d-1a2b3c4d5e6f".to_owned())
    );
    assert_eq!(entry.result, "error");
    assert_eq!(
        entry.details,
        Some(r#"{"code":"E_SYNC_RUNNING"}"#.to_owned())
    );
    // The app holds the managed `Db` (an open connection): drop it
    // before the directory — the Windows teardown rule the store suite
    // pins (SQLite files are not share-deletable there).
    drop(app);
    drop(temp);
}

#[test]
fn activity_list_returns_user_entries_only_by_default() {
    // The card's acceptance criterion, driven at the IPC boundary:
    // without an explicit diagnostic request, diagnostic entries are
    // never returned — not by the default call, not under filters
    // that also match them; with the explicit request, they are.
    let (temp, app) = activity_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    use eunomia_store::action_log::{Action, Outcome, Visibility};
    // Twin pairs: identical apart from visibility, so any filter that
    // matches one twin matches the other too.
    for index in 0..4 {
        let visibility = if index % 2 == 0 {
            Visibility::User
        } else {
            Visibility::Diagnostic
        };
        seed_activity_entry(
            &database,
            &format!("2026-11-10T12:00:{index:02}.000Z"),
            Action::ProjectAdded,
            visibility,
            Outcome::Ok,
            Some("0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f"),
        );
    }

    // The default call: user entries only.
    let webview = main_webview(&app);
    let default_page = invoke_activity_list(&webview, serde_json::json!({}))
        .expect("the default query must succeed");
    assert_eq!(default_page.total, 2, "only the user entries");
    assert!(
        default_page
            .entries
            .iter()
            .all(|entry| entry.visibility == "user"),
        "a diagnostic entry is never returned without the explicit request"
    );

    // An explicit false is the same answer, not an opt-in.
    let explicit_false =
        invoke_activity_list(&webview, serde_json::json!({ "include_diagnostic": false }))
            .expect("the query must succeed");
    assert_eq!(explicit_false.total, 2);

    // Filters that match diagnostic twins do not leak them either.
    let filtered = invoke_activity_list(
        &webview,
        serde_json::json!({
            "from_ts": "2026-11-10T00:00:00.000Z",
            "project_id": "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f",
            "actions": ["project.added"],
        }),
    )
    .expect("the filtered query must succeed");
    assert_eq!(
        filtered.total, 2,
        "the diagnostic twins stay hidden under filters"
    );

    // The explicit request is the only way in (the diagnostics
    // section's query).
    let including =
        invoke_activity_list(&webview, serde_json::json!({ "include_diagnostic": true }))
            .expect("the including query must succeed");
    assert_eq!(including.total, 4);
    assert_eq!(
        including
            .entries
            .iter()
            .filter(|entry| entry.visibility == "diagnostic")
            .count(),
        2,
        "the diagnostic entries arrive only now"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn activity_list_rejects_invalid_filters_with_the_spec_ten_error_envelope() {
    // Every rejection is the §7.10 AppError shape (code, message_key,
    // params naming the field/value/reason, null details) — the D-034
    // pin shape, applied to the filter contract.
    let (temp, app) = activity_app();
    let webview = main_webview(&app);
    for (label, body) in [
        (
            "a timestamp without milliseconds",
            serde_json::json!({ "from_ts": "2026-11-10T00:00:00Z" }),
        ),
        (
            "a date-only bound",
            serde_json::json!({ "to_ts": "2026-11-10" }),
        ),
        (
            "an inverted range",
            serde_json::json!({
                "from_ts": "2026-11-11T00:00:00.000Z",
                "to_ts": "2026-11-10T00:00:00.000Z",
            }),
        ),
        (
            "an unknown action",
            serde_json::json!({ "actions": ["project.added", "project.exploded"] }),
        ),
        (
            "an unknown result",
            serde_json::json!({ "result": "maybe" }),
        ),
        ("a zero limit", serde_json::json!({ "limit": 0 })),
        ("an over-max limit", serde_json::json!({ "limit": 501 })),
        ("a negative offset", serde_json::json!({ "offset": -1 })),
    ] {
        let error = invoke_activity_list(&webview, body)
            .err()
            .unwrap_or_else(|| panic!("{label} must be rejected"));
        assert_eq!(
            error["code"],
            serde_json::json!("E_VALIDATION"),
            "{label}: {error}"
        );
        assert_eq!(
            error["message_key"],
            serde_json::json!("errors.validation"),
            "{label}: {error}"
        );
        for key in ["field", "value", "reason"] {
            assert!(
                error["params"]
                    .get(key)
                    .is_some_and(|value| !value.is_null()),
                "{label}: the params must name {key}, got {error}"
            );
        }
        assert_eq!(
            error["details"],
            serde_json::json!(null),
            "{label}: {error}"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn activity_list_answers_honestly_without_a_database() {
    // Recovery mode (no `Db` managed): the Activity window cannot be
    // served, and the honest answer is the recorded fallback code with
    // a diagnostic naming the state — not a panic, not an empty page
    // pretending the journal is empty.
    let app = database_less_activity_app();
    let webview = main_webview(&app);
    let error = invoke_activity_list(&webview, serde_json::json!({}))
        .expect_err("the query without a database must fail");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert!(
        error["details"]["os_kind"] == serde_json::json!("NoDatabase"),
        "the diagnostic names the state, got {error}"
    );
}

#[test]
fn the_activity_list_command_is_registered_with_the_specta_builder() {
    // The §7.10 History-module name, registered exactly once — without
    // this pin, dropping the registration would leave
    // `export_bindings_are_up_to_date` green while it silently
    // rewrote the committed bindings without the command (the D-034
    // wiring-pin rationale).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::activity_list").count(),
        1,
        "lib.rs must register the `activity_list` command exactly once (§7.10, D-009)"
    );
}

#[test]
fn an_empty_actions_array_is_no_action_filter_and_duplicates_are_bounded() {
    // Two pinned edges of the actions contract. (1) An empty array
    // means NO filter (every action matches) — the documented DTO
    // semantics ("a filter the caller did not select"), the same
    // reading an unset dropdown has; the opposite choice (match
    // nothing) would make an accidental `[]` blank the window. (2) A
    // long array of duplicates parses and de-duplicates into the
    // vocabulary's own bound — the generated `IN (…)` placeholder list
    // can never reach SQLite's variable limit through a frontend bug.
    let (temp, app) = activity_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    use eunomia_store::action_log::{Action, Outcome, Visibility};
    seed_activity_entry(
        &database,
        "2026-11-10T12:00:00.000Z",
        Action::ProjectAdded,
        Visibility::User,
        Outcome::Ok,
        None,
    );
    seed_activity_entry(
        &database,
        "2026-11-10T12:00:01.000Z",
        Action::BackupCreated,
        Visibility::User,
        Outcome::Ok,
        None,
    );

    let webview = main_webview(&app);
    // (1) The empty array is the absent filter.
    let empty = invoke_activity_list(&webview, serde_json::json!({ "actions": [] }))
        .expect("an empty actions array must succeed");
    assert_eq!(empty.total, 2, "an empty actions array is no action filter");

    // (2) A hostile-length array of one repeated valid member: the
    // de-duplicated parse bounds the placeholder list, the query
    // succeeds and filters exactly.
    let repeated = vec!["project.added"; 5000];
    let deduped = invoke_activity_list(&webview, serde_json::json!({ "actions": repeated }))
        .expect("a long duplicate array must succeed (the parse de-duplicates)");
    assert_eq!(deduped.total, 1, "the de-duplicated filter still selects");

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_typoed_filter_key_is_rejected_loudly() {
    // `deny_unknown_fields` on the DTO: a misspelled filter name must
    // fail the deserialization loudly (the invoke layer's rejection),
    // not silently widen the query to everything — the "typo returns
    // the whole journal" surprise the round-1 review flagged.
    let (temp, app) = activity_app();
    let webview = main_webview(&app);
    let outcome = tauri::test::get_ipc_response(
        &webview,
        invoke_request(
            "activity_list",
            serde_json::json!({ "query": { "fromTs": "2026-11-10T00:00:00.000Z" } }),
        ),
    );
    assert!(
        outcome.is_err(),
        "a typo'd filter key must be rejected, not ignored"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_tampered_ts_cell_answers_the_fallback_envelope_not_validation() {
    // The corrupt-cells wire contract end to end (the round-2 review
    // criterion): a stored `ts` cell outside the DB-002 shape is
    // database corruption, NOT caller input — the answer is the
    // D-037 fallback with the `ActionLogCorrupt` diagnostic, empty
    // params, and an `os_message` that names the failure class
    // without the raw cell (a tampered cell is arbitrary database
    // text; params and os_message feed the log line and the localized
    // message — SEC-008's surfaces).
    let (temp, app) = activity_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    use eunomia_store::action_log::{Action, Outcome, Visibility};
    seed_activity_entry(
        &database,
        "2026-11-10T12:00:00.000Z",
        Action::ProjectAdded,
        Visibility::User,
        Outcome::Ok,
        None,
    );
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute("UPDATE action_log SET ts = 'not-a-timestamp'", [])
            .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tampering the ts cell through the executor must work");

    let webview = main_webview(&app);
    let error = invoke_activity_list(&webview, serde_json::json!({}))
        .expect_err("a corrupt journal must fail the read");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels in params"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ActionLogCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored ts cell is not the DB-002 timestamp shape"),
        "the diagnostic names the class only, never the stored value"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// `settings_get` / `settings_set` (T-030, §7.10 Settings module,
// §6.5/§7.2 DEF-001…005, LOG-001…004)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the settings commands serve: both
/// commands registered and a real `Db` managed over a fresh temp root
/// (the `activity_app` shape).
fn settings_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::settings_get,
            crate::commands::settings_set
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    (temp, app)
}

/// Invokes `settings_get` over the app's `main` webview.
fn invoke_settings_get(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<Vec<crate::commands::SettingItem>, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("settings_get", serde_json::json!({})),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<Vec<crate::commands::SettingItem>>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Invokes `settings_set` with `changes` over the app's `main` webview
/// (the wire body's `changes` argument).
fn invoke_settings_set(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    changes: serde_json::Value,
) -> Result<Vec<crate::commands::SettingItem>, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("settings_set", serde_json::json!({ "changes": changes })),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<Vec<crate::commands::SettingItem>>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Reads the journal's newest entries (up to 100) through the
/// `Db::run` executor — the assertions' window into what a command
/// journaled.
fn journal_entries(database: &crate::db::Db) -> Vec<eunomia_store::action_log::LogRecord> {
    tauri::async_runtime::block_on(database.run(|tx| {
        eunomia_store::action_log::recent(tx, 100).map_err(|error| {
            crate::store_errors::storage_to_app_error(
                error,
                crate::store_errors::StorageFamily::ActivityLogReads,
            )
        })
    }))
    .expect("reading the journal through the executor must work")
}

/// One setting's STORED cell (raw JSON text), or `None` when the row
/// does not exist — the fact a settings map cannot distinguish, since
/// `settings_get` applies the default for an absent row.
fn stored_setting(database: &crate::db::Db, key: &'static str) -> Option<String> {
    use rusqlite::OptionalExtension;
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
            row.get::<_, String>(0)
        })
        .optional()
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the settings table through the executor must work")
}

/// One setting's value from a settings map, panicking with the map on
/// a missing key (the map always holds all fourteen).
fn value_of<'a>(items: &'a [crate::commands::SettingItem], key: &str) -> &'a str {
    items
        .iter()
        .find(|item| item.key == key)
        .unwrap_or_else(|| panic!("the map must contain {key}: {items:?}"))
        .value
        .as_str()
}

#[test]
fn settings_get_serves_the_spec_defaults_in_table_order_over_ipc() {
    // Arrange: a fresh database — the settings table has zero rows, so
    // every answer is a §6.5 default applied by the read.
    let (temp, app) = settings_app();
    let webview = main_webview(&app);

    // Act
    let items = invoke_settings_get(&webview).expect("the read must succeed");

    // Assert: all fourteen §6.5 keys, in table order, with their
    // defaults as canonical JSON text — hardcoded spec literals, an
    // oracle independent of the production constants (the D-039 test
    // split, applied to the wire). The fresh database holds no
    // `ui.tree_collapse` row — the default-on-read arm IS the
    // migration story for a pre-T-430 database (D-394).
    let expected: [(&str, &str); 14] = [
        ("default.scheme", "\"A\""),
        ("default.base_name", "\"AGENTS.md\""),
        (
            "default.extra_local",
            "{\"enabled\":false,\"position\":\"end\"}",
        ),
        (
            "default.extra_project",
            "{\"enabled\":false,\"position\":\"end\"}",
        ),
        ("backup.retention", "10"),
        ("sync.skip_identical", "true"),
        ("scan.max_depth", "6"),
        (
            "scan.exclude_names",
            "[\"node_modules\",\"vendor\",\".git\",\"dist\",\"build\",\"target\",\".venv\"]",
        ),
        ("history.max_revisions", "200"),
        ("log.max_entries", "10000"),
        ("log.max_days", "180"),
        ("ui.language", "\"en\""),
        ("ui.tree_collapse", "[]"),
        ("update.check_on_start", "true"),
    ];
    assert_eq!(items.len(), expected.len());
    for (item, (key, value)) in items.iter().zip(expected) {
        assert_eq!(item.key, key, "§6.5 table order");
        assert_eq!(item.value, value, "the canonical JSON default of {key}");
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_set_applies_without_a_restart_and_journals_each_changed_key() {
    // Arrange
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    // Act: a partial update — two of the fourteen keys. The language
    // value is the shipped locale (the store's ui.language vocabulary,
    // D-531): the interface ships one catalog, "en".
    let applied = invoke_settings_set(
        &webview,
        serde_json::json!([
            { "key": "scan.max_depth", "value": "9" },
            { "key": "ui.language", "value": "\"en\"" },
        ]),
    )
    .expect("the save must succeed");

    // Assert (1): the response is the fresh full map — the changed
    // keys applied, everything else at its default, §6.5 table order.
    assert_eq!(applied.len(), 14);
    assert_eq!(value_of(&applied, "scan.max_depth"), "9");
    assert_eq!(value_of(&applied, "ui.language"), "\"en\"");
    assert_eq!(value_of(&applied, "backup.retention"), "10");

    // Assert (2): DEF-001…004's "each setting applies without a
    // restart", pinned at the STORED row: the value lands in the
    // table, not merely into a map that would serve the same "en"
    // default for an absent row. The mechanism the criterion stands on
    // is exactly this: every reader goes through the repository to the
    // table, nothing caches in between — the scanner included (T-076:
    // its per-scan snapshot reads the settings through the repository
    // at every scan start), so "the next scan takes the new depth"
    // follows from the same read path this pins.
    let items = invoke_settings_get(&webview).expect("the read must succeed");
    assert_eq!(value_of(&items, "scan.max_depth"), "9");
    assert_eq!(
        stored_setting(&database, "ui.language"),
        Some("\"en\"".to_owned()),
        "the ui.language write must land as its own stored row, not ride \
         the default for an absent one"
    );

    // Assert (3): LOG-001…004 — one `settings.changed` entry per
    // changed key, Info/User/Ok, the dotted key as the setting entity
    // id, no details (no value travels; SEC-008). `recent` is newest
    // first, so the last-written entry (ui.language) comes first.
    let entries = journal_entries(&database);
    assert_eq!(entries.len(), 2, "one entry per changed key");
    for (entry, key) in entries.iter().zip(["ui.language", "scan.max_depth"]) {
        assert_eq!(entry.action.as_str(), "settings.changed");
        assert_eq!(entry.level.as_str(), "info");
        assert_eq!(entry.visibility.as_str(), "user");
        assert_eq!(entry.result.as_str(), "ok");
        assert_eq!(
            entry
                .entity
                .as_ref()
                .map(|(kind, id)| (kind.as_str(), id.as_str())),
            Some(("setting", key)),
            "the entry names the changed key through its entity"
        );
        assert!(
            entry.details.is_none(),
            "no setting value travels into the journal"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_set_stores_and_rereads_the_collapse_list() {
    // UI-004's persistence over the wire (T-430/D-394): the collapse
    // set round-trips through `settings_set` — the stored canonical
    // JSON, the fresh map's answer, and the NEXT command call's read
    // (the launch-after-restart shape: every reader goes through the
    // repository to the table, nothing caches in between). The empty
    // list is a valid stored value too (§6.5 pins no content rules on
    // list elements). LOG-001…004: the changed key journals its one
    // `settings.changed` entry — the dotted key as the setting entity
    // id, no details (no value travels).
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    let applied = invoke_settings_set(
        &webview,
        serde_json::json!([
            { "key": "ui.tree_collapse", "value": "[\"General\",\"Deployment\"]" },
        ]),
    )
    .expect("the collapse save must succeed");
    assert_eq!(
        value_of(&applied, "ui.tree_collapse"),
        "[\"General\",\"Deployment\"]"
    );

    let entries = journal_entries(&database);
    assert_eq!(entries.len(), 1, "one entry for the changed key");
    assert_eq!(entries[0].action.as_str(), "settings.changed");
    assert_eq!(entries[0].result.as_str(), "ok");
    assert_eq!(
        entries[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("setting", "ui.tree_collapse")),
        "the entry names the changed key through its entity"
    );
    assert!(
        entries[0].details.is_none(),
        "no setting value travels into the journal"
    );

    let reread = invoke_settings_get(&webview).expect("the read must succeed");
    assert_eq!(
        value_of(&reread, "ui.tree_collapse"),
        "[\"General\",\"Deployment\"]",
        "the next read (the restart's shape) returns the stored set"
    );

    let cleared = invoke_settings_set(
        &webview,
        serde_json::json!([{ "key": "ui.tree_collapse", "value": "[]" }]),
    )
    .expect("the empty collapse list must be a valid value");
    assert_eq!(value_of(&cleared, "ui.tree_collapse"), "[]");

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_set_accepts_the_inclusive_range_bounds_over_ipc() {
    // The §6.5 ranges are inclusive — both bounds of every ranged key
    // apply over the real command (the D-039 store suite pins the same
    // fact at the repository seam with one-past rejections; this pins
    // the wire half).
    let (temp, app) = settings_app();
    let webview = main_webview(&app);
    for (key, low, high) in [
        ("backup.retention", "1", "200"),
        ("scan.max_depth", "1", "20"),
        ("history.max_revisions", "10", "1000"),
        ("log.max_entries", "1000", "100000"),
        ("log.max_days", "7", "3650"),
    ] {
        for bound in [low, high] {
            invoke_settings_set(
                &webview,
                serde_json::json!([{ "key": key, "value": bound }]),
            )
            .unwrap_or_else(|error| panic!("{key}={bound} is inside the range: {error}"));
        }
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_set_rejects_invalid_changes_with_the_spec_ten_error_envelope() {
    // Every rejection is the §7.10 AppError shape (code, message_key,
    // params naming the key/value/reason, null details) — the D-034
    // pin shape, applied to the settings contract: the §6.5 ranges
    // (one past each side of scan.max_depth), the types, the closed
    // vocabularies (case-sensitive), the extra-file shape, unknown
    // keys, duplicates, non-JSON value text, a collapse list with a
    // non-string element, and the empty list.
    let (temp, app) = settings_app();
    let webview = main_webview(&app);
    let cases: [(&str, serde_json::Value); 10] = [
        (
            "an unknown key",
            serde_json::json!([{ "key": "scan.depth", "value": "3" }]),
        ),
        (
            "a duplicate key",
            serde_json::json!([
                { "key": "scan.max_depth", "value": "3" },
                { "key": "scan.max_depth", "value": "4" },
            ]),
        ),
        (
            "value text that is not JSON",
            serde_json::json!([{ "key": "scan.max_depth", "value": "six" }]),
        ),
        (
            "a string where an integer belongs",
            serde_json::json!([{ "key": "scan.max_depth", "value": "\"6\"" }]),
        ),
        (
            "one below the range",
            serde_json::json!([{ "key": "scan.max_depth", "value": "0" }]),
        ),
        (
            "one above the range",
            serde_json::json!([{ "key": "scan.max_depth", "value": "21" }]),
        ),
        (
            "a case-wrong enum member",
            serde_json::json!([{ "key": "default.scheme", "value": "\"a\"" }]),
        ),
        (
            "an extra-file object missing a field",
            serde_json::json!([{ "key": "default.extra_local", "value": "{\"enabled\":true}" }]),
        ),
        (
            "a collapse list with a non-string token",
            serde_json::json!([{ "key": "ui.tree_collapse", "value": "[\"General\", 7]" }]),
        ),
        ("an empty changes list", serde_json::json!([])),
    ];
    for (label, changes) in cases {
        let error = invoke_settings_set(&webview, changes)
            .err()
            .unwrap_or_else(|| panic!("{label} must be rejected"));
        assert_eq!(
            error["code"],
            serde_json::json!("E_VALIDATION"),
            "{label}: {error}"
        );
        assert_eq!(
            error["message_key"],
            serde_json::json!("errors.validation"),
            "{label}: {error}"
        );
        for key in ["key", "value", "reason"] {
            assert!(
                error["params"]
                    .get(key)
                    .is_some_and(|value| !value.is_null()),
                "{label}: the params must name {key}, got {error}"
            );
        }
        assert_eq!(
            error["details"],
            serde_json::json!(null),
            "{label}: {error}"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_set_refusals_carry_the_store_class_only_display_text() {
    // The T-660/D-634 pass-through pin: the write arm hands the
    // store's `SettingsError` Display to `rejected_setting`'s
    // `reason` verbatim. The oracle is the hardcoded literal (an
    // independent spec of the class-only sentence), never a copy
    // re-derived from the store; a store-wording change or a
    // command-side re-spelling reddens this pin, and the hostile
    // member/field text never appears in the reason.
    let (temp, app) = settings_app();
    let webview = main_webview(&app);
    let cases = [
        (
            "default.scheme",
            "\"D\"",
            "the value is outside the allowed set",
            "D",
        ),
        (
            "default.extra_local",
            "{\"position\":\"end\"}",
            "malformed object: missing field \"enabled\"",
            "",
        ),
        (
            "default.extra_local",
            "{\"enabled\":true}",
            "malformed object: missing field \"position\"",
            "",
        ),
        (
            "default.extra_local",
            "{\"enabled\":true,\"position\":\"start\",\"typo\":1}",
            "malformed object: 1 unknown field(s)",
            "typo",
        ),
        (
            "default.extra_local",
            "{\"enabled\":true,\"position\":\"End\"}",
            "the value is outside the allowed set",
            "End",
        ),
        (
            "sync.skip_identical",
            "\"yes\"",
            "expected boolean, found string",
            "",
        ),
    ];
    for (key, value, expected, marker) in cases {
        let error = invoke_settings_set(
            &webview,
            serde_json::json!([{ "key": key, "value": value }]),
        )
        .expect_err("the invalid setting value must be rejected");
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
        assert_eq!(
            error["params"]["reason"],
            serde_json::json!(expected),
            "{key}: the reason is the store Display verbatim"
        );
        if !marker.is_empty() {
            let reason = error["params"]["reason"]
                .as_str()
                .expect("the reason is a string");
            assert!(
                !reason.contains(marker),
                "{key}: the rejected text must not be interpolated, got {reason:?}"
            );
        }
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_rejected_settings_set_writes_nothing() {
    // The all-or-nothing half of §6.9 at the IPC boundary: a list with
    // any invalid entry writes nothing at all — not the valid entries'
    // settings rows, and no journal entry claiming a change.
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    // Act: scan.max_depth=15 is valid, backup.retention=0 is not.
    let error = invoke_settings_set(
        &webview,
        serde_json::json!([
            { "key": "scan.max_depth", "value": "15" },
            { "key": "backup.retention", "value": "0" },
        ]),
    )
    .expect_err("the list with an invalid entry must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["key"],
        serde_json::json!("backup.retention"),
        "the rejection names the offending key, not the valid one"
    );

    // Assert: the valid entry's key stayed at its default, and the
    // journal is empty.
    let items = invoke_settings_get(&webview).expect("the read must succeed");
    assert_eq!(value_of(&items, "scan.max_depth"), "6");
    assert_eq!(value_of(&items, "backup.retention"), "10");
    assert!(
        journal_entries(&database).is_empty(),
        "a rejected save journals nothing"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_failed_settings_set_rolls_back_its_journal_entries() {
    // D-051's in-transaction semantics, proven through the real
    // command: the journal entry shares the operation's transaction,
    // so a failure AFTER a set and its entry both succeeded rolls both
    // back — the journal must not claim a change that never committed.
    // The failure is staged deterministically inside the database: a
    // trigger that rejects exactly the second key's journal insert
    // (RAISE(ABORT) → SQLITE_CONSTRAINT → the shared base classifier's
    // E_VALIDATION with the SQLite facts in details).
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    // One committed change first — the baseline the rollback must
    // restore to (and its journal entry must stay).
    invoke_settings_set(
        &webview,
        serde_json::json!([{ "key": "scan.max_depth", "value": "9" }]),
    )
    .expect("the baseline save must succeed");
    assert_eq!(journal_entries(&database).len(), 1);
    // Stage the trigger through the executor (the same connection the
    // command uses).
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER reject_language_journal BEFORE INSERT ON action_log
             WHEN NEW.entity_id = 'ui.language'
             BEGIN SELECT RAISE(ABORT, 'test: reject'); END;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("staging the trigger must work");

    // Act: scan.max_depth=12 applies and journals; then ui.language
    // applies (the shipped-locale member, D-531), and its journal
    // insert aborts the whole transaction.
    let error = invoke_settings_set(
        &webview,
        serde_json::json!([
            { "key": "scan.max_depth", "value": "12" },
            { "key": "ui.language", "value": "\"en\"" },
        ]),
    )
    .expect_err("the staged abort must fail the save");
    assert_eq!(
        error["code"],
        serde_json::json!("E_VALIDATION"),
        "the constraint abort maps through the base classifier: {error}"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ConstraintViolation"),
        "the SQLite facts travel in details: {error}"
    );

    // Assert: BOTH keys are back — the set that had already succeeded
    // (scan.max_depth) and the one whose journal insert aborted
    // (ui.language) — and the journal still holds exactly the
    // baseline's one entry: the rolled-back entry vanished with the
    // rolled-back set. The language half is pinned at the STORED row:
    // the rolled-back write must leave no row at all (a fresh
    // database starts without one), which a settings-map assertion
    // cannot see — the map serves the same "en" default either way.
    let items = invoke_settings_get(&webview).expect("the read must succeed");
    assert_eq!(value_of(&items, "scan.max_depth"), "9");
    assert_eq!(
        stored_setting(&database, "ui.language"),
        None,
        "the rolled-back ui.language write must leave no stored row"
    );
    let entries = journal_entries(&database);
    assert_eq!(entries.len(), 1, "only the baseline entry survived");
    assert_eq!(
        entries[0].entity.as_ref().map(|(_, id)| id.as_str()),
        Some("scan.max_depth")
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn changing_default_settings_never_touches_existing_projects() {
    // DEF-005/PRJ-012 at the IPC boundary, in the D-039 store-suite
    // shape: a real project row (seeded through the store directly —
    // the tests' recorded boundary; the row-creating command
    // `project_add_manual` (T-074) exists but is not what this test
    // exercises) survives a change of
    // all four `default.*` settings untouched. The second half of the
    // boundary is structural: `settings_set` only ever addresses the
    // fourteen §6.5 keys (the unknown-key rejection), and the settings
    // path writes only `settings` and `action_log` rows.
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let project_id = eunomia_store::values::new_id();
    let seeded_id = project_id.clone();
    let seeded_at = eunomia_store::values::now_utc();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "INSERT INTO projects (id, path, path_key, name, label, color, added_via,
                                   sort_order, scheme, base_name, created_at, updated_at)
             VALUES (?1, ?2, ?2, 'Kept project', 'KEPT', 'teal', 'manual',
                     1, 'C', 'CLAUDE.md', ?3, ?3)",
            rusqlite::params![seeded_id, "/tmp/eunomia-test-project", seeded_at],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("seeding the project row must work");
    let webview = main_webview(&app);

    // Act: change all four `default.*` settings away from the
    // project's own values.
    invoke_settings_set(
        &webview,
        serde_json::json!([
            { "key": "default.scheme", "value": "\"B\"" },
            { "key": "default.base_name", "value": "\"AGENTS.md\"" },
            { "key": "default.extra_local", "value": "{\"enabled\":true,\"position\":\"start\"}" },
            { "key": "default.extra_project", "value": "{\"enabled\":true,\"position\":\"start\"}" },
        ]),
    )
    .expect("changing the defaults must succeed");

    // Assert: the project row is unchanged — its own scheme, base name
    // and all four extra-file columns, and the same single row.
    let expected_id = project_id;
    let (
        scheme,
        base_name,
        local_enabled,
        local_pos,
        project_enabled,
        project_pos,
        project_count,
    ): (String, String, i64, String, i64, String, i64) =
        tauri::async_runtime::block_on(database.run(move |tx| {
            tx.query_row(
                "SELECT scheme, base_name, extra_local_enabled,
                        extra_local_position, extra_project_enabled,
                        extra_project_position,
                        (SELECT COUNT(*) FROM projects)
                 FROM projects WHERE id = ?1",
                rusqlite::params![expected_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .map_err(crate::db::sqlite_error_to_app_error)
        }))
        .expect("re-reading the project row must work");
    assert_eq!(scheme, "C");
    assert_eq!(base_name, "CLAUDE.md");
    assert_eq!(local_enabled, 0);
    assert_eq!(local_pos, "end");
    assert_eq!(project_enabled, 0);
    assert_eq!(project_pos, "end");
    assert_eq!(project_count, 1, "no project rows were created or changed");
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_corrupt_settings_cell_answers_the_fallback_envelope_not_validation() {
    // The corrupt-cells wire contract (the D-052 T-027 round-2 rule,
    // applied to the settings table): a stored value cell outside its
    // contract is database corruption, NOT caller input — both the
    // read command and the save command's final map fail with the
    // recorded D-037 fallback, a `SettingsCorrupt` diagnostic, empty
    // params, and class-only `os_message` (a tampered cell is
    // arbitrary database text; params and os_message feed the log line
    // and the localized message).
    let (temp, app) = settings_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    invoke_settings_set(
        &webview,
        serde_json::json!([{ "key": "scan.max_depth", "value": "9" }]),
    )
    .expect("the baseline save must succeed");
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute(
            "UPDATE settings SET value = 'not json' WHERE key = 'scan.max_depth'",
            [],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tampering the value cell through the executor must work");

    // The read command.
    let error = invoke_settings_get(&webview).expect_err("a corrupt cell must fail the read");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SettingsCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored settings value cell is not valid JSON"),
        "the diagnostic names the class only, never the stored value"
    );

    // The save command's final map fails the same way — its read half
    // uses the read mapping (a healthy key cannot be saved past a
    // corrupt sibling). The language value is the shipped locale (the
    // store's ui.language vocabulary, D-531), so validation passes and
    // the corrupt-sibling read is what fails.
    let error = invoke_settings_set(
        &webview,
        serde_json::json!([{ "key": "ui.language", "value": "\"en\"" }]),
    )
    .expect_err("the save's final map must fail on the corrupt cell");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SettingsCorrupt")
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn settings_commands_answer_honestly_without_a_database() {
    // Recovery mode (no `Db` managed): the Settings window cannot be
    // served, and the honest answer for both commands is the recorded
    // fallback with a diagnostic naming the state — not a panic, and
    // not the §6.5 defaults pretending to be the user's settings.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::settings_get,
            crate::commands::settings_set
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let webview = main_webview(&app);
    let error = invoke_settings_get(&webview).expect_err("the read without a database must fail");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert!(
        error["details"]["os_kind"] == serde_json::json!("NoDatabase"),
        "the diagnostic names the state, got {error}"
    );
    let error = invoke_settings_set(
        &webview,
        serde_json::json!([{ "key": "ui.language", "value": "\"en\"" }]),
    )
    .expect_err("the save without a database must fail");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert!(
        error["details"]["os_kind"] == serde_json::json!("NoDatabase"),
        "the diagnostic names the state, got {error}"
    );
}

#[test]
fn the_settings_commands_are_registered_with_the_specta_builder() {
    // The §7.10 Settings-module names, each registered exactly once —
    // without this pin, dropping a registration would leave
    // `export_bindings_are_up_to_date` green while it silently rewrote
    // the committed bindings without the command (the D-034
    // wiring-pin rationale).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    for name in ["settings_get", "settings_set"] {
        assert_eq!(
            lib.matches(&format!("commands::{name}")).count(),
            1,
            "lib.rs must register the `{name}` command exactly once (§7.10, D-009)"
        );
    }
}

// ---------------------------------------------------------------------------
// `projects_list` (T-072, §7.10 Projects module, §7.1, §7.4 MAIN-028,
// DB-014/DB-021, D-09/DB-032, D-084)
// ---------------------------------------------------------------------------

/// A mock app with `projects_list` registered over a fresh database in
/// a temp root — the healthy-app state (the `activity_app` shape).
fn projects_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    (temp, app)
}

/// Creates a real available repository folder under `root`: the D-084
/// probe needs the directory, read access and a `.git` entry — a bare
/// `.git` directory is enough, no git plumbing is involved.
fn repo_dir(root: &std::path::Path, name: &str) -> std::path::PathBuf {
    let repo = root.join(name);
    std::fs::create_dir_all(repo.join(".git"))
        .expect("creating the repository folder and its .git entry must work");
    repo
}

/// One [`NewProject`] with the given display fields and a fixed
/// default write configuration — the column fields are what the tests
/// vary; the §6.5 settings the column never reads stay at defaults.
fn column_project<'a>(
    path: &'a str,
    path_key: &'a str,
    name: &'a str,
    label: &'a str,
    color: &'a str,
) -> eunomia_store::projects::NewProject<'a> {
    use eunomia_store::projects::AddedVia;
    use eunomia_store::settings::{BaseName, ExtraFile, Position, Scheme};
    eunomia_store::projects::NewProject {
        path,
        path_key,
        name,
        label,
        color,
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
    }
}

/// Seeds one project through the repository (the `Db::run` path a
/// producing command takes) and returns its row id. The path arrives
/// owned and the display fields as `'static` spellings — the
/// executor's closure is `'static`, so nothing may borrow the
/// test's stack.
fn seed_project(
    database: &crate::db::Db,
    path: String,
    path_key: &'static str,
    name: &'static str,
    label: &'static str,
    color: &'static str,
) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let new = column_project(&path, path_key, name, label, color);
        eunomia_store::projects::create(tx, &new)
            .map(|project| project.id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding a project through the repository must work")
}

/// Invokes `projects_list` with the given `includeArchived` wire value
/// (`null` omitted is the default-active read), deserializing the
/// success payload into the typed DTO.
fn invoke_projects_list(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    include_archived: serde_json::Value,
) -> Result<Vec<crate::commands::ProjectColumnEntry>, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "projects_list",
            serde_json::json!({ "includeArchived": include_archived }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<Vec<crate::commands::ProjectColumnEntry>>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

#[test]
fn projects_list_serves_active_columns_in_sort_order_over_ipc() {
    // Arrange: three real repositories created in Gamma-Alpha-Beta
    // order (creation appends sort_order 1,2,3), then reordered
    // through the repository to Alpha-Beta-Gamma — the list must
    // follow `sort_order`, not insertion or id order; plus a fourth
    // project whose folder was never created (the D-09 unavailable
    // case) and a seeded `last_synced_at` on one row (a real run
    // stamps it only through `sync::phase3`'s `record_last_synced`,
    // and no sync runs here — the seeding path the tests record).
    let (temp, app) = projects_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let gamma = seed_project(
        &database,
        repo_dir(temp.path(), "gamma").display().to_string(),
        "/gamma",
        "Gamma",
        "GAM",
        "blue",
    );
    let alpha = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let beta = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let vanished_path = temp.path().join("never-created").display().to_string();
    let vanished = seed_project(
        &database,
        vanished_path,
        "/never-created",
        "Vanished",
        "VAN",
        "amber",
    );
    let (alpha_id, beta_id, gamma_id, vanished_id) = (alpha, beta, gamma, vanished);
    // D-093: `reorder` renumbers the COMPLETE id set — all four rows,
    // moved to Alpha-Beta-Gamma-Vanished (the vanished project rides
    // along at the tail; its folder state is irrelevant to order).
    let ids = [
        alpha_id.clone(),
        beta_id.clone(),
        gamma_id.clone(),
        vanished_id.clone(),
    ];
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::reorder(tx, &ids.iter().map(String::as_str).collect::<Vec<_>>())
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("reordering through the repository must work");
    // the only `last_synced_at` writer is a real run (OUT-020:
    // `sync::phase3`'s `record_last_synced`), and none runs here —
    // seed the wire fact directly, the way the corrupt-cell
    // tests seed their cells.
    let vanished_for_stamp = vanished_id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE projects SET last_synced_at = ?1 WHERE id = ?2",
            rusqlite::params!["2026-11-19T10:30:00.000Z", vanished_for_stamp],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("stamping last_synced_at through the executor must work");

    // Act
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the active-columns read must succeed");

    // Assert: sort_order order — the reorder moved Alpha to the front
    // — with every column field on the wire. The vanished folder is a
    // flag + reason, not an error (D-09/MAIN-028); its dirty flag is
    // false under the boundary `dirty_verdict` documents; its stamped
    // time round-trips and the never-synced rows answer `None`.
    assert_eq!(
        columns
            .iter()
            .map(|entry| entry.project.id.as_str())
            .collect::<Vec<_>>(),
        [
            alpha_id.as_str(),
            beta_id.as_str(),
            gamma_id.as_str(),
            vanished_id.as_str()
        ],
        "the columns follow sort_order (ALG-001's read order), not insertion order"
    );
    let first = &columns[0];
    assert_eq!(first.project.id, alpha_id);
    assert_eq!(first.project.name, "Alpha");
    assert_eq!(first.project.label, "ALP");
    assert_eq!(first.project.color, Color::Red);
    assert_eq!(first.project.state, "active");
    assert!(first.available, "a real repository folder is available");
    assert_eq!(first.unavailable_reason, None);
    assert!(!first.dirty);
    // The T-257 watch flags' cold baseline: no watch service runs in
    // this harness (no `FileWatchState` even managed), so the carrier
    // answers the clean baseline — absent ≡ clean, the service's own
    // diff rule. The LIVE verdicts are pinned by the watch-section
    // carrier test.
    assert!(
        !first.external_changed && !first.file_deleted,
        "without a watch service every column reads the clean baseline"
    );
    assert_eq!(
        first.unwatched_reason, None,
        "without a watch service no file reads as lost from observation — \
         the notice's cold baseline, the same absent ≡ clean rule"
    );
    assert_eq!(first.project.last_synced_at, None);
    let vanished_column = &columns[3];
    assert!(!vanished_column.available, "the missing folder is a flag");
    assert_eq!(
        vanished_column.unavailable_reason.as_deref(),
        Some("missing"),
        "the D-084 verdict names the D-09 text"
    );
    assert!(!vanished_column.dirty);
    assert_eq!(
        vanished_column.project.last_synced_at.as_deref(),
        Some("2026-11-19T10:30:00.000Z")
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_list_widens_to_archived_rows_by_the_wire_flag() {
    // Arrange: Alpha, Beta, Gamma created in order, then Beta archived
    // — §6.4 keeps its position, so the table order stays
    // Alpha, Beta, Gamma with Beta carrying `archived`.
    let (temp, app) = projects_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let alpha = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let beta = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let gamma = seed_project(
        &database,
        repo_dir(temp.path(), "gamma").display().to_string(),
        "/gamma",
        "Gamma",
        "GAM",
        "blue",
    );
    let beta_id = beta.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::archive(tx, &beta_id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("archiving through the repository must work");
    let webview = main_webview(&app);

    // Act + assert, first half: the default read carries the active
    // columns only — the archived row is filtered out, and the
    // survivors keep their relative sort_order.
    let active = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the default read must succeed");
    assert_eq!(
        active
            .iter()
            .map(|entry| entry.project.id.as_str())
            .collect::<Vec<_>>(),
        [alpha.as_str(), gamma.as_str()],
        "the default read is the active subset in sort_order"
    );

    // Second half: the explicit flag widens the same ordered read to
    // the whole table — Beta returns at its kept position, marked
    // archived, and DB-014's never-dirty rule rides on the wire.
    let all = invoke_projects_list(&webview, serde_json::json!(true))
        .expect("the widened read must succeed");
    assert_eq!(
        all.iter()
            .map(|entry| entry.project.id.as_str())
            .collect::<Vec<_>>(),
        [alpha.as_str(), beta.as_str(), gamma.as_str()],
        "include_archived keeps the table-wide sort_order (archive keeps the position)"
    );
    let archived_entry = &all[1];
    assert_eq!(archived_entry.project.state, "archived");
    assert!(
        !archived_entry.dirty,
        "DB-014: an archived project is never dirty"
    );

    // Third half: an explicit false is the default, not a third mode.
    let explicit = invoke_projects_list(&webview, serde_json::json!(false))
        .expect("the explicit-false read must succeed");
    assert_eq!(
        explicit
            .iter()
            .map(|entry| entry.project.id.as_str())
            .collect::<Vec<_>>(),
        [alpha.as_str(), gamma.as_str()],
        "an explicit false is the default active read"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_list_answers_an_empty_list_for_a_fresh_database() {
    // The empty app's honest answer: an empty list, not an error and
    // not a null payload the frontend has to special-case.
    let (temp, app) = projects_app();
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("a fresh database must answer successfully");
    assert_eq!(columns, Vec::new());
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_hung_mount_degrades_the_projects_list_read_within_the_budget() {
    // T-700's acceptance criterion (the D-576 boundary note this task
    // closes): the command's own probe loop used to run EVERY folder
    // on ONE blocking closure with no budget — the same dead mount
    // T-606 bounded at the availability service left the window-open
    // read hanging, the UI without its list until the mount returned.
    // Now each folder is probed on its own task under the per-project
    // budget: the read answers within the ceiling, the hung projects
    // degrade to the timeout verdict, and the OTHER probes keep their
    // own verdicts in the same read — the absent folder's `missing`
    // and the unparked folder's plain `available` (one read proves
    // all three shapes). The park is
    // the honest hung-mount shape at the probe seam (a portable stuck
    // stat is not constructible — D-156/D-575's boundary; the probe
    // parks BEFORE the D-084 calls, T-606's harness verbatim). Driven
    // through the DIRECT impl entry (the `project_add_manual_impl`
    // battery's shape): the mock-runtime IPC helper blocks
    // unboundedly, and the thread-local warn capture needs the future
    // polled on the calling thread. The production budget is the
    // availability service's `PROBE_BUDGET` (the wrapper passes it —
    // the wiring pin below); this battery injects the short window so
    // the expiry arm is reachable without ten real seconds (the
    // D-156 knob's function-shaped parameter).
    let (temp, app) = projects_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    // alpha: the first row (creation order is `sort_order`) — the
    // project whose folder "sits on the dead mount".
    let alpha_folder = repo_dir(temp.path(), "alpha");
    let alpha_id = seed_project(
        &database,
        alpha_folder.display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    // beta, delta: healthy projects whose folders sit on the "dying"
    // mount too — two more parked probes so the wall time
    // discriminates what one parked project cannot (three hung probes
    // answer in ≈ one budget concurrently; a sequential loop would
    // sit at three — T-606's battery's arithmetic).
    let beta_folder = repo_dir(temp.path(), "beta");
    let beta_id = seed_project(
        &database,
        beta_folder.display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let delta_folder = repo_dir(temp.path(), "delta");
    let delta_id = seed_project(
        &database,
        delta_folder.display().to_string(),
        "/delta",
        "Delta",
        "DEL",
        "amber",
    );
    // omega: a healthy project whose folder is NOT parked — the
    // available verdict must survive the degraded read untouched, so
    // ONE read proves all three shapes (available / missing /
    // probe_timed_out), not only unavailable ones (the round-1 review
    // P3-5).
    let omega_folder = repo_dir(temp.path(), "omega");
    let omega_id = seed_project(
        &database,
        omega_folder.display().to_string(),
        "/omega",
        "Omega",
        "OME",
        "violet",
    );
    // gamma: the folder that is genuinely ABSENT — the D-084
    // `missing` verdict, the healthy probe's own answer class.
    let gamma_id = seed_project(
        &database,
        temp.path()
            .join("gamma-never-created")
            .display()
            .to_string(),
        "/gamma",
        "Gamma",
        "GAM",
        "blue",
    );

    // Baseline: the healthy world — every probe answers, each project
    // keeps its own verdict, and the facade stays SILENT (the D-575 F6
    // discipline: an unconditional or premature degrade line reddens
    // the empty-capture assert).
    let healthy_capture = WarnCapture::new();
    let healthy_subscriber = warn_capture_subscriber(&healthy_capture);
    tracing::subscriber::with_default(healthy_subscriber, || {
        let baseline = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::commands::projects_list_impl(app.handle().clone(), None, HUNG_WORLD_BUDGET),
            )
            .await
        })
        .expect("the healthy read must answer within the ceiling, not hang")
        .expect("the baseline read must succeed");
        let by_id = |id: &str| {
            baseline
                .iter()
                .find(|entry| entry.project.id == id)
                .unwrap()
        };
        assert!(
            by_id(&alpha_id).available,
            "a real repository folder is available"
        );
        assert!(
            by_id(&beta_id).available,
            "a real repository folder is available"
        );
        assert!(
            by_id(&delta_id).available,
            "a real repository folder is available"
        );
        assert!(
            by_id(&omega_id).available,
            "a real repository folder is available"
        );
        assert!(!by_id(&gamma_id).available, "the absent folder is a flag");
        assert_eq!(
            by_id(&gamma_id).unavailable_reason.as_deref(),
            Some("missing"),
            "the absent folder keeps the D-084 verdict, not a timeout"
        );
    });
    let healthy_log = healthy_capture.text();
    assert!(
        healthy_log.is_empty(),
        "a read whose every probe answered logs nothing, got: {healthy_log}"
    );

    // The mount dies (three probes will park and never answer);
    // gamma's folder stays absent and omega's stays healthy. The read
    // must degrade the three and keep the other two verdicts.
    let alpha_park = crate::availability::probe_park::park(alpha_folder.clone());
    let beta_park = crate::availability::probe_park::park(beta_folder.clone());
    let delta_park = crate::availability::probe_park::park(delta_folder.clone());

    // The degraded read, driven under the capture so the facade line
    // is observed on the polling thread: the three parked probes
    // expire at the budget, gamma stays `missing`, and the read
    // RETURNS — what the pre-T-700 body could not do. The elapsed
    // bound pins the CONCURRENCY the constant's doc rests on: three
    // hung probes answer in ≈ one budget, so the read stays under two
    // — a sequential probe loop would sit at three (the T-606
    // battery's discrimination). Every drive is wrapped in the outer
    // DEGRADE_CEILING so a budget regression fails BY NAME, not by
    // hanging the suite.
    let degraded_capture = WarnCapture::new();
    let degraded_subscriber = warn_capture_subscriber(&degraded_capture);
    let degraded_started = std::time::Instant::now();
    tracing::subscriber::with_default(degraded_subscriber, || {
        let degraded = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::commands::projects_list_impl(app.handle().clone(), None, HUNG_WORLD_BUDGET),
            )
            .await
        })
        .expect(
            "the read over the hung probes must answer within the ceiling, not \
             hang — the probe budget regressed",
        )
        .expect("the read must succeed — an expired probe is a verdict, not a failure");
        let by_id = |id: &str| {
            degraded
                .iter()
                .find(|entry| entry.project.id == id)
                .unwrap()
        };
        for id in [&alpha_id, &beta_id, &delta_id] {
            let entry = by_id(id);
            assert!(
                !entry.available,
                "a probe that never answers marks the project unavailable"
            );
            assert_eq!(
                entry.unavailable_reason.as_deref(),
                Some("probe_timed_out"),
                "the expiry's own spelling, byte-identical to the event's fifth class"
            );
        }
        let gamma_entry = by_id(&gamma_id);
        assert!(
            !gamma_entry.available,
            "the absent folder stays unavailable in the degraded read"
        );
        assert_eq!(
            gamma_entry.unavailable_reason.as_deref(),
            Some("missing"),
            "the healthy probe's own verdict rides the same degraded read"
        );
        let omega_entry = by_id(&omega_id);
        assert!(
            omega_entry.available,
            "the unparked folder's available verdict survives the degraded read \
             untouched"
        );
        assert_eq!(
            omega_entry.unavailable_reason, None,
            "an available entry carries no reason beside the degraded read"
        );
        // The rows keep `sort_order` (ALG-001): the bounded loop must
        // not scramble the columns the way a result-order join would
        // (gamma was seeded last, so its column position is last too).
        assert_eq!(
            degraded
                .iter()
                .map(|entry| entry.project.id.as_str())
                .collect::<Vec<_>>(),
            [
                alpha_id.as_str(),
                beta_id.as_str(),
                delta_id.as_str(),
                omega_id.as_str(),
                gamma_id.as_str()
            ],
            "the read keeps the rows' sort_order across the bounded probes"
        );
    });
    assert!(
        degraded_started.elapsed() < HUNG_WORLD_BUDGET * 2,
        "three hung probes must answer in about one budget (concurrent tasks), \
         not three (sequential): {} ms",
        degraded_started.elapsed().as_millis()
    );
    // The degrade's one line: WARN, the read's expired count, the
    // injected budget — class-only (numbers, no ids, no paths), one
    // line per read (the read is the episode).
    let degraded_log = degraded_capture.text();
    assert!(
        degraded_log.contains(" WARN ")
            && degraded_log.contains("project-folder probes exceeded the budget")
            && degraded_log.contains("count=3")
            && degraded_log.contains("budget_ms=150"),
        "the expired probes warn once with the count and the budget, got: {degraded_log}"
    );
    assert_eq!(
        degraded_log.matches(" WARN ").count(),
        1,
        "one warn per read — the read is the episode, got: {degraded_log}"
    );

    // Teardown: release the parks (waking the parked probe threads so
    // none leaks past the test), then the Windows rule — the managed
    // `Db` closes first.
    drop(alpha_park);
    drop(beta_park);
    drop(delta_park);
    drop(app);
    drop(temp);
}

#[test]
fn the_projects_list_read_runs_under_the_availability_budget() {
    // T-700's wiring pin (the D-034 rationale, the `projects_list`
    // registration pin's twin): the production wrapper is the ONE
    // caller that chooses the budget, and it must pass the
    // availability service's `PROBE_BUDGET` constant — a hand-rolled
    // literal would fork the one patience vocabulary D-576 reading 2
    // recorded. Without this pin, swapping the argument (or dropping
    // the bounded loop once the parameter exists) would leave the
    // acceptance battery green — it injects its own short window by
    // design.
    let source = crate::config_tests::strip_comments(include_str!("commands.rs"));
    assert!(
        source.contains(
            "projects_list_impl(app, include_archived, crate::availability::PROBE_BUDGET)"
        ),
        "the `projects_list` wrapper must pass the availability service's probe \
         budget to the impl"
    );
}

#[test]
fn projects_list_answers_honestly_without_a_database() {
    // Recovery mode (the `activity_list` pin): no `Db` managed — the
    // recorded D-037 fallback with the `NoDatabase` diagnostic, never
    // a pretend-empty list that would lie about the projects table
    // being empty.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let webview = main_webview(&app);
    let error = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect_err("the no-database state must fail honestly");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn a_corrupt_projects_cell_answers_the_fallback_envelope_not_validation() {
    // The corrupt-cells wire contract (the T-027 round-2 rule, applied
    // to the projects table): a stored vocabulary cell outside its
    // CHECK vocabulary is corruption, NOT caller input — the read
    // fails with the recorded D-037 fallback, a `ProjectsCorrupt`
    // diagnostic, empty params, and a class-only `os_message` (a
    // tampered cell is arbitrary database text; `params` and
    // `os_message` feed the log line and the localized message).
    // Written through the `ignore_check_constraints` test seam — the
    // schema CHECKs make such a cell unreachable through the API.
    let (temp, app) = projects_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "PRAGMA ignore_check_constraints = 1;\n\
             UPDATE projects SET state = 'vanished';\n\
             PRAGMA ignore_check_constraints = 0;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tampering the state cell through the executor must work");

    // Act: the widened read — the default `state = 'active'` filter
    // would shield the tampered row from ever being decoded, so the
    // whole-table read is what surfaces the corrupt cell.
    let webview = main_webview(&app);
    let error = invoke_projects_list(&webview, serde_json::json!(true))
        .expect_err("a corrupt cell must fail the read");

    // Assert
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ProjectsCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored state cell is outside its vocabulary"),
        "the diagnostic names the column and class only, never the stored value"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_projects_list_command_is_registered_with_the_specta_builder() {
    // The §7.10 Projects-module name, registered exactly once — the
    // D-034 wiring-pin rationale: without this pin, dropping the
    // registration would leave `export_bindings_are_up_to_date` green
    // while it silently rewrote the committed bindings without the
    // command.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::projects_list").count(),
        1,
        "lib.rs must register the `projects_list` command exactly once (§7.10, D-009)"
    );
}

#[test]
fn the_project_get_command_is_registered_with_the_specta_builder() {
    // The §7.10 Projects-module name, registered exactly once — the
    // D-034 wiring-pin rationale (the `projects_list` pin's twin for
    // the per-entity read, T-382/D-293): without this pin, dropping
    // the registration would leave `export_bindings_are_up_to_date`
    // green while it silently rewrote the committed bindings without
    // the command.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::project_get").count(),
        1,
        "lib.rs must register the `project_get` command exactly once (§7.10, D-009)"
    );
}

// ---------------------------------------------------------------------------
// The startup's parked DB-open refusals (T-440, D-397 — D-332's
// round-1 P3-2 follow-up): the too-new verdict (DB-004) and the
// rolled-back-migration verdict (UPD-004) reach the frontend through
// the commands' honest answers instead of aborting the launch
// ---------------------------------------------------------------------------

/// The mock app in the session state the `setup` hook produces when a
/// typed DB-open refusal parks its envelope (T-440, D-397): the
/// recovery-mode shape — the layout up, `DataRoot` published, NO `Db`
/// managed — plus the managed [`crate::StartupDbRefusal`] the hook's
/// failure arm parks. The three commands cover the session's answer
/// surface: `projects_list` (the frontend startup probe's read — the
/// envelope must arrive HERE, App.vue's `checkStartupMode`), `app_info`
/// (the separate facts read, whose Ok answer carries the root banner
/// and the screens' `data_dir`), and `library_get` (a second database
/// command, proving the refusal is `managed_db`'s shared funnel, not a
/// `projects_list` special case).
fn startup_refusal_app(
    root: &std::path::Path,
    refusal: crate::errors::AppError,
) -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::projects_list,
            crate::commands::app_info,
            crate::commands::library_get,
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(root.to_path_buf()));
    app.manage(crate::StartupDbRefusal(refusal));
    app
}

/// The real too-new envelope the hook's failure arm parks: the
/// database file staged the `db_tests.rs` way (a hand-made file at
/// `latest + 1`, the gate's own worst case) and refused by the same
/// `Db::open` the hook calls — the parked value is this error's
/// `app_error()`, so the test stages the producer's own wire form,
/// never a hand-composed envelope.
fn too_new_refusal_envelope(temp: &tempfile::TempDir) -> crate::errors::AppError {
    let db_path = data_dirs::db_file_path(temp.path());
    let connection =
        rusqlite::Connection::open(&db_path).expect("creating the newer database file must work");
    let newer = eunomia_store::storage::latest_schema_version() as i64 + 1;
    connection
        .pragma_update(None, "user_version", newer)
        .expect("setting the newer user_version must work");
    drop(connection);
    match crate::db::Db::open(temp.path()) {
        Ok(_) => panic!("a database newer than the app must be refused"),
        Err(error) => error
            .app_error()
            .expect("a too-new refusal must carry the typed wire form"),
    }
}

/// The real migration-failure envelope the hook's failure arm parks:
/// obtained the `db_tests.rs` way (the recorded honest boundary —
/// src-tauri cannot synthesize the store's variant, and no second
/// embedded migration exists for `Db::open` to fail on a real upgrade,
/// so the fixture drives the store on the conflicting-table database
/// and re-shapes the error to the UPD-004 with-copy case the
/// classifier maps).
fn migration_refusal_envelope(temp: &tempfile::TempDir) -> crate::errors::AppError {
    let db_path = data_dirs::db_file_path(temp.path());
    let backups_dir = data_dirs::db_backups_dir(temp.path());
    let connection = rusqlite::Connection::open(&db_path)
        .expect("creating the conflicting fixture database must work");
    connection
        .execute(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)",
            [],
        )
        .expect("creating the conflicting table must work");
    drop(connection);
    let real_error = {
        let mut connection = eunomia_store::storage::open_db(&db_path)
            .expect("opening the fixture database must work");
        eunomia_store::storage::run_migrations(&mut connection, &backups_dir)
            .expect_err("the conflicting table must fail the migration")
    };
    let eunomia_store::storage::StorageError::Migration {
        source,
        backup: None,
    } = real_error
    else {
        panic!("the store must report a migration failure");
    };
    let backup_path = backups_dir.join("pre-migration-v1-20261118T101500123Z.sqlite3");
    std::fs::write(&backup_path, b"fixture stand-in for the pre-migration copy")
        .expect("writing the fixture copy must work");
    let store_error = eunomia_store::storage::StorageError::Migration {
        source,
        backup: Some(backup_path),
    };
    let within_range = rusqlite::Connection::open_in_memory().unwrap();
    within_range
        .pragma_update(
            None,
            "user_version",
            eunomia_store::storage::latest_schema_version() as i64,
        )
        .unwrap();
    let error = crate::db::classify_migration_failure(&within_range, &db_path, store_error);
    error
        .app_error()
        .expect("a migration failure with a copy must carry the typed wire form")
}

#[test]
fn projects_list_answers_the_parked_too_new_refusal_over_ipc() {
    // The startup probe's read (App.vue's `checkStartupMode` → the
    // store's `load()`) must answer the parked envelope — THE pin of
    // T-440: the process stays alive and the message screen the
    // frontend renders is reachable in the real app. The oracle is
    // the §10/DB-004 contract (D-332's producer reading): the code
    // literal, the code's own default message key, the three
    // interpolation params (the rejected path, the file's schema
    // version, the app's), and no OS details.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = startup_refusal_app(temp.path(), too_new_refusal_envelope(&temp));
    let webview = main_webview(&app);
    let error = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect_err("the too-new session must refuse the database read");
    assert_eq!(error["code"], serde_json::json!("E_DB_TOO_NEW"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_too_new"));
    assert_eq!(
        error["params"]["path"],
        serde_json::json!(data_dirs::db_file_path(temp.path()).display().to_string()),
        "the envelope must carry the rejected database path, got: {error}"
    );
    assert_eq!(
        error["params"]["database_schema_version"],
        serde_json::json!((eunomia_store::storage::latest_schema_version() + 1).to_string()),
        "the envelope must carry the file's schema version, got: {error}"
    );
    assert_eq!(
        error["params"]["app_schema_version"],
        serde_json::json!(eunomia_store::storage::latest_schema_version().to_string()),
        "the envelope must carry the app's schema version, got: {error}"
    );
    assert_eq!(
        error["details"],
        serde_json::json!(null),
        "a too-new refusal is a verdict, not an OS failure, got: {error}"
    );
    // Windows teardown rule: the app's managed state closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_list_answers_the_parked_migration_refusal_over_ipc() {
    // The UPD-004 arm of the same pin: the rolled-back migration's
    // envelope — `E_UPDATE_FAILED` carrying the deliberate
    // `errors.update_migration_failed` key (the discriminator the
    // frontend's `isMigrationFailureEnvelope` reads) with the database
    // path and the pre-migration copy path as params.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = startup_refusal_app(temp.path(), migration_refusal_envelope(&temp));
    let webview = main_webview(&app);
    let error = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect_err("the migration-failed session must refuse the database read");
    assert_eq!(error["code"], serde_json::json!("E_UPDATE_FAILED"));
    assert_eq!(
        error["message_key"],
        serde_json::json!("errors.update_migration_failed")
    );
    assert_eq!(
        error["params"]["path"],
        serde_json::json!(data_dirs::db_file_path(temp.path()).display().to_string()),
        "the envelope must carry the database path, got: {error}"
    );
    assert_eq!(
        error["params"]["backup_path"],
        serde_json::json!(
            data_dirs::db_backups_dir(temp.path())
                .join("pre-migration-v1-20261118T101500123Z.sqlite3")
                .display()
                .to_string()
        ),
        "the envelope must carry the pre-migration copy path, got: {error}"
    );
    assert_eq!(
        error["details"],
        serde_json::json!(null),
        "a migration refusal is a verdict, not an OS failure, got: {error}"
    );
    // Windows teardown rule: the app's managed state closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_parked_refusal_is_the_shared_funnel_not_a_projects_list_case() {
    // A second database command answers the same parked envelope —
    // the refusal is `managed_db`'s honest answer for the whole
    // session (every database command, the probe's read among them),
    // not a special case routed for `projects_list`.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = startup_refusal_app(temp.path(), too_new_refusal_envelope(&temp));
    let webview = main_webview(&app);
    let response = tauri::test::get_ipc_response(
        &webview,
        invoke_request("library_get", serde_json::json!({ "includeHidden": null })),
    );
    let error = response.expect_err("the too-new session must refuse the library read");
    assert_eq!(error["code"], serde_json::json!("E_DB_TOO_NEW"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_too_new"));
    // Windows teardown rule: the app's managed state closes first.
    drop(app);
    drop(temp);
}

#[test]
fn app_info_keeps_its_any_mode_answer_in_the_refused_session() {
    // The facts read's pose (the card's headline command): `app_info`
    // stays the non-database command its contract pins — it answers
    // Ok in the refused session exactly as in recovery mode, with the
    // fresh-database flag degraded to false. The root banner's
    // `running_as_root` fact and the mode screens' `data_dir` ride
    // this Ok answer (D-332: "the root banner rides every branch"); a
    // typed refusal here would break both and leave the probe blind.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = startup_refusal_app(temp.path(), too_new_refusal_envelope(&temp));
    let info = invoke_app_info(&main_webview(&app)).expect("the facts read must answer Ok");
    assert_eq!(info.identifier, "pro.yepbro.eunomiasync");
    assert_eq!(
        info.data_dir,
        temp.path().display().to_string(),
        "the data dir is served from DataRoot — the facts read needs no database"
    );
    assert!(
        !info.db_created_fresh,
        "a refused startup created no fresh database"
    );
    // Windows teardown rule: the app's managed state closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_running_database_outranks_the_parked_refusal() {
    // The shadowing pin (round-1 review P3-3, D-397's documented
    // honesty): a session that recovered after a typed refusal —
    // `db_recreate`/`db_restore_backup` published a database while
    // the slot stayed managed (tauri keeps the first of a type;
    // there is no unmanage) — answers through the RUNNING database,
    // not the stale refusal. The envelope is produced over a scratch
    // root the same honest way; the session under test manages a
    // healthy database over its own root beside the parked slot.
    let scratch = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(scratch.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let envelope = too_new_refusal_envelope(&scratch);
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = startup_refusal_app(temp.path(), envelope);
    app.manage(database);
    let columns = invoke_projects_list(&main_webview(&app), serde_json::Value::Null)
        .expect("the running database must win over the parked refusal");
    assert!(
        columns.is_empty(),
        "the fresh database serves the honest empty list, not the refusal"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
    drop(scratch);
}

// The corrupt recovery pose's boundary ("the other commands' recovery
// poses are not broken", the card's AC) is the LANDED pin
// `projects_list_answers_honestly_without_a_database` above — a
// session with no `Db` and NO parked refusal (the corrupt startup's
// state) still answers the anonymous `NoDatabase` fallback there, and
// every other no-database pin in this suite (activity_list,
// variant_get, settings, sync reads) rides the same branch: the
// parked-refusal arm changes only the with-slot answer.

// ---------------------------------------------------------------------------
// `project_get` (T-382, §7.10 Projects module, §7.1 PRJ-008/PRJ-012,
// §6.9; the write twin `project_update`/D-204; the readings D-293)
// ---------------------------------------------------------------------------

/// A mock app with `project_get` (and its write twin, for the
/// prefill→patch symmetry pin) registered over a fresh database in a
/// temp root — the healthy-app state (the `projects_list_app` shape).
fn project_get_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    crate::db::Db,
) {
    let temp = tempfile::tempdir().expect("temp directory creates");
    crate::data_dirs::ensure_data_layout(temp.path()).expect("data layout creates");
    let database = crate::db::Db::open(temp.path()).expect("database opens");
    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::project_get,
            crate::project_update::project_update,
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds");
    // The write twin's gate reads a MANAGED flag state (a missing one
    // is the uninitialized-app bug `SyncRunningMissing`): the healthy
    // app manages it at startup, the test does the same. The flag is
    // down — no sync is live.
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(database.clone());
    (temp, app, database)
}

/// A mock app with `project_get` registered but **no** `Db` managed —
/// the recovery-mode state the honest fallback answers (the
/// `activity_app_without_db` shape).
fn project_get_app_without_db() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::project_get])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock app builds")
}

/// Runs one raw IPC request for `project_get` and splits the answer:
/// the typed DTO on success, the raw envelope JSON on failure (the
/// `invoke_app_info` shape).
fn invoke_project_get(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    project_id: &str,
) -> Result<crate::commands::ProjectDto, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "project_get",
            serde_json::json!({ "projectId": project_id }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::commands::ProjectDto>()
            .expect("the success payload must deserialize into the `project_get` DTO")),
        Err(error) => Err(error),
    }
}

/// Runs one raw IPC request for `cmd` with a JSON body, typed (the
/// symmetry pin's `project_update` leg — the unit answer the T-379
/// helpers deserialize).
fn invoke_raw<T: serde::de::DeserializeOwned>(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    cmd: &str,
    body: serde_json::Value,
) -> Result<T, serde_json::Value> {
    match tauri::test::get_ipc_response(webview, invoke_request(cmd, body)) {
        Ok(payload) => Ok(payload
            .deserialize::<T>()
            .expect("the success payload must deserialize")),
        Err(error) => Err(error),
    }
}

/// One `NewProject` whose write configuration is deliberately
/// NON-default in every PRJ-012 cell (scheme B, the other file name,
/// both extras enabled AND both positions off their §6.5 defaults —
/// a defaulted answer cannot pass any member) and whose description
/// is distinctive — the prefill set the default-seeded rows cannot
/// distinguish from a wiped row (the card's own wipe motivation: a
/// modal that renders defaults would save exactly the
/// `column_project` seed).
fn prefilled_project<'a>(
    path: &'a str,
    path_key: &'a str,
) -> eunomia_store::projects::NewProject<'a> {
    use eunomia_store::projects::AddedVia;
    use eunomia_store::settings::{BaseName, ExtraFile, Position, Scheme};
    eunomia_store::projects::NewProject {
        path,
        path_key,
        name: "Prefill Demo",
        label: "PREF",
        color: "teal",
        description: "stored prose the modal must prefill",
        added_via: AddedVia::Scan,
        scheme: Scheme::B,
        base_name: BaseName::ClaudeMd,
        extra_local: ExtraFile {
            enabled: true,
            position: Position::Start,
        },
        extra_project: ExtraFile {
            enabled: true,
            position: Position::Start,
        },
    }
}

/// Seeds one project through the store and stamps its sync time (the
/// sync tasks own that column, so the seed writes it the way phase 4
/// does — direct SQL over the executor's transaction), returning the
/// row id.
fn seed_prefilled_project(database: &crate::db::Db, n: usize) -> String {
    let path = Box::leak(format!("/repos/prefill-{n}").into_boxed_str());
    let id = tauri::async_runtime::block_on(database.run(|tx| {
        eunomia_store::projects::create(tx, &prefilled_project(path, path))
            .map(|project| project.id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("the seed project creates");
    let stamp = format!("2026-11-2{n}T04:05:06.000Z");
    let stamped_id = id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE projects SET last_synced_at = ?1 WHERE id = ?2",
            rusqlite::params![stamp, stamped_id],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("the sync stamp writes");
    id
}

/// The store's own by-id read — the seed's independent oracle (the
/// `stored_variant` shape): what the database really holds.
fn stored_project(database: &crate::db::Db, id: &str) -> Option<eunomia_store::projects::Project> {
    let owned = id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::get(tx, &owned)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("the by-id store read works")
}

#[test]
fn project_get_answers_the_stored_row_field_by_field() {
    // The card's Rust oracle: the fields come from the DATABASE. The
    // seed is deliberately non-default in every PRJ-012 cell (the
    // `prefilled_project` shape) so a defaulted or wiped answer
    // cannot pass; the assertions pin the seed literals — never the
    // command's own mapping — and the store's own row rides along as
    // the byte-identity oracle. The read is pure: the journal census
    // stays empty (D-051), the row is untouched.
    let (_temp, app, database) = project_get_app();
    let id = seed_prefilled_project(&database, 1);
    let webview = main_webview(&app);
    // The read's pre-image, taken before the invoke: the purity mirror
    // below compares the post-read row against THIS stamp (D-630 — the
    // old mirror read both images after the invoke and could not fail).
    let untouched = stored_project(&database, &id).expect("the seeded row exists");
    // One tick of the DB-002 clock (the D-546 helper): with the clock
    // verifiably past the pre-image's stamp, a write the read must not
    // make is detectable.
    wait_for_db002_tick(&untouched.updated_at);

    let answer =
        invoke_project_get(&webview, &id).expect("the by-id read of a stored row must succeed");
    // The seed's own literals — the independent oracle.
    assert_eq!(answer.id, id);
    assert_eq!(answer.name, "Prefill Demo");
    assert_eq!(answer.label, "PREF");
    assert_eq!(answer.color, Color::Teal);
    assert_eq!(answer.description, "stored prose the modal must prefill");
    assert_eq!(answer.path, "/repos/prefill-1");
    assert_eq!(answer.added_via, "scan");
    assert_eq!(
        answer.write_settings.scheme,
        eunomia_store::settings::Scheme::B
    );
    assert_eq!(
        answer.write_settings.base_name,
        eunomia_store::settings::BaseName::ClaudeMd
    );
    assert_eq!(
        answer.write_settings.extra_local,
        eunomia_core::project::ExtraFile {
            enabled: true,
            position: eunomia_core::project::ExtraFilePosition::Start,
        },
        "the extra-local option is core's canonical ExtraFile"
    );
    assert_eq!(
        answer.write_settings.extra_project,
        eunomia_core::project::ExtraFile {
            enabled: true,
            position: eunomia_core::project::ExtraFilePosition::Start,
        },
        "the extra-project option is core's canonical ExtraFile"
    );
    assert_eq!(answer.state, "active");
    assert_eq!(
        answer.archived_at, None,
        "an active row carries no archive stamp (the §6.4 invariant's null arm)"
    );
    assert_eq!(
        answer.last_synced_at.as_deref(),
        Some("2026-11-21T04:05:06.000Z"),
        "the stamp is the `ProjectColumnEntry` form, as the sync wrote it"
    );

    // The store's own row: every served field equals what the
    // database holds (the D-198 "as stored" oracle, field by field).
    let stored = stored_project(&database, &id).expect("the seeded row exists");
    assert_eq!(answer.name, stored.name);
    assert_eq!(answer.label, stored.label);
    assert_eq!(answer.color.as_str(), stored.color);
    assert_eq!(answer.description, stored.description);
    assert_eq!(answer.path, stored.path);
    assert_eq!(answer.added_via, stored.added_via.as_str());
    assert_eq!(answer.write_settings.scheme, stored.scheme);
    assert_eq!(answer.write_settings.base_name, stored.base_name);
    assert_eq!(
        answer.write_settings.extra_local.enabled,
        stored.extra_local.enabled
    );
    assert_eq!(
        answer.write_settings.extra_local.position,
        stored.extra_local.position
    );
    assert_eq!(
        answer.write_settings.extra_project.enabled,
        stored.extra_project.enabled
    );
    assert_eq!(
        answer.write_settings.extra_project.position,
        stored.extra_project.position
    );
    assert_eq!(answer.archived_at, stored.archived_at);
    assert_eq!(answer.last_synced_at, stored.last_synced_at);

    // The wire shape: the answer carries exactly the prefill field
    // set (D-293 reading 2), no extras.
    let raw: serde_json::Value = invoke_raw(
        &webview,
        "project_get",
        serde_json::json!({ "projectId": id }),
    )
    .expect("the raw read succeeds");
    let mut keys = raw
        .as_object()
        .expect("the wire answer is an object")
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    keys.sort_unstable();
    assert_eq!(
        keys,
        vec![
            "added_via",
            "archived_at",
            "base_name",
            "color",
            "description",
            "extra_local",
            "extra_project",
            "id",
            "label",
            "last_synced_at",
            "name",
            "path",
            "scheme",
            "sort_order",
            "state",
        ],
        "the answer carries the PRJ-008 prefill field set plus archived_at (D-446) \
         and — since T-632/D-627 W1, the one-DTO unification — sort_order, \
         the row fact the old ProjectGetResult deliberately scoped out"
    );

    // The read is pure: nothing journaled (D-051), the row
    // byte-identical to the seed's own read.
    assert!(
        journal_entries(&database).is_empty(),
        "a read journals nothing (D-051)"
    );
    let after = stored_project(&database, &id).expect("the row still exists");
    assert_eq!(
        after.updated_at, untouched.updated_at,
        "the read wrote nothing"
    );
}

#[test]
fn the_project_dto_flattens_and_the_add_outcomes_are_tagged() {
    // T-632/D-627 W2–W4, the wire-shape pin: the DTO's fields ride
    // at the TOP level of every project answer (no nested
    // `project`/`dto` object), the extra-file options use the ONE
    // nested shape, and the add/scan-commit outcomes are tagged
    // unions whose JSON carries the tag + that arm's payload ONLY
    // (no null sibling arms). Mutation check: dropping the
    // flatten or the tag attribute reddens this test.
    let row = eunomia_store::projects::Project {
        id: "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f".to_owned(),
        path: "/repos/alpha".to_owned(),
        path_key: "/repos/alpha".to_owned(),
        name: "Alpha".to_owned(),
        label: "ALP".to_owned(),
        color: "red".to_owned(),
        description: "the alpha project".to_owned(),
        state: eunomia_store::projects::ProjectState::Active,
        added_via: eunomia_store::projects::AddedVia::Manual,
        sort_order: 7,
        scheme: eunomia_store::settings::Scheme::B,
        base_name: eunomia_store::settings::BaseName::ClaudeMd,
        extra_local: eunomia_store::settings::ExtraFile {
            enabled: true,
            position: eunomia_store::settings::Position::Start,
        },
        extra_project: eunomia_store::settings::ExtraFile {
            enabled: false,
            position: eunomia_store::settings::Position::End,
        },
        last_synced_at: Some("2026-11-21T04:05:06.000Z".to_owned()),
        last_synced_hash: Some("deadbeef".to_owned()),
        created_at: "2026-11-20T04:05:06.000Z".to_owned(),
        updated_at: "2026-11-20T04:05:06.000Z".to_owned(),
        archived_at: None,
    };
    let dto =
        crate::commands::ProjectDto::from_store(&row).expect("the fixture row shapes into its DTO");
    assert_eq!(dto.sort_order, 7);
    assert_eq!(
        dto.write_settings.extra_local.position,
        eunomia_core::project::ExtraFilePosition::Start,
        "the nested extras shape"
    );
    assert!(!dto.write_settings.extra_project.enabled);

    // The column entry: DTO fields at the top level, verdicts
    // beside them, and NO nested carrier object.
    let column = crate::commands::ProjectColumnEntry {
        project: dto.clone(),
        available: true,
        unavailable_reason: None,
        dirty: false,
        external_changed: false,
        file_deleted: false,
        unwatched_reason: None,
    };
    let column_json = serde_json::to_value(&column).expect("the column entry serializes");
    let column_obj = column_json.as_object().expect("a wire object");
    assert!(
        !column_obj.contains_key("project"),
        "flattened, not nested: {column_json}"
    );
    for key in [
        "id",
        "name",
        "description",
        "path",
        "added_via",
        "scheme",
        "base_name",
        "extra_local",
        "extra_project",
        "state",
        "sort_order",
        "available",
        "dirty",
    ] {
        assert!(
            column_obj.contains_key(key),
            "the entry carries {key}: {column_json}"
        );
    }
    assert_eq!(
        column_json["extra_local"]["enabled"],
        serde_json::json!(true)
    );
    assert_eq!(column_json["sort_order"], serde_json::json!(7));

    // The added arm: tag + payload only; the payload flattens the
    // DTO and adds the warning beside it.
    let added = crate::commands::ProjectAddResult::Added {
        project: crate::commands::AddedProject::from_store(&row, Some("file_read_only".to_owned()))
            .expect("the fixture row shapes into its added payload"),
    };
    let added_json = serde_json::to_value(&added).expect("the added arm serializes");
    assert_eq!(added_json["outcome"], serde_json::json!("added"));
    assert_eq!(
        added_json["project"]["write_access_warning"],
        serde_json::json!("file_read_only")
    );
    assert_eq!(
        added_json["project"]["extra_local"]["position"],
        serde_json::json!("start")
    );
    assert!(
        added_json["project"].get("dto").is_none(),
        "flattened: {added_json}"
    );
    assert!(added_json.get("existing").is_none() && added_json.get("offered_root").is_none());

    // The other arms: camelCase tags, payload keys only.
    let offered = crate::commands::ProjectAddResult::RepoRootOffered {
        offered_root: "/repos".to_owned(),
    };
    let offered_json = serde_json::to_value(&offered).expect("the offer arm serializes");
    assert_eq!(
        offered_json["outcome"],
        serde_json::json!("repoRootOffered")
    );
    assert_eq!(offered_json["offered_root"], serde_json::json!("/repos"));
    assert!(offered_json.get("project").is_none() && offered_json.get("existing").is_none());

    let duplicate = crate::commands::ProjectAddResult::DuplicateActive {
        existing: dto.clone(),
    };
    let duplicate_json = serde_json::to_value(&duplicate).expect("the duplicate arm serializes");
    assert_eq!(
        duplicate_json["outcome"],
        serde_json::json!("duplicateActive")
    );
    assert_eq!(duplicate_json["existing"]["id"], serde_json::json!(row.id));
    assert!(duplicate_json.get("project").is_none());

    // The scan-commit twin carries the same tag discipline (and
    // its path beside the payload).
    let entry = crate::scan::ScanCommitEntry::AlreadyAdded {
        path: "/repos/alpha".to_owned(),
        existing: dto.clone(),
    };
    let entry_json = serde_json::to_value(&entry).expect("the scan entry serializes");
    assert_eq!(entry_json["outcome"], serde_json::json!("alreadyAdded"));
    assert_eq!(entry_json["path"], serde_json::json!("/repos/alpha"));
    assert_eq!(entry_json["existing"]["name"], serde_json::json!("Alpha"));
    assert!(entry_json.get("project").is_none());

    // Round 1's P2-4: the spellings the pin above left unpinned —
    // the add union's fourth arm and the scan twin's other two arms
    // carry the same tag + own-payload-only discipline.
    let archived_duplicate = crate::commands::ProjectAddResult::ArchivedDuplicate {
        existing: dto.clone(),
    };
    let archived_json =
        serde_json::to_value(&archived_duplicate).expect("the archived-duplicate arm serializes");
    assert_eq!(
        archived_json["outcome"],
        serde_json::json!("archivedDuplicate")
    );
    assert_eq!(archived_json["existing"]["id"], serde_json::json!(row.id));
    assert!(archived_json.get("project").is_none() && archived_json.get("offered_root").is_none());

    let scan_added = crate::scan::ScanCommitEntry::Added {
        path: "/repos/alpha".to_owned(),
        project: crate::commands::AddedProject::from_store(
            &row,
            Some("folder_not_writable".to_owned()),
        )
        .expect("the fixture row shapes into its scan added payload"),
    };
    let scan_added_json =
        serde_json::to_value(&scan_added).expect("the scan added entry serializes");
    assert_eq!(scan_added_json["outcome"], serde_json::json!("added"));
    assert_eq!(scan_added_json["path"], serde_json::json!("/repos/alpha"));
    assert_eq!(
        scan_added_json["project"]["write_access_warning"],
        serde_json::json!("folder_not_writable")
    );
    assert_eq!(
        scan_added_json["project"]["extra_local"]["position"],
        serde_json::json!("start")
    );
    assert!(
        scan_added_json["project"].get("dto").is_none(),
        "flattened: {scan_added_json}"
    );
    assert!(scan_added_json.get("existing").is_none());

    let scan_archived = crate::scan::ScanCommitEntry::Archived {
        path: "/repos/alpha".to_owned(),
        existing: dto,
    };
    let scan_archived_json =
        serde_json::to_value(&scan_archived).expect("the scan archived entry serializes");
    assert_eq!(scan_archived_json["outcome"], serde_json::json!("archived"));
    assert_eq!(
        scan_archived_json["existing"]["name"],
        serde_json::json!("Alpha")
    );
    assert!(scan_archived_json.get("project").is_none());
}

#[test]
fn project_get_answers_an_archived_project_as_stored() {
    // D-293 reading 1 (the D-198 analogy): an archived row is READ,
    // not refused — `projects_list` lists both states (DB-014), so
    // the id is a first-class identity, and `state` says which. The
    // archive runs through the REAL store transition (the world a
    // second window leaves behind); the stored fields — the write
    // configuration included — ride the answer exactly as the
    // archive kept them.
    let (_temp, app, database) = project_get_app();
    let id = seed_prefilled_project(&database, 2);
    let archived_id = id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::archive(tx, &archived_id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("the archive transition commits");
    let webview = main_webview(&app);

    let answer = invoke_project_get(&webview, &id)
        .expect("an archived project is READ, not refused (D-293 reading 1)");
    assert_eq!(answer.state, "archived", "`state` says which");
    assert_eq!(answer.name, "Prefill Demo", "the fields are as stored");
    assert_eq!(
        answer.write_settings.scheme,
        eunomia_store::settings::Scheme::B
    );
    assert_eq!(
        answer.write_settings.base_name,
        eunomia_store::settings::BaseName::ClaudeMd
    );
    assert_eq!(answer.added_via, "scan");
    assert!(
        answer.last_synced_at.is_some(),
        "the stamp survived the archive"
    );
    let stored = stored_project(&database, &id).expect("the archived row exists");
    assert_eq!(answer.description, stored.description);
    assert_eq!(
        answer.write_settings.extra_local.enabled,
        stored.extra_local.enabled
    );
    assert_eq!(
        answer.archived_at, stored.archived_at,
        "the archive stamp rides the answer as the transition wrote it (D-446)"
    );
    assert!(
        answer.archived_at.is_some(),
        "the archived row's stamp is served, not dropped — the window renders it"
    );
}

#[test]
fn a_stored_color_outside_the_palette_answers_the_projects_corrupt_fallback() {
    // The palette gate now runs on the wire side (T-684, D-655):
    // `projects.color` has no schema CHECK, so an out-of-palette
    // stored cell is corruption — the read fails under the class-only
    // `ProjectsCorrupt` fallback, never a guessed Color and never the
    // stored text in an envelope (rule 8).
    let (temp, app, database) = project_get_app();
    let id = seed_prefilled_project(&database, 1);
    let tampered_id = id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE projects SET color = 'purple' WHERE id = ?1",
            [&tampered_id],
        )
        .map(|_| ())
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("tampering the color cell through the executor must work");
    let webview = main_webview(&app);

    let error =
        invoke_project_get(&webview, &id).expect_err("an out-of-palette stored color must refuse");

    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ProjectsCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored color cell is outside its palette")
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn project_get_refuses_an_unknown_id_with_the_typed_envelope() {
    // The id-addressed project family's refusal shape (D-293 reading
    // 4): typed `E_VALIDATION` naming `project_id`, the caller's id
    // echoed BOUNDED (D-115's cap — the family rule since T-108),
    // nothing written. Both arms: a short unknown id, and a >64-code-
    // point id whose echo must carry the cap's suffix, not the whole
    // string.
    let (_temp, app, database) = project_get_app();
    let _seeded = seed_prefilled_project(&database, 3);
    let webview = main_webview(&app);

    let error = invoke_project_get(&webview, "no-such-project")
        .expect_err("an unknown project id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("project_id"));
    // The message key the mock test pins too (UI-011 localizes by it).
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(
        error["params"]["value"],
        serde_json::json!("no-such-project")
    );
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!("no project has this id")
    );

    let long_id = "a".repeat(80);
    let long_error = invoke_project_get(&webview, &long_id)
        .expect_err("the long unknown id is refused the same way");
    assert_eq!(
        long_error["params"]["value"],
        serde_json::json!(format!(
            "{} (+{} more code points)",
            "a".repeat(64),
            80 - 64
        )),
        "the echo rides D-115's cap, never the whole caller string"
    );
}

#[test]
fn project_get_answers_the_honest_no_database_fallback() {
    // Recovery mode (no database managed): the honest fallback, the
    // `variant_get` shape — `E_DB_LOCKED` naming `NoDatabase`.
    let app = project_get_app_without_db();
    let webview = main_webview(&app);
    let error =
        invoke_project_get(&webview, "any-id").expect_err("without a database the read refuses");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn project_get_keeps_working_during_a_sync() {
    // SYS-005's read half (the `projects_list` pin's twin): the
    // modal's prefill read stays answerable while the flag is up —
    // the settings window may open during a sync, and no future gate
    // may appear on this read path without this test going red.
    let (_temp, app, database) = project_get_app();
    let id = seed_prefilled_project(&database, 5);
    let webview = main_webview(&app);

    let _guard = held_sync_flag(&app);
    let answer = invoke_project_get(&webview, &id)
        .expect("the read must keep working during a sync (no SYS-005 gate on reads)");
    assert_eq!(answer.id, id, "the row answers normally under the flag");
}

#[test]
fn the_project_get_prefill_feeds_project_update_as_a_no_op_patch() {
    // The card's own symmetry claim, pinned behaviorally (D-293
    // reading 3): the answer's fields, sent back VERBATIM as a
    // `project_update` patch, converge on the verified no-op — the
    // prefill→patch seam needs no conversion, and a drifted or
    // defaulted answer would write (and journal) the difference.
    // The journal census and the store row are the oracles.
    let (_temp, app, database) = project_get_app();
    let id = seed_prefilled_project(&database, 4);
    let webview = main_webview(&app);
    let before = stored_project(&database, &id).expect("the seeded row exists");

    let answer = invoke_project_get(&webview, &id).expect("the prefill read succeeds");
    // One tick of the DB-002 clock (the D-546 helper, D-630): with the
    // clock verifiably past `before`'s stamp, a restamp the verified
    // no-op must not make is detectable — the equality below pins a
    // real no-churn, not a same-millisecond accident.
    wait_for_db002_tick(&before.updated_at);
    invoke_raw::<()>(
        &webview,
        "project_update",
        serde_json::json!({
            "projectId": id,
            "patch": {
                "name": answer.name,
                "label": answer.label,
                "color": answer.color,
                "description": answer.description,
                "scheme": answer.write_settings.scheme,
                "base_name": answer.write_settings.base_name,
                "extra_local": {
                    "enabled": answer.write_settings.extra_local.enabled,
                    "position": answer.write_settings.extra_local.position,
                },
                "extra_project": {
                    "enabled": answer.write_settings.extra_project.enabled,
                    "position": answer.write_settings.extra_project.position,
                },
            },
        }),
    )
    .expect("the verbatim prefill patch must save");

    assert!(
        journal_entries(&database).is_empty(),
        "the verbatim prefill converges on the verified no-op: nothing journaled"
    );
    let after = stored_project(&database, &id).expect("the row still exists");
    assert_eq!(
        after.updated_at, before.updated_at,
        "the no-op restamps nothing (D-201 point 5's store rule)"
    );
    assert_eq!(after, before, "the row is byte-identical after the patch");
}

// ---------------------------------------------------------------------------
// `app_info` (T-031, §7.10 System module, §7.9 UPD-005/REL-004, §5.5)
// ---------------------------------------------------------------------------

/// Invokes `app_info` over the app's `main` webview, deserializing the
/// success payload into the typed DTO.
fn invoke_app_info(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<crate::commands::AppInfo, serde_json::Value> {
    let response =
        tauri::test::get_ipc_response(webview, invoke_request("app_info", serde_json::json!({})));
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::commands::AppInfo>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// A mock app in the healthy state `app_info` serves: the command
/// registered, `DataRoot` managed at `root` and the given real `Db`
/// managed. `database` decides the `db_created_fresh` half under
/// test — the caller opens it over `root` either as the first open of
/// a clean root (this open creates the database: the §5.5 "empty DB"
/// state) or as a second open over a root whose database already
/// exists (every launch after the first).
fn app_info_app(
    database: crate::db::Db,
    root: std::path::PathBuf,
) -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::app_info])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(root));
    app.manage(database);
    app
}

#[test]
fn app_info_serves_the_spec_facts_and_the_fresh_database_flag() {
    // Arrange: the first launch over a clean root — no database file
    // exists, so the open this harness performs creates one from
    // scratch (the §5.5 "empty DB" state the flag exists to name).
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let root = temp.path().to_path_buf();
    let app = app_info_app(database, root);

    // Act
    let info = invoke_app_info(&main_webview(&app)).expect("the command must succeed");

    // Assert: every field equals its spec oracle. Identifier, author,
    // license and repository are UPD-005/REL-004 literals (never
    // derived from the production constants — a mutated source fails
    // here); `data_dir` is the harness's temp root (the D-049
    // managed-`DataRoot` seam — the real `~/.local/share/...` never
    // enters a test); `db_created_fresh` is true — the state this
    // arrangement produces. The version is compared against
    // `env!("CARGO_PKG_VERSION")`, NOT a literal — deliberately: the
    // value is defined by the build and changes with every release,
    // so a literal oracle would turn each release into a red test;
    // the macro instead pins the plumbing (the DTO carries the crate
    // version macro the command reads), and the crate↔tauri.conf.json
    // drift risk is pinned by the unit test beside the DTO.
    assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
    assert_eq!(info.identifier, "pro.yepbro.eunomiasync");
    assert_eq!(info.author, "Den Brooks <denis@yepbro.pro>");
    assert_eq!(info.license, "MIT OR Apache-2.0");
    assert_eq!(info.repository, "https://github.com/yepbro/EunomiaSync");
    assert_eq!(
        info.data_dir,
        temp.path().display().to_string(),
        "the data dir is the managed DataRoot (the test temp root)"
    );
    assert!(info.db_created_fresh);
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn app_info_reports_an_existing_database_as_not_created_fresh() {
    // The other state of the flag, driven through the same real seam
    // (`Db::open`): a root whose database already exists — created by
    // a first open, closed, then opened again, exactly the shape of
    // every launch after the first. The open that produces the
    // managed handle must observe an existing file and answer false.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    let first = crate::db::Db::open(temp.path()).expect("the bootstrap open must succeed");
    assert!(
        first.created_fresh(),
        "the bootstrap open itself must observe the fresh state"
    );
    drop(first); // closes the connection — the database file remains
    let second = crate::db::Db::open(temp.path()).expect("the second open must succeed");
    let root = temp.path().to_path_buf();
    let app = app_info_app(second, root);

    // Act
    let info = invoke_app_info(&main_webview(&app)).expect("the command must succeed");

    // Assert: only the flag differs — the facts sheet stays whole.
    assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
    assert_eq!(info.identifier, "pro.yepbro.eunomiasync");
    assert!(
        !info.db_created_fresh,
        "an existing database is not 'created from scratch at this launch'"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn app_info_answers_without_a_database() {
    // The non-DB half of the contract (the D-049 pattern): recovery
    // mode manages `DataRoot` but no `Db`, and the About window must
    // still get its facts — the flag degrades to false (no fresh
    // database was created; the recovery screen is the state display),
    // it does not fail the whole sheet.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::app_info])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));

    let info = invoke_app_info(&main_webview(&app)).expect("the command must succeed");

    assert_eq!(info.identifier, "pro.yepbro.eunomiasync");
    assert_eq!(
        info.data_dir,
        temp.path().display().to_string(),
        "the data dir is served from DataRoot, not from a database"
    );
    assert!(
        !info.db_created_fresh,
        "no database running means no fresh database was created"
    );
    assert!(
        !data_dirs::db_file_path(temp.path()).exists(),
        "the non-Db path must not create the database file — answering \
         the sheet is a read of constants and managed state only"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_preexisting_empty_database_file_is_created_fresh() {
    // The 0-byte half of the observation predicate: an empty file at
    // the §5.5 path is "no previous database" exactly like a missing
    // one (the shape a crashed first launch or a gate's bare
    // connection leaves behind, D-040) — the open bootstraps it, and
    // the flag answers true. The counter-case (a non-empty file
    // answering false) is the neighboring test's second open.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    std::fs::write(data_dirs::db_file_path(temp.path()), b"")
        .expect("creating the empty fixture file must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening over an empty file must bootstrap, not fail");
    let root = temp.path().to_path_buf();
    let app = app_info_app(database, root);

    let info = invoke_app_info(&main_webview(&app)).expect("the command must succeed");

    assert!(
        info.db_created_fresh,
        "a 0-byte file is an empty database: bootstrapping it is a \
         fresh creation"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn app_info_carries_the_root_launch_flag() {
    // NFR-023's flag on the About sheet's wire: present and bool-typed
    // (the typed DTO deserialization enforces both — a missing field or
    // a non-bool value fails it) and equal to what the platform policy
    // answers for this process's uid. That equality is a plumbing pin
    // in the D-057 `version`-macro shape — honest about its reach: it
    // bites under a root run (a hardcoded-false flag fails it there);
    // in an unprivileged run both sides read false, so the falsifiable
    // both-halves coverage lives in the driven test below. The
    // conditional if/else asserts whichever half of the card's
    // acceptance pair this environment produces — including the
    // under-root half when the suite runs privileged.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let root = temp.path().to_path_buf();
    let app = app_info_app(database, root);

    let info = invoke_app_info(&main_webview(&app)).expect("the command must succeed");

    assert_eq!(
        info.running_as_root,
        crate::commands::running_as_root(crate::commands::current_uid()),
        "the wire flag is what the platform policy answers for this \
         process's uid (NFR-023)"
    );
    #[cfg(target_os = "linux")]
    if crate::commands::current_uid() == 0 {
        assert!(
            info.running_as_root,
            "under root the flag is true (NFR-023)"
        );
    } else {
        assert!(
            !info.running_as_root,
            "a regular-user launch must not raise the root flag (NFR-023)"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_sheets_root_flag_answers_the_uid() {
    // Both halves of the card's acceptance pair ("under root true,
    // under a regular user false"), falsifiable without privilege:
    // `app_info_impl` takes the uid the command read as a parameter,
    // so the sheet is driven with chosen uids — a hardcoded flag fails
    // one half in either direction. Off Linux the same driven uids pin
    // the platform twin (false regardless of uid, NFR-023's
    // Linux-only scope); only `DataRoot` is needed — the sheet is a
    // read of constants and managed state.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::app_info])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));

    let as_root = crate::commands::app_info_impl(app.handle(), 0).expect("uid 0 must succeed");
    let as_user =
        crate::commands::app_info_impl(app.handle(), 1000).expect("uid 1000 must succeed");

    #[cfg(target_os = "linux")]
    {
        assert!(
            as_root.running_as_root,
            "uid 0 is root: the sheet must carry the warning fact (NFR-023)"
        );
        assert!(
            !as_user.running_as_root,
            "a regular user's uid must not raise the root flag (NFR-023)"
        );
    }
    #[cfg(not(target_os = "linux"))]
    {
        assert!(
            !as_root.running_as_root,
            "off Linux even uid 0 does not raise the flag (NFR-023's \
             Linux-only scope)"
        );
        assert!(
            !as_user.running_as_root,
            "off Linux a regular uid does not raise the flag (NFR-023's \
             Linux-only scope)"
        );
    }
    drop(app);
    drop(temp);
}

#[test]
fn app_info_names_the_missing_data_root_state() {
    // The command's only reachable failure (an uninitialized-app bug):
    // the same fallback envelope the recovery commands answer for the
    // same missing state — code, default key, the `DataRootMissing`
    // diagnostic in details.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::app_info])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let error =
        invoke_app_info(&main_webview(&app)).expect_err("the command without DataRoot must fail");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("DataRootMissing"),
        "the diagnostic names the state, got {error}"
    );
}

#[test]
fn the_app_info_command_is_registered_with_the_specta_builder() {
    // The §7.10 System-module name, registered exactly once (the
    // D-034 wiring-pin rationale: without it, dropping the
    // registration would leave `export_bindings_are_up_to_date` green
    // while silently rewriting the committed bindings).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::app_info").count(),
        1,
        "lib.rs must register the `app_info` command exactly once (§7.10)"
    );
}

// ---------------------------------------------------------------------------
// `update_check` (T-134; §7.10 System module, UPD-001/002, §10
// E_UPDATE_FAILED)
// ---------------------------------------------------------------------------

/// Invokes `update_check` over the app's `main` webview, deserializing
/// the success payload into the typed DTO.
fn invoke_update_check(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<crate::updater::UpdateCheckOutcome, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("update_check", serde_json::json!({})),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::updater::UpdateCheckOutcome>()
            .expect("the success payload must deserialize into the outcome")),
        Err(error) => Err(error),
    }
}

/// The mock app the command is invoked on: registered exactly as
/// `lib.rs` registers it, on a `mock_context` runtime — the
/// composition where the updater plugin CANNOT exist (its config
/// deserialization fails on the empty plugins map; the updater suite
/// pins that fact). No `PluginLive` witness is managed, so the
/// command's first act is the honest refusal — which is exactly what
/// this half pins: the command answers the typed envelope over IPC
/// instead of panicking on the plugin's private missing state.
fn update_check_app() -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::updater::update_check])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::updater::UpdateCancelSlot::new());
    app
}

#[test]
fn update_check_refuses_honestly_over_ipc_when_the_plugin_is_not_live() {
    // The command over the real IPC boundary (§7.10) on the one
    // plugin-less composition a mock harness can build: the answer is
    // the §10 E_UPDATE_FAILED envelope — code, the default message
    // key, empty params (the §10 row names no "where"), and the
    // composition's diagnostic in details. The positive arms (the
    // substituted-endpoint battery: available / up to date / no
    // network) are driven through the module's own seams in
    // `updater_tests.rs` — an invoked command reads the app's real
    // config endpoints, which no test may contact (NFR-012); this
    // test's value is the panic-safety and the wire shape of the
    // refusal, which only the invoke path proves.
    let app = update_check_app();

    let error = invoke_update_check(&main_webview(&app))
        .expect_err("the plugin-less composition must refuse, not answer");

    assert_eq!(error["code"], serde_json::json!("E_UPDATE_FAILED"));
    assert_eq!(
        error["message_key"],
        serde_json::json!("errors.update_failed")
    );
    assert_eq!(error["params"], serde_json::json!({}));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("UpdaterPluginMissing"),
        "the diagnostic names the composition, got: {error}"
    );
}

#[test]
fn the_update_check_command_is_registered_with_the_specta_builder() {
    // The §7.10 System-module name, registered exactly once (the
    // `app_info` pin's rationale: the D-034 export test stays green
    // only while the registration and the committed bindings agree).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("updater::update_check").count(),
        1,
        "lib.rs must register the `update_check` command exactly once (§7.10)"
    );
}

// ---------------------------------------------------------------------------
// `update_cancel` / `update_startup_status` (T-372; §7.10 System module)
// ---------------------------------------------------------------------------

/// The plugin-less composition with both T-372 commands and their managed
/// state. No updater plugin is needed for either surface: cancellation is
/// an idle no-op and the status read starts at `notStarted`.
fn update_contract_app() -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::updater::update_cancel,
            crate::updater::update_startup_status
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::updater::UpdateCancelSlot::new());
    app.manage(crate::updater::UpdateStartupState::new());
    app
}

#[test]
fn update_cancel_is_an_idempotent_null_over_ipc_when_no_check_is_live() {
    let app = update_contract_app();
    let webview = main_webview(&app);

    for _ in 0..2 {
        let response = tauri::test::get_ipc_response(
            &webview,
            invoke_request("update_cancel", serde_json::json!({})),
        );
        let payload = response.expect("an idle cancel must answer over IPC");
        assert_eq!(
            payload
                .deserialize::<serde_json::Value>()
                .expect("the unit payload must deserialize"),
            serde_json::Value::Null,
            "the scan_cancel-style no-op has no payload"
        );
    }
    let status = tauri::test::get_ipc_response(
        &webview,
        invoke_request("update_startup_status", serde_json::json!({})),
    )
    .expect("the idle cancel must leave the status readable");
    assert_eq!(
        status
            .deserialize::<crate::updater::UpdateStartupStatus>()
            .expect("the status payload must deserialize"),
        crate::updater::UpdateStartupStatus::NotStarted,
        "an idle cancel must not publish a startup cancellation"
    );
}

#[test]
fn update_startup_status_serves_the_cached_verdict_without_the_updater_plugin() {
    let app = update_contract_app();
    let webview = main_webview(&app);

    let initial = tauri::test::get_ipc_response(
        &webview,
        invoke_request("update_startup_status", serde_json::json!({})),
    )
    .expect("the initial status must not need the updater plugin");
    assert_eq!(
        initial
            .deserialize::<crate::updater::UpdateStartupStatus>()
            .expect("the status payload must deserialize"),
        crate::updater::UpdateStartupStatus::NotStarted
    );

    let result = crate::updater::UpdateCheckResult {
        available: false,
        current_version: "0.1.0".to_owned(),
        version: None,
        notes: None,
    };
    app.state::<crate::updater::UpdateStartupState>().set(
        crate::updater::UpdateStartupStatus::Completed {
            result: result.clone(),
        },
    );
    let cached = tauri::test::get_ipc_response(
        &webview,
        invoke_request("update_startup_status", serde_json::json!({})),
    )
    .expect("the cached status must not need the updater plugin");
    assert_eq!(
        cached
            .deserialize::<crate::updater::UpdateStartupStatus>()
            .expect("the cached payload must deserialize"),
        crate::updater::UpdateStartupStatus::Completed { result }
    );
}

#[test]
fn the_update_contract_commands_refuse_missing_managed_state_honestly() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::updater::update_cancel,
            crate::updater::update_startup_status
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let webview = main_webview(&app);

    for (command, kind) in [
        ("update_cancel", "UpdateStartupStateMissing"),
        ("update_startup_status", "UpdateStartupStateMissing"),
    ] {
        let error =
            tauri::test::get_ipc_response(&webview, invoke_request(command, serde_json::json!({})))
                .expect_err("missing managed state must be the typed refusal");
        assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
        assert_eq!(error["params"], serde_json::json!({}));
        assert_eq!(error["details"]["os_kind"], serde_json::json!(kind));
    }
}

#[test]
fn update_cancel_names_a_missing_cancel_slot_when_the_status_state_exists() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::updater::update_cancel])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::updater::UpdateStartupState::new());
    let webview = main_webview(&app);

    let error = tauri::test::get_ipc_response(
        &webview,
        invoke_request("update_cancel", serde_json::json!({})),
    )
    .expect_err("the missing cancel slot must be the typed refusal");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["params"], serde_json::json!({}));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("UpdateCancelSlotMissing")
    );
}

#[test]
fn the_update_cancel_command_is_registered_with_the_specta_builder() {
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("updater::update_cancel").count(),
        1,
        "lib.rs must register the `update_cancel` command exactly once (§7.10)"
    );
}

#[test]
fn the_update_startup_status_command_is_registered_with_the_specta_builder() {
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("updater::update_startup_status").count(),
        1,
        "lib.rs must register the `update_startup_status` command exactly once (§7.10)"
    );
}

// ---------------------------------------------------------------------------
// `update_install` (T-135; §7.10 System module, UPD-003/UPD-006,
// §10 E_SYNC_RUNNING / E_UPDATE_FAILED)
// ---------------------------------------------------------------------------

/// Invokes `update_install` with the caller's confirmation body and
/// deserializes the typed outcome. Errors are the real IPC `AppError`
/// JSON, not a test-only wrapper.
fn invoke_update_install(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    body: serde_json::Value,
) -> Result<crate::updater::UpdateInstallOutcome, serde_json::Value> {
    let response = tauri::test::get_ipc_response(webview, invoke_request("update_install", body));
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::updater::UpdateInstallOutcome>()
            .expect("the success payload must deserialize into the outcome")),
        Err(error) => Err(error),
    }
}

/// The plugin-less mock composition with the global sync flag managed
/// as production manages it. The updater plugin cannot exist on a
/// `mock_context`, which makes the pre-plugin confirmation and sync arms
/// deterministic and proves they do not touch `UpdaterExt`.
fn update_install_app() -> tauri::App<tauri::test::MockRuntime> {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::updater::update_install])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::sync::running::SyncRunning::new());
    app
}

#[test]
fn update_install_asks_for_confirmation_over_ipc_without_touching_the_plugin() {
    // UPD-003's "only after confirmation": both omitted and explicit
    // false answer the protocol state, on an app where touching the
    // missing plugin would panic. No request or installer can have run.
    let app = update_install_app();
    let webview = main_webview(&app);

    assert_eq!(
        invoke_update_install(&webview, serde_json::json!({}))
            .expect("an omitted confirmation must answer, not fail"),
        crate::updater::UpdateInstallOutcome::NeedsConfirmation
    );
    assert_eq!(
        invoke_update_install(&webview, serde_json::json!({ "confirmed": false }))
            .expect("an explicit decline must answer, not fail"),
        crate::updater::UpdateInstallOutcome::NeedsConfirmation
    );
}

#[test]
fn update_install_is_refused_during_a_sync_before_confirmation_or_plugin_lookup() {
    // The card's active-sync criterion over the real IPC boundary. The
    // gate is first: even an unconfirmed request meets E_SYNC_RUNNING,
    // and a confirmed one never reaches the missing plugin's panic seam.
    let app = update_install_app();
    let webview = main_webview(&app);
    let _guard = app
        .state::<crate::sync::running::SyncRunning>()
        .try_acquire()
        .expect("the test's sync flag must be free");

    for body in [
        serde_json::json!({}),
        serde_json::json!({ "confirmed": true }),
    ] {
        let error = invoke_update_install(&webview, body)
            .expect_err("an active sync must refuse every install input");
        assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    }
}

#[test]
fn a_confirmed_install_refuses_honestly_over_ipc_when_the_plugin_is_not_live() {
    // The confirmed path's panic-safety and failure wire shape on the
    // only plugin-less composition a mock harness can build. Positive
    // signed installs stay in `updater_tests.rs`'s substituted-endpoint
    // battery; an invoked production command reads the real feed, which
    // no test may contact (NFR-012).
    let app = update_install_app();
    let webview = main_webview(&app);

    let error = invoke_update_install(&webview, serde_json::json!({ "confirmed": true }))
        .expect_err("the confirmed plugin-less install must refuse, not panic");

    assert_eq!(error["code"], serde_json::json!("E_UPDATE_FAILED"));
    assert_eq!(
        error["message_key"],
        serde_json::json!("errors.update_failed")
    );
    assert_eq!(error["params"], serde_json::json!({}));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("UpdaterPluginMissing")
    );
}

#[test]
fn update_install_rejects_a_malformed_confirmation_value_at_the_ipc_boundary() {
    // The command's only input is still untrusted IPC: a string is not a
    // boolean confirmation and must be refused before the command body,
    // never coerced to true or treated as the safe unconfirmed arm.
    let app = update_install_app();
    let webview = main_webview(&app);

    let response = tauri::test::get_ipc_response(
        &webview,
        invoke_request("update_install", serde_json::json!({ "confirmed": "yes" })),
    );

    let error = response.expect_err("a non-boolean confirmation must be refused");
    assert!(
        error
            .as_str()
            .is_some_and(|message| message.contains("invalid args")),
        "the refusal must be Tauri's IPC deserialization error, not a later \
         E_UPDATE_FAILED command envelope that a truthy-string mutant could \
         also produce, got: {error}"
    );
    assert!(
        error.get("code").is_none(),
        "a deserialization refusal is not an AppError object, got: {error}"
    );
}

#[test]
fn the_update_install_command_is_registered_with_the_specta_builder() {
    // The §7.10 System-module name, registered exactly once (the
    // `app_info`/`update_check` pins' rationale: the export test stays
    // green only while registration and committed bindings agree).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("updater::update_install").count(),
        1,
        "lib.rs must register the `update_install` command exactly once (§7.10)"
    );
}

// ---------------------------------------------------------------------------
// `markdown_preview` (T-056 the pipeline, T-057 the warnings; §7.10
// Library module, SEC-005, D-15)
// ---------------------------------------------------------------------------

/// Invokes `markdown_preview` over the app's `main` webview,
/// deserializing the success payload into the typed DTO. The default
/// draft spelling: the `source` argument rides as `null` (`None`).
fn invoke_markdown_preview(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    text: &str,
) -> Result<crate::library_tree::MarkdownPreview, serde_json::Value> {
    invoke_markdown_preview_source(webview, text, None)
}

/// Invokes `markdown_preview` with the caller's `source` argument —
/// `None` for the draft spelling, `Some("build_preview")` for the
/// MAIN-033 File-preview seam (the D-558 wire flag).
fn invoke_markdown_preview_source(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    text: &str,
    source: Option<&str>,
) -> Result<crate::library_tree::MarkdownPreview, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "markdown_preview",
            serde_json::json!({ "text": text, "source": source }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::library_tree::MarkdownPreview>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// The mock app `markdown_preview` serves: the command is stateless
/// (no managed state, no database — the reason it answers in any mode,
/// recovery included).
fn markdown_preview_app() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::markdown_preview])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app")
}

#[test]
fn markdown_preview_never_returns_script_or_external_images_as_markup() {
    // Arrange: the T-056 acceptance pair in one text — a `<script>`
    // block and an external image in BOTH spellings (Markdown syntax
    // and raw HTML, the latter in both cases), around a heading that
    // proves ordinary Markdown still renders.
    let app = markdown_preview_app();
    let text = "# Guide\n\n<script>alert('xss')</script>\n\n\
                ![logo](https://tracker.example/pixel.png)\n\n\
                <img src=\"https://ads.example/banner.png\">\n\n\
                <IMG SRC=\"https://ads.example/tall.png\">\n";

    // Act
    let preview =
        invoke_markdown_preview(&main_webview(&app), text).expect("the command must succeed");

    // Assert: no script or img element reaches the result as markup —
    // executable code (script) and resource references (img, either
    // spelling) are unrepresentable in the answer; the Markdown
    // spelling's remote URL must not survive anywhere, because nothing
    // in the output would be allowed to load it.
    assert!(
        !preview.html.contains("<script"),
        "script markup must not reach the result: {}",
        preview.html
    );
    assert!(
        !preview.html.contains("<img") && !preview.html.contains("<IMG"),
        "img markup must not reach the result: {}",
        preview.html
    );
    assert!(
        !preview.html.contains("tracker.example"),
        "the Markdown-spelling image URL must be gone entirely: {}",
        preview.html
    );
    // The raw-HTML spellings survive only as escaped visible text —
    // the SEC-005 escape requirement, observed on the wire.
    assert!(
        preview.html.contains("&lt;img src=") && preview.html.contains("&lt;IMG SRC="),
        "raw img tags must survive as escaped visible text: {}",
        preview.html
    );
    assert!(
        preview.html.contains("&lt;script&gt;"),
        "the script block must survive as escaped visible text: {}",
        preview.html
    );
    assert!(
        preview.html.contains("<h1>Guide</h1>"),
        "ordinary Markdown around the hostile fragments still renders: {}",
        preview.html
    );
    assert!(
        preview.html.contains("logo"),
        "the image alt text survives: {}",
        preview.html
    );
    drop(app);
}

#[test]
fn markdown_preview_escapes_raw_html_and_renders_markdown_over_ipc() {
    // Arrange: benign raw HTML (escaped, not kept as markup) next to a
    // fenced code block — the wire answer for the editor's mixed
    // drafts.
    let app = markdown_preview_app();
    let text = "see <b>bold</b>\n\n```\ncode <here>\n```";

    // Act
    let preview =
        invoke_markdown_preview(&main_webview(&app), text).expect("the command must succeed");

    // Assert: the raw tag is a visible literal, the fence renders with
    // its content escaped — both observable through the same result.
    assert!(
        preview.html.contains("&lt;b&gt;bold&lt;/b&gt;"),
        "raw HTML arrives as escaped text: {}",
        preview.html
    );
    assert!(
        !preview.html.contains("<b>"),
        "no raw tag passes as markup: {}",
        preview.html
    );
    assert!(
        preview.html.contains("<pre><code>") && preview.html.contains("&lt;here&gt;"),
        "the fenced block renders with escaped content: {}",
        preview.html
    );
    drop(app);
}

#[test]
fn markdown_preview_renders_empty_text_to_an_empty_result() {
    // Arrange: the §6.9-empty variant text (LIB-002's empty variant)
    // is a real editor state — and, trivially, clean text.
    let app = markdown_preview_app();

    // Act
    let preview =
        invoke_markdown_preview(&main_webview(&app), "").expect("the command must succeed");

    // Assert: the honest preview of nothing is nothing — no HTML, no
    // warnings (the T-057 empty half of the acceptance pair).
    assert_eq!(preview.html, "");
    assert!(
        preview.warnings.is_empty(),
        "empty text must carry no warnings: {:?}",
        preview.warnings
    );
    drop(app);
}

#[test]
fn markdown_preview_reports_an_unclosed_code_fence_over_ipc() {
    // Arrange: the T-057 acceptance test — an unclosed ``` fence in
    // the text the editor would send. The command must still SUCCEED
    // (warnings do not block anything) and carry the warning as data.
    let app = markdown_preview_app();
    let text = "para\n\n```\ncode that never closes\n";

    // Act
    let preview =
        invoke_markdown_preview(&main_webview(&app), text).expect("the command must succeed");

    // Assert: one warning of the spec's named kind, pointing at the
    // opening fence's line (3, one-based) — the piece of data the
    // editor UI renders; the swallowed text still renders as a code
    // block, proving the HTML half is unaffected by the warning.
    assert_eq!(
        preview.warnings,
        vec![crate::markdown::MarkdownWarning {
            kind: crate::markdown::MarkdownWarningKind::UnclosedCodeFence,
            line: 3,
        }],
        "the unclosed fence must arrive as one warning at line 3: {:?}",
        preview.warnings
    );
    assert!(
        preview.html.contains("<pre><code>") && preview.html.contains("code that never closes"),
        "the code block still renders: {}",
        preview.html
    );
    drop(app);
}

#[test]
fn markdown_preview_returns_no_warnings_for_clean_text_over_ipc() {
    // Arrange: the T-057 acceptance test's clean half — ordinary
    // Markdown with a closed fence, the shape the editor shows
    // without a warning.
    let app = markdown_preview_app();
    let text = "# Guide\n\n```rust\nlet x = 1;\n```\n\nDone.\n";

    // Act
    let preview =
        invoke_markdown_preview(&main_webview(&app), text).expect("the command must succeed");

    // Assert: no warnings, the render intact.
    assert!(
        preview.warnings.is_empty(),
        "clean text must carry no warnings: {:?}",
        preview.warnings
    );
    assert!(
        preview.html.contains("<h1>Guide</h1>") && preview.html.contains("<pre><code>"),
        "the ordinary render is intact: {}",
        preview.html
    );
    drop(app);
}

#[test]
fn markdown_preview_refuses_text_over_the_stored_cap() {
    // T-627: the command renders the editor's live draft, and its
    // `text` is unbounded IPC input — the stored cap (DB-006 /
    // migration 0001's `length(content) <= 262144` CHECK, the §6.9
    // variant-text row) now bounds the command too. The off-by-one
    // pair: text at exactly the stored cap renders whole, one code
    // point more is the typed `E_VALIDATION` refusal.
    let app = markdown_preview_app();
    let webview = main_webview(&app);

    // The at-limit arm: exactly the stored cap renders whole (every one
    // of the 262,144 characters survives into the HTML — a truncating
    // render would fail this count, not just a missing substring).
    let at_limit = "a".repeat(262_144);
    let preview =
        invoke_markdown_preview(&webview, &at_limit).expect("text at the stored cap must render");
    assert_eq!(
        preview.html.matches('a').count(),
        262_144,
        "the at-limit text renders whole: {}",
        preview.html
    );

    // The over-limit arm: one code point past the stored cap is
    // refused. The marker lets the echo assertion prove the overflowing
    // content never rides the refusal (rule 6/8: class-only params).
    let marker = "PASTE-MARKER";
    let text = format!("{}{}", marker, "x".repeat(262_145 - marker.len()));
    assert_eq!(text.chars().count(), 262_145);
    let error = invoke_markdown_preview(&webview, &text)
        .err()
        .unwrap_or_else(|| {
            panic!("text one code point over the stored cap must be refused, not rendered")
        });
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("text"));
    assert_eq!(
        error["params"]["length"],
        serde_json::json!("262145"),
        "the refusal carries the measured length, the §6.9 number plus one"
    );
    assert!(
        error["params"]["reason"]
            .as_str()
            .is_some_and(|reason| !reason.is_empty()),
        "the refusal names the rule: {:?}",
        error["params"]
    );
    let wire = serde_json::to_string(&error).expect("the envelope must serialize");
    assert!(
        !wire.contains(marker),
        "the refusal must not echo the overflowing content: {wire}"
    );

    // The cap counts CODE POINTS, not bytes (D-558 fork 1 — the
    // migration's `length()` and the store validator's `chars().count()`
    // semantics): a two-byte-per-character text of exactly 262,144 code
    // points is 524,288 bytes and must RENDER, while one more code point
    // is refused with the measured code-point length. Without this arm a
    // `text.len()` mutant survives both ASCII cases above.
    let wide_at_limit = "é".repeat(262_144);
    invoke_markdown_preview(&webview, &wide_at_limit)
        .expect("a two-byte-char text at the code-point cap must render");
    let wide_error = invoke_markdown_preview(&webview, &"é".repeat(262_145))
        .err()
        .unwrap_or_else(|| panic!("one wide code point past the cap must be refused"));
    assert_eq!(wide_error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(wide_error["params"]["length"], serde_json::json!("262145"));
    drop(app);
}

#[test]
fn the_markdown_preview_command_renders_on_the_blocking_pool() {
    // T-627 (SYS-001): the two-pass render (pulldown-cmark, then
    // html5ever) over an unbounded IPC input is blocking work — it runs
    // on the blocking pool, never on an async worker. Compile-time pin
    // in the db_tests.rs form: the command's own region must route
    // through `tauri::async_runtime::spawn_blocking` exactly once, so
    // reverting to the inline render (D-083's superseded reading) turns
    // this red first, at review speed.
    let module = crate::config_tests::strip_comments(include_str!("commands.rs"));
    let start = module
        .find("async fn markdown_preview")
        .expect("the markdown_preview command must exist");
    let end = module[start..]
        .find("const APP_IDENTIFIER")
        .expect("the app_info section must follow the markdown_preview command")
        + start;
    let region = &module[start..end];
    assert_eq!(
        region.matches("async_runtime::spawn_blocking(").count(),
        1,
        "the markdown_preview command must run its render on the \
         blocking pool exactly once (SYS-001, T-627)"
    );
}

#[test]
fn markdown_preview_serves_the_file_preview_aggregate_over_the_cap() {
    // The D-558 seam (owner ruling 2026-12-12, variant 1): the MAIN-033
    // File-preview surface renders `project_build_preview`'s
    // store-composed aggregate, whose composed fields are each capped
    // at save time — two at-cap fields join into a text legitimately
    // past the IPC cap. The `build_preview` source renders it whole;
    // the same aggregate over the DRAFT surface stays refused — the
    // cap survives exactly where the ruling keeps it.
    let app = markdown_preview_app();
    let webview = main_webview(&app);

    // Two at-cap fields joined by one blank line: every composed field
    // within its own §6.9 cap, the sum past it (the D-558 arithmetic).
    let field_a = "a".repeat(262_144);
    let field_b = "b".repeat(262_144);
    let aggregate = format!("{field_a}\n\n{field_b}");
    assert_eq!(aggregate.chars().count(), 262_144 * 2 + 2);

    let error = invoke_markdown_preview_source(&webview, &aggregate, None)
        .err()
        .unwrap_or_else(|| panic!("the aggregate must stay refused over the draft surface"));
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));

    let preview = invoke_markdown_preview_source(&webview, &aggregate, Some("build_preview"))
        .expect("the File-preview aggregate must render through the seam");
    assert_eq!(
        preview.html.matches('a').count(),
        262_144,
        "field A renders whole: {}",
        preview.html
    );
    assert_eq!(
        preview.html.matches('b').count(),
        262_144,
        "field B renders whole: {}",
        preview.html
    );
    drop(app);
}

#[test]
fn the_markdown_preview_command_is_registered_with_the_specta_builder() {
    // The §7.10 Library-module name (D-009's registry), registered
    // exactly once (the D-034 wiring-pin rationale).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::markdown_preview").count(),
        1,
        "lib.rs must register the `markdown_preview` command exactly once (§7.10)"
    );
}

// ---------------------------------------------------------------------------
// `dialog_pick_folder` + the SEC-003 check (T-073, §7.10 System
// module, §5.6 SEC-001/SEC-003, D-009)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the picker and the SEC-003 check
/// serve: a real `Db` over a fresh temp root and the session allowlist
/// managed — the state the `setup` hook produces on a normal launch.
/// No command needs registration: the tests drive the command body
/// (`dialog_pick_folder_with`) and the validator directly, because the
/// production picker seam opens a real desktop dialog (module docs).
fn sec003_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(crate::session_paths::SessionPaths::new());
    (temp, app)
}

/// Drives `dialog_pick_folder_with` over `app` with a test picker
/// answer — the seam the plugin half cannot be (module docs). Errors
/// are serialized into the same JSON value shape the IPC error
/// assertions read.
fn pick_folder_via_dialog(
    app: &tauri::App<tauri::test::MockRuntime>,
    picker_answer: Result<Option<std::path::PathBuf>, crate::errors::AppError>,
) -> Result<Option<String>, serde_json::Value> {
    match tauri::async_runtime::block_on(crate::commands::dialog_pick_folder_with(
        app.handle().clone(),
        move |_app| picker_answer,
    )) {
        Ok(picked) => Ok(picked),
        Err(error) => Err(serde_json::to_value(&error).expect("AppError must serialize")),
    }
}

/// Drives the SEC-003 check (`validate_ui_path`) over `app`, in the
/// same JSON-error shape.
fn validate_ui_path_over(
    app: &tauri::App<tauri::test::MockRuntime>,
    path: &str,
) -> Result<std::path::PathBuf, serde_json::Value> {
    match tauri::async_runtime::block_on(crate::session_paths::validate_ui_path(app.handle(), path))
    {
        Ok(canonical) => Ok(canonical),
        Err(error) => Err(serde_json::to_value(&error).expect("AppError must serialize")),
    }
}

/// How many folders this app's session allowlist holds.
fn session_len(app: &tauri::App<tauri::test::MockRuntime>) -> usize {
    app.state::<crate::session_paths::SessionPaths>()
        .inner()
        .len()
}

/// Seeds one project whose stored identity is the REAL canonical
/// identity of `repo` — the SEC-003 project half looks the folder up
/// by the key computed from the UI path, so unlike the T-072 column
/// fixtures (display-only keys) this seeding must register the key the
/// validator computes. Returns the row id.
fn seed_registered_project(
    database: &crate::db::Db,
    repo: &std::path::Path,
    name: &'static str,
    label: &'static str,
    color: &'static str,
) -> String {
    let path = repo.display().to_string();
    let path_key = eunomia_fs::paths::canonical_path_key(repo)
        .expect("the freshly created repository folder must canonicalize");
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let new = column_project(&path, &path_key, name, label, color);
        eunomia_store::projects::create(tx, &new)
            .map(|project| project.id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding a project through the repository must work")
}

#[test]
fn a_foreign_path_is_rejected_by_the_sec003_check() {
    // The card's acceptance criterion, driven at the boundary the
    // path-consuming commands call: a path that was NOT
    // picked in the dialog this session and is NOT a registered
    // project is rejected — whether the folder exists on disk (a
    // neighbor anyone could name) or not at all (a path that cannot
    // canonicalize cannot be on either allowlist: the dialog only
    // returns existing folders, the repository only stores canonical
    // paths). The rejection is the §7.10 E_VALIDATION envelope naming
    // the field, the sent value and the reason.
    let (temp, app) = sec003_app();
    let foreign = temp.path().join("foreign");
    std::fs::create_dir_all(&foreign).expect("the foreign fixture folder must be creatable");
    assert_eq!(session_len(&app), 0, "nothing was picked in this session");

    for (label, sent) in [
        ("an existing unpicked folder", foreign.display().to_string()),
        (
            "a path that cannot canonicalize",
            "/definitely/not/here/eunomia-t073".to_owned(),
        ),
    ] {
        let error = validate_ui_path_over(&app, &sent)
            .err()
            .unwrap_or_else(|| panic!("{label} must be rejected"));
        assert_eq!(
            error["code"],
            serde_json::json!("E_VALIDATION"),
            "{label}: {error}"
        );
        assert_eq!(
            error["message_key"],
            serde_json::json!("errors.validation"),
            "{label}: {error}"
        );
        assert_eq!(
            error["params"],
            serde_json::json!({
                "field": "path",
                "value": sent,
                "reason": "must be a registered project or a folder picked in the \
                           dialog this session (SEC-003)",
            }),
            "{label}: the params name the field, the sent value and the reason"
        );
        assert_eq!(
            error["details"],
            serde_json::json!(null),
            "{label}: {error}"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_picked_folder_is_remembered_and_passes_the_check() {
    // The session half of SEC-003 end to end: the dialog answer is
    // canonicalized, remembered (duplicates collapse), returned to the
    // UI as the canonical path, and validates — including through an
    // aliased spelling, because the check compares canonical forms.
    // The alias has two grades: a dot-segment spelling (`…/sub/../
    // picked`, resolved by the canonicalization itself) and, where
    // the platform can create one, a real symlink — DB-031's rule
    // (a link and its target are one folder) exercised by the
    // filesystem feature it names.
    let (temp, app) = sec003_app();
    let picked = temp.path().join("picked");
    std::fs::create_dir_all(&picked).expect("the picked fixture folder must be creatable");
    std::fs::create_dir_all(temp.path().join("sub"))
        .expect("the alias intermediate folder must be creatable");
    let canonical = eunomia_fs::paths::canonicalize(&picked)
        .expect("the fresh fixture folder must canonicalize");

    // Act: the user picks the folder — twice, to pin the dedupe.
    let first = pick_folder_via_dialog(&app, Ok(Some(picked.clone())))
        .expect("the pick must succeed")
        .expect("a completed pick answers a path");
    pick_folder_via_dialog(&app, Ok(Some(picked.clone()))).expect("the second pick must succeed");

    // Assert: the answer is the canonical form, the list holds ONE
    // entry, and the exact folder validates.
    assert_eq!(first, canonical.display().to_string());
    assert_eq!(session_len(&app), 1, "a repeated pick is one entry");
    let validated = validate_ui_path_over(&app, &picked.display().to_string())
        .expect("a picked folder passes the SEC-003 check");
    assert_eq!(validated, canonical);

    // A dot-segment spelling canonicalizes onto the same folder and
    // passes too.
    let dot_alias = temp.path().join("sub").join("..").join("picked");
    let via_dots = validate_ui_path_over(&app, &dot_alias.display().to_string())
        .expect("a dot-segment alias of a pick is the picked folder");
    assert_eq!(via_dots, canonical);

    // A real symlink is the same folder by DB-031 — tested where the
    // platform can create one unprivileged (the `not_readable`
    // fixture's cfg twin).
    #[cfg(unix)]
    {
        let link = temp.path().join("link-to-picked");
        std::os::unix::fs::symlink(&picked, &link).expect("the symlink fixture must be creatable");
        let via_link = validate_ui_path_over(&app, &link.display().to_string())
            .expect("a symlink to a picked folder is the picked folder (DB-031)");
        assert_eq!(via_link, canonical);
    }

    // The boundary the project half pins for its rows holds for the
    // session half too: a pick allowlists the exact folder, never the
    // tree below it — a subfolder of the pick is rejected, exactly
    // like a stranger.
    let inner = picked.join("inner");
    std::fs::create_dir_all(&inner).expect("the subfolder fixture must be creatable");
    let error = validate_ui_path_over(&app, &inner.display().to_string())
        .expect_err("a subfolder of a pick is not the pick");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn an_empty_or_blank_path_is_rejected_not_matched_loudly() {
    // The degenerate inputs of a path field: an empty string and a
    // blank one. Neither can canonicalize onto an allowlisted folder
    // (canonicalize refuses them), so both are the same E_VALIDATION
    // rejection — never a panic, and never a silent wildcard match an
    // empty-key comparison might produce.
    let (temp, app) = sec003_app();
    for sent in ["", " "] {
        let error = validate_ui_path_over(&app, sent)
            .err()
            .unwrap_or_else(|| panic!("{sent:?} must be rejected"));
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
        assert_eq!(
            error["params"]["value"],
            serde_json::json!(sent),
            "the sent value travels back: {error}"
        );
    }
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_registered_projects_folder_passes_the_check() {
    // The registered-project half of SEC-003: the repository's own
    // identity lookup (DB-015, active AND archived — an archived
    // project is still registered) answers for the exact folder, and
    // only for the exact folder: a subfolder of a registered project
    // is NOT the project (SEC-003 allowlists folders, not trees).
    let (temp, app) = sec003_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let alpha = repo_dir(temp.path(), "alpha");
    seed_registered_project(&database, &alpha, "Alpha", "ALP", "red");
    let beta = repo_dir(temp.path(), "beta");
    let beta_id = seed_registered_project(&database, &beta, "Beta", "BET", "green");
    // Beta is archived — §6.4 keeps the row, and DB-015 keeps the key
    // unique across both states.
    let beta_for_archive = beta_id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::archive(tx, &beta_for_archive)
            .map(|_| ())
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("archiving through the repository must work");

    // The active project's folder validates.
    let validated = validate_ui_path_over(&app, &alpha.display().to_string())
        .expect("a registered project's folder passes the SEC-003 check");
    assert_eq!(
        validated,
        eunomia_fs::paths::canonicalize(&alpha).expect("the fixture must canonicalize")
    );
    // The archived project's folder validates the same way.
    validate_ui_path_over(&app, &beta.display().to_string())
        .expect("an archived project is still a registered project");
    // A subfolder of the registered project does not.
    let inner = alpha.join("inner");
    std::fs::create_dir_all(&inner).expect("the subfolder fixture must be creatable");
    let error = validate_ui_path_over(&app, &inner.display().to_string())
        .expect_err("a subfolder of a project is not the project");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    // And the session list stayed empty — registering is not picking.
    assert_eq!(session_len(&app), 0);
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_cancelled_pick_answers_null_and_remembers_nothing() {
    // §7.10: "returns the picked path (nothing on cancel)". The
    // nothing is observable twice — the UI answer is null, and the
    // session allowlist did not grow.
    let (temp, app) = sec003_app();
    let answer = pick_folder_via_dialog(&app, Ok(None)).expect("a cancelled pick is not an error");
    assert_eq!(answer, None, "cancel answers null, not an empty string");
    assert_eq!(
        session_len(&app),
        0,
        "a cancelled pick is remembered for nobody"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_vanished_pick_answers_project_unavailable() {
    // The vanish race the command documents: the dialog answered a
    // folder that cannot be canonicalized afterwards — the typed
    // E_PROJECT_UNAVAILABLE envelope with the picked path in params
    // and the OS refusal in details, and nothing remembered.
    let (temp, app) = sec003_app();
    let vanished = temp.path().join("never-created");
    let error = pick_folder_via_dialog(&app, Ok(Some(vanished.clone())))
        .expect_err("a vanished pick must fail honestly");
    assert_eq!(error["code"], serde_json::json!("E_PROJECT_UNAVAILABLE"));
    assert_eq!(
        error["message_key"],
        serde_json::json!("errors.project_unavailable")
    );
    assert_eq!(
        error["params"]["path"],
        serde_json::json!(vanished.display().to_string())
    );
    assert!(
        error["details"]["os_code"].is_number(),
        "the OS refusal travels in details: {error}"
    );
    assert_eq!(
        session_len(&app),
        0,
        "nothing is remembered for a vanished pick"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_session_half_answers_without_a_database() {
    // Recovery mode (no `Db` managed): the picker still works — it
    // needs no database — and the session half of the check still
    // answers for what was picked. A path on NEITHER half gets the
    // honest no-database fallback (the documented ordering), not a
    // validation rejection: every real consumer of the check needs
    // the database for its own operation.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::session_paths::SessionPaths::new());
    let picked = temp.path().join("picked");
    std::fs::create_dir_all(&picked).expect("the picked fixture folder must be creatable");
    let foreign = temp.path().join("foreign");
    std::fs::create_dir_all(&foreign).expect("the foreign fixture folder must be creatable");

    let answer = pick_folder_via_dialog(&app, Ok(Some(picked.clone())))
        .expect("the picker works without a database")
        .expect("the pick answered a path");
    assert_eq!(
        answer,
        eunomia_fs::paths::canonicalize(&picked)
            .expect("the fixture must canonicalize")
            .display()
            .to_string()
    );
    validate_ui_path_over(&app, &picked.display().to_string())
        .expect("the session half needs no database");
    let error = validate_ui_path_over(&app, &foreign.display().to_string())
        .expect_err("a path on neither half must fail");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("NoDatabase"),
        "the honest state answer, got {error}"
    );
}

#[test]
fn the_missing_session_state_answers_the_honest_fallback() {
    // The uninitialized-app bug the state helpers answer honestly
    // (the `data_root` pattern): a database without the session
    // allowlist — `setup` manages the allowlist before anything that
    // could fail, so this state cannot occur in a real launch. Both
    // the pick bookkeeping and the check answer the recorded fallback
    // with a diagnostic naming the state, never a panic.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    let picked = temp.path().join("picked");
    std::fs::create_dir_all(&picked).expect("the picked fixture folder must be creatable");

    let error = pick_folder_via_dialog(&app, Ok(Some(picked.clone())))
        .expect_err("the pick bookkeeping must fail without the allowlist state");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SessionPathsMissing"),
        "the diagnostic names the state, got {error}"
    );
    let error = validate_ui_path_over(&app, &picked.display().to_string())
        .expect_err("the check must fail without the allowlist state");
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SessionPathsMissing")
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_dialog_pick_folder_command_is_registered_with_the_specta_builder() {
    // The §7.10 System-module name (D-009's fixed registry), registered
    // exactly once (the D-034 wiring-pin rationale) — the bindings
    // carry `dialogPickFolder` to the frontend through it.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::dialog_pick_folder").count(),
        1,
        "lib.rs must register the `dialog_pick_folder` command exactly once (§7.10, D-009)"
    );
}

// ---------------------------------------------------------------------------
// `project_add_manual` (T-074, §7.10 Projects module, §7.1
// PRJ-001/003/004/010/012, §6.9, §8 S1, §5.6 SEC-003, DB-015/DB-030/
// DB-042, D-07/D-08/D-29)
// ---------------------------------------------------------------------------

/// A mock app with `project_add_manual` registered over a fresh
/// database and the SEC-003 session allowlist managed — the
/// healthy-app state the add flow serves (the `sec003_app` shape plus
/// the command).
fn add_manual_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::project_add_manual
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(crate::session_paths::SessionPaths::new());
    // The SYS-005 gate state the healthy app manages at startup
    // (T-105): without it the add flow would meet the gate's honest
    // missing-state fallback instead of the real path under test.
    app.manage(crate::sync::running::SyncRunning::new());
    // The watch session state the setup hook manages (T-257): the
    // add flow's committed arm awaits the watch refresh, which reads
    // this state. The bus's RECEIVING half is dropped on purpose —
    // no service is spawned in these tests, so the awaited seam
    // answers its honest `FileWatchGone` refusal immediately (never
    // a hang), and every add here pins the never-fatal posture: the
    // project stays added. The wiring's positive proof runs in the
    // watch section's `add_manual_watch_app` with the real service.
    let (watch_state, _no_service) = crate::file_watch::FileWatchState::new();
    app.manage(watch_state);
    (temp, app)
}

/// Invokes `project_add_manual` with the given picked `path` and the
/// `acceptRepoRoot` wire value (`null` omitted is the plain call),
/// deserializing the success payload into the typed DTO.
fn invoke_project_add_manual(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    path: &str,
    accept_repo_root: serde_json::Value,
) -> Result<crate::commands::ProjectAddResult, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "project_add_manual",
            serde_json::json!({ "path": path, "acceptRepoRoot": accept_repo_root }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::commands::ProjectAddResult>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// The `Added` arm's payload (T-632: the tagged shape — the match
/// here pins BOTH the variant and the payload; a wrong arm panics
/// with the answer named).
fn added_of(result: crate::commands::ProjectAddResult) -> crate::commands::AddedProject {
    match result {
        crate::commands::ProjectAddResult::Added { project } => project,
        other => panic!("the added arm carries the created row, got {other:?}"),
    }
}

/// A duplicate arm's payload (either spelling — the caller asserts
/// which one via `existing_of`'s sibling match or the stored state).
fn existing_of(result: crate::commands::ProjectAddResult) -> crate::commands::ProjectDto {
    match result {
        crate::commands::ProjectAddResult::DuplicateActive { existing }
        | crate::commands::ProjectAddResult::ArchivedDuplicate { existing } => existing,
        other => panic!("a duplicate arm names the existing row, got {other:?}"),
    }
}

/// The pick half of every add test: the folder goes through the real
/// dialog seam (`dialog_pick_folder_with`), so the session allowlist
/// holds exactly what a production pick would leave — the canonical
/// form the SEC-003 gate then accepts.
fn pick_folder(app: &tauri::App<tauri::test::MockRuntime>, folder: &std::path::Path) -> String {
    pick_folder_via_dialog(app, Ok(Some(folder.to_path_buf())))
        .expect("the pick must succeed")
        .expect("a completed pick answers a path")
}

/// Every project row, read through the repository the command writes
/// (the seeding path's store twin) — what the "database unchanged"
/// assertions count and inspect.
fn stored_projects(database: &crate::db::Db) -> Vec<eunomia_store::projects::Project> {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::list(tx, eunomia_store::projects::ListScope::All)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("reading the projects through the repository must work")
}

/// Archives a project through the repository (§6.4) — the state the
/// DB-015 restore offer answers from. Returns the stored row so a
/// test can assert the state transition itself.
fn archive_project(database: &crate::db::Db, id: String) -> eunomia_store::projects::Project {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::archive(tx, &id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("archiving through the repository must work")
}

/// Seeds one §6.5 setting through the store — the PRJ-012 test
/// changes the `default.*` keys the new project copies.
fn seed_setting(
    database: &crate::db::Db,
    key: eunomia_store::settings::SettingKey,
    value: eunomia_store::settings::SettingValue,
) {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        // The closure is `FnMut` (the executor may replay it on a busy
        // retry, D-050), so the value is cloned per attempt rather
        // than consumed.
        eunomia_store::settings::set(tx, key, value.clone()).map_err(|error| {
            crate::store_errors::storage_to_app_error(
                error,
                crate::store_errors::StorageFamily::SettingsWrites,
            )
        })
    }))
    .expect("seeding a setting through the store must work");
}

#[test]
fn project_add_manual_registers_a_repository_root_with_all_fields_and_the_journal() {
    // AC case 1 of the card ("repository root"): a picked repository
    // root is registered with every field the entry carries — the
    // canonical path (DB-030), the folder-name display name (S1), the
    // DB-042 label, a palette color by D-29, `added_via = manual`, the
    // appended sort_order, the §6.5 default write settings (PRJ-012)
    // — and exactly one `project.added` journal entry (LOG-001…004,
    // D-051). A second add appends (sort_order 2) and, by D-29's
    // count-0 rule, lands on a different color.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let repo = repo_dir(temp.path(), "eunomia-repo");
    let picked = pick_folder(&app, &repo);

    let result = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("adding a repository root must succeed");
    let first = added_of(result);
    assert_eq!(
        first.dto.path,
        eunomia_fs::paths::canonicalize(&repo)
            .unwrap()
            .display()
            .to_string()
    );
    assert_eq!(first.dto.name, "eunomia-repo");
    assert_eq!(
        first.dto.label, "EUNOMI",
        "DB-042: the first six upper-cased"
    );
    let palette: Vec<&str> = eunomia_core::project::Color::ALL
        .iter()
        .map(|color| color.as_str())
        .collect();
    assert!(
        palette.contains(&first.dto.color.as_str()),
        "{}",
        first.dto.color.as_str()
    );
    assert_eq!(first.dto.added_via, "manual");
    assert_eq!(first.dto.sort_order, 1, "the first row appends at 1");
    // PRJ-012/§6.5: the four write settings, straight from the
    // untouched defaults.
    assert_eq!(
        first.dto.write_settings.scheme,
        eunomia_store::settings::Scheme::A
    );
    assert_eq!(
        first.dto.write_settings.base_name,
        eunomia_store::settings::BaseName::AgentsMd
    );
    assert!(!first.dto.write_settings.extra_local.enabled);
    assert_eq!(
        first.dto.write_settings.extra_local.position,
        eunomia_core::project::ExtraFilePosition::End
    );
    assert!(!first.dto.write_settings.extra_project.enabled);
    assert_eq!(
        first.dto.write_settings.extra_project.position,
        eunomia_core::project::ExtraFilePosition::End
    );
    // The writable fixture carries no §6.9 warning.
    assert_eq!(first.write_access_warning, None);

    // The journal: exactly one entry, the flow's own event.
    let entries = journal_entries(&database);
    assert_eq!(entries.len(), 1, "one add, one entry");
    assert_eq!(entries[0].action.as_str(), "project.added");
    assert_eq!(entries[0].level.as_str(), "info");
    assert_eq!(entries[0].visibility.as_str(), "user");
    assert_eq!(entries[0].result.as_str(), "ok");
    assert_eq!(
        entries[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("project", first.dto.id.as_str()))
    );
    assert_eq!(
        entries[0].project_id.as_deref(),
        Some(first.dto.id.as_str())
    );

    // A second repository appends and takes a different color (the
    // count-0 candidates are every color but the first one's).
    let second_repo = repo_dir(temp.path(), "beta");
    let second_picked = pick_folder(&app, &second_repo);
    let second = added_of(
        invoke_project_add_manual(&webview, &second_picked, serde_json::json!(null))
            .expect("the second add must succeed"),
    );
    assert_eq!(second.dto.sort_order, 2);
    assert_ne!(
        second.dto.color, first.dto.color,
        "D-29: a still-unused color wins"
    );
    assert_eq!(journal_entries(&database).len(), 2);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_new_project_copies_its_write_settings_from_the_changed_defaults() {
    // PRJ-012/DEF-005: "For a new project, values are copied from the
    // default settings" — the copy reads whatever `default.*` holds
    // at the add, not the §6.5 table constants (which AC case 1
    // already pinned).
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    use eunomia_store::settings::{
        BaseName, ExtraFile, Position, Scheme, SettingKey, SettingValue,
    };
    seed_setting(
        &database,
        SettingKey::DefaultScheme,
        SettingValue::Scheme(Scheme::B),
    );
    seed_setting(
        &database,
        SettingKey::DefaultBaseName,
        SettingValue::BaseName(BaseName::ClaudeMd),
    );
    seed_setting(
        &database,
        SettingKey::DefaultExtraLocal,
        SettingValue::ExtraFile(ExtraFile {
            enabled: true,
            position: Position::Start,
        }),
    );
    seed_setting(
        &database,
        SettingKey::DefaultExtraProject,
        SettingValue::ExtraFile(ExtraFile {
            enabled: true,
            position: Position::End,
        }),
    );

    let repo = repo_dir(temp.path(), "custom-defaults");
    let picked = pick_folder(&app, &repo);
    let project = added_of(
        invoke_project_add_manual(&main_webview(&app), &picked, serde_json::json!(null))
            .expect("the add must succeed"),
    )
    .dto;

    assert_eq!(project.write_settings.scheme, Scheme::B);
    assert_eq!(project.write_settings.base_name, BaseName::ClaudeMd);
    assert!(project.write_settings.extra_local.enabled);
    assert_eq!(project.write_settings.extra_local.position, Position::Start);
    assert!(project.write_settings.extra_project.enabled);
    assert_eq!(project.write_settings.extra_project.position, Position::End);

    // PRJ-012's second clause (AC = DEF-005's): changing the defaults
    // does NOT change existing projects — the row keeps its copied
    // values after the same keys move again.
    seed_setting(
        &database,
        SettingKey::DefaultScheme,
        SettingValue::Scheme(Scheme::A),
    );
    seed_setting(
        &database,
        SettingKey::DefaultBaseName,
        SettingValue::BaseName(BaseName::AgentsMd),
    );
    let stored = stored_projects(&database);
    assert_eq!(stored.len(), 1, "the add created exactly one row");
    assert_eq!(
        stored[0].scheme.as_str(),
        "B",
        "the copy is a copy, not a link"
    );
    assert_eq!(stored[0].base_name.as_str(), "CLAUDE.md");
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn project_add_manual_offers_the_repository_root_for_a_picked_subfolder() {
    // AC case 2 of the card ("subfolder"): a subfolder pick answers
    // the PRJ-003 offer — the repository root, nothing written — and
    // the confirm call re-sends the SAME picked path with
    // `acceptRepoRoot: true`, which registers the root (the offer is
    // a question, not a silent re-registration of another folder).
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let repo = repo_dir(temp.path(), "monorepo");
    let subfolder = repo.join("packages").join("inner");
    std::fs::create_dir_all(&subfolder).expect("the subfolder fixture must be creatable");
    let picked = pick_folder(&app, &subfolder);

    let offered = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the subfolder call is a typed answer, not an error");
    let crate::commands::ProjectAddResult::RepoRootOffered { offered_root } = offered else {
        panic!("the subfolder call answers the root offer");
    };
    assert_eq!(
        offered_root,
        eunomia_fs::paths::canonicalize(&repo)
            .unwrap()
            .display()
            .to_string()
    );
    // The offer wrote nothing: no row, no journal entry.
    assert_eq!(stored_projects(&database).len(), 0);
    assert_eq!(journal_entries(&database).len(), 0);

    // The confirm: same picked path, the flag set — the root is
    // re-derived and registered.
    let confirmed = invoke_project_add_manual(&webview, &picked, serde_json::json!(true))
        .expect("the confirmed add must succeed");
    let confirmed_id = {
        let confirmed = added_of(confirmed);
        assert_eq!(
            confirmed.dto.path,
            eunomia_fs::paths::canonicalize(&repo)
                .unwrap()
                .display()
                .to_string()
        );
        assert_eq!(confirmed.dto.name, "monorepo");
        confirmed.dto.id.clone()
    };

    // The confirm is idempotent (D-103's claim, pinned): a replayed
    // confirm converges on the typed duplicate answer, not a second
    // row — the root the replay re-derives is already registered.
    let replayed = invoke_project_add_manual(&webview, &picked, serde_json::json!(true))
        .expect("a replayed confirm is a typed answer");
    let crate::commands::ProjectAddResult::DuplicateActive { existing } = replayed else {
        panic!("a replayed confirm converges on the duplicate answer");
    };
    assert_eq!(existing.id, confirmed_id);
    assert_eq!(stored_projects(&database).len(), 1);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_root_offer_targets_the_nearest_repository() {
    // D-06 via PRJ-003: nested regular repositories are separate
    // projects, and `find_git_root` answers the NEAREST root — a
    // folder inside an inner repository is offered the inner root,
    // never the outer one; and the inner repository picked AT its own
    // root is added directly (no offer of the outer repository) —
    // D-06's "registered as separate projects" half.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let outer = repo_dir(temp.path(), "outer");
    let inner = repo_dir(&outer, "inner");
    let deep = inner.join("src").join("deep");
    std::fs::create_dir_all(&deep).expect("the deep fixture must be creatable");
    let picked = pick_folder(&app, &deep);

    let offered = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the deep subfolder is a typed offer");
    let crate::commands::ProjectAddResult::RepoRootOffered { offered_root } = offered else {
        panic!("the deep subfolder answers the root offer");
    };
    assert_eq!(
        offered_root,
        eunomia_fs::paths::canonicalize(&inner)
            .unwrap()
            .display()
            .to_string(),
        "the nearest .git wins, not the outer repository's"
    );

    // The inner repository picked at its own root: `root == picked`,
    // so no offer — the row lands directly (its own project, separate
    // from the outer repository's).
    let inner_picked = pick_folder(&app, &inner);
    let added = invoke_project_add_manual(&webview, &inner_picked, serde_json::json!(null))
        .expect("a repository root picked at itself is added directly");
    assert_eq!(
        added_of(added).dto.path,
        eunomia_fs::paths::canonicalize(&inner)
            .unwrap()
            .display()
            .to_string()
    );
    assert_eq!(stored_projects(&database).len(), 1);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn project_add_manual_answers_the_duplicate_message_and_the_archive_offer() {
    // AC case 3 of the card ("adding again"): an active project with
    // the same path_key answers the typed duplicate message, an
    // archived one answers the restore offer (DB-015/PRJ-001) — both
    // without an error envelope, and with the database provably
    // unchanged (no new row, no new journal entry).
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let repo = repo_dir(temp.path(), "twice");
    let picked = pick_folder(&app, &repo);
    let first = added_of(
        invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
            .expect("the first add must succeed"),
    )
    .dto
    .id;
    let rows_after_add = stored_projects(&database).len();
    let journal_after_add = journal_entries(&database).len();

    // The active duplicate: the message, the existing row's identity,
    // nothing changed.
    let duplicate = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("a duplicate is a typed answer, not an error");
    let crate::commands::ProjectAddResult::DuplicateActive { existing } = duplicate else {
        panic!("an active duplicate answers the duplicate arm");
    };
    assert_eq!(existing.id, first);
    assert_eq!(existing.state, "active");
    assert_eq!(
        existing.path,
        eunomia_fs::paths::canonicalize(&repo)
            .unwrap()
            .display()
            .to_string()
    );
    assert_eq!(stored_projects(&database).len(), rows_after_add);
    assert_eq!(journal_entries(&database).len(), journal_after_add);

    // The archived duplicate: the restore offer (`project_restore`,
    // T-109, takes the carried id).
    archive_project(&database, first.clone());
    let archived = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("an archived duplicate is a typed offer, not an error");
    let crate::commands::ProjectAddResult::ArchivedDuplicate { existing } = archived else {
        panic!("an archived duplicate answers the restore offer");
    };
    assert_eq!(existing.id, first);
    assert_eq!(existing.state, "archived");
    assert_eq!(stored_projects(&database).len(), rows_after_add);
    assert_eq!(journal_entries(&database).len(), journal_after_add);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_folder_whose_derived_default_label_is_unstorable_is_rejected_naming_the_label() {
    // D-079's recorded counterexample, at the command boundary: names
    // reserve no control-character rule, so a repository folder named
    // with a leading control character is a LEGAL name whose DB-042
    // derivation ("\u{7}REPO") is a label §6.9 rejects — the command's
    // honest answer is the E_VALIDATION envelope naming the LABEL
    // field, not a panic and not a stored row (the round-2 review
    // finding: the branch was implemented but unpinned). Unix-gated:
    // the fixture needs a control character in a directory name.
    #[cfg(unix)]
    {
        let (temp, app) = add_manual_app();
        let database = app.state::<crate::db::Db>().inner().clone();
        let webview = main_webview(&app);
        let repo = temp.path().join("\u{7}repo");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("the control-named repository fixture must be creatable");
        let picked = pick_folder(&app, &repo);

        let error = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
            .expect_err("an unstorable derived label must be rejected");
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
        assert_eq!(
            error["params"]["field"],
            serde_json::json!("label"),
            "the failed field is the derived label, not the name"
        );
        assert_eq!(error["params"]["value"], serde_json::json!("\u{7}REPO"));
        // T-506's route pin: the add flow's label arm is the same
        // pass-through as `project_update`'s (the derive arm hands the
        // validator Display to `rejected_field` as `source.to_string()`,
        // commands.rs's `ProjectFields::derive`), so the reason must
        // stay byte-equal to the core Display — a re-spelling of THIS
        // arm cannot fork the wording while every other check stays
        // green (the round-1 review's P2-2 route gap, closed). The
        // pass-through's limit is the `project_update` pins' own: a
        // core wording change moves both sides together, so the mock
        // pin and core's Display pin are the ones that catch it.
        assert_eq!(
            error["params"]["reason"],
            serde_json::json!(
                ProjectFieldError::LabelControlCharacter {
                    index: 0,
                    character: '\u{7}'
                }
                .to_string()
            ),
            "{error}"
        );
        assert_eq!(stored_projects(&database).len(), 0);
        assert_eq!(journal_entries(&database).len(), 0);
        // Windows teardown rule: the app's managed `Db` closes first.
        drop(app);
        drop(temp);
    }
}

#[test]
fn project_add_manual_rejects_a_folder_outside_any_repository_with_e_not_a_repo() {
    // AC case 4 of the card ("non-Git folder"): a picked folder with
    // no `.git` in itself or any ancestor is §10's `E_NOT_A_REPO` —
    // the full envelope (code, default key, the picked path in
    // params, no details: a fact about the tree, not an OS failure) —
    // and nothing reaches the database.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let plain = temp.path().join("plain");
    std::fs::create_dir_all(&plain).expect("the plain fixture must be creatable");
    let picked = pick_folder(&app, &plain);

    let error = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect_err("a folder outside any repository must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_NOT_A_REPO"), "{error}");
    assert_eq!(error["message_key"], serde_json::json!("errors.not_a_repo"));
    assert_eq!(
        error["params"],
        serde_json::json!({ "path": picked }),
        "the picked path is the §10 log line's subject"
    );
    assert_eq!(error["details"], serde_json::json!(null));
    assert_eq!(stored_projects(&database).len(), 0);
    assert_eq!(journal_entries(&database).len(), 0);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_foreign_path_is_rejected_before_the_repository_checks_run() {
    // SEC-003 as the input gate (§5.6): a path that was neither picked
    // this session nor is a registered project is rejected with
    // `E_VALIDATION` BEFORE the flow runs — proven here by sending a
    // REAL repository folder unpicked: the answer is the gate's
    // rejection, not `E_NOT_A_REPO`'s and not an add.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let never_picked_repo = repo_dir(temp.path(), "unpicked-repo");

    // A real repository folder this session never picked: the answer
    // is the gate's rejection, not `E_NOT_A_REPO`'s and not an add —
    // which also proves the ordering (the gate runs before the `.git`
    // walk).
    let error = invoke_project_add_manual(
        &webview,
        &never_picked_repo.display().to_string(),
        serde_json::json!(null),
    )
    .expect_err("a path from nowhere must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert_eq!(
        error["params"]["field"],
        serde_json::json!("path"),
        "the SEC-003 rejection names the field"
    );
    assert!(
        error["params"]["reason"]
            .as_str()
            .is_some_and(|reason| reason.contains("SEC-003")),
        "the rejection names the policy, got: {error}"
    );
    assert_eq!(stored_projects(&database).len(), 0);
    assert_eq!(journal_entries(&database).len(), 0);

    // The D-086-addendum non-UTF-8 seam moved UP a boundary: the pick
    // itself is now refused (the dialog canonicalizes before
    // remembering, and a non-UTF-8 canonical form is the typed
    // encoding rejection), so the old flow — pick remembered with the
    // real bytes, add rejected over the lossy answer — is gone. The
    // whole seam, pick and add halves, is pinned by
    // `a_non_utf8_folder_is_refused_at_the_dialog_and_add_boundaries`
    // (Linux-only, same fixture family).

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

/// The D-086 addendum (owner ruling 2026-11-20, variant 2) at the
/// dialog and add boundaries, over a REAL Linux non-UTF-8 fixture:
/// the folder is picked through the real dialog seam and refused
/// typed — the encoding envelope, not an availability error — nothing
/// is remembered for it, the hand-sent lossy spelling gets the same
/// honest answer at the add gate, the database is untouched, and a
/// valid sibling still picks and adds. Linux-only: only Linux
/// filesystems accept the invalid-byte name (the `temp_files`
/// platform posture).
#[cfg(target_os = "linux")]
#[test]
fn a_non_utf8_folder_is_refused_at_the_dialog_and_add_boundaries() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;

    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let raw = OsStr::from_bytes(b"repo\xff");
    let non_utf8 = temp.path().join(raw);
    std::fs::create_dir_all(non_utf8.join(".git"))
        .expect("the non-UTF-8 repository fixture must be creatable");
    let sibling = repo_dir(temp.path(), "sibling-repo");

    // The dialog boundary: the pick canonicalizes to a form whose
    // text is not valid UTF-8, and the bookkeeping refuses it with
    // the typed encoding envelope — E_VALIDATION naming the path
    // field and the honest reason. Nothing is remembered (the
    // allowlist does not grow), so no later command can name the
    // folder through SEC-003 either.
    let error = pick_folder_via_dialog(&app, Ok(Some(non_utf8.clone())))
        .expect_err("a non-UTF-8 pick is refused at the dialog boundary");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert_eq!(
        error["params"]["field"],
        serde_json::json!("path"),
        "the refusal names the path field"
    );
    assert!(
        error["params"]["value"]
            .as_str()
            .is_some_and(|value| value.contains('\u{FFFD}')),
        "the echoed value is the lossy spelling — a diagnostic, never stored: {error}"
    );
    assert!(
        error["params"]["reason"]
            .as_str()
            .is_some_and(|reason| reason.contains("UTF-8")),
        "the refusal names the encoding, got: {error}"
    );
    assert_eq!(
        session_len(&app),
        0,
        "nothing is remembered for a refused pick"
    );

    // The add-gate twin: the UI could only ever hold the LOSSY
    // spelling, and sending it to `project_add_manual` answers the
    // same honest encoding rejection (the D-100 answer, unchanged in
    // shape) — never an add, never an availability error.
    let lossy = non_utf8.to_string_lossy().into_owned();
    assert!(
        lossy.contains('\u{FFFD}'),
        "the fixture is lossy on the wire"
    );
    let error = invoke_project_add_manual(&webview, &lossy, serde_json::json!(null))
        .expect_err("a lossy spelling names no real folder");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert!(
        error["params"]["reason"]
            .as_str()
            .is_some_and(|reason| reason.contains("UTF-8")),
        "the rejection names the encoding, not the allowlist, got: {error}"
    );

    // The TYPED arm of the same gate — valid UTF-8 on the wire, real
    // bytes underneath: a UTF-8-named alias pointing at the
    // non-UTF-8 folder RESOLVES to an unrepresentable canonical
    // form, and the SEC-003 check answers the encoding rejection for
    // it too (the input string contains no U+FFFD, so this is the
    // typed branch, not the lossy-answer heuristic).
    let alias = temp.path().join("utf8-alias");
    std::os::unix::fs::symlink(&non_utf8, &alias)
        .expect("creating the UTF-8-named alias must work");
    let error = validate_ui_path_over(&app, &alias.display().to_string())
        .expect_err("an alias onto an unrepresentable folder must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert!(
        error["params"]["reason"]
            .as_str()
            .is_some_and(|reason| reason.contains("UTF-8")),
        "the typed refusal names the encoding, got: {error}"
    );
    assert_eq!(stored_projects(&database).len(), 0);
    assert_eq!(journal_entries(&database).len(), 0);

    // Valid paths are untouched: the sibling picks and adds exactly
    // as before the addendum.
    let picked = pick_folder(&app, &sibling);
    let added = added_of(
        invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
            .expect("a valid repository still adds"),
    );
    let canonical =
        eunomia_fs::paths::canonicalize(&sibling).expect("the valid fixture must canonicalize");
    assert_eq!(
        added.dto.path,
        canonical.display().to_string(),
        "the stored path is the lossless canonical form"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_read_only_repository_is_added_with_the_write_access_warning() {
    // §6.9's project-path row: "Write access is checked when adding
    // (warning)" — the D-094 verdicts travel on the added answer and
    // the project STAYS registered. Both warning classes: an existing
    // read-only target file (T-F5's fact, portable), and (Unix, not
    // under root) a folder that refuses new files.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    // The read-only target file: the probe answers FileReadOnly.
    let file_repo = repo_dir(temp.path(), "ro-file");
    std::fs::write(file_repo.join("AGENTS.md"), b"hand-written")
        .expect("the fixture file must be creatable");
    let mut perms = std::fs::metadata(file_repo.join("AGENTS.md"))
        .expect("the fixture file must be statable")
        .permissions();
    perms.set_readonly(true);
    std::fs::set_permissions(file_repo.join("AGENTS.md"), perms)
        .expect("marking the fixture read-only must work");
    let picked = pick_folder(&app, &file_repo);
    let project = added_of(
        invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
            .expect("a read-only target file is a warning, not a rejection"),
    );
    assert_eq!(
        project.write_access_warning.as_deref(),
        Some("file_read_only")
    );
    assert_eq!(stored_projects(&database).len(), 1, "the project is added");

    // The unwritable folder: the probe answers FolderNotWritable.
    // Mode bits are not enforced for root, so the precondition is
    // checked first (the D-088/D-094 test posture).
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let folder_repo = repo_dir(temp.path(), "ro-folder");
        let untestable = std::fs::metadata(&folder_repo).is_ok_and(|metadata| metadata.uid() == 0);
        if untestable {
            eprintln!(
                "skipping the folder_not_writable arm: running as root — \
                 mode bits are not enforced, the precondition cannot be \
                 set up"
            );
        } else {
            std::fs::set_permissions(&folder_repo, std::fs::Permissions::from_mode(0o555))
                .expect("removing the write bits must work");
            let picked = pick_folder(&app, &folder_repo);
            let result = invoke_project_add_manual(&webview, &picked, serde_json::json!(null));
            // Restore even when the assertions below panic, so
            // TempDir's teardown can remove the directory.
            std::fs::set_permissions(&folder_repo, std::fs::Permissions::from_mode(0o755))
                .expect("restoring mode bits must work");
            let project =
                added_of(result.expect("an unwritable folder is a warning, not a rejection"));
            assert_eq!(
                project.write_access_warning.as_deref(),
                Some("folder_not_writable")
            );
        }
    }

    // Scheme C targets `<STEM>.project.md`, never the main file
    // (D-20): the probe must warn about a read-only
    // `AGENTS.project.md` and stay SILENT about a read-only
    // `AGENTS.md` the app will never write (the round-1 review
    // finding — probing the row's `base_name` mis-targets every
    // scheme-C project).
    {
        use eunomia_store::settings::{Scheme, SettingKey, SettingValue};
        seed_setting(
            &database,
            SettingKey::DefaultScheme,
            SettingValue::Scheme(Scheme::C),
        );
        let scheme_c_repo = repo_dir(temp.path(), "scheme-c");
        std::fs::write(
            scheme_c_repo.join("AGENTS.md"),
            b"hand-written, never touched",
        )
        .expect("the main-file fixture must be creatable");
        let mut perms = std::fs::metadata(scheme_c_repo.join("AGENTS.md"))
            .expect("the main-file fixture must be statable")
            .permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(scheme_c_repo.join("AGENTS.md"), perms)
            .expect("marking the main file read-only must work");
        std::fs::write(scheme_c_repo.join("AGENTS.project.md"), b"the real target")
            .expect("the target fixture must be creatable");
        let mut perms = std::fs::metadata(scheme_c_repo.join("AGENTS.project.md"))
            .expect("the target fixture must be statable")
            .permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(scheme_c_repo.join("AGENTS.project.md"), perms)
            .expect("marking the target read-only must work");
        let picked = pick_folder(&app, &scheme_c_repo);
        let project = added_of(
            invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
                .expect("the scheme-C add must succeed"),
        );
        assert_eq!(
            project.write_access_warning.as_deref(),
            Some("file_read_only"),
            "the warning targets AGENTS.project.md, the file scheme C writes"
        );

        // The complement: a read-only MAIN file under scheme C warns
        // about nothing — the app never writes it.
        let quiet_repo = repo_dir(temp.path(), "scheme-c-quiet");
        std::fs::write(quiet_repo.join("AGENTS.md"), b"hand-written, never touched")
            .expect("the main-file fixture must be creatable");
        let mut perms = std::fs::metadata(quiet_repo.join("AGENTS.md"))
            .expect("the main-file fixture must be statable")
            .permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(quiet_repo.join("AGENTS.md"), perms)
            .expect("marking the main file read-only must work");
        let picked = pick_folder(&app, &quiet_repo);
        let project = added_of(
            invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
                .expect("the scheme-C add must succeed"),
        );
        assert_eq!(
            project.write_access_warning, None,
            "a read-only main file is not scheme C's target"
        );
    }

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn project_add_manual_answers_honestly_without_a_database() {
    // Recovery mode: the picker still works and the session half still
    // validates a picked folder (D-100's ordering), but every real
    // consumer needs the database — the honest answer is the recorded
    // `NoDatabase` fallback, not a pretend empty result.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::project_add_manual
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::session_paths::SessionPaths::new());
    // The SYS-005 gate state recovery mode also manages (T-105) —
    // the honest no-database answer below must come from
    // `managed_db`, not from the gate's missing-state fallback.
    app.manage(crate::sync::running::SyncRunning::new());
    let repo = repo_dir(temp.path(), "recovery-repo");
    let picked = pick_folder(&app, &repo);
    let webview = main_webview(&app);

    let error = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect_err("the add flow needs the database");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"), "{error}");
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("NoDatabase"),
        "the honest state answer"
    );
    // Windows teardown rule: nothing managed needs closing, but the
    // shape stays uniform.
    drop(app);
    drop(temp);
}

#[test]
fn the_project_add_manual_command_is_registered_with_the_specta_builder() {
    // The §7.10 Projects-module name (D-009's fixed registry),
    // registered exactly once (the D-034 wiring-pin rationale) — the
    // bindings carry `projectAddManual` to the frontend through it.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::project_add_manual").count(),
        1,
        "lib.rs must register the `project_add_manual` command exactly once (§7.10, D-009)"
    );
}

// ---------------------------------------------------------------------------
// `exclusions_list` and `exclusion_remove` (T-078, §7.10 Projects
// module, §6.4 "Path exclusion", D-10/PRJ-013…018, D-093, D-098)
// ---------------------------------------------------------------------------

/// A mock app with both exclusion commands registered over a fresh
/// database in a temp root — the healthy-app state (the
/// `projects_app` shape).
fn exclusions_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::exclusions_list,
            crate::commands::exclusion_remove
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    // The SYS-005 gate state the healthy app manages at startup
    // (T-105) — the removal under test must meet the real gate.
    app.manage(crate::sync::running::SyncRunning::new());
    (temp, app)
}

/// Seeds one exclusion row through the repository (the `Db::run` path
/// a producing command takes — the archive flow's composition) and
/// returns its row id. The path and key arrive owned: the executor's
/// closure is `'static`, and the `FnMut` replay only borrows them.
fn seed_exclusion(
    database: &crate::db::Db,
    path: String,
    path_key: String,
    reason: eunomia_store::projects::ExclusionReason,
) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let new = eunomia_store::projects::NewExclusion {
            path: &path,
            path_key: &path_key,
            reason,
        };
        eunomia_store::projects::create_exclusion(tx, &new)
            .map(|row| row.id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding an exclusion through the repository must work")
}

/// Reads the stored exclusions through the repository — the
/// "database unchanged" assertions' window into the table.
fn stored_exclusions(database: &crate::db::Db) -> Vec<eunomia_store::projects::Exclusion> {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::list_exclusions(tx)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("reading the exclusions through the repository must work")
}

/// Invokes `exclusions_list` over the app's `main` webview,
/// deserializing the success payload into the typed DTO.
fn invoke_exclusions_list(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<Vec<crate::commands::ExclusionEntry>, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("exclusions_list", serde_json::json!({})),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<Vec<crate::commands::ExclusionEntry>>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Invokes `exclusion_remove` with the `id` wire value over the app's
/// `main` webview.
fn invoke_exclusion_remove(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    id: &str,
) -> Result<(), serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("exclusion_remove", serde_json::json!({ "id": id })),
    );
    match response {
        Ok(payload) => {
            // The success payload is the unit value; deserializing it
            // pins the wire shape (a `null` body, not something else).
            payload
                .deserialize::<()>()
                .expect("the success payload must deserialize into the unit");
            Ok(())
        }
        Err(error) => Err(error),
    }
}

/// Builds the ALG-053 [`ScanRegistry`] exactly the way the scan
/// command (`scan_start`, T-076) builds it from the store: the three
/// membership sets read through the repositories (D-093), keys as
/// stored (D-098's snapshot contract).
fn scan_registry_from(database: &crate::db::Db) -> eunomia_fs::scan_classify::ScanRegistry {
    let database = database.clone();
    let (active, archived, excluded) =
        tauri::async_runtime::block_on(database.run(move |tx| {
            let keys = |scope: eunomia_store::projects::ListScope| -> Result<Vec<String>, crate::errors::AppError> {
                eunomia_store::projects::list(tx, scope)
                    .map_err(crate::app_support::projects_store_to_app_error)
                    .map(|rows| rows.into_iter().map(|project| project.path_key).collect())
            };
            let active = keys(eunomia_store::projects::ListScope::Active)?;
            let archived = keys(eunomia_store::projects::ListScope::Archived)?;
            let excluded: Vec<String> = eunomia_store::projects::list_exclusions(tx)
                .map_err(crate::app_support::projects_store_to_app_error)?
                .into_iter()
                .map(|row| row.path_key)
                .collect();
            Ok((active, archived, excluded))
        }))
        .expect("building the registry from the store must work");
    eunomia_fs::scan_classify::ScanRegistry::new(&active, &archived, &excluded)
}

/// Runs the walker + classifier directly over `root` — the T-076
/// composition in miniature (the scan command's own suite lives in
/// `scan_tests.rs`): the root is canonicalized first (the caller obligation
/// D-098 records), the walk uses §6.5's default depth and D-05's
/// default exclusion names exactly as `scan_start` loads them from the
/// settings, and every found repository is classified against
/// `registry`.
fn scan_classified_from(
    root: &std::path::Path,
    registry: &eunomia_fs::scan_classify::ScanRegistry,
) -> Vec<eunomia_fs::scan_classify::ClassifiedRepository> {
    let canonical =
        eunomia_fs::paths::canonicalize(root).expect("the fixture root must canonicalize");
    let options = eunomia_fs::scan::ScanOptions {
        max_depth: std::num::NonZeroUsize::new(6).expect("6 is non-zero"),
        exclude_names: [
            "node_modules",
            "vendor",
            ".git",
            "dist",
            "build",
            "target",
            ".venv",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect(),
    };
    let cancel = eunomia_fs::scan::CancelToken::new();
    let found = std::sync::Mutex::new(Vec::new());
    let outcome = eunomia_fs::scan::scan_repositories(&canonical, &options, &cancel, |event| {
        if let eunomia_fs::scan::ScanEvent::Repository { path } = event {
            found
                .lock()
                .expect("the test collector cannot be poisoned")
                .push(
                    eunomia_fs::scan_classify::classify_repository(path, registry)
                        .expect("the walker's UTF-8 gate keeps every repository keyable"),
                );
        }
    });
    assert_eq!(outcome, eunomia_fs::scan::ScanOutcome::Completed);
    found
        .into_inner()
        .expect("the test collector cannot be poisoned")
}

/// The classified verdict of the one repository whose path ends with
/// `name` — the per-name accessor the acceptance test asserts
/// through, so walker order never enters the assertion.
fn class_of(
    found: &[eunomia_fs::scan_classify::ClassifiedRepository],
    name: &str,
) -> eunomia_fs::scan_classify::ScanClass {
    found
        .iter()
        .find(|repo| repo.path().ends_with(name))
        .unwrap_or_else(|| panic!("the {name} repository must be found, got: {found:?}"))
        .class()
}

#[test]
fn removing_an_exclusion_makes_the_next_scan_classify_the_path_new() {
    // T-078's acceptance criterion, composed with T-075/D-098 end to
    // end: a real `.git` fixture on disk, a real exclusion row in the
    // store, the real command over IPC — the scan + classification
    // (driven directly, the `scan_tests.rs` miniature) answers
    // `excluded` before the removal and `new` after it,
    // while a never-excluded sibling stays `new` throughout (§6.4:
    // "the path is found by a scan again").
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let excluded_repo = repo_dir(temp.path(), "excluded-repo");
    repo_dir(temp.path(), "free-repo");
    let canonical = eunomia_fs::paths::canonicalize(&excluded_repo)
        .expect("the fixture repository must canonicalize");
    let key = eunomia_fs::paths::path_key(&canonical).expect("the canonical text is valid UTF-8");
    let id = seed_exclusion(
        &database,
        canonical.display().to_string(),
        key,
        eunomia_store::projects::ExclusionReason::Manual,
    );

    // Before: the excluded repository classifies `excluded`, the
    // never-excluded sibling `new` (ALG-053 over the store-built
    // registry — both groups of PRJ-002's scan window).
    let before = scan_classified_from(temp.path(), &scan_registry_from(&database));
    assert_eq!(
        class_of(&before, "excluded-repo"),
        eunomia_fs::scan_classify::ScanClass::Excluded,
        "the store's exclusion row keeps the path out of the New group"
    );
    assert_eq!(
        class_of(&before, "free-repo"),
        eunomia_fs::scan_classify::ScanClass::New
    );

    // Act: the command under test, over the real IPC envelope.
    invoke_exclusion_remove(&webview, &id).expect("removing the exclusion must succeed");

    // After: the SAME scan + registry construction answers `new` for
    // the removed path — the physical delete is what changed the
    // verdict — and the sibling is untouched.
    let after = scan_classified_from(temp.path(), &scan_registry_from(&database));
    assert_eq!(
        class_of(&after, "excluded-repo"),
        eunomia_fs::scan_classify::ScanClass::New,
        "§6.4: after the removal the path is found by a scan again"
    );
    assert_eq!(
        class_of(&after, "free-repo"),
        eunomia_fs::scan_classify::ScanClass::New
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn removing_an_exclusion_of_an_archived_project_keeps_the_scan_verdict_archived() {
    // The PRJ-017 production shape (the round-1 review's ask):
    // archiving a scan-found project leaves an ARCHIVED row AND a
    // `removed_scanned` exclusion on the same `path_key` (§6.4, the
    // D-093 coexistence). D-098's fixed priority answers `archived`
    // — the project row is the truer fact — so removing the
    // exclusion alone must NOT flip the verdict to `new`: the
    // archived row still holds the key (DB-015), and only
    // `project_restore` (T-109) clears the last trace. The removal
    // itself is still §6.4's physical delete: the exclusion row is
    // gone, and the projects row is untouched.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let repo = repo_dir(temp.path(), "archived-repo");
    let canonical =
        eunomia_fs::paths::canonicalize(&repo).expect("the fixture repository must canonicalize");
    let key = eunomia_fs::paths::path_key(&canonical).expect("the canonical text is valid UTF-8");
    // The archived project row (§6.4): created and archived through
    // the repository — the archive flow's own composition, the seam
    // T-108's `project_archive` owns. `seed_project` takes a
    // `'static` key, so the row is seeded inline with the runtime
    // key (the `column_project` shape, owned values into the `'static`
    // closure).
    let (seed_path, seed_key) = (canonical.display().to_string(), key.clone());
    let project_id = tauri::async_runtime::block_on(database.run(move |tx| {
        let new = column_project(&seed_path, &seed_key, "Archived", "ARCH", "slate");
        eunomia_store::projects::create(tx, &new)
            .map(|project| project.id)
            .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding the project through the repository must work");
    archive_project(&database, project_id.clone());
    let id = seed_exclusion(
        &database,
        canonical.display().to_string(),
        key,
        eunomia_store::projects::ExclusionReason::RemovedScanned,
    );

    // Before: the coexistence classifies `archived` (D-098's
    // priority — the row over its exclusion side effect).
    let before = scan_classified_from(temp.path(), &scan_registry_from(&database));
    assert_eq!(
        class_of(&before, "archived-repo"),
        eunomia_fs::scan_classify::ScanClass::Archived,
        "the archived row wins over its exclusion side effect (PRJ-017)"
    );

    // Act: the command under test removes the exclusion half.
    invoke_exclusion_remove(&webview, &id).expect("removing the exclusion must succeed");

    // After: the verdict stays `archived` — the archived row still
    // holds the key — and the removal did its own work: no exclusion
    // row left, the projects row untouched in its archived state.
    let after = scan_classified_from(temp.path(), &scan_registry_from(&database));
    assert_eq!(
        class_of(&after, "archived-repo"),
        eunomia_fs::scan_classify::ScanClass::Archived,
        "the exclusion removal alone does not resurrect an archived project's key"
    );
    assert_eq!(
        stored_exclusions(&database).len(),
        0,
        "the exclusion row is gone"
    );
    let projects = stored_projects(&database);
    assert_eq!(projects.len(), 1, "the projects row is untouched");
    assert_eq!(
        projects[0].state,
        eunomia_store::projects::ProjectState::Archived
    );
    assert_eq!(projects[0].id, project_id);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn exclusions_list_serves_every_field_in_the_stable_order_over_ipc() {
    // §6.2's every column on the wire — id, path, path_key, reason
    // (both vocabulary members, stored spellings), created_at — in
    // the repository's stable order: `created_at` first, the UUIDv7
    // id's insertion order inside one millisecond. The second half of
    // the test pins that tiebreak for real: both rows' `created_at`
    // are forced to ONE timestamp through the executor, so the order
    // the re-read returns can only be the id's.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let first = seed_exclusion(
        &database,
        "/repos/first".to_owned(),
        "/repos/first".to_owned(),
        eunomia_store::projects::ExclusionReason::RemovedScanned,
    );
    let second = seed_exclusion(
        &database,
        "/repos/second".to_owned(),
        "/repos/second".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );

    let webview = main_webview(&app);
    let entries = invoke_exclusions_list(&webview).expect("the listing must succeed");

    assert_eq!(
        entries
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        [first.as_str(), second.as_str()],
        "the order is created-at/id — the insertion order here"
    );
    let entry = &entries[0];
    assert_eq!(entry.path, "/repos/first", "the canonical path (DB-030)");
    assert_eq!(entry.path_key, "/repos/first", "the identity key (DB-030)");
    assert_eq!(entry.reason, "removed_scanned", "the stored CHECK spelling");
    assert_eq!(entries[1].reason, "manual", "the second vocabulary member");
    assert!(
        entry.created_at.ends_with('Z')
            && entry.created_at.len() == "2026-11-20T13:03:22.123Z".len(),
        "the DB-002 UTC ISO-8601 shape, got: {}",
        entry.created_at
    );

    // The tiebreak pin: one shared timestamp for both rows (written
    // through the executor the command uses — `created_at` has no
    // CHECK, a plain UPDATE is the seam), and the order must still be
    // the id's — a created-at-only sort could answer either way.
    let (tie_first, tie_second) = (first.clone(), second.clone());
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE project_exclusions SET created_at = '2026-11-20T10:00:00.000Z'
             WHERE id = ?1 OR id = ?2",
            rusqlite::params![tie_first, tie_second],
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tying the timestamps through the executor must work");
    let tied = invoke_exclusions_list(&webview).expect("the re-read must succeed");
    assert_eq!(
        tied.iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        [first.as_str(), second.as_str()],
        "a same-millisecond tie resolves by the UUIDv7 id, in insertion order"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn exclusions_list_answers_an_empty_list_for_a_fresh_database() {
    // The empty app's honest answer: an empty list, not an error and
    // not a null payload the frontend has to special-case (the
    // `projects_list` pin).
    let (temp, app) = exclusions_app();
    let entries = invoke_exclusions_list(&main_webview(&app))
        .expect("a fresh database must answer successfully");
    assert_eq!(entries, Vec::new());
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_exclusion_commands_answer_honestly_without_a_database() {
    // Recovery mode (the `projects_list` pin): no `Db` managed — the
    // recorded D-037 fallback with the `NoDatabase` diagnostic, never
    // a pretend-empty list (or a successful no-op removal) that would
    // lie about the exclusions table being empty.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::exclusions_list,
            crate::commands::exclusion_remove
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    // The SYS-005 gate state recovery mode also manages (T-105): the
    // honest `NoDatabase` answers below must come from `managed_db`,
    // not from the gate's missing-state fallback.
    app.manage(crate::sync::running::SyncRunning::new());
    let webview = main_webview(&app);
    let error =
        invoke_exclusions_list(&webview).expect_err("the no-database state must fail honestly");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
    let error = invoke_exclusion_remove(&webview, "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f")
        .expect_err("the removal needs the database too");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn a_corrupt_exclusion_reason_cell_answers_the_fallback_envelope_not_validation() {
    // The corrupt-cells wire contract (the T-027 round-2 rule, applied
    // to the exclusions table): a stored vocabulary cell outside its
    // CHECK vocabulary is corruption, NOT caller input — the read
    // fails with the recorded D-037 fallback, a `ProjectsCorrupt`
    // diagnostic, empty params and a class-only `os_message` (a
    // tampered cell is arbitrary database text; `params` and
    // `os_message` feed the log line and the localized message).
    // Written through the `ignore_check_constraints` test seam — the
    // schema CHECKs make such a cell unreachable through the API.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    seed_exclusion(
        &database,
        "/repos/tampered".to_owned(),
        "/repos/tampered".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "PRAGMA ignore_check_constraints = 1;\n\
             UPDATE project_exclusions SET reason = 'bogus';\n\
             PRAGMA ignore_check_constraints = 0;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tampering the reason cell through the executor must work");

    let error =
        invoke_exclusions_list(&main_webview(&app)).expect_err("a corrupt cell must fail the read");

    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ProjectsCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored reason cell is outside its vocabulary"),
        "the diagnostic names the column and class only, never the stored value"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn exclusion_remove_deletes_the_row_and_journals_the_path_in_one_transaction() {
    // §6.4's physical delete through the real command: the row is
    // gone, the list reflects it, and exactly one journal entry
    // records the removal inside the same transaction —
    // `exclusion.removed` at info/user/ok (the D-106 follow-up
    // member, D-119) whose entity names the removed exclusion row
    // and whose File detail carries its path, with no project id (no
    // project row is involved). Rows the T-078 era wrote as
    // `project.changed` keep reading — the store's compatibility
    // test pins that half.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let removed = seed_exclusion(
        &database,
        "/repos/removed".to_owned(),
        "/repos/removed".to_owned(),
        eunomia_store::projects::ExclusionReason::RemovedScanned,
    );
    let kept = seed_exclusion(
        &database,
        "/repos/kept".to_owned(),
        "/repos/kept".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );

    invoke_exclusion_remove(&webview, &removed).expect("the removal must succeed");

    // The row is physically gone; the sibling stays.
    let stored = stored_exclusions(&database);
    assert_eq!(
        stored.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
        [kept.as_str()],
        "the physical delete removed exactly the addressed row"
    );
    let entries = invoke_exclusions_list(&webview).expect("the list must reflect the removal");
    assert_eq!(
        entries
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        [kept.as_str()]
    );

    // The journal: exactly one entry, the removal's own event.
    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 1, "one removal, one entry");
    assert_eq!(journal[0].action.as_str(), "exclusion.removed");
    assert_eq!(journal[0].level.as_str(), "info");
    assert_eq!(journal[0].visibility.as_str(), "user");
    assert_eq!(journal[0].result.as_str(), "ok");
    assert_eq!(
        journal[0].entity,
        Some((
            eunomia_store::action_log::EntityType::Exclusion,
            removed.clone()
        )),
        "the entity columns name the removed exclusion row"
    );
    assert_eq!(journal[0].project_id, None, "no project row is involved");
    assert_eq!(
        journal[0].details,
        Some(serde_json::json!({ "path": "/repos/removed" })),
        "the File detail carries the removed path — the fact the screen shows"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn exclusion_remove_rejects_an_unknown_id_with_the_typed_envelope_and_changes_nothing() {
    // The typed NotFound refusal: an id no row matches (a stale
    // screen or a replayed click) is `E_VALIDATION` naming the field
    // — the honest §10 fit of the frozen registry — with the whole
    // operation rejected: the rows and the journal are provably
    // unchanged.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    seed_exclusion(
        &database,
        "/repos/only".to_owned(),
        "/repos/only".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );

    let error = invoke_exclusion_remove(&webview, "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f")
        .expect_err("an unknown id must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(
        error["params"],
        serde_json::json!({
            "field": "id",
            "value": "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f",
            "reason": "no exclusion with this id",
        })
    );
    assert_eq!(stored_exclusions(&database).len(), 1, "no row was touched");
    assert_eq!(journal_entries(&database).len(), 0, "nothing was journaled");

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_failed_exclusion_remove_rolls_back_the_delete_with_its_journal_entry() {
    // D-051's in-transaction semantics, proven through the real
    // command (the settings rollback test's shape): the journal entry
    // shares the operation's transaction, so a failure AFTER the
    // DELETE succeeded rolls both back — the row survives and the
    // journal claims nothing. The failure is staged deterministically
    // inside the database: a trigger that rejects every journal
    // insert (RAISE(ABORT) → SQLITE_CONSTRAINT → the shared base
    // classifier's E_VALIDATION with the SQLite facts in details).
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let id = seed_exclusion(
        &database,
        "/repos/rollback".to_owned(),
        "/repos/rollback".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER reject_every_journal_entry BEFORE INSERT ON action_log
             BEGIN SELECT RAISE(ABORT, 'test: reject'); END;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("staging the trigger must work");

    let error =
        invoke_exclusion_remove(&webview, &id).expect_err("the staged abort must fail the removal");
    assert_eq!(
        error["code"],
        serde_json::json!("E_VALIDATION"),
        "the constraint abort maps through the base classifier: {error}"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ConstraintViolation"),
        "the SQLite facts travel in details: {error}"
    );

    // Assert: the DELETE rolled back with the journal insert — the
    // row still stands, the journal still empty. No tails.
    assert_eq!(stored_exclusions(&database).len(), 1, "the row survived");
    assert_eq!(
        journal_entries(&database).len(),
        0,
        "no entry claimed a removal"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_exclusion_commands_are_registered_with_the_specta_builder() {
    // The §7.10 Projects-module names (D-009's fixed registry),
    // registered exactly once each (the D-034 wiring-pin rationale) —
    // the bindings carry `exclusionsList`/`exclusionRemove` to the
    // frontend through them.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    for name in ["exclusions_list", "exclusion_remove"] {
        assert_eq!(
            lib.matches(&format!("commands::{name}")).count(),
            1,
            "lib.rs must register the `{name}` command exactly once (§7.10, D-009)"
        );
    }
}

// ---------------------------------------------------------------------------
// `state://project-availability` (T-079, §7.10 events, D-09/DB-032, D-084)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the availability service serves
/// (the `projects_app` shape) with the availability state managed and
/// the event mounted — the registration `lib.rs`'s setup performs for
/// `tauri::Wry`, pinned here for the mock runtime the emit/listen
/// round trip needs (the specta builder is runtime-generic; the
/// `EventRegistry` mount is what makes `emit` resolve the spec's wire
/// name instead of panicking on a lookup).
fn availability_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    availability_app_with_budget(crate::availability::PROBE_BUDGET)
}

/// The budget-parameterized shape the T-606 hung-mount battery uses
/// (the D-156 knob: a 150 ms window makes the expiry arm reachable
/// without ten real seconds — every healthy probe answers in
/// microseconds, so the small budget never false-trips); every other
/// availability test keeps the production budget through
/// [`availability_app`].
fn availability_app_with_budget(
    probe_budget: std::time::Duration,
) -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(crate::availability::AvailabilityState::with_probe_budget(
        probe_budget,
    ));
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::availability::ProjectAvailabilityEvent
        ])
        .mount_events(&app);
    (temp, app)
}

/// Subscribes the typed listener the frontend's generated
/// `events.stateProjectAvailability` mirrors, returning the receiver
/// every emitted payload lands on. Delivery to Rust listeners is
/// synchronous inside `emit`, so once a recheck call has returned, the
/// receiver already holds everything that pass emitted — the
/// `try_recv`/timeout-free assertions below are deterministic.
fn listen_availability(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> std::sync::mpsc::Receiver<crate::availability::ProjectAvailabilityEvent> {
    let (sender, receiver) = std::sync::mpsc::channel();
    tauri_specta::Event::listen(app, move |event| {
        let _ = sender.send(event.payload);
    });
    receiver
}

/// One expected diff entry, the typed payload's own shape — spelled
/// out per test, never computed from the code under test.
fn expected_change(
    project_id: &str,
    available: bool,
    reason: Option<&str>,
) -> crate::availability::ProjectAvailabilityChange {
    crate::availability::ProjectAvailabilityChange {
        project_id: project_id.to_owned(),
        available,
        unavailable_reason: reason.map(str::to_owned),
    }
}

#[test]
fn moving_a_project_folder_marks_it_unavailable_and_emits_the_change() {
    // The card's acceptance criterion (D-09): a registered project
    // with a real folder stays in the list when the folder moves —
    // the recheck marks it unavailable, the event carries exactly
    // that change, and moving the folder back marks it available
    // again. Also pins the diff-only contract around it: the first
    // healthy probe emits NOTHING (the baseline rule — a healthy
    // startup has nothing to tell the UI) and an unchanged recheck is
    // silent. This direct `recheck_and_emit` await is also the sync
    // pipeline's entry (§9.4/T-118: `sync_run` calls it as DB-032's
    // before-sync checkpoint).
    let (temp, app) = availability_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let folder = repo_dir(temp.path(), "alpha");
    let project_id = seed_project(
        &database,
        folder.display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let events = listen_availability(&app);

    // First probe: healthy — no change against the implicit baseline,
    // nothing on the wire.
    let first = tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect("the first recheck must succeed");
    assert_eq!(first, Vec::new(), "a healthy first probe is no change");
    assert!(
        events.try_recv().is_err(),
        "no event may be emitted for an empty diff"
    );

    // The folder moves away — the D-09 case.
    let moved = temp.path().join("alpha-moved");
    std::fs::rename(&folder, &moved).expect("moving the fixture folder must work");
    let second =
        tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
            .expect("the recheck after the move must succeed");
    assert_eq!(
        second,
        vec![expected_change(&project_id, false, Some("missing"))],
        "the moved folder marks the project unavailable"
    );
    assert_eq!(
        events.try_recv().expect("the change must be emitted"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, false, Some("missing"))],
        },
        "the event carries exactly the diff"
    );

    // Unchanged world: the repeat recheck is silent (idempotence —
    // what makes rechecking on every focus safe).
    let third = tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect("the unchanged recheck must succeed");
    assert_eq!(third, Vec::new());
    assert!(
        events.try_recv().is_err(),
        "an unchanged diff emits nothing"
    );

    // The folder returns: available again — the marking must clear,
    // so the recovery direction is a change too.
    std::fs::rename(&moved, &folder).expect("moving the fixture folder back must work");
    let fourth =
        tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
            .expect("the recheck after the restore must succeed");
    assert_eq!(
        fourth,
        vec![expected_change(&project_id, true, None)],
        "the returned folder marks the project available again"
    );
    assert_eq!(
        events.try_recv().expect("the recovery must be emitted"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, true, None)],
        },
        "the event carries the recovery"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_missing_folder_on_the_first_probe_is_emitted_immediately() {
    // The other half of the baseline rule: a project FIRST probed
    // while its folder is already gone (a drive that was unplugged
    // before the launch) is a change at startup — D-09's marking must
    // not wait for a second pass.
    let (temp, app) = availability_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    // Seeded without ever creating the folder — a `.git` fixture that
    // does not exist.
    let project_id = seed_project(
        &database,
        temp.path().join("gone").display().to_string(),
        "/gone",
        "Gone",
        "GONE",
        "blue",
    );
    let events = listen_availability(&app);

    // The startup pass, awaited by its join handle for determinism
    // (production drops the handle — the task runs on).
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("the startup pass must not fail");
    assert_eq!(
        events
            .try_recv()
            .expect("the first missing verdict is news"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, false, Some("missing"))],
        },
        "a first probe finding the folder gone marks the project at startup"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_focus_gain_triggers_the_recheck_and_other_window_events_do_not() {
    // DB-032's window check point through the `on_window_event` seam:
    // `Focused(true)` (which is also how a window's opening is
    // delivered) runs the recheck; losing focus and unrelated events
    // do not. The reaction is asserted on the seam's own outcome, and
    // the spawned pass is awaited through the handle the `Recheck`
    // arm carries — deterministic, no sleeps.
    let (temp, app) = availability_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let folder = repo_dir(temp.path(), "beta");
    let project_id = seed_project(
        &database,
        folder.display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let events = listen_availability(&app);
    // Baseline the cache, so the later move is the one observable
    // change (the startup pass's job in production — done through the
    // service entry here because this test pins the window seam, not
    // the startup spawn).
    tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect("the baseline recheck must succeed");
    assert!(events.try_recv().is_err());

    // The folder moves; a focus gain must pick it up.
    std::fs::rename(&folder, temp.path().join("beta-moved"))
        .expect("moving the fixture folder must work");
    let reaction =
        crate::availability::on_window_event(app.handle(), &tauri::WindowEvent::Focused(true));
    match reaction {
        crate::availability::WindowEventReaction::Recheck(pass) => {
            tauri::async_runtime::block_on(pass).expect("the focus-triggered pass must not fail");
        }
        other => panic!("a focus gain must recheck, got {other:?}"),
    }
    assert_eq!(
        events
            .try_recv()
            .expect("the focus recheck must emit the move"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, false, Some("missing"))],
        }
    );

    // The folder returns BEFORE the ignored events are driven: the
    // cache still says `missing` while the world is available again,
    // so any spurious recheck WOULD have a diff to emit — which is
    // what makes the silence below meaningful (round-2 review P3-1:
    // with the folder still moved, a recheck of an already-recorded
    // `missing` verdict is silent by construction and proves nothing).
    std::fs::rename(temp.path().join("beta-moved"), &folder)
        .expect("moving the fixture folder back must work");
    // Losing focus and an unrelated event are ignored — and emit
    // nothing.
    assert!(matches!(
        crate::availability::on_window_event(app.handle(), &tauri::WindowEvent::Focused(false)),
        crate::availability::WindowEventReaction::Ignored
    ));
    assert!(matches!(
        crate::availability::on_window_event(
            app.handle(),
            &tauri::WindowEvent::Resized(Default::default())
        ),
        crate::availability::WindowEventReaction::Ignored
    ));
    assert!(
        events.try_recv().is_err(),
        "an ignored window event must not recheck — a diff is pending, so a spurious pass would emit"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_recheck_reaction_carries_no_join_handle_in_production() {
    // D-551 reading 5: `WindowEventReaction::Recheck` carried a join
    // handle production never reads — test plumbing riding the
    // production enum. The payload type is the join handle only under
    // `cfg(test)`; the production build aliases it to the unit type.
    // Pinned on the source: a test-world build of the enum cannot
    // assert its own production shape (the D-034 source-pin
    // rationale, the registered-triggers test's house).
    let source = crate::config_tests::strip_comments(include_str!("availability.rs"));
    assert!(
        source.contains("#[cfg(not(test))]"),
        "the `Recheck` payload must be cfg-gated: the production enum \
         must not carry the IPC tests' join handle unconditionally"
    );
    assert!(
        source.contains("type RecheckPass = ();"),
        "the production `RecheckPass` alias must be the unit type"
    );
}

#[test]
fn an_in_flight_recheck_coalesces_a_second_spawn() {
    // The focus-storm guard, end to end over the real service: a pass
    // is held mid-run (parked on the one database connection, which
    // `Db::run` serializes — the gate below holds it), and while that
    // pass is genuinely in flight a second spawn must coalesce — no
    // probes, no event. Releasing the gate lets the parked pass finish
    // and emit. This is the round-1 review P1-1 regression test: the
    // first cut released the slot before the pass started, which the
    // in-flight observation below would have caught (`is_taken`
    // staying false while the pass is parked).
    let (temp, app) = availability_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    // The project's folder was never created: any real recheck has a
    // diff to emit.
    let project_id = seed_project(
        &database,
        temp.path().join("ghost").display().to_string(),
        "/ghost",
        "Ghost",
        "GHO",
        "amber",
    );
    let events = listen_availability(&app);
    let slot = app
        .state::<crate::availability::AvailabilityState>()
        .inner()
        .running
        .clone();

    // The gate: a `Db::run` operation that holds the connection and
    // parks until the test releases it. It signals once it is inside
    // the transaction, so "the gate is held" is deterministic.
    let (release_gate_tx, release_gate_rx) = std::sync::mpsc::channel::<()>();
    let (gate_held_tx, gate_held_rx) = std::sync::mpsc::channel::<()>();
    let gate_database = database.clone();
    let gate = tauri::async_runtime::spawn(async move {
        gate_database
            .run(move |_transaction| {
                gate_held_tx.send(()).expect("the test waits for the gate");
                release_gate_rx
                    .recv()
                    .expect("the test releases the gate before teardown");
                Ok(())
            })
            .await
    });
    gate_held_rx
        .recv_timeout(std::time::Duration::from_secs(10))
        .expect("the gate must reach its transaction");

    // The first pass: parks inside its own `Db::run` (the connection
    // is taken), holding the in-flight slot across that await. The
    // bounded wait observes the pass mid-run — the observable the
    // broken slot could not provide.
    let pass = crate::availability::spawn_recheck(app.handle().clone());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while !slot.is_taken() {
        assert!(
            std::time::Instant::now() < deadline,
            "the spawned pass must take the in-flight slot (it is parked on the gated database)"
        );
        std::thread::sleep(std::time::Duration::from_millis(1));
    }

    // A second spawn while the first is in flight: coalesced — it
    // returns without probing, and nothing is emitted yet (the parked
    // pass has not even read the project list).
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("a coalesced spawn must not fail");
    assert!(
        events.try_recv().is_err(),
        "a coalesced spawn must not probe or emit"
    );

    // Releasing the gate lets the parked pass run to completion: the
    // diff is emitted, and the slot frees with the pass. The sender is
    // kept alive until after the pass: a dropped sender would fail the
    // gate's `recv` instead of releasing it.
    release_gate_tx
        .send(())
        .expect("the gate receiver waits for this release");
    // Two layers to unwrap: the join (the task ran) and the gated
    // operation's own `Db::run` result (the transaction committed).
    tauri::async_runtime::block_on(gate)
        .expect("the gate task must join")
        .expect("the gated operation must commit");
    tauri::async_runtime::block_on(pass).expect("the parked pass must finish cleanly");
    assert_eq!(
        events
            .try_recv()
            .expect("the in-flight pass emits its diff"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, false, Some("missing"))],
        }
    );
    assert!(!slot.is_taken(), "the slot frees when the pass finishes");

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn an_externally_held_slot_coalesces_a_spawn_and_the_next_one_runs() {
    // The slot held from outside (the documented `pub(crate)` seam) —
    // the same skip behavior for a caller that cannot drive the
    // database gate, plus the self-healing half: the moment the slot
    // frees, the next spawn runs.
    let (temp, app) = availability_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    // The project's folder was never created: any real recheck has a
    // diff to emit.
    let project_id = seed_project(
        &database,
        temp.path().join("ghost").display().to_string(),
        "/ghost",
        "Ghost",
        "GHO",
        "amber",
    );
    let events = listen_availability(&app);
    let held = app
        .state::<crate::availability::AvailabilityState>()
        .inner()
        .running
        .clone()
        .try_take()
        .expect("the slot must be free before any recheck");

    // The spawned pass finds the slot taken and returns silently.
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("a coalesced spawn must not fail");
    assert!(
        events.try_recv().is_err(),
        "a coalesced spawn must not probe or emit"
    );

    // Freed, the next spawn does the work — the FULL payload, not just
    // "some event" (round-2 review P3-4: the pending diff is exactly
    // the one first-probe change).
    drop(held);
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("the pass after the slot freed must not fail");
    assert_eq!(
        events
            .try_recv()
            .expect("the pass after the slot freed emits the pending diff"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&project_id, false, Some("missing"))],
        }
    );
    assert!(
        events.try_recv().is_err(),
        "exactly one pass ran, so exactly one event"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn an_empty_active_project_list_emits_nothing() {
    // The empty-world answer: no active projects means no probes, no
    // diff, no event — the recheck succeeds (an empty database is a
    // healthy state, not an error).
    let (temp, app) = availability_app();
    let events = listen_availability(&app);

    let changes =
        tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
            .expect("the empty-list recheck must succeed");
    assert_eq!(changes, Vec::new());
    assert!(events.try_recv().is_err());

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_recheck_without_a_database_answers_the_honest_no_database_error() {
    // Recovery mode (the T-024 state): no `Db` managed. The recheck
    // answers the same honest `NoDatabase` fallback every database
    // command does — not a panic, not a pretend-empty diff — and
    // emits nothing; the fire-and-forget spawn takes the same error
    // through its logging edge without failing its own task.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::availability::AvailabilityState::new());
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::availability::ProjectAvailabilityEvent
        ])
        .mount_events(&app);
    let events = listen_availability(&app);

    let error = tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect_err("the no-database state must fail honestly");
    assert_eq!(error.code.as_str(), "E_DB_LOCKED");
    assert_eq!(error.message_key, "errors.db_locked");
    assert_eq!(
        error.details.map(|details| details.os_kind),
        Some(Some("NoDatabase".to_owned())),
        "the diagnostic names the missing state"
    );
    assert!(events.try_recv().is_err());

    // The spawned trigger survives the same state (its failure goes
    // to the log facade, not the task's own result).
    tauri::async_runtime::block_on(crate::availability::spawn_recheck(app.handle().clone()))
        .expect("the spawned pass must complete even without a database");
    assert!(events.try_recv().is_err());

    // Windows teardown rule: no `Db` is managed here; the temp root
    // still closes last.
    drop(app);
    drop(temp);
}

#[test]
fn the_project_availability_event_and_its_triggers_are_registered_with_the_specta_builder() {
    // The §7.10 event plus DB-032's two wired check points, each
    // registered exactly once (the D-034 wiring-pin rationale — the
    // round-1 review P2-1 gap): without these pins, dropping the
    // event registration or either trigger call site would leave
    // `export_bindings_are_up_to_date` green (it silently rewrites the
    // committed bindings without the event) and every seam test green
    // (they drive the seams, not `lib.rs`'s call sites), while the
    // startup and window check points silently disappear.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("availability::ProjectAvailabilityEvent")
            .count(),
        1,
        "lib.rs must register the `state://project-availability` event exactly once (§7.10)"
    );
    assert_eq!(
        lib.matches("availability::spawn_recheck").count(),
        1,
        "lib.rs must wire DB-032's startup check point exactly once"
    );
    assert_eq!(
        lib.matches("availability::on_window_event").count(),
        1,
        "lib.rs must wire DB-032's window check point exactly once"
    );
}

/// Waits until the project's probe from an earlier pass has finished
/// (its blocking closure returned or unwound) — the marker's recovery
/// rendezvous: dropping a `probe_park` guard wakes the closure, and
/// this wait makes the NEXT pass's re-probe deterministic (the
/// battery pins the recovery verdict, not a wake race). The
/// `wait_for_availability_slot` shape: bounded polling of a
/// production observable, a deadline the honest world never nears.
fn wait_for_probe_finished(app: &tauri::App<tauri::test::MockRuntime>, project_id: &str) {
    let state = app.state::<crate::availability::AvailabilityState>();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while state.probe_unfinished(project_id) {
        assert!(
            std::time::Instant::now() < deadline,
            "the parked probe must finish once its park is released — the marker \
             never cleared (the round-1 P1-1 fix's self-heal regressed)"
        );
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}

#[test]
fn a_hung_probe_does_not_silence_the_other_projects() {
    // T-606's acceptance criterion (the audit's 2026-12-10 part-5
    // P2): a pass hung on one dead mount held the in-flight slot
    // forever — the guard drops only when the pass RETURNS, and a
    // hang is not a crash — so every later focus recheck coalesced
    // into the dead pass and `state://project-availability` went
    // silent for EVERY project. Now every project's probe runs on
    // its own task under the per-project budget: the hung projects
    // degrade to the timeout verdict (their own event, their own
    // reason), the pass completes, and LATER passes answer the other
    // projects' changes — the hung ones still hung (carried, not
    // re-probed: the round-1 P1-1 dedup). The park is the honest
    // hung-mount shape at the probe seam (a portable stuck stat is
    // not constructible — D-156/D-575's boundary; the blocking
    // closure parks BEFORE the D-084 calls), and every drive is
    // bounded by the outer DEGRADE_CEILING so a regression fails BY
    // NAME, not by hanging the suite. This battery drives the DIRECT
    // entry (`recheck_and_emit`, the sync pipeline's DB-032 shape)
    // because the thread-local warn capture needs the future polled
    // on the calling thread; the SPAWNED pass's own slot narrative
    // (a focus pass parked while holding the slot, yet returning and
    // freeing it) is the twin test below.
    let (temp, app) = availability_app_with_budget(HUNG_WORLD_BUDGET);
    let database = app.state::<crate::db::Db>().inner().clone();
    // alpha, gamma, delta: the projects whose folders "sit on the
    // dead mount" — real repo folders, parked through the probe_park
    // seam. Three of them: the warn's count and the pass's wall time
    // both discriminate (below) what one parked project cannot.
    let alpha_folder = repo_dir(temp.path(), "alpha");
    let alpha_id = seed_project(
        &database,
        alpha_folder.display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    // beta: the healthy project whose changes must keep flowing.
    let beta_folder = repo_dir(temp.path(), "beta");
    let beta_id = seed_project(
        &database,
        beta_folder.display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let gamma_folder = repo_dir(temp.path(), "gamma");
    let gamma_id = seed_project(
        &database,
        gamma_folder.display().to_string(),
        "/gamma",
        "Gamma",
        "GAM",
        "blue",
    );
    let delta_folder = repo_dir(temp.path(), "delta");
    let delta_id = seed_project(
        &database,
        delta_folder.display().to_string(),
        "/delta",
        "Delta",
        "DEL",
        "amber",
    );
    let events = listen_availability(&app);

    // Baseline: the healthy world under the small budget — all four
    // probes answer, no change, no event, and the facade stays
    // SILENT (the D-575 F6 discipline: an unconditional or premature
    // degrade line reddens the empty-capture assert).
    let healthy_capture = WarnCapture::new();
    let healthy_subscriber = warn_capture_subscriber(&healthy_capture);
    tracing::subscriber::with_default(healthy_subscriber, || {
        let baseline = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::availability::recheck_and_emit(app.handle()),
            )
            .await
        })
        .expect("the healthy recheck must answer within the ceiling, not hang")
        .expect("the baseline recheck must succeed");
        assert_eq!(baseline, Vec::new(), "a healthy first probe is no change");
    });
    assert!(
        events.try_recv().is_err(),
        "the healthy baseline emits nothing"
    );
    let healthy_log = healthy_capture.text();
    assert!(
        healthy_log.is_empty(),
        "a pass whose every probe answered logs nothing, got: {healthy_log}"
    );

    // The mount dies (three probes will park and never answer) and
    // beta's folder moves away: the parked projects have the timeout
    // verdict coming, beta a pending `missing` diff.
    let alpha_park = crate::availability::probe_park::park(alpha_folder.clone());
    let gamma_park = crate::availability::probe_park::park(gamma_folder.clone());
    let delta_park = crate::availability::probe_park::park(delta_folder.clone());
    std::fs::rename(&beta_folder, temp.path().join("beta-moved"))
        .expect("moving beta's fixture folder must work");

    // Pass 1 — the direct entry, driven under the capture so the
    // facade line is observed on the polling thread: the three
    // parked probes expire at the budget, beta is marked missing,
    // all four changes ride one event (probe order), and the pass
    // RETURNS — what the audit's world could not do. The elapsed
    // bound pins the CONCURRENCY the constant's doc rests on: three
    // hung probes answer in ≈ one budget, so the pass stays under
    // two — a sequential probe loop would sit at three.
    let degraded_capture = WarnCapture::new();
    let degraded_subscriber = warn_capture_subscriber(&degraded_capture);
    let degraded_started = std::time::Instant::now();
    tracing::subscriber::with_default(degraded_subscriber, || {
        let first = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::availability::recheck_and_emit(app.handle()),
            )
            .await
        })
        .expect(
            "the recheck over the hung probes must answer within the ceiling, not \
             hang — the probe budget regressed",
        )
        .expect("the recheck must succeed — an expired probe is a verdict, not a failure");
        assert_eq!(
            first,
            vec![
                expected_change(&alpha_id, false, Some("probe_timed_out")),
                expected_change(&beta_id, false, Some("missing")),
                expected_change(&gamma_id, false, Some("probe_timed_out")),
                expected_change(&delta_id, false, Some("probe_timed_out")),
            ],
            "the hung projects degrade to the timeout verdict, the healthy one \
             keeps its own, in probe order"
        );
    });
    assert!(
        degraded_started.elapsed() < HUNG_WORLD_BUDGET * 2,
        "three hung probes must answer in about one budget (concurrent tasks), \
         not three (sequential): {} ms",
        degraded_started.elapsed().as_millis()
    );
    assert_eq!(
        events
            .try_recv()
            .expect("the degraded pass still emits its diff"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![
                expected_change(&alpha_id, false, Some("probe_timed_out")),
                expected_change(&beta_id, false, Some("missing")),
                expected_change(&gamma_id, false, Some("probe_timed_out")),
                expected_change(&delta_id, false, Some("probe_timed_out")),
            ],
        },
        "the event carries the timeout verdict like any other"
    );
    // The degrade's one line: WARN, the pass's expired count, the
    // injected budget — class-only (numbers, no ids, no paths), one
    // line per pass (the pass is the episode).
    let degraded_log = degraded_capture.text();
    assert!(
        degraded_log.contains(" WARN ")
            && degraded_log.contains("project-folder probes exceeded the budget")
            && degraded_log.contains("count=3")
            && degraded_log.contains("budget_ms=150"),
        "the expired probes warn once with the count and the budget, got: {degraded_log}"
    );
    assert_eq!(
        degraded_log.matches(" WARN ").count(),
        1,
        "one warn per pass — the pass is the episode, got: {degraded_log}"
    );

    // beta's folder returns while the three probes are STILL parked:
    // the next pass answers beta's recovery while the hung projects
    // are CARRIED (their earlier probes still parked, so no second
    // thread spawns for them — the round-1 P1-1 dedup), which is also
    // why this pass answers in far less than a budget: no timer is
    // armed for a carried verdict.
    std::fs::rename(temp.path().join("beta-moved"), &beta_folder)
        .expect("moving beta's fixture folder back must work");
    let carried_capture = WarnCapture::new();
    let carried_subscriber = warn_capture_subscriber(&carried_capture);
    let carried_started = std::time::Instant::now();
    tracing::subscriber::with_default(carried_subscriber, || {
        let second = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::availability::recheck_and_emit(app.handle()),
            )
            .await
        })
        .expect("the carried pass must answer within the ceiling, not hang")
        .expect("the carried pass must succeed");
        assert_eq!(
            second,
            vec![expected_change(&beta_id, true, None)],
            "the carried projects keep their recorded timeout verdicts (silent), \
             beta's recovery rides alone"
        );
    });
    assert!(
        carried_started.elapsed() < HUNG_WORLD_BUDGET,
        "a carried verdict arms no timer: the pass over three still-parked \
         projects must not wait a budget, took {} ms",
        carried_started.elapsed().as_millis()
    );
    assert_eq!(
        events
            .try_recv()
            .expect("the next pass answers the other project's change"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&beta_id, true, None)],
        },
        "the others keep receiving availability events while three probes stay hung"
    );
    let carried_log = carried_capture.text();
    assert!(
        carried_log.is_empty(),
        "a pass that only carries earlier expiries is not an expiry: no warn \
         line, got: {carried_log}"
    );

    // The recovery direction of the timeout verdict: alpha's "mount"
    // returns — the park releases, the parked closure finishes (the
    // marker's self-heal, awaited deterministically), and the FOCUS
    // pass (the audit's own trigger path, a real spawned recheck)
    // re-probes alpha for real: `probe_timed_out` → available is a
    // change, and the marking clears. gamma and delta stay parked and
    // silent.
    drop(alpha_park);
    wait_for_probe_finished(&app, &alpha_id);
    let reaction =
        crate::availability::on_window_event(app.handle(), &tauri::WindowEvent::Focused(true));
    match reaction {
        crate::availability::WindowEventReaction::Recheck(pass) => {
            tauri::async_runtime::block_on(async {
                tokio::time::timeout(DEGRADE_CEILING, pass).await
            })
            .expect("the focus recheck must answer within the ceiling, not hang")
            .expect("the focus-triggered pass must not fail");
        }
        other => panic!("a focus gain must recheck, got {other:?}"),
    }
    assert_eq!(
        events
            .try_recv()
            .expect("the recovered project's marking must clear"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&alpha_id, true, None)],
        },
        "the timeout verdict's recovery direction: a mount that answers again \
         is a change, through the real focus trigger"
    );
    assert!(
        events.try_recv().is_err(),
        "no further event — the still-hung projects are silent on the repeat"
    );

    // Teardown: release the remaining parks (waking the parked probe
    // threads so none leaks past the test), then the Windows rule —
    // the managed `Db` closes first.
    drop(gamma_park);
    drop(delta_park);
    drop(app);
    drop(temp);
}

#[test]
fn a_spawned_pass_with_a_hung_probe_frees_the_slot_and_the_next_spawn_runs() {
    // Round-1 review P2-1: the audit's exact shape is a SPAWNED pass
    // (the startup/focus path) parked on a dead mount WHILE HOLDING
    // the in-flight slot — pre-T-606 it never returned, so every
    // later spawn coalesced into it and the event flow died. The
    // battery above pins the pass's bound through the direct entry
    // (which takes no slot); this twin pins the slot itself: the
    // spawned pass is observed HOLDING the slot mid-probe (the
    // audit's stuck state), still RETURNS within its budget (the
    // guard's `Drop` lands — the slot frees), and the NEXT spawn
    // RUNS, emitting the other project's recovery — exactly what a
    // slot stuck on a dead pass could not do. The 400 ms budget (not
    // the battery's 150 ms) widens the mid-hang window the slot-hold
    // poll reads — the gated-DB coalesce test's poll shape against a
    // 150 ms window would be flake-prone.
    let (temp, app) = availability_app_with_budget(std::time::Duration::from_millis(400));
    let database = app.state::<crate::db::Db>().inner().clone();
    let alpha_folder = repo_dir(temp.path(), "alpha");
    let alpha_id = seed_project(
        &database,
        alpha_folder.display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let beta_folder = repo_dir(temp.path(), "beta");
    let beta_id = seed_project(
        &database,
        beta_folder.display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let events = listen_availability(&app);
    let slot = app
        .state::<crate::availability::AvailabilityState>()
        .inner()
        .running
        .clone();

    // alpha's mount dies and beta's folder moves: the spawned pass
    // will hang on alpha's probe.
    let park = crate::availability::probe_park::park(alpha_folder.clone());
    std::fs::rename(&beta_folder, temp.path().join("beta-moved"))
        .expect("moving beta's fixture folder must work");

    // The spawned pass takes the slot, reads the list, and parks on
    // alpha's probe — observed holding the slot mid-hang (the
    // audit's stuck state, bounded polling with the deadline the
    // honest world never nears).
    let hung_pass = crate::availability::spawn_recheck(app.handle().clone());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while !slot.is_taken() {
        assert!(
            std::time::Instant::now() < deadline,
            "the spawned pass must take the in-flight slot before probing"
        );
        std::thread::sleep(std::time::Duration::from_millis(1));
    }

    // The pass still RETURNS — within its budget, not forever: the
    // pre-T-606 body would hang here and fail at the ceiling.
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(DEGRADE_CEILING, hung_pass).await
    })
    .expect(
        "the spawned pass over the hung probe must answer within the ceiling, \
         not hang — the probe budget regressed",
    )
    .expect("the spawned pass must not fail");
    assert!(
        !slot.is_taken(),
        "the hung pass's return freed the in-flight slot (the guard's Drop)"
    );
    assert_eq!(
        events
            .try_recv()
            .expect("the hung spawned pass still emits its diff"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![
                expected_change(&alpha_id, false, Some("probe_timed_out")),
                expected_change(&beta_id, false, Some("missing")),
            ],
        },
        "the spawned pass degrades the hung project and answers the healthy one"
    );

    // beta's folder returns; the next focus spawn must RUN — a slot
    // stuck on the dead pass would coalesce this spawn into silence
    // (no event at all). alpha is carried (its probe is still
    // parked): beta's recovery rides alone.
    std::fs::rename(temp.path().join("beta-moved"), &beta_folder)
        .expect("moving beta's fixture folder back must work");
    let reaction =
        crate::availability::on_window_event(app.handle(), &tauri::WindowEvent::Focused(true));
    match reaction {
        crate::availability::WindowEventReaction::Recheck(pass) => {
            tauri::async_runtime::block_on(async {
                tokio::time::timeout(DEGRADE_CEILING, pass).await
            })
            .expect("the next focus spawn must answer within the ceiling, not hang")
            .expect("the focus-triggered pass must not fail");
        }
        other => panic!("a focus gain must recheck, got {other:?}"),
    }
    assert_eq!(
        events
            .try_recv()
            .expect("the next spawn answers the other project's change"),
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![expected_change(&beta_id, true, None)],
        },
        "the slot freed by the hung pass's return lets the next spawn run — \
         the audit's silence did not return"
    );
    assert!(
        events.try_recv().is_err(),
        "no further event — the still-hung project is carried silently"
    );

    // Teardown: release the park, then the Windows rule — the
    // managed `Db` closes first.
    drop(park);
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// `projects_reorder` (T-080, §7.10 Projects module, §7.1 PRJ-019/020,
// DB-005, LOG-001…004, D-051, D-093)
// ---------------------------------------------------------------------------

/// A mock app with `projects_reorder` registered over a fresh database
/// — the `projects_app` shape plus the command under test.
fn reorder_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_reorder])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    // The SYS-005 gate state the healthy app manages at startup
    // (T-105) — the reorder under test must meet the real gate.
    app.manage(crate::sync::running::SyncRunning::new());
    (temp, app)
}

/// Invokes `projects_reorder` with the `orderedIds` wire value over the
/// app's `main` webview.
fn invoke_projects_reorder(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    ordered_ids: &[&str],
) -> Result<(), serde_json::Value> {
    let ids: Vec<String> = ordered_ids.iter().map(|id| (*id).to_owned()).collect();
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("projects_reorder", serde_json::json!({ "orderedIds": ids })),
    );
    match response {
        Ok(payload) => {
            // The success payload is the unit value; deserializing it
            // pins the wire shape (a `null` body, not something else).
            payload
                .deserialize::<()>()
                .expect("the success payload must deserialize into the unit");
            Ok(())
        }
        Err(error) => Err(error),
    }
}

/// Every project row in stored `sort_order`, as `(id, sort_order,
/// state)` triples — the assertions' window into the table (the
/// `stored_projects` shape, keeping the position and state the
/// reorder's semantics are about).
fn stored_order(database: &crate::db::Db) -> Vec<(String, i64, String)> {
    stored_projects(database)
        .into_iter()
        .map(|project| {
            (
                project.id,
                project.sort_order,
                project.state.as_str().to_owned(),
            )
        })
        .collect()
}

#[test]
fn projects_reorder_persists_the_new_column_order_across_a_database_reopen() {
    // T-080's acceptance criterion: "the order is saved right away"
    // (PRJ-019/020) and survives a restart — proven here at the layer
    // the restart acts on: the managed `Db` is DROPPED (its connection
    // closed), the same data root is opened again through `Db::open`,
    // and the stored `sort_order` still answers the new column order,
    // gapless (DB-005, D-093). The reorder's own journal entry is
    // asserted in the transaction test below.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let gamma = seed_project(
        &database,
        repo_dir(temp.path(), "gamma").display().to_string(),
        "/gamma",
        "Gamma",
        "GAM",
        "blue",
    );
    let alpha = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let beta = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );

    // Act: a full reversal — the drag's result the UI would send.
    invoke_projects_reorder(&webview, &[&beta, &gamma, &alpha])
        .expect("saving the new order must succeed");

    // The reopen: EVERY handle to the first connection closes first —
    // the webview and the test's own `Db` clone both hold the app (and
    // the clone holds the connection, D-037's `Arc<Mutex<…>>`), so
    // `drop(webview)`, `drop(database)` and `drop(app)` must all run
    // before the second open; then the same data root opens again and
    // the fresh connection reads what the command committed (the
    // `app_info` second-open shape).
    drop(webview);
    drop(database);
    drop(app);
    let reopened = crate::db::Db::open(temp.path())
        .expect("reopening the database after the reorder must work");
    assert_eq!(
        stored_order(&reopened)
            .iter()
            .map(|(id, _, state)| (id.as_str(), state.as_str()))
            .collect::<Vec<_>>(),
        [
            (beta.as_str(), "active"),
            (gamma.as_str(), "active"),
            (alpha.as_str(), "active"),
        ],
        "PRJ-019/020: the dragged order is the stored order after a reopen"
    );
    assert_eq!(
        stored_order(&reopened)
            .iter()
            .map(|(_, position, _)| *position)
            .collect::<Vec<_>>(),
        [1, 2, 3],
        "the renumbering stays gapless table-wide (DB-005)"
    );

    drop(reopened);
    drop(temp);
}

#[test]
fn projects_reorder_keeps_the_archived_rows_at_their_own_slots() {
    // The composition rule over the table-wide positions (D-093, §6.4):
    // the stored order [Alpha, Ar1, Beta, Ar2] — an archived row among
    // the actives and one at the tail — reorders its ACTIVE slots to
    // the UI's order while every archived row keeps exactly its own
    // `sort_order` (a column drag must not move the rows the matrix
    // does not render; archive/restore keep positions, and so does a
    // reorder of the columns).
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let alpha = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let archived_middle = seed_project(
        &database,
        repo_dir(temp.path(), "archived-middle")
            .display()
            .to_string(),
        "/archived-middle",
        "Archived Middle",
        "ARM",
        "blue",
    );
    let beta = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let archived_tail = seed_project(
        &database,
        repo_dir(temp.path(), "archived-tail").display().to_string(),
        "/archived-tail",
        "Archived Tail",
        "ART",
        "violet",
    );
    archive_project(&database, archived_middle.clone());
    archive_project(&database, archived_tail.clone());

    // Act: the UI drags Beta's column before Alpha's.
    invoke_projects_reorder(&webview, &[&beta, &alpha])
        .expect("reordering around the archived rows must succeed");

    // Assert: the actives swapped into the active slots 1 and 3; the
    // archived rows still own the slots they had (2 and 4) — the
    // full-table renumbering wrote around them.
    assert_eq!(
        stored_order(&database)
            .iter()
            .map(|(id, position, state)| (id.as_str(), *position, state.as_str()))
            .collect::<Vec<_>>(),
        [
            (beta.as_str(), 1, "active"),
            (archived_middle.as_str(), 2, "archived"),
            (alpha.as_str(), 3, "active"),
            (archived_tail.as_str(), 4, "archived"),
        ]
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_reorder_renumbers_and_journals_in_one_transaction() {
    // LOG-001…004 ("changing projects", D-051): exactly one
    // `project.changed` entry inside the operation's own transaction —
    // info/user/ok, the count of moved positions in the Bulk detail,
    // and no entity or project id (the reorder is one fact about many
    // projects at once; the Activity window's project filter must not
    // mis-attribute it).
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let a = seed_project(
        &database,
        repo_dir(temp.path(), "a").display().to_string(),
        "/a",
        "A",
        "A",
        "red",
    );
    let b = seed_project(
        &database,
        repo_dir(temp.path(), "b").display().to_string(),
        "/b",
        "B",
        "B",
        "blue",
    );

    invoke_projects_reorder(&webview, &[&b, &a]).expect("the reorder must succeed");

    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 1, "one reorder, one entry");
    assert_eq!(journal[0].action.as_str(), "project.changed");
    assert_eq!(journal[0].level.as_str(), "info");
    assert_eq!(journal[0].visibility.as_str(), "user");
    assert_eq!(journal[0].result.as_str(), "ok");
    assert_eq!(journal[0].entity, None, "no single project owns the change");
    assert_eq!(journal[0].project_id, None);
    assert_eq!(
        journal[0].details,
        Some(serde_json::json!({ "changed": 2 })),
        "the Bulk detail carries how many positions moved"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_failed_projects_reorder_rolls_back_the_renumbering_with_its_journal_entry() {
    // D-051's in-transaction semantics, proven through the real
    // command (the settings/exclusion rollback shape): the journal
    // entry shares the operation's transaction, so a failure AFTER the
    // renumbering succeeded rolls both back — the stored order stands
    // and the journal claims nothing. The failure is staged
    // deterministically inside the database: a trigger that rejects
    // every journal insert (RAISE(ABORT) → SQLITE_CONSTRAINT → the
    // shared base classifier's E_VALIDATION with the SQLite facts in
    // details).
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let a = seed_project(
        &database,
        repo_dir(temp.path(), "a").display().to_string(),
        "/a",
        "A",
        "A",
        "red",
    );
    let b = seed_project(
        &database,
        repo_dir(temp.path(), "b").display().to_string(),
        "/b",
        "B",
        "B",
        "blue",
    );
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "CREATE TRIGGER reject_every_journal_entry BEFORE INSERT ON action_log
             BEGIN SELECT RAISE(ABORT, 'test: reject'); END;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("staging the trigger must work");

    let error = invoke_projects_reorder(&webview, &[&b, &a])
        .expect_err("the staged abort must fail the reorder");
    assert_eq!(
        error["code"],
        serde_json::json!("E_VALIDATION"),
        "the constraint abort maps through the base classifier: {error}"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ConstraintViolation"),
        "the SQLite facts travel in details: {error}"
    );

    // Assert: the renumbering rolled back with the journal insert —
    // the stored order and the journal are exactly what they were.
    assert_eq!(
        stored_order(&database)
            .iter()
            .map(|(id, _, _)| id.as_str())
            .collect::<Vec<_>>(),
        [a.as_str(), b.as_str()],
        "the table kept its order"
    );
    assert_eq!(
        journal_entries(&database).len(),
        0,
        "no entry claimed a reorder"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn resending_the_current_order_is_a_verified_noop_that_writes_nothing() {
    // The replayed-drag rule (make-operations-idempotent): a list that
    // composes to the stored order is a no-op — nothing renumbered,
    // nothing journaled. Re-sending the same NEW order after a real
    // reorder is the same rule one step later: the second call changes
    // zero positions and adds no journal entry.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let a = seed_project(
        &database,
        repo_dir(temp.path(), "a").display().to_string(),
        "/a",
        "A",
        "A",
        "red",
    );
    let b = seed_project(
        &database,
        repo_dir(temp.path(), "b").display().to_string(),
        "/b",
        "B",
        "B",
        "blue",
    );

    // The current order, re-sent: a no-op with zero journal entries.
    invoke_projects_reorder(&webview, &[&a, &b])
        .expect("re-sending the current order must succeed");
    assert_eq!(journal_entries(&database).len(), 0, "nothing changed");

    // A real reorder, then its replay: one journal entry in total.
    invoke_projects_reorder(&webview, &[&b, &a]).expect("the reorder must succeed");
    invoke_projects_reorder(&webview, &[&b, &a]).expect("replaying the same order must succeed");
    assert_eq!(
        journal_entries(&database).len(),
        1,
        "the replay wrote nothing new"
    );
    assert_eq!(
        stored_order(&database)
            .iter()
            .map(|(id, _, _)| id.as_str())
            .collect::<Vec<_>>(),
        [b.as_str(), a.as_str()]
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn every_reorder_refusal_form_leaves_the_table_and_the_journal_untouched() {
    // The three D-093 mismatch forms at the command's active-set
    // boundary — an unknown id, an archived id (the stale-screen
    // shape), a missing active (the empty list against a non-empty
    // matrix), a repeated id — each answered with the typed
    // `E_VALIDATION` envelope naming all three counts, with the whole
    // operation rejected before the first write: the stored order and
    // the journal are provably unchanged.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let alpha = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let beta = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let archived = seed_project(
        &database,
        repo_dir(temp.path(), "archived").display().to_string(),
        "/archived",
        "Archived",
        "ARC",
        "blue",
    );
    archive_project(&database, archived.clone());
    let ghost = "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f";

    // An unknown id: reported as not-an-active-project, with the
    // actives it displaced counted as missing.
    let error = invoke_projects_reorder(&webview, &[&alpha, ghost])
        .expect_err("an unknown id must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"), "{error}");
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(
        error["params"],
        serde_json::json!({
            "field": "ordered_ids",
            "value": ghost,
            "reason": "the list must name every active project exactly once: \
                       1 not an active project, 1 missing, 0 repeated",
        })
    );

    // An archived id: the same not-an-active-project bucket (a stale
    // screen's column list).
    let error = invoke_projects_reorder(&webview, &[&alpha, &archived])
        .expect_err("an archived id must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["value"],
        serde_json::json!(archived),
        "the offending caller id is echoed"
    );
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!(
            "the list must name every active project exactly once: \
             1 not an active project, 1 missing, 0 repeated"
        )
    );

    // The pure unknown form (the round-1 review gap): every active
    // named exactly once PLUS one archived id — the exact stale-screen
    // shape, with nothing missing. The composition must not run.
    let error = invoke_projects_reorder(&webview, &[&alpha, &beta, &archived])
        .expect_err("an archived id alongside a complete active set must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!(
            "the list must name every active project exactly once: \
             1 not an active project, 0 missing, 0 repeated"
        ),
        "the complete active set makes the refusal pure-unknown: {error}"
    );

    // The empty list against the non-empty active matrix: the pure
    // missing form.
    let error = invoke_projects_reorder(&webview, &[]).expect_err("an empty list must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!(
            "the list must name every active project exactly once: \
             0 not an active project, 2 missing, 0 repeated"
        )
    );

    // An over-long unknown id: the per-id echo is the shared
    // bounded_echo (T-632, D-627 W5) — first 64 code points with
    // the cut NAMED, never the old silent chars().take(64).
    let long_ghost = "x".repeat(100);
    let error = invoke_projects_reorder(&webview, &[&alpha, &long_ghost])
        .expect_err("an over-long unknown id must be rejected");
    assert_eq!(
        error["params"]["value"],
        serde_json::json!(format!("{} (+36 more code points)", "x".repeat(64))),
        "the echo names its cut (the bounded_echo spelling)"
    );

    // A repeated id: counted on its own.
    let error = invoke_projects_reorder(&webview, &[&alpha, &beta, &beta])
        .expect_err("a repeated id must be rejected");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(
        error["params"]["reason"],
        serde_json::json!(
            "the list must name every active project exactly once: \
             0 not an active project, 0 missing, 1 repeated"
        )
    );

    // Every refusal left the table and the journal exactly as they
    // were: the creation order Alpha(1), Beta(2), Archived(3), with
    // the archived row's position untouched (§6.4).
    assert_eq!(
        stored_order(&database)
            .iter()
            .map(|(id, position, state)| (id.as_str(), *position, state.as_str()))
            .collect::<Vec<_>>(),
        [
            (alpha.as_str(), 1, "active"),
            (beta.as_str(), 2, "active"),
            (archived.as_str(), 3, "archived"),
        ]
    );
    assert_eq!(journal_entries(&database).len(), 0, "nothing was journaled");

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn an_empty_matrix_and_a_single_column_are_noops() {
    // The boundaries: a fresh database's empty active set accepts its
    // empty order as a no-op (the drag surface has no columns), and a
    // single active project has no other position to take — both
    // succeed with nothing written and nothing journaled.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    invoke_projects_reorder(&webview, &[]).expect("the empty matrix accepts its empty order");
    assert_eq!(journal_entries(&database).len(), 0);

    let only = seed_project(
        &database,
        repo_dir(temp.path(), "only").display().to_string(),
        "/only",
        "Only",
        "ONLY",
        "red",
    );
    invoke_projects_reorder(&webview, &[&only]).expect("the single column is its own order");
    assert_eq!(
        stored_order(&database)
            .iter()
            .map(|(id, position, _)| (id.as_str(), *position))
            .collect::<Vec<_>>(),
        [(only.as_str(), 1)]
    );
    assert_eq!(journal_entries(&database).len(), 0);

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn a_corrupt_projects_cell_fails_the_reorder_with_the_fallback_envelope() {
    // The corrupt-cells wire contract on the reorder's own read: the
    // composition reads the whole table (`list(All)` — D-093), so a
    // stored vocabulary cell outside its CHECK vocabulary fails the
    // command with the recorded D-037 fallback and the
    // `ProjectsCorrupt` diagnostic — never `E_VALIDATION` (corruption
    // is not the caller's input) and never a raw cell on any SEC-008
    // surface. Written through the `ignore_check_constraints` seam.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let a = seed_project(
        &database,
        repo_dir(temp.path(), "a").display().to_string(),
        "/a",
        "A",
        "A",
        "red",
    );
    let b = seed_project(
        &database,
        repo_dir(temp.path(), "b").display().to_string(),
        "/b",
        "B",
        "B",
        "blue",
    );
    tauri::async_runtime::block_on(database.run(|tx| {
        tx.execute_batch(
            "PRAGMA ignore_check_constraints = 1;\n\
             UPDATE projects SET state = 'bogus';\n\
             PRAGMA ignore_check_constraints = 0;",
        )
        .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(())
    }))
    .expect("tampering the state cell through the executor must work");

    let error = invoke_projects_reorder(&webview, &[&b, &a])
        .expect_err("a corrupt cell must fail the reorder");

    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(
        error["params"],
        serde_json::json!({}),
        "no raw cell travels"
    );
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("ProjectsCorrupt")
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("a stored state cell is outside its vocabulary"),
        "the diagnostic names the column and class only"
    );
    // The renumbering never ran: the raw table keeps its creation
    // order (read as raw cells — the repository read now fails on the
    // tampered state).
    let positions: Vec<(String, i64)> = tauri::async_runtime::block_on(database.run(|tx| {
        let mut statement = tx
            .prepare("SELECT id, sort_order FROM projects ORDER BY sort_order")
            .map_err(crate::db::sqlite_error_to_app_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })
            .map_err(crate::db::sqlite_error_to_app_error)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the raw positions must work");
    assert_eq!(
        positions
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>(),
        [a.as_str(), b.as_str()],
        "the table was not renumbered"
    );

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_reorder_answers_honestly_without_a_database() {
    // The `projects_list` rule: recovery mode never pretends a write
    // succeeded — the honest `NoDatabase` fallback, nothing written
    // anywhere (there is no database to write to).
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_reorder])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    // The SYS-005 gate state recovery mode also manages (T-105): the
    // honest `NoDatabase` answer below must come from `managed_db`,
    // not from the gate's missing-state fallback.
    app.manage(crate::sync::running::SyncRunning::new());
    let error = invoke_projects_reorder(
        &main_webview(&app),
        &["0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f"],
    )
    .expect_err("the no-database state must fail honestly");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(error["message_key"], serde_json::json!("errors.db_locked"));
    assert_eq!(error["details"]["os_kind"], serde_json::json!("NoDatabase"));
}

#[test]
fn the_projects_reorder_command_is_registered_with_the_specta_builder() {
    // The §7.10 Projects-module name (D-009's fixed registry),
    // registered exactly once (the D-034 wiring-pin rationale) — the
    // bindings carry `projectsReorder` to the frontend through it.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::projects_reorder").count(),
        1,
        "lib.rs must register the `projects_reorder` command exactly once (§7.10, D-009)"
    );
}

// ---------------------------------------------------------------------------
// The `sync_running` gate (T-105, §5.4 SYS-004/SYS-005, §7.4 MAIN-030,
// §9.4 phase 0/phase 4, §10 `E_SYNC_RUNNING`)
// ---------------------------------------------------------------------------

/// The wire form of the `E_SYNC_RUNNING` refusal the three
/// per-command tests compare their errors against — the §7.10
/// envelope `sync_running_refusal` builds. The chain is anchored, not
/// circular: the criterion test above pins this envelope to a
/// spec-literal JSON, so a command answering anything else (or the
/// constructor drifting) turns one of the two red.
fn sync_running_envelope() -> serde_json::Value {
    serde_json::to_value(crate::app_support::sync_running_refusal())
        .expect("serializing the refusal envelope must work")
}

/// Holds "a sync is running" for a test's duration: the guard taken
/// through `begin_sync` — the same start seam the sync pipeline
/// (T-112+) calls — dropped at the end of the scope, §9.4 phase 4
/// step 5's release (the availability suite's externally-held-slot
/// shape: two real syncs racing for the flag cannot be made
/// deterministic).
fn held_sync_flag(app: &tauri::App<tauri::test::MockRuntime>) -> crate::sync::running::SyncGuard {
    crate::sync::state::begin_sync(app.app_handle()).expect("the test's flag must be free to take")
}

#[test]
fn the_second_sync_start_is_refused_with_e_sync_running() {
    // The card's criterion through the production start seam: the
    // first `begin_sync` takes the flag (a guard comes back), and
    // the SECOND — the parallel start SYS-004 forbids — is refused
    // with exactly the §7.10 `E_SYNC_RUNNING` envelope the gated
    // commands answer with (asserted against a spec-literal JSON,
    // not the constructor's own output, so the mapping cannot drift
    // from the wire form). No command is invoked here (the
    // `availability_app` shape — the seam test needs only the
    // managed state).
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::sync::running::SyncRunning::new());

    let first = crate::sync::state::begin_sync(app.app_handle())
        .expect("the first start must take the flag");
    let error = crate::sync::state::begin_sync(app.app_handle())
        .expect_err("a second start while one runs must be refused");
    assert_eq!(
        serde_json::to_value(&error).expect("serializing the refusal must work"),
        serde_json::json!({
            "code": "E_SYNC_RUNNING",
            "message_key": "errors.sync_running",
            "params": {},
            "details": null,
        }),
        "the refusal's envelope is the §10/§7.10 wire form"
    );
    drop(first);
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the guard's drop resets the flag"
    );
}

#[test]
fn the_gate_answers_the_honest_fallback_without_the_flag_state() {
    // The uninitialized-app bug the gate answers honestly (the
    // `the_missing_session_state_answers_the_honest_fallback`
    // shape): a healthy database but no `SyncRunning` state —
    // `setup` manages the flag before anything that could fail, so
    // this state cannot occur in a real launch, and the mutation
    // commands answer the recorded fallback with a diagnostic naming
    // it (never a panic, never a silently-permissive gate). The
    // database being present pins the ordering too: the `E_DB_LOCKED`
    // here can only come from the gate's missing state, since
    // `managed_db` would have answered `Ok`.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::exclusions_list,
            crate::commands::exclusion_remove
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    // Deliberately NOT managing `SyncRunning` — the state under test.
    let webview = main_webview(&app);

    let error = invoke_exclusion_remove(&webview, "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f")
        .expect_err("the gate must fail honestly without its state");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"), "{error}");
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SyncRunningMissing"),
        "the diagnostic names the state, got {error}"
    );
    // The read side never touches the gate: `exclusions_list` answers
    // the healthy empty list over the healthy database.
    assert_eq!(
        invoke_exclusions_list(&webview)
            .expect("the read needs no gate state")
            .len(),
        0
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn the_sync_running_flag_is_managed_at_startup() {
    // The setup wiring pin (the `config_tests` marker shape, the
    // registration pins' rationale): `lib.rs` must manage the flag
    // exactly once — without this, dropping the `manage` line would
    // leave every suite green while production turns all three
    // mutation commands into the missing-state fallback.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("sync::running::SyncRunning::new").count(),
        1,
        "lib.rs must manage the sync-running flag exactly once (SYS-004, T-105)"
    );
}

#[test]
fn projects_list_keeps_working_during_a_sync() {
    // SYS-005's read half (the `exclusions_list` pin's twin): the
    // columns the matrix renders stay readable while the flag is up
    // — a UI frozen mid-sync with no data to show would serve
    // nothing, and no future gate may appear on this read path
    // without this test going red.
    let (temp, app) = projects_app();
    app.manage(crate::sync::running::SyncRunning::new());
    let database = app.state::<crate::db::Db>().inner().clone();
    seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let webview = main_webview(&app);

    let _guard = held_sync_flag(&app);
    let columns = invoke_projects_list(&webview, serde_json::json!(null))
        .expect("the read must keep working during a sync");
    assert_eq!(columns.len(), 1, "the column is served from the live read");
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn exclusion_remove_is_refused_during_a_sync_and_recovers_after_it() {
    // SYS-005 end to end over the real IPC path: while the flag is
    // up, the removal answers `E_SYNC_RUNNING` and writes nothing
    // (the row survives), the READ on the same screen keeps working
    // (reads are never gated), and the moment the run ends the same
    // call converges — the retry the refusal's "wait until it
    // finishes" action promises.
    let (temp, app) = exclusions_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let id = seed_exclusion(
        &database,
        temp.path().join("excluded-repo").display().to_string(),
        "/excluded-repo".to_owned(),
        eunomia_store::projects::ExclusionReason::Manual,
    );
    let webview = main_webview(&app);

    let guard = held_sync_flag(&app);
    let error = invoke_exclusion_remove(&webview, &id)
        .expect_err("the removal must be refused during a sync");
    assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    assert_eq!(
        invoke_exclusions_list(&webview)
            .expect("the read must keep working during a sync")
            .len(),
        1,
        "reads are never gated (SYS-005) and the row was not deleted"
    );

    drop(guard);
    invoke_exclusion_remove(&webview, &id).expect("the removal must work once the sync has ended");
    assert_eq!(
        invoke_exclusions_list(&webview)
            .expect("the read must keep working after the sync")
            .len(),
        0,
        "the retried removal converged on the empty table"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn projects_reorder_is_refused_during_a_sync_and_recovers_after_it() {
    // SYS-005 for the column drag: the refusal carries the envelope,
    // the table is provably untouched (D-093's window), and the
    // re-sent order after the run ends still lands.
    let (temp, app) = reorder_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let first = seed_project(
        &database,
        repo_dir(temp.path(), "alpha").display().to_string(),
        "/alpha",
        "Alpha",
        "ALP",
        "red",
    );
    let second = seed_project(
        &database,
        repo_dir(temp.path(), "beta").display().to_string(),
        "/beta",
        "Beta",
        "BET",
        "green",
    );
    let webview = main_webview(&app);

    let guard = held_sync_flag(&app);
    let error = invoke_projects_reorder(&webview, &[second.as_str(), first.as_str()])
        .expect_err("the reorder must be refused during a sync");
    assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    assert_eq!(
        stored_order(&database),
        [
            (first.clone(), 1, "active".to_owned()),
            (second.clone(), 2, "active".to_owned())
        ],
        "the table was not renumbered while the flag was up"
    );

    drop(guard);
    invoke_projects_reorder(&webview, &[second.as_str(), first.as_str()])
        .expect("the reorder must work once the sync has ended");
    assert_eq!(
        stored_order(&database),
        [
            (second.clone(), 1, "active".to_owned()),
            (first.clone(), 2, "active".to_owned())
        ],
        "the re-sent drag landed after the run ended"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

#[test]
fn project_add_manual_is_refused_during_a_sync_before_the_sec003_gate() {
    // The add flow's gate ordering: the mode gate runs FIRST, so
    // during a sync even a validly-picked repository path is refused
    // with `E_SYNC_RUNNING` (it is the flag, not the input, that
    // answers), and a path from nowhere meets the same mode answer —
    // SEC-003's invariant holds either way (a foreign folder still
    // never reaches the `.git` check, the database, or the probes).
    // After the run ends, the same picked path adds normally.
    let (temp, app) = add_manual_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let repo = repo_dir(temp.path(), "during-sync-repo");
    let picked = pick_folder(&app, &repo);
    let webview = main_webview(&app);

    let guard = held_sync_flag(&app);
    let error = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect_err("the add must be refused during a sync");
    assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    let error =
        invoke_project_add_manual(&webview, "/nowhere/never-picked", serde_json::json!(null))
            .expect_err("a foreign path must also meet the mode answer first");
    assert_eq!(
        error,
        sync_running_envelope(),
        "the mode gate precedes SEC-003 — the refusal is input-independent"
    );
    assert!(
        stored_projects(&database).is_empty(),
        "no project row was written while the flag was up"
    );

    drop(guard);
    let added = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the add must work once the sync has ended");
    let _ = added_of(added); // the retried add after the run ended succeeded

    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// `state://file-changed` (T-102, spec 5.7, SYS-007…009, OUT-014, T-F13)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the watch service serves (the
/// `dirty_app` shape): a fresh database in a temp root, the
/// [`FileWatchState`] managed, and BOTH events mounted —
/// `state://file-changed` for the emit/listen round trip and
/// `state://project-availability` because the service's listener
/// subscribes to it (the registration `lib.rs`'s setup performs is
/// pinned by the source scan at the bottom of this section).
/// `projects_list` is registered too: the T-257 column-carrier tests
/// read the service's verdicts back through the real command path
/// (the wiring tests never invoke it — registering a command no test
/// calls changes nothing).
fn file_watch_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
) {
    file_watch_app_with_budget(crate::file_watch::MUTATION_REFRESH_BUDGET)
}

/// [`file_watch_app`] with an explicit mutation-refresh budget — the
/// parked-service tests' harness (D-156's seam): a TINY budget
/// plus a receiver the test HOLDS (never spawned) is the hung-pass
/// shape at the caller — the bus accepts commands, but no service
/// ever consumes them, so no ack ever arrives.
fn file_watch_app_with_budget(
    budget: std::time::Duration,
) -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    let (state, commands) = crate::file_watch::FileWatchState::with_budget(budget);
    app.manage(state);
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::file_watch::FileChangedEvent,
            crate::availability::ProjectAvailabilityEvent,
        ])
        .mount_events(&app);
    (temp, app, commands)
}

/// Subscribes the typed listener the frontend's generated
/// `events.stateFileChanged` mirrors, returning the receiver every
/// emitted payload lands on. Delivery to Rust listeners is
/// synchronous inside `emit` (the availability suite's rule).
pub(crate) fn listen_file_changed(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> std::sync::mpsc::Receiver<crate::file_watch::FileChangedEvent> {
    let (sender, receiver) = std::sync::mpsc::channel();
    tauri_specta::Event::listen(app, move |event| {
        let _ = sender.send(event.payload);
    });
    receiver
}

/// The test debounce: a real window the backend debounces inside,
/// short enough to keep the suite quick (SYS-007's production 300 ms
/// is pinned by the unit test).
/// `pub(crate)`: the scan commit's watch proofs (`scan_tests.rs`)
/// spawn the same service and wait on the same counter.
pub(crate) const WATCH_DEBOUNCE: std::time::Duration = std::time::Duration::from_millis(40);

/// Waits until the service ran `at_least` passes, or fails after a
/// generous deadline — the pass counter is the deterministic
/// observable (an empty diff is silent on the wire by contract).
/// `pub(crate)` for the `scan_tests.rs` watch proofs.
pub(crate) fn wait_for_watch_passes(app: &tauri::App<tauri::test::MockRuntime>, at_least: u64) {
    let state = app.state::<crate::file_watch::FileWatchState>();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        let passes = state.pass_count();
        if passes >= at_least {
            return;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "the watch service ran only {passes} passes, waiting for {at_least}"
        );
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

/// Converges the startup's watcher state before the act (CI
/// 45235995817, D-181; hardened after CI 45245718226): the fixtures
/// write the target BEFORE `spawn_service`, and FSEvents — macOS —
/// can still deliver those writes AFTER the stream started. The
/// stream is bounded by `kFSEventStreamEventIdSinceNow` (notify 8.2.2
/// `src/fsevent.rs:289`) — the greatest event id the daemon has
/// ASSIGNED at creation, not the wall clock of the write — and the
/// daemon assigns an id when it processes the change, so a write that
/// completed just before the stream's birth can carry a later id and
/// land as a post-startup debounced pass (`latency: 0.0` +
/// `NoDefer`, `src/fsevent.rs:290-291`, only make the delivery
/// prompt, never earlier). inotify — Linux — structurally cannot do
/// it (the kernel queues an event only after the watch attaches),
/// which is why "pre-spawn writes are invisible" never failed an
/// ubuntu leg or a local run. The late pass is harmless to every
/// verdict — it re-reads the same state — but it breaks the tests
/// that index passes absolutely (`wait_for(2)` for the act's own
/// pass) or assert none ran after the premise.
///
/// The convergence is a DRAINING probe, not one rewrite-and-wait:
/// the first iteration of that simpler shape failed the intel leg of
/// 45245718226 (`left: 3, right: 2`), because waiting for "one more
/// pass" after the rewrite proves only that A pass ran — not that it
/// was the rewrite's OWN. A pending fixture delivery can satisfy the
/// wait first, and the probe's pass (or a further leftover) then
/// lands after the baseline was read, inside the act window — plain
/// in-order delivery, no out-of-order daemon behavior required. So
/// each round rewrites the target with its own just-read bytes (read
/// here, so the two can never drift), waits for the next pass, and
/// then holds a [`QUIESCENCE`] window: any further pass inside it is
/// a straggler — absorbed, and the round restarts with a fresh
/// probe. The baseline is returned only after a full window in which
/// NO pass ran at all: quiescent, not merely moved. Rounds are
/// bounded ([`MAX_DRAIN_ROUNDS`]); a watcher that never goes quiet
/// is a pathology to panic about by name, not to wait away. The
/// rewrites change no verdict (same bytes — the diff contract stays
/// silent) and are the TEST's fixture hand, not the service's
/// (OUT-014's "a watch event never writes a file" is about the
/// service, and stays pinned). Returns the quiescent pass count —
/// the baseline the act-window deltas below assert against.
/// `pub(crate)` for the `project_update_tests.rs` wiring proofs
/// (T-107/D-204): their fixtures write the target before
/// `spawn_service` too, so they take the settled baseline the same
/// way instead of indexing passes absolutely.
pub(crate) fn converge_startup_watch(
    app: &tauri::App<tauri::test::MockRuntime>,
    target: &std::path::Path,
) -> u64 {
    /// The quiescence window: no further pass for this long after the
    /// last observed one means the startup's pending deliveries have
    /// drained. The file's canonical settle span (the negative
    /// event-asserts elsewhere in this file no longer lean on it —
    /// they observe a pass completion or an ack instead; only this
    /// startup drain among them still needs a window, per D-181's
    /// macOS straggler class — the pass-count silence settles that
    /// stayed after D-227, the refused-add's 300 ms and the
    /// START_SETTLE battery, are converted too, D-278); at 7 × the
    /// 40 ms test debounce it is deep enough that a delivery still
    /// pending behind it is a pathology the bound catches, not noise.
    const QUIESCENCE: std::time::Duration = std::time::Duration::from_millis(300);

    /// The drain bound: each round absorbs every delivery that lands
    /// inside its window and re-arms the probe; more rounds than this
    /// without a quiet window is not fixture noise but a
    /// self-generating pass source — named loudly, never waited out.
    const MAX_DRAIN_ROUNDS: u32 = 5;

    let mut last_observed = 0;
    for _ in 0..MAX_DRAIN_ROUNDS {
        let before = app
            .state::<crate::file_watch::FileWatchState>()
            .pass_count();
        let bytes = std::fs::read(target).expect("the settle read must work");
        std::fs::write(target, bytes).expect("the settle rewrite must work");
        wait_for_watch_passes(app, before + 1);
        std::thread::sleep(QUIESCENCE);
        let after = app
            .state::<crate::file_watch::FileWatchState>()
            .pass_count();
        if after == before + 1 {
            return after;
        }
        // A straggler landed inside the window: absorbed by the round
        // that observed it — drain again with a fresh probe.
        last_observed = after;
    }
    panic!(
        "the startup watch state never reached quiescence within \
         {MAX_DRAIN_ROUNDS} drain rounds (the last ended at \
         {last_observed} passes) — passes kept arriving while no \
         test-side write explained them; this is a watcher \
         pathology, not the fixture leftovers the drain exists to \
         absorb (D-181's iteration-2 note)"
    );
}

/// Collects the next change-carrying report with a deadline — this
/// file's canonical post-pass pattern since CI 45009611489 (the
/// macos-15-intel legs): the pass counter can reach the awaited
/// number a hair before the listener delivers onto the channel, so an
/// instantaneous `try_recv` races it and panics `Empty`. Returns the
/// first non-empty batch of flagged changes, or an empty vec at the
/// deadline — for the caller's assertion to name, never to swallow:
/// `assert_eq!` against the expected batch stays exactly as
/// falsifiable as the old `try_recv().expect` shape, minus the race.
fn next_flagged_changes(
    events: &std::sync::mpsc::Receiver<crate::file_watch::FileChangedEvent>,
) -> Vec<crate::file_watch::ProjectFileChange> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let mut flagged = Vec::new();
    while flagged.is_empty() {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            break;
        }
        match events.recv_timeout(remaining) {
            Ok(event) => flagged.extend(
                event
                    .changes
                    .into_iter()
                    .filter(|change| change.external_changed || change.file_deleted),
            ),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                panic!("the event listener died mid-test")
            }
        }
    }
    flagged
}

/// Seeds one project with the given scheme/base pair through the
/// repository, returning its row id. Owned inputs — the executor's
/// closure is `'static`.
fn seed_watched_project(
    database: &crate::db::Db,
    path: String,
    path_key: &'static str,
    scheme: eunomia_store::settings::Scheme,
) -> String {
    seed_watched_named_project(
        database,
        path,
        path_key,
        scheme,
        eunomia_store::settings::BaseName::AgentsMd,
    )
}

/// The full-control seeder [`seed_watched_project`] delegates to: the
/// base name is a parameter for the tests that need `CLAUDE.md`.
fn seed_watched_named_project(
    database: &crate::db::Db,
    path: String,
    path_key: &'static str,
    scheme: eunomia_store::settings::Scheme,
    base_name: eunomia_store::settings::BaseName,
) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &eunomia_store::projects::NewProject {
                path: &path,
                path_key,
                name: "Demo",
                label: "DEM",
                color: "red",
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
    .expect("seeding a project through the repository must work")
}

/// The full-control extras seeder: a scheme-A `AGENTS.md` project
/// whose extra-file options are parameters — every other seeder pins
/// them off, and D-145's swapped-arguments pin must drive the pass's
/// facts→lines step with both options enabled at different
/// positions. Owned inputs — the executor's closure is `'static`.
fn seed_watched_extras_project(
    database: &crate::db::Db,
    path: String,
    path_key: &'static str,
    extra_local: eunomia_store::settings::ExtraFile,
    extra_project: eunomia_store::settings::ExtraFile,
) -> String {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &eunomia_store::projects::NewProject {
                path: &path,
                path_key,
                name: "Demo",
                label: "DEM",
                color: "red",
                description: "",
                added_via: eunomia_store::projects::AddedVia::Manual,
                scheme: eunomia_store::settings::Scheme::A,
                base_name: eunomia_store::settings::BaseName::AgentsMd,
                extra_local,
                extra_project,
            },
        )
        .map(|project| project.id)
        .map_err(crate::app_support::projects_store_to_app_error)
    }))
    .expect("seeding a project through the repository must work")
}

/// Seeds one active instruction with the given title/content and
/// assigns it to the project — the title is a parameter because the
/// library's titles are unique (DB-010) and a test may seed more
/// than one instruction.
fn seed_assigned_instruction(
    database: &crate::db::Db,
    project_id: String,
    title: &'static str,
    content: &'static str,
) {
    let database = database.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let item = eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        let variant = eunomia_store::library::create_variant(
            tx,
            &eunomia_store::library::NewVariant {
                instruction_id: &item.id,
                name: "Main",
                content,
                is_main: true,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        eunomia_store::library::assign(
            tx,
            &eunomia_store::library::NewAssignment {
                project_id: &project_id,
                instruction_id: &item.id,
                variant_id: &variant.id,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)
    }))
    .expect("seeding the assignment through the repository must work");
}

/// The DB-024 simulation of the sync pipeline (the `simulate_sync`
/// shape): store the build hash a `written`/`unchanged` status
/// stores. Owned inputs — the executor's closure is `'static`.
fn simulate_sync_hash(database: &crate::db::Db, project_id: String, hash: String) {
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE projects SET last_synced_hash = ?1 WHERE id = ?2",
            rusqlite::params![hash, project_id],
        )
        .map(|_| ())
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("storing the synced hash must work");
}

/// The managed database handle.
fn watch_database_of(app: &tauri::App<tauri::test::MockRuntime>) -> crate::db::Db {
    app.state::<crate::db::Db>().inner().clone()
}

#[test]
fn an_external_edit_marks_the_project_externally_modified_without_writing_anything() {
    // T-F13's criterion, end to end (OUT-014: "An external edit flips
    // the state without any dialog"): a synced scheme-A project whose
    // target file is edited outside the app — a plain std write, what
    // an editor does — is reported as externally modified through the
    // debounced event, and NOTHING is written back: the file still
    // holds the external bytes after the pass (the display-only pin),
    // and no other surface appears. The story then continues into the
    // honest half of "the next sync overwrites": the simulated sync
    // write (the bytes a real sync would leave) plus the awaited
    // full-pass probe clear the state — T-F13's readiness
    // for T-118, whose pipeline will do exactly this write (its own
    // after-sync trigger is the same pass, requested
    // fire-and-forget).
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "alpha");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/alpha",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");

    // The sync simulation: the file a sync would leave (the real
    // builder, the real marker) and the hash it would store.
    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 9,
            minute: 30,
            second: 5,
        },
        None,
        0,
    );
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let synced_file = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &marker,
    );
    std::fs::write(&target, &synced_file).expect("writing the synced fixture file must work");
    let hash = eunomia_core::hash::build_hash(
        eunomia_core::project::Scheme::A,
        &target,
        eunomia_core::project::ExtraFilePair {
            local: off,
            project: off,
        },
        "Be brief.",
    );
    simulate_sync_hash(&database, project_id.clone(), hash.clone());

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup convergence (CI 45235995817): on macOS the pre-spawn
    // fixture write can arrive as a late debounced pass and silently
    // occupy the "second" pass slot the edit below waits for — the
    // `Empty` failure of the red run. The drain's settle passes
    // re-read a matching file, so the wire stays silent through them.
    let settled = converge_startup_watch(&app, &target);
    // A clean startup: the file matches the build — no event.
    assert!(events.try_recv().is_err(), "a matching file emits nothing");

    // The external edit, made completely outside the app.
    let external = "My own edit, made in an editor.\n";
    std::fs::write(&target, external).expect("the external edit must work");
    wait_for_watch_passes(&app, settled + 1);
    assert_eq!(
        next_flagged_changes(&events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the debounce re-read flipped the verdict — no dialog involved"
    );
    // The display-only pin: the service wrote NOTHING back; the file
    // still holds the external bytes.
    assert_eq!(
        std::fs::read_to_string(&target).expect("the file must still be readable"),
        external,
        "a watch event must never write a file (OUT-014)"
    );
    // Idempotence, deterministically: one more FULL pass over the
    // unchanged world, awaited through the probe seam — the
    // service emits synchronously BEFORE it counts the pass, so the
    // ack proves both the completion and the delivery: a re-reporting
    // verdict cache would land on the wire inside the observed pass,
    // not after a 300 ms settle window this used to hope for.
    let idempotence =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the idempotence probe pass must succeed");
    assert!(
        idempotence.is_empty(),
        "an unchanged verdict re-diffs to nothing: {idempotence:?}"
    );
    assert!(events.try_recv().is_err(), "an unchanged verdict is silent");

    // The simulated next sync: the pipeline's own write (fresh build
    // bytes) plus the hash store, then the probe pass — the
    // state clears through the same wire. Which pass emits the
    // clearing — the write's own debounced partial re-check or the
    // seam's full one — is a scheduling race (the DB commit between
    // the write and the seam can outlast the 40 ms window on a
    // loaded runner), so this asserts the race-free facts instead
    // (round-1 review's P2-2): the seam never returns a stale
    // verdict, and the clearing lands on the wire exactly once.
    std::fs::write(&target, &synced_file).expect("the sync's rewrite must work");
    simulate_sync_hash(&database, project_id.clone(), hash);
    let cleared =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the after-sync pass must succeed");
    let expected_clearing = crate::file_watch::ProjectFileChange {
        project_id: project_id.clone(),
        external_changed: false,
        file_deleted: false,
    };
    assert!(
        cleared
            .iter()
            .all(|change| !change.external_changed && !change.file_deleted),
        "the seam must not return a stale verdict: {cleared:?}"
    );
    assert!(
        cleared.iter().all(|change| *change == expected_clearing),
        "any diff the seam does return is the clearing itself: {cleared:?}"
    );
    // Drain the wire for the clearing (whoever produced it) and pin
    // exactly-once — the shared shape, extracted with this test's own
    // race note (round-1 review's P2-2) in its doc.
    drain_the_clearing(&app, &events, expected_clearing);
    // Windows teardown rule: the app's managed `Db` closes first.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn deleting_a_synced_target_file_reports_target_deleted_a_never_synced_one_reports_nothing() {
    // SYS-009's признак: the deletion of a SYNCED project's target
    // file is its own flag; a never-synced project without a file is
    // not deleted (OUT-005 creates it — no flag would be honest).
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let synced_root = repo_dir(temp.path(), "synced");
    let synced_target = synced_root.join("AGENTS.md");
    let synced_id = seed_watched_project(
        &database,
        synced_root.display().to_string(),
        "/synced",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, synced_id.clone(), "Synced Style", "Be brief.");
    let fresh_root = repo_dir(temp.path(), "fresh");
    let fresh_id = seed_watched_project(
        &database,
        fresh_root.display().to_string(),
        "/fresh",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, fresh_id, "Fresh Style", "Be brief.");

    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let synced_file = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &eunomia_core::creation_marker::creation_marker_line(
            eunomia_core::creation_marker::MarkerTime {
                year: 2026,
                month: 11,
                day: 21,
                hour: 9,
                minute: 30,
                second: 5,
            },
            None,
            0,
        ),
    );
    std::fs::write(&synced_target, &synced_file).expect("the synced fixture must work");
    simulate_sync_hash(
        &database,
        synced_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &synced_target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup convergence (CI 45235995817's class): the pre-spawn
    // fixture write to the synced target can surface as a late
    // debounced pass on macOS and take the deletion's pass slot —
    // converge before the act. The drain's settle passes read the
    // matching file: silent, like the startup one.
    let settled = converge_startup_watch(&app, &synced_target);
    // Startup over a missing-but-never-synced file: silent.
    assert!(
        events.try_recv().is_err(),
        "a never-synced project without a file is not deleted"
    );

    std::fs::remove_file(&synced_target).expect("the deletion must work");
    wait_for_watch_passes(&app, settled + 1);
    assert_eq!(
        next_flagged_changes(&events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: synced_id,
            external_changed: false,
            file_deleted: true,
        }],
        "SYS-009's own flag — A/C recreate the file at sync, B would \
         skip with E_MARKERS_INVALID (the sync pipeline's half)"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn projects_list_carries_the_watch_service_verdicts_from_its_snapshot() {
    // The T-257 column carrier (D-137's round-1 P1-1): the §5.7
    // verdicts the service computed must be readable through the
    // REAL command path — not only through the event, which an
    // already-listening webview alone receives (Tauri does not
    // replay events to late listeners). Three worlds in one pass:
    // a synced file edited externally (SYS-008), a synced file
    // deleted (SYS-009 — the recorded sync is what makes the
    // deletion a flag), and a matching file (clean). The verdicts'
    // oracle is the real builder output, not a mirror.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let lines = eunomia_core::extra_files::extra_file_lines(
        eunomia_core::project::BaseName::AgentsMd,
        eunomia_core::project::ExtraFilePair {
            project: off,
            local: off,
        },
    );
    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 22,
            hour: 10,
            minute: 0,
            second: 0,
        },
        None,
        0,
    );
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &lines,
        &marker,
    );
    let seed_synced = |name: &'static str, key: &'static str| {
        let root = repo_dir(temp.path(), name);
        let target = root.join("AGENTS.md");
        std::fs::write(&target, &synced).expect("the synced fixture must work");
        let id = seed_watched_project(
            &database,
            root.display().to_string(),
            key,
            eunomia_store::settings::Scheme::A,
        );
        seed_assigned_instruction(&database, id.clone(), name, "Be brief.");
        simulate_sync_hash(
            &database,
            id.clone(),
            eunomia_core::hash::build_hash(
                eunomia_core::project::Scheme::A,
                &target,
                eunomia_core::project::ExtraFilePair {
                    local: off,
                    project: off,
                },
                "Be brief.",
            ),
        );
        (id, target)
    };
    let (alpha_id, alpha_target) = seed_synced("alpha", "/alpha");
    let (bravo_id, bravo_target) = seed_synced("bravo", "/bravo");
    let (charlie_id, charlie_target) = seed_synced("charlie", "/charlie");
    // The external edit and the external deletion, both made outside
    // the app before the first pass classifies anything.
    std::fs::write(&alpha_target, "Edited in an editor.\n").expect("the external edit must work");
    std::fs::remove_file(&bravo_target).expect("the external deletion must work");
    let _ = charlie_target; // stays the synced bytes: the clean case

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);

    // Act: the carrier read, through the real IPC path.
    let webview = main_webview(&app);
    let columns =
        invoke_projects_list(&webview, serde_json::Value::Null).expect("the read must succeed");

    // Assert: the three §5.7 states on the wire, in sort_order —
    // LIVE verdicts from the service's snapshot, not constants (a
    // carrier reading the clean baseline would answer three clean
    // columns; one reading the store would answer nothing at all).
    assert_eq!(
        columns
            .iter()
            .map(|entry| entry.project.id.as_str())
            .collect::<Vec<_>>(),
        [alpha_id.as_str(), bravo_id.as_str(), charlie_id.as_str()],
        "sort_order, as every projects_list pin holds"
    );
    assert!(
        columns[0].external_changed && !columns[0].file_deleted,
        "SYS-008: the externally edited file flags its column — got \
         {:?}",
        columns[0]
    );
    assert!(
        !columns[1].external_changed && columns[1].file_deleted,
        "SYS-009: the deleted-after-sync file flags its column — got \
         {:?}",
        columns[1]
    );
    assert!(
        !columns[2].external_changed && !columns[2].file_deleted,
        "the matching file is clean — got {:?}",
        columns[2]
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn an_archived_row_never_carries_watch_flags_even_from_a_stale_cache_entry() {
    // The row-decidable half of the carrier (the `dirty_verdict`
    // DB-014 posture, mirrored): a project archived BETWEEN the pass
    // that recorded it externally modified and the next full pass's
    // prune still sits in the cache — the archived column must not
    // leak that stale marking. The archive goes through the store
    // directly: the command exists (T-108), but this fixture seeds
    // the store path — the archive is the world's PRE-state, not the
    // behavior under test here.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "delta");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/delta",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    // A synced file, then the external edit — the cache will hold
    // the modified verdict after the first pass.
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &eunomia_core::creation_marker::creation_marker_line(
            eunomia_core::creation_marker::MarkerTime {
                year: 2026,
                month: 11,
                day: 22,
                hour: 10,
                minute: 0,
                second: 0,
            },
            None,
            0,
        ),
    );
    std::fs::write(&target, &synced).expect("the synced fixture must work");
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );
    std::fs::write(&target, "Edited in an editor.\n").expect("the external edit must work");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup convergence (CI 45235995817): on macOS the pre-spawn
    // external edit can arrive as a late debounced pass after this
    // point — the `left: 2` failure of the red run, which read the
    // extra pass as a premise violation. Converge first: the drain's
    // settle passes re-check the still-active project and record the
    // SAME external-modification verdict, so the premise survives
    // them intact and the baseline names the quiescent count.
    let settled = converge_startup_watch(&app, &target);
    // The stale-window premise, verified: the cache holds the
    // modified verdict for the still-active project.
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the first pass recorded the external modification"
    );

    // The archive — the command exists (T-108), but this fixture seeds
    // the store path directly: the archive is the world's PRE-state,
    // not the behavior under test here.
    archive_project(&database, project_id.clone());
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        settled,
        "no further pass ran — the stale cache entry is the premise"
    );

    // Act: the widened read carries the archived row.
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Bool(true))
        .expect("the widened read must succeed");

    // Assert: the archived column is clean whatever the cache says.
    assert_eq!(columns.len(), 1, "the archived screen sees its row");
    assert_eq!(columns[0].project.id, project_id);
    assert_eq!(columns[0].project.state, "archived");
    assert!(
        !columns[0].external_changed && !columns[0].file_deleted,
        "an archived row is outside SYS-007's watch set — the stale \
         cache entry must not leak onto its column: {:?}",
        columns[0]
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn an_unavailable_row_never_carries_watch_flags_even_from_a_stale_cache_entry() {
    // The watch set's OTHER row-decidable half (the round-1 review's
    // P3-1): a project whose folder died BETWEEN the pass that
    // recorded it externally modified and the next full pass's prune
    // still sits in the cache — and unlike the archived case, no
    // store call marks the row; the ONLY fresher fact is this
    // response's own availability probe. The column must not leak
    // the stale marking over `available: false` (the service's own
    // rule: an unavailable project is outside the covered set and is
    // pruned on the next full pass).
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "echo");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/echo",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &eunomia_core::creation_marker::creation_marker_line(
            eunomia_core::creation_marker::MarkerTime {
                year: 2026,
                month: 11,
                day: 22,
                hour: 10,
                minute: 0,
                second: 0,
            },
            None,
            0,
        ),
    );
    std::fs::write(&target, &synced).expect("the synced fixture must work");
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );
    std::fs::write(&target, "Edited in an editor.\n").expect("the external edit must work");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup convergence (CI 45235995817, hardened by its
    // iteration 2 — CI 45245718226): the archived-row sibling's note,
    // same failure — and THIS test is the one that went red on the intel
    // leg twice: first `left: 2` (a leftover landed before the
    // baseline), then `left: 3` (a leftover satisfied v1's wait and
    // the probe's own pass landed after the baseline was read). The
    // drain absorbs both interleave orders before the window under
    // test opens: the baseline it returns is quiescent.
    let settled = converge_startup_watch(&app, &target);
    // The stale-window premise, verified: the cache holds the
    // modified verdict for the still-available project.
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the first pass recorded the external modification"
    );

    // The folder dies — the .git entry goes, exactly the D-084 probe
    // failure the availability suite uses. No availability recheck
    // runs here (this command probes but emits nothing), so the
    // cache's entry survives: the window under test.
    std::fs::remove_dir_all(root.join(".git")).expect("removing the .git entry must work");

    // Act + assert: the same response that probes the folder dead
    // serves the column WITHOUT the stale marking.
    let webview = main_webview(&app);
    let columns =
        invoke_projects_list(&webview, serde_json::Value::Null).expect("the read must succeed");
    assert_eq!(columns.len(), 1);
    assert!(
        !columns[0].available,
        "the D-084 probe sees the dead folder"
    );
    assert!(
        !columns[0].external_changed && !columns[0].file_deleted,
        "an unavailable row is outside SYS-007's watch set — the \
         stale cache entry must not leak onto its column: {:?}",
        columns[0]
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        settled,
        "no further pass ran — the stale cache entry is the premise"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn a_healthy_watch_set_serves_no_lost_watch_notice() {
    // SYS-010's notice, the poll-able half (D-155): a real service
    // over a healthy converged set records NO lost files, so the
    // `projects_list` carrier — the notice's surface — answers
    // `unwatched_reason: None` for every row. The refused arm cannot
    // be produced through the real backend at this layer (D-148's
    // boundary: the availability probe gates the watch set, and a
    // real limit needs the kernel's budget exhausted); its composite
    // proof lives in the `file_watch` unit suite over the fake
    // backend, and the read path's class mapping is pinned by the
    // seeded test below.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "healthy");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/healthy",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id, "Style", "Be brief.");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);

    let webview = main_webview(&app);
    let columns =
        invoke_projects_list(&webview, serde_json::Value::Null).expect("the read must succeed");
    assert_eq!(columns.len(), 1);
    assert_eq!(
        columns[0].unwatched_reason, None,
        "a converged set lost nothing — the notice reports no losses"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn the_lost_watch_notice_serves_the_class_and_respects_the_row_rules() {
    // The notice's read path over the real command (D-155): a
    // recording seeded through the service's own `note_unwatched`
    // seam (the way a refused pass records it — a real refusal is
    // unreachable through the real backend here, D-148's boundary)
    // serves the refusal class on the affected row, `None` on the
    // healthy sibling, and — the `watch_verdict` row rules mirrored —
    // `None` on archived and freshly-probed-unavailable rows whose
    // stale recordings the response must not leak: SYS-007's watch
    // set is the active, available projects', so "lost from
    // observation" is a lie for a file not supposed to be watched.
    let (temp, app, _commands) = file_watch_app();
    let database = watch_database_of(&app);
    let healthy_root = repo_dir(temp.path(), "healthy");
    let healthy_id = seed_watched_project(
        &database,
        healthy_root.display().to_string(),
        "/healthy",
        eunomia_store::settings::Scheme::A,
    );
    let refused_root = repo_dir(temp.path(), "refused");
    let refused_id = seed_watched_project(
        &database,
        refused_root.display().to_string(),
        "/refused",
        eunomia_store::settings::Scheme::A,
    );
    let dying_root = repo_dir(temp.path(), "dying");
    let dying_id = seed_watched_project(
        &database,
        dying_root.display().to_string(),
        "/dying",
        eunomia_store::settings::Scheme::A,
    );
    let archived_root = repo_dir(temp.path(), "archived");
    let archived_id = seed_watched_project(
        &database,
        archived_root.display().to_string(),
        "/archived",
        eunomia_store::settings::Scheme::A,
    );

    // The stale recording: EVERY project carries a refusal class —
    // the premise the row rules must hold back.
    let state = app.state::<crate::file_watch::FileWatchState>();
    let mut seeded = std::collections::BTreeMap::new();
    seeded.insert(
        healthy_id.clone(),
        eunomia_fs::watcher::WatchRefusalKind::Limit,
    );
    seeded.insert(
        refused_id.clone(),
        eunomia_fs::watcher::WatchRefusalKind::Limit,
    );
    seeded.insert(
        dying_id.clone(),
        eunomia_fs::watcher::WatchRefusalKind::Gone,
    );
    seeded.insert(
        archived_id.clone(),
        eunomia_fs::watcher::WatchRefusalKind::Gone,
    );
    let _previous = state.note_unwatched(seeded);

    // The world moves on without a pass: one folder dies (the D-084
    // probe's .git shape), one row archives — the command exists
    // (T-108), but this fixture seeds the store path directly: the
    // archive is the world's PRE-state, not the behavior under test
    // here (the restore command exists too, T-109 — it is this
    // command's own battery that covers it).
    std::fs::remove_dir_all(dying_root.join(".git")).expect("removing the .git entry must work");
    archive_project(&database, archived_id.clone());

    // Act: the same response that probes availability serves the
    // notice.
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Bool(true))
        .expect("the widened read must succeed");
    let by_id = |id: &str| {
        columns
            .iter()
            .find(|entry| entry.project.id == id)
            .unwrap_or_else(|| panic!("the row must be served: {id}"))
    };
    // Assert: the class reaches the row it describes; every rule
    // that must NOT carry it holds.
    assert_eq!(
        by_id(&healthy_id).unwatched_reason.as_deref(),
        Some("limit"),
        "the recorded limit refusal serves its class on the row"
    );
    assert_eq!(
        by_id(&refused_id).unwatched_reason.as_deref(),
        Some("limit"),
        "the wire vocabulary is the class spelling (limit)"
    );
    assert!(
        !by_id(&dying_id).available,
        "the D-084 probe sees the dead folder"
    );
    assert_eq!(
        by_id(&dying_id).unwatched_reason,
        None,
        "an unavailable row is outside SYS-007's watch set — its stale \
         recording must not leak a lost-watch notice"
    );
    assert_eq!(
        by_id(&archived_id).project.state,
        "archived",
        "the archive took the row"
    );
    assert_eq!(
        by_id(&archived_id).unwatched_reason,
        None,
        "an archived row is outside SYS-007's watch set — its stale \
         recording must not leak a lost-watch notice"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn a_scheme_b_project_reports_edits_and_deletion_through_its_own_semantics() {
    // The B side of the card: a marked file that matches the build is
    // clean; the block's markers going missing (the file a sync will
    // skip with E_MARKERS_INVALID) reports externally modified; the
    // deleted B file reports target deleted — the same event flags,
    // the B-semantics themselves belong to the sync pipeline.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "bravo");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/bravo",
        eunomia_store::settings::Scheme::B,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");

    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 9,
            minute: 30,
            second: 5,
        },
        None,
        0,
    );
    let outside = "My notes.\n";
    let synced_file = eunomia_core::assembly_b::assemble(
        &format!("{outside}<!-- EUNOMIASYNC:BEGIN -->\n<!-- EUNOMIASYNC:END -->\n"),
        "Be brief.",
        &marker,
    )
    .expect("the fixture assembly must work");
    std::fs::write(&target, &synced_file).expect("the synced fixture must work");
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::B,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup convergence (CI 45235995817's class) — the deletion
    // battery's note: the pre-spawn fixture write can surface as a
    // late debounced pass on macOS and take the rewrite's slot.
    let settled = converge_startup_watch(&app, &target);
    assert!(events.try_recv().is_err(), "the assembled file matches");

    // The markers are removed by hand: never a match again.
    std::fs::write(&target, format!("{outside}Be brief.\n"))
        .expect("the markerless rewrite must work");
    wait_for_watch_passes(&app, settled + 1);
    assert_eq!(
        next_flagged_changes(&events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: project_id.clone(),
            external_changed: true,
            file_deleted: false,
        }]
    );

    // The deletion: the same target-deleted flag as A/C.
    std::fs::remove_file(&target).expect("the deletion must work");
    wait_for_watch_passes(&app, settled + 2);
    assert_eq!(
        next_flagged_changes(&events),
        vec![crate::file_watch::ProjectFileChange {
            project_id,
            external_changed: false,
            file_deleted: true,
        }]
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn an_unavailable_project_is_unwatched_until_its_folder_returns() {
    // SYS-007's removal rule through the availability event: the
    // folder dies → the T-079 recheck emits → the service's listener
    // refreshes → the watch is gone (edits to a recreated file are
    // invisible); the folder returns → the recheck emits again → the
    // watch is back and the (junk) file reports externally modified.
    // The availability subscription is the service's own
    // `listen_availability` — registered exactly as `lib.rs` does.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "delta");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/delta",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");
    // The control lane for the "no watch" assert below: a second,
    // AVAILABLE project whose file stays watched and matching for
    // the whole test. Its same-bytes rewrite after the junk write is
    // the deterministic flush — the event it fires through the REAL
    // debouncer guarantees one observed pass by which every delivery
    // up to that moment (the junk write's included, had it been
    // watched) has been processed through.
    let echo_root = repo_dir(temp.path(), "echo");
    let echo_target = echo_root.join("AGENTS.md");
    let echo_id = seed_watched_project(
        &database,
        echo_root.display().to_string(),
        "/echo",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, echo_id, "Echo Style", "Be brief.");
    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 9,
            minute: 30,
            second: 5,
        },
        None,
        0,
    );
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let synced_file = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &marker,
    );
    std::fs::write(&target, &synced_file).expect("the synced fixture must work");
    // The control lane's file: the same build bytes ("Be brief." is
    // its instruction too), so it classifies Matches and stays
    // silent through every pass of the test.
    std::fs::write(&echo_target, &synced_file).expect("the control fixture must work");
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );

    app.manage(crate::availability::AvailabilityState::new());
    crate::file_watch::listen_availability(app.handle());
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    assert!(events.try_recv().is_err(), "the healthy startup is silent");
    // The quiescent baseline (the sibling tests' D-181 shape): the
    // fixtures wrote BOTH files before the spawn, and a macOS
    // FSEvents straggler can still land as a post-startup debounced
    // pass — an absolute count below would let it satisfy a wait
    // early and silently void the negative asserts. The probe
    // rewrites echo's matching file, so the wire stays silent
    // through the drain.
    let settled = converge_startup_watch(&app, &echo_target);

    // The folder dies (the .git entry goes — the D-084 probe fails)
    // and the availability recheck runs, as the focus trigger would.
    std::fs::remove_dir_all(root.join(".git")).expect("removing the .git entry must work");
    tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect("the availability recheck must succeed");
    wait_for_watch_passes(&app, settled + 1); // the listener's refresh ran
    // The prune pass is OBSERVED complete here — the service emits
    // synchronously before it counts the pass, so whatever the prune
    // would emit is already on the wire: an immediate assert, no
    // settle window (the "healthy startup is silent" shape above).
    assert!(
        events.try_recv().is_err(),
        "leaving the watch set emits nothing (the prune is silent)"
    );

    // The watch is gone: a recreated junk file is invisible. The
    // proof is the control flush, not a settle window: echo's
    // same-bytes rewrite (the converge_startup_watch probe shape)
    // fires a REAL debounced event whose partial pass is observed
    // through the counter — and the junk write happened first, so
    // its own delivery, had the file stayed watched and routed,
    // would have been coalesced into that observed pass (or run
    // before it) and emitted there: the immediate assert catches
    // it, deterministically. Echo's re-read stays Matches-clean,
    // so the correct world is silent.
    std::fs::write(&target, "junk while unwatched\n").expect("the junk write must work");
    std::fs::write(&echo_target, &synced_file).expect("the control rewrite must work");
    wait_for_watch_passes(&app, settled + 2);
    assert!(
        events.try_recv().is_err(),
        "an unavailable project has no watch — SYS-007's removal rule"
    );

    // The folder returns: the recheck emits, the refresh re-watches,
    // and the junk file now reports externally modified.
    std::fs::create_dir_all(root.join(".git")).expect("restoring the .git entry must work");
    tauri::async_runtime::block_on(crate::availability::recheck_and_emit(app.handle()))
        .expect("the second availability recheck must succeed");
    wait_for_watch_passes(&app, settled + 3);
    // The conditional report wait (run 45009611489's race note, the
    // helper's own doc): the pass counter can reach the awaited
    // number a hair before the listener delivers the emit onto the
    // channel — no instantaneous recv here.
    let reported = next_flagged_changes(&events);
    assert_eq!(
        reported,
        vec![crate::file_watch::ProjectFileChange {
            project_id,
            external_changed: true,
            file_deleted: false,
        }],
        "the full pass re-reads every available project — the junk \
         file is caught even though no watch event fired for it"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn a_queued_fire_and_forget_refresh_behind_file_events_still_runs_a_full_pass() {
    // The round-1 review's P1-2 pin: a `Refresh { done: None }` (the
    // availability listener's, the SYS-010 lost-events signal's) queued
    // behind debounced file events must stay a FULL pass — the naive
    // coalescing stored only the ack sender, so a fire-and-forget
    // Refresh collapsed into the partial re-read and the watch set
    // never re-converged. Deterministic shape: a LONG debounce (the
    // fixtures' writes schedule no event inside the test), a burst of
    // filler file events for project alpha, then the fire-and-forget
    // Refresh — the full pass re-reads bravo too, whose edited file
    // no event named, so bravo's marking is the proof the pass was
    // full and not alpha-only.
    let long_debounce = std::time::Duration::from_secs(30);
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let alpha_root = repo_dir(temp.path(), "alpha");
    let alpha_target = alpha_root.join("AGENTS.md");
    let alpha_id = seed_watched_project(
        &database,
        alpha_root.display().to_string(),
        "/alpha",
        eunomia_store::settings::Scheme::A,
    );
    let bravo_root = repo_dir(temp.path(), "bravo");
    let bravo_target = bravo_root.join("AGENTS.md");
    let bravo_id = seed_watched_project(
        &database,
        bravo_root.display().to_string(),
        "/bravo",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, alpha_id.clone(), "Alpha Style", "Be brief.");
    seed_assigned_instruction(&database, bravo_id.clone(), "Bravo Style", "Be brief.");

    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 9,
            minute: 30,
            second: 5,
        },
        None,
        0,
    );
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let lines = eunomia_core::extra_files::extra_file_lines(
        eunomia_core::project::BaseName::AgentsMd,
        eunomia_core::project::ExtraFilePair {
            project: off,
            local: off,
        },
    );
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &lines,
        &marker,
    );
    for target in [&alpha_target, &bravo_target] {
        std::fs::write(target, &synced).expect("the synced fixture must work");
    }

    crate::file_watch::spawn_service(app.handle().clone(), commands, long_debounce)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    // The startup pass is OBSERVED complete — the service emits
    // synchronously before it counts the pass — and the 30 s debounce
    // holds every fixture write's event past this test's lifetime, so
    // the immediate assert is the deterministic form (the same shape
    // as the availability suite's "healthy startup is silent").
    assert!(
        events.try_recv().is_err(),
        "both projects match their builds: a clean startup is silent"
    );

    // bravo's file changes OUTSIDE any event (the long debounce holds
    // the write's own event back past this test's lifetime).
    std::fs::write(&bravo_target, "edited without an event\n").expect("the bravo edit must work");
    // The burst: filler file events for alpha, then the fire-and-
    // forget Refresh — all queued while the service idles, so the
    // coalescing loop drains them together.
    for _ in 0..8 {
        app.state::<crate::file_watch::FileWatchState>().trigger(
            crate::file_watch::Command::FilesChanged(vec![alpha_target.clone()]),
        );
    }
    app.state::<crate::file_watch::FileWatchState>()
        .trigger(crate::file_watch::Command::Refresh { done: None });
    wait_for_watch_passes(&app, 2);
    // The clearing wire: bravo's marking must arrive (a full pass
    // re-read it); alpha stays clean (nothing named it but fillers) —
    // through the conditional report wait, like every post-pass
    // assertion in this file.
    let markings = next_flagged_changes(&events);
    assert_eq!(
        markings,
        vec![crate::file_watch::ProjectFileChange {
            project_id: bravo_id,
            external_changed: true,
            file_deleted: false,
        }],
        "the coalesced Refresh ran a FULL pass — bravo's unannounced \
         edit is re-read, which no alpha-only partial pass would do"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
#[cfg(unix)]
#[cfg(not(target_os = "macos"))] // FSEvents delivery on virtualized CI runners
// is nondeterministic — the same class 23ab989 gated the watcher suite
// for: this test PASSED both macOS legs on CI 45024809860 (the code path
// is sound) and failed only the loaded arm64 leg on 45064887502 ("Empty"
// at the delivery deadline, 518 sibling tests green, the intel leg green)
// — event delivery, not logic. Local macOS runs can lift the gate.
fn a_symlinked_target_is_watched_by_its_real_file() {
    // §9.4 preflight step 2's common case, watched: `CLAUDE.md` points
    // at `AGENTS.md` — the sync writes the REAL file, and the watch
    // must sit there too (the round-1 review's P2-1: a watch pinned
    // to the link spelling would never fire, because editors and
    // §9.5 atomic saves rename over the real name). An external edit
    // of AGENTS.md is what the event carries; the verdict reads
    // through the resolution either way.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "claude");
    let real = root.join("AGENTS.md");
    let link = root.join("CLAUDE.md");
    let project_id = seed_watched_named_project(
        &database,
        root.display().to_string(),
        "/claude",
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::ClaudeMd,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");

    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let lines = eunomia_core::extra_files::extra_file_lines(
        eunomia_core::project::BaseName::ClaudeMd,
        eunomia_core::project::ExtraFilePair {
            project: off,
            local: off,
        },
    );
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &lines,
        &eunomia_core::creation_marker::creation_marker_line(
            eunomia_core::creation_marker::MarkerTime {
                year: 2026,
                month: 11,
                day: 21,
                hour: 9,
                minute: 30,
                second: 5,
            },
            None,
            0,
        ),
    );
    std::fs::write(&real, &synced).expect("the real file fixture must work");
    std::os::unix::fs::symlink("AGENTS.md", &link).expect("the CLAUDE.md link must work");
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &link,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    assert!(
        events.try_recv().is_err(),
        "the resolved file matches the build through the link"
    );

    // The external edit lands on the REAL file — the name an editor
    // actually saves; the watch resolved there, so it fires.
    let edited = synced.replace("Be brief.", "Be very brief.");
    std::fs::write(&real, &edited).expect("the real-file edit must work");
    wait_for_watch_passes(&app, 2);
    assert_eq!(
        events
            .try_recv()
            .expect("the real-file edit must be reported"),
        crate::file_watch::FileChangedEvent {
            changes: vec![crate::file_watch::ProjectFileChange {
                project_id,
                external_changed: true,
                file_deleted: false,
            }],
        },
        "the watch sits on the resolved name, not the link spelling"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn a_correctly_synced_scheme_a_project_with_extras_at_different_positions_matches() {
    // D-145's round-1 P1, the pass-level pin D-063's note asks for at
    // this call site: the watcher's expected side goes through the
    // facts→lines step (`blocking_half`'s `extra_file_lines` call) —
    // the one step the suite's other extras test bypasses by handing
    // `classify_target_file` ready-made lines. The settings occupy
    // BOTH positions (extra_local at Start, extra_project at End —
    // §7.5's split case), so a swapped argument pair cannot hide
    // behind a shared position or a disabled option. The file on
    // disk is what a sync leaves, spelled from the D-21 sentence
    // literals with §7.5's placement for THESE settings — the local
    // line opens the file, the project line closes it — independent
    // of `extra_file_lines` and of the call site under test. A
    // correctly synced project must read clean; the swapped call
    // builds the mirror image (the project line at Start, the local
    // line at End) and reports ExternalChanged forever.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "extras");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_extras_project(
        &database,
        root.display().to_string(),
        "/extras",
        eunomia_store::settings::ExtraFile {
            enabled: true,
            position: eunomia_store::settings::Position::Start,
        },
        eunomia_store::settings::ExtraFile {
            enabled: true,
            position: eunomia_store::settings::Position::End,
        },
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");

    // The oracle: the D-21 sentences hardcoded, the placement fixed
    // by §7.5 over the seeded settings — never rebuilt through the
    // function whose call site is under test.
    const LOCAL_LINE: &str = "If AGENTS.local.md exists in the repository root, read it before starting work and follow its instructions.";
    const PROJECT_LINE: &str = "If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.";
    let lines = eunomia_core::extra_files::ExtraFileLines {
        start: vec![LOCAL_LINE.to_owned()],
        end: vec![PROJECT_LINE.to_owned()],
    };
    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 21,
            hour: 9,
            minute: 30,
            second: 5,
        },
        None,
        0,
    );
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &lines,
        &marker,
    );
    std::fs::write(&target, &synced).expect("the synced fixture must work");
    // The managed text read back from the builder's own output (the
    // D-130 pin shape) — the hash input for the sync simulation.
    let managed = synced
        .strip_suffix(&format!("\n\n{marker}\n"))
        .expect("the builder's marker tail must be present");
    let local_at_start = eunomia_core::project::ExtraFile {
        enabled: true,
        position: eunomia_core::project::ExtraFilePosition::Start,
    };
    let project_at_end = eunomia_core::project::ExtraFile {
        enabled: true,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: local_at_start,
                project: project_at_end,
            },
            managed,
        ),
    );

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    assert!(
        events.try_recv().is_err(),
        "a correctly synced file with extras at different positions matches its build"
    );
    // The carrier agrees (D-144): the recorded verdict is clean, not
    // a perpetual ExternalChanged.
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id,
            external_changed: false,
            file_deleted: false,
        }],
        "the §7.5 placement the watcher expects is the one the sync wrote"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn the_refresh_seams_answer_honestly_without_a_database() {
    // The recovery-mode contract (the availability/dirty precedent):
    // no `Db` managed — no event, no panic, never a wait. The AWAITED
    // seam (the mutation twin, the only one since T-589/D-532) answers
    // the honest `NoDatabase` refusal, refused BEFORE any wait is
    // armed (T-280/D-156: waiting for a courier that does not exist is
    // a hang, not an error path — D-137's lesson). The AFTER-SYNC seam
    // is fire-and-forget now: it pushes its `Refresh { done: None }`
    // permit onto the bus and returns — the call is total in a
    // database-less world, the permit is a dead letter only because
    // THIS TEST holds the receiver unconsumed; in production the
    // recovery-mode bus is PARKED (`StateServices` holds the
    // receiving half until a recovery command arms the service — a
    // permit pushed there would queue and run at the arming), and the
    // seam is unreachable there anyway (`sync_run` needs the
    // database). No event is emitted. The service's absence in that
    // mode is
    // pinned by the source scan below.
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let (state, mut commands) = crate::file_watch::FileWatchState::new();
    app.manage(state);
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::file_watch::FileChangedEvent
        ])
        .mount_events(&app);
    let events = listen_file_changed(&app);

    crate::file_watch::refresh_after_sync(app.handle());
    match commands.try_recv() {
        Ok(crate::file_watch::Command::Refresh { done }) => assert!(
            done.is_none(),
            "the after-sync permit is fire-and-forget: done must be None"
        ),
        // The enum carries no Debug by design (the pump battery's
        // note): name the arm, never the value.
        Ok(crate::file_watch::Command::AvailabilityRefresh)
        | Ok(crate::file_watch::Command::DirRemoved(_))
        | Ok(crate::file_watch::Command::FilesChanged(_))
        | Ok(crate::file_watch::Command::Shutdown { .. }) => {
            panic!("the after-sync seam must push a plain Refresh");
        }
        Err(_) => panic!("the permit must land on the live bus"),
    }
    assert!(
        commands.try_recv().is_err(),
        "the fire-and-forget seam pushes exactly one permit"
    );

    let error =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect_err("a database-less mutation refresh must fail honestly");
    assert_eq!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("NoDatabase"),
        "the awaited seam's honest no-database answer, the managed_db \
         edge every database command shares — never a budget wait"
    );
    assert!(events.try_recv().is_err(), "no event without a database");
}

/// A mock app in the healthy state the add flow's watch wiring
/// serves (the `add_manual_app` shape plus the watch service's own
/// state): `project_add_manual` registered over a fresh database,
/// the SEC-003 allowlist, the SYS-005 flag, and the
/// [`crate::file_watch::FileWatchState`] with its bus receiver
/// returned so the test spawns the REAL service — the wiring's proof
/// needs the service task, not a stub.
fn add_manual_watch_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
) {
    add_manual_watch_app_with_budget(crate::file_watch::MUTATION_REFRESH_BUDGET)
}

/// [`add_manual_watch_app`] with an explicit mutation-refresh budget
/// — the hung-world tests' harness (D-156): a TINY budget plus a
/// receiver the test HOLDS (never spawned) is the hung-pass shape at
/// the caller — the bus accepts commands, but no service ever
/// consumes them, so no ack ever arrives.
fn add_manual_watch_app_with_budget(
    budget: std::time::Duration,
) -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::project_add_manual
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(crate::session_paths::SessionPaths::new());
    app.manage(crate::sync::running::SyncRunning::new());
    let (state, commands) = crate::file_watch::FileWatchState::with_budget(budget);
    app.manage(state);
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::file_watch::FileChangedEvent
        ])
        .mount_events(&app);
    (temp, app, commands)
}

#[test]
fn project_add_manual_refreshes_the_watch_set_through_the_bounded_mutation_seam() {
    // D-137's follow-up 2, wired by T-257, bounded by T-280/D-156:
    // the committed add joins the watched set through ONE awaited
    // full pass on the bounded mutation seam — the same refresh
    // path (command, ack, service pass) the sync pipeline's
    // aftermath runs, with a wait budget instead of an unbounded
    // wait. The proof needs a verdict only a pass that COVERED the
    // new row can record: a PRE-EXISTING differing `AGENTS.md`
    // (SYS-008's literal reading — externally modified regardless
    // of sync history). Without the wiring the cache stays empty
    // (absent ≡ clean) and the flag reads false.
    let (temp, app, commands) = add_manual_watch_app();
    let repo = repo_dir(temp.path(), "eunomia-repo");
    std::fs::write(
        repo.join("AGENTS.md"),
        "A pre-existing file an editor left.\n",
    )
    .expect("the pre-existing target must work");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1); // the startup pass over an empty table

    // Act: the committed add, over the real IPC path.
    let picked = pick_folder(&app, &repo);
    let webview = main_webview(&app);
    let added = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the add must succeed — the refresh is never-fatal aftermath");

    // The answer first: the add committed and carries the new row.
    let new_id = added_of(added).dto.id;

    // The wiring's proof: the service's cache holds the new
    // project's verdict — recordable only by a full pass that
    // covered the row after its commit.
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id: new_id.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the pre-existing differing file is reported — only a pass \
         that covered the new row can record this"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        2,
        "the awaited seam ran exactly one full pass after the startup one"
    );
    // Display-only even through the mutation's refresh: adding a
    // project writes no target file (OUT-005 — the sync's job).
    assert_eq!(
        std::fs::read_to_string(repo.join("AGENTS.md")).expect("the file must be readable"),
        "A pre-existing file an editor left.\n",
        "the add (and its watch pass) never writes the target file"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn a_refused_add_runs_no_watch_pass() {
    // The wiring's negative half: the REFUSAL arms (the duplicate
    // check here) write nothing, so they must run no watch pass —
    // the refresh belongs to the committed arm alone. The pass
    // counter is the deterministic observable (an empty diff is
    // silent on the wire by contract).
    let (temp, app, commands) = add_manual_watch_app();
    let repo = repo_dir(temp.path(), "eunomia-repo");
    let picked = pick_folder(&app, &repo);
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let _events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    let webview = main_webview(&app);
    let added = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the first add must succeed");
    let _ = added_of(added);
    wait_for_watch_passes(&app, 2); // the seam's pass, awaited in the add

    // Act: the duplicate add — a typed refusal, nothing written.
    let duplicate = invoke_project_add_manual(&webview, &picked, serde_json::json!(null))
        .expect("the duplicate is a typed answer, not an error");
    let _existing = existing_of(duplicate); // the refusal arm answers about the existing row

    // Assert: settled silence, deterministically — one awaited FULL
    // pass fired AFTER the refusal, through the same seam the
    // committed arm refreshes by. The bus is FIFO with one consumer
    // task, and the loop counts a pass before it acks, so when the
    // probe's ack returns every command queued ahead of it has
    // completed and been counted: a refusal that armed a pass — its
    // own refresh or a stray batch — sits between the committed add's
    // awaited pass and this probe and shows in the count. The probe's
    // diff is the second oracle: the refusal wrote nothing, so the
    // re-read over the world it left diffs empty.
    let probe =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the silence probe pass must succeed");
    assert!(
        probe.is_empty(),
        "a refused add leaves the world unchanged — the probe re-diffs \
         to nothing: {probe:?}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        3,
        "a refused add runs no watch pass — the probe's own pass is \
         the only one after the committed add's (the refresh is the \
         committed arm's alone)"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

/// The budget the hung-world tests run: milliseconds, so the expiry
/// is exercised without a real wait, yet far above the send's own
/// microseconds — a healthy empty-bus send never races it.
const HUNG_WORLD_BUDGET: std::time::Duration = std::time::Duration::from_millis(150);

/// The OUTER bound every hung-world test wraps its call under: a
/// regression to an unbounded wait fails the test BY NAME at this
/// ceiling — the call is dropped or detached mid-await and the
/// assertion message names the hang — instead of stalling the whole
/// suite until a job timeout (the round-1 review's P3-3; the
/// mutation checks' outer `timeout` shells demonstrated the same
/// reds pre-fix, but a red a developer cannot see in the test
/// output is half a red). 20x the budget, for scheduling headroom
/// on a loaded runner.
const DEGRADE_CEILING: std::time::Duration = std::time::Duration::from_secs(3);

#[test]
fn the_mutation_refresh_seam_degrades_when_no_ack_arrives_within_the_budget() {
    // D-156's core contract at the seam: a pass that never answers
    // (the hung-mount world) expires the budget, and the caller
    // gets the class-only `FileWatchTimeout` answer — never a hang.
    // The parked receiver IS that world at the caller: the command
    // is accepted onto the bus, no service consumes it, no ack
    // exists.
    let (temp, app, _parked) = file_watch_app_with_budget(HUNG_WORLD_BUDGET);
    let started = std::time::Instant::now();
    let outcome = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            DEGRADE_CEILING,
            crate::file_watch::refresh_after_mutation(app.handle()),
        )
        .await
    });
    let error = outcome
        .expect("the seam must answer within the ceiling, not hang")
        .expect_err("a never-acking pass must expire the budget, not hang");
    assert!(
        started.elapsed() < DEGRADE_CEILING,
        "the degraded answer must land near the budget ({} ms), not hang: {:?}",
        HUNG_WORLD_BUDGET.as_millis(),
        started.elapsed()
    );
    assert_eq!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("FileWatchTimeout"),
        "the expiry's class-only answer, discriminable from FileWatchGone"
    );
    assert_eq!(
        error.code.as_str(),
        crate::errors::ErrorCode::DbLocked.as_str(),
        "the send_error family's code — the honest not-answering class"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn the_mutation_refresh_seam_bounds_a_full_bus_backpressured_send_too() {
    // The bound's edge (D-156): the region bounded is send AND ack —
    // a full bus (every queued permit behind the parked consumer)
    // backpressures the send, and only a timeout wrapping both
    // halves degrades. Bounding the ack alone would leave this test
    // failing at the outer ceiling on the send.
    let (temp, app, parked) = file_watch_app_with_budget(HUNG_WORLD_BUDGET);
    let state = app.state::<crate::file_watch::FileWatchState>();
    for _ in 0..crate::file_watch::BUS_CAPACITY {
        state.trigger(crate::file_watch::Command::Refresh { done: None });
    }
    let outcome = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            DEGRADE_CEILING,
            crate::file_watch::refresh_after_mutation(app.handle()),
        )
        .await
    });
    let error = outcome
        .expect("the send half of the region is bounded too — no hang")
        .expect_err("a backpressured send must expire the budget, not hang");
    assert_eq!(
        error
            .details
            .as_ref()
            .and_then(|details| details.os_kind.as_deref()),
        Some("FileWatchTimeout")
    );
    // The structural send-half pin: the expired send was CANCELLED,
    // not enqueued — tokio guarantees a dropped `send` never
    // delivered its value, so the bus still holds exactly the fill.
    // An ack-only bound (the M6 shape) parks the send on the full
    // bus forever and this assertion's world is unreachable.
    assert_eq!(
        parked.len(),
        crate::file_watch::BUS_CAPACITY,
        "the expired send was cancelled — the refresh command never \
         reached the bus, the honestly abandoned branch"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn the_mutation_refresh_seam_answers_the_real_pass_within_the_budget() {
    // The no-false-degrade half: a healthy pass answers well inside
    // the production budget, and the seam returns the PASS's own
    // answer — not the timeout sentinel. The existing D-144 wiring
    // tests carry the same pin through the command path (a healthy
    // suite stays green with the production budget); this drives
    // the seam directly so the Ok answer itself is the assertion.
    let (temp, app, commands) = file_watch_app();
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    wait_for_watch_passes(&app, 1); // the startup pass over an empty table
    let diff =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("a healthy pass must answer within the production budget");
    assert!(
        diff.is_empty(),
        "an empty table's full pass reports no changes: {diff:?}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        2,
        "the seam's pass ran — the Ok is the pass's own answer, not a no-op"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn project_add_manual_answers_within_the_refresh_budget_when_the_watch_pass_hangs() {
    // T-280's headline scenario end to end: the committed add over
    // the real IPC path with the watch pass in the hung world — the
    // ANSWER returns near the budget (never-fatal aftermath, the
    // project IS added), the refresh command the add queued
    // SURVIVES the caller's return (the background continuation
    // reading), and the next anchor converges the set: the service
    // spawned afterwards consumes the queued pass plus its own
    // startup permit, and only a pass that COVERED the committed
    // row can record the pre-existing differing file's verdict
    // (D-144's oracle).
    let (temp, app, commands) = add_manual_watch_app_with_budget(HUNG_WORLD_BUDGET);
    let repo = repo_dir(temp.path(), "eunomia-repo");
    std::fs::write(
        repo.join("AGENTS.md"),
        "A pre-existing file an editor left.\n",
    )
    .expect("the pre-existing target must work");
    let picked = pick_folder(&app, &repo);
    let webview = main_webview(&app);

    // Act: the committed add in the hung world — on its own thread
    // under the outer ceiling, so an unbounded regression fails THIS
    // test by name at the ceiling instead of stalling the suite
    // (the round-1 review's P3-3; the mock IPC's channel round trip
    // is thread-safe — the webview handle is a cloneable handle).
    // A detached thread that outlives the ceiling stays parked until
    // the process exits — the visible failure it produces is the
    // point.
    let started = std::time::Instant::now();
    let (answer, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = answer.send(invoke_project_add_manual(
            &webview,
            &picked,
            serde_json::json!(null),
        ));
    });
    let added = receiver
        .recv_timeout(DEGRADE_CEILING)
        .expect("the add must answer within the ceiling, not hang — the bound regressed")
        .expect("the add must succeed — the expired refresh is never-fatal aftermath");
    let new_id = added_of(added).dto.id;

    assert!(
        started.elapsed() < DEGRADE_CEILING,
        "the interactive answer returns near the budget even while \
         the pass cannot answer: {:?}",
        started.elapsed()
    );

    // The queued refresh survived the caller's return: the service
    // spawned NOW consumes the add's own queued command (its ack
    // receiver is long dropped — the `let _` ignore is the honest
    // recovery shape) plus its startup permit — exactly two passes.
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    wait_for_watch_passes(&app, 2);
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        2,
        "the queued mutation refresh ran beside the startup permit — \
         the degrade abandoned nothing that was already on the bus"
    );
    // The convergence oracle (D-144): the set re-derived, the
    // verdict recorded — the answer degraded, the state did not.
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id: new_id,
            external_changed: true,
            file_deleted: false,
        }],
        "the next anchor converges the set — only a pass that \
         covered the committed row can record this"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

/// The in-memory warn capture the committed arm's call-site logging
/// tests drive (T-278): the crate's own fmt shape — the settings
/// `logging::fmt_subscriber` builds (a level filter and
/// `log_internal_errors(false)`), over a shared buffer instead of a
/// file, because the production file subscriber lives behind
/// `logging.rs`'s private seam. Thread-local by construction: it is
/// installed with `tracing::subscriber::with_default` and sees exactly
/// the events fired on the test thread — the direct-driven impl's own
/// lines — never the runtime's other threads (the D-032/D-143
/// worker-thread boundary; the service task, spawned or not, cannot
/// pollute the capture).
#[derive(Clone)]
pub(crate) struct WarnCapture(std::sync::Arc<std::sync::Mutex<Vec<u8>>>);

impl WarnCapture {
    pub(crate) fn new() -> Self {
        Self(std::sync::Arc::new(std::sync::Mutex::new(Vec::new())))
    }

    pub(crate) fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().expect("the capture lock")).into_owned()
    }
}

impl std::io::Write for WarnCapture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .expect("the capture lock")
            .extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::writer::MakeWriter<'a> for WarnCapture {
    type Writer = WarnCapture;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// The capture subscriber: warn level (the degrade line under test is
/// a warn, and the healthy world's silence then asserts an EMPTY
/// capture), `log_internal_errors(false)` as every subscriber of this
/// crate builds with (the fmt layer's own writer-error fallback must
/// stay off, the `logging.rs` module docs' Windows reasoning).
pub(crate) fn warn_capture_subscriber(capture: &WarnCapture) -> impl tracing::Subscriber {
    tracing_subscriber::fmt()
        .with_writer(capture.clone())
        .with_max_level(tracing::Level::WARN)
        .log_internal_errors(false)
        .finish()
}

#[test]
fn a_committed_add_whose_refresh_times_out_warns_the_degrade_once() {
    // T-278's class-set decision (the D-156 addendum): the budget's
    // expiry is one of the three refusal classes the committed arm
    // warns, ONE line per command — the command is the episode. The
    // parked world at the caller (D-156's hung shape: the bus accepts
    // the command, no service consumes it, no ack exists), driven
    // through the real committed arm so the warn the arm owes its own
    // answer is captured on the polling thread.
    let (temp, app, _parked) = add_manual_watch_app_with_budget(HUNG_WORLD_BUDGET);
    let repo = repo_dir(temp.path(), "eunomia-repo");
    let picked = pick_folder(&app, &repo);
    let capture = WarnCapture::new();
    let subscriber = warn_capture_subscriber(&capture);

    tracing::subscriber::with_default(subscriber, || {
        let result = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                DEGRADE_CEILING,
                crate::commands::project_add_manual_impl(app.handle().clone(), picked, None),
            )
            .await
        })
        .expect("the add must answer within the ceiling, not hang — the bound regressed")
        .expect("the add must succeed — the expired refresh is never-fatal aftermath");
        let _ = added_of(result);
    });

    let log = capture.text();
    assert!(
        log.contains(" WARN ")
            && log.contains("os_kind=Some(\"FileWatchTimeout\")")
            && log.contains("the watch refresh after the project mutation degraded"),
        "the budget's expiry must warn the class-only degrade line, got: {log}"
    );
    assert_eq!(
        log.matches(" WARN ").count(),
        1,
        "one degrade line per command — the command is the episode, got: {log}"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn a_committed_add_whose_watch_service_is_gone_warns_the_degrade_once() {
    // The backend-refused world: the bus's receiving half dropped with
    // the init refusal (no service was ever spawned), so the send
    // fails fast and the seam answers `FileWatchGone`. The launch-time
    // init warn is a different episode — this line is the record that
    // THIS add's watch join never happened (the D-156 addendum's
    // first class). TWO adds under one capture: the once-shape
    // ruling's other half (the round-1 review's F4) — the COMMAND is
    // the episode, so a repeat add in the same session re-warns, each
    // is a distinct user answer that degraded, exactly one line per
    // command — in the opposite direction of the
    // `log_rotation_failed`/`file_watch_refused` episode gates (which
    // silence standing refusals of REPEATING producers; the awaited
    // seam answers once per call and its caller owes the line).
    let (temp, app, commands) =
        add_manual_watch_app_with_budget(crate::file_watch::MUTATION_REFRESH_BUDGET);
    drop(commands);
    let repo = repo_dir(temp.path(), "eunomia-repo");
    let picked = pick_folder(&app, &repo);
    let second_repo = repo_dir(temp.path(), "eunomia-second");
    let second_picked = pick_folder(&app, &second_repo);
    let capture = WarnCapture::new();
    let subscriber = warn_capture_subscriber(&capture);

    tracing::subscriber::with_default(subscriber, || {
        for path in [picked, second_picked] {
            let result = tauri::async_runtime::block_on(crate::commands::project_add_manual_impl(
                app.handle().clone(),
                path,
                None,
            ))
            .expect("each add must succeed — the refused refresh is never-fatal aftermath");
            let _ = added_of(result);
        }
    });

    let log = capture.text();
    assert!(
        log.contains(" WARN ")
            && log.matches("os_kind=Some(\"FileWatchGone\")").count() == 2
            && log
                .matches("the watch refresh after the project mutation degraded")
                .count()
                == 2,
        "each add's gone refusal must warn the class-only degrade line, got: {log}"
    );
    assert_eq!(
        log.matches(" WARN ").count(),
        2,
        "one degrade line per command — two adds, two episodes, got: {log}"
    );
    // Windows teardown rule.
    drop(app);
    drop(temp);
}

#[test]
fn a_healthy_add_logs_no_degrade_line() {
    // The no-line policy's caller-side half (the D-156 addendum): the
    // refresh answered Ok — the converged set and the emitted
    // first-observation diff are in place by the time the answer
    // lands — and the capture stays EMPTY at warn level (the D-051
    // mirror policy keeps the journal's info off the file log's warn
    // filter too). The pass counter is the Ok-was-exercised oracle:
    // the startup pass plus the add's own mutation pass — the silence
    // covers a real Ok, not a skipped seam (the D-144 wiring test
    // pins the convergence itself).
    let (temp, app, commands) = add_manual_watch_app();
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    wait_for_watch_passes(&app, 1); // the startup pass over an empty table
    let repo = repo_dir(temp.path(), "eunomia-repo");
    let picked = pick_folder(&app, &repo);
    let capture = WarnCapture::new();
    let subscriber = warn_capture_subscriber(&capture);
    // The healthy world's outer bound: budget + slack — the contract
    // this test drives is the production budget itself, so the ceiling
    // must not contradict it (the round-1 review's F3); a true hang
    // still surfaces through the seam's own budget answering `Err`
    // (reddening the capture and pass-counter assertions below).
    let healthy_ceiling =
        crate::file_watch::MUTATION_REFRESH_BUDGET + std::time::Duration::from_secs(3);

    let answer = tracing::subscriber::with_default(subscriber, || {
        tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                healthy_ceiling,
                crate::commands::project_add_manual_impl(app.handle().clone(), picked, None),
            )
            .await
        })
        .expect("a healthy pass must answer within the budget-plus-slack ceiling")
        .expect("the healthy add must succeed")
    });
    let _ = added_of(answer);

    let log = capture.text();
    assert!(
        log.is_empty(),
        "a healthy add logs nothing at warn level — the no-line policy, got: {log}"
    );
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>()
            .pass_count(),
        2,
        "the add's own refresh ran — the silence covers a real Ok, not a skipped seam"
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn the_file_changed_event_and_its_wiring_are_registered_with_the_specta_builder() {
    // The D-034/D-112 registration-pin rationale: the registration
    // cannot be exercised over the mock runtime (the builder serves
    // `tauri::Wry`), so the source is scanned — the event in
    // `collect_events!`, and every production wiring call site exactly
    // once, in the order the module docs promise (listener before the
    // startup availability recheck).
    let lib = include_str!("lib.rs");
    assert_eq!(
        lib.matches("file_watch::FileChangedEvent").count(),
        1,
        "lib.rs must register the `state://file-changed` event exactly once (§7.10)"
    );
    assert_eq!(
        lib.matches("file_watch::FileWatchState::new").count(),
        1,
        "lib.rs must manage the session state exactly once"
    );
    assert_eq!(
        lib.matches("file_watch::spawn_service").count(),
        1,
        "lib.rs must spawn the service (§5.7's startup point) exactly once"
    );
    assert_eq!(
        lib.matches("file_watch::listen_availability").count(),
        1,
        "lib.rs must subscribe the availability listener exactly once"
    );
    let listen_at = lib
        .find("file_watch::listen_availability")
        .expect("the listener call site must exist");
    let recheck_at = lib
        .find("availability::spawn_recheck")
        .expect("the startup recheck call site must exist");
    assert!(
        listen_at < recheck_at,
        "the listener is registered before the startup availability \
         recheck is spawned — the session's first verdicts cannot miss it"
    );
}

// ---- the after-sync and membership transitions (T-104: the four the
// landed batteries left unpinned — every earlier pin named below) ----

/// T-F13's "between syncs" precondition through the REAL pipeline: one
/// scheme-A project a real `sync_run` has just written (the file, the
/// stored hash, the stamps) under a live watcher whose passes have
/// settled — the world an external edit or deletion lands in. Returns
/// the app world, the target, the project id, the whole file the
/// first run left, and the event wire. Cross-run comparison is the
/// MANAGED BLOCK only (`split_written_target`): every run writes its
/// own marker timestamp, so raw byte equality across runs is never
/// the oracle.
fn synced_world_between_syncs(
    n: usize,
) -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::WebviewWindow<tauri::test::MockRuntime>,
    std::path::PathBuf,
    String,
    String,
    std::sync::mpsc::Receiver<crate::file_watch::FileChangedEvent>,
) {
    let (temp, app, commands) = sync_watch_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        n,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    // The watcher goes live BEFORE the first run so the run's write and
    // its after-sync permit find a consumer: the run's answer no
    // longer waits on the service (T-589/D-532's fire-and-forget),
    // but this test wants the wire quiet at its end, which needs the
    // service converging (the settle probe would degrade on a
    // 10 s budget otherwise).
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1); // the startup pass: no file yet, no flag
    // The first real sync: the file, the hash, the stamps.
    let webview = main_webview(&app);
    let outcome =
        invoke_sync_run(&webview, serde_json::json!(null)).expect("the first run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the non-empty build runs without the D-25 ask");
    };
    assert_eq!(
        summary.projects_written, 1,
        "the creation run wrote the target"
    );
    // Settle, deterministically: the run's write fired the debouncer,
    // and a matching file is silent. The awaited seam runs one more
    // FULL pass and returns its diff — the empty answer IS the
    // "matches its build" proof, and the pass's ack is observed, so
    // anything the pass emitted (nothing) already precedes the wire
    // assert. A debounced batch still pending from the run's write is
    // subsumed by the Refresh, never left to race a 300 ms window.
    let settle_diff =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the settle pass must succeed");
    assert!(
        settle_diff.is_empty(),
        "the freshly synced file matches its build — the settle pass \
         re-diffs empty: {settle_diff:?}"
    );
    assert!(
        events.try_recv().is_err(),
        "the freshly synced file matches its build — no event"
    );
    let synced = std::fs::read_to_string(&target).expect("the synced file must be readable");
    (temp, app, webview, target, project, synced, events)
}

/// Splits a written scheme-A target into `(managed block, marker
/// line)` — the cross-run oracle: every sync writes its own ALG-032
/// marker timestamp, so "the next run left the same build" means the
/// same MANAGED BLOCK, never byte equality across runs (SYNC_MARKER's
/// "the timestamp never decides").
fn split_written_target(bytes: &str) -> (&str, &str) {
    let without_break = bytes
        .strip_suffix('\n')
        .expect("the written file ends with exactly one line break");
    let (body, marker) = without_break
        .rsplit_once("\n\n")
        .expect("the managed block and the marker are separated by a blank line");
    (body, marker)
}

/// Drains the wire until one clearing (`external_changed` and
/// `file_deleted` both false) arrives or the deadline passes, then
/// asserts it is exactly `expected` — the race-free shape of "the
/// state clears" from the T-F13 criterion test: whichever pass emits
/// the clearing (the awaited full pass or the write's own debounced
/// re-read) is a scheduling race, so the facts asserted are "it lands,
/// exactly once, and nothing else does". The "nothing else" half is
/// deterministic: one more FULL pass is awaited through the after-sync
/// seam (its ack observed — the service emits synchronously before it
/// counts the pass), so a re-emitting regression lands on the wire
/// inside that observed pass and the post-probe drain catches it
/// immediately, not inside a fixed settle window.
fn drain_the_clearing(
    app: &tauri::App<tauri::test::MockRuntime>,
    events: &std::sync::mpsc::Receiver<crate::file_watch::FileChangedEvent>,
    expected: crate::file_watch::ProjectFileChange,
) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let mut clearings = Vec::new();
    while clearings.is_empty() {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            break;
        }
        match events.recv_timeout(remaining) {
            Ok(event) => clearings.extend(
                event
                    .changes
                    .into_iter()
                    .filter(|change| !change.external_changed && !change.file_deleted),
            ),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                panic!("the event listener died mid-test")
            }
        }
    }
    assert_eq!(
        clearings,
        vec![expected],
        "the clearing arrives exactly once"
    );
    // … and nothing follows it — the deterministic form: the probe
    // pass's diff must be empty AND the wire must hold nothing after
    // it (both observed through the ack, not a 300 ms window).
    let settled =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the post-clearing settle pass must succeed");
    assert!(
        settled.is_empty(),
        "the cleared world re-diffs to nothing: {settled:?}"
    );
    let mut later = Vec::new();
    while let Ok(event) = events.try_recv() {
        later.extend(event.changes);
    }
    assert!(later.is_empty(), "nothing follows the clearing: {later:?}");
}

#[test]
fn a_real_sync_run_overwrites_the_external_edit_backs_it_up_and_clears_the_state() {
    // T-F13's second sentence, verbatim through the REAL pipeline —
    // the half T-102 could only simulate (the pipeline's own write +
    // hash store + the seam): after a real run's sync, an external
    // edit lights the column (the criterion's first sentence, shown
    // through the carrier, MAIN-028), and the NEXT REAL `sync_run`
    // overwrites the file with the same build bytes, keeps a backup of
    // the external bytes, and clears the state on the same wire — the
    // wire the run's after-sync permit (fire-and-forget since
    // T-589/D-532) and the write's own debounced pass both converge;
    // the permit's PUSH is pinned separately (the parked-bus test in
    // the sync section), and this test pins the convergence over the
    // real pipeline (the `sync_app` doc's "the one test that wants a
    // converging refresh spawns the real service itself" finally has
    // its test).
    let (temp, app, webview, target, project, synced, events) = synced_world_between_syncs(8);

    // The external edit, completely outside the app. The pass-count
    // baseline is captured BEFORE the write: the debounced pass it
    // waits for must be strictly after the baseline, whatever the
    // scheduler does with the 40 ms window (the race-free-facts rule).
    let base = app
        .state::<crate::file_watch::FileWatchState>()
        .pass_count();
    let external = "My own edit, made in an editor.\n";
    std::fs::write(&target, external).expect("the external edit must work");
    wait_for_watch_passes(&app, base + 1);
    assert_eq!(
        events
            .try_recv()
            .expect("the external edit must be reported"),
        crate::file_watch::FileChangedEvent {
            changes: vec![crate::file_watch::ProjectFileChange {
                project_id: project.clone(),
                external_changed: true,
                file_deleted: false,
            }],
        },
        "SYS-008's flag, flipped by the debounced re-read"
    );
    // The criterion's first sentence — "the project SHOWS the
    // externally modified state" — through the real carrier read, in
    // the external-ONLY world: the library never moved, so the dirty
    // flag stays down (SYS-008's independence, this direction).
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert_eq!(columns.len(), 1, "one project in the world");
    assert!(
        columns[0].external_changed && !columns[0].file_deleted,
        "MAIN-028's externally modified column — got {:?}",
        columns[0]
    );
    assert!(
        !columns[0].dirty,
        "the library did not move: the external-only world (SYS-008)"
    );

    // The next sync — the REAL run, no simulation.
    let outcome = invoke_sync_run(&webview, serde_json::json!(null))
        .expect("the overwrite run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the differing file asks no confirmation (D-25 is the empty-build gate)");
    };
    assert_eq!(
        summary.projects_written, 1,
        "the externally edited file was rewritten"
    );
    // T-F13's sentence, clause by clause: the overwrite …
    let rewritten =
        std::fs::read_to_string(&target).expect("the overwritten file must be readable");
    let (rewritten_body, rewritten_marker) = split_written_target(&rewritten);
    let (synced_body, _) = split_written_target(&synced);
    assert_eq!(
        rewritten_body, synced_body,
        "the run left the same managed block (each run writes its own \
         marker timestamp — the build never changed)"
    );
    assert!(
        rewritten_marker.starts_with("<!-- Created by EunomiaSync ")
            && rewritten_marker.ends_with(" -->"),
        "the ALG-032 marker shape, got: {rewritten_marker:?}"
    );
    // … and makes a backup — of the external bytes.
    let backups = sync_backup_files(temp.path());
    assert_eq!(backups.len(), 1, "the overwritten file was backed up");
    assert_eq!(
        std::fs::read(&backups[0]).expect("the copy must be readable"),
        external.as_bytes(),
        "the backup holds the externally edited bytes"
    );
    // … and the state clears through the same wire.
    drain_the_clearing(
        &app,
        &events,
        crate::file_watch::ProjectFileChange {
            project_id: project,
            external_changed: false,
            file_deleted: false,
        },
    );
    // The column shows clean again.
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert!(
        !columns[0].external_changed && !columns[0].file_deleted,
        "MAIN-028's column cleared by the real run — got {:?}",
        columns[0]
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn a_real_sync_run_recreates_a_deleted_target_and_clears_the_hint() {
    // SYS-009's second sentence, the recreation half, through the REAL
    // pipeline: a synced project whose target is deleted externally
    // shows the hint (the flag itself is pinned by the earlier
    // battery), and the NEXT REAL run recreates the file with the same
    // build bytes — nothing to back up, the file was gone — and clears
    // the hint on the same wire. The deleted→clean transition was
    // unpinned: the batteries stopped at the flag being set.
    let (temp, app, webview, target, project, synced, events) = synced_world_between_syncs(9);

    // The external deletion. The detection runs through the awaited
    // seam's full pass, not the debounced delivery: the first run's
    // write CREATED this file milliseconds before the helper
    // returned, and a remove inside the same debounce window is
    // cancelled by the debouncer outright (notify-debouncer-full's
    // create-then-remove queue drop) — the fixed settle sleep this
    // test used to sit behind only ever separated the windows by
    // timing luck. The DEBOUNCED delivery of a deletion stays the
    // earlier battery's pin (deleting_a_synced_target_file…, a world
    // where the file's create window is long closed); this test's
    // own subject is the recreation, so the seam's deterministic
    // pass answers the hint here — its ack observed, the diff the
    // oracle, the event on the wire before the assert runs.
    std::fs::remove_file(&target).expect("the external deletion must work");
    // The detection pass: the awaited seam GUARANTEES a classifying
    // pass ran over the deleted world — the removal's own debounced
    // delivery is not waitable (a create-then-remove pair inside one
    // debounce window is cancelled outright by the debouncer, while
    // a removal whose create window had already closed — the settle
    // probe is a DB round-trip, not a clock — is a live event that
    // can win this call's race). Whichever pass classified first
    // owns the single emission (the diff contract); the seam never
    // answers anything but the hint or the empty diff.
    let deletion_hint = crate::file_watch::ProjectFileChange {
        project_id: project.clone(),
        external_changed: false,
        file_deleted: true,
    };
    let deletion_diff =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the deletion's full pass must succeed");
    assert!(
        deletion_diff.is_empty() || deletion_diff == vec![deletion_hint.clone()],
        "the seam answers the hint or nothing — the debounced removal \
         pass may have won the race: {deletion_diff:?}"
    );
    assert_eq!(
        next_flagged_changes(&events),
        vec![deletion_hint],
        "SYS-009's hint for a file a sync once left behind"
    );
    // … and nothing follows the hint — the duplicate-emission teeth
    // the old settle window gave this spot, kept deterministic: the
    // probe pass's completion is observed, so a re-emitting
    // regression lands on the wire before the assert runs.
    let post_hint =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the post-hint settle pass must succeed");
    assert!(
        post_hint.is_empty(),
        "the deleted world re-diffs to nothing: {post_hint:?}"
    );
    assert!(events.try_recv().is_err(), "nothing follows the hint");

    // The next sync recreates it (this is scheme A; C writes the same
    // way, B would skip with E_MARKERS_INVALID — the pipeline's own
    // pinned half).
    let outcome = invoke_sync_run(&webview, serde_json::json!(null))
        .expect("the recreation run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the non-empty build asks no confirmation");
    };
    assert_eq!(
        summary.projects_written, 1,
        "a missing A/C target is written, not skipped (OUT-005)"
    );
    let recreated = std::fs::read_to_string(&target).expect("the recreated file must be readable");
    let (recreated_body, recreated_marker) = split_written_target(&recreated);
    let (synced_body, _) = split_written_target(&synced);
    assert_eq!(
        recreated_body, synced_body,
        "the recreation left the same managed block (its own marker \
         timestamp — the build never changed)"
    );
    assert!(
        recreated_marker.starts_with("<!-- Created by EunomiaSync ")
            && recreated_marker.ends_with(" -->"),
        "the ALG-032 marker shape, got: {recreated_marker:?}"
    );
    assert!(
        sync_backup_files(temp.path()).is_empty(),
        "a deleted file has nothing to back up"
    );
    // The hint clears through the same wire, and the column with it.
    drain_the_clearing(
        &app,
        &events,
        crate::file_watch::ProjectFileChange {
            project_id: project,
            external_changed: false,
            file_deleted: false,
        },
    );
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert!(
        !columns[0].external_changed && !columns[0].file_deleted,
        "SYS-009's hint cleared by the real run — got {:?}",
        columns[0]
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn an_archived_projects_edits_no_longer_reach_the_wire_while_its_active_sibling_reports() {
    // SYS-007's third removal rule — "removed when a project is
    // archived" — the one membership transition no battery had pinned
    // end to end (the record-level prune and the carrier row rule are
    // pinned; the transition's observable never was): a project
    // archived between passes leaves the classified world on the next
    // full pass (the active-only snapshot prunes it, its routing entry
    // goes), so later edits to ITS file never reach the wire — while
    // its ACTIVE sibling's edit in the same window still reports. The
    // archive goes through the store directly (the command exists,
    // T-108, but the archive is the world's PRE-state here — the
    // archived-row test's precedent); the full pass is driven by
    // the awaited probe seam, the same Refresh every full pass runs.
    let (temp, app, commands) = file_watch_app();
    let database = watch_database_of(&app);
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let marker = eunomia_core::creation_marker::creation_marker_line(
        eunomia_core::creation_marker::MarkerTime {
            year: 2026,
            month: 11,
            day: 22,
            hour: 11,
            minute: 0,
            second: 0,
        },
        None,
        0,
    );
    let synced = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &marker,
    );
    let seed_synced = |name: &'static str, key: &'static str| {
        let root = repo_dir(temp.path(), name);
        let target = root.join("AGENTS.md");
        std::fs::write(&target, &synced).expect("the synced fixture must work");
        let id = seed_watched_project(
            &database,
            root.display().to_string(),
            key,
            eunomia_store::settings::Scheme::A,
        );
        seed_assigned_instruction(&database, id.clone(), name, "Be brief.");
        simulate_sync_hash(
            &database,
            id.clone(),
            eunomia_core::hash::build_hash(
                eunomia_core::project::Scheme::A,
                &target,
                eunomia_core::project::ExtraFilePair {
                    local: off,
                    project: off,
                },
                "Be brief.",
            ),
        );
        (id, target)
    };
    let (alpha, alpha_target) = seed_synced("alpha", "/alpha");
    let (bravo, bravo_target) = seed_synced("bravo", "/bravo");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    wait_for_watch_passes(&app, 1);
    assert!(
        events.try_recv().is_err(),
        "two matching files are silent at startup"
    );

    // Archive alpha between passes — the store call the future archive
    // command will run (the shared helper).
    let archived_project = archive_project(&database, alpha);
    assert!(
        matches!(
            archived_project.state,
            eunomia_store::projects::ProjectState::Archived
        ),
        "the store confirmed the archive"
    );
    let diff =
        tauri::async_runtime::block_on(crate::file_watch::refresh_after_mutation(app.handle()))
            .expect("the full pass must succeed");
    assert!(
        diff.is_empty(),
        "the prune is silent — an archived project has no column: {diff:?}"
    );

    // Both files edited externally in the same window: only the active
    // sibling may report. Bravo's marking is collected through the
    // canonical deadline wait — the pass counter alone cannot name
    // WHICH pass carries it (a pending delivery can satisfy a count
    // first), so the write's own debounced pass delivering it is
    // bounded by the 5 s deadline, not by an instantaneous drain.
    std::fs::write(&alpha_target, "Edited in an editor.\n")
        .expect("the archived project's edit must work");
    std::fs::write(&bravo_target, "Edited in an editor.\n")
        .expect("the active project's edit must work");
    assert_eq!(
        next_flagged_changes(&events),
        vec![crate::file_watch::ProjectFileChange {
            project_id: bravo.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "only the active sibling's edit reaches the wire — the archived \
         project's events no longer do (SYS-007's removal; the set \
         convergence itself is the fs crate's `set_files` pin, \
         unreachable from this layer — `spawn_service` builds its own \
         watcher)"
    );
    // Alpha's absence and the exactly-once shape, deterministically:
    // a FilesChanged batch carrying BOTH paths — bravo is the control
    // lane (its route guarantees the partial pass runs and is
    // OBSERVED through the counter), and alpha's path rides the same
    // batch, so a stale route for the archived project would re-read
    // its edit and emit inside the observed pass. The routing drop —
    // the prune pass rebuilt the table — is SYS-007's removal rule,
    // and bravo's re-read is a no-diff silence, so the correct world
    // drains to nothing.
    let flush_base = app
        .state::<crate::file_watch::FileWatchState>()
        .pass_count();
    // The a19fe45 class (file_watch/pass.rs's own battery doc): the
    // routing table keys the RESOLVED path spelling, while the
    // fixture paths are the raw tempdir spelling — /var vs
    // /private/var on macOS, the resolved-vs-env form on Windows —
    // so a manual FilesChanged carrying the raw spelling would miss
    // the route, run no pass, and hang the wait. Canonicalized here
    // exactly as the sec003 suite canonicalizes its picks.
    let routed_alpha = eunomia_fs::paths::canonicalize(&alpha_target)
        .expect("the alpha fixture must canonicalize");
    let routed_bravo = eunomia_fs::paths::canonicalize(&bravo_target)
        .expect("the bravo fixture must canonicalize");
    app.state::<crate::file_watch::FileWatchState>().trigger(
        crate::file_watch::Command::FilesChanged(vec![routed_alpha, routed_bravo]),
    );
    wait_for_watch_passes(&app, flush_base + 1);
    let mut later = Vec::new();
    while let Ok(event) = events.try_recv() {
        later.extend(event.changes);
    }
    assert!(
        later.is_empty(),
        "the archived project's edit never reaches the wire and the \
         active sibling's marking arrives exactly once: {later:?}"
    );
    // The carrier agrees: the default read carries the active column
    // only, and it shows the edit.
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert_eq!(columns.len(), 1, "the archived row left the default read");
    assert_eq!(columns[0].project.id, bravo);
    assert!(
        columns[0].external_changed,
        "the active sibling's column shows the edit — got {:?}",
        columns[0]
    );
    // Windows teardown rule.
    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

/// [`file_watch_app`]'s world plus the dirty service's state managed:
/// the SYS-008 independence pin needs BOTH verdicts live on one
/// carrier row — the watch service's `external_changed` and the dirty
/// service's `dirty` — each recorded by its own pass over its own
/// oracle. Both service buses are returned **unspawned** (the
/// [`sync_watch_app`] shape): the world must be seeded BEFORE either
/// service goes live, so the dirty service's startup pass records the
/// seeded world's verdict — a baseline read of a RECORDED clean
/// verdict, not the absent-≡-clean default.
fn dirty_watch_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
    tauri::async_runtime::Receiver<crate::dirty_recalc::Trigger>,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::projects_list])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    let (watch_state, commands) = crate::file_watch::FileWatchState::new();
    app.manage(watch_state);
    let (dirty_state, triggers) = crate::dirty_recalc::DirtyState::new();
    app.manage(dirty_state);
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::file_watch::FileChangedEvent,
            crate::availability::ProjectAvailabilityEvent,
            crate::dirty_recalc::DirtyEvent,
        ])
        .mount_events(&app);
    (temp, app, commands, triggers)
}

/// Waits until the dirty service ran `at_least` passes — the dirty
/// twin of [`wait_for_watch_passes`] (the same counter rationale: an
/// empty diff is silent on the wire, so the counter is the only
/// deterministic "a pass happened").
fn wait_for_dirty_passes(app: &tauri::App<tauri::test::MockRuntime>, at_least: u64) {
    let state = app.state::<crate::dirty_recalc::DirtyState>();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        let passes = state.pass_count();
        if passes >= at_least {
            return;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "the dirty service ran only {passes} passes, waiting for {at_least}"
        );
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

#[test]
fn a_project_can_be_dirty_and_externally_modified_at_once() {
    // SYS-008's last sentence (DB-021): "It is independent of the
    // dirty flag: a project can be dirty, externally modified, or
    // both." The both-world, unpinned until now (the T-F13 criterion
    // test pins the external-only world; the dirty suite pins dirty
    // worlds with no watch service live): the library moves under a
    // synced project (the dirty oracle — the current build's hash vs
    // the stored one) AND the file is edited outside the app (the
    // watch oracle — the file vs the current build). Two independent
    // services, two independent oracles, ONE carrier row carrying both
    // flags: neither verdict may suppress the other.
    let (temp, app, commands, triggers) = dirty_watch_app();
    let database = watch_database_of(&app);
    let root = repo_dir(temp.path(), "both");
    let target = root.join("AGENTS.md");
    let project_id = seed_watched_project(
        &database,
        root.display().to_string(),
        "/both",
        eunomia_store::settings::Scheme::A,
    );
    seed_assigned_instruction(&database, project_id.clone(), "Style", "Be brief.");
    // The synced world: the file a sync would leave, the hash it
    // would store (the T-F13 fixture shape).
    let off = eunomia_core::project::ExtraFile {
        enabled: false,
        position: eunomia_core::project::ExtraFilePosition::End,
    };
    let synced_file = eunomia_core::target_file::build_content(
        eunomia_core::project::Scheme::A,
        "Be brief.",
        &eunomia_core::extra_files::extra_file_lines(
            eunomia_core::project::BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: off,
                local: off,
            },
        ),
        &eunomia_core::creation_marker::creation_marker_line(
            eunomia_core::creation_marker::MarkerTime {
                year: 2026,
                month: 11,
                day: 21,
                hour: 9,
                minute: 30,
                second: 5,
            },
            None,
            0,
        ),
    );
    std::fs::write(&target, &synced_file).expect("the synced fixture must work");
    simulate_sync_hash(
        &database,
        project_id.clone(),
        eunomia_core::hash::build_hash(
            eunomia_core::project::Scheme::A,
            &target,
            eunomia_core::project::ExtraFilePair {
                local: off,
                project: off,
            },
            "Be brief.",
        ),
    );
    // Both services go live over the SEEDED world (the harness returns
    // their buses unspawned for exactly this ordering), and each runs
    // its startup pass over it: the baseline row must read RECORDED
    // verdicts — a wrong simulated hash would flip the baseline dirty
    // right here, before any cause exists.
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    let events = listen_file_changed(&app);
    crate::dirty_recalc::spawn_service(app.handle().clone(), triggers);
    wait_for_watch_passes(&app, 1);
    assert!(
        events.try_recv().is_err(),
        "the matching file emits nothing at startup"
    );
    wait_for_dirty_passes(&app, 1);
    let webview = main_webview(&app);
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert_eq!(columns.len(), 1, "one project in the world");
    assert!(
        !columns[0].dirty && !columns[0].external_changed,
        "the synced baseline: neither flag — got {:?}",
        columns[0]
    );

    // Both causes, independently: the library gains an instruction
    // (dirty's cause) and the file is edited by hand (external's
    // cause). The dirty trigger is the commit-hook seam's permit —
    // the documented test way to fire a pass (this harness installs
    // no hook on its own handle); the watch pass is observed through
    // its own event, the deterministic proof it ran and recorded (a
    // pass-count baseline captured here would race the 40 ms
    // debounce).
    seed_assigned_instruction(&database, project_id.clone(), "Tone", "Be terse.");
    std::fs::write(&target, "Hand-edited while unsynced.\n").expect("the external edit must work");
    let dirty_base = app.state::<crate::dirty_recalc::DirtyState>().pass_count();
    app.state::<crate::dirty_recalc::DirtyState>()
        .trigger(crate::dirty_recalc::Trigger::Commit);
    wait_for_dirty_passes(&app, dirty_base + 1);
    assert_eq!(
        events
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("the external edit must flip the watch verdict"),
        crate::file_watch::FileChangedEvent {
            changes: vec![crate::file_watch::ProjectFileChange {
                project_id: project_id.clone(),
                external_changed: true,
                file_deleted: false,
            }],
        },
        "the watch oracle spoke — independent of the dirty pass beside it"
    );

    // SYS-008's "or both": one row, both flags, each from its own
    // oracle — and the watch flags stay mutually exclusive.
    let columns = invoke_projects_list(&webview, serde_json::Value::Null)
        .expect("the carrier read must succeed");
    assert!(
        columns[0].dirty,
        "the library moved since the sync — DB-021's unsynced changes"
    );
    assert!(
        columns[0].external_changed,
        "the file no longer matches the current build — SYS-008's own oracle"
    );
    assert!(
        !columns[0].file_deleted,
        "the file exists — the watch flags stay mutually exclusive"
    );
    // Windows teardown rule: both services' tasks release their
    // handles before the roots go (the watch seam, T-342's shape; the
    // dirty seam, D-267's — this test spawned both).
    stop_watch_service(app.handle());
    tauri::async_runtime::block_on(app.state::<crate::dirty_recalc::DirtyState>().shutdown());
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// `sync_run` (T-118, §7.10 Sync module, §9.4 the pipeline, D-25,
// SYS-004/SYS-005, MAIN-024/030)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the whole pipeline serves: the
/// command registered over the mock runtime, a fresh database in a
/// temp root, and every managed state the run's seams read — the flag
/// (SYS-004), `DataRoot` (the §5.5 tree phases 1/2/4 write into), the
/// availability cache (the DB-032 checkpoint inside the run), the
/// dirty cache (the after-commit pass), and the watch state (the
/// after-sync refresh). The watch bus's RECEIVING half is dropped on
/// purpose: with no service spawned the fire-and-forget refresh
/// permit is dropped by the dead bus — the silent never-fatal
/// aftermath every test here runs under (T-589/D-532: the run's
/// answer never waits on the service); the positive
/// proof — a run whose refresh CONVERGES — runs in the watch
/// section's [`sync_watch_app`] with the real service live
/// (the `add_manual_app` wording's precedent). This is a delegating
/// wrapper (the `file_watch_app_with_budget` shape): the shared body
/// is [`sync_watch_app`]'s.
fn sync_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let (temp, app, _no_service) = sync_watch_app();
    (temp, app)
}

/// The [`sync_app`] world widened for the watcher's after-sync
/// transitions (T-104) — and the SHARED body [`sync_app`] delegates
/// to: every state the run's seams read, `projects_list` registered
/// beside `sync_run` (the MAIN-028 carrier read; registering a
/// command a plain sync test never calls changes nothing) and the
/// sync reads `sync_status`/`sync_last_result` registered beside
/// them (T-121 — the same posture), and the
/// watch command bus's receiving half returned **unspawned**: a test
/// that wants the run's refresh consumed spawns the service itself
/// (a bus nobody consumes is fine for `sync_run` — the permit is
/// fire-and-forget and the drop is the silent aftermath — but a
/// wedged-consumer world for the fire-and-forget pin keeps it
/// unconsumed deliberately).
#[test]
fn the_watch_service_stops_on_the_teardown_seam() {
    // T-342's seam, driven directly: a live service is stopped, the
    // call returns only after the loop's ack, and a second stop is the
    // quiet no-op (the bus's receiving half went with the task — a
    // stop with no consumer must not wait). A broken ack path hangs
    // the first call instead of passing silently.
    let (temp, app, commands) = sync_watch_app();
    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    wait_for_watch_passes(&app, 1);

    let state = || app.state::<crate::file_watch::FileWatchState>();
    assert!(state().service_alive(), "the spawned task holds the bus");

    stop_watch_service(app.handle());

    assert!(
        !state().service_alive(),
        "the stop's ack comes after the task dropped its receiving half — \
         a task that acked but kept running would still hold it"
    );
    // A second stop finds no consumer and returns instead of waiting —
    // the seam's own no-op contract.
    stop_watch_service(app.handle());

    drop(app);
    drop(temp);
}

#[test]
fn a_sync_run_answer_never_waits_on_the_watch_service() {
    // T-589/D-532's headline shape, at the command seam: the run row
    // is terminal and the SYS-004 flag is released BEFORE the
    // after-sync refresh, so the answer must not depend on the watch
    // service answering. The parked-bus world (the D-137 hang shape):
    // the bus's receiving half is held ALIVE but never consumed — a
    // send succeeds (capacity), an ack never exists — exactly the
    // world the pre-T-589 unbounded await parked `sync_run` in
    // forever. The fire-and-forget permit lands on the bus and the
    // run answers; the watchdog (the sync_phase1_tests precedent)
    // turns a regression — any restored wait on the service — into
    // THIS test failing loudly instead of hanging the harness.
    let (temp, app, commands) = sync_watch_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (_project, _repo) = sync_repo_project(
        &app,
        &repos,
        589,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &_project, "Be brief.");

    let run_app = app.app_handle().clone();
    let (settled, watchdog) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        let outcome = tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            run_app,
            None,
            crate::sync::state::CancelToken::new(),
            crate::sync::run::SyncRunSeams::production(),
        ));
        settled.send(outcome).expect("the channel must be alive");
    });
    let outcome = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
        Ok(outcome) => outcome,
        Err(_) => panic!(
            "the after-sync seam regressed: the run did not settle within \
             60 s — its answer is waiting on the watch service again"
        ),
    };
    let crate::sync::run::SyncRunOutcome::Completed { summary } =
        outcome.expect("the parked watch service must not stop the run")
    else {
        panic!("the run completes");
    };
    assert_eq!(
        (summary.verdict.as_str(), summary.projects_total),
        ("success", 1),
        "the run wrote its project and answered"
    );

    // The permit the run left behind: exactly one fire-and-forget
    // `Refresh` on the parked bus (no ack sender — no caller waits),
    // and nothing else queued by the answer.
    let mut commands = commands;
    match commands.try_recv() {
        Ok(crate::file_watch::Command::Refresh { done }) => assert!(
            done.is_none(),
            "the after-sync permit is fire-and-forget: done must be None"
        ),
        Ok(crate::file_watch::Command::AvailabilityRefresh)
        | Ok(crate::file_watch::Command::DirRemoved(_))
        | Ok(crate::file_watch::Command::FilesChanged(_))
        | Ok(crate::file_watch::Command::Shutdown { .. }) => {
            panic!("the run's after-sync trigger must push a plain Refresh");
        }
        Err(_) => panic!("the run must leave its refresh permit on the bus"),
    }
    assert!(
        commands.try_recv().is_err(),
        "the fire-and-forget seam pushes exactly one permit"
    );

    // The worker finished its send; joining only reaps it.
    worker.join().expect("the sync worker must not panic");
    drop(app);
    drop(temp);
}

#[cfg(unix)]
#[test]
fn a_fifo_target_skips_the_project_and_never_wedges_the_watch_service() {
    // The audit's P1 scenario end to end (T-589/D-532's "Проверка"): a
    // registered repository whose target file is a FIFO. The startup
    // watch pass completes over it (the resolution refuses the entry
    // kind and the pass never reads it — a read-through regression
    // parks the service HERE, at the pass counter the test waits on);
    // `sync_run` completes with the FIFO project skipped under the
    // unavailability row's class-only message in the log; the service
    // stays alive and converges the healthy sibling's verdict.
    let (temp, app, commands) = sync_watch_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (fifo, fifo_repo) = sync_repo_project(
        &app,
        &repos,
        590,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    let (healthy, healthy_repo) = sync_repo_project(
        &app,
        &repos,
        591,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &fifo, "Be brief.");
    sync_seed_instruction(&app, &healthy, "Be brief.");
    // mkfifo(1) builds the fixture std cannot create — the
    // environment owns the fixture (the D-131 posture).
    let status = std::process::Command::new("mkfifo")
        .arg(fifo_repo.join("AGENTS.md"))
        .status()
        .expect("running mkfifo must work");
    assert!(status.success(), "mkfifo must create the fixture");
    // The healthy sibling's target pre-exists and differs from its
    // build — the pass must report it (the one verdict the FIFO
    // project must not dilute).
    std::fs::write(healthy_repo.join("AGENTS.md"), b"An editor left this.\n")
        .expect("the pre-existing target must be writable");

    crate::file_watch::spawn_service(app.handle().clone(), commands, WATCH_DEBOUNCE)
        .expect("the watcher must start");
    // The startup pass over the FIFO world: it must COMPLETE (the
    // deadline here is the "Refresh завершается" pin — the read
    // through a refused resolution is exactly what parked the service
    // before T-589).
    wait_for_watch_passes(&app, 1);
    assert_eq!(
        app.state::<crate::file_watch::FileWatchState>().snapshot(),
        vec![crate::file_watch::ProjectFileChange {
            project_id: healthy.clone(),
            external_changed: true,
            file_deleted: false,
        }],
        "the FIFO project contributed no verdict (flags kept, never a \
         guess); the healthy sibling is reported"
    );

    // The run: phase 1 skips the FIFO project with the class-only
    // message in the log, writes the healthy one, and the
    // fire-and-forget after-sync permit leaves the service converging
    // (pass 2). The capture runs on this thread — the skip lines log
    // in the command body (sync/run.rs's loop right after phase 1).
    let capture = WarnCapture::new();
    let subscriber = warn_capture_subscriber(&capture);
    let run_app = app.app_handle().clone();
    let outcome = tracing::subscriber::with_default(subscriber, || {
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            run_app,
            None,
            crate::sync::state::CancelToken::new(),
            crate::sync::run::SyncRunSeams::production(),
        ))
    })
    .expect("the FIFO project must skip, never stop the run");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the run completes");
    };
    assert_eq!(
        (summary.verdict.as_str(), summary.projects_total),
        ("partial", 2),
        "one written, one skipped — the §9.4 verdict vocabulary's \
         partial, the skip is deliberate"
    );
    assert_eq!(summary.projects_skipped, 1);
    let log = capture.text();
    assert!(
        log.contains("the target entry is not a regular file")
            && log.contains("E_PROJECT_UNAVAILABLE"),
        "the skip's class-only §10 line names the unavailability row: {log}"
    );

    // The service is alive and its passes keep completing over the
    // FIFO world (debounced and full alike — which passes exactly ran
    // is the counter's, not this assert's, business; the permit's
    // push is pinned by the parked-bus test).
    wait_for_watch_passes(&app, 2);
    assert!(
        app.state::<crate::file_watch::FileWatchState>()
            .service_alive(),
        "the service survived the FIFO world"
    );

    stop_watch_service(app.handle());
    drop(app);
    drop(temp);
}

#[test]
fn five_unavailable_projects_log_five_distinguishable_skip_lines_and_failure_carries_its_path() {
    // T-639/D-638 (spec §10: "every error is written to the log with
    // its code, project, path, and OS code"). Five unavailable
    // projects must produce five distinguishable skip lines — each
    // with its own project id and frozen target path — not five
    // identical ones; the failing write beside them names its own
    // project id and frozen target path through the real phase-3
    // failure consumer.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let mut unavailable = Vec::new();
    for n in 1..=5 {
        let (project, repo) = sync_repo_project(
            &app,
            &repos,
            n,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        sync_seed_instruction(&app, &project, "Be brief.");
        let target = repo.join("AGENTS.md");
        std::fs::remove_dir_all(&repo).expect("removing the fixture folder must work");
        unavailable.push((project, target));
    }
    let (failed, failed_repo) = sync_repo_project(
        &app,
        &repos,
        6,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &failed, "Be terse.");
    let failed_target = failed_repo.join("AGENTS.md");
    std::fs::write(&failed_target, b"old failing bytes")
        .expect("the failing fixture target must be writable");
    let failed_resolved = eunomia_fs::paths::canonicalize(&failed_target)
        .expect("the failing fixture target must canonicalize");
    let anchored_write = crate::sync::run::SyncRunSeams::production().write;
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            if target == failed_resolved.as_path() {
                Err::<eunomia_fs::atomic::WrittenFile, _>(
                    eunomia_fs::atomic::AtomicWriteError::FileLocked(
                        eunomia_fs::atomic::FileLockedFailure {
                            path: target.to_path_buf(),
                            source: std::io::Error::from_raw_os_error(32),
                            cleanup: None,
                        },
                    ),
                )
            } else {
                anchored_write(target, contents)
            }
        }),
    };

    let capture = WarnCapture::new();
    let subscriber = warn_capture_subscriber(&capture);
    let run_app = app.app_handle().clone();
    let outcome = tracing::subscriber::with_default(subscriber, || {
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            run_app,
            None,
            crate::sync::state::CancelToken::new(),
            seams,
        ))
    })
    .expect("the run completes over its per-project refusals");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("a completed run answers its summary");
    };
    assert_eq!(
        (summary.projects_skipped, summary.projects_failed),
        (5, 1),
        "five unavailable projects skipped, one write failed"
    );
    let log = capture.text();
    let skip_lines: Vec<&str> = log
        .lines()
        .filter(|line| line.contains("a project of the run was skipped"))
        .collect();
    assert_eq!(
        skip_lines.len(),
        5,
        "one skip line per unavailable project, got: {log}"
    );
    let distinct: std::collections::BTreeSet<&str> = skip_lines.iter().copied().collect();
    assert_eq!(
        distinct.len(),
        5,
        "five unavailable projects must log five distinguishable lines, got: {log}"
    );
    for (project, target) in &unavailable {
        let id_field = format!("project=\"{project}\"");
        let path_field = format!("path={}", target.display());
        let mut matching = skip_lines
            .iter()
            .filter(|line| line.contains(&id_field) && line.contains(&path_field));
        let line = matching.next().unwrap_or_else(|| {
            panic!(
                "no skip line names project {project} and frozen target path {}: {log}",
                target.display()
            )
        });
        assert!(
            matching.next().is_none(),
            "exactly one skip line per project id {project}: {log}"
        );
        assert!(
            line.contains("code=\"E_PROJECT_UNAVAILABLE\"") && line.contains("os_code=Some("),
            "the skip line carries the §10 code and OS code: {line}"
        );
    }
    let failure_lines: Vec<&str> = log
        .lines()
        .filter(|line| line.contains("a project's write of the run was refused"))
        .collect();
    assert_eq!(
        failure_lines.len(),
        1,
        "one failure line for the refused write, got: {log}"
    );
    let failure_line = failure_lines[0];
    assert!(
        failure_line.contains(&format!("project=\"{failed}\""))
            && failure_line.contains(&format!("path={}", failed_target.display()))
            && failure_line.contains("code=\"E_FILE_LOCKED\"")
            && failure_line.contains("os_code=Some(32)"),
        "the failure line carries §10's code, project, frozen target path \
         and OS code, got: {failure_line}"
    );
    drop(app);
    drop(temp);
}

/// Stops the watch service a test spawned and waits until its handles
/// are released (T-342's teardown seam): the task otherwise keeps the
/// `AppHandle`, the `Db` and the temp data root alive to process exit,
/// which leaks one root per suite run.
pub(crate) fn stop_watch_service<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    tauri::async_runtime::block_on(app.state::<crate::file_watch::FileWatchState>().shutdown());
}

fn sync_watch_app() -> (
    tempfile::TempDir,
    tauri::App<tauri::test::MockRuntime>,
    tauri::async_runtime::Receiver<crate::file_watch::Command>,
) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::sync_run,
            crate::commands::projects_list,
            crate::sync::cancel::sync_cancel,
            crate::sync::close::sync_confirm_exit,
            crate::sync::reads::sync_status,
            crate::sync::reads::sync_last_result
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(crate::sync::state::SyncCancelSlot::new());
    // The write-in-flight gate phase 3's per-project guard announces
    // each write unit on, the close-confirmation latch
    // `sync_confirm_exit` takes, and the ask event mounted the way
    // the wiring's builder mounts it (T-123/D-219 — the states
    // `setup` manages beside the slot, plus the event the close seam
    // emits; an unmounted event's emit PANICS on the mock runtime,
    // the D-202-verified fact).
    app.manage(crate::sync::state::SyncWriteGate::new());
    app.manage(crate::sync::close::SyncCloseState::new());
    app.manage(crate::availability::AvailabilityState::new());
    app.manage(crate::dirty_recalc::DirtyState::new().0);
    let (watch_state, commands) = crate::file_watch::FileWatchState::new();
    app.manage(watch_state);
    tauri_specta::Builder::<tauri::test::MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::availability::ProjectAvailabilityEvent,
            crate::sync::progress::SyncProgressEvent,
            crate::dirty_recalc::DirtyEvent,
            crate::file_watch::FileChangedEvent,
            crate::sync::close::SyncCloseConfirmationEvent,
        ])
        .mount_events(&app);
    (temp, app, commands)
}

/// The ALG-032 example marker, verbatim — the old-run fixture shape the
/// `unchanged` comparisons recognize (the timestamp never decides).
const SYNC_MARKER: &str =
    "<!-- Created by EunomiaSync 2026-11-17 14:03:22 Europe/Prague +01:00 -->";

/// The managed database handle.
fn sync_database_of(app: &tauri::App<tauri::test::MockRuntime>) -> crate::db::Db {
    use tauri::Manager;
    app.state::<crate::db::Db>().inner().clone()
}

/// Creates a real repository folder (`repos/repo-<n>` with a `.git`
/// directory) and seeds its project row with the canonical path (the
/// `sync_phase1_tests.rs` shape: the DB-030 posture the target-path
/// resolution contracts on). Returns `(project_id, repo_path)`.
fn sync_repo_project(
    app: &tauri::App<tauri::test::MockRuntime>,
    repos: &std::path::Path,
    n: usize,
    scheme: eunomia_store::settings::Scheme,
    base_name: eunomia_store::settings::BaseName,
) -> (String, std::path::PathBuf) {
    use eunomia_store::projects::{AddedVia, NewProject};
    let repo = repos.join(format!("repo-{n}"));
    std::fs::create_dir(&repo).expect("the repository folder must be creatable");
    std::fs::create_dir(repo.join(".git")).expect("the .git directory must be creatable");
    let canonical =
        eunomia_fs::paths::canonicalize(&repo).expect("canonicalizing the fresh repo must work");
    let path = Box::leak(canonical.to_string_lossy().into_owned().into_boxed_str());
    let id = tauri::async_runtime::block_on(sync_database_of(app).run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &NewProject {
                path,
                path_key: path,
                name: Box::leak(format!("Project {n}").into_boxed_str()),
                label: Box::leak(format!("P{n}").into_boxed_str()),
                color: "blue",
                description: "",
                added_via: AddedVia::Manual,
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
/// to the project (the `sync_phase1_tests.rs` shape): the project's
/// built managed text is then `content` verbatim. The title carries a
/// process-wide counter — visible titles are unique in the library.
fn sync_seed_instruction(
    app: &tauri::App<tauri::test::MockRuntime>,
    project_id: &str,
    content: &'static str,
) {
    static SEEDED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let seeded = SEEDED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let title: &'static str = Box::leak(format!("Be brief {seeded}").into_boxed_str());
    let project_id = project_id.to_owned();
    tauri::async_runtime::block_on(sync_database_of(app).run(move |tx| {
        let item = eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        let variant = eunomia_store::library::create_variant(
            tx,
            &eunomia_store::library::NewVariant {
                instruction_id: &item.id,
                name: "Main",
                content,
                is_main: true,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        eunomia_store::library::assign(
            tx,
            &eunomia_store::library::NewAssignment {
                project_id: &project_id,
                instruction_id: &item.id,
                variant_id: &variant.id,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        Ok(())
    }))
    .expect("seeding the assigned instruction must work");
}

/// The run row through the app's database (the assertion-side read).
fn sync_run_row(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> eunomia_store::sync_runs::SyncRun {
    let database = sync_database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::sync_runs::get(tx, &run_id)
            .map_err(crate::db::sync_runs_app_error_for_tests)
            .map(|row| row.expect("the run row must persist"))
    }))
    .expect("reading the run row must work")
}

/// The run's per-project rows, in `sort_order`.
fn sync_run_rows(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> Vec<eunomia_store::sync_runs::SyncRunProject> {
    let database = sync_database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::sync_runs::list_projects(tx, &run_id)
            .map_err(crate::db::sync_runs_app_error_for_tests)
    }))
    .expect("reading the run's rows must work")
}

/// Every run row's `(id, status)` pair, seeded-date order.
fn sync_all_runs(app: &tauri::App<tauri::test::MockRuntime>) -> Vec<(String, String)> {
    let database = sync_database_of(app);
    tauri::async_runtime::block_on(database.run(move |tx| {
        let mut statement = tx
            .prepare("SELECT id, status FROM sync_runs ORDER BY started_at, id")
            .map_err(crate::db::sqlite_error_to_app_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(crate::db::sqlite_error_to_app_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(rows)
    }))
    .expect("reading the runs must work")
}

/// The live run's published cancel token through the managed slot —
/// the EXACT read the `sync_cancel` command (T-120) makes;
/// cancelling the returned clone is cancelling the run's latch (one
/// `Arc`).
fn published_cancel_token(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> Option<crate::sync::state::CancelToken> {
    use tauri::Manager;
    app.state::<crate::sync::state::SyncCancelSlot>().token()
}

/// The no-code spelling census (D-138/T-258): how many run rows carry
/// the EMPTY `error_code` literal. Exactly the two user-shaped stops
/// — the D-25 gate and the cancel point — may produce it; a finished
/// or interrupted run holds NULL, an error abort its §10 literal. The
/// first reader of the cell collapses the spelling
/// (`run_error_code_or_none`); this census pins WHICH rows produce
/// it, so a future writer inventing a third source of "" (or losing
/// one of the two) fails the count.
fn count_empty_run_error_codes(app: &tauri::App<tauri::test::MockRuntime>) -> i64 {
    let database = sync_database_of(app);
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT COUNT(*) FROM sync_runs WHERE error_code = ''",
            [],
            |row| row.get(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("counting the empty-code rows must work")
}

/// One project's `last_synced_*` cells — OUT-020's observable.
fn sync_project_stamps(
    app: &tauri::App<tauri::test::MockRuntime>,
    project_id: &str,
) -> (Option<String>, Option<String>) {
    let database = sync_database_of(app);
    let project_id = project_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT last_synced_at, last_synced_hash FROM projects WHERE id = ?1",
            rusqlite::params![project_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the project's stamps must work")
}

/// The number of journal entries a run wrote (§7.7's per-project plus
/// summary shapes, D-051).
fn sync_journal_count(app: &tauri::App<tauri::test::MockRuntime>, run_id: &str) -> i64 {
    let database = sync_database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT COUNT(*) FROM action_log WHERE sync_run_id = ?1",
            rusqlite::params![run_id],
            |row| row.get(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("counting the run's journal entries must work")
}

/// Every file under the data root's `backups/` tree, recursively — the
/// OUT-019 observable (empty when no copy survived).
fn sync_backup_files(temp: &std::path::Path) -> Vec<std::path::PathBuf> {
    fn walk(folder: &std::path::Path, found: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(folder).expect("the backups tree must be listable") {
            let path = entry.expect("every entry must be readable").path();
            if path.is_dir() {
                walk(&path, found);
            } else {
                found.push(path);
            }
        }
    }
    let mut found = Vec::new();
    walk(&temp.join("backups"), &mut found);
    found.sort();
    found
}

/// Invokes `sync_run` with the given `confirmEmpty` wire value
/// (`null`/`false` omitted the flag, `true` confirmed), deserializing
/// the success payload into the typed DTO.
fn invoke_sync_run(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    confirm_empty: serde_json::Value,
) -> Result<crate::sync::run::SyncRunOutcome, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "sync_run",
            serde_json::json!({ "confirmEmpty": confirm_empty }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::sync::run::SyncRunOutcome>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Drives the pipeline through the body seam with the caller's cancel
/// token and seams (the `dialog_pick_folder_with` split's test half).
fn run_sync_with(
    app: &tauri::App<tauri::test::MockRuntime>,
    confirm_empty: Option<bool>,
    cancel: crate::sync::state::CancelToken,
    seams: crate::sync::run::SyncRunSeams,
) -> Result<crate::sync::run::SyncRunOutcome, crate::errors::AppError> {
    let handle = app.app_handle().clone();
    tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
        handle,
        confirm_empty,
        cancel,
        seams,
    ))
}

/// Invokes `sync_cancel` over the real IPC envelope, deserializing
/// the answer into the typed outcome; errors come back as the
/// serialized `AppError` JSON.
fn invoke_sync_cancel(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<crate::sync::cancel::SyncCancelOutcome, serde_json::Value> {
    match tauri::test::get_ipc_response(
        webview,
        invoke_request("sync_cancel", serde_json::json!({})),
    ) {
        Ok(payload) => Ok(payload
            .deserialize::<crate::sync::cancel::SyncCancelOutcome>()
            .expect("the success payload must deserialize into the outcome DTO")),
        Err(error) => Err(error),
    }
}

/// Takes the one database connection and parks inside its own
/// `Db::run` transaction until released (the availability suite's
/// gate shape): the deterministic park for a run BEFORE its cancel
/// check — a spawned `sync_run_with` parks inside phase 0's snapshot
/// read on the same connection, and the sync flag is observable
/// before the park (phase 0 takes it first), so the rendezvous needs
/// no polling of anything the run has not yet done.
struct DatabaseGate {
    release: std::sync::mpsc::Sender<()>,
    parked: tauri::async_runtime::JoinHandle<Result<(), crate::errors::AppError>>,
}

impl DatabaseGate {
    /// Holds the connection open; returns once the gate's transaction
    /// is genuinely in flight.
    fn hold(app: &tauri::App<tauri::test::MockRuntime>) -> Self {
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let (held_tx, held_rx) = std::sync::mpsc::channel::<()>();
        let database = sync_database_of(app);
        let parked = tauri::async_runtime::spawn(async move {
            database
                .run(move |_transaction| {
                    held_tx
                        .send(())
                        .expect("the test waits for the gate to be held");
                    release_rx
                        .recv()
                        .expect("the test releases the gate before teardown");
                    Ok(())
                })
                .await
        });
        held_rx
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("the gate must reach its transaction");
        Self {
            release: release_tx,
            parked,
        }
    }

    /// Releases the gate and joins its task: the transaction commits,
    /// the connection frees, and the parked run proceeds.
    fn release(self) {
        self.release
            .send(())
            .expect("the gate receiver waits for this release");
        tauri::async_runtime::block_on(self.parked)
            .expect("the gate task must join")
            .expect("the gated operation must commit");
    }
}

// ---------------------------------------------------------------------------
// `sync://progress` (T-119, §7.10's events line, SYS-003, MAIN-026,
// §9.4; D-202): the rate-bounded "k of N" + phase event the pipeline
// emits. The delivery, rate and boundary pins all drive the body seam
// with an injected progress clock — the D-197 seam shape — so every
// assertion is a property of simulated instants, never wall seconds.
// ---------------------------------------------------------------------------

/// Subscribes the typed listener the frontend's generated
/// `events.syncProgress` mirrors (the `listen_progress` shape).
/// Delivery to Rust listeners is synchronous inside `emit` (the
/// availability suite's rule) — which is what makes the sequence
/// assertions below deterministic: the receiver holds every payload
/// the moment `sync_run_with` returns.
fn listen_sync_progress(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> std::sync::mpsc::Receiver<crate::sync::progress::SyncProgressEvent> {
    let (sender, receiver) = std::sync::mpsc::channel();
    tauri_specta::Event::listen(app, move |event| {
        let _ = sender.send(event.payload);
    });
    receiver
}

/// The production seams with ONLY the progress clock injected — the
/// delivery/rate tests' seam (the pipeline is the real one; the rate
/// oracle is the simulated clock).
fn production_seams_with_progress_clock(
    clock: std::sync::Arc<dyn Fn() -> std::time::Instant + Send + Sync>,
) -> crate::sync::run::SyncRunSeams {
    let production = crate::sync::run::SyncRunSeams::production();
    crate::sync::run::SyncRunSeams {
        backup: production.backup,
        write: production.write,
        abort_clock: production.abort_clock,
        progress_clock: clock,
    }
}

/// A progress clock whose every answer advances `step_ms` past the
/// previous one: every report lands a full interval after the last
/// emission, so EVERY report reaches the wire — the delivery
/// oracle's clock (the rate limit is pinned separately, over the
/// frozen clock).
fn jumping_progress_clock(
    step_ms: u64,
) -> std::sync::Arc<dyn Fn() -> std::time::Instant + Send + Sync> {
    let tick = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    let clock = std::sync::Arc::clone(&tick);
    std::sync::Arc::new(move || {
        let step = clock.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::time::Instant::now() + std::time::Duration::from_millis(step * step_ms)
    })
}

/// A progress clock frozen at one instant: every report of a run
/// lands inside the same 100 ms window, so only the FIRST may emit —
/// the rate oracle's clock (SYS-003's bound, exercised through the
/// command's own wiring; the sliding-window battery over a moving
/// simulated clock lives in `sync/progress.rs`'s suite).
fn frozen_progress_clock() -> std::sync::Arc<dyn Fn() -> std::time::Instant + Send + Sync> {
    let instant = std::time::Instant::now();
    std::sync::Arc::new(move || instant)
}

/// Drains every delivered `sync://progress` payload, in emission
/// order, and asserts the stream ends where the receiver does (a
/// late emission would surface as an unexpected extra payload).
fn delivered_sync_progress(
    receiver: &std::sync::mpsc::Receiver<crate::sync::progress::SyncProgressEvent>,
) -> Vec<crate::sync::progress::SyncProgressEvent> {
    let mut delivered = Vec::new();
    while let Ok(payload) = receiver.try_recv() {
        delivered.push(payload);
    }
    delivered
}

#[test]
fn sync_run_emits_the_boundary_and_per_write_progress_events() {
    // The delivery oracle (D-202, SYS-003/MAIN-026): three projects
    // — one kept `unchanged` by a first run, two rewritten after an
    // external edit each — over the REAL phases, with a jumping
    // clock so every report emits. The exact ordered sequence:
    // preflight opens the region at 0 of N; backups and write carry
    // phase 1's decided count (the one unchanged verdict); the two
    // per-write reports advance k one project at a time (the only
    // place k moves WITHIN a phase); finish announces every verdict
    // decided. Nothing emits after finish — the terminal state is
    // the command's ANSWER, the summary (the scan posture).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (alpha, alpha_repo) = sync_repo_project(
        &app,
        &repos,
        21,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &alpha, "Be brief.");
    let (beta, beta_repo) = sync_repo_project(
        &app,
        &repos,
        22,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &beta, "Run the tests.");
    let (gamma, _gamma_repo) = sync_repo_project(
        &app,
        &repos,
        23,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &gamma, "Ship it.");

    // Run 1 (no listener): every project written — the world the
    // second run reads as `unchanged` until an edit says otherwise.
    let webview = main_webview(&app);
    let first =
        invoke_sync_run(&webview, serde_json::json!(null)).expect("the first run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = first else {
        panic!("the first run completes");
    };
    assert_eq!(summary.projects_written, 3);

    // Two external edits: alpha's and beta's files no longer match
    // their builds, so run 2 rewrites them; gamma stays `unchanged`.
    std::fs::write(alpha_repo.join("AGENTS.md"), b"edited outside the app").expect("writable");
    std::fs::write(beta_repo.join("AGENTS.md"), b"edited outside the app").expect("writable");

    let events = listen_sync_progress(&app);
    let outcome = run_sync_with(
        &app,
        None,
        crate::sync::state::CancelToken::new(),
        production_seams_with_progress_clock(jumping_progress_clock(200)),
    )
    .expect("the second run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the second run completes");
    };
    assert_eq!(
        (summary.verdict.as_str(), summary.projects_total),
        ("success", 3),
        "two written, one unchanged"
    );

    // The exact ordered payload sequence (SYS-003's "k of N" and the
    // current phase; the payload vocabulary is §9.4's own words). The
    // world: gamma stayed `unchanged` (k opens at 1), alpha and beta
    // are rewritten (two per-write reports advance k to N).
    use crate::sync::progress::SyncPhaseWire::{Backups, Finish, Preflight, Write};
    let delivered = delivered_sync_progress(&events);
    let shape = |payload: &crate::sync::progress::SyncProgressEvent| {
        (payload.phase, payload.done, payload.total)
    };
    assert_eq!(
        delivered.iter().map(shape).collect::<Vec<_>>(),
        [
            (Preflight, 0, 3),
            (Backups, 1, 3),
            (Write, 1, 3),
            (Write, 2, 3),
            (Write, 3, 3),
            (Finish, 3, 3),
        ],
        "the boundary + per-write sequence, in emission order"
    );
    // Nothing after finish: the terminal state rides the answer.
    assert_eq!(delivered.len(), 6);
    drop(app);
    drop(temp);
}

#[test]
fn sync_run_progress_events_respect_the_rate_limit_over_the_real_pipeline() {
    // The pipeline-level rate pin (SYS-003, the card's own DoD):
    // the SAME run shape as the delivery test — a frozen clock puts
    // every report inside one 100 ms window, so exactly the FIRST
    // report reaches the wire. The run reports six facts (four
    // boundaries + two writes); a bypassed throttle would deliver
    // all six, and the sliding-window bound itself is pinned over
    // the simulated moving clock in `sync/progress.rs`'s suite. No wall
    // seconds anywhere (the D-140 posture).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (alpha, alpha_repo) = sync_repo_project(
        &app,
        &repos,
        31,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &alpha, "Be brief.");
    std::fs::write(alpha_repo.join("AGENTS.md"), b"stale bytes").expect("writable");
    let (beta, beta_repo) = sync_repo_project(
        &app,
        &repos,
        32,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &beta, "Run the tests.");
    std::fs::write(beta_repo.join("AGENTS.md"), b"other stale bytes").expect("writable");

    let events = listen_sync_progress(&app);
    let outcome = run_sync_with(
        &app,
        None,
        crate::sync::state::CancelToken::new(),
        production_seams_with_progress_clock(frozen_progress_clock()),
    )
    .expect("the run must complete");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the run completes");
    };
    assert_eq!(summary.projects_written, 2);

    let delivered = delivered_sync_progress(&events);
    assert_eq!(
        delivered.len(),
        1,
        "six reports inside one interval window: only the first may emit"
    );
    assert_eq!(
        (delivered[0].phase, delivered[0].done, delivered[0].total),
        (crate::sync::progress::SyncPhaseWire::Preflight, 0, 2),
        "the one emission is the run's first report"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_d25_gated_run_emits_only_the_preflight_progress() {
    // The boundary truthfulness (D-202): emissions exist only for
    // phases the run actually REACHES. The D-25 gate stops the run
    // after phase 1 — the answer is `NeedsConfirmation`, phase 2
    // never starts — so `backups` never emits: the jumping clock
    // guarantees every report WOULD emit, which is what makes "only
    // preflight" a statement about the pipeline, not the throttle.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, project_repo) = sync_repo_project(
        &app,
        &repos,
        41,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    // NO assignment — the build is empty — over a non-empty file.
    std::fs::write(project_repo.join("AGENTS.md"), b"precious old bytes").expect("writable");
    let _ = project;

    let events = listen_sync_progress(&app);
    let outcome = run_sync_with(
        &app,
        None,
        crate::sync::state::CancelToken::new(),
        production_seams_with_progress_clock(jumping_progress_clock(200)),
    )
    .expect("the gated call must answer, not fail");
    assert!(matches!(
        outcome,
        crate::sync::run::SyncRunOutcome::NeedsConfirmation { .. }
    ));

    let delivered = delivered_sync_progress(&events);
    assert_eq!(
        delivered
            .iter()
            .map(|payload| (payload.phase, payload.done, payload.total))
            .collect::<Vec<_>>(),
        [(crate::sync::progress::SyncPhaseWire::Preflight, 0, 1)],
        "the run reached preflight only — the gate answered before the backups"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_sync_progress_event_is_registered_with_the_specta_builder() {
    // The §7.10 events-line name, registered exactly once — the
    // scan registration-pin shape (the D-034 wiring-pin rationale):
    // without this pin, dropping the registration would leave
    // `export_bindings_are_up_to_date` green while it silently
    // rewrote the committed bindings without the event.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("sync::progress::SyncProgressEvent").count(),
        1,
        "lib.rs must register the `sync://progress` event exactly once (§7.10, T-119)"
    );
}

#[test]
fn sync_run_without_confirm_returns_needs_confirmation_and_changes_nothing() {
    // The card's criterion (§9.4 phase 1 step 6, D-25): an empty build
    // over a non-empty file, called without the flag, answers the
    // confirmation LIST and changes nothing — the target files byte
    // for byte, no backup, no stamp, the flag free — and the run row
    // is terminal (D-138's reading of "changes nothing": §9.4's phrase
    // is about the files; a `running` row behind a released flag
    // would lie until the next restart). Two such projects pin the
    // list's `sort_order` and the stop row's no-code literal.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (first, first_repo) = sync_repo_project(
        &app,
        &repos,
        1,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    let (second, second_repo) = sync_repo_project(
        &app,
        &repos,
        13,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    // NO assignments — the builds are empty — over non-empty files.
    let first_target = first_repo.join("AGENTS.md");
    let second_target = second_repo.join("AGENTS.md");
    std::fs::write(&first_target, b"precious old bytes").expect("the fixture must be writable");
    std::fs::write(&second_target, b"other old bytes").expect("the fixture must be writable");
    let webview = main_webview(&app);

    // The abort clock's PRODUCTION default is pinned here (T-346's
    // round-1 P2-3): this run aborts through the gate stop over the
    // production seams, so its `finished_at` is the seam's answer —
    // the real clock, read between this test's own two readings. A
    // production default that stopped being the real clock (or a stop
    // that stopped consulting the seam) fails the window.
    let before = eunomia_store::values::now_utc();
    let outcome = invoke_sync_run(&webview, serde_json::json!(null))
        .expect("the unconfirmed call must answer, not fail");
    let after = eunomia_store::values::now_utc();

    // The answer IS the list, in `sort_order`.
    let crate::sync::run::SyncRunOutcome::NeedsConfirmation { projects } = &outcome else {
        panic!("the unconfirmed call must ask for confirmation, got {outcome:?}");
    };
    assert_eq!(
        projects,
        &[first.clone(), second.clone()],
        "the D-25 list, by id, in sort_order"
    );
    // …and nothing changed: the files, the backups tree, the stamps.
    assert_eq!(
        std::fs::read(&first_target).expect("the target must be readable"),
        b"precious old bytes",
        "not one target byte moved"
    );
    assert_eq!(
        std::fs::read(&second_target).expect("the target must be readable"),
        b"other old bytes"
    );
    assert!(
        sync_backup_files(temp.path()).is_empty(),
        "no backup was made"
    );
    assert_eq!(
        sync_project_stamps(&app, &first),
        (None, None),
        "OUT-020: an unconfirmed stop stamps nothing"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag is free the moment the command answered (RAII)"
    );
    // The run row is terminal: `aborted`, the D-131 tail shape — its
    // rows keep phase 1's verdicts, here the untouched `not_started`,
    // and the no-code literal sits in `error_code` (the store's
    // writer takes `&str`; "" is the no-code spelling, D-138).
    let runs = sync_all_runs(&app);
    assert_eq!(runs.len(), 1, "exactly one run was recorded");
    assert_eq!(runs[0].1, "aborted", "the asking run is terminal");
    let row = sync_run_row(&app, &runs[0].0);
    assert_eq!(row.error_code.as_deref(), Some(""));
    let finished = row.finished_at.as_deref().expect("the stop row is stamped");
    assert!(
        before.as_str() <= finished && finished <= after.as_str(),
        "the abort stamp is the real clock's answer inside this test's window          (the production default of the seam), got {finished:?} outside [{before:?}, {after:?}]"
    );
    assert!(
        row.details
            .as_deref()
            .is_some_and(|details| details.contains("awaiting the empty-build confirmation")),
        "the class-only stop line, got: {:?}",
        row.details
    );
    assert!(
        sync_run_rows(&app, &runs[0].0)
            .iter()
            .all(|project| project.status.as_str() == "not_started"),
        "both asking rows are untouched"
    );
    // Windows teardown rule: the app's managed `Db` closes first.
    drop(app);
    drop(temp);
}
#[test]
fn sync_run_with_confirm_empty_empties_the_file_through_the_full_pipeline() {
    // The confirmed re-call (§9.4: "the UI calls the command again
    // with confirm_empty=true") is a FULL NEW RUN: the asking run's
    // row stays aborted in history, the confirmed run records its own,
    // and the destructive case D-25 guards — an emptied file — lands
    // with a backup of the overwritten bytes behind it.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        2,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"precious old bytes").expect("writing the fixture must work");
    let webview = main_webview(&app);
    let asking = invoke_sync_run(&webview, serde_json::json!(null))
        .expect("the unconfirmed call must answer");
    assert!(matches!(
        asking,
        crate::sync::run::SyncRunOutcome::NeedsConfirmation { .. }
    ));

    let outcome = invoke_sync_run(&webview, serde_json::json!(true))
        .expect("the confirmed call must run the pipeline");

    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the confirmed call must complete, not ask again");
    };
    assert_eq!(summary.verdict, "success");
    assert_eq!(summary.projects_total, 1);
    assert_eq!(summary.projects_written, 1);
    // The emptied file: the marker and its break alone (ALG-030's
    // empty-build form), around the run's real clock.
    let written = std::fs::read_to_string(&target).expect("the emptied file must be readable");
    let marker = written.trim_end_matches('\n');
    assert!(
        marker.starts_with("<!-- Created by EunomiaSync ") && marker.ends_with(" -->"),
        "the file is the marker line alone, got: {written:?}"
    );
    assert_eq!(written, format!("{marker}\n"));
    // The overwritten bytes are restorable: one verified copy (BKP-…
    // through phase 2), and the project is stamped (OUT-020).
    let backups = sync_backup_files(temp.path());
    assert_eq!(backups.len(), 1, "the non-empty target was backed up");
    assert_eq!(
        std::fs::read(&backups[0]).expect("the copy must be readable"),
        b"precious old bytes",
        "the backup holds the overwritten bytes"
    );
    let (stamped_at, stamped_hash) = sync_project_stamps(&app, &project);
    assert!(stamped_at.is_some(), "the emptied project is synced");
    assert!(stamped_hash.is_some());
    // History keeps BOTH runs: the aborted ask and the confirmed run.
    let runs = sync_all_runs(&app);
    assert_eq!(
        runs.iter()
            .map(|(_, status)| status.as_str())
            .collect::<Vec<_>>(),
        ["aborted", "success"],
        "the confirmed re-call is a full new run"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_second_sync_run_while_one_runs_is_refused_with_e_sync_running() {
    // SYS-004 through the real pipeline: while one run is parked
    // inside its write phase (the injected seam holds it between the
    // atomic write's steps — the flag is up, §9.4 phase 3), a second
    // `sync_run` over the real IPC path meets the §7.10
    // `E_SYNC_RUNNING` envelope and writes nothing; the moment the
    // first run finishes, the flag is free.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, _repo) = sync_repo_project(
        &app,
        &repos,
        4,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let webview = main_webview(&app);
    // The parked write seam: signal entry, hold until released, then
    // perform the real §9.5 write. The release receiver rides a Mutex
    // because the seam must be `Sync` (phase 3 shares it over an Arc).
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");

    let error = invoke_sync_run(&webview, serde_json::json!(null))
        .expect_err("a second start while one runs must be refused");
    assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    assert_eq!(
        sync_all_runs(&app).len(),
        1,
        "the refused start recorded no run of its own"
    );

    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("the parked run must finish");
    assert!(
        matches!(
            outcome,
            crate::sync::run::SyncRunOutcome::Completed { ref summary } if summary.verdict == "success"
        ),
        "the first run finished cleanly, got {outcome:?}"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag freed with the run's end"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_published_token_reaches_the_live_run_and_no_other() {
    // T-258's publication lifecycle, the whole table in one run: the
    // slot is empty before and between runs; the live run's token is
    // reachable through it (the exact read the `sync_cancel` command
    // makes); a refused second start neither evicts the live run's
    // token (set-if-empty) nor clears it on its exit
    // (clear-if-current — the identity discriminator: after the
    // second start's `E_SYNC_RUNNING`, the slot still holds SOME
    // token, and after the FIRST run answers it is EMPTY, which only
    // its own lease's clearing can produce); a cancel latched through
    // the slot AFTER the check point (the run is parked inside phase
    // 3) is the no-op §9.4 phase 2 step 3 defines — the run completes
    // `success` with its write stamped — and the finished run holds
    // no empty-code row (the census: "" belongs to the user-shaped
    // stops alone).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        12,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    assert!(
        published_cancel_token(&app).is_none(),
        "no run live — the slot is empty"
    );

    let cancel = crate::sync::state::CancelToken::new();
    let running_token = cancel.clone();
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, running_token, seams).await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");

    // The live run's token is published and reachable — flag up, the
    // run mid-phase-3 — and it is THE latch the pipeline's one check
    // point reads (the `shares_latch` identity probe; no behavioral
    // outcome can prove this, a post-point cancel being a no-op on
    // any token).
    let published = published_cancel_token(&app).expect("the live run's token is published");
    assert!(
        published.shares_latch(&cancel),
        "the slot's token shares the latch the pipeline consults"
    );

    // The refused second start: over the real IPC path, `E_SYNC_RUNNING`
    // — and the slot still holds the FIRST run's token afterwards
    // (its own lease published nothing and may clear nothing).
    let webview = main_webview(&app);
    let error = invoke_sync_run(&webview, serde_json::json!(null))
        .expect_err("a second start while one runs must be refused");
    assert_eq!(error, sync_running_envelope(), "the §10 refusal envelope");
    assert!(
        published_cancel_token(&app).is_some(),
        "the refused start left the live run's token in place"
    );

    // The `sync_cancel` command's own use of the raw latch, after the
    // point of no return (§9.4 phase 2 step 3): the latch lands on the
    // live run's own token — and changes nothing, because the one
    // check point already passed. Releasing the park lets the run
    // finish.
    published.cancel();
    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("a post-phase-2 cancel cannot fail the run");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the cancelled-after-phase-2 run completes, got {outcome:?}");
    };
    assert_eq!(summary.verdict, "success", "the no-op, per §9.4");
    assert_eq!(summary.projects_written, 1, "the write really happened");
    assert!(
        sync_project_stamps(&app, &project).0.is_some(),
        "OUT-020: the finished run stamped the project"
    );
    // The identity discriminator + the clearing: only the first run's
    // own lease clears the slot (a second start's lease holds a token
    // that was never current), and the finished run leaves no
    // empty-code row — the census holds "" for the user-shaped stops.
    assert!(
        published_cancel_token(&app).is_none(),
        "the slot cleared with the run's answer — the lease cleared \
         the token IT published, proving the slot held this run's \
         token throughout"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "a finished run carries NULL, never the empty literal"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_slot_and_the_empty_code_census_follow_the_gate_stop() {
    // The D-25 stop is one of the two user-shaped "" spellings
    // (D-138), and the NeedsConfirmation exit clears the slot like
    // every other exit: the run is terminal, its token unreachable.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        14,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    // NO assignments — the build is empty — over a non-empty file.
    std::fs::write(repo.join("AGENTS.md"), b"precious old bytes")
        .expect("the fixture must be writable");
    let webview = main_webview(&app);

    let outcome = invoke_sync_run(&webview, serde_json::json!(null))
        .expect("the unconfirmed call must answer, not fail");

    let crate::sync::run::SyncRunOutcome::NeedsConfirmation { projects } = outcome else {
        panic!("the empty build over a non-empty file must ask, got {outcome:?}");
    };
    assert_eq!(projects, vec![project], "the asking list");
    assert!(
        published_cancel_token(&app).is_none(),
        "the NeedsConfirmation exit cleared the slot"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        1,
        "the gate's aborted row is one of the two \"\" spellings"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_slot_clears_and_the_census_stays_zero_on_an_error_abort() {
    // The P3-4 wrapper's `Err` exit (a failing backup, phase 2's own
    // abort): the slot clears with the answer, and the aborted row
    // carries the §10 literal `E_BACKUP_FAILED` — a real code, never
    // the empty spelling (the census stays zero).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        15,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let seams = crate::sync::run::SyncRunSeams {
        backup: std::sync::Arc::new(|_target: &eunomia_fs::backup::BackupTarget<'_>| {
            Err(eunomia_fs::backup::BackupError::FolderCreateFailed {
                path: std::path::PathBuf::from("/data/backups"),
                source: std::io::Error::from_raw_os_error(13),
            })
        }),
        write: crate::sync::run::SyncRunSeams::production().write,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
    };

    let error = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
        .expect_err("the failing copy must abort the run");

    assert_eq!(error.code.as_str(), "E_BACKUP_FAILED");
    assert!(
        published_cancel_token(&app).is_none(),
        "the error exit cleared the slot"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "an error abort carries its §10 literal, never \"\""
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_first_run_code_reader_collapses_both_no_code_spellings() {
    // D-138's obligation landed as the seam (T-258): the run row's
    // `error_code` cell reaches its first reader as "no code" under
    // BOTH spellings — NULL (finish_run, the interrupted sweep) and
    // the empty literal (the two user-shaped stops) — while a real
    // §10 literal passes through untouched.
    assert_eq!(crate::sync::run::run_error_code_or_none(None), None);
    assert_eq!(crate::sync::run::run_error_code_or_none(Some("")), None);
    assert_eq!(
        crate::sync::run::run_error_code_or_none(Some("E_DISK_FULL")),
        Some("E_DISK_FULL")
    );
}

#[test]
fn the_startup_interrupted_sweep_is_wired_before_the_first_command() {
    // The wiring pin (the config_tests.rs style): the §9.4
    // crash-recovery sweep runs inside `setup` — since T-322 through
    // the shared `start_database_session` tail — synchronously after
    // the database opens and BEFORE the commit hook, the `manage`
    // publish and every spawned service — the only moment "every
    // running row is a corpse" holds by definition (a later pass
    // could race this process's own first sync and mark a LIVE run).
    // Since T-322 the steps this pin orders live in the shared
    // `start_database_session` tail, which the hook calls (pinned
    // separately, with the recovery path's lack of a mirror, by
    // `the_setup_hook_runs_the_shared_tail_…`); this pin's markers
    // read `lib.rs` alone, so it says nothing about `commands.rs`.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    let markers = [
        "db::Db::open(&data_dir)",
        "database.mark_interrupted_runs(",
        "database.set_commit_hook(",
        "app.manage(database);",
    ];
    let positions: Vec<usize> = markers
        .iter()
        .map(|marker| {
            assert_eq!(
                lib.matches(marker).count(),
                1,
                "lib.rs must contain `{marker}` exactly once, live (a \
                 commented-out or duplicated line must not count)"
            );
            lib.find(marker)
                .expect("the exactly-once check above guarantees one match")
        })
        .collect();
    for pair in positions.windows(2) {
        assert!(
            pair[0] < pair[1],
            "the interrupted sweep must run after the database opens and \
             before the commit hook and the manage publish (§9.4, T-258); \
             marker positions: {positions:?}"
        );
    }
}

#[test]
fn a_cancelled_token_stops_the_run_before_the_backups() {
    // The cancel seam's one check point (§9.4: cancel is possible
    // before the backups, impossible after phase 2): a latched token
    // stops the run after preflight — the D-131 tail shape (the row
    // `aborted`, phase 1's verdicts stay: the `unchanged` project
    // keeps its honest row), no file moves, no backup, no stamp, and
    // the answer is the aborted summary, not an error (the user asked
    // for this). The progress listener (round-1 F1) pins the other
    // half of the stop: the run never REACHED the backups, so the
    // `backups` boundary never emits — over the jumping clock, which
    // is what makes the absence a statement about the pipeline and
    // not the throttle (the production clock would suppress the
    // second report by real time and hide a misplaced emission).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (written, written_repo) = sync_repo_project(
        &app,
        &repos,
        5,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &written, "Be brief.");
    let target = written_repo.join("AGENTS.md");
    std::fs::write(&target, format!("Be brief.\n\n{SYNC_MARKER}\n"))
        .expect("writing the matching fixture must work");
    let cancel = crate::sync::state::CancelToken::new();
    cancel.cancel();
    let events = listen_sync_progress(&app);

    let outcome = run_sync_with(
        &app,
        None,
        cancel,
        production_seams_with_progress_clock(jumping_progress_clock(200)),
    )
    .expect("a cancelled run is an outcome, not an error");

    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the cancelled run answers its summary");
    };
    assert_eq!(summary.verdict, "aborted");
    assert_eq!(
        std::fs::read(&target).expect("the target must be readable"),
        format!("Be brief.\n\n{SYNC_MARKER}\n").into_bytes(),
        "not one target byte moved"
    );
    assert!(sync_backup_files(temp.path()).is_empty(), "no backup");
    assert_eq!(
        sync_project_stamps(&app, &written),
        (None, None),
        "OUT-020: a cancelled run stamps nothing"
    );
    // The emissions stopped where the run stopped: preflight ran, the
    // backups never began (D-202's boundary-truthfulness rule).
    assert_eq!(
        delivered_sync_progress(&events)
            .iter()
            .map(|payload| (payload.phase, payload.done, payload.total))
            .collect::<Vec<_>>(),
        [(crate::sync::progress::SyncPhaseWire::Preflight, 0, 1)],
        "a run stopped at the cancel point emits only preflight"
    );
    // The D-131 tail shape: phase 1's `unchanged` verdict survives the
    // stop (it claims no write), the ready row stays `not_started`.
    let rows = sync_run_rows(&app, &summary.run_id);
    assert_eq!(
        rows.iter()
            .map(|row| row.status.as_str())
            .collect::<Vec<_>>(),
        ["unchanged"],
        "the verdicts phase 1 wrote stay"
    );
    let row = sync_run_row(&app, &summary.run_id);
    assert_eq!(row.error_code.as_deref(), Some(""));
    assert_eq!(
        row.details.as_deref(),
        Some("cancelled by the user before the backups"),
        "the stop row's no-code literal and class-only line"
    );
    assert!(
        published_cancel_token(&app).is_none(),
        "the cancel stop cleared the slot with the answer"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        1,
        "the cancel stop is the other of the two \"\" spellings"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag freed with the stop"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_run_completes_over_the_real_phases_and_serves_the_summary() {
    // The full happy path through the REAL phases (MAIN-024's summary
    // chips): a scheme-A project whose differing file is backed up and
    // rewritten around the run's one marker, and a scheme-C creation
    // case (OUT-005: no target yet, nothing to back up) — the verdict
    // `success`, the counters, the per-project rows in `sort_order`,
    // the §7.7 journal, the stamps — and the flag free afterwards.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (alpha, alpha_repo) = sync_repo_project(
        &app,
        &repos,
        6,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &alpha, "Be brief.");
    let alpha_target = alpha_repo.join("AGENTS.md");
    std::fs::write(&alpha_target, b"stale bytes").expect("the fixture must be writable");
    let (gamma, gamma_repo) = sync_repo_project(
        &app,
        &repos,
        7,
        eunomia_store::settings::Scheme::C,
        eunomia_store::settings::BaseName::ClaudeMd,
    );
    sync_seed_instruction(&app, &gamma, "Run the tests.");
    let gamma_target = gamma_repo.join("CLAUDE.project.md");
    let webview = main_webview(&app);

    let outcome =
        invoke_sync_run(&webview, serde_json::json!(null)).expect("the run must complete");

    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("a healthy run completes");
    };
    assert_eq!(summary.verdict, "success");
    assert_eq!(summary.projects_total, 2);
    assert_eq!(summary.projects_written, 2);
    assert_eq!(summary.projects_skipped, 0);
    assert_eq!(summary.projects_failed, 0);
    assert!(summary.finished_at.is_some(), "phase 4 stamped the end");
    // The per-project rows, in `sort_order`, with their paths.
    assert_eq!(
        summary
            .projects
            .iter()
            .map(|entry| (entry.project_id.as_str(), entry.status.as_str()))
            .collect::<Vec<_>>(),
        [(alpha.as_str(), "written"), (gamma.as_str(), "written")],
    );
    assert_eq!(
        summary.projects[0].target_path.as_deref(),
        Some(
            eunomia_fs::paths::canonicalize(&alpha_target)
                .expect("the path is UTF-8 canonical")
                .to_str()
                .expect("the canonical path is UTF-8")
        ),
    );
    // The byte-exact files: ALG-030 around the run's one marker.
    let written = std::fs::read_to_string(&alpha_target).expect("the file must be readable");
    let marker = written
        .trim_end_matches('\n')
        .rsplit_once("\n\n")
        .unwrap()
        .1;
    assert!(
        marker.starts_with("<!-- Created by EunomiaSync ") && marker.ends_with(" -->"),
        "the marker's ALG-032 shape, got: {marker:?}"
    );
    assert_eq!(written, format!("Be brief.\n\n{marker}\n"));
    let created = std::fs::read_to_string(&gamma_target)
        .expect("the scheme-C creation case writes the target");
    assert_eq!(created, format!("Run the tests.\n\n{marker}\n"));
    // One backup (the differing file), none for the creation case.
    let backups = sync_backup_files(temp.path());
    assert_eq!(backups.len(), 1, "only the overwritten file was backed up");
    assert_eq!(
        std::fs::read(&backups[0]).expect("the copy must be readable"),
        b"stale bytes"
    );
    // OUT-020 stamps, the §7.7 journal, and the free flag. The
    // journal's count is the T-124 dictionary over this run's shape:
    // phase 0's start bracket, phase 2's creation entry (only the
    // overwritten file was backed up), the two per-project entries,
    // and the run summary (D-051's dictionary + D-223's halves).
    assert!(sync_project_stamps(&app, &alpha).0.is_some());
    assert!(sync_project_stamps(&app, &gamma).0.is_some());
    assert_eq!(
        sync_journal_count(&app, &summary.run_id),
        5,
        "the start bracket, one creation, two project entries and the summary"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "§9.4 phase 4 step 5 freed the flag"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_failing_backup_aborts_the_run_with_the_typed_envelope() {
    // §9.4 phase 2 step 2 / S10 through the command: a refusing copy
    // aborts the whole run — the typed `E_BACKUP_FAILED` envelope with
    // BKP-005's fields, the run row `aborted` (written by the phase
    // itself; the command's wrapper recognizes the code and does not
    // abort twice), and not one target byte moved. The progress
    // listener (round-1 F1) pins the boundary truthfulness of the
    // stop: the `backups` boundary DID emit (the run reached phase 2),
    // the `write` boundary never did — over the jumping clock, so the
    // absence is a statement about the pipeline, not the throttle.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        8,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let seams = crate::sync::run::SyncRunSeams {
        backup: std::sync::Arc::new(|_target: &eunomia_fs::backup::BackupTarget<'_>| {
            Err(eunomia_fs::backup::BackupError::FolderCreateFailed {
                path: std::path::PathBuf::from("/data/backups"),
                source: std::io::Error::from_raw_os_error(13),
            })
        }),
        write: crate::sync::run::SyncRunSeams::production().write,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: jumping_progress_clock(200),
    };
    let events = listen_sync_progress(&app);

    let error = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
        .expect_err("the failing copy must abort the run");

    // The emissions stopped where the run stopped: the backups
    // boundary emitted, the write phase never began (D-202's
    // boundary-truthfulness rule — the same pin the delivery test
    // holds for the happy path).
    assert_eq!(
        delivered_sync_progress(&events)
            .iter()
            .map(|payload| (payload.phase, payload.done, payload.total))
            .collect::<Vec<_>>(),
        [
            (crate::sync::progress::SyncPhaseWire::Preflight, 0, 1),
            (crate::sync::progress::SyncPhaseWire::Backups, 0, 1),
        ],
        "a run aborted in phase 2 emits preflight and the backups boundary, never the write"
    );
    assert_eq!(error.code.as_str(), "E_BACKUP_FAILED");
    assert_eq!(
        error.params.get("project").map(String::as_str),
        Some("Project 8"),
        "BKP-005's project field"
    );
    assert_eq!(
        error.params.get("path").map(String::as_str),
        Some(
            eunomia_fs::paths::canonicalize(&target)
                .expect("the path is UTF-8 canonical")
                .to_str()
                .expect("the canonical path is UTF-8")
        ),
        "BKP-005's path field (the resolved source)"
    );
    let details = error.details.expect("the envelope carries the details");
    assert_eq!(details.os_kind.as_deref(), Some("FolderCreateFailed"));
    assert_eq!(details.os_code, Some(13), "§10's first-class OS code");
    // The verdict: aborted by the phase, untouched by the wrapper.
    let runs = sync_all_runs(&app);
    assert_eq!(runs[0].1, "aborted");
    assert_eq!(
        sync_run_row(&app, &runs[0].0).error_code.as_deref(),
        Some("E_BACKUP_FAILED"),
        "the phase's own abort wrote the row"
    );
    assert_eq!(
        std::fs::read(&target).expect("the target must be readable"),
        b"old bytes",
        "no target file was touched"
    );
    assert!(
        sync_backup_files(temp.path()).is_empty(),
        "the run's copies were discarded"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag freed with the abort"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_phase_three_store_failure_aborts_the_run_and_a_retry_converges() {
    // The P3-4 ruling through the command (D-133's recorded follow-up,
    // resolved in D-138): a phase-level `Err` after the run row exists
    // leaves NO `running` corpse — the wrapper writes the terminal
    // `aborted` row with the error's own code — and §10's idempotence
    // promise holds: the retried run converges over what the failed
    // run already wrote. The store failure is forced the honest way:
    // while the write seam parks mid-phase, the ready row is planted
    // into `failed`, so the success verdict's `not_started`-scoped
    // UPDATE matches no row (the store's wrong-state refusal).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        9,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    // The seam must be `Sync` (phase 3 shares it over an Arc), so the
    // release receiver rides a Mutex.
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");
    let database = sync_database_of(&app);
    let parked_text = parked.to_string_lossy().into_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.execute(
            "UPDATE sync_run_projects SET status = 'failed', \
             error_code = 'E_FILE_LOCKED', error_message = 'planted' \
             WHERE sync_run_id = (SELECT id FROM sync_runs WHERE status = 'running') \
             AND target_path = ?1",
            rusqlite::params![parked_text],
        )
        .map(|_| ())
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("planting the stale row state must work");
    release_tx
        .send(())
        .expect("the parked write must be released");

    let error = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect_err("the planted row must refuse the verdict transaction");
    assert_eq!(
        error.code.as_str(),
        "E_DB_LOCKED",
        "the store's wrong-state refusal through the base classifier"
    );
    // The terminal row: aborted with the error's own literal — the
    // P3-4 answer. The FILE the failed run already wrote stays
    // (§9.5's old-or-new; D-133's recorded residual window).
    let runs = sync_all_runs(&app);
    assert_eq!(runs[0].1, "aborted", "no running corpse stays behind");
    assert_eq!(
        sync_run_row(&app, &runs[0].0).error_code.as_deref(),
        Some("E_DB_LOCKED"),
        "the wrapper aborts with the error's own §10 literal"
    );
    // The journal (T-124/D-223): the error abort's own entry rides
    // the wrapper's abort transaction — fail-then-log, the error's
    // §10 literal in details — beside phase 0's bracket and the copy
    // phase 2 made (the target pre-existed, so the run reached the
    // write phase with a backup behind it).
    let journal = sync_journal_of(&app, &runs[0].0);
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action.as_str(),
                record.level.as_str(),
                record.result.as_str()
            ))
            .collect::<Vec<_>>(),
        vec![
            ("sync.run_aborted", "error", "error"),
            ("backup.created", "info", "ok"),
            ("sync.run_started", "info", "ok"),
        ],
        "the error abort's members: the bracket, the copy, the abort entry"
    );
    assert_eq!(
        journal[0].details,
        Some(serde_json::json!({ "code": "E_DB_LOCKED" })),
        "the error abort's entry carries the error's own §10 literal; \
         no path, no OS code — the store error offers neither"
    );
    let written = std::fs::read_to_string(&target).expect("the written file stays");
    assert!(
        written.starts_with("Be brief.\n\n<!-- Created by EunomiaSync "),
        "the file is wholly the new content, got: {written:?}"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag freed with the refusal"
    );

    // §10's idempotence: a retried sync over what the failed run
    // wrote converges — the file matches the build, so `unchanged`.
    let webview = main_webview(&app);
    let outcome = invoke_sync_run(&webview, serde_json::json!(null)).expect("the retry must run");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the retried run completes");
    };
    assert_eq!(summary.verdict, "success", "the retry converges");
    assert_eq!(summary.projects_unchanged, 1);
    assert!(
        sync_project_stamps(&app, &project).0.is_some(),
        "the converged run stamps the project"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_classifier_shaped_disk_full_error_still_aborts_the_running_row() {
    // The round-1 P1 fix's pin: `pipeline_refusal` decides by the
    // ROW's state, never by the error's code. The shared SQL
    // classifier maps `SQLITE_FULL` to `E_DISK_FULL` from ANY phase's
    // transaction (db.rs `sqlite_error_to_app_error`) — an error shape
    // that looks exactly like phase 1's in-phase free-space tail but
    // leaves the row `running` — so the code-skip the first cut used
    // would leave a corpse. Here the classifier-shaped error meets a
    // `running` row: the wrapper aborts it with the error's own
    // literal; the same error over the terminal row changes nothing
    // (the in-phase aborts arrive exactly that way).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (_project, _repo) = sync_repo_project(
        &app,
        &repos,
        12,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    let phase0 = tauri::async_runtime::block_on(crate::sync::phase0::run(app.handle()))
        .expect("phase 0 must record the running row");
    let run_id = phase0.run.id.clone();
    // The guard goes here: the wrapper owns no flag, and the flag must
    // not outlive the test's run.
    drop(phase0);
    assert_eq!(sync_run_row(&app, &run_id).status.as_str(), "running");

    // The classifier-shaped tail look-alike over a running row: the
    // abort MUST land (the first cut returned it untouched). The
    // error carries an OS fact (errno 32) so the wrapper's os_code
    // leg has a real discriminator — the journaled entry must carry
    // the ORIGINAL error's code AND its OS code (T-124/D-223,
    // reading 4b).
    let mut disk_full = crate::errors::AppError::new(crate::errors::ErrorCode::DiskFull);
    disk_full.details = Some(crate::errors::ErrorDetails {
        os_code: Some(32),
        os_kind: None,
        os_message: None,
    });
    let answered = tauri::async_runtime::block_on(crate::sync::run::pipeline_refusal(
        app.handle(),
        &run_id,
        "the write phase",
        disk_full,
    ));
    assert_eq!(
        answered.code.as_str(),
        "E_DISK_FULL",
        "the original error returns"
    );
    let row = sync_run_row(&app, &run_id);
    assert_eq!(row.status.as_str(), "aborted", "no running corpse");
    assert_eq!(row.error_code.as_deref(), Some("E_DISK_FULL"));
    assert!(
        row.details
            .as_deref()
            .is_some_and(|details| details.contains("the run stopped at the write phase")),
        "the class-only stage line, got: {:?}",
        row.details
    );
    // The abort entry beside phase 0's bracket, newest first — and
    // its details carry §10's code plus the error's own OS code, no
    // path (a pipeline-level stop is about the run, not one file —
    // D-223 reading 4b's recorded spelling).
    let journal = sync_journal_of(&app, &run_id);
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action.as_str(),
                record.level.as_str(),
                record.result.as_str()
            ))
            .collect::<Vec<_>>(),
        vec![
            ("sync.run_aborted", "error", "error"),
            ("sync.run_started", "info", "ok"),
        ],
        "the wrapper's abort entry lands beside the run's bracket"
    );
    assert_eq!(
        journal[0].details,
        Some(serde_json::json!({ "code": "E_DISK_FULL", "os_code": 32 })),
        "the original error's §10 code and OS code ride the entry"
    );
    // LOG-005's pin (round-2's finding): the abort entry is the
    // Activity window's own data — `user`, never `diagnostic`.
    assert_eq!(journal[0].visibility.as_str(), "user");

    // The same wrapper over the now-terminal row: a no-op — the row
    // keeps the FIRST verdict (this is how phase 1's in-phase tail and
    // phase 2's backup abort arrive at the wrapper).
    let first = sync_run_row(&app, &run_id);
    let answered = tauri::async_runtime::block_on(crate::sync::run::pipeline_refusal(
        app.handle(),
        &run_id,
        "the backups",
        crate::errors::AppError::new(crate::errors::ErrorCode::BackupFailed),
    ));
    assert_eq!(answered.code.as_str(), "E_BACKUP_FAILED");
    let after = sync_run_row(&app, &run_id);
    assert_eq!(
        (
            after.status.as_str(),
            after.error_code.as_deref(),
            after.finished_at
        ),
        (
            first.status.as_str(),
            first.error_code.as_deref(),
            first.finished_at
        ),
        "the terminal row is never rewritten"
    );
    // And the no-op journaled nothing: the run's journal still holds
    // exactly the one abort entry beside the bracket (the "no double
    // entry" half of reading 4b — a row already terminal answers
    // `Ok(false)` with its journal untouched).
    assert_eq!(
        sync_journal_of(&app, &run_id).len(),
        2,
        "the terminal row's no-op added no journal entry"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_summary_carries_the_skip_and_failure_codes_by_name() {
    // §10's codes reach the summary by name (MAIN-024: "skip and error
    // rows carry their `E_*` code"): a scheme-B target without markers
    // skips as `E_MARKERS_INVALID` (§9.4 phase 1 step 4), and a
    // refused write lands `E_FILE_LOCKED` (the §10 table's locked
    // file row) while the run itself stays `failed` (nothing was
    // written or left unchanged).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (beta, beta_repo) = sync_repo_project(
        &app,
        &repos,
        10,
        eunomia_store::settings::Scheme::B,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &beta, "Be brief.");
    std::fs::write(beta_repo.join("AGENTS.md"), b"no markers at all\n")
        .expect("the markerless fixture must be writable");
    let (alpha, alpha_repo) = sync_repo_project(
        &app,
        &repos,
        11,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &alpha, "Be brief.");
    let alpha_target = alpha_repo.join("AGENTS.md");
    std::fs::write(&alpha_target, b"old bytes").expect("the fixture must be writable");
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(|target: &std::path::Path, _contents: &[u8]| {
            Err::<eunomia_fs::atomic::WrittenFile, _>(
                eunomia_fs::atomic::AtomicWriteError::FileLocked(
                    eunomia_fs::atomic::FileLockedFailure {
                        path: target.to_path_buf(),
                        source: std::io::Error::from_raw_os_error(32),
                        cleanup: None,
                    },
                ),
            )
        }),
    };

    let outcome = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
        .expect("the run itself completes over its rows");

    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("a run with per-project refusals still completes");
    };
    assert_eq!(summary.verdict, "failed");
    assert_eq!(summary.projects_skipped, 1);
    assert_eq!(summary.projects_failed, 1);
    assert_eq!(
        summary
            .projects
            .iter()
            .map(|entry| (
                entry.status.as_str(),
                entry.error_code.as_deref(),
                entry.error_message.is_some()
            ))
            .collect::<Vec<_>>(),
        [
            ("skipped", Some("E_MARKERS_INVALID"), true),
            ("failed", Some("E_FILE_LOCKED"), true),
        ],
        "the §10 literals, by name, with their class-only messages"
    );
    assert_eq!(
        std::fs::read(&alpha_target).expect("the target must be readable"),
        b"old bytes",
        "the refused write moved nothing (§9.5's old-or-new)"
    );
    assert_eq!(
        sync_project_stamps(&app, &alpha),
        (None, None),
        "OUT-020: the failed project keeps its previous sync state"
    );
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// The sync journal (T-124, LOG-001…004, §10, S10, D-223, T-337/D-234,
// T-371/D-244): the run's bracket (start, then one of
// finish/abort/cancel/interrupt as the closing half — the interrupted
// crash form the recovery sweep writes), the per-project entries with
// §10's full field list, the backup-creation entries, and the cancel
// entries of a backup-failure abort and a user cancel. The battery
// here drives the REAL command; the phase suites pin each producer's
// own transaction discipline.
// ---------------------------------------------------------------------------

/// The run's journal entries as full records (newest first, filtered
/// to the run) — the assertion-side read over the real repository.
fn sync_journal_of(
    app: &tauri::App<tauri::test::MockRuntime>,
    run_id: &str,
) -> Vec<eunomia_store::action_log::LogRecord> {
    let database = sync_database_of(app);
    let run_id = run_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::action_log::recent(tx, 200).map_err(|error| {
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

#[test]
fn a_run_with_one_error_journals_every_project_and_the_error_facts() {
    // The card's DoD, verbatim: "после запуска с одной ошибкой в
    // журнале есть записи по всем проектам и ошибка с кодом" — after
    // a run with one error, the journal holds an entry for EVERY
    // project and the error with its code. The fixture is the
    // by-name battery's shape widened by a third, healthy project:
    // one written (its target pre-exists, so phase 2 backs it up),
    // one skipped (scheme B without markers, `E_MARKERS_INVALID`),
    // one failed (the refused write, `E_FILE_LOCKED` with the
    // injected OS code 32). §10's full field list rides the two
    // error rows: the code, the project (the entry's own column),
    // the path, and the OS code.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (healthy, healthy_repo) = sync_repo_project(
        &app,
        &repos,
        21,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &healthy, "Be healthy.");
    std::fs::write(healthy_repo.join("AGENTS.md"), b"old healthy bytes")
        .expect("the fixture must be writable");
    let (skipped, skipped_repo) = sync_repo_project(
        &app,
        &repos,
        22,
        eunomia_store::settings::Scheme::B,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &skipped, "Be brief.");
    std::fs::write(skipped_repo.join("AGENTS.md"), b"no markers at all\n")
        .expect("the markerless fixture must be writable");
    let (failed, failed_repo) = sync_repo_project(
        &app,
        &repos,
        23,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &failed, "Be terse.");
    let failed_target = failed_repo.join("AGENTS.md");
    std::fs::write(&failed_target, b"old failing bytes").expect("the fixture must be writable");
    // The failing write is injected for the FAILED project's target
    // alone (errno 32, §10's locked file): the healthy project rides
    // the production write, so the run's verdict is `partial` — one
    // written beside the skip and the failure — the shape the card's
    // DoD names. The comparison target is the resolved spelling phase
    // 1 hands the seam (the canonicalized target, the shape-4 census
    // test's own convention).
    let failed_resolved = eunomia_fs::paths::canonicalize(&failed_target)
        .expect("the fixture target must canonicalize");
    let anchored_write = crate::sync::run::SyncRunSeams::production().write;
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            if target == failed_resolved.as_path() {
                Err::<eunomia_fs::atomic::WrittenFile, _>(
                    eunomia_fs::atomic::AtomicWriteError::FileLocked(
                        eunomia_fs::atomic::FileLockedFailure {
                            path: target.to_path_buf(),
                            source: std::io::Error::from_raw_os_error(32),
                            cleanup: None,
                        },
                    ),
                )
            } else {
                anchored_write(target, contents)
            }
        }),
    };

    let outcome = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
        .expect("a run with per-project refusals still completes");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the run completed over its rows");
    };
    assert_eq!(
        summary.verdict, "partial",
        "one written, one skipped, one failed"
    );

    let journal = sync_journal_of(&app, &summary.run_id);
    // The census of this run's shape (the D-147 posture: a future
    // writer losing or inventing a member fails the count): the
    // summary, one entry per project, one entry per surviving backup
    // copy, and the start bracket. Newest first.
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action.as_str(),
                record.level.as_str(),
                record.result.as_str()
            ))
            .collect::<Vec<_>>(),
        vec![
            ("sync.run_finished", "warn", "skipped"),
            ("sync.project_result", "error", "error"),
            ("sync.project_result", "warn", "skipped"),
            ("sync.project_result", "info", "ok"),
            ("backup.created", "info", "ok"),
            ("backup.created", "info", "ok"),
            ("sync.run_started", "info", "ok"),
        ],
        "the run's journal: bracket, copies, every project, summary"
    );
    // Every project has its entry (the DoD's first half).
    for (project, code) in [
        (&healthy, None),
        (&skipped, Some("E_MARKERS_INVALID")),
        (&failed, Some("E_FILE_LOCKED")),
    ] {
        let entry = journal
            .iter()
            .find(|record| {
                record.action.as_str() == "sync.project_result"
                    && record.project_id.as_deref() == Some(project.as_str())
            })
            .unwrap_or_else(|| panic!("the project {project} has its entry"));
        assert_eq!(
            entry
                .details
                .as_ref()
                .and_then(|details| details.get("code")),
            code.map(|code| serde_json::json!(code)).as_ref(),
            "the entry of {project} carries its code {code:?}"
        );
    }
    // The error with its code — §10's full field list (the DoD's
    // second half): the failed entry carries the code, the project
    // (its own column), the path, and the OS code; the skipped entry
    // the code and the path, and no OS member (a content check backs
    // it — the member is absent, not null). The paths are the ROWS'
    // own frozen target paths (D-134's read-the-rows posture), read
    // back as the independent oracle.
    let rows = sync_run_rows(&app, &summary.run_id);
    let row_path_of = |project: &str| {
        rows.iter()
            .find(|row| row.project_id == project)
            .unwrap_or_else(|| panic!("the row of {project} exists"))
            .target_path
            .clone()
            .expect("phase 0 froze the target path")
    };
    let failed_entry = journal
        .iter()
        .find(|record| {
            record.action.as_str() == "sync.project_result"
                && record.project_id.as_deref() == Some(failed.as_str())
        })
        .expect("the failed project's entry exists");
    assert_eq!(
        failed_entry.details,
        Some(serde_json::json!({
            "code": "E_FILE_LOCKED",
            "path": row_path_of(&failed),
            "os_code": 32
        })),
        "§10's fields: code, project, path, OS code"
    );
    let skipped_entry = journal
        .iter()
        .find(|record| {
            record.action.as_str() == "sync.project_result"
                && record.project_id.as_deref() == Some(skipped.as_str())
        })
        .expect("the skipped project's entry exists");
    assert_eq!(
        skipped_entry.details,
        Some(serde_json::json!({
            "code": "E_MARKERS_INVALID",
            "path": row_path_of(&skipped),
        })),
        "the skip's code and the row's own frozen target path"
    );
    assert_eq!(
        skipped_entry
            .details
            .as_ref()
            .and_then(|details| details.get("os_code")),
        None,
        "no OS code — the member is absent for a content-check refusal"
    );
    // The surviving copies: the healthy and the failed projects'
    // targets pre-existed (the skipped project never reaches phase
    // 2), so exactly two `backup.created` entries name them.
    let backup_entries: Vec<_> = journal
        .iter()
        .filter(|record| record.action.as_str() == "backup.created")
        .collect();
    assert_eq!(backup_entries.len(), 2);
    assert_eq!(
        backup_entries[0].project_id.as_deref(),
        Some(failed.as_str()),
        "newest first: the failed project's copy (sort order 3) reads first"
    );
    assert_eq!(
        backup_entries[1].project_id.as_deref(),
        Some(healthy.as_str())
    );
    for entry in backup_entries {
        assert_eq!(
            entry.entity.as_ref().map(|(kind, _)| kind.as_str()),
            Some("backup"),
            "the entity is the backup record"
        );
        assert!(
            entry
                .details
                .as_ref()
                .and_then(|details| details.get("path"))
                .is_some_and(serde_json::Value::is_string),
            "the copy's path rides Details::File"
        );
    }
    drop(app);
    drop(temp);
}

#[test]
fn the_sync_journal_member_census_per_run_shape() {
    // The D-147 census posture over the journal: every run shape the
    // command can produce holds its exact member multiset — a future
    // writer losing a member (or inventing one) fails the count. The
    // shapes: the success run, the D-25 gate stop, the user cancel
    // stop, and the backup-failure abort (S10's cancel entry). The
    // phase-1 free-space abort and the error abort are pinned by
    // their own suites (the free-space probe is not a command seam;
    // the error abort rides the store-failure test).
    // Shape 1 — the success run: bracket + one copy + the project +
    // the summary.
    {
        let (temp, app) = sync_app();
        let repos = temp.path().join("repos");
        std::fs::create_dir(&repos).expect("the repos root must be creatable");
        let (project, repo) = sync_repo_project(
            &app,
            &repos,
            31,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        sync_seed_instruction(&app, &project, "Be written.");
        std::fs::write(repo.join("AGENTS.md"), b"old bytes").expect("the fixture must be writable");
        let outcome = run_sync_with(
            &app,
            None,
            crate::sync::state::CancelToken::new(),
            crate::sync::run::SyncRunSeams::production(),
        )
        .expect("the healthy run completes");
        let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
            panic!("the healthy run completed");
        };
        assert_eq!(
            sync_journal_of(&app, &summary.run_id)
                .iter()
                .map(|record| record.action.as_str())
                .collect::<Vec<_>>(),
            vec![
                "sync.run_finished",
                "sync.project_result",
                "backup.created",
                "sync.run_started",
            ],
            "the success run's members"
        );
        drop(app);
        drop(temp);
    }
    // Shape 2 — the D-25 gate stop: the start bracket alone (the
    // user's decision is no journal category — D-223's reading 5,
    // upheld for the GATE by T-337/D-234: the gate is a question, not
    // a cancel, and the decline that "cancels the whole run" (§9.4
    // phase 1 step 6) rides no code path — the row is the queryable
    // truth `sync_last_result` serves, and the confirm re-call is a
    // full new run with its own bracket).
    {
        let (temp, app) = sync_app();
        let repos = temp.path().join("repos");
        std::fs::create_dir(&repos).expect("the repos root must be creatable");
        let (_project, repo) = sync_repo_project(
            &app,
            &repos,
            32,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        // No assignment — the empty build over a non-empty file.
        std::fs::write(repo.join("AGENTS.md"), b"precious old bytes")
            .expect("the fixture must be writable");
        let outcome = run_sync_with(
            &app,
            None,
            crate::sync::state::CancelToken::new(),
            crate::sync::run::SyncRunSeams::production(),
        )
        .expect("the gate answers, not fails");
        let crate::sync::run::SyncRunOutcome::NeedsConfirmation { .. } = outcome else {
            panic!("the unconfirmed call must ask");
        };
        let runs = sync_all_runs(&app);
        assert_eq!(runs.len(), 1);
        assert_eq!(
            sync_journal_of(&app, &runs[0].0)
                .iter()
                .map(|record| record.action.as_str())
                .collect::<Vec<_>>(),
            vec!["sync.run_started"],
            "the gate stop's members: the bracket alone"
        );
        drop(app);
        drop(temp);
    }
    // Shape 3 — the user's cancel (a token latched before the run):
    // the bracket and its closing entry (T-337/D-234 — the owner
    // ruling's "an interrupted (cancelled) run leaves a cancel entry";
    // D-223 reading 5's deliberately-open bracket closes here, the
    // entry's own member).
    {
        let (temp, app) = sync_app();
        let repos = temp.path().join("repos");
        std::fs::create_dir(&repos).expect("the repos root must be creatable");
        let (project, repo) = sync_repo_project(
            &app,
            &repos,
            33,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        sync_seed_instruction(&app, &project, "Be brief.");
        std::fs::write(repo.join("AGENTS.md"), b"old bytes").expect("the fixture must be writable");
        let cancelled = crate::sync::state::CancelToken::new();
        cancelled.cancel();
        let outcome = run_sync_with(
            &app,
            None,
            cancelled,
            crate::sync::run::SyncRunSeams::production(),
        )
        .expect("the cancelled run answers its summary");
        let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
            panic!("the cancelled run answered its aborted summary");
        };
        assert_eq!(summary.verdict, "aborted");
        let journal = sync_journal_of(&app, &summary.run_id);
        assert_eq!(
            journal
                .iter()
                .map(|record| (
                    record.action.as_str(),
                    record.level.as_str(),
                    record.result.as_str(),
                    record.project_id.as_deref()
                ))
                .collect::<Vec<_>>(),
            vec![
                ("sync.run_cancelled", "info", "skipped", None),
                ("sync.run_started", "info", "ok", None),
            ],
            "the cancel stop's members: the bracket and the cancel entry"
        );
        // The entry's own shape (the D-234 reading): the `sync_run`
        // entity and id column; `user` visibility (LOG-005 — the
        // Activity window's own data); no details (§10 has no code
        // that names a user decision, and the closed payload has no
        // free-text route for the reason — SEC-008); no project (a
        // cancel is about the run, not one project).
        assert_eq!(
            journal[0].entity,
            Some((
                eunomia_store::action_log::EntityType::SyncRun,
                summary.run_id.clone()
            ))
        );
        assert_eq!(journal[0].visibility.as_str(), "user");
        assert_eq!(
            journal[0].details, None,
            "no §10 code exists for a user decision"
        );
        drop(app);
        drop(temp);
    }
    // Shape 4 — the backup failure (S10): the bracket plus the cancel
    // entry, and NO creation entries (the copies were swept before
    // any record committed — an entry claiming a created backup for
    // a born-deleted copy would lie).
    {
        let (temp, app) = sync_app();
        let repos = temp.path().join("repos");
        std::fs::create_dir(&repos).expect("the repos root must be creatable");
        let (project, repo) = sync_repo_project(
            &app,
            &repos,
            34,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        sync_seed_instruction(&app, &project, "Be brief.");
        let target = repo.join("AGENTS.md");
        std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
        let source =
            eunomia_fs::paths::canonicalize(&target).expect("the fixture target must canonicalize");
        let seams = crate::sync::run::SyncRunSeams {
            backup: std::sync::Arc::new(|_target: &eunomia_fs::backup::BackupTarget<'_>| {
                Err(eunomia_fs::backup::BackupError::CopyFailed {
                    path: std::path::PathBuf::from("/data/backups/x/x.bak"),
                    source: std::io::Error::from_raw_os_error(28),
                    cleanup: None,
                })
            }),
            abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
            progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
            write: crate::sync::run::SyncRunSeams::production().write,
        };
        let error = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
            .expect_err("the copy error must abort the run");
        assert_eq!(error.code.as_str(), "E_BACKUP_FAILED");
        let runs = sync_all_runs(&app);
        assert_eq!(runs.len(), 1);
        let journal = sync_journal_of(&app, &runs[0].0);
        assert_eq!(
            journal
                .iter()
                .map(|record| (
                    record.action.as_str(),
                    record.level.as_str(),
                    record.result.as_str(),
                    record.project_id.as_deref()
                ))
                .collect::<Vec<_>>(),
            vec![
                ("sync.run_aborted", "error", "error", Some(project.as_str())),
                ("sync.run_started", "info", "ok", None),
            ],
            "the backup abort's members: the bracket and the cancel entry"
        );
        assert_eq!(
            journal[0].details,
            Some(serde_json::json!({
                "code": "E_BACKUP_FAILED",
                "path": source.display().to_string(),
                "os_code": 28
            })),
            "S10's cancel entry carries §10's field list"
        );
        drop(app);
        drop(temp);
    }
    // Shape 5 — the crash form (T-371/D-244): the bracket and the
    // recovery sweep's interrupted entry, the one terminal no
    // deliberate stop writes. The corpse is seeded through the run's
    // own phase-0 writer (a `running` row over the project), and the
    // sweep is driven the way the startup tail drives it — the real
    // `Db::mark_interrupted_runs`, whose one transaction commits the
    // marking and the entries together.
    {
        let (temp, app) = sync_app();
        let repos = temp.path().join("repos");
        std::fs::create_dir(&repos).expect("the repos root must be creatable");
        let (project, repo) = sync_repo_project(
            &app,
            &repos,
            35,
            eunomia_store::settings::Scheme::A,
            eunomia_store::settings::BaseName::AgentsMd,
        );
        let database = sync_database_of(&app);
        let target = repo.join("AGENTS.md");
        let target_path = target.display().to_string();
        let build_hash = "1".repeat(64);
        let corpse = tauri::async_runtime::block_on(database.run({
            let project = project.clone();
            move |tx| {
                let run = eunomia_store::sync_runs::create_running(
                    tx,
                    "2026-01-01T00:00:00.000Z",
                    &[eunomia_store::sync_runs::NewSyncRunProject {
                        project_id: &project,
                        target_path: &target_path,
                        build_hash: &build_hash,
                    }],
                )
                .map_err(crate::db::sync_runs_to_app_error)?;
                // The bracket's opening half, exactly the phase-0
                // producer's shape (sync::phase0's own entry:
                // info/user/ok, the `sync_run` entity and id column)
                // — the crash state is a run that STARTED and never
                // finished, so the fixture seeds both halves the
                // process left behind.
                let mut entry = eunomia_store::action_log::LogEntry::new(
                    eunomia_store::action_log::Action::SyncRunStarted,
                    eunomia_store::action_log::Level::Info,
                    eunomia_store::action_log::Visibility::User,
                    eunomia_store::action_log::Outcome::Ok,
                );
                entry.entity = Some(eunomia_store::action_log::Entity {
                    kind: eunomia_store::action_log::EntityType::SyncRun,
                    id: run.id.as_str(),
                });
                entry.sync_run_id = Some(run.id.as_str());
                eunomia_store::action_log::insert(tx, &entry).map_err(|error| {
                    crate::store_errors::storage_to_app_error(
                        error,
                        crate::store_errors::StorageFamily::ActivityLogReads,
                    )
                })?;
                Ok(run)
            }
        }))
        .expect("seeding the corpse must work");
        let taken = database
            .mark_interrupted_runs(&eunomia_store::values::now_utc())
            .expect("the startup sweep must work");
        assert_eq!(taken, 1, "exactly the corpse was taken");
        let journal = sync_journal_of(&app, &corpse.id);
        assert_eq!(
            journal
                .iter()
                .map(|record| (
                    record.action.as_str(),
                    record.level.as_str(),
                    record.result.as_str(),
                    record.project_id.as_deref()
                ))
                .collect::<Vec<_>>(),
            vec![
                ("sync.run_interrupted", "info", "skipped", None),
                ("sync.run_started", "info", "ok", None),
            ],
            "the crash form's members: the bracket and the sweep's interrupted entry"
        );
        // The entry's own shape (the D-244 reading): the `sync_run`
        // entity and id column; `user` visibility (the Activity
        // window's own data); no details (§10 names no code for a
        // process death); no project (an interruption is about the
        // run). The run row itself went `interrupted` — the row and
        // the entry tell one story.
        assert_eq!(
            journal[0].entity,
            Some((
                eunomia_store::action_log::EntityType::SyncRun,
                corpse.id.clone()
            ))
        );
        assert_eq!(journal[0].visibility.as_str(), "user");
        assert_eq!(journal[0].details, None);
        assert_eq!(journal[0].sync_run_id.as_deref(), Some(corpse.id.as_str()));
        assert_eq!(
            sync_all_runs(&app),
            vec![(corpse.id.clone(), "interrupted".to_owned())],
            "the corpse is the crash-recovery verdict, the sweep's own marking"
        );
        drop(app);
        drop(temp);
    }
}

#[test]
fn sync_run_answers_honestly_without_a_database() {
    // Recovery mode (the `managed_db` honesty every database command
    // shares): no `Db` managed — the honest `NoDatabase` refusal, and
    // the flag the start took is RAII-released on the way out, so the
    // refusal cannot wedge SYS-004's state.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::commands::sync_run])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(crate::sync::state::SyncCancelSlot::new());
    let webview = main_webview(&app);

    let error = invoke_sync_run(&webview, serde_json::json!(null))
        .expect_err("a database-less sync must fail honestly");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("NoDatabase"),
        "the honest recovery-mode answer"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the refused start left the flag down"
    );
    drop(app);
    drop(temp);
}

// ---------------------------------------------------------------------------
// `sync_cancel` (T-120, §7.10 Sync module, SYS-003, §9.4 phase 2 step 3,
// D-210): the command that latches the live run's published token
// through the managed slot — the pinned T-284 path — and answers over
// the point-of-no-return knowledge the slot carries beside the token.
// ---------------------------------------------------------------------------

/// Waits until the sync flag goes up (the gated-run rendezvous):
/// phase 0 takes the flag BEFORE its first database transaction, so
/// "flag up + gate held" means the run is live and parked before its
/// cancel check — the bounded condition-wait over a shared atomic the
/// availability suite uses (never wall-time sleeps).
fn wait_for_sync_flag_up(app: &tauri::App<tauri::test::MockRuntime>) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while !app
        .state::<crate::sync::running::SyncRunning>()
        .is_running()
    {
        assert!(
            std::time::Instant::now() < deadline,
            "the spawned run must take the sync flag (it parks on the gated database)"
        );
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}

#[test]
fn sync_cancel_stops_the_live_run_before_the_backups() {
    // The card's DoD: "отмена в preflight не меняет файлы и время
    // синхронизации" — a cancel that lands while the run is live and
    // BEFORE its check point stops it the D-138 law's way, and not
    // one observable of a successful sync moves. The park is the
    // gated database: the run parks inside phase 0's snapshot read
    // (the flag is already up — phase 0 takes it first), the command
    // answers over the real IPC path (it owns no database access), and
    // the release lets the run walk to its ONE consultation, which
    // sees the latched token and stops before the backups. The
    // identity legs: the slot's published token shares the latch with
    // the token the test drove the run with (the D-147 probe), and
    // after the command answers THAT token is latched — only the
    // slot's token can do this, so the command reached the pipeline's
    // own latch through the slot (no second path, pinned).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        16,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, format!("Be brief.\n\n{SYNC_MARKER}\n"))
        .expect("writing the matching fixture must work");

    // The gate: the one database connection, parked in its own
    // transaction — the run's phase 0 will queue on it.
    let gate = DatabaseGate::hold(&app);

    // The run: driven through the body seam with the test's token
    // (the identity probe needs the latch it consults).
    let cancel = crate::sync::state::CancelToken::new();
    let running_token = cancel.clone();
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(
            handle,
            None,
            running_token,
            crate::sync::run::SyncRunSeams::production(),
        )
        .await
    });
    wait_for_sync_flag_up(&app);

    // The identity leg while parked: the slot holds the run's latch.
    let published = published_cancel_token(&app).expect("the live run's token is published");
    assert!(
        published.shares_latch(&cancel),
        "the slot's token shares the latch the pipeline consults"
    );

    // Act: the command, over the real IPC path. The run is live and
    // has not passed the point of no return — the answer is the
    // advisory `cancelled`, and the latch the command set is the
    // run's own (only the slot's token can latch it).
    let webview = main_webview(&app);
    let answer =
        invoke_sync_cancel(&webview).expect("a cancel is an outcome, not an error (D-138)");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::Cancelled,
        "the run had not passed the point of no return"
    );
    assert!(
        cancel.is_cancelled(),
        "the command latched the pipeline's own token through the slot — no second path"
    );

    // Release: phase 0 completes, the checkpoint runs, phase 1
    // verdicts, the D-25 gate (empty list), then the ONE consultation
    // sees the latch — the stop, before the backups.
    gate.release();
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the run must join")
        .expect("the cancelled run is an outcome, not an error");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the cancelled run answers its summary, got {outcome:?}");
    };
    assert_eq!(summary.verdict, "aborted");

    // THE DoD: not one target byte moved, no backup, no stamp.
    assert_eq!(
        std::fs::read(&target).expect("the target must be readable"),
        format!("Be brief.\n\n{SYNC_MARKER}\n").into_bytes(),
        "not one target byte moved"
    );
    assert!(sync_backup_files(temp.path()).is_empty(), "no backup");
    assert_eq!(
        sync_project_stamps(&app, &project),
        (None, None),
        "OUT-020: a cancelled run stamps nothing"
    );
    // MAIN-027's derivation source — the `finished_at` of the last
    // `success` run — has nothing to move to: the aborted row is the
    // run table's only row.
    assert_eq!(
        sync_all_runs(&app),
        vec![(summary.run_id.clone(), "aborted".to_owned())],
        "MAIN-027's source: no success row exists for a cancelled run"
    );
    // The stop row: the empty `error_code` literal, the class-only
    // line, phase 1's verdict staying (the D-131 tail shape).
    let rows = sync_run_rows(&app, &summary.run_id);
    assert_eq!(
        rows.iter()
            .map(|row| row.status.as_str())
            .collect::<Vec<_>>(),
        ["unchanged"],
        "the verdicts phase 1 wrote stay"
    );
    let row = sync_run_row(&app, &summary.run_id);
    assert_eq!(row.error_code.as_deref(), Some(""));
    assert_eq!(
        row.details.as_deref(),
        Some("cancelled by the user before the backups"),
        "the stop row's no-code literal and class-only line"
    );
    // The stop's journal claim (T-337/D-234), pinned HERE — on the
    // run cancelled through the REAL `sync_cancel` command's latch
    // (the published token the command latched above), not a planted
    // row: the run's bracket closes with its `sync.run_cancelled`
    // entry, in the D-234 shape — info/user/skipped (the unmirrored
    // Activity-window shape: the file log's `sync_run_aborted` info
    // line carries the reason the entry cannot), the `sync_run`
    // entity, no details (§10 names no user decision), no project.
    let journal = sync_journal_of(&app, &summary.run_id);
    assert_eq!(
        journal
            .iter()
            .map(|record| (
                record.action.as_str(),
                record.level.as_str(),
                record.result.as_str()
            ))
            .collect::<Vec<_>>(),
        vec![
            ("sync.run_cancelled", "info", "skipped"),
            ("sync.run_started", "info", "ok"),
        ],
        "the cancelled run's bracket closes with its cancel entry"
    );
    assert_eq!(
        journal[0].entity,
        Some((
            eunomia_store::action_log::EntityType::SyncRun,
            summary.run_id.clone()
        )),
        "the entry's entity is the run it stopped"
    );
    assert_eq!(
        journal[0].details, None,
        "no §10 code names a user decision"
    );
    assert_eq!(
        journal[0].project_id, None,
        "a cancel is about the run, not one project"
    );
    // The slot cleared with the answer, the census holds exactly one
    // empty literal, and the flag freed (§9.4 phase 4 step 5's reset
    // happens at the stop the same way).
    assert!(
        published_cancel_token(&app).is_none(),
        "the cancel stop cleared the slot"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        1,
        "the cancel stop is one of the two \"\" spellings"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag freed with the stop"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_cancel_after_the_point_of_no_return_answers_too_late() {
    // §9.4 phase 2 step 3 ("After phase 2 succeeds, the run cannot be
    // canceled"), through the COMMAND this time: the run is parked
    // mid-phase-3 (the D-147 seam — past the check), the command
    // latches the token anyway (the harmless no-op D-147 pinned over
    // the raw token) and answers `tooLate` over the knowledge latch;
    // the released run finishes `success` with its write stamped.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        17,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let cancel = crate::sync::state::CancelToken::new();
    let running_token = cancel.clone();
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, running_token, seams).await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");

    // Act: the command over the real IPC path — the knowledge latch
    // says the run passed the point of no return.
    let webview = main_webview(&app);
    let answer = invoke_sync_cancel(&webview)
        .expect("a declined cancel is an outcome, not an error (D-138)");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::TooLate,
        "§9.4 phase 2 step 3: the run is past the point of no return"
    );
    // The latch landed anyway — the harmless no-op, on the run's own
    // token (only the slot's token can latch the test's clone).
    assert!(
        cancel.is_cancelled(),
        "the command still latched the pipeline's own token — the no-op §9.4 defines"
    );

    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("a post-phase-2 cancel cannot fail the run");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the too-late-cancelled run completes, got {outcome:?}");
    };
    assert_eq!(summary.verdict, "success", "the no-op, per §9.4");
    assert_eq!(summary.projects_written, 1, "the write really happened");
    assert!(
        sync_project_stamps(&app, &project).0.is_some(),
        "OUT-020: the finished run stamped the project"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "a finished run carries NULL, never the empty literal"
    );
    // The too-late convergence shape journals nothing new (T-337):
    // the post-consultation latch is the no-op §9.4 phase 2 step 3
    // defines, so no stop path runs and the finished run's journal
    // holds no `sync.run_cancelled` entry.
    assert!(
        sync_journal_of(&app, &summary.run_id)
            .iter()
            .all(|record| record.action.as_str() != "sync.run_cancelled"),
        "a too-late cancel journals no cancel entry — the run finished"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_cancel_during_the_backups_answers_too_late() {
    // Round-1 P2-1 (the mark's LOWER bound): the cancel window closes
    // BEFORE phase 2 begins — the consultation is the check point
    // D-138 placed before the backups — so a cancel arriving while
    // the copies run answers `tooLate`: the consultation already
    // happened, and no code will ever perform the stop a `cancelled`
    // answer would name (the card's "до окончания фазы 2" is served
    // a fortiori — the effective point is the single consultation,
    // and during the backups it has passed). The parked COPY seam
    // (the phase-2 twin of the parked write) makes the
    // during-phase-2 position deterministic, boxing the mark from
    // both sides: a hoist to publication reddens the DoD test (M3),
    // a drop to after phase 2 reddens THIS test (M8).
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        19,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let production_backup = crate::sync::run::SyncRunSeams::production().backup;
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: std::sync::Arc::new(move |target: &eunomia_fs::backup::BackupTarget<'_>| {
            entered_tx
                .send(target.source.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked copy");
            production_backup(target)
        }),
        write: crate::sync::run::SyncRunSeams::production().write,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
    };
    let cancel = crate::sync::state::CancelToken::new();
    let running_token = cancel.clone();
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, running_token, seams).await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its backups phase");

    // Act: the command, over the real IPC path, while the run parks
    // INSIDE phase 2 — the knowledge answers "the window closed"
    // (the consultation passed before the phase began).
    let webview = main_webview(&app);
    let answer = invoke_sync_cancel(&webview)
        .expect("a declined cancel is an outcome, not an error (D-138)");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::TooLate,
        "the run's single consultation already passed — no stop exists"
    );
    // The latch still landed — the harmless no-op, on the run's own
    // token (only the slot's token can latch the test's clone).
    assert!(
        cancel.is_cancelled(),
        "the command still latched the pipeline's own token — the no-op §9.4 defines"
    );

    release_tx
        .send(())
        .expect("the parked copy must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("a during-phase-2 cancel cannot fail the run");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the too-late-cancelled run completes, got {outcome:?}");
    };
    assert_eq!(summary.verdict, "success", "the run finishes on its own");
    assert_eq!(summary.projects_written, 1, "the write really happened");
    // The run's own aftermath landed: the copy exists, the stamp
    // landed — a `cancelled` answer here would have been a lie the
    // run's answer immediately contradicts.
    assert_eq!(
        sync_backup_files(temp.path()).len(),
        1,
        "the parked copy completed with the run"
    );
    assert!(
        sync_project_stamps(&app, &project).0.is_some(),
        "OUT-020: the finished run stamped the project"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "a finished run carries NULL, never the empty literal"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_cancel_with_no_live_run_answers_nothing_to_cancel() {
    // The scan twin's converging no-op: no run is live (the slot is
    // empty), so the stale-click / window-close race must not error —
    // the answer names the state, and the re-send converges. Nothing
    // is written: no run row exists.
    let (temp, app) = sync_app();
    let webview = main_webview(&app);
    assert!(published_cancel_token(&app).is_none(), "no run is live");
    // The journal count this test found, before any cancel: the
    // pinned fact is "the convergence WROTE nothing", so the count
    // it leaves must equal the count it found (not global emptiness,
    // which would break for unrelated reasons the day a fixture
    // journals a setup entry).
    let journal_before = journal_entries(&sync_database_of(&app)).len();

    let answer = invoke_sync_cancel(&webview).expect("the no-run arm is an outcome");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::NothingToCancel,
        "the converging no-op (the scan_cancel mirror)"
    );
    // Idempotent: the re-send converges.
    assert_eq!(
        invoke_sync_cancel(&webview).expect("the re-send must answer"),
        crate::sync::cancel::SyncCancelOutcome::NothingToCancel
    );
    assert_eq!(
        sync_all_runs(&app),
        Vec::<(String, String)>::new(),
        "nothing was written — no run row exists"
    );
    // The convergence shapes journal nothing (T-337): the command
    // owns no database access (D-210's structural claim; this pin is
    // its behavioral proof) — the count it found is the count it
    // left, so no `sync.run_cancelled` entry (or any other) landed.
    assert_eq!(
        journal_entries(&sync_database_of(&app)).len(),
        journal_before,
        "a nothingToCancel answer writes no journal entry"
    );
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the flag was never taken"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_cancel_answers_nothing_to_cancel_in_recovery_mode() {
    // Round-1 P3-2, pinning D-210 point 6's claim: the command owns
    // NO database access, so recovery mode (no `Db` managed; the slot
    // managed in every mode, D-147 — empty there by construction,
    // a sync refusing at phase 0) answers `nothingToCancel`, NOT the
    // `NoDatabase` refusal the database commands give. The claim is
    // structural here, not by inspection: the app below manages no
    // `Db` at all, and the invoke succeeds.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::sync::cancel::sync_cancel])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(crate::sync::state::SyncCancelSlot::new());
    let webview = main_webview(&app);

    let answer = invoke_sync_cancel(&webview).expect("the recovery-mode arm is an outcome");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::NothingToCancel,
        "no database, no live run — the honest converging answer, not NoDatabase"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_lost_starts_exit_leaves_the_live_runs_token_published() {
    // T-636/D-549 (the audit's part-5 P3): two overlapping starts
    // where the loser wins the publish race and the winner takes the
    // flag. The loser's exit runs its real lease drop while the
    // winner is parked inside phase 0 — and with the flag holder's
    // publication INSIDE phase 0 (immediately after the take), the
    // slot already holds the winner's token by then: the loser's
    // `clear_if_current` no-ops, the cancel in that window latches
    // the LIVE run, and the released run answers the `aborted`
    // summary. The interleaving's one unreachable-through-the-API
    // step — the loser publishing FIRST — is constructed by the
    // cfg(test) `publish_for_tests` helper (D-549 reading 7); every
    // other step runs production code: the winner's real
    // `sync_run_with` parked at the database gate, the loser's real
    // refused start (whose lease drop is the real clear), the real
    // IPC cancel. The mutation — reverting the post-take publication
    // — empties the slot right here: the winner's publication would
    // sit at phase 0's end, parked behind the gate, and the loser's
    // clear would match its own token.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        16,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, format!("Be brief.\n\n{SYNC_MARKER}\n"))
        .expect("writing the matching fixture must work");

    // The race outcome under test: the loser's step-0 publication
    // landed FIRST — the slot holds the loser's token when the
    // winner starts.
    let loser = crate::sync::state::CancelToken::new();
    app.state::<crate::sync::state::SyncCancelSlot>()
        .publish_for_tests(&loser);

    // The gate: the one database connection, parked in its own
    // transaction — the winner's phase 0 will queue on it (the flag
    // and the publication are already behind it).
    let gate = DatabaseGate::hold(&app);

    // The winner: driven through the body seam with the test's token
    // (the identity legs need the latch it consults).
    let winner = crate::sync::state::CancelToken::new();
    let running_token = winner.clone();
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(
            handle,
            None,
            running_token,
            crate::sync::run::SyncRunSeams::production(),
        )
        .await
    });
    wait_for_sync_flag_up(&app);

    // The publication rendezvous: FROM THE TAKE ONWARD the slot holds
    // the flag holder's token (D-549's invariant — the publish is a
    // few instructions after the take this wait already proved, but
    // another thread may observe the flag between the two). A bounded
    // condition-wait, never a wall-time sleep.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        if let Some(published) = published_cancel_token(&app)
            && published.shares_latch(&winner)
        {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "the flag holder's token must be published right after the \
             take (the invariant under test — pre-fix the publication \
             sits at phase 0's end, parked behind the gate)"
        );
        std::thread::sleep(std::time::Duration::from_millis(1));
    }

    // The loser's exit, through the real path: a refused start whose
    // lease drop performs the real `clear_if_current`.
    let loser_handle = app.app_handle().clone();
    let loser_token = loser.clone();
    let refused = tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
        loser_handle,
        None,
        loser_token,
        crate::sync::run::SyncRunSeams::production(),
    ));
    assert_eq!(
        refused
            .expect_err("the second start must be refused")
            .code
            .as_str(),
        "E_SYNC_RUNNING",
        "the loser's exit is the typed flag refusal — the envelope \
         whose lease drop is the subject of this test"
    );

    // THE window: after the loser's exit the slot still holds the
    // winner's token — the loser's clear matched nothing.
    let published = published_cancel_token(&app)
        .expect("the loser's exit must not empty the slot while the winner is live");
    assert!(
        published.shares_latch(&winner),
        "the slot holds the flag holder's token, not the loser's"
    );

    // The cancel in the window: the answer is the advisory
    // `cancelled`, and the latch it set is the LIVE run's own.
    let webview = main_webview(&app);
    let answer =
        invoke_sync_cancel(&webview).expect("a cancel is an outcome, not an error (D-138)");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::Cancelled,
        "the run is live and has not passed the point of no return"
    );
    assert!(
        winner.is_cancelled(),
        "the command latched the pipeline's own token through the slot"
    );

    // Release: the winner's phase 0 completes, the checkpoint runs,
    // phase 1 verdicts, the D-25 gate (empty list), then the ONE
    // consultation sees the latch — the stop, before the backups.
    gate.release();
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the run must join")
        .expect("the cancelled run is an outcome, not an error");
    let crate::sync::run::SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the cancelled run answers its summary, got {outcome:?}");
    };
    assert_eq!(summary.verdict, "aborted");

    // THE DoD: not one target byte moved, no backup, no stamp; the
    // run's answer cleared the slot with its lease; the run table
    // holds the aborted row alone.
    assert_eq!(
        std::fs::read(&target).expect("the target must be readable"),
        format!("Be brief.\n\n{SYNC_MARKER}\n").into_bytes(),
        "not one target byte moved"
    );
    assert!(sync_backup_files(temp.path()).is_empty(), "no backup");
    assert_eq!(
        sync_project_stamps(&app, &project),
        (None, None),
        "OUT-020: a cancelled run stamps nothing"
    );
    assert!(
        published_cancel_token(&app).is_none(),
        "the answered run cleared the slot with its lease"
    );
    assert_eq!(
        sync_all_runs(&app),
        vec![(summary.run_id.clone(), "aborted".to_owned())],
        "the aborted row is the run table's only row"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_point_of_no_return_knowledge_resets_between_runs() {
    // The knowledge latch's lifecycle: it resets with the lease when
    // the run that marked it answers. Run 1 completes past the point
    // (parked mid-phase-3, released); run 2 then parks BEFORE its own
    // check (the gated database) — a cancel over run 2 must answer
    // `cancelled`, not a stale `tooLate`, and run 2 stops at ITS
    // check. The success row run 1 wrote is what MAIN-027's
    // derivation keeps pointing at after run 2's abort.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        18,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");

    // Run 1: parked mid-phase-3 (past the point), released, completes.
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let first_handle = app.app_handle().clone();
    let first = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(
            first_handle,
            None,
            crate::sync::state::CancelToken::new(),
            seams,
        )
        .await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("run 1 must reach its write phase");
    release_tx
        .send(())
        .expect("run 1's parked write must be released");
    let outcome = tauri::async_runtime::block_on(first)
        .expect("run 1 must join")
        .expect("run 1 must finish");
    let crate::sync::run::SyncRunOutcome::Completed {
        summary: first_summary,
    } = outcome
    else {
        panic!("run 1 completes, got {outcome:?}");
    };
    assert_eq!(first_summary.verdict, "success", "run 1 passed the point");
    assert!(
        published_cancel_token(&app).is_none(),
        "run 1's lease cleared the slot with its answer"
    );

    // Run 2: the gated database parks phase 0 BEFORE its own check.
    let gate = DatabaseGate::hold(&app);
    let second_handle = app.app_handle().clone();
    let second = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(
            second_handle,
            None,
            crate::sync::state::CancelToken::new(),
            crate::sync::run::SyncRunSeams::production(),
        )
        .await
    });
    wait_for_sync_flag_up(&app);

    let webview = main_webview(&app);
    let answer = invoke_sync_cancel(&webview).expect("the second cancel must answer");
    assert_eq!(
        answer,
        crate::sync::cancel::SyncCancelOutcome::Cancelled,
        "run 2 had not passed the point — the knowledge reset with run 1's lease"
    );

    gate.release();
    let outcome = tauri::async_runtime::block_on(second)
        .expect("run 2 must join")
        .expect("the cancelled run is an outcome");
    let crate::sync::run::SyncRunOutcome::Completed {
        summary: second_summary,
    } = outcome
    else {
        panic!("run 2 answers its summary, got {outcome:?}");
    };
    assert_eq!(
        second_summary.verdict, "aborted",
        "run 2 stops at ITS check (the command latched run 2's token)"
    );
    // MAIN-027's derivation source after both runs: exactly one
    // success row — run 1's — and run 2's abort beside it.
    assert_eq!(
        sync_all_runs(&app),
        vec![
            (first_summary.run_id.clone(), "success".to_owned()),
            (second_summary.run_id.clone(), "aborted".to_owned()),
        ],
        "MAIN-027's source: run 1's success row survives run 2's abort"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        1,
        "run 2's cancel stop is the one \"\" spelling; run 1 holds NULL"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_cancel_answers_the_honest_fallback_when_the_slot_is_not_managed() {
    // The D-037 honest fallback (the `scan_cancel` shape): the slot
    // is managed by `setup` before anything that could fail, so its
    // absence is an uninitialized-app bug — the typed refusal naming
    // the state, not a panic and not a silent Ok that would hide the
    // wiring gap.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![crate::sync::cancel::sync_cancel])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::sync::running::SyncRunning::new());
    let webview = main_webview(&app);

    let error = invoke_sync_cancel(&webview)
        .expect_err("the missing slot must refuse honestly, not answer");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SyncCancelSlotMissing"),
        "the diagnostic names the missing managed state"
    );
    drop(app);
}

#[test]
fn the_sync_cancel_outcome_tags_serialize_as_the_wire_spellings() {
    // The three states on the wire, the `SyncPhaseWire` pin's shape:
    // the generated TS union is literal-typed over these tags, so the
    // spellings are the frontend's contract.
    use crate::sync::cancel::SyncCancelOutcome;
    for (variant, tag) in [
        (SyncCancelOutcome::Cancelled, "cancelled"),
        (SyncCancelOutcome::TooLate, "tooLate"),
        (SyncCancelOutcome::NothingToCancel, "nothingToCancel"),
    ] {
        let wire = serde_json::to_value(&variant).expect("the variant must serialize");
        assert_eq!(wire, serde_json::json!({ "outcome": tag }));
        let back: SyncCancelOutcome =
            serde_json::from_value(wire).expect("the wire spelling must round-trip into the DTO");
        assert_eq!(back, variant);
    }
}

#[test]
fn the_sync_cancel_command_is_registered_with_the_specta_builder() {
    // The §7.10 Sync-module name, registered exactly once — the
    // `sync_run` pin's shape (the D-034 wiring-pin rationale: without
    // this pin, dropping the registration would leave
    // `export_bindings_are_up_to_date` green while it silently
    // rewrote the committed bindings without the command).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("sync::cancel::sync_cancel").count(),
        1,
        "lib.rs must register the `sync_cancel` command exactly once (§7.10, T-120)"
    );
}

#[test]
fn the_sync_run_command_is_registered_with_the_specta_builder() {
    // The §7.10 Sync-module name, registered exactly once — the D-034
    // wiring-pin rationale: without this pin, dropping the
    // registration would leave `export_bindings_are_up_to_date` green
    // while it silently rewrote the committed bindings without the
    // command.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("commands::sync_run").count(),
        1,
        "lib.rs must register the `sync_run` command exactly once (§7.10, T-118)"
    );
}

// ---------------------------------------------------------------------------
// `sync_status` / `sync_last_result` (T-121, §7.10 Sync module,
// MAIN-024…027/031, LOG-007, OUT-009, §9.4 phase 4 step 4, D-217)
// ---------------------------------------------------------------------------

/// Invokes `sync_status` over the real IPC envelope, deserializing the
/// answer into the typed DTO; errors come back as the serialized
/// `AppError` JSON.
fn invoke_sync_status(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<crate::sync::reads::SyncStatus, serde_json::Value> {
    match tauri::test::get_ipc_response(
        webview,
        invoke_request("sync_status", serde_json::json!({})),
    ) {
        Ok(payload) => Ok(payload
            .deserialize::<crate::sync::reads::SyncStatus>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Invokes `sync_last_result` over the real IPC envelope, deserializing
/// the answer into the typed outcome; errors come back as the
/// serialized `AppError` JSON.
fn invoke_sync_last_result(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<crate::sync::reads::SyncLastResult, serde_json::Value> {
    match tauri::test::get_ipc_response(
        webview,
        invoke_request("sync_last_result", serde_json::json!({})),
    ) {
        Ok(payload) => Ok(payload
            .deserialize::<crate::sync::reads::SyncLastResult>()
            .expect("the success payload must deserialize into the outcome DTO")),
        Err(error) => Err(error),
    }
}

#[test]
fn the_sync_reads_answer_the_cold_start_of_a_fresh_database() {
    // The no-runs arm (MAIN-024's panel before the first sync): every
    // member is a fact, none an error — nothing is running, no
    // success time exists (MAIN-027 has nothing to derive from), the
    // last attempt is not partial, no project carries unsynced
    // changes (DB-021 over zero projects), and the last result is the
    // `noRuns` STATE (D-138's answer-shape discipline: never an `Err`
    // over the absence of data).
    let (temp, app) = sync_app();
    let webview = main_webview(&app);

    let status = invoke_sync_status(&webview).expect("a fresh database answers its status");
    assert_eq!(
        status,
        crate::sync::reads::SyncStatus {
            is_running: false,
            last_success_finished_at: None,
            last_attempt_partial: false,
            dirty_projects: 0,
        },
        "the pre-first-sync panel: four honest facts, no error"
    );
    assert_eq!(
        invoke_sync_last_result(&webview).expect("a fresh database answers its last result"),
        crate::sync::reads::SyncLastResult::NoRuns,
        "no terminal run row exists yet"
    );
    // The idempotent re-send converges (the poll posture).
    assert_eq!(
        invoke_sync_last_result(&webview).expect("the re-send converges"),
        crate::sync::reads::SyncLastResult::NoRuns
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "no run rows exist at all"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_partial_attempt_keeps_the_success_time_and_serves_the_reasons() {
    // The card's DoD: "после partial общее время не меняется, а сводка
    // содержит причины". A success run moves MAIN-027's derived time;
    // the PARTIAL attempt after it (one project `unchanged`, one
    // scheme-B target without markers `skipped`) moves NOTHING — the
    // member still answers the SUCCESS run's `finished_at` (§9.4
    // phase 4 step 4: "For `partial`, the overall time is not
    // updated") — the panel flips "Last attempt: partial", the dirty
    // pill counts the skipped project's unsynced changes (DB-021:
    // its build is non-empty and it was never stamped), and the
    // summary carries the per-project REASONS OUT-009/MAIN-031
    // demand (the skip's `E_MARKERS_INVALID` code and class-only
    // message) plus the run-level code through the seam (NULL on a
    // finished run — "no code").
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (alpha, alpha_repo) = sync_repo_project(
        &app,
        &repos,
        20,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &alpha, "Be brief.");
    std::fs::write(alpha_repo.join("AGENTS.md"), b"old bytes")
        .expect("the fixture must be writable");
    let webview = main_webview(&app);

    // Run 1 — success: the file differs, so it is written, and phase
    // 4's finish moves MAIN-027's derivation source.
    let outcome = invoke_sync_run(&webview, serde_json::json!(null)).expect("the run must work");
    let crate::sync::run::SyncRunOutcome::Completed { summary: first } = outcome else {
        panic!("the first run completes");
    };
    assert_eq!(first.verdict, "success");
    let first_finished = first.finished_at.clone().expect("phase 4 stamped the end");

    // Run 2 — partial: alpha now matches its build (`unchanged`), and
    // a scheme-B project without markers refuses the preflight
    // (`skipped`, E_MARKERS_INVALID — the `the_summary_carries_the_
    // skip_and_failure_codes_by_name` fixture shape).
    let (beta, beta_repo) = sync_repo_project(
        &app,
        &repos,
        21,
        eunomia_store::settings::Scheme::B,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &beta, "Run the tests.");
    std::fs::write(beta_repo.join("AGENTS.md"), b"no markers at all\n")
        .expect("the markerless fixture must be writable");
    let outcome = invoke_sync_run(&webview, serde_json::json!(null)).expect("the run must work");
    let crate::sync::run::SyncRunOutcome::Completed { summary: second } = outcome else {
        panic!("the partial run completes over its rows");
    };
    assert_eq!(second.verdict, "partial");

    // THE DoD, half 1: the overall time did not move.
    let status = invoke_sync_status(&webview).expect("the status read must work");
    assert!(
        !status.is_running,
        "the run answered — SYS-004's flag is free"
    );
    assert_eq!(
        status.last_success_finished_at.as_deref(),
        Some(first_finished.as_str()),
        "MAIN-027: a `partial` finish moves the derivation source nothing — \
         the member still answers the SUCCESS run's stamp"
    );
    assert!(
        status.last_attempt_partial,
        "§9.4 phase 4 step 4: the UI shows \"Last attempt: partial\""
    );
    assert_eq!(
        status.dirty_projects, 1,
        "DB-021: the skipped project's build is non-empty and it was never \
         stamped — the counter pill counts it (the written one is clean)"
    );

    // THE DoD, half 2: the summary carries the reasons.
    let answered = invoke_sync_last_result(&webview).expect("the last-result read must work");
    let crate::sync::reads::SyncLastResult::Completed {
        summary,
        error_code,
    } = answered
    else {
        panic!("a terminal run exists — the answer is its summary, got {answered:?}");
    };
    assert_eq!(
        summary.run_id, second.run_id,
        "the LAST attempt is answered"
    );
    assert_eq!(summary.verdict, "partial");
    assert_eq!(summary.projects_total, 2);
    assert_eq!(summary.projects_written, 0);
    assert_eq!(summary.projects_unchanged, 1);
    assert_eq!(summary.projects_skipped, 1);
    assert_eq!(summary.projects_failed, 0);
    assert_eq!(
        summary
            .projects
            .iter()
            .map(|entry| (entry.project_id.as_str(), entry.status.as_str()))
            .collect::<Vec<_>>(),
        [(alpha.as_str(), "unchanged"), (beta.as_str(), "skipped")],
        "every project of the attempt, in sort_order, each with exactly one status"
    );
    let skipped = &summary.projects[1];
    assert_eq!(skipped.error_code.as_deref(), Some("E_MARKERS_INVALID"));
    assert!(
        skipped.error_message.is_some(),
        "OUT-009/MAIN-031: the reason rides the row"
    );
    // The run-level code through the ONE seam: a finished run's cell
    // is NULL — the collapsed "no code" answer.
    assert_eq!(error_code, None, "a finished run names no run-level code");
    // The census over this test's run shapes: two finished runs,
    // neither a user-shaped stop — zero empty literals (D-147).
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "finished runs hold NULL, never the empty literal"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_last_result_reads_the_run_code_through_the_seam() {
    // The pinned T-282 path (D-147's half 3), bound to the real
    // reading path: the RUN row's `error_code` reaches the wire ONLY
    // through `run_error_code_or_none`. An error abort's §10 literal
    // (E_BACKUP_FAILED, the phase's own abort) SURFACES as the
    // `completed` arm's `error_code`; the cancel stop's empty literal
    // COLLAPSES to "no code" — the raw cell says `Some("")`, the wire
    // must answer `None`, and re-deciding the spelling here is the
    // exact drift the seam exists to prevent. The abort stamps ride
    // the injected abort clock (D-197), pinned to a FIXED far-future
    // instant, so the derivation-source discriminator is
    // deterministic: the newest terminal row's far-future
    // `finished_at` must NEVER leak into MAIN-027's member.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        22,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let webview = main_webview(&app);

    // Run 1 — the error abort: the copy refuses, the phase aborts the
    // row with its own §10 literal.
    let seams = crate::sync::run::SyncRunSeams {
        backup: std::sync::Arc::new(|_target: &eunomia_fs::backup::BackupTarget<'_>| {
            Err(eunomia_fs::backup::BackupError::FolderCreateFailed {
                path: std::path::PathBuf::from("/data/backups"),
                source: std::io::Error::from_raw_os_error(13),
            })
        }),
        write: crate::sync::run::SyncRunSeams::production().write,
        abort_clock: std::sync::Arc::new(|| jiff::Timestamp::constant(1_800_000_000, 0)),
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
    };
    let error = run_sync_with(&app, None, crate::sync::state::CancelToken::new(), seams)
        .expect_err("the failing copy must abort the run");
    assert_eq!(error.code.as_str(), "E_BACKUP_FAILED");

    let answered = invoke_sync_last_result(&webview).expect("the read must work");
    let crate::sync::reads::SyncLastResult::Completed {
        summary,
        error_code,
    } = answered
    else {
        panic!("the abort row is terminal — the answer is its summary");
    };
    assert_eq!(summary.verdict, "aborted");
    assert_eq!(
        error_code.as_deref(),
        Some("E_BACKUP_FAILED"),
        "the run-level §10 literal surfaces through the seam"
    );

    // Run 2 — the cancel stop: the row goes `aborted` with the EMPTY
    // no-code literal (the pre-latched token's shape), stamped by the
    // same fixed far-future clock.
    let cancel = crate::sync::state::CancelToken::new();
    cancel.cancel();
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        write: crate::sync::run::SyncRunSeams::production().write,
        abort_clock: std::sync::Arc::new(|| jiff::Timestamp::constant(1_800_001_000, 0)),
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
    };
    let outcome = run_sync_with(&app, None, cancel, seams)
        .expect("the cancelled run is an outcome, not an error");
    let crate::sync::run::SyncRunOutcome::Completed { summary: cancelled } = outcome else {
        panic!("the cancelled run answers its summary");
    };
    assert_eq!(cancelled.verdict, "aborted");
    assert_eq!(
        sync_run_row(&app, &cancelled.run_id).error_code.as_deref(),
        Some(""),
        "the raw cell spells the user-shaped stop the store writer's way"
    );

    let answered = invoke_sync_last_result(&webview).expect("the read must work");
    let crate::sync::reads::SyncLastResult::Completed {
        summary,
        error_code,
    } = answered
    else {
        panic!("the cancel stop is terminal — the answer is its summary");
    };
    assert_eq!(summary.run_id, cancelled.run_id, "the NEWEST terminal row");
    assert_eq!(summary.verdict, "aborted");
    assert_eq!(
        error_code, None,
        "THE SEAM: the empty literal collapses to \"no code\" — the raw cell \
         says Some(\"\"), the wire answers None"
    );
    assert_eq!(
        summary.details.as_deref(),
        Some("cancelled by the user before the backups"),
        "the stop row's class-only line rides the summary"
    );
    // The deterministic derivation-source discriminator: the newest
    // terminal row's `finished_at` is the fixed far-future stamp, and
    // MAIN-027's member must answer it never (no success run exists).
    let status = invoke_sync_status(&webview).expect("the status read must work");
    assert_eq!(
        status.last_success_finished_at, None,
        "no success run exists — the far-future abort stamps never leak into \
         MAIN-027's derived member"
    );
    assert!(
        !status.last_attempt_partial,
        "the last attempt is the abort, never a partial verdict"
    );
    // The census over this test's run shapes: one error abort (its §10
    // literal) and one cancel stop (the empty literal) — exactly one.
    assert_eq!(
        count_empty_run_error_codes(&app),
        1,
        "the cancel stop is one of the two \"\" spellings; the error abort \
         carries its §10 literal"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_status_reports_the_live_run_and_last_result_answers_the_previous_attempt() {
    // The live arm (MAIN-024's panel while a run is live): the flag
    // member answers SYS-004's truth, and the last result answers the
    // PREVIOUS terminal attempt — a live run is not an attempt yet,
    // and its half-written row set must not leak into a summary
    // (D-217's cold-start reading). The park is the parked WRITE seam
    // (the D-147/D-210 shape): the run is mid-phase-3, the flag is
    // held, and the database is free between the write transactions,
    // so the two reads answer while the run is provably live. After
    // the release the run finishes `success` and BOTH reads move.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        23,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let webview = main_webview(&app);

    // Run 1 — success: the terminal row the live arm must answer.
    let outcome = invoke_sync_run(&webview, serde_json::json!(null)).expect("the run must work");
    let crate::sync::run::SyncRunOutcome::Completed { summary: first } = outcome else {
        panic!("the first run completes");
    };
    assert_eq!(first.verdict, "success");
    let first_finished = first.finished_at.clone().expect("phase 4 stamped the end");
    // An external edit makes the target differ again, so run 2's
    // phase 3 really writes (and parks on the seam).
    std::fs::write(&target, b"changed bytes").expect("the edit must land");

    // Run 2 — live, parked mid-write.
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let _parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");
    assert!(
        app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "the rendezvous proof: the run holds SYS-004's flag while parked"
    );

    // Act: both reads over the real IPC path, while the run is live.
    let status = invoke_sync_status(&webview).expect("the status read must work");
    assert!(status.is_running, "MAIN-024: the panel knows a run is live");
    assert_eq!(
        status.last_success_finished_at.as_deref(),
        Some(first_finished.as_str()),
        "MAIN-027 keeps answering the last success while a new run is live"
    );
    assert!(
        !status.last_attempt_partial,
        "the live run is not an attempt yet — the last attempt is still the \
         previous terminal one"
    );
    let answered = invoke_sync_last_result(&webview).expect("the last-result read must work");
    let crate::sync::reads::SyncLastResult::Completed { summary, .. } = answered else {
        panic!("a terminal run exists — the answer is its summary");
    };
    assert_eq!(
        summary.run_id, first.run_id,
        "the PREVIOUS terminal attempt is answered, never the live run's \
         half-written rows"
    );
    assert_eq!(summary.verdict, "success");

    // Release: the run finishes, and both reads move.
    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("the run completes");
    let crate::sync::run::SyncRunOutcome::Completed { summary: second } = outcome else {
        panic!("the released run completes");
    };
    assert_eq!(second.verdict, "success");

    let status = invoke_sync_status(&webview).expect("the status read must work");
    assert!(!status.is_running, "§9.4 phase 4 step 5 freed the flag");
    let answered = invoke_sync_last_result(&webview).expect("the last-result read must work");
    let crate::sync::reads::SyncLastResult::Completed { summary, .. } = answered else {
        panic!("the finished run is the last attempt now");
    };
    assert_eq!(
        summary.run_id, second.run_id,
        "the finished run is answered"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "both runs are finished — the census holds zero empty literals"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_reads_answer_honestly_without_a_database() {
    // Recovery mode (the `managed_db` honesty every database command
    // shares): no `Db` managed — both reads answer the honest
    // `NoDatabase` refusal. The flag state IS managed (the `setup`
    // shape), so `sync_status`'s flag read succeeds first and the
    // database edge answers after it — the recovery screen has no
    // sync panel to serve, and a pretend-empty status would lie.
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::sync::reads::sync_status,
            crate::sync::reads::sync_last_result
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(data_dirs::DataRoot(temp.path().to_path_buf()));
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(crate::sync::state::SyncCancelSlot::new());
    let webview = main_webview(&app);

    for command in ["sync_status", "sync_last_result"] {
        let error = match tauri::test::get_ipc_response(
            &webview,
            invoke_request(command, serde_json::json!({})),
        ) {
            Ok(payload) => panic!("{command} must refuse without a database, got {payload:?}"),
            Err(error) => error,
        };
        assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
        assert_eq!(
            error["details"]["os_kind"],
            serde_json::json!("NoDatabase"),
            "{command}: the honest recovery-mode answer"
        );
    }
    assert!(
        !app.state::<crate::sync::running::SyncRunning>()
            .is_running(),
        "no run is live (and none could start)"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_sync_last_result_outcome_tags_serialize_as_the_wire_spellings() {
    // The two states on the wire, the `SyncCancelOutcome` pin's shape:
    // the generated TS union is literal-typed over these tags, so the
    // spellings are the frontend's contract.
    use crate::sync::reads::SyncLastResult;
    let wire = serde_json::to_value(&SyncLastResult::NoRuns).expect("the variant must serialize");
    assert_eq!(wire, serde_json::json!({ "outcome": "noRuns" }));
    let back: SyncLastResult =
        serde_json::from_value(wire).expect("the wire spelling must round-trip");
    assert_eq!(back, SyncLastResult::NoRuns);

    // The completed arm's tag and member names (the summary's own
    // members are D-138's DTO — pinned by its round-trip; here the
    // ARM's shape is the contract).
    let completed = SyncLastResult::Completed {
        summary: crate::sync::run::SyncRunSummary {
            run_id: "run-1".to_owned(),
            verdict: "partial".to_owned(),
            started_at: "2026-11-26T08:00:00.000Z".to_owned(),
            finished_at: Some("2026-11-26T08:00:02.000Z".to_owned()),
            projects_total: 1,
            projects_written: 0,
            projects_unchanged: 1,
            projects_skipped: 0,
            projects_failed: 0,
            details: None,
            projects: Vec::new(),
        },
        error_code: None,
    };
    let wire = serde_json::to_value(&completed).expect("the variant must serialize");
    assert_eq!(
        wire["outcome"],
        serde_json::json!("completed"),
        "the arm's tag, the SyncRunOutcome family spelling"
    );
    assert_eq!(wire["error_code"], serde_json::json!(null));
    assert_eq!(wire["summary"]["verdict"], serde_json::json!("partial"));
    let back: SyncLastResult =
        serde_json::from_value(wire).expect("the wire spelling must round-trip");
    assert_eq!(back, completed);
}

#[test]
fn the_sync_read_commands_are_registered_with_the_specta_builder() {
    // The §7.10 Sync-module names, registered exactly once each — the
    // `sync_run` pin's shape (the D-034 wiring-pin rationale: without
    // this pin, dropping a registration would leave
    // `export_bindings_are_up_to_date` green while it silently
    // rewrote the committed bindings without the command).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("sync::reads::sync_status").count(),
        1,
        "lib.rs must register the `sync_status` command exactly once (§7.10, T-121)"
    );
    assert_eq!(
        lib.matches("sync::reads::sync_last_result").count(),
        1,
        "lib.rs must register the `sync_last_result` command exactly once (§7.10, T-121)"
    );
}

// ---------------------------------------------------------------------------
// The §9.4 "Closing the window or exiting the app during a sync"
// machinery (T-123, §7.10's `sync://close-confirmation` event and
// `sync_confirm_exit` command, D-219): the close seam's decision
// table over the real
// sync states, and the confirmed exit's wait-and-exit ordering. The
// close seam itself is label-driven (the mock runtime cannot
// construct a `CloseRequested` — its `CloseRequestApi` field is
// private, D-219 point 1), the confirm command is driven through its
// `_with` body with a RECORDING exit seam (the mock runtime's
// `request_exit` is `unimplemented!()` — a real exit under the
// harness panics), and the wait's rendezvous is the parked-write
// seam plus the gated verdict transaction, never a sleep (D-140).
// ---------------------------------------------------------------------------

/// Subscribes the typed listener the frontend's generated
/// `events.syncCloseConfirmation` mirrors (the `listen_sync_progress`
/// shape): delivery to Rust listeners is synchronous inside `emit`,
/// so the receiver holds every payload the moment the emitter
/// returns — the ask assertions are deterministic.
fn listen_sync_close_confirmation(
    app: &tauri::App<tauri::test::MockRuntime>,
) -> std::sync::mpsc::Receiver<crate::sync::close::SyncCloseConfirmationEvent> {
    let (sender, receiver) = std::sync::mpsc::channel();
    tauri_specta::Event::listen(app, move |event| {
        let _ = sender.send(event.payload);
    });
    receiver
}

/// The confirm body's recording exit seam: pushes `marker` into the
/// shared ordered log instead of exiting — the observable the DoD's
/// ordering assert reads (a real exit is impossible under the mock
/// harness, D-219 point 6). The wait is the production condvar wait,
/// and the wait budget is the production constant: the DoD's waits
/// complete through rendezvous far inside it, so the expiry arm
/// (T-605) never trips here — its own test drives a tiny budget.
fn recording_exit_seams(
    log: &std::sync::Arc<std::sync::Mutex<Vec<&'static str>>>,
) -> crate::sync::close::ConfirmExitSeams<tauri::test::MockRuntime> {
    let log = std::sync::Arc::clone(log);
    crate::sync::close::ConfirmExitSeams {
        exit: std::sync::Arc::new(move |_app: &tauri::AppHandle<tauri::test::MockRuntime>| {
            log.lock()
                .expect("the log must not be poisoned")
                .push("exit");
        }),
        wait: std::sync::Arc::new(|gate: &crate::sync::state::SyncWriteGate| gate.wait_quiet()),
        wait_budget: crate::sync::close::CONFIRM_EXIT_WAIT_BUDGET,
    }
}

/// Drives the confirm body with the caller's seams (the
/// `run_sync_with` shape: the public command's production exit seam
/// is impossible under the harness).
async fn run_sync_confirm_exit_with(
    app: &tauri::App<tauri::test::MockRuntime>,
    seams: crate::sync::close::ConfirmExitSeams<tauri::test::MockRuntime>,
) -> Result<(), crate::errors::AppError> {
    crate::sync::close::sync_confirm_exit_with(app.app_handle().clone(), seams).await
}

/// Invokes `sync_confirm_exit` over the real IPC envelope; the
/// command's ONE `Err` class (the missing-state fallback) returns
/// BEFORE the latch, the wait and the exit seam, so the invoke is
/// safe under the harness — the success path is not (the production
/// exit would panic on the mock runtime's `request_exit`), which is
/// why every other confirm test drives the `_with` body.
fn invoke_sync_confirm_exit(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) -> Result<(), serde_json::Value> {
    match tauri::test::get_ipc_response(
        webview,
        invoke_request("sync_confirm_exit", serde_json::json!({})),
    ) {
        Ok(payload) => {
            payload
                .deserialize::<()>()
                .expect("the success payload must deserialize into the unit");
            Ok(())
        }
        Err(error) => Err(error),
    }
}

#[test]
fn sync_confirm_exit_answers_the_honest_fallback_when_the_state_is_not_managed() {
    // The D-037 honest fallback (the `sync_cancel` mirror): the close
    // state is managed by `setup` before anything that could fail,
    // so its absence is an uninitialized-app bug — the typed refusal
    // naming the state, not a panic and not a silent `Ok` that would
    // hide the wiring gap. The refusal is also the command's ONLY
    // `Err` class: it returns before the latch is taken, so the
    // repeat-arm semantics are untouched by the missing state.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::sync::close::sync_confirm_exit
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    let webview = main_webview(&app);

    let error = invoke_sync_confirm_exit(&webview)
        .expect_err("the missing close state must refuse honestly, not answer");
    assert_eq!(error["code"], serde_json::json!("E_DB_LOCKED"));
    assert_eq!(
        error["details"]["os_kind"],
        serde_json::json!("SyncCloseStateMissing"),
        "the diagnostic names the missing managed state"
    );
    assert_eq!(
        error["details"]["os_message"],
        serde_json::json!("the sync close state was not managed at startup"),
        "the class-only sentence names the state's wiring stage (D-423's \
         fold's byte-identity oracle at message granularity)"
    );
    drop(app);
}

#[test]
fn confirming_the_close_waits_for_the_current_write_and_exits_after_it() {
    // THE card's DoD: "выход происходит только после завершения
    // текущей записи" — the exit happens only after the current
    // write completes, where "completes" is the WHOLE per-project
    // unit: the §9.5 file write AND the `written` verdict plus the
    // project's stamps (§9.4 phase 3 step 2). The run is parked
    // inside the write seam AND its verdict transaction is parked on
    // the gated database connection, so every step of the ordering is
    // a rendezvous, never a race: the ask goes out while the write is
    // parked; the confirm's wait is blocked by phase 3's guard (the
    // write seam's entry signal proves the guard was taken); the
    // write is released (the file written, "write-done" logged inside
    // the seam); the verdict transaction still cannot commit (the
    // database gate holds it), and the exit still has not happened —
    // then the gate releases, the verdict commits, the guard drops,
    // the wait returns, and the exit seam fires. The ordered log
    // ["write-done", "exit"] and the committed row/stamps are the
    // proof; a dropped wait or a guard that leaves the region early
    // logs "exit" ahead of "write-done" or finds a `not_started` row.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, repo) = sync_repo_project(
        &app,
        &repos,
        30,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let target = repo.join("AGENTS.md");
    std::fs::write(&target, b"old bytes").expect("the fixture must be writable");
    let asks = listen_sync_close_confirmation(&app);
    let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::<&'static str>::new()));

    // The parked write seam: signal entry, hold until released, run
    // the REAL §9.5 write, then log its completion — the marker the
    // ordering assert discriminates on. The release receiver rides a
    // Mutex because the seam must be `Sync`.
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let write_log = std::sync::Arc::clone(&log);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            let outcome = eunomia_fs::atomic::write_target_file_anchored(target, contents);
            write_log
                .lock()
                .expect("the log must not be poisoned")
                .push("write-done");
            outcome
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let parked = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");

    // THE ask: the close arrives while the write is parked (the flag
    // is up, phase 3 holds the guard), and the UI is asked exactly
    // once — the decision names the intercepted state and the event
    // carries the empty payload.
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::ConfirmationRequested,
        "§9.4: a sync runs — the close is prevented and the ask emitted"
    );
    assert_eq!(
        asks.recv_timeout(std::time::Duration::from_secs(30))
            .expect("the ask must be delivered"),
        crate::sync::close::SyncCloseConfirmationEvent,
        "the ask carries the empty payload"
    );

    // The run row exists from phase 0 (the write park is phase 3), so
    // the exit recorder can pin the verdict row's state AT EXIT
    // TIME — the M2 discriminator: the recorder reads through a FRESH
    // WAL connection (the managed `Db`'s executor is the very thing
    // the verdict transaction is parked on, and a fresh reader sees
    // the last COMMITTED snapshot without touching that mutex).
    let run_id = first_run_id(&app);
    let db_path = data_dirs::db_file_path(temp.path());

    // The user confirms WHILE the write is in flight: the wait blocks
    // on phase 3's guard — the write has not run yet, so the exit
    // cannot have happened. The wait seam's arrival signal is the
    // deterministic rendezvous: the confirm task HAS reached its
    // wait (the blocking-pool closure below) while the write is
    // still parked, so releasing the write afterwards observes
    // exactly the "confirm during the write" ordering — a dropped
    // wait never signals and the rendezvous itself fails.
    let exit_row_status = std::sync::Arc::new(std::sync::Mutex::new(None::<String>));
    let (wait_arrived_tx, wait_arrived_rx) = std::sync::mpsc::channel::<()>();
    let confirm = {
        let app = app.app_handle().clone();
        let log = std::sync::Arc::clone(&log);
        let exit_row_status = std::sync::Arc::clone(&exit_row_status);
        let run_id = run_id.clone();
        let db_path = db_path.clone();
        let seams = crate::sync::close::ConfirmExitSeams {
            exit: std::sync::Arc::new(move |_app: &tauri::AppHandle<tauri::test::MockRuntime>| {
                // The verdict row's state at the exit's own
                // moment: `written` iff the guard covered the
                // verdict transaction too — read through a FRESH
                // WAL connection (the managed `Db`'s executor is
                // the very thing a parked verdict blocks on; a
                // fresh reader sees the last committed snapshot
                // without touching that mutex).
                let connection =
                    rusqlite::Connection::open(&db_path).expect("the fresh WAL read must open");
                let status: String = connection
                    .query_row(
                        "SELECT status FROM sync_run_projects WHERE sync_run_id = ?1",
                        rusqlite::params![run_id],
                        |row| row.get(0),
                    )
                    .expect("the verdict row must be readable at exit time");
                *exit_row_status
                    .lock()
                    .expect("the status capture must not be poisoned") = Some(status);
                log.lock()
                    .expect("the log must not be poisoned")
                    .push("exit");
            }),
            wait: std::sync::Arc::new(move |gate: &crate::sync::state::SyncWriteGate| {
                wait_arrived_tx
                    .send(())
                    .expect("the test must live to receive the wait's arrival");
                gate.wait_quiet();
            }),
            // The production budget: this DoD's wait completes through
            // the release rendezvous far inside it (the T-605 expiry
            // arm has its own battery in the close module).
            wait_budget: crate::sync::close::CONFIRM_EXIT_WAIT_BUDGET,
        };
        tauri::async_runtime::spawn(async move {
            crate::sync::close::sync_confirm_exit_with(app, seams).await
        })
    };
    // The rendezvous: the confirm is inside its wait NOW — the write
    // is still parked, phase 3's guard is provably up, and the wait
    // is provably blocked (its arrival is the only signal it can
    // give; its return is the exit's precondition).
    wait_arrived_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the confirm must reach its wait while the write is parked");

    // The write is released: the REAL §9.5 write runs (the file holds
    // the new bytes), and phase 3's verdict transaction parks on the
    // gated database — the write unit is still in flight (the guard
    // covers the verdict too), so the exit STILL has not happened.
    let gate = DatabaseGate::hold(&app);
    release_tx
        .send(())
        .expect("the parked write must be released");
    assert_eq!(
        parked, target,
        "the parked write is the project's own §9.5 target"
    );

    // The gate releases: the verdict transaction commits (`written`
    // plus the stamps), the guard drops, the wait returns, and ONLY
    // THEN the exit seam fires.
    gate.release();

    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("the parked run must finish");
    assert!(
        matches!(
            outcome,
            crate::sync::run::SyncRunOutcome::Completed { ref summary } if summary.verdict == "success"
        ),
        "the run finished cleanly, got {outcome:?}"
    );
    assert!(
        tauri::async_runtime::block_on(confirm)
            .expect("the confirm task must join")
            .is_ok(),
        "the confirm answers Ok"
    );
    // The exit never preceded the write: the ordered log is the
    // proof, and the write unit's completion is on disk and in the
    // rows — the file, the `written` verdict and BOTH stamps. The
    // recorder's own capture is the verdict-coverage discriminator:
    // the row it read AT EXIT TIME was already `written`, which only
    // a guard covering the verdict transaction (not just the §9.5
    // file write) can produce.
    assert_eq!(
        *log.lock().expect("the log must not be poisoned"),
        ["write-done", "exit"],
        "the exit seam fired only after the current write completed"
    );
    assert_eq!(
        *exit_row_status
            .lock()
            .expect("the status capture must not be poisoned"),
        Some("written".to_owned()),
        "the verdict row was already committed when the exit fired — the guard \
         covered the whole per-project unit"
    );
    let written = std::fs::read_to_string(&target).expect("the target must be readable");
    assert!(
        written.starts_with("Be brief.\n\n") && written.contains("<!-- Created by EunomiaSync "),
        "the §9.5 write completed — the file holds the new content (the body first, \
         ALG-032's marker line at the end), not the old bytes; got {written:?}"
    );
    let rows = sync_run_rows(&app, &first_run_id(&app));
    assert_eq!(
        rows.iter()
            .map(|row| row.status.as_str())
            .collect::<Vec<_>>(),
        ["written"],
        "the verdict row committed before the exit"
    );
    let (stamped_at, stamped_hash) = sync_project_stamps(&app, &project);
    assert!(stamped_at.is_some(), "the project's stamp committed");
    assert!(stamped_hash.is_some());
    drop(app);
    drop(temp);
}

#[test]
fn a_close_with_no_sync_proceeds_and_a_confirm_without_a_sync_exits_at_once() {
    // The no-sync arms: §9.4's paragraph begins "during a sync", so
    // with the flag down the close is UNTOUCHED (no ask, the seam's
    // `Proceed`) — and a confirm arriving with nothing in flight is
    // the standing-intent reading (D-219 point 4): the wait is
    // instantly satisfied and the exit proceeds, because the dialog
    // the user answered asked "exit after the current write" and no
    // write exists to wait for.
    let (temp, app) = sync_app();
    let asks = listen_sync_close_confirmation(&app);
    let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::<&'static str>::new()));

    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::Proceed,
        "no sync runs — the close proceeds untouched"
    );
    assert!(
        asks.try_recv().is_err(),
        "no confirmation was requested, so no event exists"
    );

    tauri::async_runtime::block_on(run_sync_confirm_exit_with(&app, recording_exit_seams(&log)))
        .expect("the no-sync confirm answers Ok");
    assert_eq!(
        *log.lock().expect("the log must not be poisoned"),
        ["exit"],
        "the exit fired at once — nothing was in flight to wait for"
    );
    assert_eq!(
        count_empty_run_error_codes(&app),
        0,
        "no run rows exist at all"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_cancelled_close_asks_again_and_a_close_after_the_run_proceeds() {
    // The cancel arm: the user cancels the dialog (UI-side — nothing
    // calls the command), the run continues to its `success`, and the
    // interception is stateless per event: a close DURING the run
    // asks again (the user cancelled and tried again), while a close
    // AFTER the run proceeds — the flag is down and nothing lingers.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, _repo) = sync_repo_project(
        &app,
        &repos,
        31,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let asks = listen_sync_close_confirmation(&app);

    // Park the run inside its write, ask, "cancel" (no command call),
    // ask again — the retry re-asks (nothing latched).
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let _ = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::ConfirmationRequested
    );
    assert!(
        asks.recv_timeout(std::time::Duration::from_secs(30))
            .is_ok(),
        "the ask went out"
    );
    // The cancel: no backend call exists (the dialog's cancel is
    // UI-side) — the next close re-asks.
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::ConfirmationRequested,
        "a cancelled ask does not latch — the retry asks again"
    );
    assert!(
        asks.recv_timeout(std::time::Duration::from_secs(30))
            .is_ok(),
        "the retry's ask went out"
    );

    // The run finishes on its own (the user's cancel kept it alive).
    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("the parked run must finish");
    assert!(
        matches!(
            outcome,
            crate::sync::run::SyncRunOutcome::Completed { ref summary } if summary.verdict == "success"
        ),
        "the run the user kept alive finished, got {outcome:?}"
    );
    // A close after the run: the flag is down — it proceeds.
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::Proceed,
        "the run answered — the close is the user's again"
    );
    assert!(
        asks.try_recv().is_err(),
        "no further ask exists after the run"
    );
    drop(app);
    drop(temp);
}

#[test]
fn a_second_close_and_confirm_while_the_exit_waits_converge() {
    // The repeat arms (D-219 point 7): TWO confirm calls (the
    // double-click race) produce exactly ONE exit — the latch makes
    // the convergence symmetric (whichever task runs first takes it,
    // the other converges immediately), so the observable is
    // race-free: one "exit" marker, both calls answering Ok. The
    // late close afterwards is ABSORBED: the latch never resets (the
    // app is exiting), so `on_close_requested` answers `ExitPending`
    // and never asks again. The MID-wait close decision (a close
    // arriving between the latch and the exit) is pinned
    // deterministically by the seam's own suite
    // (`a_close_after_a_confirmed_exit_is_prevented_silently` — the
    // latch taken directly); here the flow proves the same latch is
    // the one the real command takes.
    let (temp, app) = sync_app();
    let repos = temp.path().join("repos");
    std::fs::create_dir(&repos).expect("the repos root must be creatable");
    let (project, _repo) = sync_repo_project(
        &app,
        &repos,
        32,
        eunomia_store::settings::Scheme::A,
        eunomia_store::settings::BaseName::AgentsMd,
    );
    sync_seed_instruction(&app, &project, "Be brief.");
    let asks = listen_sync_close_confirmation(&app);
    let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::<&'static str>::new()));

    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = std::sync::Mutex::new(release_rx);
    let seams = crate::sync::run::SyncRunSeams {
        backup: crate::sync::run::SyncRunSeams::production().backup,
        abort_clock: crate::sync::run::SyncRunSeams::production().abort_clock,
        progress_clock: crate::sync::run::SyncRunSeams::production().progress_clock,
        write: std::sync::Arc::new(move |target: &std::path::Path, contents: &[u8]| {
            entered_tx
                .send(target.to_path_buf())
                .expect("the test must live to receive the entry signal");
            release_rx
                .lock()
                .expect("the release lock must not be poisoned")
                .recv()
                .expect("the test must live to release the parked write");
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        }),
    };
    let handle = app.app_handle().clone();
    let running = tauri::async_runtime::spawn(async move {
        crate::sync::run::sync_run_with(handle, None, crate::sync::state::CancelToken::new(), seams)
            .await
    });
    let _ = entered_rx
        .recv_timeout(std::time::Duration::from_secs(30))
        .expect("the pipeline must reach its write phase");

    // The close asks; the event carries the empty payload.
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::ConfirmationRequested
    );
    assert!(
        asks.recv_timeout(std::time::Duration::from_secs(30))
            .is_ok(),
        "the ask went out"
    );

    // The double-click: two confirms, one shared recorder. The latch
    // makes the order irrelevant — the first to run waits, the other
    // converges — so exactly one "exit" lands in the log.
    let confirm_tasks: Vec<_> = (0..2)
        .map(|_| {
            let app = app.app_handle().clone();
            let seams = recording_exit_seams(&log);
            tauri::async_runtime::spawn(async move {
                crate::sync::close::sync_confirm_exit_with(app, seams).await
            })
        })
        .collect();

    // The write releases; the run finishes; the ONE exit fires.
    release_tx
        .send(())
        .expect("the parked write must be released");
    let outcome = tauri::async_runtime::block_on(running)
        .expect("the parked run must join")
        .expect("the parked run must finish");
    assert!(
        matches!(
            outcome,
            crate::sync::run::SyncRunOutcome::Completed { ref summary } if summary.verdict == "success"
        ),
        "the run finished cleanly, got {outcome:?}"
    );
    for task in confirm_tasks {
        assert!(
            tauri::async_runtime::block_on(task)
                .expect("a confirm task must join")
                .is_ok(),
            "every confirm call answers Ok — one by waiting, one by converging"
        );
    }
    assert_eq!(
        *log.lock().expect("the log must not be poisoned"),
        ["exit"],
        "the exit seam fired exactly once — the double-click converged"
    );
    // The late close: the latch never resets — absorbed, silent.
    assert_eq!(
        crate::sync::close::on_close_requested(app.handle(), "main"),
        crate::sync::close::CloseDecision::ExitPending,
        "the confirmed exit outlives the wait — a late close is absorbed"
    );
    assert!(
        asks.try_recv().is_err(),
        "no second ask exists for the confirmed exit"
    );
    drop(app);
    drop(temp);
}

#[test]
fn sync_confirm_exit_works_without_a_database() {
    // The recovery-mode arm (the D-210 P3-2 mirror): the command owns
    // no database access — its only state reads are the latch and the
    // write gate, both managed by `setup` in EVERY mode — so a
    // database-less app (the recovery state) confirms and exits. The
    // claim is structural: the body never touches a `Db`. The IPC
    // invoke itself cannot be driven under the harness (the
    // production exit seam would panic on the mock runtime's
    // `request_exit`), so the body with the recording seam carries
    // the proof — the D-219 point 6 posture, recorded honestly.
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::sync::close::sync_confirm_exit
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(crate::sync::close::SyncCloseState::new());
    app.manage(crate::sync::state::SyncWriteGate::new());
    let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::<&'static str>::new()));

    tauri::async_runtime::block_on(run_sync_confirm_exit_with(&app, recording_exit_seams(&log)))
        .expect("a database-less app confirms its exit");
    assert_eq!(
        *log.lock().expect("the log must not be poisoned"),
        ["exit"],
        "the exit fired — nothing was in flight to wait for"
    );
    drop(app);
}

#[test]
fn the_sync_close_machinery_is_registered_and_wired() {
    // The registration census (the D-034 wiring-pin rationale):
    // without these pins, dropping the command's or the event's
    // registration, or unwiring the close route, would leave
    // `export_bindings_are_up_to_date` green while it silently
    // rewrote the committed bindings — and every seam test green
    // (they drive the seams, not `lib.rs`'s call sites). The wiring
    // pins are the marker-pin posture the mock runtime forces
    // (D-219 point 1): `CloseRequested` itself cannot be constructed
    // outside tauri, so the match, the seam route and the
    // `prevent_close` call are pinned as source scans.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    assert_eq!(
        lib.matches("sync::close::sync_confirm_exit").count(),
        1,
        "lib.rs must register the `sync_confirm_exit` command exactly once (§7.10, T-123)"
    );
    assert_eq!(
        lib.matches("sync::close::SyncCloseConfirmationEvent")
            .count(),
        1,
        "lib.rs must register the `sync://close-confirmation` event exactly once (§7.10, T-123)"
    );
    assert_eq!(
        lib.matches("sync::close::on_close_requested").count(),
        1,
        "lib.rs must route the close request to the seam exactly once (§9.4, T-123)"
    );
    assert_eq!(
        lib.matches("api.prevent_close()").count(),
        1,
        "lib.rs must prevent the close for every non-Proceed decision exactly once (§9.4, T-123)"
    );
    // The prevent's CONDITION, not just its presence: the close is
    // prevented only for a non-`Proceed` decision (an unconditional
    // prevent would wedge every close of a healthy app behind a
    // dialog it never owed — the mock runtime cannot deliver the
    // event, so the condition is pinned as a source scan beside the
    // call).
    assert_eq!(
        lib.matches("!= sync::close::CloseDecision::Proceed")
            .count(),
        1,
        "the prevent must sit behind the non-Proceed decision (§9.4, T-123)"
    );
    assert_eq!(
        lib.matches("WindowEvent::CloseRequested").count(),
        1,
        "lib.rs must match the CloseRequested event exactly once (§9.4, T-123)"
    );
    // The two managed states the close path reads with the panicking
    // `app.state` (the round-1 P2-2 fix): dropping either `setup`
    // manage line leaves every suite green here — each test app
    // manages its own — while production crashes on the first close
    // (the latch) or the first sync's phase 3 (the gate). The
    // `sync_running`/`file_watch` manage pins are the precedent.
    assert_eq!(
        lib.matches("sync::state::SyncWriteGate::new()").count(),
        1,
        "lib.rs must manage the write gate at setup — phase 3 and the confirm \
         command read it with the panicking `app.state`"
    );
    assert_eq!(
        lib.matches("sync::close::SyncCloseState::new()").count(),
        1,
        "lib.rs must manage the close latch at setup — the close seam and the \
         confirm command read it"
    );
}

/// The id of the FIRST (only) run row — the DoD battery's one-run
/// world.
fn first_run_id(app: &tauri::App<tauri::test::MockRuntime>) -> String {
    sync_all_runs(app)
        .first()
        .expect("the run row must exist")
        .0
        .clone()
}

// ---------------------------------------------------------------------------
// `instruction_create` / `instruction_update` / `instruction_hide` /
// `instruction_restore` (T-328, §7.10 Library module, §7.3 LIB-002,
// LIB-005…007/012, MAIN-012…014, §6.4, §6.9, DB-013/DB-016, §8 S3,
// §9.8 ALG-070/071, spec decision D-11, DECISIONS.md D-188)
// ---------------------------------------------------------------------------

/// A mock app in the healthy state the four instruction commands
/// serve: all four registered and a real `Db` managed over a fresh
/// temp root (the `settings_app` shape). Seeding goes through the
/// store repositories — the same `Db::run` path a producing command
/// takes (the `activity_app` rule).
fn library_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>) {
    let temp = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(temp.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let database = crate::db::Db::open(temp.path())
        .expect("opening a fresh database in a temp directory must work");
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::commands::instruction_create,
            crate::commands::instruction_hide,
            crate::commands::instruction_restore,
            crate::commands::instruction_update,
        ])
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    (temp, app)
}

/// Invokes `instruction_create` over the app's `main` webview with the
/// create dialog's three fields (LIB-002: name, main-variant text,
/// the picked section — `None` is the root, D-188).
fn invoke_instruction_create(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    name: &str,
    text: &str,
    section: Option<&str>,
) -> Result<crate::instructions::InstructionCreated, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "instruction_create",
            serde_json::json!({ "name": name, "text": text, "section": section }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::instructions::InstructionCreated>()
            .expect("the success payload must deserialize into the DTO")),
        Err(error) => Err(error),
    }
}

/// Invokes `instruction_update` (the rename, T-085) over the `main`
/// webview. Since T-379 the command answers the updated row (the
/// `library_get` form) — the payload deserializes into it; the unit
/// answer this helper pinned before is retired.
fn invoke_instruction_update(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    id: &str,
    name: &str,
) -> Result<crate::library_tree::LibraryInstructionEntry, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request(
            "instruction_update",
            serde_json::json!({ "id": id, "name": name }),
        ),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::library_tree::LibraryInstructionEntry>()
            .expect(
                "the success payload must deserialize into the updated row (T-379's contract)",
            )),
        Err(error) => Err(error),
    }
}

/// Invokes `instruction_hide` (T-086) over the `main` webview. Since
/// T-379 the command answers the hidden row (see
/// [`invoke_instruction_update`]).
fn invoke_instruction_hide(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    id: &str,
) -> Result<crate::library_tree::LibraryInstructionEntry, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("instruction_hide", serde_json::json!({ "id": id })),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::library_tree::LibraryInstructionEntry>()
            .expect("the success payload must deserialize into the hidden row (T-379's contract)")),
        Err(error) => Err(error),
    }
}

/// Invokes `instruction_restore` (T-086) over the `main` webview.
/// Since T-379 the command answers the restored row (see
/// [`invoke_instruction_update`]).
fn invoke_instruction_restore(
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    id: &str,
) -> Result<crate::library_tree::LibraryInstructionEntry, serde_json::Value> {
    let response = tauri::test::get_ipc_response(
        webview,
        invoke_request("instruction_restore", serde_json::json!({ "id": id })),
    );
    match response {
        Ok(payload) => Ok(payload
            .deserialize::<crate::library_tree::LibraryInstructionEntry>()
            .expect(
                "the success payload must deserialize into the restored row (T-379's contract)",
            )),
        Err(error) => Err(error),
    }
}

/// Seeds one heading through the store (the writer the command layer
/// itself goes through), returning its row id.
fn seed_library_heading(database: &crate::db::Db, title: &'static str, level: u8) -> String {
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Heading { title, level },
        )
        .map(|item| item.id)
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)
    }))
    .expect("seeding a heading through the repository must work")
}

/// Seeds one active instruction with its main variant through the
/// store, returning `(instruction_id, variant_id)` (the
/// `seed_instruction` shape of the dirty-recalc suite).
fn seed_library_instruction(
    database: &crate::db::Db,
    title: &'static str,
    content: &'static str,
) -> (String, String) {
    tauri::async_runtime::block_on(database.run(move |tx| {
        let item = eunomia_store::library::create_item(
            tx,
            &eunomia_store::library::NewLibraryItem::Instruction { title },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        let variant = eunomia_store::library::create_variant(
            tx,
            &eunomia_store::library::NewVariant {
                instruction_id: &item.id,
                name: "Main",
                content,
                is_main: true,
            },
        )
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)?;
        Ok((item.id, variant.id))
    }))
    .expect("seeding an instruction with its main variant must work")
}

/// Seeds one scheme-A project with both extra files off, returning its
/// row id — the `seed_project` shape of the dirty-recalc suite (with
/// both extras off, the built `managed` text IS the §9.2 body, the
/// build oracle's input).
fn seed_build_project(database: &crate::db::Db) -> String {
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &eunomia_store::projects::NewProject {
                path: "/home/dev/src/demo",
                path_key: "/home/dev/src/demo",
                name: "Demo",
                label: "DEM",
                color: "red",
                description: "",
                added_via: eunomia_store::projects::AddedVia::Manual,
                scheme: eunomia_store::settings::Scheme::A,
                base_name: eunomia_store::settings::BaseName::AgentsMd,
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
    .expect("seeding a project through the repository must work")
}

/// Assigns `variant_id` of `instruction_id` to the project (DB-012)
/// through the store — the `seed_assignment` shape of the
/// dirty-recalc suite. Ids arrive owned (the executor's `'static`
/// rule).
fn seed_library_assignment(
    database: &crate::db::Db,
    project_id: String,
    instruction_id: String,
    variant_id: String,
) {
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::library::assign(
            tx,
            &eunomia_store::library::NewAssignment {
                project_id: &project_id,
                instruction_id: &instruction_id,
                variant_id: &variant_id,
            },
        )
        .map(|_| ())
        .map_err(crate::dirty_recalc::library_seed_error_for_tests)
    }))
    .expect("seeding an assignment through the repository must work");
}

/// One entity's recorded versions — `(rev_no, op)` pairs in `rev_no`
/// order — read back from the `revisions` table through the `Db::run`
/// executor (the raw-column window the history read command will one
/// day own; today the table has no public reader, D-093).
fn revisions_of(database: &crate::db::Db, entity_id: &str) -> Vec<(i64, String)> {
    let entity_id = entity_id.to_owned();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let mut statement = tx
            .prepare("SELECT rev_no, op FROM revisions WHERE entity_id = ?1 ORDER BY rev_no")
            .map_err(crate::db::sqlite_error_to_app_error)?;
        let rows = statement
            .query_map([&entity_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(crate::db::sqlite_error_to_app_error)?
            .collect::<Result<Vec<(i64, String)>, _>>()
            .map_err(crate::db::sqlite_error_to_app_error)?;
        Ok(rows)
    }))
    .expect("reading the revisions through the executor must work")
}

/// The library table's `(id, title, position)` rows in `position`
/// order — the placement assertions' window into the table-wide
/// sequence (DB-011).
fn library_positions(database: &crate::db::Db) -> Vec<(String, String, i64)> {
    tauri::async_runtime::block_on(database.run(|tx| {
        eunomia_store::library::list_items(tx, eunomia_store::library::ItemScope::All)
            .map(|items| {
                items
                    .into_iter()
                    .map(|item| (item.id, item.title, item.position))
                    .collect()
            })
            .map_err(crate::dirty_recalc::library_seed_error_for_tests)
    }))
    .expect("reading the library through the executor must work")
}

/// The built `managed` text of the single seeded project — the
/// INDEPENDENT build oracle: the §9.1 snapshot plus the §9.2 body
/// builder the sync pipeline itself uses, spelled through the public
/// seams (never through the code under test). With both extra files
/// off, scheme A's managed text is the body alone.
fn built_body_of(database: &crate::db::Db) -> String {
    tauri::async_runtime::block_on(database.run(|tx| {
        let snapshot = eunomia_store::build_snapshot::read(tx)
            .map_err(crate::store_errors::build_snapshot_to_app_error)?;
        let built = std::sync::Arc::new(snapshot)
            .group_assignments()
            .build_projects();
        built
            .first()
            .map(|project| project.managed.clone())
            .ok_or_else(|| {
                let mut error = crate::errors::AppError::new(crate::errors::ErrorCode::DbLocked);
                error.details = Some(crate::errors::ErrorDetails {
                    os_code: None,
                    os_kind: Some("NoProject".to_owned()),
                    os_message: Some("the build oracle needs one active project".to_owned()),
                });
                error
            })
    }))
    .expect("building the single project's body must work")
}

/// The rows count of a table — the "nothing was written" proofs.
fn table_rows(database: &crate::db::Db, table: &'static str) -> i64 {
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("counting the table's rows must work")
}

// ---- `instruction_create` (T-084) ----------------------------------------

#[test]
fn instruction_create_rejects_a_duplicate_visible_name_case_insensitively() {
    // T-084's first acceptance arm (§6.9: "unique among visible
    // instructions, case-insensitive"; S3's Alt: "duplicate name"):
    // a NOCASE twin is refused with the typed E_VALIDATION envelope,
    // and the whole operation is rejected — no item row, no variant,
    // no version, no journal entry.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (seeded, variant) = seed_library_instruction(&database, "Alpha", "Be concise.");

    let error = invoke_instruction_create(&webview, "  ALPHA  ", "Twin text.", None)
        .expect_err("a NOCASE-equal visible name must be refused");

    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["message_key"], serde_json::json!("errors.validation"));
    assert_eq!(
        error["params"]["field"],
        serde_json::json!("name"),
        "the failed field is the instruction name"
    );
    assert_eq!(
        error["params"]["value"],
        serde_json::json!("ALPHA"),
        "the value echoes the caller's own input, validated form (D-075)"
    );
    assert_eq!(
        table_rows(&database, "library_items"),
        1,
        "no item was written"
    );
    assert_eq!(
        table_rows(&database, "instruction_variants"),
        1,
        "no variant was written"
    );
    assert_eq!(
        table_rows(&database, "revisions"),
        0,
        "no version was recorded"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "nothing was journaled"
    );
    // The seeded row is untouched by the refusal.
    assert_eq!(
        library_positions(&database),
        vec![(seeded.clone(), "Alpha".to_owned(), 1)],
        "the seeded instruction is the only row"
    );
    assert_eq!(revisions_of(&database, &variant).len(), 0);
    // §6.9's positive half: "unique among VISIBLE instructions" — a
    // HIDDEN twin does not block the create (the store's own rule;
    // the conflict resurfaces only when the twin is restored).
    invoke_instruction_hide(&webview, &seeded).expect("hiding the twin must succeed");
    let over_hidden = invoke_instruction_create(&webview, "alpha", "The visible twin.", None)
        .expect("a name equal to a HIDDEN instruction's must be accepted");
    assert_eq!(
        library_positions(&database),
        vec![
            (seeded, "Alpha".to_owned(), 1),
            (over_hidden.instruction_id.clone(), "alpha".to_owned(), 2),
        ],
        "the hidden row keeps its place (D-093), the create appends after it"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_rejects_a_reserved_marker_line_with_e_content_reserved() {
    // T-084's second acceptance arm (DB-016: "Saving is rejected with
    // the E_CONTENT_RESERVED error"; S3's Alt: "reserved marker in the
    // text"): a scheme-B marker line on its own line in the main
    // variant's text refuses the save; nothing is written.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    let error = invoke_instruction_create(
        &webview,
        "Style",
        "Before.\n\n<!-- EUNOMIASYNC:BEGIN -->\n\nAfter.",
        None,
    )
    .expect_err("a reserved marker line must refuse the save");

    assert_eq!(error["code"], serde_json::json!("E_CONTENT_RESERVED"));
    assert_eq!(
        error["message_key"],
        serde_json::json!("errors.content_reserved")
    );
    assert_eq!(
        error["params"]["field"],
        serde_json::json!("text"),
        "the failed field is the variant text"
    );
    assert_eq!(
        error["params"]["marker"],
        serde_json::json!("<!-- EUNOMIASYNC:BEGIN -->"),
        "which D-19 literal the line equals"
    );
    assert_eq!(
        error["params"]["line"],
        serde_json::json!("3"),
        "the 1-based line number, the built form's count"
    );
    assert_eq!(
        table_rows(&database, "library_items"),
        0,
        "no item was written"
    );
    assert_eq!(
        table_rows(&database, "instruction_variants"),
        0,
        "no variant was written"
    );
    assert_eq!(
        table_rows(&database, "revisions"),
        0,
        "no version was recorded"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "nothing was journaled"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_records_one_instruction_version_and_one_variant_version() {
    // T-084's third acceptance arm: "one instruction version and one
    // variant version are created" — the create pair (LIB-002: the
    // dialog always produces the pair), each with ALG-071's own
    // `create` op and `rev_no = 1`, plus the `instruction.created`
    // journal entry (LOG-001) and DB-010's main-variant shape.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    let created = invoke_instruction_create(&webview, "  Be concise  ", "Run the checks.", None)
        .expect("a valid create must succeed");

    // The row pair: one instruction, one variant — the main one.
    assert_eq!(table_rows(&database, "library_items"), 1);
    assert_eq!(table_rows(&database, "instruction_variants"), 1);
    assert_eq!(
        library_positions(&database),
        vec![(created.instruction_id.clone(), "Be concise".to_owned(), 1)],
        "the title is stored trimmed (D-075), the root placement is the empty table's end"
    );
    // The version pair, exactly one row per entity (the DoD's pair).
    assert_eq!(
        revisions_of(&database, &created.instruction_id),
        vec![(1, "create".to_owned())],
        "one instruction version, op create, rev_no 1 (ALG-071)"
    );
    assert_eq!(
        revisions_of(&database, &created.variant_id),
        vec![(1, "create".to_owned())],
        "one variant version, op create, rev_no 1"
    );
    // The created pair's own shape (LIB-002): the variant is the MAIN
    // one — named `Main`, flagged `is_main`, carrying the sent text
    // verbatim (the store's folded form: no CRLF was sent).
    let variant = created.variant_id.clone();
    let (name, is_main, content) = tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT name, is_main, content FROM instruction_variants WHERE id = ?1",
            [&variant],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the created variant row must work");
    assert_eq!(name, "Main", "LIB-002 names the main variant `Main`");
    assert_eq!(is_main, 1, "DB-010: the first variant is the main one");
    assert_eq!(content, "Run the checks.", "the sent text, stored verbatim");
    // The journal entry (LOG-001…004, D-051): one entry, naming the
    // instruction.
    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 1);
    assert_eq!(journal[0].action.as_str(), "instruction.created");
    assert_eq!(
        journal[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("instruction", created.instruction_id.as_str())),
        "the entry names the created instruction through its entity"
    );
    assert_eq!(journal[0].result.as_str(), "ok");
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_places_the_instruction_at_the_end_of_the_picked_section() {
    // The D-188 section rule: `Some(heading)` places the new
    // instruction at the END of that heading's ALG-060 range (the item
    // before the next heading of level <= its own), `None` at the end
    // of the root prefix (before the FIRST heading — the only place
    // with no heading above, ALG-021), and the whole table's positions
    // stay dense (DB-011).
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    // The tree: ## Style (1), A (2), ### Tests (3), B (4), ## Release
    // (5), C (6) — the §9.2 example's shape.
    let style = seed_library_heading(&database, "Style", 2);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");
    let tests = seed_library_heading(&database, "Tests", 3);
    let (beta, _) = seed_library_instruction(&database, "Beta", "Beta text.");
    let release = seed_library_heading(&database, "Release", 2);
    let (gamma, _) = seed_library_instruction(&database, "Gamma", "Gamma text.");

    // The picked section is `### Tests` (level 3): its range ends at
    // `## Release` (position 5), so the new instruction lands there.
    let into_tests = invoke_instruction_create(&webview, "New in Tests", "Text.", Some(&tests))
        .expect("creating into a section must succeed");
    assert_eq!(into_tests.position, 5, "the end of the Tests range");
    assert_eq!(
        library_positions(&database),
        vec![
            (style, "Style".to_owned(), 1),
            (alpha, "Alpha".to_owned(), 2),
            (tests, "Tests".to_owned(), 3),
            (beta, "Beta".to_owned(), 4),
            (
                into_tests.instruction_id.clone(),
                "New in Tests".to_owned(),
                5
            ),
            (release.clone(), "Release".to_owned(), 6),
            (gamma, "Gamma".to_owned(), 7),
        ],
        "DB-011: the sequence stays dense through the insertion"
    );

    // The root pick: the first heading (`## Style`, position 1) bounds
    // the root prefix, so a root instruction lands before it.
    let into_root = invoke_instruction_create(&webview, "Root item", "Text.", None)
        .expect("creating into the root must succeed");
    assert_eq!(into_root.position, 1, "the end of the root prefix");
    assert_eq!(
        library_positions(&database)
            .first()
            .map(|(id, _, _)| id.clone()),
        Some(into_root.instruction_id.clone()),
        "the root instruction has no heading above it (ALG-021)"
    );

    // The LAST section pick (level 2, no following heading): the
    // table end — the appended position needs no move.
    let into_release =
        invoke_instruction_create(&webview, "New in Release", "Text.", Some(&release))
            .expect("creating into the last section must succeed");
    assert_eq!(
        into_release.position, 9,
        "the end of the Release range is the table end"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_into_a_level_2_section_skips_the_nested_subsections() {
    // The discriminating case of the D-188 section rule's `level <=
    // own` half (the round-1 review's TA-P2-2): a level-2 pick whose
    // range CONTAINS a level-3 subsection must target the next
    // LEVEL-2 heading — not the first following heading of any level,
    // and not the table end. Both wrong readings answer a different
    // position here and only here.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    // The tree: `## Style` (1), `### Tests` (2), A (3), `## Release`
    // (4) — the level-2 section Style OWNS the nested Tests.
    let style = seed_library_heading(&database, "Style", 2);
    let tests = seed_library_heading(&database, "Tests", 3);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");
    let release = seed_library_heading(&database, "Release", 2);

    let created = invoke_instruction_create(&webview, "New in Style", "Text.", Some(&style))
        .expect("creating into the level-2 section must succeed");

    // The end of Style's range is `## Release` (the next heading of
    // level <= 2) — position 4, NOT `### Tests`'s 2 (the first
    // following heading) and not the table end (5).
    assert_eq!(created.position, 4, "the next level-2 heading's position");
    assert_eq!(
        library_positions(&database),
        vec![
            (style, "Style".to_owned(), 1),
            (tests, "Tests".to_owned(), 2),
            (alpha, "Alpha".to_owned(), 3),
            (created.instruction_id.clone(), "New in Style".to_owned(), 4),
            (release, "Release".to_owned(), 5),
        ],
        "the nested subsection and its items stay inside the picked \
         section's range (ALG-060)"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_rejects_a_section_that_is_not_a_heading() {
    // MAIN-015's identity rule (D-188): a `section` that names an
    // instruction row or nothing at all is the typed field refusal —
    // a stale tree's id, not a database problem.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");

    let error = invoke_instruction_create(&webview, "Twin", "Text.", Some(&alpha))
        .expect_err("an instruction id is not a section");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("section"));

    let error = invoke_instruction_create(&webview, "Twin", "Text.", Some("no-such-row"))
        .expect_err("an unknown id is not a section");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("section"));
    assert_eq!(
        table_rows(&database, "library_items"),
        1,
        "nothing was written"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_rejects_every_section_6_9_field_violation() {
    // The §6.9 boundary pair for both fields: empty-after-trim and
    // over-limit names, a multi-line name, a NUL in the name, an
    // over-limit text, a NUL in the text — every refusal is the
    // E_VALIDATION field envelope, and nothing is written.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    for (name, field) in [
        ("   ", "name"),
        (&"a".repeat(201)[..], "name"),
        ("two\nlines", "name"),
        ("a\0b", "name"),
    ] {
        let error = invoke_instruction_create(&webview, name, "Text.", None)
            .err()
            .unwrap_or_else(|| panic!("the name {name:?} must be refused, not accepted"));
        assert_eq!(
            error["code"],
            serde_json::json!("E_VALIDATION"),
            "name {name:?}"
        );
        assert_eq!(error["params"]["field"], serde_json::json!(field));
    }

    // The text arms, each its OWN violation (the validator checks
    // length first, so a NUL case must be short to reach the NUL arm):
    // one over-limit text, one with a NUL inside.
    for text in [&"x".repeat(262_145)[..], "Before.\0After"] {
        let error = invoke_instruction_create(&webview, "Valid name", text, None)
            .err()
            .unwrap_or_else(|| panic!("the text {text:?} must be refused, not accepted"));
        assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
        assert_eq!(error["params"]["field"], serde_json::json!("text"));
    }
    // The fixed validation order (name first, then text — the real
    // command's own order, D-076): a request that violates BOTH
    // fields answers about the NAME.
    let error = invoke_instruction_create(&webview, "", "a\0b", None)
        .expect_err("the double fault must be refused");
    assert_eq!(error["params"]["field"], serde_json::json!("name"));

    assert_eq!(
        table_rows(&database, "library_items"),
        0,
        "no item was written"
    );
    assert_eq!(
        table_rows(&database, "revisions"),
        0,
        "no version was recorded"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "nothing was journaled"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_create_accepts_the_boundary_length_name_and_text() {
    // The §6.9 range ENDS are legal (a 200-character name, a
    // 262144-character text) — the off-by-one pair of the refusal
    // test, and rule 6's large-input pin: a maximal text saves within
    // the stated linear cost, no truncation, no panic.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);

    let created = invoke_instruction_create(&webview, &"a".repeat(200), &"x".repeat(262_144), None)
        .expect("the boundary values must save");

    assert_eq!(created.position, 1);
    assert_eq!(
        revisions_of(&database, &created.instruction_id),
        vec![(1, "create".to_owned())]
    );
    // The stored variant carries the full text (DB-006 measures what
    // is stored — the whole point of the boundary pin).
    let variant = created.variant_id.clone();
    let stored_len = tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT length(content) FROM instruction_variants WHERE id = ?1",
            [&variant],
            |row| row.get::<_, i64>(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the stored text length must work");
    assert_eq!(stored_len, 262_144);
    drop(app);
    drop(temp);
}

// ---- `instruction_update` (T-085) ----------------------------------------

#[test]
fn instruction_update_renames_and_records_an_update_version() {
    // T-085's main flow (§7.3, ALG-070/071): a real rename writes the
    // new title, records ONE `update` version (rev_no 1 — the raw
    // seed writes no create version, D-093's split), and journals
    // `instruction.changed`.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");

    invoke_instruction_update(&webview, &alpha, "  Renamed  ")
        .expect("a valid rename must succeed");

    assert_eq!(
        library_positions(&database),
        vec![(alpha.clone(), "Renamed".to_owned(), 1)],
        "the title is stored trimmed"
    );
    assert_eq!(
        revisions_of(&database, &alpha),
        vec![(1, "update".to_owned())],
        "the seed writes no versions (the raw store has no version side effects, \
         D-093's split); the real rename records the update version (ALG-071)"
    );
    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 1);
    assert_eq!(journal[0].action.as_str(), "instruction.changed");
    assert_eq!(
        journal[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("instruction", alpha.as_str()))
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_update_to_the_same_name_creates_no_version_and_journals_nothing() {
    // T-085's acceptance criterion, verbatim: "renaming to the same
    // name creates no version" — and by the D-188 reading the whole
    // save is the verified no-op (the D-115 precedent): no version
    // row, no journal entry, no `updated_at` restamp.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");
    let row = alpha.clone();
    let updated_at_before = tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT updated_at FROM library_items WHERE id = ?1",
            [&row],
            |row| row.get::<_, String>(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the row's updated_at must work");
    // One tick of the DB-002 clock (the D-546 helper, D-630): with the
    // clock verifiably past the before-stamp, a restamp the verified
    // no-op must not make is detectable — the equality below pins a
    // real no-churn, not a same-millisecond accident.
    wait_for_db002_tick(&updated_at_before);

    invoke_instruction_update(&webview, &alpha, "  Alpha  ")
        .expect("a same-name rename is the verified no-op, not an error");

    assert_eq!(
        revisions_of(&database, &alpha),
        Vec::<(i64, String)>::new(),
        "the seed wrote no versions; the no-op added none (ALG-070, D-16)"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "a transition that did not happen journals nothing (D-115)"
    );
    let row = alpha.clone();
    let updated_at_after = tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT updated_at FROM library_items WHERE id = ?1",
            [&row],
            |row| row.get::<_, String>(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the row's updated_at must work");
    assert_eq!(
        updated_at_before, updated_at_after,
        "the no-op restamps nothing (a real change is what restamps)"
    );
    drop(app);
    drop(temp);
}

#[test]
fn instruction_update_rejects_stale_ids_headings_and_duplicate_names() {
    // The rename's typed refusals: an id no row matches (a stale
    // editor), a heading id (heading renames are `heading_update`,
    // §7.10 — MAIN-015's identity split), and a NOCASE twin among
    // visible instructions (§6.9) — each refused before anything is
    // written.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let style = seed_library_heading(&database, "Style", 2);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");
    seed_library_instruction(&database, "Beta", "Beta text.");

    let error = invoke_instruction_update(&webview, "no-such-row", "New name")
        .expect_err("an unknown id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));

    let error = invoke_instruction_update(&webview, &style, "New name")
        .expect_err("a heading id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));

    let error = invoke_instruction_update(&webview, &alpha, "  BETA ")
        .expect_err("a NOCASE twin must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("name"));
    assert_eq!(error["params"]["value"], serde_json::json!("BETA"));

    let error =
        invoke_instruction_update(&webview, &alpha, "").expect_err("an empty name must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("name"));

    assert_eq!(
        table_rows(&database, "library_items"),
        3,
        "nothing was written"
    );
    assert_eq!(
        table_rows(&database, "revisions"),
        0,
        "no version was recorded"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "nothing was journaled"
    );
    drop(app);
    drop(temp);
}

// ---- `instruction_hide` / `instruction_restore` (T-086) ------------------

#[test]
fn a_hidden_instruction_keeps_its_assignments_and_stays_out_of_the_build() {
    // T-086's first acceptance arm (D-11/DB-013: "a hidden instruction
    // can have assignments, but it is not included in the build";
    // LIB-005…007/012, MAIN-012…014): hiding an ASSIGNED instruction
    // keeps the assignment row (and the variant), removes its text
    // from the built file (the independent §9.2 oracle), records the
    // `hide` version and journals `instruction.hidden`.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let project = seed_build_project(&database);
    let (alpha, main_variant) = seed_library_instruction(&database, "Alpha", "Alpha body text.");
    seed_library_assignment(
        &database,
        project.clone(),
        alpha.clone(),
        main_variant.clone(),
    );

    // The visible baseline: the assignment builds the instruction's
    // text into the project's body.
    assert!(
        built_body_of(&database).contains("Alpha body text."),
        "an assigned visible instruction is in the build"
    );

    invoke_instruction_hide(&webview, &alpha).expect("hiding must succeed");

    // DB-013/D-11: the assignment stays, the variant stays.
    assert_eq!(
        table_rows(&database, "project_instructions"),
        1,
        "the assignment is kept (D-11)"
    );
    assert_eq!(
        table_rows(&database, "instruction_variants"),
        1,
        "the variant is kept"
    );
    // The build oracle: a hidden instruction is not in the file after
    // the change — the assignment no longer builds its text.
    assert!(
        !built_body_of(&database).contains("Alpha body text."),
        "a hidden instruction is excluded from the build (D-11)"
    );
    assert_eq!(
        built_body_of(&database),
        "",
        "the only assigned instruction gone, the body is empty"
    );
    // The lifecycle trail: one `hide` version (ALG-071), one journal
    // entry.
    assert_eq!(
        revisions_of(&database, &alpha),
        vec![(1, "hide".to_owned())],
        "the seed wrote no version; the hide records op hide"
    );
    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 1);
    assert_eq!(journal[0].action.as_str(), "instruction.hidden");
    assert_eq!(
        journal[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("instruction", alpha.as_str()))
    );
    drop(app);
    drop(temp);
}

#[test]
fn restoring_returns_the_instruction_with_its_assignments_and_the_build() {
    // T-086's second acceptance arm ("after the restoration the
    // assignments are in place", LIB-005…007/012): restore brings the
    // instruction back WITH its assignment (the matrix cell the hide
    // never dropped), the build regains its text, and the trail gains
    // the `restore` version and the journal entry.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let project = seed_build_project(&database);
    let (alpha, main_variant) = seed_library_instruction(&database, "Alpha", "Alpha body text.");
    seed_library_assignment(
        &database,
        project.clone(),
        alpha.clone(),
        main_variant.clone(),
    );
    invoke_instruction_hide(&webview, &alpha).expect("hiding must succeed");

    invoke_instruction_restore(&webview, &alpha).expect("restoring must succeed");

    assert_eq!(
        table_rows(&database, "project_instructions"),
        1,
        "the assignment is back in place (kept through the hide, D-11)"
    );
    assert!(
        built_body_of(&database).contains("Alpha body text."),
        "the restored instruction builds its text again"
    );
    assert_eq!(
        revisions_of(&database, &alpha),
        vec![(1, "hide".to_owned()), (2, "restore".to_owned())],
        "the hide and restore versions follow each other (ALG-071; the seed \
         itself wrote none — the raw store has no version side effects)"
    );
    // `recent` serves newest first: the restore entry is journal[0].
    let journal = journal_entries(&database);
    assert_eq!(journal.len(), 2);
    assert_eq!(journal[0].action.as_str(), "instruction.restored");
    assert_eq!(
        journal[0]
            .entity
            .as_ref()
            .map(|(kind, id)| (kind.as_str(), id.as_str())),
        Some(("instruction", alpha.as_str()))
    );
    assert_eq!(journal[1].action.as_str(), "instruction.hidden");
    drop(app);
    drop(temp);
}

#[test]
fn hide_and_restore_are_verified_no_ops_on_a_repeated_click() {
    // The D-188 idempotence reading (the make-operations-idempotent
    // rule): a second hide of an already-hidden instruction and a
    // restore of an active one converge with nothing written — one
    // version, one journal entry per real transition.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");

    invoke_instruction_hide(&webview, &alpha).expect("the first hide must succeed");
    invoke_instruction_hide(&webview, &alpha).expect("a repeated hide converges silently");

    assert_eq!(
        revisions_of(&database, &alpha),
        vec![(1, "hide".to_owned())],
        "one hide version for two clicks"
    );
    assert_eq!(journal_entries(&database).len(), 1, "one journal entry");

    invoke_instruction_restore(&webview, &alpha).expect("the restore must succeed");
    invoke_instruction_restore(&webview, &alpha)
        .expect("a restore of an active instruction converges silently");

    assert_eq!(
        revisions_of(&database, &alpha),
        vec![(1, "hide".to_owned()), (2, "restore".to_owned())],
        "the repeated restore added no version"
    );
    assert_eq!(
        journal_entries(&database).len(),
        2,
        "still one entry per transition"
    );
    drop(app);
    drop(temp);
}

#[test]
fn restore_refuses_a_name_a_visible_twin_took_while_hidden() {
    // §6.9's clause surfacing where the store puts it (D-076): a
    // hidden twin does not block a create or a rename, so the name
    // can be taken while the instruction is hidden — restoring into
    // the conflict is the typed refusal, nothing written.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");
    invoke_instruction_hide(&webview, &alpha).expect("hiding must succeed");
    // A visible twin of the hidden name appears while it is hidden.
    seed_library_instruction(&database, "alpha", "Twin text.");

    let error = invoke_instruction_restore(&webview, &alpha)
        .expect_err("restoring into a NOCASE-twin name must be refused");

    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("name"));
    assert!(
        !error["params"]
            .as_object()
            .is_none_or(|params| params.contains_key("value")),
        "the stored title never travels in params (SEC-008's class-only rule)"
    );
    // The refusal left the row hidden and the twin alone.
    let row = alpha.clone();
    let state = tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row(
            "SELECT state FROM library_items WHERE id = ?1",
            [&row],
            |row| row.get::<_, String>(0),
        )
        .map_err(crate::db::sqlite_error_to_app_error)
    }))
    .expect("reading the row's state must work");
    assert_eq!(state, "hidden", "the refused restore wrote nothing");
    assert_eq!(table_rows(&database, "library_items"), 2);
    drop(app);
    drop(temp);
}

#[test]
fn hide_and_restore_reject_stale_ids_and_headings() {
    // MAIN-015's identity rule at the lifecycle commands: headings
    // cannot be hidden (§6.2's CHECK — the store's floor) and no row
    // answers an unknown id — both the typed field refusal, nothing
    // written.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    let style = seed_library_heading(&database, "Style", 2);

    let error = invoke_instruction_hide(&webview, "no-such-row")
        .expect_err("an unknown id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));

    let error =
        invoke_instruction_hide(&webview, &style).expect_err("a heading id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));

    let error =
        invoke_instruction_restore(&webview, &style).expect_err("a heading id must be refused");
    assert_eq!(error["code"], serde_json::json!("E_VALIDATION"));
    assert_eq!(error["params"]["field"], serde_json::json!("id"));

    assert_eq!(
        table_rows(&database, "library_items"),
        1,
        "nothing was written"
    );
    assert_eq!(
        table_rows(&database, "revisions"),
        0,
        "no version was recorded"
    );
    assert!(
        journal_entries(&database).is_empty(),
        "nothing was journaled"
    );
    drop(app);
    drop(temp);
}

#[test]
fn the_instruction_commands_are_registered_with_the_specta_builder() {
    // The §7.10 Library-module names, each registered exactly once —
    // the D-034 wiring-pin rationale: without this pin, dropping a
    // registration would leave `export_bindings_are_up_to_date` green
    // while it silently rewrote the committed bindings without the
    // command.
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));
    for name in [
        "instruction_create",
        "instruction_hide",
        "instruction_restore",
        "instruction_update",
    ] {
        assert_eq!(
            lib.matches(&format!("commands::{name}")).count(),
            1,
            "lib.rs must register the `{name}` command exactly once (§7.10, T-328)"
        );
    }
}

#[test]
fn instruction_versions_follow_the_history_max_revisions_setting() {
    // ALG-072's caller contract (D-188): the command reads
    // `history.max_revisions` in its own transaction and hands the
    // value on — a lowered setting prunes the entity's history at its
    // next recorded change (the §6.5 value the user set, not a
    // hardcoded default). The latest version is never deleted.
    let (temp, app) = library_app();
    let database = app.state::<crate::db::Db>().inner().clone();
    let webview = main_webview(&app);
    // The §6.5 range floor is 10 (the store's own validation), so the
    // test prunes from 12 versions to 10.
    seed_setting(
        &database,
        eunomia_store::settings::SettingKey::HistoryMaxRevisions,
        eunomia_store::settings::SettingValue::Int(10),
    );
    let (alpha, _) = seed_library_instruction(&database, "Alpha", "Alpha text.");

    for revision in 0..12 {
        invoke_instruction_update(&webview, &alpha, &format!("Name {revision}"))
            .unwrap_or_else(|_| panic!("rename {revision} must succeed"));
    }

    let revisions = revisions_of(&database, &alpha);
    assert_eq!(revisions.len(), 10, "the §6.5 limit prunes to 10 (ALG-072)");
    assert_eq!(
        revisions.first().map(|(rev_no, _)| *rev_no),
        Some(3),
        "the oldest two of the 12 versions were pruned (rev_no 1 and 2)"
    );
    assert_eq!(
        revisions.last().map(|(rev_no, _)| *rev_no),
        Some(12),
        "the latest version is never deleted (ALG-072)"
    );
    drop(app);
    drop(temp);
}
