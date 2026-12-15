//! The instruction lifecycle bodies (T-328, D-188; the audit's
//! part-4 P2 split, T-593/D-565): the four `instruction_*` command
//! impls and their shared helpers — the row read, the field-refusal
//! mappings, the D-188 section rule, the version recording and the
//! journal entry — moved out of `commands.rs` (the thin commands stay
//! there). The five D-188 readings move verbatim.

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};

use eunomia_core::block_markers::{BEGIN_MARKER, END_MARKER, MarkerLine};
use eunomia_core::library::InstructionState;
use eunomia_core::library_validators::{
    LibraryFieldError, validate_instruction_title, validate_variant_text,
};
use eunomia_core::version_snapshot::{
    instruction_snapshot, instruction_snapshot_hash, variant_snapshot, variant_snapshot_hash,
};
use eunomia_store::action_log::{Action, Entity, EntityType};
use eunomia_store::library::{
    ItemKind, ItemScope, ItemState, ItemUpdate, LibraryItem, NewLibraryItem, NewVariant, Variant,
};
use eunomia_store::library_versions::{
    InstructionOp, Recorded, VariantOp, record_instruction, record_variant,
};
use eunomia_store::settings::SettingKey;

use crate::app_support::{
    bounded_echo, managed_db, projects_store_to_app_error, rejected_field, wire_i32,
};
use crate::errors::{AppError, ErrorCode};
use crate::library_tree::{LibraryInstructionEntry, LibraryRead, single_instruction_row};
use crate::store_errors::{
    LibraryFamily, RevisionFamily, StorageFamily, library_to_app_error, revision_to_app_error,
    storage_to_app_error,
};

/// The `instruction_create` answer: the identities the created pair
/// carries plus the placement the row took — the ids are what every
/// later library command (`instruction_update`, `instruction_hide`,
/// the variant commands, `assignment_set`) addresses, and the
/// position pins where in the §6.4 sequence the new row landed. The
/// `library_get` read refreshes the tree; this DTO stays the minimal
/// create receipt (the `ScanCommitEntry` minimal-payload rule).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct InstructionCreated {
    /// The created instruction's row id (UUIDv7 TEXT, DB-002).
    pub(crate) instruction_id: String,
    /// The created main variant's row id — LIB-002's pair: the dialog
    /// always creates the instruction WITH its `Main` variant.
    pub(crate) variant_id: String,
    /// The stored `position` of the new instruction (DB-011), the
    /// placement the D-188 section rule chose — `i32` on the wire
    /// (specta forbids 64-bit integers; the table's row count always
    /// fits, the `AddedProject.sort_order` decision).
    pub(crate) position: i32,
}

/// The body of [`instruction_create`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
pub(crate) async fn instruction_create_impl<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    text: String,
    section: Option<String>,
) -> Result<InstructionCreated, AppError> {
    // §6.9 first, before any database is resolved (D-076's split: the
    // field rules are core's, the wire envelope is the command's).
    // The name validator returns the TRIMMED form — the stored form
    // (the D-075 contract). The text is validated unchanged: the store
    // owns the save-time CRLF fold, so the validator measures the
    // caller's own spelling. DB-016's marker line is its own §10 row
    // here (E_CONTENT_RESERVED), everything else the E_VALIDATION
    // field envelope.
    let sent_name = name;
    let name = validate_instruction_title(&sent_name)
        .map_err(|error| rejected_title_field(&sent_name, &error))?;
    validate_variant_text(&text).map_err(rejected_text_field)?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            // The D-188 section rule, computed over the ordered list
            // the store's own read serves — BEFORE the row exists: the
            // target is a position in `1..=M+1` (M = the current row
            // count).
            let target = section_target(transaction, section.as_deref())?;
            // The create pair (LIB-002): the instruction and its main
            // variant in this one transaction — DB-010's constructive
            // half is the composition itself (the store module docs).
            let item = eunomia_store::library::create_item(
                transaction,
                &NewLibraryItem::Instruction { title: &name },
            )
            .map_err(|error| {
                library_to_app_error(
                    error,
                    LibraryFamily::InstructionWrites {
                        sent_name: name.clone(),
                    },
                )
            })?;
            let variant = eunomia_store::library::create_variant(
                transaction,
                &NewVariant {
                    instruction_id: &item.id,
                    name: "Main",
                    content: &text,
                    is_main: true,
                },
            )
            .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            // The placement: `create_item` appended at the table end
            // (`M + 1`); a target short of that moves the row through
            // the store's own renumbering (DB-011 stays dense).
            let placed = if item.position != target {
                eunomia_store::library::move_item(transaction, &item.id, target)
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?
            } else {
                item
            };
            // The versions (ALG-070/071): one `create` row per entity —
            // the T-084 DoD's pair — with the §6.5 limit read in this
            // same transaction (ALG-072's caller contract, D-188).
            let max_revisions = history_max_revisions(transaction)?;
            record_instruction_version(transaction, &placed, InstructionOp::Create, max_revisions)?;
            record_variant_version(transaction, &variant, VariantOp::Create, max_revisions)?;
            // LOG-001…004 (D-051): the pair's birth is ONE user action
            // — one entry naming the instruction.
            journal_instruction(transaction, mirror, Action::InstructionCreated, &placed.id)?;
            Ok(InstructionCreated {
                instruction_id: placed.id,
                variant_id: variant.id,
                position: wire_i32(
                    placed.position,
                    "the library's row count fits the wire's i32",
                ),
            })
        })
        .await
}

/// The body of [`instruction_update`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
pub(crate) async fn instruction_update_impl<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    name: String,
) -> Result<LibraryInstructionEntry, AppError> {
    // §6.9 first (D-076), the same envelope shape as the create's.
    let sent_name = name;
    let name = validate_instruction_title(&sent_name)
        .map_err(|error| rejected_title_field(&sent_name, &error))?;
    let database = managed_db(&app)?;
    let read = database
        .run_with_mirror(move |transaction, mirror| {
            // The rename's own by-id read: MAIN-015's identity split
            // (a heading's rename is `heading_update`, §7.10) and the
            // verified no-op's comparison input.
            let item = instruction_of(transaction, &id)?;
            // D-188's verified no-op: the validated name equals the
            // stored title — nothing changed, so nothing is written,
            // recorded or journaled (the D-115 precedent; the store
            // would restamp `updated_at` for a present field, and the
            // ALG-070 hash gate would only suppress the version row).
            // The ANSWER is still the row: the current state equals
            // the post-state here, so the served row is the honest
            // answer (T-379).
            if item.title == name {
                return instruction_row_read(transaction, item);
            }
            let updated = eunomia_store::library::update_item(
                transaction,
                &id,
                &ItemUpdate {
                    title: Some(name.as_str()),
                    heading_level: None,
                },
            )
            .map_err(|error| {
                library_to_app_error(
                    error,
                    LibraryFamily::InstructionWrites {
                        sent_name: name.clone(),
                    },
                )
            })?;
            // The `update` version (ALG-070/071): the pre-check above
            // skipped the byte-equal title, and a different title is a
            // different snapshot hash — a real rename always records.
            let max_revisions = history_max_revisions(transaction)?;
            record_instruction_version(
                transaction,
                &updated,
                InstructionOp::Update,
                max_revisions,
            )?;
            journal_instruction(transaction, mirror, Action::InstructionChanged, &updated.id)?;
            // The answer's row, gathered in THIS transaction — the row
            // and the write are one snapshot unit (T-379's atomicity
            // reading; [`instruction_row_read`] names the mechanics).
            instruction_row_read(transaction, updated)
        })
        .await?;
    single_instruction_row(read)
}

/// The body of [`instruction_hide`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
pub(crate) async fn instruction_hide_impl<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<LibraryInstructionEntry, AppError> {
    let database = managed_db(&app)?;
    let read = database
        .run_with_mirror(move |transaction, mirror| {
            let item = instruction_of(transaction, &id)?;
            // D-188's verified no-op: an already-hidden instruction
            // hides nothing. The store's own idempotence would write
            // nothing anyway; the version and the journal skip the
            // re-run of a transition that did not happen (a
            // double-clicked eye button converges to one entry). The
            // ANSWER is still the row — the current (hidden) state
            // equals the post-state (T-379).
            if item.state == ItemState::Hidden {
                return instruction_row_read(transaction, item);
            }
            let hidden = eunomia_store::library::hide_item(transaction, &id)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            let max_revisions = history_max_revisions(transaction)?;
            record_instruction_version(transaction, &hidden, InstructionOp::Hide, max_revisions)?;
            journal_instruction(transaction, mirror, Action::InstructionHidden, &hidden.id)?;
            // The answer's row in the post-hide state, gathered in
            // this same transaction (T-379).
            instruction_row_read(transaction, hidden)
        })
        .await?;
    single_instruction_row(read)
}

/// The body of [`instruction_restore`], split so the one logging edge
/// covers every failure path (the `activity_list` shape).
pub(crate) async fn instruction_restore_impl<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<LibraryInstructionEntry, AppError> {
    let database = managed_db(&app)?;
    let read = database
        .run_with_mirror(move |transaction, mirror| {
            let item = instruction_of(transaction, &id)?;
            // The verified no-op twin: an active instruction restores
            // nothing (a heading is already refused above — it can
            // never be hidden). The ANSWER is still the row — the
            // current (active) state equals the post-state (T-379).
            if item.state == ItemState::Active {
                return instruction_row_read(transaction, item);
            }
            // §6.9's clause surfaces here (D-076): a visible NOCASE
            // twin may have taken the name while the row was hidden —
            // the store refuses the restore; the envelope stays
            // class-only (the stored title never travels, SEC-008's
            // rule for arbitrary stored text).
            let restored = eunomia_store::library::restore_item(transaction, &id)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            let max_revisions = history_max_revisions(transaction)?;
            record_instruction_version(
                transaction,
                &restored,
                InstructionOp::Restore,
                max_revisions,
            )?;
            journal_instruction(
                transaction,
                mirror,
                Action::InstructionRestored,
                &restored.id,
            )?;
            // The answer's row in the post-restore state, gathered in
            // this same transaction (T-379).
            instruction_row_read(transaction, restored)
        })
        .await?;
    single_instruction_row(read)
}

// ---- The shared helpers of the four instruction commands (T-328) ----

/// Gathers the four facts the ONE row's assembly needs — inside the
/// command's own transaction, so the row and the write are one
/// snapshot unit (T-379's atomicity reading: no second transaction
/// between the write and the answer's read). The item is already in
/// hand — the store's own mutators return the updated row and the
/// no-op arms hold the current one — so this carries it, not a
/// re-read. The other three facts are read BY INSTRUCTION (D-619):
/// the store's by-instruction readers return exactly this row's
/// active variants and its active projects' assignments — the
/// identical subsequences the whole-table reads filtered to this
/// instruction — and the projects the answer labels are fetched
/// by id, one indexed point read per assignment of this
/// instruction. The assembly over this one-row read is
/// [`library_get`]'s own ([`single_instruction_row`]), so the
/// answer is the same row type with the same facts; the cost is
/// bounded by this instruction's own variants, assignments and
/// their projects, not by the matrix (rule 6).
fn instruction_row_read(
    transaction: &rusqlite::Transaction<'_>,
    item: eunomia_store::library::LibraryItem,
) -> Result<LibraryRead, AppError> {
    let variants =
        eunomia_store::library::list_active_variants_for_instruction(transaction, &item.id)
            .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
    let assignments = eunomia_store::library::list_assignments_for_active_projects_for_instruction(
        transaction,
        &item.id,
    )
    .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
    // Only the assigned projects enter the read — the assembly
    // labels this row from them (an unassigned active project has
    // no label to derive). The assignments query already JOINs
    // active projects in this same transaction snapshot; the
    // by-id reads recover their rows and the `Active` filter
    // keeps the old active-list map semantics exactly.
    let mut projects = Vec::with_capacity(assignments.len());
    for assignment in &assignments {
        if let Some(project) = eunomia_store::projects::get(transaction, &assignment.project_id)
            .map_err(projects_store_to_app_error)?
            && project.state == eunomia_store::projects::ProjectState::Active
        {
            projects.push(project);
        }
    }
    Ok(LibraryRead {
        items: vec![item],
        variants,
        projects,
        assignments,
    })
}

/// Maps the §6.9 title validator's rejection onto the wire (D-076):
/// the `rejected_field` shape — `E_VALIDATION`, the `name` field, the
/// caller's own input (bounded) as the value, and the validator's own
/// class-only reason (lengths and indices, never the content).
fn rejected_title_field(sent: &str, error: &LibraryFieldError) -> AppError {
    rejected_field("name", &bounded_echo(sent), &error.to_string())
}

/// Maps the §6.9 variant-text validator's rejection onto the wire.
/// DB-016's marker line is its own §10 row (`E_CONTENT_RESERVED`,
/// with the D-19 literal and the built form's 1-based line number);
/// every other arm is the `E_VALIDATION` field envelope — with NO
/// value echo: the instruction TEXT is the one thing SEC-008 keeps
/// out of logs and envelopes alike, and the validator's reason
/// already carries the length or the index.
fn rejected_text_field(error: LibraryFieldError) -> AppError {
    match error {
        LibraryFieldError::ReservedContent { line, marker } => {
            let mut app_error = AppError::new(ErrorCode::ContentReserved);
            app_error
                .params
                .insert("field".to_owned(), "text".to_owned());
            app_error.params.insert(
                "marker".to_owned(),
                match marker {
                    MarkerLine::Begin => BEGIN_MARKER,
                    MarkerLine::End => END_MARKER,
                }
                .to_owned(),
            );
            app_error.params.insert("line".to_owned(), line.to_string());
            app_error
        }
        other => {
            let mut app_error = AppError::new(ErrorCode::Validation);
            app_error
                .params
                .insert("field".to_owned(), "text".to_owned());
            app_error
                .params
                .insert("reason".to_owned(), other.to_string());
            app_error
        }
    }
}

/// The D-188 section rule's target position: the end of the picked
/// heading's ALG-060 range — the position of the first heading of
/// level `<=` its own that follows it, or the table end — or, for the
/// root pick (`None`), the end of the prefix before the FIRST heading
/// (ALG-021: the only place an instruction has no heading above it;
/// with no headings the whole table is root). The rejected
/// alternative, a raw `position` integer, is recorded in D-188.
///
/// The lookup rides the store's own ordered list (the `list_items`
/// read, position-ordered — the `exclusion_remove` by-id-through-
/// the-list precedent); the list walk is one linear pass, the same
/// cost class as the `move_item` renumbering the placement itself
/// pays (rule 6).
fn section_target(
    transaction: &rusqlite::Transaction<'_>,
    section: Option<&str>,
) -> Result<i64, AppError> {
    let items = eunomia_store::library::list_items(transaction, ItemScope::All)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
    // The position AFTER the current last row — where `create_item`
    // appends, and the target when no boundary follows.
    let table_end = items.len() as i64 + 1;
    let target = match section {
        Some(id) => {
            let heading = items.iter().find(|item| item.id == id).ok_or_else(|| {
                rejected_field("section", &bounded_echo(id), "no row with this id")
            })?;
            if heading.kind != ItemKind::Heading {
                return Err(rejected_field(
                    "section",
                    &bounded_echo(id),
                    "a section must be a heading row (MAIN-015)",
                ));
            }
            // The store's decoder guarantees a heading's level (the
            // §6.2 kind/level matrix); a `None` here is a decode
            // drift, not a data state.
            let level = heading
                .heading_level
                .expect("a heading row always carries its level");
            items
                .iter()
                .find(|item| {
                    item.kind == ItemKind::Heading
                        && item.position > heading.position
                        && item.heading_level.is_some_and(|next| next <= level)
                })
                .map(|next| next.position)
                .unwrap_or(table_end)
        }
        None => items
            .iter()
            .find(|item| item.kind == ItemKind::Heading)
            .map(|first| first.position)
            .unwrap_or(table_end),
    };
    Ok(target)
}

/// The by-id read the three id-addressed commands share: the row must
/// exist and be an instruction (MAIN-015's identity split — a heading
/// row answers the typed `E_VALIDATION` refusal of the `id` field,
/// never a store error or a silent rename/hide of the wrong kind).
fn instruction_of(
    transaction: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<LibraryItem, AppError> {
    let item = eunomia_store::library::get_item(transaction, id)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?
        .ok_or_else(|| rejected_field("id", &bounded_echo(id), "no instruction with this id"))?;
    if item.kind != ItemKind::Instruction {
        return Err(rejected_field(
            "id",
            &bounded_echo(id),
            "the row is a heading; headings have no instruction lifecycle (MAIN-015)",
        ));
    }
    Ok(item)
}

/// `history.max_revisions` read in the operation's own transaction
/// (ALG-072's caller contract, D-188) through the store's typed
/// accessor (D-537): the §6.5-validated value the prune runs on — the
/// settings store owns the range (10–1000) and the key→kind pairing,
/// this seam only hands the number on. A corrupt stored cell surfaces
/// through the settings read mapper (class-only diagnostic, never
/// the stored value).
pub(crate) fn history_max_revisions(
    transaction: &rusqlite::Transaction<'_>,
) -> Result<i64, AppError> {
    eunomia_store::settings::get_int(transaction, SettingKey::HistoryMaxRevisions)
        .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))
}

/// Records the instruction's version (§9.8 ALG-070/071) for the row's
/// current title and state: the T-055 snapshot pair built over the
/// just-saved row, `op` naming the user action. The hash gate (a
/// byte-equal snapshot records nothing) and the ALG-072 prune are the
/// recording service's own.
fn record_instruction_version(
    transaction: &rusqlite::Transaction<'_>,
    item: &LibraryItem,
    op: InstructionOp,
    max_revisions: i64,
) -> Result<Recorded, AppError> {
    let state = match item.state {
        ItemState::Active => InstructionState::Active,
        ItemState::Hidden => InstructionState::Hidden,
    };
    let snapshot = instruction_snapshot(&item.title, state);
    let hash = instruction_snapshot_hash(&item.title, state);
    record_instruction(transaction, &item.id, op, &snapshot, &hash, max_revisions)
        .map_err(|error| revision_to_app_error(error, RevisionFamily::Recording))
}

/// The variant twin of [`record_instruction_version`]: the snapshot
/// pair over the variant's name and text (the store's own folded
/// stored form — what DB-006 measures is what the snapshot carries).
fn record_variant_version(
    transaction: &rusqlite::Transaction<'_>,
    variant: &Variant,
    op: VariantOp,
    max_revisions: i64,
) -> Result<Recorded, AppError> {
    let snapshot = variant_snapshot(&variant.name, &variant.content);
    let hash = variant_snapshot_hash(&variant.name, &variant.content);
    record_variant(
        transaction,
        &variant.id,
        op,
        &snapshot,
        &hash,
        max_revisions,
    )
    .map_err(|error| revision_to_app_error(error, RevisionFamily::Recording))
}

/// Writes one library lifecycle journal entry (LOG-001…004, D-051)
/// inside the operation's own transaction: the instruction action at
/// info/user/ok, the instruction's id as the entity — the identity
/// the Activity window's Library group filters on — and records it
/// into the transaction's mirror buffer (T-324/D-228: the flush rides
/// the commit). A refusal is the command's `Err`, never a journal
/// entry. The entry's shape is the D-051 activity row, spelled once
/// in [`crate::journal::info_user_ok`] (D-633); this helper stays as
/// the domain shorthand that fixes the Instruction entity.
fn journal_instruction(
    transaction: &rusqlite::Transaction<'_>,
    mirror: &mut crate::journal_mirror::MirrorBuffer,
    action: Action,
    instruction_id: &str,
) -> Result<(), AppError> {
    crate::journal::info_user_ok(
        transaction,
        mirror,
        action,
        Some(Entity {
            kind: EntityType::Instruction,
            id: instruction_id,
        }),
        None,
        None,
        None,
    )
}

// The revision recording mapper this module once spelled
// (`revision_store_to_app_error`) is
// `crate::store_errors::revision_to_app_error` with the
// `RevisionFamily::Recording` family since T-591.

#[cfg(test)]
mod tests {
    //! The instruction commands' pure mapping seams (T-328) — moved
    //! from `commands.rs`'s test module with the bodies (T-593/D-565).

    use super::*;
    use crate::errors::ErrorCode;
    use eunomia_core::library_validators::LibraryFieldError;

    // ---- The instruction commands' pure mapping seams (T-328) -------

    #[test]
    fn a_marker_line_rejection_is_its_own_section_10_code_with_the_line_facts() {
        // Arrange: the DB-016 arm of `validate_variant_text`, both D-19
        // literals — the only §10 row whose action text says "Remove
        // the reserved marker line".
        let cases = [
            (MarkerLine::Begin, BEGIN_MARKER),
            (MarkerLine::End, END_MARKER),
        ];

        for (marker, literal) in cases {
            // Act
            let app_error =
                rejected_text_field(LibraryFieldError::ReservedContent { line: 3, marker });

            // Assert: `E_CONTENT_RESERVED` with the field, the literal
            // (a fixed app constant, not user content) and the 1-based
            // line — no value echo (SEC-008 keeps the text out).
            assert_eq!(app_error.code, ErrorCode::ContentReserved);
            assert_eq!(app_error.message_key, "errors.content_reserved");
            assert_eq!(
                app_error.params.get("field").map(String::as_str),
                Some("text")
            );
            assert_eq!(
                app_error.params.get("marker").map(String::as_str),
                Some(literal)
            );
            assert_eq!(app_error.params.get("line").map(String::as_str), Some("3"));
            assert!(
                !app_error.params.contains_key("value"),
                "the instruction text never rides the envelope"
            );
        }
    }

    #[test]
    fn a_plain_text_rejection_is_the_validation_envelope_without_a_value() {
        // Arrange & Act: a non-marker §6.9 text arm (the DB-006 length
        // ceiling — the class of a 300 000-character save).
        let app_error =
            rejected_text_field(LibraryFieldError::VariantTextTooLong { length: 300_000 });

        // Assert: the E_VALIDATION field envelope, field and reason
        // only — the length is in the reason, the text itself never
        // travels (SEC-008).
        assert_eq!(app_error.code, ErrorCode::Validation);
        assert_eq!(app_error.message_key, "errors.validation");
        assert_eq!(
            app_error.params.get("field").map(String::as_str),
            Some("text")
        );
        assert!(
            app_error.params.contains_key("reason"),
            "the validator's own class-only reason travels"
        );
        assert!(
            !app_error.params.contains_key("value"),
            "the instruction text never rides the envelope"
        );
    }
}
