// Integration tests compile as their own crates, so the lib target's
// `#![forbid(unsafe_code)]` never reaches this root; the crate's
// unsafe-free guarantee extends here (DECISIONS.md D-555; T-653).
#![forbid(unsafe_code)]

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use eunomia_store::storage::run_migrations;
use rusqlite::Connection;

/// Creates a unique temporary directory holding a `db/` (the database
/// file) and a `db-backups/` subdirectory, mimicking the app-side
/// data-directory layout (the directory structure is owned by the app
/// layer, DECISIONS.md D-027; the store crate receives the paths as
/// parameters and creates neither).
/// The name is `{label}` + pid + clock nanos + a per-process counter
/// (`AtomicU64::fetch_add`, `Relaxed`): the counter separates
/// same-label same-tick callers by construction — D-195's collision
/// class closed by T-375 — so the label is cosmetics, not a
/// uniqueness contract.
fn temp_data_dir(label: &str) -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be past the epoch")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "eunomia-store-migrations-{label}-{}-{nanos}-{counter}",
        std::process::id(),
    ));
    fs::create_dir_all(dir.join("db")).expect("temp db directory should be creatable");
    fs::create_dir(dir.join("db-backups")).expect("temp backup directory should be creatable");
    dir
}

fn db_path(dir: &Path) -> PathBuf {
    dir.join("db").join("eunomiasync.sqlite3")
}

fn backup_dir(dir: &Path) -> PathBuf {
    dir.join("db-backups")
}

/// The names of the files currently in the backup directory.
fn backup_files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(backup_dir(dir))
        .expect("the backup directory should be listable")
        .map(|entry| {
            entry
                .expect("directory entry should be readable")
                .file_name()
                .to_str()
                .expect("file names are ASCII")
                .to_owned()
        })
        .collect();
    names.sort();
    names
}

#[test]
fn fresh_database_reaches_latest_migration_without_backups() {
    let dir = temp_data_dir("fresh");
    let path = db_path(&dir);

    let backups = {
        let mut conn = Connection::open(&path).unwrap();
        run_migrations(&mut conn, &backup_dir(&dir))
            .expect("migrations should apply cleanly on a fresh database")
    };

    // Schema v0 → latest on an empty database is a bootstrap, not an
    // upgrade: there is no state to lose, so no pre-migration copy is
    // written (spec DB-004, DECISIONS.md D-038).
    assert!(
        backups.is_empty(),
        "a fresh database must not produce backup copies"
    );
    assert!(
        backup_files(&dir).is_empty(),
        "the backup directory stays empty"
    );

    // The `settings` table created by 0001_init.sql must be usable.
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('schema', '0001', '2026-11-18T10:00:00.000Z')",
            [],
        )
        .unwrap();

        let value: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'schema'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(value, "0001");
    }

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn migrations_run_on_file_backed_database() {
    let dir = temp_data_dir("noop");
    let path = db_path(&dir);

    {
        let mut conn = Connection::open(&path).unwrap();
        run_migrations(&mut conn, &backup_dir(&dir)).unwrap();
    }

    // Reopening must report a fully migrated database: schema version 5
    // (0001_init.sql, the 0002 pair-lookup index, the 0003 custom-target
    // assignment table, the 0004 extend arm and the 0005 state-invariant
    // floors with the sync-run index, spec DB-004). The no-op rerun
    // writes no backup copy.
    {
        let mut conn = Connection::open(&path).unwrap();
        let backups = run_migrations(&mut conn, &backup_dir(&dir))
            .expect("re-running migrations on a migrated database must be a no-op");
        let user_version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(user_version, 5, "schema version must be exactly 5");
        assert!(backups.is_empty(), "a no-op run must not produce copies");
        assert!(
            backup_files(&dir).is_empty(),
            "the backup directory stays empty"
        );
    }

    fs::remove_dir_all(&dir).unwrap();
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
    let first = temp_data_dir("pin");
    let second = temp_data_dir("pin");
    assert_ne!(first, second, "same-label calls must not collide");
    let mut counters = Vec::new();
    for dir in [&first, &second] {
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
    std::fs::remove_dir_all(&first).expect("first scratch directory removes");
    std::fs::remove_dir_all(&second).expect("second scratch directory removes");
}
