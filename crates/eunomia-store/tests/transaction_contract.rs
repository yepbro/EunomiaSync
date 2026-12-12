// Integration tests compile as their own crates, so the lib target's
// `#![forbid(unsafe_code)]` never reaches this root; the crate's
// unsafe-free guarantee extends here (DECISIONS.md D-555; T-653).
#![forbid(unsafe_code)]

//! The caller-transaction contract (D-037/D-051), enforced.
//!
//! The store's multi-statement writers and multi-read snapshots are
//! atomic or consistent only inside the caller's transaction — the
//! boundary `src-tauri/db.rs` owns — and until T-623 that contract
//! lived in the docs alone: called on an autocommit connection, every
//! one of them ran statement by statement. The enforcement is a debug
//! assertion at each covered operation's entry (see
//! `storage::assert_joins_caller_transaction`); these pins hold it.
//!
//! All three tests drive an in-memory connection with no migrations:
//! the contract check sits at each operation's entry, ahead of any
//! statement, so the pins never need schema — on the passing paths
//! the calls simply fail with the typed `Sql` arm of a missing table
//! instead.

use std::panic::{self, AssertUnwindSafe};
use std::path::Path;
use std::sync::Mutex;

use eunomia_store::action_log::{self, ActivityQuery};
use eunomia_store::backup_records;
use eunomia_store::backup_retention;
use eunomia_store::build_snapshot;
use eunomia_store::library::{
    delete_heading, delete_variant, move_item, set_item_order, set_main_variant,
};
use eunomia_store::library_versions::{self, InstructionOp, VariantOp};
use eunomia_store::projects;
use eunomia_store::sync_runs;
use jiff::Timestamp;
use rusqlite::Connection;

/// The message substring every refusal carries — the contract's own
/// wording, and what the debug pin matches on.
const CONTRACT_MESSAGE: &str = "joins the caller's transaction";

/// The count the pins share: the fifteen covered operations (the
/// twelve multi-statement writers and the three multi-read snapshots)
/// probed through sixteen public entry points — `library_versions`'s
/// recording pair funnels into one private `record` body, and each
/// wrapper carries its own entry assertion (a bare caller reaches the
/// body through either).
const COVERED_OPERATIONS: usize = 16;
/// Calls each covered operation on `conn`, returning one entry per
/// operation: its name and, when the call panicked, the panic's
/// message. Every probe is the contract's client shape — the
/// operation's arguments are irrelevant (the check fires at the
/// entry), only the connection's transaction state decides.
fn sweep(conn: &Connection) -> Vec<(&'static str, Option<String>)> {
    fn probe<R>(
        results: &mut Vec<(&'static str, Option<String>)>,
        name: &'static str,
        conn: &Connection,
        call: impl FnOnce(&Connection) -> R,
    ) {
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| call(conn)));
        let message = outcome.err().and_then(|payload| {
            payload
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| payload.downcast_ref::<&str>().map(|s| (*s).to_owned()))
        });
        results.push((name, message));
    }

    let mut results = Vec::new();
    probe(&mut results, "library::move_item", conn, |c| {
        move_item(c, "id", 1)
    });
    probe(&mut results, "library::set_item_order", conn, |c| {
        set_item_order(c, &[])
    });
    probe(&mut results, "library::delete_heading", conn, |c| {
        delete_heading(c, "id")
    });
    probe(&mut results, "library::set_main_variant", conn, |c| {
        set_main_variant(c, "id")
    });
    probe(&mut results, "library::delete_variant", conn, |c| {
        delete_variant(c, "id", None)
    });
    probe(&mut results, "projects::reorder", conn, |c| {
        projects::reorder(c, &[])
    });
    probe(&mut results, "sync_runs::create_running", conn, |c| {
        sync_runs::create_running(c, "ts", &[])
    });
    probe(&mut results, "sync_runs::finish_run", conn, |c| {
        sync_runs::finish_run(c, "id", "ts")
    });
    probe(
        &mut results,
        "sync_runs::mark_interrupted_runs",
        conn,
        |c| sync_runs::mark_interrupted_runs(c, "ts"),
    );
    probe(
        &mut results,
        "library_versions::record_instruction",
        conn,
        |c| {
            library_versions::record_instruction(c, "id", InstructionOp::Create, "snap", "hash", 10)
        },
    );
    probe(
        &mut results,
        "library_versions::record_variant",
        conn,
        |c| library_versions::record_variant(c, "id", VariantOp::Create, "snap", "hash", 10),
    );
    probe(&mut results, "action_log::cleanup", conn, |c| {
        let now = Timestamp::from_second(0).expect("the epoch instant must parse");
        let limits = action_log::LogLimits {
            max_entries: 1,
            max_days: 1,
        };
        action_log::cleanup(c, &limits, now)
    });
    probe(&mut results, "backup_retention::apply", conn, |c| {
        backup_retention::apply(c, Path::new("unused"), 1)
    });
    probe(&mut results, "build_snapshot::read", conn, |c| {
        build_snapshot::read(c)
    });
    probe(&mut results, "action_log::list", conn, |c| {
        let query = ActivityQuery {
            from_ts: None,
            to_ts: None,
            project_id: None,
            actions: Vec::new(),
            result: None,
            visibility: None,
            limit: 1,
            offset: 0,
        };
        action_log::list(c, &query)
    });
    probe(
        &mut results,
        "backup_records::list_for_project",
        conn,
        |c| backup_records::list_for_project(c, "project-id", 1, 0),
    );
    results
}

/// Serializes the process-global panic-hook swap across the three
/// pins: plain `cargo test` runs this file's tests on parallel
/// threads of one process, and an unsynchronized take/set/restore
/// could interleave the hooks (a concurrent pin's panic output
/// silenced, or the silencing hook left installed). Under nextest
/// (one process per test) the lock is uncontended.
static HOOK_SWAP: Mutex<()> = Mutex::new(());

/// Runs [`sweep`] with the panic hook silenced — a refusal prints a
/// backtrace the test output has no use for — and restores the hook
/// before the lock is released, whatever the sweep does.
fn silenced_sweep(conn: &Connection) -> Vec<(&'static str, Option<String>)> {
    let _swap = HOOK_SWAP
        .lock()
        .expect("the hook-swap lock cannot poison: the panics it scopes are caught inside");
    let previous_hook = panic::take_hook();
    panic::set_hook(Box::new(|_| {}));
    let outcome = panic::catch_unwind(AssertUnwindSafe(|| sweep(conn)))
        .unwrap_or_else(|_| panic!("the sweep itself must not panic"));
    panic::set_hook(previous_hook);
    drop(_swap);
    outcome
}

/// The panics among the sweep's entries, with the names that refused.
fn refusals(swept: &[(&'static str, Option<String>)]) -> Vec<&'static str> {
    swept
        .iter()
        .filter(|(_, message)| message.is_some())
        .map(|(name, _)| *name)
        .collect()
}

#[test]
#[cfg(debug_assertions)]
fn every_covered_operation_refuses_an_autocommit_connection_in_debug() {
    // The oracle for the whole task: a bare connection must panic at
    // each covered entry, and the panic must carry the contract's
    // wording, not an incidental message. Rule-4 mutation: removing
    // any operation's assertion leaves that probe quiet and fails
    // this pin on the count and the named list.
    let conn = Connection::open_in_memory().expect("the in-memory connection should open");
    let swept = silenced_sweep(&conn);

    assert_eq!(
        swept.len(),
        COVERED_OPERATIONS,
        "the sweep's probe list must match COVERED_OPERATIONS (an \
         incomplete list edit fails here; the production covered set \
         itself is pinned at the sixteen entry assertions)"
    );
    let quiet: Vec<&'static str> = swept
        .iter()
        .filter(|(_, message)| message.is_none())
        .map(|(name, _)| *name)
        .collect();
    assert!(
        quiet.is_empty(),
        "every covered operation must refuse an autocommit connection, the quiet ones: {quiet:?}"
    );

    for (name, message) in swept
        .iter()
        .filter_map(|(name, message)| message.as_ref().map(|m| (*name, m)))
    {
        assert!(
            message.contains(CONTRACT_MESSAGE),
            "{name}'s refusal must name the contract, got: {message:?}"
        );
    }
}

#[test]
fn inside_the_callers_transaction_the_same_operations_do_not_refuse() {
    // The positive control: the contract refuses an autocommit
    // connection, not the operations. The same sixteen calls through
    // an open transaction must run to their typed outcome (here the
    // `Sql` arm of a missing table — no schema on this connection)
    // instead of panicking; an assertion that fired inside a
    // transaction too would fail this control.
    let conn = Connection::open_in_memory().expect("the in-memory connection should open");
    let transaction = conn.unchecked_transaction().expect("BEGIN should succeed");
    let swept = silenced_sweep(&transaction);

    assert_eq!(
        swept.len(),
        COVERED_OPERATIONS,
        "the sweep's probe list must match COVERED_OPERATIONS (an \
         incomplete list edit fails here; the production covered set \
         itself is pinned at the sixteen entry assertions)"
    );
    assert!(
        refusals(&swept).is_empty(),
        "inside the caller's transaction nothing may refuse, refused: {:?}",
        refusals(&swept)
    );
}

#[test]
#[cfg(not(debug_assertions))]
fn in_release_the_contract_check_compiles_out() {
    // The release half of the contract ("release without changes"):
    // the assertions are `debug_assert!`, so a release build lets the
    // same bare calls run to their typed outcome. An unconditional
    // `assert!` (or a new panic on the path) fails this pin.
    let conn = Connection::open_in_memory().expect("the in-memory connection should open");
    let swept = silenced_sweep(&conn);

    assert_eq!(
        swept.len(),
        COVERED_OPERATIONS,
        "the sweep's probe list must match COVERED_OPERATIONS (an \
         incomplete list edit fails here; the production covered set \
         itself is pinned at the sixteen entry assertions)"
    );
    assert!(
        refusals(&swept).is_empty(),
        "release builds must not refuse the bare calls, refused: {:?}",
        refusals(&swept)
    );
}
