//! The four Library-structure commands (spec §7.10, T-330; the batch
//! absorbing T-092…T-095): `heading_create`, `heading_update`,
//! `heading_delete` and `items_move`.
//!
//! Each command runs ONE `Db::run` transaction (D-037): the library
//! write, any level/order changes and the `action_log` entry commit or
//! roll back together. Headings have no revisions (§6.2); the journal
//! is their only history. Library edits remain allowed during a sync
//! (§5.4), so these commands take no SYS-005 gate.
//!
//! Hierarchy policy stays in `eunomia-core`: ALG-060 resolves branches,
//! ALG-061 moves ranges, and ALG-062 validates point-wise, manual ±1 and
//! automatic drop alignment. This module translates semantic wire
//! targets into those pure operations and persists the resulting order
//! through the store repository. It never re-implements a branch walk.
//!
//! Rule 8: title text is validated at the boundary but never enters an
//! error or log payload. `params` carry fields, reasons, levels,
//! deltas, counts and indexes only; stored titles stay in the library.

use std::collections::HashMap;
use std::ops::Range;

use eunomia_core::heading_range::{HeadingBranchError, heading_branch};
use eunomia_core::levels::{
    LevelError, change_heading_level, shift_branch_level, shift_branch_to_level,
};
use eunomia_core::library::{HeadingLevel, LibraryItem as CoreLibraryItem};
use eunomia_core::library_validators::{LibraryFieldError, validate_heading_title};
use eunomia_core::reorder::{ReorderError, move_branch, move_range};
use eunomia_store::action_log::{Action, Details, Entity, EntityType};
use eunomia_store::library::{
    CoreItemsError, ItemKind, ItemScope, ItemUpdate, LibraryError, LibraryItem, NewLibraryItem,
    core_items, create_item, delete_heading, get_item, list_items, move_item, set_item_order,
    update_item,
};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};

use crate::app_support::{managed_db, wire_i32};
use crate::errors::{AppError, d037_fallback};
use crate::logging;
use crate::store_errors::{
    LibraryFamily, core_items_to_app_error, field_refusal, library_to_app_error,
};

// ---------------------------------------------------------------------------
// Wire DTOs
// ---------------------------------------------------------------------------

/// One heading row on the wire: the created or updated heading as it
/// stands after the command's transaction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct HeadingRecord {
    /// The heading's UUIDv7 TEXT id (DB-002).
    pub(crate) id: String,
    /// The stored, trimmed title (§6.9).
    pub(crate) title: String,
    /// The heading level, 2–6.
    pub(crate) level: u8,
    /// The table-wide dense position (DB-005/DB-011).
    pub(crate) position: i32,
    /// Creation time, DB-002 UTC ISO-8601.
    pub(crate) created_at: String,
    /// Last title/level write, DB-002 UTC ISO-8601.
    pub(crate) updated_at: String,
}

impl HeadingRecord {
    /// Shapes a store heading row into its wire form.
    ///
    /// # Errors
    ///
    /// Returns the typed `LibraryCorrupt` refusal when the stored
    /// heading row's level cell is absent or outside the §6.2 matrix
    /// ([`stored_heading_level`], belt two behind the store decoder).
    fn from_store(item: LibraryItem) -> Result<Self, AppError> {
        let level = stored_heading_level(&item)?;
        Ok(HeadingRecord {
            id: item.id,
            title: item.title,
            level,
            // The store's i64 row position onto the wire's i32 — the
            // shared `wire_i32` (T-386; the same reasoned-expect
            // posture the former inline spelling carried, its text
            // unified onto the established library-row label).
            position: wire_i32(item.position, "the library's row count fits the wire's i32"),
            created_at: item.created_at,
            updated_at: item.updated_at,
        })
    }
}

/// The one mutually exclusive operation `heading_update` performs.
/// Adjacent tagging keeps primitive values (`String`, `i32`) in a
/// `value` field while `mode` makes the variants impossible to mix.
/// Numeric wire values are widened deliberately so malformed integers
/// reach the command's `E_VALIDATION` boundary instead of failing serde.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "mode", content = "value", rename_all = "snake_case")]
pub(crate) enum HeadingUpdate {
    /// Rename this heading (LIB-030/031).
    Rename(String),
    /// Change only this heading's level (LIB-032). The wire uses i32
    /// so every JSON integer reaches the command's `E_VALIDATION`
    /// boundary; core still receives its closed `u8` level.
    ChangeLevel(i32),
    /// Shift every heading in this heading's ALG-060 branch by ±1
    /// (ALG-062). The wire uses i32 for the same boundary reason;
    /// core still receives its closed `i8` delta.
    ShiftBranch(i32),
}

/// A semantic drop destination for `items_move`. The frontend names
/// the row/heading it dropped onto; Rust resolves the current insertion
/// gap inside the transaction, so a stale numeric position cannot move
/// the wrong item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub(crate) enum MoveTarget {
    /// The original-list gap immediately after this row.
    AfterItem {
        /// The row the item was dropped on.
        id: String,
    },
    /// The end of this heading's section. A moved heading branch also
    /// aligns its root to the target heading's level + 1 (ALG-062).
    IntoHeading {
        /// The heading the item/branch was dropped on.
        id: String,
    },
    /// The first root position. A moved heading branch aligns to level
    /// 2 (LIB-032/ALG-062).
    Root,
}

// ---------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------

/// The single-change level-bounds refusal's catalog key (D-451):
/// `heading_update`'s `change_level` arm answers it on both bounds
/// gates (the u8 conversion and `LevelOutOfRange`).
const LEVEL_BOUNDS_KEY: &str = "errors.level_bounds";
/// The branch-shift whole-branch bounds refusal's catalog key
/// (D-451): `heading_update`'s `shift_branch` arm answers it.
const BRANCH_SHIFT_BOUNDS_KEY: &str = "errors.branch_shift_bounds";
/// The move alignment's whole-branch bounds refusal's catalog key
/// (D-440's client-composer key; the backend arm adopts it by the
/// coordinated change D-451): `items_move`'s alignment answers it.
const HEADING_LEVEL_BOUNDS_KEY: &str = "errors.heading_level_bounds";

// The shared `E_VALIDATION` no-echo refusal builder
// (`crate::store_errors::field_refusal`) is imported above since
// T-591; this module's byte-identical private copy is deleted.

/// Adds one measured numeric fact to a refusal.
fn with_number(mut error: AppError, key: &str, value: usize) -> AppError {
    error.params.insert(key.to_owned(), value.to_string());
    error
}

/// Adds one short code (never title text) to a refusal.
fn with_code(mut error: AppError, key: &str, value: &str) -> AppError {
    error.params.insert(key.to_owned(), value.to_owned());
    error
}

/// Adds one signed wire integer to a refusal without narrowing it first.
fn with_i32(mut error: AppError, key: &str, value: i32) -> AppError {
    error.params.insert(key.to_owned(), value.to_string());
    error
}

/// Overrides a refusal's catalog key: the `E_VALIDATION` family's
/// per-arm members (the level-bounds keys, D-451). Everything else
/// keeps the `ErrorCode::Validation` default.
fn with_key(mut error: AppError, key: &str) -> AppError {
    error.message_key = key.to_owned();
    error
}

/// Maps the four heading-title validator outcomes. The title itself is
/// deliberately absent: the dialog already holds the draft.
fn heading_title_error(error: LibraryFieldError) -> AppError {
    match error {
        LibraryFieldError::HeadingTitleEmpty => field_refusal(
            "name",
            "a heading name needs 1-200 characters after trimming",
        ),
        LibraryFieldError::HeadingTitleTooLong { length } => with_number(
            field_refusal("name", "a heading name is at most 200 characters"),
            "length",
            length,
        ),
        LibraryFieldError::HeadingTitleLineBreak { index, character } => {
            let character = match character {
                '\n' => "LF",
                '\r' => "CR",
                _ => "line break",
            };
            with_code(
                with_number(
                    field_refusal("name", "a heading name is one line"),
                    "index",
                    index,
                ),
                "character",
                character,
            )
        }
        LibraryFieldError::HeadingTitleNul { index } => with_number(
            field_refusal("name", "a heading name must not contain NUL"),
            "index",
            index,
        ),
        _ => d037_fallback(
            "LibraryFieldError",
            "a different library field validator outcome reached a heading command",
        ),
    }
}

/// Maps a core level failure to `E_VALIDATION`. `field` names the
/// caller-facing operation: `level`, `branch_shift`, or the automatic
/// move alignment's `heading_level`. `bounds_key` is that operation's
/// level-bounds catalog key (D-451): the two bounds arms — the
/// single-change `LevelOutOfRange` and the whole-branch
/// `BranchLevelOutOfRange` — answer it instead of the code default,
/// while the delta-value (`InvalidDelta`) and id classes keep
/// `errors.validation`.
fn level_error(error: LevelError, field: &str, bounds_key: &str) -> AppError {
    match error {
        LevelError::LevelOutOfRange { index, value } => {
            let mut error = with_number(
                with_key(
                    field_refusal(field, "heading levels must stay within 2 to 6"),
                    bounds_key,
                ),
                "level",
                usize::from(value),
            );
            error.params.insert("index".to_owned(), index.to_string());
            error
        }
        LevelError::InvalidDelta { delta } => {
            let mut error = field_refusal(
                "branch_shift",
                "a manual branch level shift must be exactly -1 or +1",
            );
            error.params.insert("delta".to_owned(), delta.to_string());
            error
        }
        LevelError::BranchLevelOutOfRange {
            index,
            delta,
            offender,
            offender_level,
        } => {
            let mut error = with_key(
                field_refusal(
                    field,
                    "the whole branch was refused because a heading would leave 2 to 6",
                ),
                bounds_key,
            );
            for (key, value) in [
                ("index", index.to_string()),
                ("delta", delta.to_string()),
                ("offender", offender.to_string()),
                ("offender_level", offender_level.to_string()),
            ] {
                error.params.insert(key.to_owned(), value);
            }
            error
        }
        LevelError::IndexOutOfBounds { index, len } => {
            let mut error = with_number(
                field_refusal("id", "the heading no longer exists in the library"),
                "index",
                index,
            );
            error.params.insert("len".to_owned(), len.to_string());
            error
        }
        LevelError::NotAHeading { index } => with_number(
            field_refusal("id", "the row is not a heading"),
            "index",
            index,
        ),
        LevelError::Branch(_) => {
            field_refusal("id", "the requested heading branch could not be resolved")
        }
    }
}

/// Maps an ALG-060 branch-resolution failure through the same wire
/// envelope as the ALG-061 move guard.
fn branch_error(error: HeadingBranchError) -> AppError {
    reorder_error(ReorderError::Branch(error))
}

/// Maps the ALG-061 guard to the semantic `target` field.
fn reorder_error(error: ReorderError) -> AppError {
    match error {
        ReorderError::TargetInsideMovedRange { range, target } => {
            let mut error = field_refusal("target", "a branch cannot move inside its own range");
            error
                .params
                .insert("range_start".to_owned(), range.start.to_string());
            error
                .params
                .insert("range_end".to_owned(), range.end.to_string());
            error.params.insert("target".to_owned(), target.to_string());
            error
        }
        ReorderError::InvalidRange { start, end, len } => {
            let mut error =
                field_refusal("target", "the moved range is not a non-empty library range");
            error.params.insert("start".to_owned(), start.to_string());
            error.params.insert("end".to_owned(), end.to_string());
            error.params.insert("len".to_owned(), len.to_string());
            error
        }
        ReorderError::TargetOutOfBounds { target, len } => {
            let mut error = field_refusal("target", "the move target is outside the library");
            error.params.insert("target".to_owned(), target.to_string());
            error.params.insert("len".to_owned(), len.to_string());
            error
        }
        ReorderError::Branch(_) => {
            field_refusal("id", "the requested heading branch could not be resolved")
        }
    }
}

// The library store mapper this module once spelled
// (`library_error`, whose catch-all answered the heading path's
// duplicate-title refusal with `E_DB_LOCKED`) is
// `crate::store_errors::library_to_app_error` with the
// `LibraryFamily::Headings` family since T-591 — the duplicate-title
// arm answers `E_VALIDATION` naming `name` there.

// ---------------------------------------------------------------------------
// Shared repository/core translation
// ---------------------------------------------------------------------------

/// The by-id heading read shared by update and delete.
fn heading_of(transaction: &rusqlite::Transaction<'_>, id: &str) -> Result<LibraryItem, AppError> {
    let item = get_item(transaction, id)
        .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?
        .ok_or_else(|| field_refusal("id", "no heading has this id"))?;
    if item.kind != ItemKind::Heading {
        return Err(field_refusal(
            "id",
            "the row is an instruction, not a heading",
        ));
    }
    Ok(item)
}

/// Finds a row by id and names the caller-facing field on a stale id.
fn index_of(rows: &[LibraryItem], id: &str, field: &str) -> Result<usize, AppError> {
    rows.iter()
        .position(|row| row.id == id)
        .ok_or_else(|| field_refusal(field, "no library row has this id"))
}

/// The typed `LibraryCorrupt` refusal for a heading row whose stored
/// level cell is absent: the decoder's own corrupt-cell class for the
/// `heading_level` column, passed through the library store mapper
/// (D-569 reading 2, D-634). Belt two: the store's row decoder refuses
/// the NULL cell first on every read path; under `panic = "abort"` the
/// refusal answers the callers the decoder cannot see (hand-built
/// rows, a future read path, decoder drift) instead of aborting.
fn missing_heading_level() -> AppError {
    library_to_app_error(
        LibraryError::Member {
            column: "heading_level",
        },
        LibraryFamily::Headings,
    )
}

/// Decodes one stored heading row's level against its §6.2 matrix:
/// `None` answers the decoder's `Member` class, a level outside core's
/// `2..=6` the range refusal — never a fabricated level, never an
/// aborting expect (D-569 reading 2). The caller has already
/// established the row is a heading. Linear, one copy.
fn stored_heading_level(row: &LibraryItem) -> Result<u8, AppError> {
    let level = row.heading_level.ok_or_else(missing_heading_level)?;
    HeadingLevel::try_from(level)
        .map(HeadingLevel::as_u8)
        .map_err(|source| core_items_to_app_error(CoreItemsError::Level(source)))
}

/// Converts the ordered store rows to core items, refusing a corrupt
/// stored heading level through the typed `LibraryCorrupt` fallback
/// (D-569 reading 2) instead of an aborting expect. Belt two on every
/// read path: the store's row decoder refuses the same cell first.
fn core_items_or_refuse(rows: &[LibraryItem]) -> Result<Vec<CoreLibraryItem>, AppError> {
    core_items(rows).map_err(core_items_to_app_error)
}

/// Computes the heading-level updates that move `before` to `after`:
/// only headings whose level actually changed, with the stored old
/// level decoded through [`stored_heading_level`] (D-569 reading 2).
/// Linear in `before` plus one lookup per heading in `after`; the only
/// allocation is the update list.
fn changed_heading_levels<'a>(
    before: &'a [LibraryItem],
    after: &[CoreLibraryItem],
) -> Result<Vec<(&'a str, u8)>, AppError> {
    let levels: HashMap<&str, u8> = after
        .iter()
        .filter_map(|item| match item {
            CoreLibraryItem::Heading(heading) => Some((heading.id.as_str(), heading.level.as_u8())),
            CoreLibraryItem::Instruction(_) => None,
        })
        .collect();
    let mut updates = Vec::new();
    for row in before {
        if row.kind != ItemKind::Heading {
            continue;
        }
        let old = stored_heading_level(row)?;
        let new = levels.get(row.id.as_str()).copied().unwrap_or(old);
        if new != old {
            updates.push((row.id.as_str(), new));
        }
    }
    Ok(updates)
}

/// Persists a core permutation and any heading-level changes in the
/// caller's transaction. Order writes are O(N); level updates touch
/// only headings whose value actually changed.
fn apply_core_items(
    transaction: &rusqlite::Transaction<'_>,
    before: &[LibraryItem],
    after: &[CoreLibraryItem],
) -> Result<(), AppError> {
    let same_order = before.len() == after.len()
        && before
            .iter()
            .zip(after)
            .all(|(before, after)| before.id == after.item_id().as_str());
    if !same_order {
        let ordered_ids: Vec<&str> = after.iter().map(|item| item.item_id().as_str()).collect();
        set_item_order(transaction, &ordered_ids)
            .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
    }

    for (id, new) in changed_heading_levels(before, after)? {
        update_item(
            transaction,
            id,
            &ItemUpdate {
                title: None,
                heading_level: Some(new),
            },
        )
        .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
    }
    Ok(())
}

/// Writes one successful structure action inside the caller's
/// transaction and records it into the transaction's mirror buffer
/// (T-324/D-228: the executor applies the D-051 mirror policy at the
/// post-commit flush). The entry's shape is the D-051 activity row,
/// spelled once in [`crate::journal::info_user_ok`] (D-633); this
/// helper stays as the domain shorthand that fixes the entity kind's
/// home and hides the columns a structure action never carries.
fn journal(
    transaction: &rusqlite::Transaction<'_>,
    mirror: &mut crate::logging::MirrorBuffer,
    action: Action,
    entity_type: EntityType,
    entity_id: &str,
    details: Option<Details>,
) -> Result<(), AppError> {
    crate::journal::info_user_ok(
        transaction,
        mirror,
        action,
        Some(Entity {
            kind: entity_type,
            id: entity_id,
        }),
        None,
        None,
        details,
    )
}

/// Resolves the insertion position after a parent heading's ALG-060
/// branch: the parent must exist and be a heading, and the ordered
/// rows convert through the typed belt-two stored-data refusal. Pure
/// over the rows.
fn parent_branch_end(rows: &[LibraryItem], parent_id: &str) -> Result<i64, AppError> {
    let index = index_of(rows, parent_id, "parent")?;
    if rows[index].kind != ItemKind::Heading {
        return Err(field_refusal("parent", "a parent must be a heading row"));
    }
    let core = core_items_or_refuse(rows)?;
    let branch = heading_branch(&core, index).map_err(branch_error)?;
    Ok(branch.range.end as i64 + 1)
}

// ---------------------------------------------------------------------------
// heading_create (T-092)
// ---------------------------------------------------------------------------

/// Creates a heading of level 2–6 (§7.3 LIB-030/031, §6.9). `parent =
/// None` appends a root at the table end; `Some(heading_id)` appends a
/// child at the end of that heading's ALG-060 branch.
///
/// Name validation is one linear pass and runs before the database is
/// resolved. The insert, optional placement move and `heading.created`
/// journal entry share one transaction. No revision row is written.
#[tauri::command]
#[specta::specta]
pub(crate) async fn heading_create<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    level: i32,
    parent: Option<String>,
) -> Result<HeadingRecord, AppError> {
    heading_create_impl(app, name, level, parent)
        .await
        .inspect_err(logging::heading_create_failed)
}

async fn heading_create_impl<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    level: i32,
    parent: Option<String>,
) -> Result<HeadingRecord, AppError> {
    let name = validate_heading_title(&name).map_err(heading_title_error)?;
    let level = u8::try_from(level).map_err(|_| {
        with_i32(
            field_refusal("level", "heading levels must stay within 2 to 6"),
            "level",
            level,
        )
    })?;
    HeadingLevel::try_from(level).map_err(|_| {
        with_i32(
            field_refusal("level", "heading levels must stay within 2 to 6"),
            "level",
            i32::from(level),
        )
    })?;
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            let rows = list_items(transaction, ItemScope::All)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
            let target = match parent.as_deref() {
                None => rows.len() as i64 + 1,
                Some(parent_id) => parent_branch_end(&rows, parent_id)?,
            };
            let created = create_item(
                transaction,
                &NewLibraryItem::Heading {
                    title: &name,
                    level,
                },
            )
            .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
            let placed = if created.position != target {
                move_item(transaction, &created.id, target)
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?
            } else {
                created
            };
            journal(
                transaction,
                mirror,
                Action::HeadingCreated,
                EntityType::Heading,
                &placed.id,
                None,
            )?;
            HeadingRecord::from_store(placed)
        })
        .await
}

/// Resolves a point-wise level change on the ordered rows: the
/// caller's level through core's ALG-062 point rule, refusing a corrupt
/// stored row through the belt-two stored-data fallback. Pure over the
/// rows; returns the changed heading's new level.
fn planned_level_change(rows: &[LibraryItem], id: &str, level: i32) -> Result<u8, AppError> {
    let index = index_of(rows, id, "id")?;
    let level = u8::try_from(level).map_err(|_| {
        with_i32(
            with_number(
                with_key(
                    field_refusal("level", "heading levels must stay within 2 to 6"),
                    LEVEL_BOUNDS_KEY,
                ),
                "index",
                index,
            ),
            "level",
            level,
        )
    })?;
    let core = core_items_or_refuse(rows)?;
    let changed = change_heading_level(&core, index, level)
        .map_err(|error| level_error(error, "level", LEVEL_BOUNDS_KEY))?;
    match &changed[index] {
        CoreLibraryItem::Heading(heading) => Ok(heading.level.as_u8()),
        CoreLibraryItem::Instruction(_) => Err(field_refusal("id", "the row is not a heading")),
    }
}

/// Resolves a whole-branch ±1 shift on the ordered rows: core's
/// ALG-062 branch rule over the converted rows, refusing corrupt stored
/// levels through the belt-two fallback. Returns the shifted core
/// permutation and the count of changed rows.
fn planned_branch_shift(
    rows: &[LibraryItem],
    id: &str,
    delta: i8,
) -> Result<(Vec<CoreLibraryItem>, usize), AppError> {
    let index = index_of(rows, id, "id")?;
    let core = core_items_or_refuse(rows)?;
    let shifted = shift_branch_level(&core, index, delta)
        .map_err(|error| level_error(error, "branch_shift", BRANCH_SHIFT_BOUNDS_KEY))?;
    let changed = core
        .iter()
        .zip(&shifted)
        .filter(|(before, after)| before != after)
        .count();
    Ok((shifted, changed))
}

// ---------------------------------------------------------------------------
// heading_update (T-092/T-094)
// ---------------------------------------------------------------------------

/// Applies exactly one heading operation: rename, point-wise level
/// change, or whole-branch ±1 shift. The core owns the level rules; a
/// same-value operation writes and journals nothing. Every real change
/// journals `heading.changed` in the same transaction and writes no
/// revision.
#[tauri::command]
#[specta::specta]
pub(crate) async fn heading_update<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    update: HeadingUpdate,
) -> Result<HeadingRecord, AppError> {
    heading_update_impl(app, id, update)
        .await
        .inspect_err(logging::heading_update_failed)
}

async fn heading_update_impl<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    update: HeadingUpdate,
) -> Result<HeadingRecord, AppError> {
    // Rename validation belongs before database resolution; level
    // validation stays inside core so its operand-before-value error
    // precedence is preserved.
    let rename = match &update {
        HeadingUpdate::Rename(name) => {
            Some(validate_heading_title(name).map_err(heading_title_error)?)
        }
        HeadingUpdate::ChangeLevel(_) | HeadingUpdate::ShiftBranch(_) => None,
    };
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            let heading = heading_of(transaction, &id)?;
            match update {
                HeadingUpdate::Rename(_) => {
                    let name = rename.as_ref().expect("the rename arm validated its name");
                    if heading.title == name.as_str() {
                        return HeadingRecord::from_store(heading);
                    }
                    let updated = update_item(
                        transaction,
                        &id,
                        &ItemUpdate {
                            title: Some(name.as_str()),
                            heading_level: None,
                        },
                    )
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
                    journal(
                        transaction,
                        mirror,
                        Action::HeadingChanged,
                        EntityType::Heading,
                        &updated.id,
                        None,
                    )?;
                    HeadingRecord::from_store(updated)
                }
                HeadingUpdate::ChangeLevel(level) => {
                    let rows = list_items(transaction, ItemScope::All)
                        .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
                    let new_level = planned_level_change(&rows, &id, level)?;
                    if heading.heading_level == Some(new_level) {
                        return HeadingRecord::from_store(heading);
                    }
                    let updated = update_item(
                        transaction,
                        &id,
                        &ItemUpdate {
                            title: None,
                            heading_level: Some(new_level),
                        },
                    )
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
                    journal(
                        transaction,
                        mirror,
                        Action::HeadingChanged,
                        EntityType::Heading,
                        &updated.id,
                        None,
                    )?;
                    HeadingRecord::from_store(updated)
                }
                HeadingUpdate::ShiftBranch(delta) => {
                    let delta = i8::try_from(delta).map_err(|_| {
                        with_i32(
                            field_refusal(
                                "branch_shift",
                                "a manual branch level shift must be exactly -1 or +1",
                            ),
                            "delta",
                            delta,
                        )
                    })?;
                    let rows = list_items(transaction, ItemScope::All)
                        .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
                    let (shifted, changed) = planned_branch_shift(&rows, &id, delta)?;
                    apply_core_items(transaction, &rows, &shifted)?;
                    let updated = heading_of(transaction, &id)?;
                    journal(
                        transaction,
                        mirror,
                        Action::HeadingChanged,
                        EntityType::Heading,
                        &updated.id,
                        Some(Details::Bulk {
                            changed: u64::try_from(changed)
                                .expect("a library branch cannot exceed u64 rows"),
                        }),
                    )?;
                    HeadingRecord::from_store(updated)
                }
            }
        })
        .await
}

/// The row count of a root heading's ALG-060 section over the ordered
/// rows (the LIB-037 refusal's measured fact). Refuses corrupt stored
/// levels through the belt-two fallback; pure over the rows.
fn root_section_len(rows: &[LibraryItem], id: &str) -> Result<usize, AppError> {
    let index = index_of(rows, id, "id")?;
    let core = core_items_or_refuse(rows)?;
    Ok(heading_branch(&core, index)
        .map_err(branch_error)?
        .section()
        .len())
}

// ---------------------------------------------------------------------------
// heading_delete (T-093)
// ---------------------------------------------------------------------------

/// Physically deletes one heading (§6.4 LIB-033). The store closes the
/// position gap; every instruction and nested heading stays in its
/// previous relative order and therefore belongs to the preceding
/// section — which is exactly why LIB-037 (§6.4) refuses a level-2
/// heading whose section still holds ANY item (instructions, nested
/// headings, hidden rows included): a root section has no previous
/// section to move them into. The refusal is the typed `E_VALIDATION`
/// naming `id` with the blocking item count, checked before any write;
/// an empty root and every nested heading delete as before. The
/// delete and `heading.deleted` journal entry share one transaction;
/// no revision is written.
#[tauri::command]
#[specta::specta]
pub(crate) async fn heading_delete<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<(), AppError> {
    heading_delete_impl(app, id)
        .await
        .inspect_err(logging::heading_delete_failed)
}

async fn heading_delete_impl<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), AppError> {
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            let heading = heading_of(transaction, &id)?;
            // LIB-037: only a ROOT section can be refused, so the
            // ordered read and the ALG-060 walk run for level-2
            // headings alone. The widened scope keeps hidden
            // instructions in the picture (D-11: they are items of
            // the structure), and the branch's section covers
            // instructions and nested headings alike — the module
            // never re-implements the walk.
            if heading.heading_level == Some(2) {
                let rows = list_items(transaction, ItemScope::All)
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
                let section_len = root_section_len(&rows, &id)?;
                if section_len > 0 {
                    return Err(with_number(
                        field_refusal(
                            "id",
                            "a top-level section that still holds items cannot be deleted",
                        ),
                        "items",
                        section_len,
                    ));
                }
            }
            delete_heading(transaction, &id)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
            journal(
                transaction,
                mirror,
                Action::HeadingDeleted,
                EntityType::Heading,
                &id,
                None,
            )?;
            Ok(())
        })
        .await
}

// ---------------------------------------------------------------------------
// items_move (T-095)
// ---------------------------------------------------------------------------

/// Resolves a move destination over the ordered rows and the converted
/// core items: the insertion gap and, for a branch dropped into a
/// heading, its aligned root level. The `IntoHeading` arm reads the
/// target heading's decoded level through [`stored_heading_level`],
/// refusing a corrupt cell through the belt-two fallback.
fn resolve_move_target(
    rows: &[LibraryItem],
    core: &[CoreLibraryItem],
    source_is_heading: bool,
    source_range: &Range<usize>,
    target: &MoveTarget,
) -> Result<(usize, Option<u8>), AppError> {
    match target {
        MoveTarget::AfterItem { id: target_id } => {
            let index = index_of(rows, target_id, "target")?;
            Ok((index + 1, None))
        }
        MoveTarget::IntoHeading { id: target_id } => {
            let index = index_of(rows, target_id, "target")?;
            if rows[index].kind != ItemKind::Heading {
                return Err(field_refusal(
                    "target",
                    "a drop target must be a heading row",
                ));
            }
            if source_is_heading && source_range.contains(&index) {
                return Err(field_refusal(
                    "target",
                    "a branch cannot be dropped inside itself or its descendants",
                ));
            }
            let target_branch = heading_branch(core, index).map_err(branch_error)?;
            let level = stored_heading_level(&rows[index])?;
            Ok((
                target_branch.range.end,
                source_is_heading.then_some(level + 1),
            ))
        }
        MoveTarget::Root => Ok((0, source_is_heading.then_some(2))),
    }
}

/// The pure move plan over the ordered rows: source identity, the
/// moved/aligned core permutation and the dragged pre-move range.
/// `Ok(None)` is an identity move (nothing to write).
#[derive(Debug)]
struct PlannedMove {
    source_range: Range<usize>,
    source_is_heading: bool,
    moved: Vec<CoreLibraryItem>,
}

/// Computes one move over the ordered rows: converts the rows to core
/// (refusing a corrupt stored level through the belt-two fallback),
/// resolves the dragged range and destination, aligns a branch's root
/// level when dropped on a heading/header, and returns the permutation.
fn plan_move(
    rows: &[LibraryItem],
    id: &str,
    target: &MoveTarget,
) -> Result<Option<PlannedMove>, AppError> {
    let source_index = index_of(rows, id, "id")?;
    let source_is_heading = rows[source_index].kind == ItemKind::Heading;
    let core = core_items_or_refuse(rows)?;
    // ALG-060 resolves the dragged range ONCE, before any level
    // alignment or insertion can change the surrounding geometry.
    let source_range = if source_is_heading {
        heading_branch(&core, source_index)
            .map_err(branch_error)?
            .range
    } else {
        source_index..source_index + 1
    };

    let (target_index, aligned_root_level) =
        resolve_move_target(rows, &core, source_is_heading, &source_range, target)?;

    let moved = if let Some(level) = aligned_root_level {
        // Align exactly the dragged pre-move range. Re-resolving
        // the branch after insertion could absorb an adjacent
        // section when the old root level closed on it but the
        // new, deeper root level does not.
        let aligned = shift_branch_to_level(&core, source_index, level)
            .map_err(|error| level_error(error, "heading_level", HEADING_LEVEL_BOUNDS_KEY))?;
        move_range(&aligned, source_range.clone(), target_index).map_err(reorder_error)?
    } else if source_is_heading {
        move_branch(&core, source_index, target_index).map_err(reorder_error)?
    } else {
        move_range(&core, source_range.clone(), target_index).map_err(reorder_error)?
    };

    if moved == core {
        return Ok(None);
    }
    Ok(Some(PlannedMove {
        source_range,
        source_is_heading,
        moved,
    }))
}

/// Moves one instruction or a whole heading branch in one transaction
/// (ALG-060/061). The target names a semantic drop outcome; the core
/// computes the original-list insertion gap and rejects a branch's own
/// interior. Dropping a branch on a heading/header also aligns every
/// heading level through ALG-062 before any write.
///
/// Complexity over database input: the ordered read, core conversion,
/// branch resolution, move, optional alignment and order persistence are
/// each O(N); level updates touch only changed headings. No text scan is
/// nested inside another. A real move journals one `heading.changed` or
/// `instruction.changed` entry with the moved-row count; an identity
/// move writes and journals nothing.
#[tauri::command]
#[specta::specta]
pub(crate) async fn items_move<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    target: MoveTarget,
) -> Result<(), AppError> {
    items_move_impl(app, id, target)
        .await
        .inspect_err(logging::items_move_failed)
}

async fn items_move_impl<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    target: MoveTarget,
) -> Result<(), AppError> {
    let database = managed_db(&app)?;
    database
        .run_with_mirror(move |transaction, mirror| {
            let rows = list_items(transaction, ItemScope::All)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Headings))?;
            let Some(plan) = plan_move(&rows, &id, &target)? else {
                return Ok(());
            };
            let moved_count = plan.source_range.len();
            apply_core_items(transaction, &rows, &plan.moved)?;
            let (action, entity_type) = if plan.source_is_heading {
                (Action::HeadingChanged, EntityType::Heading)
            } else {
                (Action::InstructionChanged, EntityType::Instruction)
            };
            journal(
                transaction,
                mirror,
                action,
                entity_type,
                &id,
                Some(Details::Bulk {
                    changed: u64::try_from(moved_count)
                        .expect("a moved library range cannot exceed u64 rows"),
                }),
            )?;
            Ok(())
        })
        .await
}

// ---------------------------------------------------------------------------
// The mapper belt arms (D-274)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    //! The fallback hand of the heading module's field-validator
    //! mapper, pinned at the mapper level: the arm is unreachable
    //! from the heading commands (the mapping's own comment says the
    //! member cannot arrive), so a synthetic input is the only
    //! honest drive. The library store-mapper verdicts this module
    //! once pinned — the corrupt cell, the order fallback, the
    //! family belt — moved with the mapper to `store_errors_tests.rs`
    //! (`LibraryFamily::Headings`); the duplicate-title wire pin is
    //! NEW there (T-591 wrote it red-first against this module's old
    //! catch-all, then migrated it with the mapper — no heading-side
    //! pin existed before, T-590 had removed the producer); the
    //! corrupt-cell end-to-end pin for the library family lives in
    //! `library_tests.rs`. The stored heading-level belt-two arms
    //! (T-682, D-640) are pinned here at the pure mapping/planning
    //! seams with hand-built broken row sets: the decoder refuses a
    //! tampered cell first, so a real-DB tamper seam would pin the
    //! decoder, not these arms.

    use super::*;
    use crate::errors::ErrorCode;
    use eunomia_store::library::ItemState;

    const MISSING_LEVEL_MESSAGE: &str = "a stored heading_level cell is outside its vocabulary";
    const RANGE_LEVEL_MESSAGE: &str = "a stored heading level is outside 2..=6: invalid heading level 9: headings are levels 2 to 6";

    fn heading_row(id: &str, level: Option<u8>) -> LibraryItem {
        LibraryItem {
            id: id.to_owned(),
            kind: ItemKind::Heading,
            position: 1,
            heading_level: level,
            title: "Heading".to_owned(),
            state: ItemState::Active,
            created_at: "2026-01-01T00:00:00Z".to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
            hidden_at: None,
        }
    }

    fn instruction_row(id: &str) -> LibraryItem {
        LibraryItem {
            id: id.to_owned(),
            kind: ItemKind::Instruction,
            position: 1,
            heading_level: None,
            title: "Instruction".to_owned(),
            state: ItemState::Active,
            created_at: "2026-01-01T00:00:00Z".to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
            hidden_at: None,
        }
    }

    fn expected_level_message(level: Option<u8>) -> &'static str {
        match level {
            None => MISSING_LEVEL_MESSAGE,
            Some(_) => RANGE_LEVEL_MESSAGE,
        }
    }

    fn assert_library_corrupt(error: &AppError, message: &str) {
        assert_eq!(error.code, ErrorCode::DbLocked);
        assert_eq!(error.message_key, "errors.db_locked");
        assert!(error.params.is_empty(), "no raw cell travels");
        let details = error.details.as_ref().expect("the refusal carries details");
        assert_eq!(details.os_code, None);
        assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
        assert_eq!(details.os_message.as_deref(), Some(message));
    }

    fn assert_heading_level_refusal(
        result: Result<impl std::fmt::Debug, AppError>,
        level: Option<u8>,
    ) {
        let error = result.expect_err("a corrupt stored heading level must refuse");
        assert_library_corrupt(&error, expected_level_message(level));
    }

    #[test]
    fn stored_heading_level_refuses_corrupt_cells_and_keeps_the_valid_level() {
        for level in [None, Some(9)] {
            assert_heading_level_refusal(stored_heading_level(&heading_row("h", level)), level);
        }
        assert_eq!(
            stored_heading_level(&heading_row("h", Some(5))).expect("a valid level decodes"),
            5
        );
    }

    #[test]
    fn heading_record_from_store_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            assert_heading_level_refusal(HeadingRecord::from_store(heading_row("h", level)), level);
        }
        let record = HeadingRecord::from_store(heading_row("h", Some(4)))
            .expect("a valid heading row shapes into its record");
        assert_eq!(record.id, "h");
        assert_eq!(record.level, 4);
    }

    #[test]
    fn changed_heading_levels_refuses_corrupt_level_cells() {
        let after = core_items(&[heading_row("h", Some(3))]).expect("the valid fixture converts");
        for level in [None, Some(9)] {
            let before = [heading_row("h", level)];
            assert_heading_level_refusal(
                changed_heading_levels(&before, &after).map(|updates| updates.len()),
                level,
            );
        }
        let before = [heading_row("h", Some(3))];
        let after = core_items(&[heading_row("h", Some(4))]).expect("the valid fixture converts");
        let updates = changed_heading_levels(&before, &after).expect("valid rows plan updates");
        assert_eq!(updates, vec![("h", 4)]);
    }

    #[test]
    fn parent_branch_end_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            let rows = [heading_row("p", level)];
            assert_heading_level_refusal(parent_branch_end(&rows, "p"), level);
        }
        let rows = [heading_row("p", Some(2)), instruction_row("i")];
        assert_eq!(
            parent_branch_end(&rows, "p").expect("valid rows resolve the branch end"),
            3
        );
    }

    #[test]
    fn planned_level_change_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            let rows = [heading_row("h", level)];
            assert_heading_level_refusal(planned_level_change(&rows, "h", 4), level);
        }
        let rows = [heading_row("h", Some(2))];
        assert_eq!(
            planned_level_change(&rows, "h", 5).expect("valid rows change the level"),
            5
        );
    }

    #[test]
    fn planned_branch_shift_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            let rows = [heading_row("h", level)];
            assert_heading_level_refusal(
                planned_branch_shift(&rows, "h", 1).map(|(_, changed)| changed),
                level,
            );
        }
        let rows = [heading_row("h", Some(2))];
        let (shifted, changed) = planned_branch_shift(&rows, "h", 1).expect("valid rows shift");
        assert_eq!(changed, 1);
        assert_eq!(
            shifted,
            core_items(&[heading_row("h", Some(3))]).expect("the valid fixture converts")
        );
    }

    #[test]
    fn root_section_len_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            let rows = [heading_row("h", level)];
            assert_heading_level_refusal(root_section_len(&rows, "h"), level);
        }
        let rows = [heading_row("h", Some(2)), instruction_row("i")];
        assert_eq!(
            root_section_len(&rows, "h").expect("valid rows walk the section"),
            1
        );
    }

    #[test]
    fn plan_move_refuses_corrupt_level_cells() {
        for level in [None, Some(9)] {
            let rows = [heading_row("h", level)];
            assert_heading_level_refusal(plan_move(&rows, "h", &MoveTarget::Root), level);
        }
        let rows = [heading_row("h", Some(2))];
        assert!(
            plan_move(&rows, "h", &MoveTarget::Root)
                .expect("a valid identity move plans")
                .is_none()
        );
    }

    #[test]
    fn resolve_move_target_refuses_corrupt_target_level_cells() {
        let target = MoveTarget::IntoHeading {
            id: "target".to_owned(),
        };
        let core =
            core_items(&[heading_row("target", Some(2))]).expect("the valid core fixture converts");
        for level in [None, Some(9)] {
            let rows = [heading_row("target", level)];
            assert_heading_level_refusal(
                resolve_move_target(&rows, &core, false, &(0..1), &target),
                level,
            );
        }
        let valid_rows = [heading_row("target", Some(3))];
        let valid_core = core_items(&valid_rows).expect("the valid core fixture converts");
        assert_eq!(
            resolve_move_target(&valid_rows, &valid_core, false, &(0..1), &target)
                .expect("a valid target resolves"),
            (1, None)
        );
    }

    #[test]
    fn an_unmapped_field_validator_outcome_maps_to_the_field_family_fallback() {
        // Arrange: the variant-name member — the heading commands
        // validate heading titles only, so the member cannot arrive;
        // the mapping stays total without mislabeling a field.
        let stored = LibraryFieldError::VariantNameEmpty;

        // Act
        let app_error = heading_title_error(stored);

        // Assert
        assert_eq!(app_error.code, ErrorCode::DbLocked);
        assert!(app_error.params.is_empty());
        let details = app_error.details.expect("the details carry the cause");
        assert_eq!(details.os_kind.as_deref(), Some("LibraryFieldError"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("a different library field validator outcome reached a heading command")
        );
    }
}
