//! The journal's entry-SHAPE writers (T-638, the audit's part-5 P3):
//! the closed set of (level, visibility, outcome) triples the app
//! layer actually writes, each spelled ONCE — the writers half of
//! the journal family, whose other members are the mirror buffer
//! ([`crate::journal_mirror`], the executor's flush half) and the
//! pairing seam ([`crate::app_support::journal_and_record`], the
//! insert↔record pair). This module sits ABOVE the seam: every
//! writer calls it, none re-spells it, and the seam itself stays in
//! `app_support.rs` — the structural unity pin in `ipc_tests.rs`
//! holds its one `mirror.record(` spelling to that file, and the
//! writers add none.
//!
//! Why shapes, not a general builder: the audit's duplication was
//! the skeleton — [`LogEntry::new`] plus the `Entity`/id-column
//! assignments plus the [`journal_and_record`] call — repeated at
//! every site with the SAME (level, visibility, outcome) triple and
//! only the ids and payload varying. A writer per triple turns that
//! triple into a type-checked fact (the mirror policy hangs off
//! it: an info/user/ok row is the unmirrored Activity shape,
//! D-051's table; an error row always mirrors at ERROR), while a
//! builder parameterized over all four enums would just be
//! [`LogEntry::new`] again behind another name. The deliberately
//! unmigrated spellings — the dynamic-triple verdicts of phase 4,
//! `db_verify`'s diagnostic-visibility row, the bracket-closer's
//! skipped outcome — are each a shape with exactly one site, and
//! the source-scan pin in this module's suite records them by name
//! so a NEW duplicate skeleton cannot land silently.

use eunomia_store::action_log::{
    Action, Details, Entity, EntityType, Level, LogEntry, Outcome, Visibility,
};
use rusqlite::Transaction;

use crate::app_support::journal_and_record;
use crate::errors::AppError;
use crate::journal_mirror::MirrorBuffer;
use crate::store_errors::{StorageFamily, storage_to_app_error};

/// The D-051 "activity" shape — `Level::Info`, `Visibility::User`,
/// `Outcome::Ok` — the row the "Activity" window renders. Writes the
/// entry inside the caller's open transaction and records it into
/// the transaction's mirror buffer (the pairing seam's contract:
/// the executor flushes only after the commit, T-324/D-228); the
/// mirror policy never mirrors this shape (info + user + ok — the
/// window's own data, the database journal its single home).
///
/// The four optional columns are exactly [`LogEntry`]'s own: the
/// sites this writer serves genuinely vary each one (a reorder row
/// carries no entity; the project family attributes the row through
/// `project_id`; phase 2's backup rows name all three ids), so the
/// signature carries them all and every call site answers with the
/// columns its row names — never more (a phantom column would
/// mis-attribute the row to the window's filters).
///
/// # Errors
///
/// The pairing seam's own store refusal, mapped through the one
/// action-log mapper every migrated site already used —
/// `storage_to_app_error(StorageFamily::ActivityLogReads)`.
pub(crate) fn info_user_ok(
    transaction: &Transaction<'_>,
    mirror: &mut MirrorBuffer,
    action: Action,
    entity: Option<Entity<'_>>,
    project_id: Option<&str>,
    sync_run_id: Option<&str>,
    details: Option<Details>,
) -> Result<(), AppError> {
    let mut entry = LogEntry::new(action, Level::Info, Visibility::User, Outcome::Ok);
    entry.entity = entity;
    entry.project_id = project_id;
    entry.sync_run_id = sync_run_id;
    entry.details = details;
    journal_and_record(transaction, &entry, mirror)
        .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))?;
    Ok(())
}

/// The attributable project row — the shape the project commands'
/// own docs call "the `register_project` shape": the `project.*`
/// action at info/user/ok, the row's id as BOTH the entity and the
/// `project_id` attribution (the Activity window's project filter
/// finds the row through either), and no details (the row itself
/// holds every fact the command wrote). Five sites share the shape
/// exactly — the register, archive, relink, restore and update
/// commands — which is why it is a writer and not a call-site
/// spelling: the id is written once, not twice per site.
///
/// # Errors
///
/// As [`info_user_ok`] — the pairing seam's store refusal through
/// the action-log mapper.
pub(crate) fn info_user_ok_project_row(
    transaction: &Transaction<'_>,
    mirror: &mut MirrorBuffer,
    action: Action,
    project_id: &str,
) -> Result<(), AppError> {
    info_user_ok(
        transaction,
        mirror,
        action,
        Some(Entity {
            kind: EntityType::Project,
            id: project_id,
        }),
        Some(project_id),
        None,
        None,
    )
}

/// The sync-run abort row (T-124/D-223's "abort family"): the run's
/// `sync.run_aborted` claim at error/user/error — a failed run the
/// journal shouts about (§10's pairing) — with the `SyncRun` entity
/// and the `sync_run_id` both the aborted run, the optional
/// `project_id` naming the project whose failure stopped the run
/// (phase 2's abort names it; the pipeline-level stops do not), and
/// the `Details::Failure` payload the caller constructed from the
/// original error's §10 code and OS facts. The mirror posture is
/// the fixed triple's: an error row always mirrors at ERROR, so the
/// file log carries the abort beside the journal row (D-051).
///
/// Three sites share the shape — the wrapper's generic abort
/// (`sync/run.rs`), phase 1's disk-full abort and phase 2's
/// backup-failure abort — each constructing its own payload (the
/// degraded `.ok()` posture for a literal outside the §10 registry
/// shape is a per-site decision, documented at the sites).
///
/// # Errors
///
/// As [`info_user_ok`] — the pairing seam's store refusal through
/// the action-log mapper.
pub(crate) fn error_run_aborted(
    transaction: &Transaction<'_>,
    mirror: &mut MirrorBuffer,
    run_id: &str,
    project_id: Option<&str>,
    details: Option<Details>,
) -> Result<(), AppError> {
    let mut entry = LogEntry::new(
        Action::SyncRunAborted,
        Level::Error,
        Visibility::User,
        Outcome::Error,
    );
    entry.entity = Some(Entity {
        kind: EntityType::SyncRun,
        id: run_id,
    });
    entry.project_id = project_id;
    entry.sync_run_id = Some(run_id);
    entry.details = details;
    journal_and_record(transaction, &entry, mirror)
        .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    //! The writers' own battery: the rows land through the real
    //! executor over a real database and are read back column by
    //! column (the read path is the store's own `recent` — an
    //! oracle independent of the writer's construction), plus the
    //! cluster's source-scan pin — the acceptance's "grep the
    //! duplicates" half, machine-checkable and mutation-verified.

    use super::*;
    use crate::db::Db;

    /// A database the `setup` hook's way — the layout, the open, the
    /// migration — for the writer batteries below (the
    /// `db_tests::probe_db` shape).
    fn writer_db() -> (tempfile::TempDir, Db) {
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        crate::data_dirs::ensure_data_layout(temp.path())
            .expect("creating the data-directory layout must work");
        let db = Db::open(temp.path()).expect("opening a fresh database must work");
        (temp, db)
    }

    /// The journal's newest rows, read through the executor the
    /// command layer reads through.
    fn journal_of(db: &Db) -> Vec<eunomia_store::action_log::LogRecord> {
        let db = db.clone();
        tauri::async_runtime::block_on(db.run(|tx| {
            eunomia_store::action_log::recent(tx, 100)
                .map_err(|error| storage_to_app_error(error, StorageFamily::ActivityLogReads))
        }))
        .expect("reading the journal must work")
    }

    #[test]
    fn the_full_attribution_row_lands_column_by_column() {
        // The full-optional-column form: one call naming the entity,
        // BOTH id columns and the payload, read back through the
        // store's own read path — every column asserted against the
        // caller's literals, so a writer that dropped, swapped or
        // phantom-added a column reddens exactly here.
        const RUN_ID: &str = "0193f00d-0000-7000-8000-000000000001";
        const PROJECT_ID: &str = "0193f00d-0000-7000-8000-000000000002";
        let (_temp, db) = writer_db();
        let run_db = db.clone();
        tauri::async_runtime::block_on(run_db.run_with_mirror(move |tx, mirror| {
            info_user_ok(
                tx,
                mirror,
                Action::SyncProjectResult,
                Some(Entity {
                    kind: EntityType::Project,
                    id: PROJECT_ID,
                }),
                Some(PROJECT_ID),
                Some(RUN_ID),
                Some(Details::Bulk { changed: 3 }),
            )
        }))
        .expect("the write must commit");

        let rows = journal_of(&db);
        assert_eq!(rows.len(), 1, "exactly one row, got: {rows:?}");
        let row = &rows[0];
        assert_eq!(row.action, Action::SyncProjectResult);
        assert_eq!(row.level, Level::Info);
        assert_eq!(row.visibility, Visibility::User);
        assert_eq!(row.result, Outcome::Ok);
        assert_eq!(
            row.entity,
            Some((EntityType::Project, PROJECT_ID.to_owned())),
            "the entity columns carry the caller's kind and id"
        );
        assert_eq!(row.project_id.as_deref(), Some(PROJECT_ID));
        assert_eq!(row.sync_run_id.as_deref(), Some(RUN_ID));
        assert_eq!(
            row.details,
            Some(serde_json::json!({ "changed": 3 })),
            "the typed payload rides the details column as its JSON form"
        );
    }

    #[test]
    fn the_minimal_row_names_no_column_it_does_not_carry() {
        // The all-None form (the settings/reorder family): no entity,
        // no ids, no payload — a writer that pre-filled any optional
        // column would mis-attribute the row and redden here.
        let (_temp, db) = writer_db();
        let run_db = db.clone();
        tauri::async_runtime::block_on(run_db.run_with_mirror(|tx, mirror| {
            info_user_ok(tx, mirror, Action::ProjectChanged, None, None, None, None)
        }))
        .expect("the write must commit");

        let rows = journal_of(&db);
        assert_eq!(rows.len(), 1, "exactly one row, got: {rows:?}");
        let row = &rows[0];
        assert_eq!(row.action, Action::ProjectChanged);
        assert_eq!(row.level, Level::Info);
        assert_eq!(row.visibility, Visibility::User);
        assert_eq!(row.result, Outcome::Ok);
        assert!(
            row.entity.is_none()
                && row.project_id.is_none()
                && row.sync_run_id.is_none()
                && row.details.is_none(),
            "the minimal row carries no optional column, got: {row:?}"
        );
    }

    #[test]
    fn the_project_row_attributes_the_row_through_both_columns() {
        // The five-site shape: the row's id as the entity AND the
        // project attribution — the identity the Activity window's
        // project filter and the entity column agree on.
        const ROW_ID: &str = "0193f00d-0000-7000-8000-000000000003";
        let (_temp, db) = writer_db();
        let run_db = db.clone();
        tauri::async_runtime::block_on(run_db.run_with_mirror(move |tx, mirror| {
            info_user_ok_project_row(tx, mirror, Action::ProjectArchived, ROW_ID)
        }))
        .expect("the write must commit");

        let rows = journal_of(&db);
        assert_eq!(rows.len(), 1, "exactly one row, got: {rows:?}");
        let row = &rows[0];
        assert_eq!(row.action, Action::ProjectArchived);
        assert_eq!(
            row.entity,
            Some((EntityType::Project, ROW_ID.to_owned())),
            "the entity is the project row's id"
        );
        assert_eq!(row.project_id.as_deref(), Some(ROW_ID));
        assert!(row.details.is_none(), "the project row carries no payload");
    }

    #[test]
    fn the_abort_row_carries_its_failure_payload() {
        // The three-site abort shape: error/user/error, the SyncRun
        // entity, the run id twice (entity + sync_run_id), the
        // optional project attribution and the Failure payload the
        // caller built.
        const RUN_ID: &str = "0193f00d-0000-7000-8000-000000000004";
        const PROJECT_ID: &str = "0193f00d-0000-7000-8000-000000000005";
        let (_temp, db) = writer_db();
        let code =
            eunomia_store::action_log::FailureCode::new("E_DISK_FULL").expect("shaped literal");
        let run_db = db.clone();
        tauri::async_runtime::block_on(run_db.run_with_mirror(move |tx, mirror| {
            error_run_aborted(
                tx,
                mirror,
                RUN_ID,
                Some(PROJECT_ID),
                Some(Details::Failure {
                    code: code.clone(),
                    path: None,
                    os_code: Some(28),
                }),
            )
        }))
        .expect("the write must commit");

        let rows = journal_of(&db);
        assert_eq!(rows.len(), 1, "exactly one row, got: {rows:?}");
        let row = &rows[0];
        assert_eq!(row.action, Action::SyncRunAborted);
        assert_eq!(row.level, Level::Error);
        assert_eq!(row.visibility, Visibility::User);
        assert_eq!(row.result, Outcome::Error);
        assert_eq!(row.entity, Some((EntityType::SyncRun, RUN_ID.to_owned())));
        assert_eq!(row.project_id.as_deref(), Some(PROJECT_ID));
        assert_eq!(row.sync_run_id.as_deref(), Some(RUN_ID));
        assert_eq!(
            row.details,
            Some(serde_json::json!({
                "code": "E_DISK_FULL",
                "os_code": 28
            })),
            "the Failure payload's JSON form rides the details column \
             (an absent path is omitted, the canonical form)"
        );
    }

    #[test]
    fn the_entry_skeleton_has_one_home_per_shape() {
        // The cluster's structural pin (the acceptance's "grep the
        // duplicates per cluster"): after the consolidation every
        // remaining `LogEntry::new` in the app layer's production
        // sources is either a writer in this module (2 — the
        // info/user/ok triple and the abort triple) or one of the
        // four RECORDED deliberate non-participants (db_verify's
        // Diagnostic-visibility row, the bracket-closer's Skipped
        // row, phase 4's two dynamic-triple verdict rows) — every
        // one with a triple no other site shares. A new hand-spelled
        // skeleton anywhere bumps this map and reddens the pin.
        // Scope: `src-tauri/src` only — the journal WRITERS are an
        // app-layer concern; the store constructs its own entries
        // (the D-244 store-side `sync.run_interrupted` producer, its
        // own API tests), outside this cluster. Scanned with
        // comments stripped (the shared reader) over every workspace
        // source, then filtered to the app layer; `*_tests.rs`
        // files are the house exemption, and `journal_mirror.rs`
        // is excluded by name because its `#[cfg(test)]` policy
        // battery legitimately drives every triple through the
        // constructor while its production code has no writer. The
        // needle is built from parts (the shared helper) so this
        // pin's own source does not count itself.
        let files = crate::config_tests::workspace_rust_sources();
        assert!(
            !files.is_empty(),
            "the source walker must find the workspace sources"
        );
        let manifest_src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let needle = crate::config_tests::joined_needle(&["LogEntry", "::new("]);
        let mut found = std::collections::BTreeMap::new();
        for file in &files {
            // The app-layer scope: sources outside `src-tauri/src`
            // (the crates, the bench, the build script) are skipped
            // before scanning — the store constructs its own entries
            // and is outside this cluster.
            let Ok(relative) = file.strip_prefix(&manifest_src) else {
                continue;
            };
            let name = relative
                .file_name()
                .and_then(|name| name.to_str())
                .expect("file names must be UTF-8");
            if name.ends_with("_tests.rs") || name == "journal_mirror.rs" {
                continue;
            }
            let text =
                std::fs::read_to_string(file).expect("a listed source file must be readable");
            let hits = crate::config_tests::strip_comments(&text)
                .matches(needle.as_str())
                .count();
            if hits > 0 {
                // D-637: the key is normalized to the pins' `/`
                // spelling — a Windows checkout's display string
                // renders the same components with `\` (CI
                // 49378217874), and the expected map below spells `/`.
                found.insert(crate::config_tests::relative_source_key(relative), hits);
            }
        }
        let expected = std::collections::BTreeMap::from([
            ("journal.rs".to_owned(), 2),
            ("db_verify.rs".to_owned(), 1),
            ("sync/run.rs".to_owned(), 1),
            ("sync/phase4.rs".to_owned(), 2),
        ]);
        assert_eq!(
            found, expected,
            "the journal entry skeleton must have exactly the recorded homes — \
             the two writers here and the four deliberate single-site shapes \
             (db_verify's Diagnostic row, run.rs's bracket-closer, phase 4's \
             two dynamic verdict rows); a new hand-spelled skeleton is the \
             drift class T-638 closed"
        );
    }
}
