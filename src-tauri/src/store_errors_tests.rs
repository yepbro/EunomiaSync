//! The store-error seam's own suite (T-591/D-564): the union pins of
//! the one mapper per store enum — the verdict table per command
//! family, the class-only corrupt-cell envelopes, the fallback
//! litany, and the structural unity pin that keeps the mappers
//! single-spelled. The per-module pins these tests replaced (the five
//! library-family corrupt-cell twins, the family fallbacks, the
//! revision recorder and lookup arms, the settings/activity-log
//! arms, the retention builder, the snapshot belt arms) were deleted
//! with their per-module mappers; every oracle here is a literal
//! (never computed from the implementation), stored ids still carried
//! by the outcome variants prove they never reach a wire surface (the
//! `Member` arms carry no value at all since T-660/D-634), and each
//! test names the arms it migrated.

use eunomia_store::action_log::ActionLogError;
use eunomia_store::build_snapshot::BuildSnapshotError;
use eunomia_store::library::{CoreItemsError, LibraryError};
use eunomia_store::library_versions::RevisionError;
use eunomia_store::settings::SettingsError;
use eunomia_store::storage::StorageError;

use crate::errors::ErrorCode;
use crate::store_errors::{
    LibraryFamily, RevisionFamily, StorageFamily, build_snapshot_to_app_error,
    core_items_to_app_error, library_to_app_error, revision_to_app_error, storage_to_app_error,
};

/// A stored id, carried by every fallback pin: the family fallback is
/// class-only, so neither this nor any identifier reaches `params` or
/// `os_message` (the T-027 round-2 rule — a tampered cell is
/// arbitrary database text on the SEC-008 surfaces).
const STORED_ID: &str = "0193a2bb-1111-7222-9c6d-1a2b3c4d5e6f";

// ---------------------------------------------------------------------------
// LibraryError: the family verdict table
// ---------------------------------------------------------------------------

#[test]
fn a_duplicate_instruction_title_from_the_heading_family_maps_to_validation() {
    // The T-591 wire pin (the audit's P1-2 wire half, D-564's fix):
    // the store's NOCASE-twin title refusal, mapped through the
    // heading family. The verdict is §6.9's honest one — E_VALIDATION
    // naming the `name` field, a class-only reason, the STORED title
    // never traveling — never the D-037 catch-all's E_DB_LOCKED
    // "database is busy; retry" advice for an operation the store
    // refuses on a rule. T-590 (D-539) removed the error's only
    // heading-path producer; `heading_update` routes every store
    // refusal through exactly this seam, and the arm is the honest
    // answer should a future producer appear.
    let stored = LibraryError::DuplicateInstructionTitle {
        title: "a stored user title".to_owned(),
    };

    let app_error = library_to_app_error(stored, LibraryFamily::Headings);

    assert_eq!(app_error.code, ErrorCode::Validation);
    assert_eq!(app_error.message_key, "errors.validation");
    assert_eq!(
        app_error.params.get("field").map(String::as_str),
        Some("name")
    );
    let reason = app_error.params.get("reason").cloned().unwrap_or_default();
    assert!(
        !reason.contains("a stored user title"),
        "the reason is class-only, got: {reason}"
    );
    assert!(
        !app_error.params.contains_key("value"),
        "a stored title never travels (SEC-008)"
    );
    assert!(
        app_error.details.is_none(),
        "no D-037 fallback envelope: the verdict is the validation refusal"
    );
}

#[test]
fn the_duplicate_title_arm_is_context_free_for_reads_and_enriched_for_writes() {
    // The T-328 pair (migrated from commands.rs's pin): the read
    // family's arm stays context-free (the restore path can collide
    // the row's own STORED title, and stored text never travels);
    // only the write family echoes the CALLER's own sent name,
    // bounded by the D-115 cap. The non-writing families answer the
    // name-conflict fallback.
    let stored = LibraryError::DuplicateInstructionTitle {
        title: "a stored user title".to_owned(),
    };

    // The context-free read arm: field + reason, never the title.
    let bare = library_to_app_error(stored, LibraryFamily::Instructions);
    assert_eq!(bare.code, ErrorCode::Validation);
    assert_eq!(bare.params.get("field").map(String::as_str), Some("name"));
    assert!(
        !bare.params.contains_key("value"),
        "a stored title never travels (SEC-008)"
    );
    let reason = bare.params.get("reason").cloned().unwrap_or_default();
    assert!(
        !reason.contains("a stored user title"),
        "the reason is class-only, got: {reason}"
    );

    // The enriched write arm: the caller's own sent name is the
    // value — bounded by the D-115 cap.
    let enriched = library_to_app_error(
        LibraryError::DuplicateInstructionTitle {
            title: "the sent name".to_owned(),
        },
        LibraryFamily::InstructionWrites {
            sent_name: "The Sent Name".repeat(80),
        },
    );
    assert_eq!(enriched.code, ErrorCode::Validation);
    let value = enriched.params.get("value").cloned().unwrap_or_default();
    assert!(
        value.ends_with("more code points)"),
        "the echo is capped: {value}"
    );
    assert!(!value.contains("The Sent Name".repeat(80).as_str()));

    // The non-writing families: the name-conflict fallback, no ids.
    for family in [LibraryFamily::Variants, LibraryFamily::Assignments] {
        let app_error = library_to_app_error(
            LibraryError::DuplicateInstructionTitle {
                title: "the sent name".to_owned(),
            },
            family,
        );
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryError"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a name-conflict outcome reached a command that does not map it")
        );
    }
}

#[test]
fn every_library_family_maps_the_corrupt_cell_to_the_same_class_only_envelope() {
    // The corrupt-cell envelope is family-independent (D-039/D-274):
    // the D-037 fallback, the `LibraryCorrupt` label, the column named
    // in the diagnostic, the stored value never present, nothing in
    // `params`. One table over all five families replaces the five
    // byte-identical per-module pins the consolidation deleted
    // (variants, headings, assignments, commands, dirty_recalc).
    let stored = || LibraryError::Member { column: "state" };
    for family in [
        LibraryFamily::Variants,
        LibraryFamily::Headings,
        LibraryFamily::Assignments,
        LibraryFamily::Instructions,
        LibraryFamily::InstructionWrites {
            sent_name: "sent".to_owned(),
        },
    ] {
        let app_error = library_to_app_error(stored(), family);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a stored state cell is outside its vocabulary"),
            "the diagnostic names the column and class only"
        );
    }
}

#[test]
fn not_found_names_the_family_field_and_echoes_only_where_recorded() {
    // The D-189 reading 7 split, preserved by the family parameter:
    // the variants family echoes the caller's id (machine text,
    // bounded by the builder's clamp); the structure families refuse
    // class-only with their own field and reason; the instruction
    // commands pre-empt the outcome by resolving the row first, so it
    // is their family fallback.
    let stored = || LibraryError::NotFound {
        id: STORED_ID.to_owned(),
    };

    let variants = library_to_app_error(stored(), LibraryFamily::Variants);
    assert_eq!(variants.code, ErrorCode::Validation);
    assert_eq!(variants.params.get("field").map(String::as_str), Some("id"));
    assert_eq!(
        variants.params.get("value").map(String::as_str),
        Some(STORED_ID)
    );
    assert_eq!(
        variants.params.get("reason").map(String::as_str),
        Some("no variant with this id")
    );

    let headings = library_to_app_error(stored(), LibraryFamily::Headings);
    assert_eq!(headings.code, ErrorCode::Validation);
    assert_eq!(headings.params.get("field").map(String::as_str), Some("id"));
    assert_eq!(
        headings.params.get("reason").map(String::as_str),
        Some("no library row has this id")
    );
    assert!(
        !headings.params.contains_key("value"),
        "the structure families refuse without an echo"
    );

    let assignments = library_to_app_error(stored(), LibraryFamily::Assignments);
    assert_eq!(
        assignments.params.get("reason").map(String::as_str),
        Some("no assignment row has this id")
    );

    for family in [
        LibraryFamily::Instructions,
        LibraryFamily::InstructionWrites {
            sent_name: "sent".to_owned(),
        },
    ] {
        let app_error = library_to_app_error(stored(), family);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryError"));
        let message = details.os_message.expect("the diagnostic is present");
        assert!(
            !message.contains(STORED_ID),
            "no stored id travels in the diagnostic, got: {message}"
        );
    }
}

#[test]
fn the_variant_family_lifecycle_outcomes_are_field_refusals() {
    // The variants family's own arms (the verdicts the variant
    // commands serve): typed LIB/DB-010/DB-012 outcomes are
    // E_VALIDATION field refusals naming their wire field; the name
    // and the stored ids deliberately do not travel (rule 8: the UI
    // holds the draft).
    let duplicate_name = library_to_app_error(
        LibraryError::DuplicateVariantName {
            instruction_id: STORED_ID.to_owned(),
            name: "a draft name".to_owned(),
        },
        LibraryFamily::Variants,
    );
    assert_eq!(duplicate_name.code, ErrorCode::Validation);
    assert_eq!(
        duplicate_name.params.get("field").map(String::as_str),
        Some("variant_name")
    );
    assert!(
        !duplicate_name.params.contains_key("value"),
        "the variant name never travels (rule 8)"
    );

    let main_required = library_to_app_error(
        LibraryError::MainRequired {
            instruction_id: STORED_ID.to_owned(),
        },
        LibraryFamily::Variants,
    );
    assert_eq!(
        main_required.params.get("field").map(String::as_str),
        Some("instruction_id")
    );
    assert_eq!(
        main_required.params.get("reason").map(String::as_str),
        Some("the instruction has no active main variant (DB-010)")
    );

    let last_variant = library_to_app_error(
        LibraryError::LastVariant {
            instruction_id: STORED_ID.to_owned(),
        },
        LibraryFamily::Variants,
    );
    assert_eq!(
        last_variant.params.get("field").map(String::as_str),
        Some("id")
    );
    assert_eq!(
        last_variant.params.get("reason").map(String::as_str),
        Some("the last active variant of an instruction cannot be deleted")
    );

    let replacement = library_to_app_error(
        LibraryError::ReplacementInvalid {
            instruction_id: STORED_ID.to_owned(),
            replacement: "replacement-id".to_owned(),
        },
        LibraryFamily::Variants,
    );
    assert_eq!(
        replacement.params.get("value").map(String::as_str),
        Some("replacement-id"),
        "the replacement id is caller input and rides the echo"
    );
}

#[test]
fn the_heading_family_structure_arms_name_the_target_and_the_order_fallback() {
    // The heading family's own arms (migrated from headings.rs's
    // pins): the position refusal carries the measured numbers; the
    // impossible permutation keeps the distinct `LibraryOrder` label
    // with class-only text; the stored id never travels.
    let position = library_to_app_error(
        LibraryError::PositionOutOfRange {
            requested: 7,
            max: 3,
        },
        LibraryFamily::Headings,
    );
    assert_eq!(position.code, ErrorCode::Validation);
    assert_eq!(
        position.params.get("field").map(String::as_str),
        Some("target")
    );
    assert_eq!(
        position.params.get("requested").map(String::as_str),
        Some("7")
    );
    assert_eq!(position.params.get("max").map(String::as_str), Some("3"));

    let order = library_to_app_error(
        LibraryError::UnknownOrderId {
            id: STORED_ID.to_owned(),
        },
        LibraryFamily::Headings,
    );
    assert_eq!(order.code, ErrorCode::DbLocked);
    assert!(order.params.is_empty());
    let details = order.details.expect("the details carry the cause");
    assert_eq!(details.os_kind.as_deref(), Some("LibraryOrder"));
    assert_eq!(
        details.os_message.as_deref(),
        Some("the core order did not form an exact library permutation")
    );

    let not_a_heading = library_to_app_error(
        LibraryError::NotAHeading {
            id: STORED_ID.to_owned(),
        },
        LibraryFamily::Headings,
    );
    assert_eq!(not_a_heading.code, ErrorCode::Validation);
    assert_eq!(
        not_a_heading.params.get("reason").map(String::as_str),
        Some("the row is not a heading")
    );
}

#[test]
fn the_assignment_family_arms_name_their_wire_fields() {
    // The assignment family's own arms: E_VALIDATION refusals naming
    // `instruction_id`/`variant_id`, class-only.
    let already = library_to_app_error(
        LibraryError::AlreadyAssigned {
            project_id: STORED_ID.to_owned(),
            instruction_id: STORED_ID.to_owned(),
        },
        LibraryFamily::Assignments,
    );
    assert_eq!(already.code, ErrorCode::Validation);
    assert_eq!(
        already.params.get("field").map(String::as_str),
        Some("instruction_id")
    );
    assert_eq!(
        already.params.get("reason").map(String::as_str),
        Some("the project already has this instruction assigned")
    );

    let not_assignable = library_to_app_error(
        LibraryError::VariantNotAssignable {
            instruction_id: STORED_ID.to_owned(),
            variant_id: STORED_ID.to_owned(),
        },
        LibraryFamily::Assignments,
    );
    assert_eq!(
        not_assignable.params.get("field").map(String::as_str),
        Some("variant_id")
    );
    assert_eq!(
        not_assignable.params.get("reason").map(String::as_str),
        Some("the variant must be active and belong to the same instruction (DB-012)")
    );
}

#[test]
fn outcomes_a_family_cannot_produce_answer_the_per_outcome_fallback_literally() {
    // The family fallback's per-outcome litany (migrated from
    // commands.rs's pin and adopted by the snapshot read's arm): each
    // outcome class carries its own class-only message, the family
    // label is `LibraryError`, and no stored identifier reaches
    // `params` or `os_message`. The instruction read family stands in
    // for every non-mapping family — the table is shared.
    let outcomes = [
        (
            LibraryError::NotFound {
                id: STORED_ID.to_owned(),
            },
            "a by-id write outcome reached a command that does not map it",
        ),
        (
            LibraryError::NotAnInstruction {
                id: STORED_ID.to_owned(),
            },
            "a heading-only outcome reached a command that does not map it",
        ),
        (
            LibraryError::NotAHeading {
                id: STORED_ID.to_owned(),
            },
            "an instruction-only outcome reached a command that does not map it",
        ),
        (
            LibraryError::DuplicateVariantName {
                instruction_id: STORED_ID.to_owned(),
                name: "a draft name".to_owned(),
            },
            "a name-conflict outcome reached a command that does not map it",
        ),
        (
            LibraryError::MainVariantExists {
                instruction_id: STORED_ID.to_owned(),
            },
            "a main-variant outcome reached a command that does not map it",
        ),
        (
            LibraryError::ReplacementRequired {
                instruction_id: STORED_ID.to_owned(),
            },
            "a delete-replacement outcome reached a command that does not map it",
        ),
        (
            LibraryError::InvalidItemOrder {
                expected: 3,
                actual: 2,
            },
            "an order/position outcome reached a command that does not map it",
        ),
        (
            LibraryError::AlreadyAssigned {
                project_id: STORED_ID.to_owned(),
                instruction_id: STORED_ID.to_owned(),
            },
            "an assignment outcome reached a command that does not map it",
        ),
        (
            LibraryError::VariantNotActive {
                id: STORED_ID.to_owned(),
            },
            "an assignment outcome reached a command that does not map it",
        ),
    ];
    for (outcome, expected_message) in outcomes {
        let app_error = library_to_app_error(outcome, LibraryFamily::Instructions);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryError"));
        assert_eq!(
            details.os_message.as_deref(),
            Some(expected_message),
            "the per-outcome litany names the outcome class"
        );
    }
}

// ---------------------------------------------------------------------------
// RevisionError
// ---------------------------------------------------------------------------

#[test]
fn the_revision_corrupt_cell_maps_to_the_revision_corrupt_fallback_class_only() {
    // The corrupt revision cell's canonical spelling (D-564's
    // divergence fix, migrated from the commands.rs and revisions.rs
    // pins): `RevisionCorrupt` + the column-only diagnostic — the
    // `variants.rs` copy's "RevisionError/the version recorder
    // refused the entity" label named no column and is gone.
    let corrupt = || RevisionError::Member { column: "kind" };

    for family in [
        RevisionFamily::LookupByInstruction,
        RevisionFamily::LookupById,
        RevisionFamily::Recording,
    ] {
        let error = revision_to_app_error(corrupt(), family);
        assert_eq!(error.code, ErrorCode::DbLocked);
        assert!(error.params.is_empty());
        let details = error.details.expect("the details carry the cause");
        assert_eq!(details.os_code, None);
        assert_eq!(details.os_kind.as_deref(), Some("RevisionCorrupt"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a stored kind cell is outside its vocabulary")
        );
    }
}

#[test]
fn the_lookup_families_refuse_a_stale_id_with_the_lookup_field() {
    // The revisions commands' lookup verdicts (migrated from
    // revisions.rs's mapper): a stale id is the caller's screen, not
    // a database fault — E_VALIDATION naming the command's own field
    // with the per-field reason; a heading row has no version history.
    let by_instruction = revision_to_app_error(
        RevisionError::NotFound {
            id: STORED_ID.to_owned(),
        },
        RevisionFamily::LookupByInstruction,
    );
    assert_eq!(by_instruction.code, ErrorCode::Validation);
    assert_eq!(
        by_instruction.params.get("field").map(String::as_str),
        Some("instruction_id")
    );
    assert_eq!(
        by_instruction.params.get("reason").map(String::as_str),
        Some("no instruction has this id")
    );

    let by_id = revision_to_app_error(
        RevisionError::NotFound {
            id: STORED_ID.to_owned(),
        },
        RevisionFamily::LookupById,
    );
    assert_eq!(by_id.params.get("field").map(String::as_str), Some("id"));
    assert_eq!(
        by_id.params.get("reason").map(String::as_str),
        Some("no revision has this id")
    );

    let heading = revision_to_app_error(
        RevisionError::NotAnInstruction {
            id: STORED_ID.to_owned(),
        },
        RevisionFamily::LookupById,
    );
    assert_eq!(heading.code, ErrorCode::Validation);
    assert_eq!(
        heading.params.get("field").map(String::as_str),
        Some("instruction_id")
    );
    assert_eq!(
        heading.params.get("reason").map(String::as_str),
        Some("a heading has no version history (LIB-026/6.2)")
    );
}

#[test]
fn the_recording_familys_unreachable_outcomes_answer_the_fallback_class_only() {
    // The recording family's belt (migrated from commands.rs's and
    // variants.rs's pins — the per-outcome wording is the commands.rs
    // spelling, the richer of the two the consolidation folded): the
    // by-id outcomes are unreachable in these flows (the row was just
    // written inside the same transaction, D-037) and answer the
    // family fallback; the id never travels.
    let outcomes = [
        (
            RevisionError::NotFound {
                id: STORED_ID.to_owned(),
            },
            "a by-id recording outcome reached a command that does not map it",
        ),
        (
            RevisionError::NotAnInstruction {
                id: STORED_ID.to_owned(),
            },
            "a heading row reached a version recording",
        ),
    ];
    for (outcome, expected_message) in outcomes {
        let app_error = revision_to_app_error(outcome, RevisionFamily::Recording);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("RevisionError"));
        assert_eq!(details.os_message.as_deref(), Some(expected_message));
        let message = details.os_message.expect("checked above");
        assert!(
            !message.contains(STORED_ID),
            "no stored id travels in the diagnostic, got: {message}"
        );
    }
}

// ---------------------------------------------------------------------------
// StorageError
// ---------------------------------------------------------------------------

#[test]
fn a_query_bound_failure_maps_to_validation_naming_the_field() {
    // Migrated from commands.rs: the store's own rejection of a
    // non-DB-002 bound — the defense-in-depth twin of the command's
    // validation. The honest E_VALIDATION with the field/value/reason
    // params (the same shape the command's own validation builds).
    let stored = StorageError::ActionLog {
        source: ActionLogError::Timestamp {
            field: "from_ts",
            found: "2026-11-10".to_owned(),
        },
    };

    let app_error = storage_to_app_error(stored, StorageFamily::ActivityLogReads);

    assert_eq!(app_error.code, ErrorCode::Validation);
    assert_eq!(app_error.message_key, "errors.validation");
    assert_eq!(
        app_error.params.get("field").map(String::as_str),
        Some("from_ts")
    );
    assert_eq!(
        app_error.params.get("value").map(String::as_str),
        Some("2026-11-10")
    );
    assert!(app_error.params.contains_key("reason"));
    assert!(app_error.details.is_none());
}

#[test]
fn corrupt_journal_cells_map_to_the_action_log_corrupt_fallback() {
    // Migrated from commands.rs: a stored cell outside its contract
    // — corruption, not caller input. NOT E_VALIDATION (the §10 row
    // would tell the user to fix input for database corruption) and
    // NOT E_DB_CORRUPT (one bad cell must not force the recovery
    // screen): the D-037 fallback with the `ActionLogCorrupt`
    // diagnostic — the column and the failure class, never the raw
    // cell. Both the member cell and the shapeless stored ts cell.
    let cases = [
        (
            StorageError::ActionLog {
                source: ActionLogError::Member { column: "action" },
            },
            "a stored action cell is outside its vocabulary",
        ),
        (
            StorageError::ActionLog {
                source: ActionLogError::TsCell,
            },
            "a stored ts cell is not the DB-002 timestamp shape",
        ),
    ];
    for (stored, expected_message) in cases {
        let app_error = storage_to_app_error(stored, StorageFamily::ActivityLogReads);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty(), "no raw cell travels in params");
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("ActionLogCorrupt"));
        assert_eq!(details.os_message.as_deref(), Some(expected_message));
    }
}

#[test]
fn an_inverted_query_range_maps_to_validation() {
    // The second query-bound twin (migrated from the same commands.rs
    // suite): an inverted range is the caller's bounds, so the honest
    // E_VALIDATION with the class-only reason naming both bounds.
    let stored = StorageError::ActionLog {
        source: ActionLogError::Range {
            from: "2026-12-02T00:00:00.000Z".to_owned(),
            to: "2026-12-01T00:00:00.000Z".to_owned(),
        },
    };

    let app_error = storage_to_app_error(stored, StorageFamily::ActivityLogReads);

    assert_eq!(app_error.code, ErrorCode::Validation);
    assert_eq!(
        app_error.params.get("reason").map(String::as_str),
        Some(
            "inverted date range: 2026-12-02T00:00:00.000Z is later than \
             2026-12-01T00:00:00.000Z"
        )
    );
    assert!(!app_error.params.is_empty());
    assert!(app_error.details.is_none());
}

#[test]
fn a_settings_write_rejection_maps_to_validation_naming_the_key() {
    // Migrated from commands.rs: the store's own rejection of a write
    // value — the defense-in-depth twin of the command's validation
    // (normally pre-empted). The honest E_VALIDATION naming the key
    // and the reason.
    let stored = StorageError::Settings {
        key: "scan.max_depth".to_owned(),
        source: SettingsError::Range {
            value: 21,
            min: 1,
            max: 20,
        },
    };

    let app_error = storage_to_app_error(stored, StorageFamily::SettingsWrites);

    assert_eq!(app_error.code, ErrorCode::Validation);
    assert_eq!(app_error.message_key, "errors.validation");
    assert_eq!(
        app_error.params.get("key").map(String::as_str),
        Some("scan.max_depth")
    );
    assert!(
        app_error
            .params
            .get("reason")
            .is_some_and(|reason| reason.contains("21")),
        "the reason carries the store's own wording, got: {:?}",
        app_error.params
    );
}

#[test]
fn settings_write_refusals_carry_the_class_only_store_display_through() {
    // The defense-in-depth twin of the command's own boundary
    // (`cmd::rejected_setting`): the SettingsWrites arm hands the
    // store Display through verbatim; the hardcoded literals are the
    // independent oracle (T-660/D-634).
    use eunomia_store::settings::ShapeProblem;
    let cases: [(SettingsError, &str); 3] = [
        (
            SettingsError::Member,
            "the value is outside the allowed set",
        ),
        (
            SettingsError::Shape {
                problem: ShapeProblem::MissingEnabled,
            },
            "malformed object: missing field \"enabled\"",
        ),
        (
            SettingsError::Shape {
                problem: ShapeProblem::UnknownFields { count: 2 },
            },
            "malformed object: 2 unknown field(s)",
        ),
    ];
    for (source, expected_reason) in cases {
        let app_error = storage_to_app_error(
            StorageError::Settings {
                key: "default.extra_local".to_owned(),
                source,
            },
            StorageFamily::SettingsWrites,
        );
        assert_eq!(app_error.code, ErrorCode::Validation);
        assert_eq!(
            app_error.params.get("reason").map(String::as_str),
            Some(expected_reason)
        );
    }
}

#[test]
fn corrupt_settings_cells_map_to_class_only_diagnostics() {
    // Migrated from commands.rs: every SettingsError class a stored
    // cell can fail with — the D-037 fallback with the
    // `SettingsCorrupt` label and a fixed, class-only diagnostic;
    // never E_VALIDATION, never the stored value or key in `params`
    // or `os_message`.
    let cases: [(SettingsError, &str); 5] = [
        (
            SettingsError::Json(serde_json::from_str::<()>("nope").expect_err("must error")),
            "a stored settings value cell is not valid JSON",
        ),
        (
            SettingsError::Type {
                expected: "integer",
                found: "string",
            },
            "a stored settings value cell is the wrong JSON type",
        ),
        (
            SettingsError::Range {
                value: 9999,
                min: 1,
                max: 20,
            },
            "a stored settings value cell is outside its key's range",
        ),
        (
            SettingsError::Member,
            "a stored settings value cell is outside its key's vocabulary",
        ),
        (
            SettingsError::Shape {
                problem: eunomia_store::settings::ShapeProblem::UnknownFields { count: 1 },
            },
            "a stored settings value cell has the wrong object shape",
        ),
    ];
    for (source, expected) in cases {
        let app_error = storage_to_app_error(
            StorageError::Settings {
                key: "tampered.key".to_owned(),
                source,
            },
            StorageFamily::SettingsReads,
        );
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("SettingsCorrupt"));
        assert_eq!(details.os_message.as_deref(), Some(expected));
    }
}

#[test]
fn unreachable_storage_variants_map_to_the_family_fallback_with_the_stored_reason() {
    // Migrated from commands.rs: the store's error enum is wider than
    // what the command families' seams can produce (they run on an
    // OPEN, migrated database); the honest wire answer is the D-037
    // fallback with the family label and the variant's own reason —
    // a storage-level reason is infrastructure fact (a path and a
    // code) which rule 8 allows to travel. All three command
    // families answer the same envelope.
    let stored = || StorageError::Open {
        path: "/tmp/eunomia-t378/settings.db".into(),
        source: rusqlite::Error::InvalidQuery,
    };

    for family in [
        StorageFamily::SettingsWrites,
        StorageFamily::SettingsReads,
        StorageFamily::ActivityLogReads,
    ] {
        let app_error = storage_to_app_error(stored(), family);
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert_eq!(app_error.message_key, "errors.db_locked");
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("StorageError"));
        let message = details.os_message.expect("the reason is present");
        assert!(
            message.contains("failed to open or configure database at")
                && message.contains("/tmp/eunomia-t378/settings.db"),
            "the storage reason (path and class) travels, got: {message}"
        );
    }
}

#[test]
fn the_retention_pass_family_keeps_its_class_only_degrade_shapes() {
    // The retention pass's family verdicts (migrated from
    // retention.rs's own suite): the settings-key diagnostic (the key
    // is a machine-vocabulary dotted key, not stored user text), the
    // fixed action-log wording, and the class-word fallback for the
    // variants the pass's seams cannot produce — every arm the
    // `StorageError` label the D-037 envelope carries, class-only
    // text, the stored cell's own text never present.
    let settings = storage_to_app_error(
        StorageError::Settings {
            key: "log.max_entries".to_owned(),
            source: SettingsError::Json(
                serde_json::from_str::<()>("not json").expect_err("must error"),
            ),
        },
        StorageFamily::RetentionPass,
    );
    assert_eq!(settings.code.as_str(), "E_DB_LOCKED");
    let details = settings.details.expect("the fallback carries the reason");
    assert_eq!(details.os_kind.as_deref(), Some("StorageError"));
    let message = details.os_message.unwrap_or_default();
    assert!(
        message.contains("log.max_entries") && message.contains("corrupt cell"),
        "the diagnostic names the key and the class, got: {message:?}"
    );
    assert!(
        !message.contains("not json"),
        "the stored cell's own text must not travel, got: {message:?}"
    );

    let action_log = storage_to_app_error(
        StorageError::ActionLog {
            source: ActionLogError::Member { column: "action" },
        },
        StorageFamily::RetentionPass,
    );
    let details = action_log.details.expect("the fallback carries the reason");
    assert_eq!(
        details.os_message.as_deref(),
        Some("an action-log read failed (corrupt cell or version skew, D-039)")
    );

    let permissions = storage_to_app_error(
        StorageError::Permissions {
            path: "/data/db.sqlite3".into(),
            source: std::io::Error::from_raw_os_error(13),
        },
        StorageFamily::RetentionPass,
    );
    assert_eq!(permissions.code.as_str(), "E_DB_LOCKED");
    let details = permissions
        .details
        .expect("the fallback carries the reason");
    assert_eq!(
        details.os_message.as_deref(),
        Some("a storage failure of class permissions (no further detail recorded)")
    );
}

// ---------------------------------------------------------------------------
// BuildSnapshotError
// ---------------------------------------------------------------------------

#[test]
fn the_snapshot_mapper_pins_its_four_arms() {
    // Migrated from dirty_recalc.rs's own suite: the corrupt library
    // cell, the write-path fallback (now the `Instructions` family's
    // per-outcome litany — D-564's reading, the literal migrated with
    // the pin), the heading-level decoder drift, and the
    // graph-validation arm.
    let corrupt = build_snapshot_to_app_error(BuildSnapshotError::Library(LibraryError::Member {
        column: "state",
    }));
    assert_eq!(corrupt.code, ErrorCode::DbLocked);
    assert_eq!(corrupt.message_key, "errors.db_locked");
    assert!(corrupt.params.is_empty());
    let details = corrupt.details.expect("the details carry the cause");
    assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
    assert_eq!(
        details.os_message.as_deref(),
        Some("a stored state cell is outside its vocabulary")
    );

    let write_path =
        build_snapshot_to_app_error(BuildSnapshotError::Library(LibraryError::NotFound {
            id: STORED_ID.to_owned(),
        }));
    assert_eq!(write_path.code, ErrorCode::DbLocked);
    assert!(write_path.params.is_empty());
    let details = write_path.details.expect("the details carry the cause");
    assert_eq!(details.os_kind.as_deref(), Some("LibraryError"));
    assert_eq!(
        details.os_message.as_deref(),
        Some("a by-id write outcome reached a command that does not map it")
    );
    let message = details.os_message.expect("checked above");
    assert!(
        !message.contains(STORED_ID),
        "no stored id travels in the diagnostic, got: {message}"
    );

    let heading_level = build_snapshot_to_app_error(BuildSnapshotError::HeadingLevel(
        eunomia_core::library::InvalidHeadingLevel { value: 7 },
    ));
    assert_eq!(heading_level.code, ErrorCode::DbLocked);
    let details = heading_level.details.expect("the details carry the cause");
    assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
    assert_eq!(
        details.os_message.as_deref(),
        Some(
            "a stored heading level is outside 2..=6: \
             invalid heading level 7: headings are levels 2 to 6"
        )
    );

    let invalid = build_snapshot_to_app_error(BuildSnapshotError::Invalid(
        eunomia_core::snapshot::SnapshotError::UnknownProject,
    ));
    assert_eq!(invalid.code, ErrorCode::DbLocked);
    let details = invalid.details.expect("the details carry the cause");
    assert_eq!(details.os_kind.as_deref(), Some("SnapshotInvalid"));
    assert_eq!(
        details.os_message.as_deref(),
        Some(
            "the assembled snapshot is inconsistent: an assignment references \
             a project missing from the snapshot"
        )
    );
}

#[test]
fn the_core_items_mapper_pins_both_level_refusal_arms() {
    // T-682/D-640: the heading commands' belt-two mapper — the range
    // arm shares the snapshot sentence (the `HeadingLevel` arm above),
    // the NULL arm rides the `Member` class for the `heading_level`
    // column. Literal oracles, class-only envelopes.
    let range = core_items_to_app_error(CoreItemsError::Level(
        eunomia_core::library::InvalidHeadingLevel { value: 9 },
    ));
    assert_eq!(range.code, ErrorCode::DbLocked);
    assert_eq!(range.message_key, "errors.db_locked");
    assert!(range.params.is_empty());
    let details = range.details.expect("the details carry the cause");
    assert_eq!(details.os_code, None);
    assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
    assert_eq!(
        details.os_message.as_deref(),
        Some(
            "a stored heading level is outside 2..=6: \
             invalid heading level 9: headings are levels 2 to 6"
        )
    );

    let missing = core_items_to_app_error(CoreItemsError::Missing(LibraryError::Member {
        column: "heading_level",
    }));
    assert_eq!(missing.code, ErrorCode::DbLocked);
    assert_eq!(missing.message_key, "errors.db_locked");
    assert!(missing.params.is_empty());
    let details = missing.details.expect("the details carry the cause");
    assert_eq!(details.os_code, None);
    assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
    assert_eq!(
        details.os_message.as_deref(),
        Some("a stored heading_level cell is outside its vocabulary")
    );
}

// ---------------------------------------------------------------------------
// The structural unity pin (T-591, the D-149 one-spelling law for the
// store mappers)
// ---------------------------------------------------------------------------

#[test]
fn the_store_error_mappers_have_exactly_one_spelling_in_store_errors() {
    // The mapper census oracle (the card's acceptance, machine-run):
    // every workspace `.rs` source (comments stripped — the shared
    // reader, D-263's CRLF-safe fold), with the `*_tests.rs` files
    // exempt (cfg(test) code never ships, and this pin's own needle
    // text lives here). The needle is a LINE carrying BOTH a store
    // error enum name (`LibraryError`, `RevisionError`,
    // `StorageError`, `BuildSnapshotError`) and an `-> AppError`
    // return — the signature shape every mapper the consolidation
    // deleted carried (the thirteen one-line old spellings, plus the
    // fourteenth wrapped one in the snapshot mapper; any future
    // per-module copy). `LibraryFieldError` is deliberately not a
    // needle: it is an `eunomia-core` enum whose per-command-field
    // mappers stay in their modules by ruling (D-564 reading 4), and
    // it does not contain the `LibraryError` needle as a substring.
    // Recorded blind spots, the D-274 unity pin's own: a renamed
    // parameter or a multi-line signature slips the line needle (the
    // pre-consolidation seed helper's wrapped signature does exactly
    // that — it is cfg(test) plumbing whose signature happens to
    // wrap; the file-name rule below does NOT cover its file, so
    // only the wrapping keeps it outside the needle).
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let enum_needles = [
        "LibraryError",
        "RevisionError",
        "StorageError",
        "BuildSnapshotError",
    ];
    let mut homes = Vec::new();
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
        let hits = stripped
            .lines()
            .filter(|line| {
                line.contains("-> AppError") && enum_needles.iter().any(|n| line.contains(n))
            })
            .count();
        if hits > 0 {
            homes.push((file.clone(), hits));
        }
    }

    // Assert: exactly one home — `store_errors.rs` — with exactly the
    // four mapper signatures (one per store enum: library, revision,
    // storage, build snapshot). A fifth line is a new mapper over one
    // of these enums spelled outside the family parameter (or a new
    // store enum joining the seam — either way a conscious edit of
    // this pin); an entry anywhere else is the drift class T-591
    // closed: route the arm through the seam instead. Compared as
    // `PathBuf`s, never separator-joined strings (the Windows leg
    // rule the D-274 pin records).
    let expected = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("store_errors.rs");
    assert_eq!(
        homes,
        vec![(expected, 4)],
        "the store-error mappers must have exactly one spelling — four \
         signatures in store_errors.rs; a second home (or a fifth \
         signature) is a re-diverged per-module copy: route the arm \
         through the seam instead"
    );
}
