// Integration tests compile as their own crates, so the lib target's
// `#![forbid(unsafe_code)]` never reaches this root; the crate's
// unsafe-free guarantee extends here (DECISIONS.md D-555; T-653).
#![forbid(unsafe_code)]

//! Behavior tests for the settings repository (spec §6.5; task T-028).
//!
//! The tests run against a real database opened through `open_db` and
//! migrated with `run_migrations` — the production configuration
//! (DB-001 pragmas, D-030) — in a temporary directory, and drive the
//! repository through its public API:
//!
//! * a fresh, empty database reads back the §6.5 defaults for every
//!   key (reads never write rows);
//! * `set` → `get` round-trips, with the canonical JSON text and a
//!   DB-002 `updated_at` pinned per key;
//! * writes outside a key's range are rejected and leave the stored
//!   state untouched;
//! * a stored cell that is not valid JSON — or valid JSON outside the
//!   key's contract — fails the read with an explicit error, never a
//!   silent default;
//! * rows with unknown keys do not disturb `get_all`;
//! * changing `default.*` settings leaves existing project rows
//!   untouched (DEF-005).

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use eunomia_store::settings::{
    BaseName, ExtraFile, Position, Scheme, SettingKey, SettingValue, SettingsError, get_all,
    get_base_name, get_bool, get_extra_file, get_int, get_scheme, get_str_list, set,
};
use eunomia_store::storage::{StorageError, open_db, run_migrations};
use eunomia_store::values::{is_db002_shape, now_utc};
use rusqlite::Connection;

/// Waits until the DB-002 clock reads strictly past `stamp` — exactly
/// one tick of the stamp source, not a blind sleep.
///
/// Every stored stamp is written through `values::now_utc` (there is
/// no SQL-side time source), and that clock truncates to milliseconds
/// (D-035). The rewrite oracle's `assert_ne!` between the two writes'
/// stamps compares strings a fast runner can make equal. Polling the
/// source itself waits the one tick the oracle needs — a healthy run
/// exits in well under the 2 ms the sibling restamp tests used to
/// sleep — and the deadline turns a frozen clock into a clear panic
/// instead of a hang. The precondition is asserted on entry: `<=` is
/// instant-ordered only for DB-002-shaped strings, and a shapeless
/// stamp would otherwise spin to the misleading deadline panic.
///
/// The tests/ roots are separate binaries, so this helper is spelled
/// per consuming root (D-630): the shared-module form is blocked by
/// the flat-store-tests guard (D-589, whose owning file is a frozen
/// zone this window) and the per-root duplication is D-546's
/// sanctioned fallback; the consolidation is a follow-up card.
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

/// Creates a unique temporary directory holding a migrated database
/// (opened through `open_db`, so the DB-001 pragma set applies) and
/// returns the connection plus the directory for teardown. A fresh
/// database writes no backup copy, so `db-backups/` is not created
/// (D-038).
/// The name is `{label}` + pid + clock nanos + a per-process counter
/// (`AtomicU64::fetch_add`, `Relaxed`): the counter separates
/// same-label same-tick callers by construction — D-195's collision
/// class closed by T-375 — so the label is cosmetics, not a
/// uniqueness contract.
fn settings_db(label: &str) -> (Connection, PathBuf) {
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be past the epoch")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "eunomia-store-settings-{label}-{}-{nanos}-{counter}",
        std::process::id(),
    ));
    std::fs::create_dir_all(dir.join("db")).expect("temp db directory should be creatable");
    let mut conn =
        open_db(&dir.join("db").join("eunomiasync.sqlite3")).expect("open_db should succeed");
    run_migrations(&mut conn, Path::new("unused-backup-dir"))
        .expect("migrations should apply to a fresh database");
    (conn, dir)
}

/// Asserts the DB-002 shape of an `updated_at` cell
/// (`YYYY-MM-DDTHH:MM:SS.sssZ`, 24 characters).
fn assert_db002_shape(value: &str) {
    let bytes = value.as_bytes();
    assert_eq!(bytes.len(), 24, "updated_at must be 24 characters: {value}");
    assert_eq!(bytes[10], b'T', "date/time separator of {value}");
    assert_eq!(bytes[19], b'.', "fractional separator of {value}");
    assert_eq!(bytes[23], b'Z', "UTC marker of {value}");
}

/// Reads the raw `value` cell of `key`.
fn stored_value(conn: &Connection, key: &str) -> String {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .expect("the row should exist")
}

/// Asserts the integer read succeeds and returns the value
/// (`StorageError` cannot be compared wholesale, so failures render
/// through the panic).
fn read_int(conn: &Connection, key: SettingKey) -> i64 {
    get_int(conn, key)
        .unwrap_or_else(|err| panic!("{}: read should succeed, got {err}", key.as_str()))
}

/// Reads one key through its typed accessor — the production
/// single-key read API — re-wrapped as the value. The match is
/// exhaustive over [`SettingKey`], so a new key fails to compile here
/// until its accessor wiring is chosen. `ui.language` has no
/// single-key accessor today (no production consumer — D-537); it
/// rides `get_all`, which parses through the same path.
fn read_value(conn: &Connection, key: SettingKey) -> SettingValue {
    match key {
        SettingKey::DefaultScheme => SettingValue::Scheme(
            get_scheme(conn, key).unwrap_or_else(|err| read_value_fail(key, err)),
        ),
        SettingKey::DefaultBaseName => SettingValue::BaseName(
            get_base_name(conn, key).unwrap_or_else(|err| read_value_fail(key, err)),
        ),
        SettingKey::DefaultExtraLocal | SettingKey::DefaultExtraProject => SettingValue::ExtraFile(
            get_extra_file(conn, key).unwrap_or_else(|err| read_value_fail(key, err)),
        ),
        SettingKey::BackupRetention
        | SettingKey::ScanMaxDepth
        | SettingKey::HistoryMaxRevisions
        | SettingKey::LogMaxEntries
        | SettingKey::LogMaxDays => {
            SettingValue::Int(get_int(conn, key).unwrap_or_else(|err| read_value_fail(key, err)))
        }
        SettingKey::SyncSkipIdentical | SettingKey::UpdateCheckOnStart => {
            SettingValue::Bool(get_bool(conn, key).unwrap_or_else(|err| read_value_fail(key, err)))
        }
        SettingKey::ScanExcludeNames | SettingKey::UiTreeCollapse => SettingValue::StrList(
            get_str_list(conn, key).unwrap_or_else(|err| read_value_fail(key, err)),
        ),
        SettingKey::UiLanguage => get_all(conn)
            .unwrap_or_else(|err| read_value_fail(key, err))
            .into_iter()
            .find(|(found, _)| *found == key)
            .map(|(_, value)| value)
            .expect("get_all answers every known key"),
    }
}

/// The read-back panic of [`read_value`] — diverges, so one helper
/// serves every accessor's `Ok` type.
fn read_value_fail(key: SettingKey, err: StorageError) -> ! {
    panic!("{}: read should succeed, got {err}", key.as_str())
}

#[test]
fn a_fresh_database_reads_back_the_spec_defaults() {
    let (conn, dir) = settings_db("defaults");

    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 0, "the fresh database holds no settings rows");

    let all = get_all(&conn).expect("get_all on an empty database should succeed");
    let keys: Vec<&str> = all.iter().map(|(key, _)| key.as_str()).collect();
    assert_eq!(
        keys,
        [
            "default.scheme",
            "default.base_name",
            "default.extra_local",
            "default.extra_project",
            "backup.retention",
            "sync.skip_identical",
            "scan.max_depth",
            "scan.exclude_names",
            "history.max_revisions",
            "log.max_entries",
            "log.max_days",
            "ui.language",
            "ui.tree_collapse",
            "update.check_on_start",
        ],
        "every §6.5 key, in table order"
    );

    // Expected values hardcoded from the spec §6.5 table.
    let expected: Vec<SettingValue> = vec![
        SettingValue::Scheme(Scheme::A),
        SettingValue::BaseName(BaseName::AgentsMd),
        SettingValue::ExtraFile(ExtraFile {
            enabled: false,
            position: Position::End,
        }),
        SettingValue::ExtraFile(ExtraFile {
            enabled: false,
            position: Position::End,
        }),
        SettingValue::Int(10),
        SettingValue::Bool(true),
        SettingValue::Int(6),
        SettingValue::StrList(
            [
                "node_modules",
                "vendor",
                ".git",
                "dist",
                "build",
                "target",
                ".venv",
            ]
            .iter()
            .map(|name| (*name).to_owned())
            .collect(),
        ),
        SettingValue::Int(200),
        SettingValue::Int(10000),
        SettingValue::Int(180),
        SettingValue::Str("en".to_owned()),
        // UI-004's default: all sections expanded (D-394). The empty
        // row-less read IS the migration arm: a pre-T-430 database has
        // no `ui.tree_collapse` row and reads the default without any
        // migration pass.
        SettingValue::StrList(Vec::new()),
        SettingValue::Bool(true),
    ];
    for ((key, value), want) in all.iter().zip(expected) {
        assert_eq!(value, &want, "value of {}", key.as_str());
        assert_eq!(read_value(&conn, *key), want, "get of {}", key.as_str());
    }

    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 0, "reading must not write rows");

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn set_then_get_round_trips_and_stores_canonical_json() {
    let (conn, dir) = settings_db("roundtrip");

    let cases: Vec<(SettingKey, SettingValue, &str)> = vec![
        (
            SettingKey::DefaultScheme,
            SettingValue::Scheme(Scheme::C),
            "\"C\"",
        ),
        (
            SettingKey::DefaultBaseName,
            SettingValue::BaseName(BaseName::ClaudeMd),
            "\"CLAUDE.md\"",
        ),
        (
            SettingKey::DefaultExtraLocal,
            SettingValue::ExtraFile(ExtraFile {
                enabled: true,
                position: Position::Start,
            }),
            "{\"enabled\":true,\"position\":\"start\"}",
        ),
        (
            SettingKey::DefaultExtraProject,
            SettingValue::ExtraFile(ExtraFile {
                enabled: false,
                position: Position::End,
            }),
            "{\"enabled\":false,\"position\":\"end\"}",
        ),
        (SettingKey::BackupRetention, SettingValue::Int(200), "200"),
        (
            SettingKey::SyncSkipIdentical,
            SettingValue::Bool(false),
            "false",
        ),
        (SettingKey::ScanMaxDepth, SettingValue::Int(1), "1"),
        (
            SettingKey::ScanExcludeNames,
            SettingValue::StrList(vec![".cache".to_owned(), "tmp".to_owned()]),
            "[\".cache\",\"tmp\"]",
        ),
        (
            SettingKey::HistoryMaxRevisions,
            SettingValue::Int(1000),
            "1000",
        ),
        (
            SettingKey::LogMaxEntries,
            SettingValue::Int(100000),
            "100000",
        ),
        (SettingKey::LogMaxDays, SettingValue::Int(3650), "3650"),
        // The shipped-locale member (D-531): the ui.language
        // vocabulary is the locales the interface ships — "en" today.
        (
            SettingKey::UiLanguage,
            SettingValue::Str("en".to_owned()),
            "\"en\"",
        ),
        (
            SettingKey::UiTreeCollapse,
            SettingValue::StrList(vec!["General".to_owned(), "Advanced".to_owned()]),
            "[\"General\",\"Advanced\"]",
        ),
        (
            SettingKey::UpdateCheckOnStart,
            SettingValue::Bool(false),
            "false",
        ),
    ];

    for (key, value, json) in &cases {
        set(&conn, *key, value.clone()).expect("a valid value should be storable");
        assert_eq!(
            read_value(&conn, *key),
            value.clone(),
            "read-back of {}",
            key.as_str()
        );
        assert_eq!(&stored_value(&conn, key.as_str()), json, "stored JSON");
        let updated_at: String = conn
            .query_row(
                "SELECT updated_at FROM settings WHERE key = ?1",
                [key.as_str()],
                |row| row.get(0),
            )
            .unwrap();
        assert_db002_shape(&updated_at);
    }

    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 14, "one row per §6.5 key");

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn collapse_state_survives_a_reopen() {
    // UI-004's persistence machinery (T-430/D-394): the launch-after
    // restart scenario at the repository's own level — a save, the
    // process's connection gone, the production open sequence
    // (open_db + run_migrations, idempotent over the migrated file)
    // again, and the stored collapse set reads back. SQLite's own
    // durability is the carrier; this pin proves the app layers
    // between the caret and the table add no forgetstep.
    let (conn, dir) = settings_db("collapse-reopen");
    let path = dir.join("db").join("eunomiasync.sqlite3");

    let tokens = vec!["General".to_owned(), "Deployment".to_owned()];
    set(
        &conn,
        SettingKey::UiTreeCollapse,
        SettingValue::StrList(tokens.clone()),
    )
    .expect("the collapse set should be storable");
    drop(conn);

    let mut reopened = open_db(&path).expect("the reopen should succeed over the existing file");
    run_migrations(&mut reopened, Path::new("unused-backup-dir"))
        .expect("migrations should be a no-op over the migrated database");
    let stored = get_str_list(&reopened, SettingKey::UiTreeCollapse)
        .expect("the collapse read should succeed after the reopen");
    assert_eq!(
        stored, tokens,
        "the collapse set must survive the reopen verbatim"
    );

    drop(reopened);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn set_replaces_the_value_and_bumps_updated_at() {
    let (conn, dir) = settings_db("replace");

    set(&conn, SettingKey::BackupRetention, SettingValue::Int(10)).unwrap();
    let first: String = conn
        .query_row(
            "SELECT updated_at FROM settings WHERE key = 'backup.retention'",
            [],
            |row| row.get(0),
        )
        .unwrap();

    // One tick of the DB-002 clock (the D-546 helper): the rewrite's
    // stamp must not land on the first write's millisecond — the wait
    // polls the stamp source itself, so the `assert_ne!` below is
    // discriminating by construction, not by timing hope.
    wait_for_db002_tick(&first);
    set(&conn, SettingKey::BackupRetention, SettingValue::Int(20)).unwrap();

    assert_eq!(
        read_int(&conn, SettingKey::BackupRetention),
        20,
        "the second value wins"
    );
    let second: String = conn
        .query_row(
            "SELECT updated_at FROM settings WHERE key = 'backup.retention'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_ne!(first, second, "updated_at must move with the rewrite");

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn out_of_range_writes_are_rejected_and_leave_the_stored_state_intact() {
    let (conn, dir) = settings_db("ranges");

    let ranges: [(SettingKey, (i64, i64)); 5] = [
        (SettingKey::BackupRetention, (1, 200)),
        (SettingKey::ScanMaxDepth, (1, 20)),
        (SettingKey::HistoryMaxRevisions, (10, 1000)),
        (SettingKey::LogMaxEntries, (1000, 100000)),
        (SettingKey::LogMaxDays, (7, 3650)),
    ];
    for (key, (min, max)) in ranges {
        // A stored in-range value the rejected writes must not disturb.
        set(&conn, key, SettingValue::Int(min)).unwrap();
        for rejected in [min - 1, max + 1] {
            match set(&conn, key, SettingValue::Int(rejected)) {
                Err(StorageError::Settings {
                    key: errored,
                    source: SettingsError::Range { value, .. },
                }) => {
                    assert_eq!(errored, key.as_str());
                    assert_eq!(value, i128::from(rejected));
                }
                other => panic!(
                    "{}: {rejected} must be rejected as out of range, got {other:?}",
                    key.as_str()
                ),
            }
        }
        assert_eq!(
            read_int(&conn, key),
            min,
            "a rejected write must leave the stored value untouched ({})",
            key.as_str()
        );
    }

    // A rejected write on a key with no row must not create one.
    match set(&conn, SettingKey::UiLanguage, SettingValue::Int(5)) {
        Err(StorageError::Settings {
            source: SettingsError::Type { .. },
            ..
        }) => {}
        other => panic!("a type-mismatched value must be rejected, got {other:?}"),
    }
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 5, "only the five in-range rows exist");

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_stored_value_that_is_not_json_fails_the_read_explicitly() {
    let (conn, dir) = settings_db("corrupt-json");

    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES ('scan.max_depth', 'six', '2026-11-18T10:00:00.000Z')",
        [],
    )
    .unwrap();

    for label in ["get_int", "get_all"] {
        let err = match label {
            "get_int" => get_int(&conn, SettingKey::ScanMaxDepth)
                .expect_err("a non-JSON cell must fail the read"),
            _ => get_all(&conn).expect_err("get_all must fail on the same cell"),
        };
        match &err {
            StorageError::Settings { key, source } => {
                assert_eq!(key, "scan.max_depth");
                assert!(
                    matches!(source, SettingsError::Json(_)),
                    "expected a JSON error, got {source:?}"
                );
            }
            other => panic!("expected StorageError::Settings, got {other:?}"),
        }
        let rendered = err.to_string();
        assert!(
            rendered.contains("scan.max_depth"),
            "the error names the key: {rendered}"
        );
    }

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_stored_value_outside_the_contract_fails_the_read_explicitly() {
    let (conn, dir) = settings_db("corrupt-values");

    /// Decides whether an error is the variant its case expects.
    type ExpectedError = fn(&SettingsError) -> bool;

    // The string-shaped bounds (D-531) are part of the stored
    // contract, so a planted over-cap cell fails its read exactly
    // like any other corruption — loudly, never a silent default.
    // The big cells are built, not spelled.
    let over_count = {
        let items: Vec<String> = (0..1_001).map(|at| format!("name-{at}")).collect();
        serde_json::to_string(&items).expect("a string list always serializes")
    };
    let mut cases: Vec<(String, String, ExpectedError)> = vec![
        ("scan.exclude_names".to_owned(), over_count, |source| {
            matches!(source, SettingsError::Range { .. })
        }),
        (
            "ui.tree_collapse".to_owned(),
            format!("[\"{}\"]", "x".repeat(257)),
            |source| matches!(source, SettingsError::Range { .. }),
        ),
        (
            "ui.language".to_owned(),
            format!("\"{}\"", "x".repeat(65)),
            |source| matches!(source, SettingsError::Range { .. }),
        ),
        ("ui.language".to_owned(), "\"ru\"".to_owned(), |source| {
            matches!(source, SettingsError::Member { .. })
        }),
    ];
    cases.push(("backup.retention".to_owned(), "500".to_owned(), |source| {
        matches!(source, SettingsError::Range { .. })
    }));
    cases.push((
        "sync.skip_identical".to_owned(),
        "\"yes\"".to_owned(),
        |source| matches!(source, SettingsError::Type { .. }),
    ));
    cases.push((
        "default.extra_local".to_owned(),
        "{\"enabled\":true}".to_owned(),
        |source| matches!(source, SettingsError::Shape { .. }),
    ));
    for (key, json, is_expected) in cases {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at)
             VALUES (?1, ?2, '2026-11-18T10:00:00.000Z')",
            rusqlite::params![key, json],
        )
        .unwrap();
        let setting_key = SettingKey::from_key(&key).expect("the test keys are known");
        // Every known key reads through its typed accessor (the
        // single-key read API); `ui.language` is the one exception —
        // it has no single-key reader (no production consumer,
        // D-537), so its cases ride `get_all`, which parses through
        // the same path. The arm names the key instead of a catch-all,
        // so a case for a new key fails to compile until its accessor
        // routing is chosen (the `read_value` rule).
        let err = match setting_key {
            SettingKey::ScanExcludeNames | SettingKey::UiTreeCollapse => {
                get_str_list(&conn, setting_key)
                    .expect_err("a stored value outside the contract must fail the read")
            }
            SettingKey::BackupRetention => get_int(&conn, setting_key)
                .expect_err("a stored value outside the contract must fail the read"),
            SettingKey::SyncSkipIdentical => get_bool(&conn, setting_key)
                .expect_err("a stored value outside the contract must fail the read"),
            SettingKey::DefaultExtraLocal => get_extra_file(&conn, setting_key)
                .expect_err("a stored value outside the contract must fail the read"),
            SettingKey::UiLanguage => {
                get_all(&conn).expect_err("a stored value outside the contract must fail the read")
            }
            other => panic!("a case routes every key, {other:?} slipped to no accessor"),
        };
        match &err {
            StorageError::Settings {
                key: errored,
                source,
            } => {
                assert_eq!(errored, &key);
                assert!(is_expected(source), "{key}: unexpected error {source:?}");
            }
            other => panic!("expected StorageError::Settings, got {other:?}"),
        }
        // The plant leaves: the next case must read against a table
        // holding only its own cell (the `ui.language` cases answer
        // through `get_all`, which fails on ANY corrupt cell).
        conn.execute(
            "DELETE FROM settings WHERE key = ?1",
            rusqlite::params![key],
        )
        .unwrap();
    }

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn set_rejects_over_cap_values_without_writing_a_row() {
    // D-531: the string-shaped bounds hold on the write path too — a
    // refusal leaves the table untouched (the rejected-writes rule),
    // and the boundary value itself stores and reads back.
    let (conn, dir) = settings_db("cap-refusals");

    let over_count: Vec<String> = (0..1_001).map(|at| format!("name-{at}")).collect();
    let over_length = vec!["x".repeat(257)];
    for (key, value) in [
        (
            SettingKey::ScanExcludeNames,
            SettingValue::StrList(over_count),
        ),
        (
            SettingKey::ScanExcludeNames,
            SettingValue::StrList(over_length),
        ),
        (SettingKey::UiLanguage, SettingValue::Str("ru".to_owned())),
    ] {
        match set(&conn, key, value) {
            Err(StorageError::Settings { key: errored, .. }) => {
                assert_eq!(errored, key.as_str());
            }
            other => panic!(
                "{:?}: expected a validation refusal, got {other:?}",
                key.as_str()
            ),
        }
    }
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 0, "rejected writes must not create rows");

    // The boundary: 1,000 short names store and read back intact.
    let at_limit: Vec<String> = (0..1_000).map(|at| format!("name-{at}")).collect();
    set(
        &conn,
        SettingKey::ScanExcludeNames,
        SettingValue::StrList(at_limit.clone()),
    )
    .expect("1,000 names is inside the cap");
    assert_eq!(
        get_str_list(&conn, SettingKey::ScanExcludeNames).expect("the boundary row must read back"),
        at_limit,
        "the stored boundary value reads back unchanged"
    );

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn set_rejects_a_value_variant_that_does_not_belong_to_the_key() {
    let (conn, dir) = settings_db("kind-mismatch");

    // Every case below would serialize to JSON its key could parse
    // (a scheme serializes to the string "A"); the variant pairing
    // must reject the call before that coercion happens.
    let mismatched: [(SettingKey, SettingValue, &str, &str); 3] = [
        (
            SettingKey::UiLanguage,
            SettingValue::Scheme(Scheme::A),
            "string",
            "scheme",
        ),
        (
            SettingKey::DefaultScheme,
            SettingValue::Str("A".to_owned()),
            "scheme",
            "string",
        ),
        (
            SettingKey::BackupRetention,
            SettingValue::Bool(true),
            "integer",
            "boolean",
        ),
    ];
    for (key, value, expected, found) in mismatched {
        match set(&conn, key, value) {
            Err(StorageError::Settings {
                key: errored,
                source:
                    SettingsError::Type {
                        expected: want,
                        found: got,
                    },
            }) => {
                assert_eq!(errored, key.as_str());
                assert_eq!(want, expected);
                assert_eq!(got, found);
            }
            other => panic!("{key:?}: expected a pairing error, got {other:?}"),
        }
    }

    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 0, "rejected writes must not create rows");

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn unknown_stored_keys_do_not_disturb_get_all() {
    let (conn, dir) = settings_db("unknown-keys");

    conn.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES ('future.thing', '\"x\"', '2026-11-18T10:00:00.000Z')",
        [],
    )
    .unwrap();

    let all = get_all(&conn).expect("an unknown row must not fail get_all");
    assert_eq!(all.len(), SettingKey::ALL.len());
    assert!(
        all.iter().all(|(key, _)| key.as_str() != "future.thing"),
        "the unknown key is not part of the result"
    );

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn changing_default_settings_leaves_existing_projects_untouched() {
    // DEF-005/PRJ-012: `default.*` settings are copied into a project
    // at creation; changing them later must not rewrite project rows.
    // This pins the store-level half of that rule.
    let (conn, dir) = settings_db("def005");

    conn.execute(
        "INSERT INTO projects (id, path, path_key, name, label, color, added_via,
                               sort_order, scheme, base_name, created_at, updated_at)
         VALUES ('p1', '/repo/p1', '/repo/p1', 'Project', 'PRJ', 'blue', 'manual',
                 1, 'A', 'AGENTS.md', '2026-11-18T10:00:00.000Z',
                 '2026-11-18T10:00:00.000Z')",
        [],
    )
    .unwrap();

    set(
        &conn,
        SettingKey::DefaultScheme,
        SettingValue::Scheme(Scheme::C),
    )
    .unwrap();
    set(
        &conn,
        SettingKey::DefaultBaseName,
        SettingValue::BaseName(BaseName::ClaudeMd),
    )
    .unwrap();
    set(
        &conn,
        SettingKey::DefaultExtraLocal,
        SettingValue::ExtraFile(ExtraFile {
            enabled: true,
            position: Position::Start,
        }),
    )
    .unwrap();
    set(
        &conn,
        SettingKey::DefaultExtraProject,
        SettingValue::ExtraFile(ExtraFile {
            enabled: true,
            position: Position::Start,
        }),
    )
    .unwrap();

    let project: (String, String, i64, String, i64, String) = conn
        .query_row(
            "SELECT scheme, base_name, extra_local_enabled, extra_local_position,
                    extra_project_enabled, extra_project_position
             FROM projects WHERE id = 'p1'",
            [],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .unwrap();
    assert_eq!(
        project,
        (
            "A".to_owned(),
            "AGENTS.md".to_owned(),
            0,
            "end".to_owned(),
            0,
            "end".to_owned()
        ),
        "no project column may follow a changed default"
    );

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Pins the scratch-name tail: the `{label}` remainder precedes the
/// pid segment, the pid segment is this process, the nanos and counter
/// segments are numeric, the counter strictly advances between two
/// same-label calls, and two same-label calls return different
/// directories — same-tick same-label callers cannot share one
/// directory (T-375 closes D-195's collision class). Mutation
/// verified: the counter segment removed from the format shifts every
/// slot one place left, the prefix remainder loses its `-pin` suffix,
/// and this test reddens deterministically.
#[test]
fn temp_dir_name_carries_the_per_process_counter() {
    let (conn_a, dir_a) = settings_db("pin");
    let (conn_b, dir_b) = settings_db("pin");
    assert_ne!(dir_a, dir_b, "same-label calls must not collide");
    let mut counters = Vec::new();
    for dir in [&dir_a, &dir_b] {
        let name = dir
            .file_name()
            .expect("directory name")
            .to_str()
            .expect("utf-8 name");
        let mut segments = name.rsplitn(4, '-');
        let counter = segments.next().expect("counter segment");
        let nanos = segments.next().expect("nanos segment");
        let pid = segments.next().expect("pid segment");
        let label = segments.next().expect("label segment");
        assert_eq!(pid, std::process::id().to_string(), "pid segment in {name}");
        assert!(nanos.parse::<u128>().is_ok(), "nanos segment in {name}");
        let counter = counter
            .parse::<u64>()
            .unwrap_or_else(|error| panic!("counter segment in {name}: {error}"));
        assert!(label.ends_with("-pin"), "label segment in {name}");
        counters.push(counter);
    }
    assert!(
        counters[1] > counters[0],
        "the per-process counter must advance between same-label calls: {counters:?}"
    );
    drop(conn_a);
    drop(conn_b);
    std::fs::remove_dir_all(&dir_a).expect("first scratch directory removes");
    std::fs::remove_dir_all(&dir_b).expect("second scratch directory removes");
}

#[test]
fn a_typed_read_refuses_a_key_of_another_kind_with_the_typed_error() {
    // The store's pairing rule made structural (D-537): each accessor
    // answers the one typed `SettingsError::Type` when the value's
    // variant does not match its kind — here the mismatch is the
    // §6.5 DEFAULT of a key of another kind, so the test pins both the
    // accessor's refusal and the default table's pairing at once (a
    // mutated `default_value` or a removed kind check reddens here;
    // an unwrap-style accessor panics instead of answering).
    let (conn, dir) = settings_db("typed-refusals");
    let refusals: [(SettingKey, StorageError, &str, &str); 6] = [
        (
            SettingKey::SyncSkipIdentical,
            get_int(&conn, SettingKey::SyncSkipIdentical)
                .expect_err("a boolean default must refuse get_int"),
            "integer",
            "boolean",
        ),
        (
            SettingKey::BackupRetention,
            get_bool(&conn, SettingKey::BackupRetention)
                .expect_err("an integer default must refuse get_bool"),
            "boolean",
            "integer",
        ),
        (
            SettingKey::ScanMaxDepth,
            get_str_list(&conn, SettingKey::ScanMaxDepth)
                .expect_err("an integer default must refuse get_str_list"),
            "string list",
            "integer",
        ),
        (
            SettingKey::DefaultBaseName,
            get_scheme(&conn, SettingKey::DefaultBaseName)
                .expect_err("a base-name default must refuse get_scheme"),
            "scheme",
            "base name",
        ),
        (
            SettingKey::DefaultScheme,
            get_base_name(&conn, SettingKey::DefaultScheme)
                .expect_err("a scheme default must refuse get_base_name"),
            "base name",
            "scheme",
        ),
        (
            SettingKey::DefaultScheme,
            get_extra_file(&conn, SettingKey::DefaultScheme)
                .expect_err("a scheme default must refuse get_extra_file"),
            "extra file",
            "scheme",
        ),
    ];
    for (key, error, expected, found) in refusals {
        match error {
            StorageError::Settings {
                key: errored,
                source:
                    SettingsError::Type {
                        expected: want,
                        found: got,
                    },
            } => {
                assert_eq!(errored, key.as_str(), "the error names the refused key");
                assert_eq!(
                    (want, got),
                    (expected, found),
                    "{}: the kind words name both sides",
                    key.as_str()
                );
            }
            other => panic!(
                "{}: expected the typed Settings error, got {other:?}",
                key.as_str()
            ),
        }
    }

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_typed_read_refuses_a_stored_cell_of_the_wrong_variant_with_the_typed_error() {
    // The corrupt-cell class of the same pairing rule (D-537): a
    // planted cell whose JSON is of another type fails its typed read
    // with the SAME typed `SettingsError::Type` the consumers map —
    // the parse path and the accessor's kind check funnel into one
    // refusal, never a silent default and never a panic.
    let (conn, dir) = settings_db("typed-cell-refusals");
    let planted: [(SettingKey, &str, &str, &str); 3] = [
        (SettingKey::BackupRetention, "true", "integer", "boolean"),
        (SettingKey::SyncSkipIdentical, "7", "boolean", "integer"),
        // A bare string where the array belongs: the parse path's
        // `expected` word is the JSON shape (`from_json`'s own
        // vocabulary, "array of strings"), while the accessor's
        // kind-check word is the §6.5 kind ("string list") — both are
        // the one `SettingsError::Type` variant the consumers map.
        (
            SettingKey::ScanExcludeNames,
            "\"node_modules\"",
            "array of strings",
            "string",
        ),
    ];
    for (key, json, expected, found) in planted {
        // The plant happens through raw SQL: `set` refuses a
        // wrong-variant value up front — the tampered cell is the
        // only way the read path can meet one.
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value, updated_at)
             VALUES (?1, ?2, '2026-11-18T10:00:00.000Z')",
            rusqlite::params![key.as_str(), json],
        )
        .unwrap();
        let error = match key {
            SettingKey::BackupRetention => {
                get_int(&conn, key).expect_err("a boolean cell must refuse get_int")
            }
            SettingKey::SyncSkipIdentical => {
                get_bool(&conn, key).expect_err("an integer cell must refuse get_bool")
            }
            SettingKey::ScanExcludeNames => {
                get_str_list(&conn, key).expect_err("a bare-string cell must refuse get_str_list")
            }
            other => panic!("the table holds only typed-accessor keys, got {other:?}"),
        };
        match error {
            StorageError::Settings {
                key: errored,
                source:
                    SettingsError::Type {
                        expected: want,
                        found: got,
                    },
            } => {
                assert_eq!(errored, key.as_str(), "the error names the planted key");
                assert_eq!(
                    (want, got),
                    (expected, found),
                    "{}: the kind words name both sides",
                    key.as_str()
                );
            }
            other => panic!(
                "{}: expected the typed Settings error, got {other:?}",
                key.as_str()
            ),
        }
    }

    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}
