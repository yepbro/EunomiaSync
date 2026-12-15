//! The library tree read (T-083, D-187; the audit's part-4 P2 split,
//! T-593/D-565): the `library_get` DTOs, the one-transaction read and
//! the tree assembly, plus the one-row extraction the instruction
//! commands' answers share — moved out of `commands.rs` (the thin
//! `library_get` command stays there). D-560's corrupt-fallback arms
//! and the D-268 label-mode derivation move verbatim.

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};

use eunomia_core::gaps::heading_level_gaps;
use eunomia_core::library::{HeadingLevel, InstructionState, LibraryItem as CoreLibraryItem};
use eunomia_core::project::Color;
use eunomia_core::project_validators::validate_color;

use crate::app_support::{managed_db, narrow_u32, projects_store_to_app_error};
use crate::errors::{AppError, d037_fallback};
use crate::markdown;
use crate::store_errors::{LibraryFamily, library_to_app_error};

/// The `markdown_preview` response (§7.10 Library module): the
/// sanitized preview HTML plus D-15's non-blocking Markdown warnings.
/// A named struct since T-056, which carried only `html` in the shape
/// T-057's warnings list was already planned for; the `warnings` field
/// joined in a coordinated bindings regeneration (T-057) without
/// reshaping the wire the UI already consumes — `html` keeps its
/// position and meaning.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct MarkdownPreview {
    /// The sanitized HTML (SEC-005): pulldown-cmark's render with
    /// every raw-HTML fragment of the text escaped into visible text
    /// and no resource-loading element anywhere —
    /// [`markdown::preview`] is the pipeline and its policy.
    pub(crate) html: String,
    /// The Markdown warnings (D-15, §7.3 LIB-002/009…016's "Markdown
    /// warnings (for example, an unclosed code block) that do not
    /// block saving"): one entry per finding, in source order, empty
    /// for clean text. Pure data for the editor's Preview UI — the
    /// save path never reads them and the command never fails because
    /// of them ([`markdown::MarkdownWarning`] is the taxonomy,
    /// [`markdown::preview`] the detection, in the same single parse
    /// pass as the HTML).
    pub(crate) warnings: Vec<markdown::MarkdownWarning>,
}

// ---------------------------------------------------------------------------
// `library_get` (T-083, §7.10 Library module, §7.3 LIB-001/008/014,
// spec-table D-14, LIB-032; D-187)
// ---------------------------------------------------------------------------

/// One row of the `library_get` tree: an instruction or a section
/// heading, tagged `kind` with the §6.2 literals (`"instruction"`,
/// `"heading"` — the spellings the core domain type serializes to).
///
/// The tree is ONE flat vector in `position` order (§7.3: one
/// structure for all projects; OUT-001: the file order equals the
/// library order). The order is expressed as collection order and the
/// position NUMBER is deliberately not repeated on the wire — the
/// core `library` precedent: one fact, one place, nothing to drift.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum LibraryTreeItem {
    /// An instruction row (§2 "Instruction").
    Instruction(LibraryInstructionEntry),
    /// A section heading row (§2 "Section heading").
    Heading(LibraryHeadingEntry),
}

/// An instruction's tree row — the LIB-001/008 field set plus the
/// inline variant list and the assignment labels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct LibraryInstructionEntry {
    /// The row id (UUIDv7 TEXT, DB-002).
    pub(crate) id: String,
    /// The instruction's main name (§6.9, 1–200 after trimming).
    pub(crate) title: String,
    /// The §6.4 visibility state (core [`InstructionState`]: `active`
    /// or `hidden`) the "Show hidden" filter (D-14) and the dashed
    /// chip (MAIN-013) read.
    pub(crate) state: InstructionState,
    /// The number of ACTIVE variants (DB-010's own scope; a
    /// soft-deleted variant is not counted) — the card's LIB-001
    /// field, derived in the same pass that builds
    /// [`Self::variants`].
    pub(crate) variant_count: u32,
    /// Creation time, DB-002 UTC — the row's own value.
    pub(crate) created_at: String,
    /// Last snapshot-visible write of the INSTRUCTION row, DB-002 UTC
    /// — a title rename or a hide/restore restamps it. A variant's
    /// own edits restamp the variant's row, not this one; a pure
    /// position move and a main-flag promotion restamp nothing (the
    /// store's §9.8/D-16 rule, `library.rs`'s module docs).
    pub(crate) updated_at: String,
    /// The instruction's ACTIVE variants, in the store's creation
    /// order (`created_at, id`). The main variant is identified by
    /// its `is_main` flag, not by its place: a `variant_set_main`
    /// promotion moves the flag without reordering the list (LIB-002's
    /// "main first" is the editor's own display rule).
    pub(crate) variants: Vec<LibraryVariantEntry>,
    /// The colored labels (LIB-001): exactly the ACTIVE projects with
    /// an assignment on this instruction, in the projects' own
    /// `sort_order`, each naming the assigned variant. An archived
    /// project's kept assignment rows (DB-014) never label — the
    /// labels sit on rows of a matrix whose columns are the active
    /// projects (MAIN-001, D-187).
    pub(crate) project_labels: Vec<ProjectLabelEntry>,
}

/// One variant of the served instruction — the tree's own view, not
/// the editor's: identity and the two flags the row UI reads, no
/// content (the variant-editor command family owns the text; D-187).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct LibraryVariantEntry {
    /// The variant's id (DB-002) — the identity `assignment_set` and
    /// the variant commands address.
    pub(crate) id: String,
    /// The variant's name (§6.9, unique among the instruction's
    /// active variants, NOCASE).
    pub(crate) name: String,
    /// The main-variant flag (DB-010): exactly one active variant of
    /// an instruction carries it — the click-assign default
    /// (MAIN-001) and the LIB-024 delete disable read it.
    pub(crate) is_main: bool,
    /// LIB-014: this variant is EMPTY in D-13's sense — "outputs no
    /// text" — decided by the build's own oracle
    /// (`normalize::variant_text`, ALG-002), so a whitespace-only
    /// stored body counts exactly as it counts in a built file. The
    /// empty-variant icon and the dimmed style read it; an empty
    /// variant is assignable (LIB-015, D-13) and the emptiness never
    /// blocks anything.
    pub(crate) is_empty: bool,
}

/// The cell mode a label's assignment carries (LIB-001, the read-side
/// fact MAIN-034's UI reads): derived on the read from the assignment
/// target's stored shape — §6.2's three legal arms, already decoded by
/// the store (migration 0004/D-238) — never stored itself. The label's
/// `variant_id` alone could not tell the two variant-naming forms
/// apart (an extend cell and a plain variant cell both name one), and
/// the implicit "`None` means replace" convention is retired with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LabelMode {
    /// A plain variant target (MAIN-001): the cell outputs the
    /// variant's text.
    Variant,
    /// Replace-mode per-project custom text (MAIN-007): the custom
    /// text is the whole cell output, no variant reference.
    Replace,
    /// MAIN-034's extend cell: the cell keeps its base variant beside
    /// the supplement text (ALG-023 composes the two). The supplement
    /// TEXT itself stays off this surface — the editor's prefill read
    /// is MAIN-034's own UI task (the D-238 defer narrows to the
    /// text, never to this mode fact).
    Extend,
}

/// One project label of an instruction row (LIB-001): the chip's own
/// facts plus which variant the assignment names — a variant target's
/// variant or an extend cell's base (MAIN-034), `None` for a
/// replace-mode custom cell (MAIN-007) — the acceptance criterion's
/// pair (labels match assignments), plus the cell's [`LabelMode`] —
/// the read-side fact that tells the two variant-naming forms apart
/// (D-268: the mode half of the D-238 defer, landed; the supplement
/// text's half stays with MAIN-034's UI task).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectLabelEntry {
    /// The project's id — the identity the matrix column and the
    /// assignment commands share.
    pub(crate) project_id: String,
    /// The project's display name (the chip's tooltip text, the
    /// MAIN-28 pattern).
    pub(crate) name: String,
    /// The color-badge label, 1–6 characters (DB-042).
    pub(crate) label: String,
    /// The palette member (DB-040) the chip renders.
    pub(crate) color: Color,
    /// The variant the assignment names — a variant target's variant
    /// (MAIN-001) or an extend cell's base (MAIN-034) — or `None` when
    /// this project carries replace-mode per-project custom text
    /// (MAIN-007). D-02 still allows only one assignment target per
    /// project/instruction pair.
    pub(crate) variant_id: Option<String>,
    /// The cell mode the read derives from the same assignment target
    /// the `variant_id` above reads — one match produces both facts,
    /// so they cannot disagree. MAIN-034's UI reads it for the "+"
    /// chip, the editor title naming the supplemented variant, and
    /// the mode radio group.
    pub(crate) mode: LabelMode,
}

/// A heading's tree row (§2 "Section heading", LIB-030).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct LibraryHeadingEntry {
    /// The row id (DB-002).
    pub(crate) id: String,
    /// The heading's title (§6.9, 1–200 after trimming).
    pub(crate) title: String,
    /// The heading level, 2–6 (`##`…`######`), as core's canonical
    /// [`HeadingLevel`] (serialized on the wire as the schema integer).
    pub(crate) level: HeadingLevel,
    /// The LIB-032 skip flag: this heading ARRIVES more than one
    /// level deeper than the heading before it (`##` then `####`).
    /// Legal input marked with the warning icon — never a validation
    /// (D-072); computed by [`eunomia_core::gaps::heading_level_gaps`]
    /// over the served collection.
    pub(crate) level_skipped: bool,
    /// The skipped-from level (LIB-032/T-349, D-199): the pair's
    /// other half — the previous heading's level, 2–6 — exactly when
    /// this row IS the deep half of a gap (the same rows
    /// `level_skipped` is true for); `None` for every other heading.
    /// One report (`heading_level_gaps`) builds both facts.
    pub(crate) from_level: Option<HeadingLevel>,
}

/// The `library_get` command's read, gathered by the one transaction
/// (D-037) and assembled outside it — the four lists the tree is
/// built from, all read inside the same snapshot.
pub(crate) struct LibraryRead {
    /// The items in `position` order (the served scope).
    pub(crate) items: Vec<eunomia_store::library::LibraryItem>,
    /// The served instructions' active variants, grouped per
    /// instruction by construction — the whole matrix for
    /// `library_get`, the one row's instruction for the
    /// instruction commands' answer read (D-619).
    pub(crate) variants: Vec<eunomia_store::library::Variant>,
    /// The active projects the served assignments label, in
    /// `sort_order` — every active project for `library_get`, the
    /// assigned ones for the one-row read.
    pub(crate) projects: Vec<eunomia_store::projects::Project>,
    /// The served instructions' assignment rows of active
    /// projects, in the projects' `sort_order` order — the whole
    /// matrix for `library_get`, the one instruction's for the
    /// one-row read.
    pub(crate) assignments: Vec<eunomia_store::library::Assignment>,
}

/// The `library_get` answer (§7.10, D-200): the served tree plus the
/// D-14 number — the count of hidden instructions the default scope
/// does NOT serve.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct LibraryGetResult {
    /// The flat position-ordered tree (D-187) — every row
    /// LIB-001/008 names under the asked scope.
    pub(crate) tree: Vec<LibraryTreeItem>,
    /// The number of hidden instructions (`state = 'hidden'`; the
    /// D-14 "Show hidden" toggle's number). Scope-independent: the
    /// same count under either scope, computed in the same read
    /// transaction — the default answer knows its hidden half without
    /// serving it. Saturated at `u32::MAX` (the `variant_count`
    /// precedent: specta forbids 64-bit integers on the wire).
    pub(crate) hidden_count: u32,
}

/// The body of [`library_get`], split the `projects_list` way so the
/// one logging edge covers every failure path: the missing database
/// and the ordered read.
pub(crate) async fn library_get_impl<R: Runtime>(
    app: AppHandle<R>,
    include_hidden: Option<bool>,
) -> Result<LibraryGetResult, AppError> {
    let database = managed_db(&app)?;
    let scope = if include_hidden == Some(true) {
        eunomia_store::library::ItemScope::All
    } else {
        eunomia_store::library::ItemScope::Active
    };
    let read = database
        .run(move |transaction| {
            let items = eunomia_store::library::list_items(transaction, scope)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            let variants = eunomia_store::library::list_active_variants(transaction)
                .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            let projects = eunomia_store::projects::list(
                transaction,
                eunomia_store::projects::ListScope::Active,
            )
            .map_err(projects_store_to_app_error)?;
            let assignments =
                eunomia_store::library::list_assignments_for_active_projects(transaction)
                    .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            // D-200: the D-14 number rides the SAME read transaction —
            // the default answer knows its hidden half without serving
            // it.
            let hidden_count = eunomia_store::library::count_items(
                transaction,
                eunomia_store::library::ItemScope::Hidden,
            )
            .map_err(|error| library_to_app_error(error, LibraryFamily::Instructions))?;
            Ok((
                LibraryRead {
                    items,
                    variants,
                    projects,
                    assignments,
                },
                hidden_count,
            ))
        })
        .await?;
    let (read, hidden_count) = read;
    let tree = assemble_library_tree(read)?;
    Ok(LibraryGetResult {
        tree,
        // The wire bound's saturation (the `variant_count`
        // precedent): the COUNT is i64, the wire is u32.
        hidden_count: narrow_u32(hidden_count),
    })
}

/// Builds the wire tree from the one-transaction read — pure, linear
/// in the rows read (rule 6): one pass groups the variants per
/// instruction, one pass indexes the assignments per instruction (the
/// projects are already in `sort_order`, so the labels come out in
/// column order), and the skip flags come from one
/// [`eunomia_core::gaps::heading_level_gaps`] walk over the served
/// items (instructions are transparent to the pair walk, so the flag
/// set is identical under either scope; the indices address the
/// served collection — the list the UI renders).
///
/// D-200: the answer also carries `hidden_count` — the read's fifth
/// fact, the same transaction's hidden-scope count.
///
/// # Errors
///
/// The two stored-data invariants the assembly leans on answer the
/// D-037 corrupt fallback (D-560): an assignment whose project is
/// missing from the same snapshot's active list, and a stored heading
/// level outside its §6.2 matrix (a NULL or out-of-range cell). The
/// first is unreachable through the API (the same-transaction INNER
/// JOIN); the second is unreachable even past a constraint bypass (the
/// store's row decoder mirrors the §6.2 CHECK matrix and refuses the
/// cell first) — a damaged database refuses at the store decoder or
/// here, and neither aborts the read.
pub(crate) fn assemble_library_tree(read: LibraryRead) -> Result<Vec<LibraryTreeItem>, AppError> {
    // The active variants grouped per instruction — the read's own
    // order (`instruction_id, created_at, id`) already groups them,
    // and within one instruction it is the creation order.
    let mut variants_by_instruction: std::collections::HashMap<
        &str,
        Vec<&eunomia_store::library::Variant>,
    > = std::collections::HashMap::with_capacity(read.variants.len());
    for variant in &read.variants {
        variants_by_instruction
            .entry(variant.instruction_id.as_str())
            .or_default()
            .push(variant);
    }
    // The label carrier: the active projects by id, then the
    // assignments walked in the store's own order
    // (`p.sort_order, i.position`) — walking them in that order
    // leaves every instruction's labels in the projects' column
    // order.
    let projects_by_id: std::collections::HashMap<&str, &eunomia_store::projects::Project> = read
        .projects
        .iter()
        .map(|project| (project.id.as_str(), project))
        .collect();
    let mut labels_by_instruction: std::collections::HashMap<&str, Vec<ProjectLabelEntry>> =
        std::collections::HashMap::with_capacity(read.assignments.len());
    for assignment in &read.assignments {
        // Unreachable through the API: both reads — the projects list
        // and the assignments query — apply the same
        // `p.state = 'active'` predicate inside the one `Db::run`
        // snapshot (the query's INNER JOIN never serves an orphan),
        // so every assignment's project is in the map. A database
        // that bypassed the constraints still gets the typed refusal
        // — the D-037 corrupt fallback, never the aborting panic the
        // audit flagged (D-560); the sentence is fixed and class-only,
        // no stored id travels (rule 8).
        let project = projects_by_id
            .get(assignment.project_id.as_str())
            .ok_or_else(|| {
                d037_fallback(
                    "LibraryCorrupt",
                    "an assignment's project is missing from the same snapshot's active list",
                )
            })?;
        // The stored color cell passes the core palette gate: the
        // column has no schema CHECK, so an out-of-palette cell is
        // corruption (the same class-only fallback the sibling
        // stored-data arms answer), never a guess or a panic.
        let color = validate_color(&project.color).map_err(|_| {
            d037_fallback(
                "LibraryCorrupt",
                "a stored color cell is outside its palette",
            )
        })?;
        labels_by_instruction
            .entry(assignment.instruction_id.as_str())
            .or_default()
            .push({
                // One match over the store's decoded target produces
                // BOTH wire facts, so the mode and the named variant
                // can never disagree (D-268): a variant target reads
                // `variant`, an extend cell `extend` with its base
                // ("Labels match the assignments", LIB-001), a
                // replace cell `replace` with no variant to name.
                let (variant_id, mode) = match &assignment.target {
                    eunomia_store::library::AssignmentTarget::Variant(variant_id) => {
                        (Some(variant_id.clone()), LabelMode::Variant)
                    }
                    eunomia_store::library::AssignmentTarget::Extend { base, .. } => {
                        (Some(base.clone()), LabelMode::Extend)
                    }
                    eunomia_store::library::AssignmentTarget::Custom(_) => {
                        (None, LabelMode::Replace)
                    }
                };
                ProjectLabelEntry {
                    project_id: project.id.clone(),
                    name: project.name.clone(),
                    label: project.label.clone(),
                    color,
                    variant_id,
                    mode,
                }
            });
    }
    // The LIB-032 skip walk over the SERVED items: the store's ONE
    // row→core mapping (D-543) turns the rows into the domain values
    // the gaps module reads (instructions with an empty variant
    // vector — the walk reads headings only), and the reports'
    // `to_index` addresses this very collection. The mapping's
    // core-items refusal (a stored heading level outside its §6.2
    // matrix — the NULL arm or the range arm) is the SECOND belt: the
    // store's row decoder already mirrors the §6.2 CHECK matrix on the
    // read and refuses the cell first, so this arm is unreachable
    // through the API — and it answers the D-037 corrupt fallback like
    // every other stored-data arm in the module (D-560): a damaged
    // database that bypassed both belts refuses, it does not abort the
    // read. The one decode this pass performs is reused by the tree
    // pass below through the zip.
    let core_items = eunomia_store::library::core_items(&read.items).map_err(|_| {
        d037_fallback(
            "LibraryCorrupt",
            "a stored heading level is outside its §6.2 matrix",
        )
    })?;
    // One gaps pass, one fact container (D-199): the map is keyed by
    // the gap's `to_index`, so its key set IS the skip set —
    // `level_skipped` and `from_level` cannot disagree, because they
    // are two reads of the same map.
    let gaps = heading_level_gaps(&core_items);
    let from_levels: std::collections::HashMap<usize, HeadingLevel> = gaps
        .iter()
        .map(|gap| (gap.to_index, gap.from_level))
        .collect();

    let mut tree = Vec::with_capacity(read.items.len());
    // The tree pass walks the store rows ZIPPED with the core vector:
    // the core half already carries the validated heading levels (the
    // single decode lives in the pass above), so the wire entry reads
    // its level from there instead of re-unwrapping the store cell —
    // one decode per row, not two (round-1 P3-3).
    for ((index, item), core) in read.items.iter().enumerate().zip(&core_items) {
        match core {
            CoreLibraryItem::Heading(heading) => {
                tree.push(LibraryTreeItem::Heading(LibraryHeadingEntry {
                    id: item.id.clone(),
                    title: item.title.clone(),
                    level: heading.level,
                    level_skipped: from_levels.contains_key(&index),
                    from_level: from_levels.get(&index).copied(),
                }));
            }
            CoreLibraryItem::Instruction(instruction) => {
                let variants = variants_by_instruction
                    .remove(item.id.as_str())
                    .unwrap_or_default();
                let variant_count = variants.len();
                tree.push(LibraryTreeItem::Instruction(LibraryInstructionEntry {
                    id: item.id.clone(),
                    title: item.title.clone(),
                    state: instruction.state,
                    variant_count: narrow_u32(variant_count),
                    created_at: item.created_at.clone(),
                    updated_at: item.updated_at.clone(),
                    variants: variants
                        .into_iter()
                        .map(|variant| LibraryVariantEntry {
                            id: variant.id.clone(),
                            name: variant.name.clone(),
                            is_main: variant.is_main,
                            // D-13's empty variant: "Outputs no text".
                            // The build's own oracle decides it —
                            // `normalize::variant_text` (ALG-002) is
                            // what a project file receives, so a
                            // whitespace-only stored body is empty
                            // here exactly as it is empty in the
                            // build (round-1 P2-2: the raw
                            // `content.is_empty()` was narrower than
                            // the canon). Linear, one pass per
                            // variant.
                            is_empty: eunomia_core::normalize::variant_text(&variant.content)
                                .is_empty(),
                        })
                        .collect(),
                    project_labels: labels_by_instruction
                        .remove(item.id.as_str())
                        .unwrap_or_default(),
                }));
            }
        }
    }
    Ok(tree)
}

// The library store mapper this module once spelled
// (`library_store_to_app_error`, the context-free column, and its
// enriched write twin `library_write_to_app_error`) is
// `crate::store_errors::library_to_app_error` with the
// `LibraryFamily::Instructions` and
// `LibraryFamily::InstructionWrites` families since T-591; the
// per-outcome fallback litany the context-free mapper carried is
// the family fallback's wording there.

/// Extracts the single row from the assembly of a one-instruction
/// read: [`assemble_library_tree`] — `library_get`'s OWN mapping, not
/// a fork — builds the tree, and with exactly one instruction served
/// the tree is exactly that row. The two arms below are unreachable
/// through the API (`instruction_of` refuses a heading row, and the
/// read carries exactly the one instruction item whose every row
/// yields an entry); a database that bypassed the constraints gets
/// the D-037 corrupt fallback instead of the aborting panic (D-560).
/// The messages carry no row content — a served title is user text,
/// never a diagnostic (rule 8).
pub(crate) fn single_instruction_row(
    read: LibraryRead,
) -> Result<LibraryInstructionEntry, AppError> {
    match assemble_library_tree(read)?.into_iter().next() {
        Some(LibraryTreeItem::Instruction(entry)) => Ok(entry),
        Some(LibraryTreeItem::Heading(_)) => Err(d037_fallback(
            "LibraryCorrupt",
            "the one-instruction read assembled to a heading row",
        )),
        None => Err(d037_fallback(
            "LibraryCorrupt",
            "the one-instruction read assembled to an empty tree",
        )),
    }
}

#[cfg(test)]
mod tests {
    //! The stored-data arms' corrupt fallback (D-560) — the shared
    //! fixtures and the four arms over the assembly and the one-row
    //! extraction, moved from `commands.rs`'s test module with the
    //! tree (T-593/D-565).

    use super::*;
    use crate::errors::ErrorCode;
    use eunomia_store::library::{ItemKind, ItemState};

    // ---- The stored-data arms' corrupt fallback (D-560) ----

    /// The D-037 corrupt envelope the four stored-data arms answer:
    /// `E_DB_LOCKED` with its default key, empty params (no raw cell
    /// travels, rule 8), and the family label plus the arm's own
    /// fixed sentence in the class-only details — literal oracles.
    fn assert_library_corrupt_envelope(error: &AppError, message: &str) {
        assert_eq!(error.code, ErrorCode::DbLocked);
        assert_eq!(error.message_key, "errors.db_locked");
        assert!(error.params.is_empty(), "no raw cell travels");
        let details = error.details.as_ref().expect("the refusal carries details");
        assert_eq!(details.os_code, None);
        assert_eq!(details.os_kind.as_deref(), Some("LibraryCorrupt"));
        assert_eq!(details.os_message.as_deref(), Some(message));
    }

    /// The four-list carrier with the given items and everything else
    /// empty — the minimal broken-snapshot fixture for the corrupt-arm
    /// seam tests (D-560); each test adds its own arm's poison.
    fn corrupt_arm_read(
        items: Vec<eunomia_store::library::LibraryItem>,
        assignments: Vec<eunomia_store::library::Assignment>,
    ) -> LibraryRead {
        LibraryRead {
            items,
            variants: Vec::new(),
            projects: Vec::new(),
            assignments,
        }
    }

    /// One instruction row in the fixture shape (the §6.2 matrix: no
    /// heading level), built by hand — the store's constructors cannot
    /// produce the broken invariants these tests exercise.
    fn instruction_item() -> eunomia_store::library::LibraryItem {
        eunomia_store::library::LibraryItem {
            id: "item-instruction".to_owned(),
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

    /// One heading row with the given stored level — the fixture's
    /// poison rides the level cell (`Some(9)` is outside the §6.2
    /// matrix's range; `None` is its NULL arm — the mapping's typed
    /// refusal answers both, never a valid heading row).
    fn heading_item(level: Option<u8>) -> eunomia_store::library::LibraryItem {
        eunomia_store::library::LibraryItem {
            id: "item-heading".to_owned(),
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

    #[test]
    fn an_orphan_assignment_maps_to_the_library_corrupt_fallback() {
        // The label-join invariant arm's seam oracle (D-560): the
        // assignments query INNER JOINs the active projects inside the
        // one snapshot, so an orphan assignment never enters a real
        // read — the broken snapshot is built here by hand, and the
        // arm must answer the typed refusal, not the aborting panic.
        let orphan = eunomia_store::library::Assignment {
            project_id: "project-missing".to_owned(),
            instruction_id: "item-instruction".to_owned(),
            target: eunomia_store::library::AssignmentTarget::Custom("text".to_owned()),
            created_at: "2026-01-01T00:00:00Z".to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
        };
        let read = corrupt_arm_read(vec![instruction_item()], vec![orphan]);

        // Act
        let error = assemble_library_tree(read)
            .expect_err("an assignment without its project must refuse the assembly");

        // Assert
        assert_library_corrupt_envelope(
            &error,
            "an assignment's project is missing from the same snapshot's active list",
        );
    }

    #[test]
    fn a_level_outside_the_six_two_matrix_maps_to_the_library_corrupt_fallback() {
        // The core-items arm's seam oracle (D-560, T-682): the §6.2
        // CHECK matrix keeps a heading's stored level in 2..=6 and
        // non-NULL, so the arm answers only a database that bypassed
        // the constraints — the typed refusal, never the aborting panic
        // (the full-stack twin rides the `ignore_check_constraints`
        // tamper seam in `library_tests.rs`). Both classes of the one
        // sentence are driven: the range arm (Some(9)) and the NULL arm
        // (None).
        for level in [Some(9), None] {
            let read = corrupt_arm_read(vec![heading_item(level)], Vec::new());

            // Act
            let error = assemble_library_tree(read)
                .expect_err("a heading level outside its §6.2 matrix must refuse the assembly");

            // Assert
            assert_library_corrupt_envelope(
                &error,
                "a stored heading level is outside its §6.2 matrix",
            );
        }
    }

    #[test]
    fn a_heading_item_in_the_one_row_read_maps_to_the_library_corrupt_fallback() {
        // The one-row read's heading arm (D-560): `instruction_of`
        // refuses a heading before the read happens, so the arm is
        // unreachable through the API — the broken snapshot is built
        // here by hand and the arm answers the typed refusal.
        let read = corrupt_arm_read(vec![heading_item(Some(2))], Vec::new());

        // Act
        let error = single_instruction_row(read)
            .expect_err("a heading item in the one-row read must refuse");

        // Assert
        assert_library_corrupt_envelope(
            &error,
            "the one-instruction read assembled to a heading row",
        );
    }

    #[test]
    fn an_empty_one_row_read_maps_to_the_library_corrupt_fallback() {
        // The one-row read's empty-tree arm (D-560): the read always
        // carries exactly the one item in hand, so the arm is
        // unreachable through the API — the broken snapshot is built
        // here by hand and the arm answers the typed refusal.
        let read = corrupt_arm_read(Vec::new(), Vec::new());

        // Act
        let error = single_instruction_row(read)
            .expect_err("an empty tree in the one-row read must refuse");

        // Assert
        assert_library_corrupt_envelope(
            &error,
            "the one-instruction read assembled to an empty tree",
        );
    }
}
