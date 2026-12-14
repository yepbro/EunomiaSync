// Integration tests compile as their own crates, so the lib target's
// `#![forbid(unsafe_code)]` never reaches this root; the crate's
// unsafe-free guarantee extends here (DECISIONS.md D-555; T-653).
#![forbid(unsafe_code)]

//! Behavior tests for schema version 5 (T-622/D-614): the
//! `backup_records` sync-run index and the state-invariant floors.
//!
//! The oracle is the card's mandate, not the migration's own text:
//!
//! * the LOG-006 prune delete path (`action_log::cleanup`'s
//!   `DELETE FROM sync_runs …`) must search `backup_records` through
//!   `ix_backup_records_sync_run` for its `ON DELETE SET NULL` action —
//!   `EXPLAIN QUERY PLAN` on the production-shaped statement, the
//!   `tests/schema_v2.rs` plan-oracle pattern: the FK action's scan is
//!   invisible in the DELETE's own plan text, only the index turns it
//!   into a search;
//! * the four `*_at ⟺ state` pairs (`projects.archived_at`,
//!   `library_items.hidden_at`, `instruction_variants.deleted_at`,
//!   `sync_runs.finished_at ⟺ terminal`) and the `sort_order >= 1`
//!   floor are now database floors: each half of each pair is refused
//!   with `SQLITE_CONSTRAINT_CHECK`, and the legal transitions the
//!   service code performs (stamp with state, clear with state) still
//!   write;
//! * a v4 database upgrades to v5 with every row preserved
//!   byte-for-byte, `PRAGMA foreign_key_check` empty, every index name
//!   back on its table and no `_v4` debris — the parent-table rebuild
//!   (D-614's mechanism) must be lossless;
//! * a v4 database holding a row that violates a new pair (writable
//!   under v4, whose floor does not exist yet) REFUSES the upgrade and
//!   stays at v4 with its rows intact — the migration cannot silently
//!   grandfather a corrupt row under a floor, and the pre-migration
//!   copy (UPD-004) points at the preserved state.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use eunomia_store::action_log::{LogLimits, SYNC_RUNS_KEPT, cleanup};
use eunomia_store::storage::{StorageError, open_db, run_migrations};
use jiff::Timestamp;
use rusqlite::Connection;
use rusqlite::ffi::SQLITE_CONSTRAINT_CHECK as ERR_CHECK;

/// The real migrations up to v4, the same files `MIGRATIONS` embeds —
/// the v4 fixture is built by executing them by hand (the
/// `tests/schema_v2.rs` fixture posture: one transaction, then
/// `PRAGMA user_version = 4`, exactly what the runner's per-step
/// transaction leaves behind).
const V1_SQL: &str = include_str!("../migrations/0001_init.sql");
const V2_SQL: &str = include_str!("../migrations/0002_backup_records_pair_index.sql");
const V3_SQL: &str = include_str!("../migrations/0003_assignment_custom_text.sql");
const V4_SQL: &str = include_str!("../migrations/0004_assignment_extend.sql");

/// A canonical DB-002 timestamp literal (test data).
const TS: &str = "'2026-12-13T10:00:00.000Z'";

/// A second, distinct stamp so a column swap between the pairs cannot
/// pass the preservation comparison.
const TS2: &str = "'2026-12-12T09:30:00.000Z'";

/// The index migration 0005 adds (the repo's `ix_<table>_<purpose>`
/// convention).
const SYNC_RUN_INDEX: &str = "ix_backup_records_sync_run";

/// The exact statement `action_log::cleanup` runs for the runs half of
/// LOG-006 (crates/eunomia-store/src/action_log.rs), mirrored here for
/// `EXPLAIN QUERY PLAN` — the module keeps it private (the
/// `tests/schema_v2.rs` `LAST_CHECKED_SQL` mirror posture). The plan
/// test cross-checks the mirror against the production function on a
/// twin fixture below: a drift that changes which runs the statement
/// deletes fails that comparison.
const PRUNE_RUNS_SQL: &str = "DELETE FROM sync_runs
  WHERE id NOT IN (
      SELECT id FROM sync_runs ORDER BY started_at DESC, id DESC LIMIT ?1
  )";

/// A temporary directory removed when the guard is dropped, holding a
/// `db/` and a `db-backups/` (the app-side layout, D-027; the house
/// `tests/schema_v2.rs` pattern). The name is `{label}` + pid + clock
/// nanos + a per-process counter: the counter separates same-label
/// same-tick callers by construction — D-195's collision class closed
/// by T-375 — so the label is cosmetics, not a uniqueness contract.
struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn temp_data_dir(label: &str) -> (PathBuf, PathBuf, TempDir) {
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be past the epoch")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "eunomia-store-schema-v5-{label}-{}-{nanos}-{counter}",
        std::process::id(),
    ));
    let db = dir.join("db");
    let backup_dir = dir.join("db-backups");
    std::fs::create_dir_all(&db).expect("temp db directory should be creatable");
    std::fs::create_dir_all(&backup_dir).expect("temp backup directory should be creatable");
    (db, backup_dir, TempDir(dir))
}

/// Reads `PRAGMA user_version`.
fn user_version(conn: &Connection) -> i64 {
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .expect("user_version should be readable")
}

/// Builds an authentic version-4 database at `db_path`: the four real
/// migration files executed by hand plus `PRAGMA user_version = 4`,
/// inside one transaction — the state a v4 app leaves behind.
fn seed_v4_schema(db_path: &Path) {
    let conn = Connection::open(db_path).expect("the v4 database should open");
    conn.execute_batch("BEGIN")
        .expect("the fixture transaction should start");
    conn.execute_batch(V1_SQL).expect("v1 schema should apply");
    conn.execute_batch(V2_SQL).expect("v2 index should apply");
    conn.execute_batch(V3_SQL).expect("v3 rebuild should apply");
    conn.execute_batch(V4_SQL).expect("v4 rebuild should apply");
    conn.pragma_update(None, "user_version", 4)
        .expect("user_version should be settable");
    conn.execute_batch("COMMIT")
        .expect("the fixture transaction should commit");
    assert_eq!(user_version(&conn), 4, "the fixture must be at version 4");
}

/// The project ids of the v4 fixture.
const P1: &str = "p-00000000-0000-7000-8000-000000000001";
const P2: &str = "p-00000000-0000-7000-8000-000000000002";

/// The library ids of the v4 fixture: two instructions (one later
/// hidden) and one heading.
const I1: &str = "i-00000000-0000-7000-8000-000000000001";
const I2: &str = "i-00000000-0000-7000-8000-000000000002";
const I3: &str = "i-00000000-0000-7000-8000-000000000003";
const V1: &str = "v-00000000-0000-7000-8000-000000000001";
const V2: &str = "v-00000000-0000-7000-8000-000000000002";
const V3: &str = "v-00000000-0000-7000-8000-000000000003";

/// The run ids of the v4 fixture.
const RUN1: &str = "run-00000000-0000-7000-8000-000000000001";
const RUN2: &str = "run-00000000-0000-7000-8000-000000000002";
const RUN3: &str = "run-00000000-0000-7000-8000-000000000003";

/// Seeds v4 rows in every state the four invariant pairs distinguish —
/// active and archived projects, active and hidden items, active and
/// deleted variants, terminal and running runs, all three assignment
/// shapes, run links and NULL links in `backup_records` — so the
/// preservation comparison exercises every rebuilt column. Plain SQL
/// with literal values: the rows are data, and the assertions compare
/// against the same literals.
fn seed_v4_rows(conn: &Connection) {
    conn.execute_batch(&format!(
        "INSERT INTO projects (
             id, path, path_key, name, label, color, description, state,
             added_via, sort_order, scheme, base_name, last_synced_at,
             last_synced_hash, created_at, updated_at, archived_at
         ) VALUES (
             '{P1}', '/repos/alpha', '/repos/alpha', 'Alpha', 'A', '#3366cc',
             'alpha project', 'active', 'manual', 1, 'A', 'AGENTS.md', {TS},
             'hash-alpha', {TS}, {TS}, NULL
         ), (
             '{P2}', '/repos/beta', '/repos/beta', 'Beta', 'B', '#cc3366',
             'beta project', 'archived', 'scan', 2, 'B', 'CLAUDE.md', NULL,
             NULL, {TS}, {TS}, {TS2}
         );
         INSERT INTO library_items (
             id, kind, position, heading_level, title, state, created_at,
             updated_at, hidden_at
         ) VALUES (
             '{I1}', 'instruction', 1, NULL, 'One instruction', 'active', {TS}, {TS}, NULL
         ), (
             '{I2}', 'instruction', 2, NULL, 'Two instruction', 'hidden', {TS}, {TS}, {TS2}
         ), (
             '{I3}', 'heading', 3, 4, 'A heading', 'active', {TS}, {TS}, NULL
         );
         INSERT INTO instruction_variants (
             id, instruction_id, name, content, is_main, state, created_at,
             updated_at, deleted_at
         ) VALUES (
             '{V1}', '{I1}', 'Main', 'shared text', 1, 'active', {TS}, {TS}, NULL
         ), (
             '{V2}', '{I1}', 'Alt', 'alt text', 0, 'deleted', {TS}, {TS}, {TS2}
         ), (
             '{V3}', '{I2}', 'Main', 'other text', 1, 'active', {TS}, {TS}, NULL
         );
         INSERT INTO project_instructions (
             project_id, instruction_id, variant_id, custom_text, created_at, updated_at
         ) VALUES
             ('{P1}', '{I1}', '{V1}', NULL, {TS}, {TS}),
             ('{P2}', '{I1}', NULL, 'custom text', {TS}, {TS}),
             ('{P2}', '{I2}', '{V3}', 'supplement', {TS}, {TS});
         INSERT INTO sync_runs (
             id, started_at, finished_at, status
         ) VALUES
             ('{RUN1}', '2026-12-13T08:00:00.000Z', '2026-12-13T08:01:00.000Z', 'success'),
             ('{RUN2}', '2026-12-13T09:00:00.000Z', NULL, 'running'),
             ('{RUN3}', '2026-12-13T07:00:00.000Z', '2026-12-13T07:30:00.000Z', 'interrupted');
         INSERT INTO sync_run_projects (sync_run_id, project_id, status)
         VALUES ('{RUN1}', '{P1}', 'written'), ('{RUN3}', '{P2}', 'skipped');
         INSERT INTO backup_records (
             id, project_id, sync_run_id, source_path, backup_path,
             size_bytes, sha256, status, created_at
         ) VALUES
             ('r-00000000-0000-7000-8000-000000000001', '{P1}', '{RUN1}',
              '/repos/alpha/AGENTS.md', 'alpha/2026/12/one', 12,
              'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111',
              'ok', '2026-12-13T08:00:10.000Z'),
             ('r-00000000-0000-7000-8000-000000000002', '{P1}', '{RUN3}',
              '/repos/alpha/AGENTS.md', 'alpha/2026/12/two', 34,
              'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222',
              'pruned', '2026-12-13T07:00:10.000Z'),
             ('r-00000000-0000-7000-8000-000000000003', '{P2}', NULL,
              '/repos/beta/AGENTS.md', 'beta/2026/12/one', 56,
              'cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333',
              'ok', '2026-12-13T09:00:10.000Z');
         INSERT INTO settings (key, value, updated_at)
         VALUES ('ui.language', '\"en\"', {TS});
         INSERT INTO action_log (ts, level, visibility, action, result)
         VALUES ({TS}, 'info', 'user', 'project.added', 'ok');"
    ))
    .expect("the v4 rows should seed");
}

/// Builds the expected side of a [`table_rows`] comparison from
/// `&str` literals.
fn rows(expected: &[&[&str]]) -> Vec<Vec<String>> {
    expected
        .iter()
        .map(|row| row.iter().map(|cell| (*cell).to_owned()).collect())
        .collect()
}

/// Reads every column of every row of `table` as a flat text matrix —
/// the preservation comparison's raw material (NULLs as the literal
/// `NULL`, integers rendered, rows ordered by the table's id).
fn table_rows(conn: &Connection, table: &str, columns: &[&str], order: &str) -> Vec<Vec<String>> {
    let sql = format!(
        "SELECT {} FROM {} ORDER BY {}",
        columns.join(", "),
        table,
        order
    );
    let mut stmt = conn.prepare(&sql).expect("the read should prepare");
    let count = columns.len();
    let rows = stmt
        .query_map([], |row| {
            let mut out = Vec::with_capacity(count);
            for index in 0..count {
                let cell: String = match row.get_ref(index)? {
                    rusqlite::types::ValueRef::Null => "NULL".to_owned(),
                    rusqlite::types::ValueRef::Integer(i) => i.to_string(),
                    rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                    other => panic!("unexpected cell type in {table}: {other:?}"),
                };
                out.push(cell);
            }
            Ok(out)
        })
        .expect("the read should run");
    rows.map(|row| row.expect("every row should decode"))
        .collect()
}

#[test]
fn a_v4_database_with_rows_upgrades_to_v5_and_preserves_them() {
    let (db, backup_dir, _guard) = temp_data_dir("upgrade");
    let db_path = db.join("eunomiasync.sqlite3");
    seed_v4_schema(&db_path);
    {
        let conn = Connection::open(&db_path).unwrap();
        seed_v4_rows(&conn);
    }

    // The production upgrade shape: `open_db` (the DB-001 pragma set
    // — foreign keys ON), then `run_migrations` (DB-004).
    let mut conn = open_db(&db_path).expect("the v4 database should open");
    run_migrations(&mut conn, &backup_dir).expect("the v4→v5 upgrade should apply cleanly");

    assert_eq!(
        user_version(&conn),
        5,
        "the upgraded database is at v5 (the state floors, T-622)"
    );

    // Every row of every rebuilt table survives byte-for-byte, all
    // columns — a rebuild that swapped a stamp, dropped a status or
    // moved a link fails here.
    assert_eq!(
        table_rows(
            &conn,
            "projects",
            &[
                "id",
                "path",
                "path_key",
                "name",
                "label",
                "color",
                "description",
                "state",
                "added_via",
                "sort_order",
                "scheme",
                "base_name",
                "last_synced_at",
                "last_synced_hash",
                "created_at",
                "updated_at",
                "archived_at"
            ],
            "id"
        ),
        rows(&[
            &[
                P1,
                "/repos/alpha",
                "/repos/alpha",
                "Alpha",
                "A",
                "#3366cc",
                "alpha project",
                "active",
                "manual",
                "1",
                "A",
                "AGENTS.md",
                "2026-12-13T10:00:00.000Z",
                "hash-alpha",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "NULL",
            ],
            &[
                P2,
                "/repos/beta",
                "/repos/beta",
                "Beta",
                "B",
                "#cc3366",
                "beta project",
                "archived",
                "scan",
                "2",
                "B",
                "CLAUDE.md",
                "NULL",
                "NULL",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "2026-12-12T09:30:00.000Z",
            ],
        ]),
        "both projects survive with every column verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "library_items",
            &[
                "id",
                "kind",
                "position",
                "heading_level",
                "title",
                "state",
                "created_at",
                "updated_at",
                "hidden_at"
            ],
            "id"
        ),
        rows(&[
            &[
                I1,
                "instruction",
                "1",
                "NULL",
                "One instruction",
                "active",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "NULL"
            ],
            &[
                I2,
                "instruction",
                "2",
                "NULL",
                "Two instruction",
                "hidden",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "2026-12-12T09:30:00.000Z"
            ],
            &[
                I3,
                "heading",
                "3",
                "4",
                "A heading",
                "active",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "NULL"
            ],
        ]),
        "all three items survive with every column verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "instruction_variants",
            &[
                "id",
                "instruction_id",
                "name",
                "content",
                "is_main",
                "state",
                "created_at",
                "updated_at",
                "deleted_at"
            ],
            "id"
        ),
        rows(&[
            &[
                V1,
                I1,
                "Main",
                "shared text",
                "1",
                "active",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "NULL"
            ],
            &[
                V2,
                I1,
                "Alt",
                "alt text",
                "0",
                "deleted",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "2026-12-12T09:30:00.000Z"
            ],
            &[
                V3,
                I2,
                "Main",
                "other text",
                "1",
                "active",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z",
                "NULL"
            ],
        ]),
        "all three variants survive with every column verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "sync_runs",
            &[
                "id",
                "started_at",
                "finished_at",
                "status",
                "projects_total",
                "projects_written",
                "projects_unchanged",
                "projects_skipped",
                "projects_failed",
                "error_code",
                "details"
            ],
            "id"
        ),
        rows(&[
            &[
                RUN1,
                "2026-12-13T08:00:00.000Z",
                "2026-12-13T08:01:00.000Z",
                "success",
                "0",
                "0",
                "0",
                "0",
                "0",
                "NULL",
                "NULL"
            ],
            &[
                RUN2,
                "2026-12-13T09:00:00.000Z",
                "NULL",
                "running",
                "0",
                "0",
                "0",
                "0",
                "0",
                "NULL",
                "NULL"
            ],
            &[
                RUN3,
                "2026-12-13T07:00:00.000Z",
                "2026-12-13T07:30:00.000Z",
                "interrupted",
                "0",
                "0",
                "0",
                "0",
                "0",
                "NULL",
                "NULL"
            ],
        ]),
        "all three runs survive with every column verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "project_instructions",
            &[
                "project_id",
                "instruction_id",
                "variant_id",
                "custom_text",
                "created_at",
                "updated_at"
            ],
            "project_id, instruction_id"
        ),
        rows(&[
            &[
                P1,
                I1,
                V1,
                "NULL",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z"
            ],
            &[
                P2,
                I1,
                "NULL",
                "custom text",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z"
            ],
            &[
                P2,
                I2,
                V3,
                "supplement",
                "2026-12-13T10:00:00.000Z",
                "2026-12-13T10:00:00.000Z"
            ],
        ]),
        "all three assignment shapes survive verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "sync_run_projects",
            &[
                "sync_run_id",
                "project_id",
                "status",
                "target_path",
                "build_hash",
                "error_code",
                "error_message"
            ],
            "sync_run_id, project_id"
        ),
        rows(&[
            &[RUN1, P1, "written", "NULL", "NULL", "NULL", "NULL"],
            &[RUN3, P2, "skipped", "NULL", "NULL", "NULL", "NULL"],
        ]),
        "the outcome rows survive verbatim"
    );
    assert_eq!(
        table_rows(
            &conn,
            "backup_records",
            &[
                "id",
                "project_id",
                "sync_run_id",
                "source_path",
                "backup_path",
                "size_bytes",
                "sha256",
                "status",
                "created_at"
            ],
            "id"
        ),
        rows(&[
            &[
                "r-00000000-0000-7000-8000-000000000001",
                P1,
                RUN1,
                "/repos/alpha/AGENTS.md",
                "alpha/2026/12/one",
                "12",
                "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111",
                "ok",
                "2026-12-13T08:00:10.000Z"
            ],
            &[
                "r-00000000-0000-7000-8000-000000000002",
                P1,
                RUN3,
                "/repos/alpha/AGENTS.md",
                "alpha/2026/12/two",
                "34",
                "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222",
                "pruned",
                "2026-12-13T07:00:10.000Z"
            ],
            &[
                "r-00000000-0000-7000-8000-000000000003",
                P2,
                "NULL",
                "/repos/beta/AGENTS.md",
                "beta/2026/12/one",
                "56",
                "cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333cccc3333",
                "ok",
                "2026-12-13T09:00:10.000Z"
            ],
        ]),
        "all three backup records survive with every column verbatim"
    );
    let settings: i64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))
        .expect("settings count reads");
    assert_eq!(settings, 1, "the untouched settings row survives");
    let log: i64 = conn
        .query_row("SELECT COUNT(*) FROM action_log", [], |row| row.get(0))
        .expect("action_log count reads");
    assert_eq!(log, 1, "the untouched action_log row survives");

    // The rebuild's foreign-key half: no violation survives, every
    // index name is back on its table, and no `_v4` debris remains.
    let foreign_key_violations = conn
        .prepare("PRAGMA foreign_key_check")
        .expect("foreign-key check prepares")
        .query_map([], |row| row.get::<_, String>(0))
        .expect("foreign-key check runs")
        .collect::<Result<Vec<_>, _>>()
        .expect("foreign-key check rows decode");
    assert!(
        foreign_key_violations.is_empty(),
        "no FK violation survives"
    );

    let mut indexes: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index'
             AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .expect("index query prepares")
        .query_map([], |row| row.get::<_, String>(0))
        .expect("index query runs")
        .collect::<Result<Vec<_>, _>>()
        .expect("index rows decode");
    indexes.sort();
    assert_eq!(
        indexes,
        vec![
            "ix_backup_records_pair_lookup".to_owned(),
            SYNC_RUN_INDEX.to_owned(),
            "ix_items_position".to_owned(),
            "ix_log_ts".to_owned(),
            "ix_project_instructions_instruction_id".to_owned(),
            "ix_project_instructions_variant_id".to_owned(),
            "ux_variant_main".to_owned(),
            "ux_variant_name".to_owned(),
        ],
        "every index name is back, including the new sync-run index"
    );
    let debris: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name LIKE '%\\_v4' ESCAPE '\\'",
            [],
            |row| row.get(0),
        )
        .expect("debris count reads");
    assert_eq!(debris, 0, "no renamed old table or index survives");
}

/// Asserts that `result` failed with a CHECK violation.
fn expect_check_violation(result: rusqlite::Result<usize>, label: &str) {
    let err = match result {
        Ok(count) => {
            panic!("{label}: expected a CHECK violation, but the statement succeeded ({count} row)")
        }
        Err(err) => err,
    };
    let code = match &err {
        rusqlite::Error::SqliteFailure(failure, _) => Some(failure.extended_code),
        _ => None,
    };
    assert_eq!(
        code,
        Some(ERR_CHECK),
        "{label}: expected SQLITE_CONSTRAINT_CHECK, got {code:?} from {err:?}"
    );
}

#[test]
fn v5_refuses_each_half_of_the_four_invariant_pairs_and_the_sort_order_floor() {
    let (db, _backup_dir, _guard) = temp_data_dir("floors");
    let db_path = db.join("eunomiasync.sqlite3");
    let mut conn = open_db(&db_path).expect("a fresh database should open");
    run_migrations(&mut conn, Path::new("unused-backup-dir"))
        .expect("a fresh bootstrap should apply every migration");
    seed_v4_rows(&conn);

    // Each half of each pair: the state without the stamp, and the
    // stamp without the state. Every refusal is a CHECK violation
    // (the extended code, not "some error"), and the row keeps its
    // original values — a failed statement changes nothing.
    expect_check_violation(
        conn.execute(
            &format!("UPDATE projects SET state = 'archived' WHERE id = '{P1}'"),
            [],
        ),
        "archived state without a stamp",
    );
    expect_check_violation(
        conn.execute(
            &format!(
                "UPDATE projects SET archived_at = '2026-12-13T11:00:00.000Z' \
                 WHERE id = '{P1}'"
            ),
            [],
        ),
        "archived stamp without the state",
    );
    expect_check_violation(
        conn.execute(
            &format!("UPDATE library_items SET state = 'hidden' WHERE id = '{I1}'"),
            [],
        ),
        "hidden state without a stamp",
    );
    expect_check_violation(
        conn.execute(
            &format!(
                "UPDATE library_items SET hidden_at = '2026-12-13T11:00:00.000Z' \
                 WHERE id = '{I1}'"
            ),
            [],
        ),
        "hidden stamp without the state",
    );
    expect_check_violation(
        conn.execute(
            &format!("UPDATE instruction_variants SET state = 'deleted' WHERE id = '{V1}'"),
            [],
        ),
        "deleted state without a stamp",
    );
    expect_check_violation(
        conn.execute(
            &format!(
                "UPDATE instruction_variants SET \
                 deleted_at = '2026-12-13T11:00:00.000Z' WHERE id = '{V1}'"
            ),
            [],
        ),
        "deleted stamp without the state",
    );
    expect_check_violation(
        conn.execute(
            &format!(
                "UPDATE sync_runs SET finished_at = '2026-12-13T11:00:00.000Z' \
                 WHERE id = '{RUN2}'"
            ),
            [],
        ),
        "a finished stamp on a running run",
    );
    expect_check_violation(
        conn.execute(
            &format!("UPDATE sync_runs SET finished_at = NULL WHERE id = '{RUN1}'"),
            [],
        ),
        "a cleared stamp on a terminal run",
    );

    // The sort_order floor: zero and negative, on the update path and
    // on the insert path (the `position >= 1` twin, DB-005).
    expect_check_violation(
        conn.execute(
            &format!("UPDATE projects SET sort_order = 0 WHERE id = '{P1}'"),
            [],
        ),
        "sort_order zero on update",
    );
    expect_check_violation(
        conn.execute(
            &format!("UPDATE projects SET sort_order = -3 WHERE id = '{P1}'"),
            [],
        ),
        "negative sort_order on update",
    );
    expect_check_violation(
        conn.execute(
            "INSERT INTO projects (
                 id, path, path_key, name, label, color, state, added_via,
                 sort_order, scheme, base_name, created_at, updated_at
             ) VALUES (
                 'p-00000000-0000-7000-8000-000000000003', '/repos/gamma',
                 '/repos/gamma', 'Gamma', 'G', '#33cc66', 'active', 'manual',
                 0, 'A', 'AGENTS.md', '2026-12-13T10:00:00.000Z',
                 '2026-12-13T10:00:00.000Z'
             )",
            [],
        ),
        "sort_order zero on insert",
    );

    // The refusals changed nothing: every probed row still reads its
    // seeded values.
    let (state, archived_at, sort_order): (String, Option<String>, i64) = conn
        .query_row(
            &format!("SELECT state, archived_at, sort_order FROM projects WHERE id = '{P1}'"),
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("the untouched project reads");
    assert_eq!(
        (state.as_str(), archived_at.as_deref(), sort_order),
        ("active", None, 1),
        "the refused updates leave the row as seeded"
    );
    let (status, finished_at): (String, Option<String>) = conn
        .query_row(
            &format!("SELECT status, finished_at FROM sync_runs WHERE id = '{RUN2}'"),
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the untouched run reads");
    assert_eq!(
        (status.as_str(), finished_at.as_deref()),
        ("running", None),
        "the refused run updates leave the row as seeded"
    );
    let projects: i64 = conn
        .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))
        .expect("project count reads");
    assert_eq!(projects, 2, "the refused insert leaves no row");

    // The legal transitions the service code performs still write:
    // stamp with the state, clear with the state (both directions).
    conn.execute(
        &format!(
            "UPDATE projects SET state = 'archived', \
             archived_at = '2026-12-13T12:00:00.000Z', \
             updated_at = '2026-12-13T12:00:00.000Z' WHERE id = '{P1}'"
        ),
        [],
    )
    .expect("archiving (state with stamp) still writes");
    conn.execute(
        &format!(
            "UPDATE projects SET state = 'active', archived_at = NULL, \
             updated_at = '2026-12-13T12:01:00.000Z' WHERE id = '{P1}'"
        ),
        [],
    )
    .expect("restoring (state with cleared stamp) still writes");
    conn.execute(
        &format!(
            "UPDATE sync_runs SET status = 'success', \
             finished_at = '2026-12-13T12:02:00.000Z' WHERE id = '{RUN2}'"
        ),
        [],
    )
    .expect("finishing a running run (terminal with stamp) still writes");
    conn.execute(
        &format!(
            "UPDATE library_items SET state = 'hidden', \
             hidden_at = '2026-12-13T12:03:00.000Z' WHERE id = '{I1}'"
        ),
        [],
    )
    .expect("hiding an instruction (state with stamp) still writes");
    conn.execute(
        &format!(
            "UPDATE instruction_variants SET state = 'deleted', \
             deleted_at = '2026-12-13T12:04:00.000Z' WHERE id = '{V1}'"
        ),
        [],
    )
    .expect("deleting a variant (state with stamp) still writes");
}

/// The full plan detail lines of `sql` on `conn`.
fn plan_lines(conn: &Connection, sql: &str, params: &[&dyn rusqlite::ToSql]) -> Vec<String> {
    let mut stmt = conn
        .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
        .expect("the plan statement should prepare");
    let rows = stmt
        .query_map(params, |row| row.get::<_, String>(3))
        .expect("plan rows should be readable");
    rows.map(|row| row.expect("every plan row should decode"))
        .collect()
}

/// The card's acceptance criterion: the prune delete path searches
/// `backup_records` through the sync-run index. `EXPLAIN QUERY PLAN`
/// of a DELETE shows the FK action's child scan inline (the action is
/// compiled into the DELETE's program, `fkActionTrigger`); without the
/// index that arm reads `SCAN backup_records` — the audit's finding —
/// and with it `SEARCH … USING COVERING INDEX`. The connection must be
/// `open_db`'s: FK actions appear in the plan only with
/// `foreign_keys=ON` (D-030).
#[test]
fn the_log_006_prune_delete_path_uses_the_sync_run_index() {
    let (db, _backup_dir, _guard) = temp_data_dir("plan");
    let db_path = db.join("eunomiasync.sqlite3");
    let mut conn = open_db(&db_path).expect("a fresh database should open");
    run_migrations(&mut conn, Path::new("unused-backup-dir")).unwrap();
    seed_v4_rows(&conn);

    let plan = plan_lines(&conn, PRUNE_RUNS_SQL, &[&SYNC_RUNS_KEPT]).join("; ");
    assert!(
        plan.contains(&format!(
            "SEARCH backup_records USING COVERING INDEX {SYNC_RUN_INDEX}"
        )),
        "the SET NULL arm must search the sync-run index, got: {plan}"
    );
    assert!(
        !plan.contains("SCAN backup_records"),
        "no arm may scan backup_records anymore, got: {plan}"
    );
}

/// The plan test's mirror cross-check: the mirrored statement and the
/// production `cleanup` must prune the same runs on twin fixtures. A
/// drift that changes which runs the statement deletes — the LIMIT,
/// the ordering source, the filter — fails here; the `, id DESC`
/// tiebreaker is NOT observable on this fixture (every `started_at`
/// is distinct), so a drift that only drops or keeps the tiebreaker
/// passes — the mirror's residual, the same class the `schema_v2.rs`
/// mirror documents. The fixture holds 502 runs — two beyond
/// `SYNC_RUNS_KEPT` — with ids ordered OPPOSITE to `started_at`, so
/// the ordering columns (not the id order alone) decide who survives;
/// the oldest run owns a backup record, whose survival with a NULL
/// link pins the SET NULL effect the plan's index serves.
#[test]
fn the_prune_mirror_agrees_with_the_production_cleanup() {
    for label in ["production", "mirror"] {
        let (db, _backup_dir, _guard) = temp_data_dir(label);
        let db_path = db.join("eunomiasync.sqlite3");
        let mut conn = open_db(&db_path).expect("a fresh database should open");
        run_migrations(&mut conn, Path::new("unused-backup-dir")).unwrap();
        seed_v4_rows(&conn);
        conn.execute(
            "DELETE FROM backup_records WHERE id != 'r-00000000-0000-7000-8000-000000000001'",
            [],
        )
        .expect("the extra backup rows remove");
        conn.execute("DELETE FROM sync_run_projects", [])
            .expect("the outcome rows remove");
        conn.execute("DELETE FROM sync_runs", [])
            .expect("the seeded runs remove");
        // 502 runs: started_at ascending with n, ids DESCENDING from
        // 501 — time order and id order disagree, so the ordering
        // columns, not the id order, decide who survives.
        conn.execute_batch(&format!(
            "INSERT INTO sync_runs (id, started_at, finished_at, status) VALUES {}",
            (0..502)
                .map(|n| {
                    let hour = n / 21;
                    let stamp = format!("2026-01-01T{:02}:{:02}:00.000Z", hour, (n % 21) * 2);
                    format!(
                        "('{:010}', '{stamp}', '2026-01-01T23:00:00.000Z', 'success')",
                        501 - n
                    )
                })
                .collect::<Vec<_>>()
                .join(", ")
        ))
        .expect("the 502 runs seed");
        // The oldest run (started_at first, the largest id 501) owns
        // the surviving backup record.
        conn.execute(
            "UPDATE backup_records SET sync_run_id = '0000000501' \
             WHERE id = 'r-00000000-0000-7000-8000-000000000001'",
            [],
        )
        .expect("the backup link repoints");

        if label == "production" {
            let now =
                Timestamp::from_millisecond(1_800_000_000_000).expect("a fixed instant must parse");
            let _tx = conn
                .unchecked_transaction()
                .expect("the caller transaction starts");
            let counts = cleanup(
                &conn,
                &LogLimits {
                    max_entries: 100_000,
                    max_days: 3650,
                },
                now,
            )
            .expect("the production cleanup runs");
            assert_eq!(counts.sync_runs, 2, "the two oldest runs go");
            let _ = _tx.commit();
        } else {
            conn.execute(PRUNE_RUNS_SQL, [SYNC_RUNS_KEPT])
                .expect("the mirrored prune runs");
        }

        let runs: i64 = conn
            .query_row("SELECT COUNT(*) FROM sync_runs", [], |row| row.get(0))
            .expect("run count reads");
        assert_eq!(runs, SYNC_RUNS_KEPT, "{label}: the kept window is exact");
        let oldest_survivor: String = conn
            .query_row(
                "SELECT id FROM sync_runs ORDER BY started_at, id LIMIT 1",
                [],
                |row| row.get(0),
            )
            .expect("the oldest survivor reads");
        assert_eq!(
            oldest_survivor, "0000000499",
            "{label}: time order, not id order, decides the survivor"
        );
        let (backups, null_links): (i64, i64) = conn
            .query_row(
                "SELECT COUNT(*),
                        COUNT(*) FILTER (WHERE sync_run_id IS NULL)
                 FROM backup_records",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("backup counts read");
        assert_eq!(
            (backups, null_links),
            (1, 1),
            "{label}: the deleted run's backup survives with a NULL link"
        );
    }
}

#[test]
fn a_v4_database_with_a_corrupt_invariant_row_refuses_the_v5_upgrade() {
    let (db, backup_dir, _guard) = temp_data_dir("corrupt");
    let db_path = db.join("eunomiasync.sqlite3");
    seed_v4_schema(&db_path);
    {
        let conn = Connection::open(&db_path).unwrap();
        seed_v4_rows(&conn);
        // v4 has no pair floor, so the corrupt shape writes fine: an
        // archived project with a NULL stamp.
        conn.execute(
            &format!("UPDATE projects SET state = 'archived' WHERE id = '{P1}'"),
            [],
        )
        .expect("the corrupt row writes under v4");
    }

    let mut conn = open_db(&db_path).expect("the corrupt v4 database should open");
    let error =
        run_migrations(&mut conn, &backup_dir).expect_err("a corrupt row must refuse the upgrade");

    // The refusal is a migration failure whose backup points at the
    // preserved v4 state (UPD-004): the failed step's transaction
    // rolled back, and the database stays at v4 with its rows intact.
    let backup = match &error {
        StorageError::Migration { backup, .. } => backup.clone(),
        other => panic!("expected a migration failure, got {other:?}"),
    };
    let backup = backup.expect("the refused step must carry its pre-migration copy");
    let name = backup
        .file_name()
        .and_then(|name| name.to_str())
        .expect("the copy name should be UTF-8");
    assert!(
        name.starts_with("pre-migration-v4-") && name.ends_with(".sqlite3"),
        "the copy names the v4 state: {name}"
    );
    let copy = Connection::open(&backup).expect("the pre-migration copy opens");
    assert_eq!(user_version(&copy), 4, "the copy is the version-4 state");
    let corrupt: i64 = copy
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE state = 'archived' AND archived_at IS NULL",
            [],
            |row| row.get(0),
        )
        .expect("the corrupt row count reads");
    assert_eq!(corrupt, 1, "the copy preserves the corrupt row verbatim");

    assert_eq!(user_version(&conn), 4, "the live database stays at v4");
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))
        .expect("the live project count reads");
    assert_eq!(rows, 2, "the live rows are intact after the rollback");
    let corrupt: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE state = 'archived' AND archived_at IS NULL",
            [],
            |row| row.get(0),
        )
        .expect("the live corrupt row count reads");
    assert_eq!(corrupt, 1, "the corrupt row is exactly as it was");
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
    let (_db_a, _backups_a, guard_a) = temp_data_dir("pin");
    let (_db_b, _backups_b, guard_b) = temp_data_dir("pin");
    let first = &guard_a.0;
    let second = &guard_b.0;
    assert_ne!(first, second, "same-label calls must not collide");
    let mut counters = Vec::new();
    for dir in [first, second] {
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
}
