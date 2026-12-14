// Integration tests compile as their own crates, so the lib target's
// `#![forbid(unsafe_code)]` never reaches this root; the crate's
// unsafe-free guarantee extends here (DECISIONS.md D-555; T-653).
#![forbid(unsafe_code)]

//! Behavior tests for the §6.3 invariant sweeps (task T-698, D-643).
//!
//! Each read function is driven against a real migrated database
//! (`open_db` + `run_migrations`, the production pragma set) seeded
//! through the repositories' public API and planted through raw SQL
//! where a schema floor or a service rule stands in the way — the
//! same plant-and-verify world the shell's `db_verify_tests.rs` drives.
//! The assertions are the row sets the read functions must return:
//! columns, join arms, predicates and deterministic order; legal
//! neighbor rows sit in the fixtures beside the plants, and the shell
//! suite pins the whole clean world end to end.

use std::error::Error;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use eunomia_store::invariants::{
    ActiveVariantCounts, AssignmentVariantLink, CustomTextMarkerCandidate, DuplicatedPathKeyRow,
    InvariantsError, OrderedPosition, ProjectArchiveMismatch, VariantMarkerCandidate,
    db_010_active_variant_counts, db_011_ordered_positions, db_012_assignment_variant_links,
    db_014_project_archive_mismatches, db_015_duplicated_path_keys,
    db_016_custom_marker_candidates, db_016_variant_marker_candidates,
};
use eunomia_store::library::{self, CustomMode, NewAssignment, NewLibraryItem, NewVariant};
use eunomia_store::projects::{self, AddedVia, NewProject};
use eunomia_store::settings::{BaseName, ExtraFile, Position, Scheme};
use eunomia_store::storage::{open_db, run_migrations};
use rusqlite::{Connection, Transaction};

/// A temporary database directory removed when the guard is dropped —
/// the same teardown every sibling suite does explicitly, made
/// impossible to forget at a call site. Best-effort: a directory that
/// cannot be removed is left behind rather than failing a green test.
struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Creates a unique temporary directory holding a migrated database
/// and returns the connection plus the guard (the `tests/library.rs`
/// pattern).
fn invariants_db(label: &str) -> (Connection, TempDir) {
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be past the epoch")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "eunomia-store-invariants-{label}-{}-{nanos}-{counter}",
        std::process::id(),
    ));
    std::fs::create_dir_all(dir.join("db")).expect("temp db directory should be creatable");
    let mut conn =
        open_db(&dir.join("db").join("eunomiasync.sqlite3")).expect("open_db should succeed");
    run_migrations(&mut conn, Path::new("unused-backup-dir"))
        .expect("migrations should apply to a fresh database");
    (conn, TempDir(dir))
}

/// The database file path inside a fixture directory.
fn db_path(dir: &TempDir) -> PathBuf {
    dir.0.join("db").join("eunomiasync.sqlite3")
}

/// Runs a seed closure in one committed transaction, mirroring the
/// caller-transaction contract the production callers hold.
fn with_tx<T>(conn: &Connection, seed: impl FnOnce(&Transaction<'_>) -> T) -> T {
    let transaction = conn.unchecked_transaction().expect("BEGIN should succeed");
    let outcome = seed(&transaction);
    transaction.commit().expect("COMMIT should succeed");
    outcome
}

/// Runs a read closure inside one transaction, the `db_verify` caller
/// shape.
fn read_in_tx<T>(conn: &Connection, read: impl FnOnce(&Transaction<'_>) -> T) -> T {
    let transaction = conn.unchecked_transaction().expect("BEGIN should succeed");
    read(&transaction)
}

fn seed_project(conn: &Connection, n: usize) -> String {
    let path = format!("/repos/repo-{n}");
    let name = format!("Project {n}");
    let label = format!("P{n}");
    projects::create(
        conn,
        &NewProject {
            path: &path,
            path_key: &path,
            name: &name,
            label: &label,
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
    .expect("seeding a project must work")
    .id
}

fn seed_instruction(conn: &Connection, n: usize) -> (library::LibraryItem, library::Variant) {
    let item = library::create_item(
        conn,
        &NewLibraryItem::Instruction {
            title: &format!("Instruction {n}"),
        },
    )
    .expect("seeding an instruction must work");
    let main = library::create_variant(
        conn,
        &NewVariant {
            instruction_id: &item.id,
            name: "Main",
            content: &format!("main content {n}"),
            is_main: true,
        },
    )
    .expect("seeding the main variant must work");
    (item, main)
}

fn seed_variant(
    conn: &Connection,
    instruction_id: &str,
    name: &str,
    content: &str,
) -> library::Variant {
    library::create_variant(
        conn,
        &NewVariant {
            instruction_id,
            name,
            content,
            is_main: false,
        },
    )
    .expect("seeding a variant must work")
}

fn seed_assignment(conn: &Connection, project_id: &str, instruction_id: &str, variant_id: &str) {
    library::assign(
        conn,
        &NewAssignment {
            project_id,
            instruction_id,
            variant_id,
        },
    )
    .expect("seeding an assignment must work");
}

fn seed_heading(conn: &Connection, level: u8) -> library::LibraryItem {
    library::create_item(
        conn,
        &NewLibraryItem::Heading {
            title: "Section",
            level,
        },
    )
    .expect("seeding a heading must work")
}

/// Plants one statement over the main connection.
fn plant(conn: &Connection, sql: &str, params: &[&str]) {
    let owned: Vec<String> = params.iter().map(|value| (*value).to_owned()).collect();
    conn.execute(sql, rusqlite::params_from_iter(owned))
        .expect("planting the violation must work");
}

/// Plants one statement through a raw second connection to the same
/// database file, with the given pragma turned on (foreign keys off for
/// dangling references, check constraints off for the DB-014 pair).
fn plant_raw(dir: &TempDir, pragma: &str, sql: &str, params: &[&str]) {
    let connection =
        Connection::open(db_path(dir)).expect("opening the raw side connection must work");
    connection
        .execute_batch(pragma)
        .expect("setting the raw connection's pragma must work");
    let owned: Vec<String> = params.iter().map(|value| (*value).to_owned()).collect();
    connection
        .execute(sql, rusqlite::params_from_iter(owned))
        .expect("planting through the raw side connection must work");
}

// ---------------------------------------------------------------------------
// DB-010: active instruction variant counts
// ---------------------------------------------------------------------------

#[test]
fn db_010_counts_active_and_active_main_variants_per_active_instruction() {
    let (conn, _dir) = invariants_db("db010");
    let bare = with_tx(&conn, |tx| {
        library::create_item(
            tx,
            &NewLibraryItem::Instruction {
                title: "Bare instruction",
            },
        )
        .expect("seeding a bare instruction must work")
        .id
    });
    let (two_active, main) = with_tx(&conn, |tx| seed_instruction(tx, 1));
    let extra = with_tx(&conn, |tx| {
        seed_variant(tx, &two_active.id, "Extra", "extra content")
    });
    plant(
        &conn,
        "UPDATE instruction_variants SET is_main = 0 WHERE id = ?1",
        &[&main.id],
    );
    let (hidden, hidden_main) = with_tx(&conn, |tx| seed_instruction(tx, 2));
    with_tx(&conn, |tx| {
        library::hide_item(tx, &hidden.id).expect("hiding the instruction must work");
    });
    let _ = (extra, hidden_main);

    let rows = read_in_tx(&conn, |tx| {
        db_010_active_variant_counts(tx).expect("the DB-010 read must work")
    });

    let mut expected = vec![
        ActiveVariantCounts {
            instruction_id: bare,
            active: 0,
            active_main: 0,
        },
        ActiveVariantCounts {
            instruction_id: two_active.id,
            active: 2,
            active_main: 0,
        },
    ];
    expected.sort_by(|left, right| left.instruction_id.cmp(&right.instruction_id));
    assert_eq!(rows, expected);
}

// ---------------------------------------------------------------------------
// DB-011: ordered library positions
// ---------------------------------------------------------------------------

#[test]
fn db_011_returns_every_library_row_in_position_then_id_order() {
    let (conn, _dir) = invariants_db("db011");
    let (first, _) = with_tx(&conn, |tx| seed_instruction(tx, 1));
    let (second, _) = with_tx(&conn, |tx| seed_instruction(tx, 2));
    let heading = with_tx(&conn, |tx| seed_heading(tx, 2));
    plant(
        &conn,
        "UPDATE library_items SET position = 5 WHERE id = ?1",
        &[&heading.id],
    );

    let rows = read_in_tx(&conn, |tx| {
        db_011_ordered_positions(tx).expect("the DB-011 read must work")
    });

    assert_eq!(
        rows,
        vec![
            OrderedPosition {
                id: first.id,
                kind: "instruction".to_owned(),
                position: 1,
            },
            OrderedPosition {
                id: second.id,
                kind: "instruction".to_owned(),
                position: 2,
            },
            OrderedPosition {
                id: heading.id,
                kind: "heading".to_owned(),
                position: 5,
            },
        ]
    );
}

// ---------------------------------------------------------------------------
// DB-012: assignment variant links
// ---------------------------------------------------------------------------

#[test]
fn db_012_joins_every_variant_referencing_assignment_to_its_variant_row() {
    let (conn, dir) = invariants_db("db012");
    let project = with_tx(&conn, |tx| seed_project(tx, 1));
    let (deleted_target, _) = with_tx(&conn, |tx| seed_instruction(tx, 1));
    let deleted_extra = with_tx(&conn, |tx| {
        seed_variant(tx, &deleted_target.id, "Extra", "extra content")
    });
    with_tx(&conn, |tx| {
        seed_assignment(tx, &project, &deleted_target.id, &deleted_extra.id)
    });
    let (missing_target, _) = with_tx(&conn, |tx| seed_instruction(tx, 2));
    let missing_extra = with_tx(&conn, |tx| {
        seed_variant(tx, &missing_target.id, "Extra", "extra content")
    });
    with_tx(&conn, |tx| {
        seed_assignment(tx, &project, &missing_target.id, &missing_extra.id)
    });
    let (foreign_target, _) = with_tx(&conn, |tx| seed_instruction(tx, 3));
    let foreign_extra = with_tx(&conn, |tx| {
        seed_variant(tx, &foreign_target.id, "Extra", "extra content")
    });
    with_tx(&conn, |tx| {
        seed_assignment(tx, &project, &foreign_target.id, &foreign_extra.id)
    });
    let (other_instruction, other_main) = with_tx(&conn, |tx| seed_instruction(tx, 4));
    // A healthy variant-referencing assignment (included) and a custom
    // cell without a variant reference (excluded by the predicate).
    let (healthy, healthy_main) = with_tx(&conn, |tx| seed_instruction(tx, 5));
    with_tx(&conn, |tx| {
        seed_assignment(tx, &project, &healthy.id, &healthy_main.id)
    });
    let (custom, _) = with_tx(&conn, |tx| seed_instruction(tx, 6));
    with_tx(&conn, |tx| {
        library::set_custom(
            tx,
            &project,
            &custom.id,
            Some("custom text"),
            CustomMode::Replace,
        )
        .expect("seeding custom text must work");
    });

    plant(
        &conn,
        "UPDATE instruction_variants SET state = 'deleted', deleted_at = '2026-11-27T00:00:00.000Z' WHERE id = ?1",
        &[&deleted_extra.id],
    );
    plant_raw(
        &dir,
        "PRAGMA foreign_keys = OFF;",
        "UPDATE project_instructions SET variant_id = 'ghost-variant' \
          WHERE project_id = ?1 AND instruction_id = ?2",
        &[project.as_str(), missing_target.id.as_str()],
    );
    plant_raw(
        &dir,
        "PRAGMA foreign_keys = OFF;",
        "UPDATE project_instructions SET variant_id = ?3 \
          WHERE project_id = ?1 AND instruction_id = ?2",
        &[
            project.as_str(),
            foreign_target.id.as_str(),
            other_main.id.as_str(),
        ],
    );

    let rows = read_in_tx(&conn, |tx| {
        db_012_assignment_variant_links(tx).expect("the DB-012 read must work")
    });

    let mut expected = vec![
        AssignmentVariantLink {
            project_id: project.clone(),
            instruction_id: deleted_target.id.clone(),
            variant_id: deleted_extra.id.clone(),
            variant_owner: Some(deleted_target.id.clone()),
            variant_state: Some("deleted".to_owned()),
        },
        AssignmentVariantLink {
            project_id: project.clone(),
            instruction_id: missing_target.id.clone(),
            variant_id: "ghost-variant".to_owned(),
            variant_owner: None,
            variant_state: None,
        },
        AssignmentVariantLink {
            project_id: project.clone(),
            instruction_id: foreign_target.id.clone(),
            variant_id: other_main.id.clone(),
            variant_owner: Some(other_instruction.id.clone()),
            variant_state: Some("active".to_owned()),
        },
        AssignmentVariantLink {
            project_id: project.clone(),
            instruction_id: healthy.id.clone(),
            variant_id: healthy_main.id.clone(),
            variant_owner: Some(healthy.id.clone()),
            variant_state: Some("active".to_owned()),
        },
    ];
    expected.sort_by(|left, right| {
        (left.project_id.as_str(), left.instruction_id.as_str())
            .cmp(&(right.project_id.as_str(), right.instruction_id.as_str()))
    });
    assert_eq!(rows, expected);
}

// ---------------------------------------------------------------------------
// DB-014: project state and archived_at mismatches
// ---------------------------------------------------------------------------

#[test]
fn db_014_returns_both_archive_state_mismatch_directions() {
    let (conn, dir) = invariants_db("db014");
    let active = with_tx(&conn, |tx| seed_project(tx, 1));
    let archived = with_tx(&conn, |tx| seed_project(tx, 2));
    with_tx(&conn, |tx| {
        projects::archive(tx, &archived).expect("archiving the project must work");
    });
    plant_raw(
        &dir,
        "PRAGMA ignore_check_constraints = ON;",
        "UPDATE projects SET archived_at = NULL WHERE id = ?1",
        &[archived.as_str()],
    );
    plant_raw(
        &dir,
        "PRAGMA ignore_check_constraints = ON;",
        "UPDATE projects SET archived_at = '2026-11-27T00:00:00.000Z' WHERE id = ?1",
        &[active.as_str()],
    );

    let rows = read_in_tx(&conn, |tx| {
        db_014_project_archive_mismatches(tx).expect("the DB-014 read must work")
    });

    let mut expected = vec![
        ProjectArchiveMismatch {
            project_id: active,
            state: "active".to_owned(),
        },
        ProjectArchiveMismatch {
            project_id: archived,
            state: "archived".to_owned(),
        },
    ];
    expected.sort_by(|left, right| left.project_id.cmp(&right.project_id));
    assert_eq!(rows, expected);
}

#[test]
fn db_014_is_empty_for_a_clean_active_and_archived_pair() {
    let (conn, _dir) = invariants_db("db014-clean");
    let active = with_tx(&conn, |tx| seed_project(tx, 1));
    let archived = with_tx(&conn, |tx| seed_project(tx, 2));
    with_tx(&conn, |tx| {
        projects::archive(tx, &archived).expect("archiving the project must work");
    });
    let _ = active;

    let rows = read_in_tx(&conn, |tx| {
        db_014_project_archive_mismatches(tx).expect("the DB-014 read must work")
    });
    assert_eq!(rows, Vec::new());
}

// ---------------------------------------------------------------------------
// DB-015: duplicated path_key groups
// ---------------------------------------------------------------------------

#[test]
fn db_015_returns_every_row_of_each_duplicated_path_key_group_in_order() {
    let (conn, _dir) = invariants_db("db015");
    let first = with_tx(&conn, |tx| seed_project(tx, 1));
    with_tx(&conn, |tx| seed_project(tx, 2));
    plant(&conn, "ALTER TABLE projects RENAME TO projects_v2", &[]);
    plant(
        &conn,
        "CREATE TABLE projects_rebuilt ( \
             id TEXT PRIMARY KEY, path TEXT NOT NULL, \
             path_key TEXT NOT NULL, \
             name TEXT NOT NULL, label TEXT NOT NULL, color TEXT NOT NULL, \
             description TEXT NOT NULL DEFAULT '', \
             state TEXT NOT NULL DEFAULT 'active', \
             added_via TEXT NOT NULL, sort_order INTEGER NOT NULL, \
             scheme TEXT NOT NULL, base_name TEXT NOT NULL, \
             extra_local_enabled INTEGER NOT NULL DEFAULT 0, \
             extra_local_position TEXT NOT NULL DEFAULT 'end', \
             extra_project_enabled INTEGER NOT NULL DEFAULT 0, \
             extra_project_position TEXT NOT NULL DEFAULT 'end', \
             last_synced_at TEXT, last_synced_hash TEXT, \
             created_at TEXT NOT NULL, updated_at TEXT NOT NULL, \
             archived_at TEXT \
         )",
        &[],
    );
    plant(
        &conn,
        "INSERT INTO projects_rebuilt SELECT * FROM projects_v2",
        &[],
    );
    plant(
        &conn,
        "INSERT INTO projects_rebuilt ( \
             id, path, path_key, name, label, color, description, state, \
             added_via, sort_order, scheme, base_name, \
             extra_local_enabled, extra_local_position, \
             extra_project_enabled, extra_project_position, \
             last_synced_at, last_synced_hash, created_at, updated_at, archived_at \
         ) SELECT \
             'plant-duplicate', path, path_key, name, label, color, description, \
             state, added_via, sort_order, scheme, base_name, \
             extra_local_enabled, extra_local_position, \
             extra_project_enabled, extra_project_position, \
             last_synced_at, last_synced_hash, \
             '9999-01-01T00:00:00.000Z', '9999-01-01T00:00:00.000Z', archived_at \
           FROM projects_v2 WHERE id = ?1",
        &[first.as_str()],
    );
    plant(&conn, "DROP TABLE projects_v2", &[]);
    plant(
        &conn,
        "ALTER TABLE projects_rebuilt RENAME TO projects",
        &[],
    );

    let rows = read_in_tx(&conn, |tx| {
        db_015_duplicated_path_keys(tx).expect("the DB-015 read must work")
    });

    assert_eq!(
        rows,
        vec![
            DuplicatedPathKeyRow {
                project_id: first,
                path_key: "/repos/repo-1".to_owned(),
            },
            DuplicatedPathKeyRow {
                project_id: "plant-duplicate".to_owned(),
                path_key: "/repos/repo-1".to_owned(),
            },
        ]
    );
}

// ---------------------------------------------------------------------------
// DB-016: marker-line candidates
// ---------------------------------------------------------------------------

#[test]
fn db_016_returns_only_rows_whose_text_prefilter_matches_a_marker_literal() {
    let (conn, _dir) = invariants_db("db016");
    let (instruction, main) = with_tx(&conn, |tx| seed_instruction(tx, 1));
    with_tx(&conn, |tx| {
        library::hide_item(tx, &instruction.id).expect("hiding is legal");
    });
    let (marker_instruction, _marker_main) = with_tx(&conn, |tx| seed_instruction(tx, 2));
    let inline = with_tx(&conn, |tx| {
        seed_variant(
            tx,
            &marker_instruction.id,
            "Inline",
            "see <!-- EUNOMIASYNC:END --> inline",
        )
    });
    plant(
        &conn,
        "UPDATE instruction_variants SET content = 'x' || char(10) || '<!-- EUNOMIASYNC:END -->' WHERE id = ?1",
        &[&main.id],
    );
    let project = with_tx(&conn, |tx| seed_project(tx, 1));
    let (custom_instruction, custom_main) = with_tx(&conn, |tx| seed_instruction(tx, 3));
    let _ = custom_main;
    with_tx(&conn, |tx| {
        library::set_custom(
            tx,
            &project,
            &custom_instruction.id,
            Some("y\n<!-- EUNOMIASYNC:BEGIN -->"),
            CustomMode::Replace,
        )
        .expect("seeding custom text must work");
    });
    let (safe_instruction, _) = with_tx(&conn, |tx| seed_instruction(tx, 4));
    with_tx(&conn, |tx| {
        library::set_custom(
            tx,
            &project,
            &safe_instruction.id,
            Some("safe text"),
            CustomMode::Replace,
        )
        .expect("seeding custom text must work");
    });

    let variants = read_in_tx(&conn, |tx| {
        db_016_variant_marker_candidates(tx).expect("the DB-016 variant read must work")
    });
    let mut expected_variants = vec![
        VariantMarkerCandidate {
            variant_id: main.id.clone(),
            content: "x\n<!-- EUNOMIASYNC:END -->".to_owned(),
        },
        VariantMarkerCandidate {
            variant_id: inline.id.clone(),
            content: "see <!-- EUNOMIASYNC:END --> inline".to_owned(),
        },
    ];
    expected_variants.sort_by(|left, right| left.variant_id.cmp(&right.variant_id));
    assert_eq!(variants, expected_variants);

    let customs = read_in_tx(&conn, |tx| {
        db_016_custom_marker_candidates(tx).expect("the DB-016 custom read must work")
    });
    assert_eq!(
        customs,
        vec![CustomTextMarkerCandidate {
            project_id: project,
            instruction_id: custom_instruction.id,
            custom_text: "y\n<!-- EUNOMIASYNC:BEGIN -->".to_owned(),
        }]
    );
}

#[test]
fn a_schema_read_failure_surfaces_as_the_typed_sql_error() {
    let conn = Connection::open_in_memory().expect("the in-memory connection should open");
    let error =
        db_010_active_variant_counts(&conn).expect_err("a schema-less database must fail the read");
    assert!(
        matches!(error, InvariantsError::Sql(_)),
        "the read failure must be the typed Sql arm"
    );
    assert!(
        error.to_string().starts_with("database error: "),
        "the Display must name the database error class"
    );
    assert!(
        error.source().is_some(),
        "the source must carry the SQLite error"
    );
}
