//! The Assignments module's three commands (spec §7.10, T-331):
//! `assignment_set`, `assignments_bulk` and `assignment_set_custom`.
//!
//! Every write runs ONE `Db::run` transaction (D-037): the assignment
//! mutation and its single `assignment.changed` journal entry commit or
//! roll back together. These are library edits, so SYS-005 does not gate
//! them. No command opens or writes a project file (OUT-010).
//!
//! D-125's current custom-text model replaces the absorbed card's removed
//! `variant_fork_for_project`: custom text lives on the assignment itself,
//! never in a cloned variant. `assignment_set_custom` carries the cell's
//! mode (MAIN-034, D-203 reading 4d): `replace` — the default — stores
//! the text alone (MAIN-007), `extend` keeps the cell's base variant
//! beside the supplement (§6.2's third shape; the build composes the two
//! by ALG-023). Bulk work is linear in the number of unique
//! requested row/column pairs plus the active-variant scan (when no variant
//! is supplied) and validated text length; each pair uses indexed store
//! reads/writes. Each deduplicated list is capped at [`MAX_BULK_IDS`]
//! before the database resolves (D-551 reading 3) — the instruction ×
//! project product, and with it the one transaction on the one
//! connection, is bounded.

use std::collections::{HashMap, HashSet};

use eunomia_core::assignment::{
    Assignment as CoreAssignment, AssignmentTarget as CoreAssignmentTarget,
};
use eunomia_core::library::VariantId;
use eunomia_core::library_validators::{LibraryFieldError, validate_variant_text};
use eunomia_store::action_log::{Action, Details, Entity, EntityType};
use eunomia_store::library::{
    Assignment, AssignmentTarget, ItemKind, NewAssignment, VariantState, assign, get_assignment,
    get_item, get_variant, list_active_variants, list_variants, reassign, set_custom, unassign,
};
use eunomia_store::projects;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};

use crate::app_support::{managed_db, projects_store_to_app_error};
use crate::errors::{AppError, ErrorCode, d037_fallback};
use crate::logging;
use crate::store_errors::{LibraryFamily, field_refusal, library_to_app_error};

/// The cell's mode on the `assignment_set_custom` wire (§7.10, D-203
/// reading 4d): `replace` (the default — the text is the whole cell
/// output, no variant reference) or `extend` (the cell keeps its base
/// variant beside the supplement text, §6.2's third shape).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum CustomTextMode {
    /// The text is the whole cell output; the row stores no variant.
    Replace,
    /// The cell keeps its base variant; ALG-023 composes base +
    /// supplement.
    Extend,
}

impl CustomTextMode {
    /// Maps the wire mode onto the store's `set_custom` mode.
    fn into_store(self) -> eunomia_store::library::CustomMode {
        match self {
            Self::Replace => eunomia_store::library::CustomMode::Replace,
            Self::Extend => eunomia_store::library::CustomMode::Extend,
        }
    }
}

/// One assignment row as it stands after the command. The row's
/// identity and content target are the canonical core [`CoreAssignment`]
/// (flattened onto the wire — the generated TS fields and JSON keys are
/// unchanged, T-684/D-655); the two DB-002 stamps ride beside it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct AssignmentRecord {
    /// The assigned project, instruction and content target.
    #[serde(flatten)]
    pub(crate) assignment: CoreAssignment,
    /// Creation time, DB-002 UTC.
    pub(crate) created_at: String,
    /// Last real write of this row, DB-002 UTC.
    pub(crate) updated_at: String,
}

impl AssignmentRecord {
    fn from_store(assignment: Assignment) -> Self {
        let target = match assignment.target {
            AssignmentTarget::Variant(variant_id) => {
                CoreAssignmentTarget::Variant(VariantId::new(variant_id))
            }
            AssignmentTarget::Custom(custom_text) => CoreAssignmentTarget::Custom(custom_text),
            AssignmentTarget::Extend { base, supplement } => CoreAssignmentTarget::Extend {
                base: VariantId::new(base),
                supplement,
            },
        };
        Self {
            assignment: CoreAssignment {
                project_id: eunomia_core::project::ProjectId::new(assignment.project_id),
                instruction_id: eunomia_core::library::ItemId::new(assignment.instruction_id),
                target,
            },
            created_at: assignment.created_at,
            updated_at: assignment.updated_at,
        }
    }
}

/// One project/instruction pair returned by a bulk operation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct AssignmentPair {
    /// The project that already carried the instruction.
    pub(crate) project_id: String,
    /// The instruction already assigned to that project.
    pub(crate) instruction_id: String,
}

/// The measured result of one bulk operation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct BulkAssignmentResult {
    /// How many assignment rows were inserted, changed or removed.
    pub(crate) changed: u32,
    /// Existing pairs left untouched, in request order (including custom
    /// cells, which bulk operations never rewrite).
    pub(crate) already_assigned: Vec<AssignmentPair>,
}

// The shared `E_VALIDATION` no-echo refusal builder
// (`crate::store_errors::field_refusal`) is imported above since
// T-591; this module's byte-identical private copy is deleted, and
// the library store mapper this module once spelled
// (`store_error`) is `crate::store_errors::library_to_app_error`
// with the `LibraryFamily::Assignments` family.

fn custom_text_error(error: LibraryFieldError) -> AppError {
    match error {
        LibraryFieldError::VariantTextTooLong { length } => {
            let mut refusal =
                field_refusal("custom_text", "custom text is at most 262144 characters");
            refusal
                .params
                .insert("length".to_owned(), length.to_string());
            refusal
        }
        LibraryFieldError::VariantTextNul { index } => {
            let mut refusal = field_refusal("custom_text", "custom text must not contain NUL");
            refusal.params.insert("index".to_owned(), index.to_string());
            refusal
        }
        LibraryFieldError::ReservedContent { line, marker } => {
            let mut refusal = AppError::new(ErrorCode::ContentReserved);
            refusal
                .params
                .insert("field".to_owned(), "custom_text".to_owned());
            refusal.params.insert("line".to_owned(), line.to_string());
            refusal.params.insert(
                "marker".to_owned(),
                match marker {
                    eunomia_core::block_markers::MarkerLine::Begin => {
                        eunomia_core::block_markers::BEGIN_MARKER
                    }
                    eunomia_core::block_markers::MarkerLine::End => {
                        eunomia_core::block_markers::END_MARKER
                    }
                }
                .to_owned(),
            );
            refusal
        }
        _ => d037_fallback(
            "LibraryFieldError",
            "a different library field validator outcome reached a custom-text command",
        ),
    }
}

fn ensure_project(
    transaction: &rusqlite::Transaction<'_>,
    project_id: &str,
) -> Result<(), AppError> {
    projects::get(transaction, project_id)
        .map_err(projects_store_to_app_error)?
        .ok_or_else(|| field_refusal("project_id", "no project has this id"))?;
    Ok(())
}

fn ensure_instruction(
    transaction: &rusqlite::Transaction<'_>,
    instruction_id: &str,
) -> Result<(), AppError> {
    let item = get_item(transaction, instruction_id)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?
        .ok_or_else(|| field_refusal("instruction_id", "no instruction has this id"))?;
    if item.kind != ItemKind::Instruction {
        return Err(field_refusal(
            "instruction_id",
            "a heading has no assignment cell",
        ));
    }
    Ok(())
}

fn ensure_pair(
    transaction: &rusqlite::Transaction<'_>,
    project_id: &str,
    instruction_id: &str,
) -> Result<(), AppError> {
    ensure_project(transaction, project_id)?;
    ensure_instruction(transaction, instruction_id)
}

fn active_main(
    transaction: &rusqlite::Transaction<'_>,
    instruction_id: &str,
) -> Result<String, AppError> {
    list_variants(transaction, instruction_id)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?
        .into_iter()
        .find(|variant| variant.is_main && variant.state == VariantState::Active)
        .map(|variant| variant.id)
        .ok_or_else(|| {
            field_refusal(
                "instruction_id",
                "the instruction has no active main variant (DB-010)",
            )
        })
}

fn ensure_assignable(
    transaction: &rusqlite::Transaction<'_>,
    instruction_id: &str,
    variant_id: &str,
) -> Result<(), AppError> {
    let variant = get_variant(transaction, variant_id)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?
        .ok_or_else(|| {
            field_refusal(
                "variant_id",
                "the variant must be active and belong to the same instruction (DB-012)",
            )
        })?;
    if variant.instruction_id != instruction_id || variant.state != VariantState::Active {
        return Err(field_refusal(
            "variant_id",
            "the variant must be active and belong to the same instruction (DB-012)",
        ));
    }
    Ok(())
}

fn journal(
    transaction: &rusqlite::Transaction<'_>,
    mirror: &mut crate::journal_mirror::MirrorBuffer,
    project_id: Option<&str>,
    entity_id: Option<&str>,
    changed: u64,
) -> Result<(), AppError> {
    crate::journal::info_user_ok(
        transaction,
        mirror,
        Action::AssignmentChanged,
        entity_id.map(|id| Entity {
            kind: EntityType::Assignment,
            id,
        }),
        project_id,
        None,
        Some(Details::Bulk { changed }),
    )
}

fn unique_ids(ids: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::with_capacity(ids.len());
    ids.into_iter()
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

/// The largest id list one `assignments_bulk` request may carry, per
/// side, after the dedup — the house IPC-list bound (`MAX_PAGE_LIMIT`'s
/// value; `commands.rs` is another task's frozen file, so the constant
/// is restated here with the pairing recorded — the D-287
/// restated-constants precedent, D-551 reading 3). The deduplicated
/// instruction × project product is therefore bounded at 250,000
/// pairs — a bounded transaction's worth of indexed statements —
/// 2,500× the largest realistic UI product observed (the whole-column
/// 100-pair oracle; round-1 review P2-2 corrected the multiple).
const MAX_BULK_IDS: usize = 500;

/// Enables/disables one project's assignment and optionally selects its
/// variant. On an unassigned cell, `variant_id = null` selects the active
/// main; on an already-enabled custom cell — replace or extend (MAIN-034)
/// — it is a no-op, while an explicit variant id converts the cell (the
/// extend pair's supplement is dropped with the mode, D-203 reading 4e).
/// Disabling removes the row. A same-target re-send writes/journals
/// nothing.
#[tauri::command]
#[specta::specta]
pub(crate) async fn assignment_set<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    instruction_id: String,
    enabled: bool,
    variant_id: Option<String>,
) -> Result<Option<AssignmentRecord>, AppError> {
    assignment_set_impl(app, project_id, instruction_id, enabled, variant_id)
        .await
        .inspect_err(logging::assignment_set_failed)
}

async fn assignment_set_impl<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    instruction_id: String,
    enabled: bool,
    variant_id: Option<String>,
) -> Result<Option<AssignmentRecord>, AppError> {
    if !enabled && variant_id.is_some() {
        return Err(field_refusal(
            "variant_id",
            "a variant is only meaningful when enabling an assignment",
        ));
    }
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            ensure_pair(transaction, &project_id, &instruction_id)?;
            let current = get_assignment(transaction, &project_id, &instruction_id)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
            if !enabled {
                if current.is_none() {
                    return Ok(None);
                }
                unassign(transaction, &project_id, &instruction_id)
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
                let entity_id = format!("{project_id}/{instruction_id}");
                journal(transaction, mirror, Some(&project_id), Some(&entity_id), 1)?;
                return Ok(None);
            }

            if let Some(current) = &current
                && matches!(
                    current.target,
                    AssignmentTarget::Custom(_) | AssignmentTarget::Extend { .. }
                )
                && variant_id.is_none()
            {
                return Ok(Some(AssignmentRecord::from_store(current.clone())));
            }

            let target = match variant_id.as_deref() {
                Some(variant_id) => {
                    ensure_assignable(transaction, &instruction_id, variant_id)?;
                    variant_id.to_owned()
                }
                None => active_main(transaction, &instruction_id)?,
            };
            if let Some(current) = &current
                && current.target == AssignmentTarget::Variant(target.clone())
            {
                return Ok(Some(AssignmentRecord::from_store(current.clone())));
            }
            let assignment = if current.is_some() {
                reassign(transaction, &project_id, &instruction_id, &target)
            } else {
                assign(
                    transaction,
                    &NewAssignment {
                        project_id: &project_id,
                        instruction_id: &instruction_id,
                        variant_id: &target,
                    },
                )
            }
            .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
            let entity_id = format!("{project_id}/{instruction_id}");
            journal(transaction, mirror, Some(&project_id), Some(&entity_id), 1)?;
            Ok(Some(AssignmentRecord::from_store(assignment)))
        })
        .await
}

/// Sets per-project custom text on one assignment, in the caller's mode
/// (MAIN-034, §7.10): `replace` (the default when the mode is null — the
/// text is the whole cell output) or `extend` (the cell keeps its base
/// variant — the cell's current variant, else the instruction's active
/// main — beside the supplement). `Some("")` is a legal target in both
/// modes; `None` replaces an existing custom target — replace or extend
/// alike — with the active main and is a no-op for an absent or
/// variant-backed cell.
#[tauri::command]
#[specta::specta]
pub(crate) async fn assignment_set_custom<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    instruction_id: String,
    content: Option<String>,
    mode: Option<CustomTextMode>,
) -> Result<Option<AssignmentRecord>, AppError> {
    assignment_set_custom_impl(app, project_id, instruction_id, content, mode)
        .await
        .inspect_err(logging::assignment_set_custom_failed)
}

async fn assignment_set_custom_impl<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    instruction_id: String,
    content: Option<String>,
    mode: Option<CustomTextMode>,
) -> Result<Option<AssignmentRecord>, AppError> {
    // §7.10: replace is the default — a null mode is the replace mode.
    let mode = mode
        .map(CustomTextMode::into_store)
        .unwrap_or(eunomia_store::library::CustomMode::Replace);
    let content = content
        .map(|raw| {
            validate_variant_text(&raw)
                .map(str::to_owned)
                .map_err(custom_text_error)
        })
        .transpose()?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            ensure_pair(transaction, &project_id, &instruction_id)?;
            let before = get_assignment(transaction, &project_id, &instruction_id)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
            let after = set_custom(
                transaction,
                &project_id,
                &instruction_id,
                content.as_deref(),
                mode,
            )
            .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
            if before != after {
                let entity_id = format!("{project_id}/{instruction_id}");
                journal(transaction, mirror, Some(&project_id), Some(&entity_id), 1)?;
            }
            Ok(after.map(AssignmentRecord::from_store))
        })
        .await
}

/// Applies a row/column product in one transaction. A variant is legal
/// only when one unique instruction row is selected; null selects each
/// instruction's active main. Existing pairs (including custom cells) are
/// left untouched and returned in `already_assigned`.
#[tauri::command]
#[specta::specta]
pub(crate) async fn assignments_bulk<R: Runtime>(
    app: AppHandle<R>,
    instruction_ids: Vec<String>,
    project_ids: Vec<String>,
    enabled: bool,
    variant_id: Option<String>,
) -> Result<BulkAssignmentResult, AppError> {
    assignments_bulk_impl(app, instruction_ids, project_ids, enabled, variant_id)
        .await
        .inspect_err(logging::assignments_bulk_failed)
}

async fn assignments_bulk_impl<R: Runtime>(
    app: AppHandle<R>,
    instruction_ids: Vec<String>,
    project_ids: Vec<String>,
    enabled: bool,
    variant_id: Option<String>,
) -> Result<BulkAssignmentResult, AppError> {
    let instruction_ids = unique_ids(instruction_ids);
    let project_ids = unique_ids(project_ids);
    // The IPC-product bound first (the `backups_list` boundary order:
    // every request-shape refusal precedes the database resolve —
    // D-551 reading 3). After the dedup each list is capped at
    // [`MAX_BULK_IDS`], so the instruction × project product — two
    // indexed statements per pair in ONE transaction on the ONE
    // connection (D-037/D-535) — is bounded, and the
    // `already_assigned` receipt's memory is O(bound), not O(request).
    if instruction_ids.len() > MAX_BULK_IDS {
        return Err(field_refusal(
            "instruction_ids",
            &format!("a bulk request carries at most {MAX_BULK_IDS} instruction ids"),
        ));
    }
    if project_ids.len() > MAX_BULK_IDS {
        return Err(field_refusal(
            "project_ids",
            &format!("a bulk request carries at most {MAX_BULK_IDS} project ids"),
        ));
    }
    if let Some(_) = &variant_id
        && (!enabled || instruction_ids.len() != 1)
    {
        return Err(field_refusal(
            "variant_id",
            "a variant is only meaningful when enabling exactly one instruction row",
        ));
    }
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            // Validate the complete request before the first write. The
            // transaction is still the atomicity floor if a later store
            // statement or the journal refuses.
            for project_id in &project_ids {
                ensure_project(transaction, project_id)?;
            }
            for instruction_id in &instruction_ids {
                ensure_instruction(transaction, instruction_id)?;
            }
            let mut mains: HashMap<String, String> = HashMap::new();
            if enabled {
                if let Some(variant_id) = variant_id.as_deref() {
                    let instruction_id = instruction_ids[0].as_str();
                    ensure_assignable(transaction, instruction_id, variant_id)?;
                    mains.insert(instruction_id.to_owned(), variant_id.to_owned());
                } else {
                    for variant in list_active_variants(transaction)
                        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?
                    {
                        if variant.is_main {
                            mains.insert(variant.instruction_id, variant.id);
                        }
                    }
                    for instruction_id in &instruction_ids {
                        if !mains.contains_key(instruction_id.as_str()) {
                            return Err(field_refusal(
                                "instruction_id",
                                "the instruction has no active main variant (DB-010)",
                            ));
                        }
                    }
                }
            }

            let mut changed = 0usize;
            let mut already_assigned = Vec::new();
            for instruction_id in &instruction_ids {
                for project_id in &project_ids {
                    let current = get_assignment(transaction, project_id, instruction_id)
                        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
                    if enabled {
                        if current.is_some() {
                            already_assigned.push(AssignmentPair {
                                project_id: (*project_id).to_owned(),
                                instruction_id: (*instruction_id).to_owned(),
                            });
                            continue;
                        }
                        let target = mains
                            .get(instruction_id.as_str())
                            .expect("the enabled variant map was validated for every row");
                        assign(
                            transaction,
                            &NewAssignment {
                                project_id,
                                instruction_id,
                                variant_id: target,
                            },
                        )
                        .map_err(|error| library_to_app_error(error, LibraryFamily::Assignments))?;
                        changed += 1;
                    } else if let Some(current) = current {
                        // MAIN-007/MAIN-034: bulk work never touches a
                        // cell with custom text — replace or extend.
                        if matches!(
                            current.target,
                            AssignmentTarget::Custom(_) | AssignmentTarget::Extend { .. }
                        ) {
                            already_assigned.push(AssignmentPair {
                                project_id: (*project_id).to_owned(),
                                instruction_id: (*instruction_id).to_owned(),
                            });
                            continue;
                        }
                        unassign(transaction, project_id, instruction_id).map_err(|error| {
                            library_to_app_error(error, LibraryFamily::Assignments)
                        })?;
                        changed += 1;
                    }
                }
            }
            if changed > 0 {
                journal(
                    transaction,
                    mirror,
                    None,
                    None,
                    u64::try_from(changed).expect("an assignment batch cannot exceed u64 rows"),
                )?;
            }
            Ok(BulkAssignmentResult {
                changed: u32::try_from(changed).expect("an in-memory assignment batch fits u32"),
                already_assigned,
            })
        })
        .await
}

// ---------------------------------------------------------------------------
// The mapper belt arms (D-274)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    //! The fallback hand of the assignment module's field-validator
    //! mapper, pinned at the mapper level: the arm is unreachable
    //! from the custom-text commands (the mapping's own comment says
    //! so), so a synthetic input is the only honest drive. The
    //! library store-mapper verdicts this module once pinned moved
    //! with the mapper to `store_errors_tests.rs`
    //! (`LibraryFamily::Assignments`); the corrupt-cell end-to-end
    //! pin for the library family lives in `library_tests.rs`.

    use super::*;

    #[test]
    fn assignment_record_flattens_the_core_assignment_onto_the_wire() {
        // The wire shape of the flattened core `Assignment` (T-684,
        // D-655): its three canonical fields stay top-level beside the
        // two DB-002 stamps, and the tagged target keeps the core
        // `AssignmentTarget` serde form (`kind`/`value`, the extend
        // pair in `value`). The literal JSON is the oracle; dropping
        // the flatten nests the fields under `assignment` and reddens
        // this test.
        let record = AssignmentRecord {
            assignment: CoreAssignment {
                project_id: eunomia_core::project::ProjectId::new("p1".to_owned()),
                instruction_id: eunomia_core::library::ItemId::new("i1".to_owned()),
                target: CoreAssignmentTarget::Extend {
                    base: VariantId::new("v1".to_owned()),
                    supplement: "appended".to_owned(),
                },
            },
            created_at: "2026-11-20T00:00:00.000Z".to_owned(),
            updated_at: "2026-11-21T00:00:00.000Z".to_owned(),
        };

        let json = serde_json::to_value(&record).expect("the record serializes");
        assert_eq!(
            json,
            serde_json::json!({
                "project_id": "p1",
                "instruction_id": "i1",
                "target": {
                    "kind": "extend",
                    "value": { "base": "v1", "supplement": "appended" }
                },
                "created_at": "2026-11-20T00:00:00.000Z",
                "updated_at": "2026-11-21T00:00:00.000Z",
            })
        );
        let round_trip: AssignmentRecord =
            serde_json::from_value(json).expect("the record deserializes from its wire shape");
        assert_eq!(round_trip, record);
    }

    #[test]
    fn an_unmapped_field_validator_outcome_maps_to_the_field_family_fallback() {
        // Arrange: the instruction-title member — the custom-text
        // commands validate variant text only, so the member cannot
        // arrive; the mapping stays total without mislabeling a
        // field.
        let stored = LibraryFieldError::InstructionTitleEmpty;

        // Act
        let app_error = custom_text_error(stored);

        // Assert
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryFieldError"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a different library field validator outcome reached a custom-text command")
        );
    }
}
