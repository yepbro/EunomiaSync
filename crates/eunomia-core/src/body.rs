//! Building the body of a project's target file (spec §9.2).
//!
//! The body is the Markdown every scheme writes the same way: section
//! headings that survive the ALG-020 inclusion rule and the normalized
//! texts (ALG-002) of the assigned variants, in library order. This
//! module is a direct transcription of the §9.2 pseudocode over the
//! immutable [`BuildSnapshot`](crate::snapshot::BuildSnapshot) — a
//! pure function with no I/O, like the rest of this crate.
//!
//! Rules the body lives by (spec §9.2, ALG-020…023):
//!
//! - **`included`** is the set of instructions that are active AND
//!   assigned to the project. A hidden instruction keeps its
//!   assignment in the snapshot but never reaches a file, and it does
//!   not keep a heading either (spec D-11, DB-013) — the state check
//!   is inside the pseudocode's `included`, not an afterthought.
//! - A heading goes in when its section — everything up to the next
//!   heading of the same or a higher level — holds at least one
//!   `included` instruction (ALG-020). Parents follow automatically:
//!   a nested section is inside the parent's range. An assignment
//!   with per-project custom text counts as assigned the same way —
//!   replace and extend modes alike (MAIN-007, MAIN-034).
//! - An instruction with an empty variant is `included`: it keeps its
//!   heading but contributes no block (spec D-13).
//! - The instruction's own name never enters the file (ALG-022); only
//!   the variant text does, after
//!   [`normalize::variant_text`](crate::normalize::variant_text).
//! - An extend cell contributes the ALG-023 composition: the NON-EMPTY
//!   halves of the normalized base-variant text and the normalized
//!   supplement, joined by exactly one blank line. The base is read
//!   at build time — the snapshot's current variant text — so library
//!   edits to the base flow into the cell.
//! - Blocks are separated by exactly one empty line (two line breaks);
//!   the body carries no trailing line break of its own.
//!
//! Boundary: everything scheme-specific is a later pipeline step and
//! deliberately absent here — the extra-file reading lines, the
//! creation marker and the empty-line-plus-marker tail of ALG-030, and
//! scheme B's markers with the surrounding file (ALG-031) all consume
//! this body; the base name / `<STEM>.project.md` file skeleton is
//! likewise not the body's concern. The returned value is the same for
//! schemes A, B and C, so [`build_body`] reads no project settings
//! beyond the project's identity.
//!
//! # Examples
//!
//! The example of spec §9.2 verbatim: a library of `## Style` with
//! instructions A and B, `### Tests` with instruction C, `## Release`
//! with instruction D — a project with only C assigned gets `## Style`,
//! `### Tests` and C's text, and no `## Release`:
//!
//! ```
//! use eunomia_core::assignment::{Assignment, AssignmentTarget};
//! use eunomia_core::body::build_body;
//! use eunomia_core::library::{
//!     Heading, HeadingLevel, Instruction, InstructionState, ItemId, LibraryItem, Variant, VariantId,
//! };
//! use eunomia_core::project::ProjectId;
//! use eunomia_core::snapshot::BuildSnapshot;
//!
//! # use eunomia_core::project::{BaseName, ExtraFile, ExtraFilePosition, ProjectWriteSettings, Scheme};
//! # use eunomia_core::snapshot::SnapshotProject;
//! # use std::path::Path;
//! # let project = SnapshotProject {
//! #     id: ProjectId::new("p1".to_owned()),
//! #     name: "demo".to_owned(),
//! #     root: Path::new("/repos/demo").to_owned(),
//! #     settings: ProjectWriteSettings {
//! #         scheme: Scheme::A,
//! #         base_name: BaseName::AgentsMd,
//! #         extra_local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
//! #         extra_project: ExtraFile { enabled: false, position: ExtraFilePosition::End },
//! #     },
//! # };
//! let heading =
//!     |id: &str, level: u8, title: &str| match HeadingLevel::try_from(level) {
//!         Ok(level) => LibraryItem::Heading(Heading {
//!             id: ItemId::new(id.to_owned()),
//!             level,
//!             title: title.to_owned(),
//!         }),
//!         Err(error) => panic!("invalid level: {error}"),
//!     };
//! let instruction = |id: &str, content: &str| {
//!     LibraryItem::Instruction(Instruction {
//!         id: ItemId::new(id.to_owned()),
//!         title: format!("Instruction {id}"),
//!         state: InstructionState::Active,
//!         variants: vec![Variant {
//!             id: VariantId::new(format!("v-{id}")),
//!             name: "Main".to_owned(),
//!             content: content.to_owned(),
//!         }],
//!     })
//! };
//!
//! let snapshot = BuildSnapshot::new(
//!     vec![project.clone()],
//!     vec![
//!         heading("h-style", 2, "Style"),
//!         instruction("a", "Answer in English."),
//!         instruction("b", "Be brief."),
//!         heading("h-tests", 3, "Tests"),
//!         instruction("c", "Run the test suite before every commit."),
//!         heading("h-release", 2, "Release"),
//!         instruction("d", "Tag releases."),
//!     ],
//!     vec![Assignment {
//!         project_id: project.id.clone(),
//!         instruction_id: ItemId::new("c".to_owned()),
//!         target: AssignmentTarget::Variant(VariantId::new("v-c".to_owned())),
//!     }],
//! )
//! .expect("the example library is a valid snapshot");
//!
//! let body = build_body(&snapshot, &project.id).expect("the project is in the snapshot");
//! assert_eq!(
//!     body,
//!     "## Style\n\n### Tests\n\nRun the test suite before every commit."
//! );
//! assert!(!body.contains("Release"));
//! ```

use std::borrow::Cow;
use std::collections::HashMap;

use crate::assignment::AssignmentTarget;
use crate::library::{ItemId, LibraryItem};
use crate::normalize;
use crate::project::ProjectId;
use crate::snapshot::BuildSnapshot;

/// The separator between two blocks (spec §9.2: `BLANK_LINE` = two
/// line breaks = exactly one empty line, ALG-022).
///
/// The crate's one spelling of §9.2's separator (D-547): this module
/// joins the blocks with it, and
/// [`target_file`](crate::target_file)'s ALG-030 join separates the
/// managed parts with the same constant.
pub(crate) const BLANK_LINE: &str = "\n\n";

/// The extend cell's effective text (ALG-023, MAIN-034): the NON-EMPTY
/// halves of the already-normalized base and supplement, joined by
/// exactly one blank line; an empty half contributes nothing (D-13), and
/// when both halves are empty the cell contributes nothing — the empty
/// string, which the block collection skips like any empty variant.
///
/// The halves arrive as [`Cow`]s from
/// [`normalize::variant_text_cow`](crate::normalize) — a clean half
/// rides along borrowed, so only the joined case (both halves
/// non-empty) allocates.
fn compose_extend<'a>(base: Cow<'a, str>, supplement: Cow<'a, str>) -> Cow<'a, str> {
    match (base.is_empty(), supplement.is_empty()) {
        (false, false) => Cow::Owned(format!("{base}\n\n{supplement}")),
        (false, true) => base,
        (true, false) => supplement,
        (true, true) => Cow::Borrowed(""),
    }
}

/// Builds one project's body from the snapshot (spec §9.2).
///
/// The function walks the snapshot's library items in order — the
/// library's `position` order, which the snapshot preserves (DB-005,
/// LIB-035, DoD 5) — and collects the blocks the §9.2 pseudocode
/// collects: headings whose section holds at least one included
/// instruction (ALG-020) and the effective texts of the included
/// instructions' assignments — the normalized variant text, the
/// normalized custom text (MAIN-007), or the ALG-023 composition of
/// an extend cell's base and supplement (MAIN-034). The blocks are
/// joined with one
/// empty line between neighbours; the result carries no trailing line
/// break (the file skeleton of ALG-030 adds everything after the
/// body).
///
/// The body is scheme-independent (A, B and C write the same body;
/// see the module docs), so the project's write settings are not read.
/// The resolution runs through `assigned_targets` and the §9.2 walk
/// through `build_body_from` — the seam the multi-project passes
/// call directly with a per-project map they already grouped, skipping
/// this function's whole-list assignment scan. The single-project
/// contract stays the simple one: linear in the snapshot's item and
/// assignment counts.
///
/// An empty result is a legitimate outcome — a project whose every
/// section is empty or hidden builds an empty body, which the sync
/// pipeline runs the spec D-25 confirmation for. It is returned as
/// [`Some`](`Option::Some`) of an empty [`String`], distinct from
/// [`None`](`Option::None`), which means the project is not among the
/// snapshot's projects at all — a caller that mixed up identifiers.
///
/// # Panics
///
/// Panics if an assignment's variant — a variant target or an extend
/// cell's base — is missing from its instruction's variants: impossible
/// for a snapshot built through
/// [`BuildSnapshot::new`](crate::snapshot::BuildSnapshot::new), which
/// rejects the shape (DB-012) at assembly; the panic marks a broken
/// invariant, not a data condition.
///
/// # Examples
///
/// ```
/// # use eunomia_core::assignment::{Assignment, AssignmentTarget};
/// # use eunomia_core::body::build_body;
/// # use eunomia_core::library::{
/// #     Heading, HeadingLevel, Instruction, InstructionState, ItemId, LibraryItem, Variant,
/// #     VariantId,
/// # };
/// # use eunomia_core::project::ProjectId;
/// # use eunomia_core::snapshot::BuildSnapshot;
/// # use std::path::Path;
/// # use eunomia_core::project::{BaseName, ExtraFile, ExtraFilePosition, ProjectWriteSettings, Scheme};
/// # use eunomia_core::snapshot::SnapshotProject;
/// # let project = SnapshotProject {
/// #     id: ProjectId::new("p1".to_owned()),
/// #     name: "demo".to_owned(),
/// #     root: Path::new("/repos/demo").to_owned(),
/// #     settings: ProjectWriteSettings {
/// #         scheme: Scheme::A,
/// #         base_name: BaseName::AgentsMd,
/// #         extra_local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
/// #         extra_project: ExtraFile { enabled: false, position: ExtraFilePosition::End },
/// #     },
/// # };
/// # let instruction = |id: &str, content: &str| {
/// #     LibraryItem::Instruction(Instruction {
/// #         id: ItemId::new(id.to_owned()),
/// #         title: format!("Instruction {id}"),
/// #         state: InstructionState::Active,
/// #         variants: vec![Variant {
/// #             id: VariantId::new(format!("v-{id}")),
/// #             name: "Main".to_owned(),
/// #             content: content.to_owned(),
/// #         }],
/// #     })
/// # };
/// let snapshot = BuildSnapshot::new(
///     vec![project.clone()],
///     vec![instruction("a", "First."), instruction("b", "Second.")],
///     vec![Assignment {
///         project_id: project.id.clone(),
///         instruction_id: ItemId::new("b".to_owned()),
///         target: AssignmentTarget::Variant(VariantId::new("v-b".to_owned())),
///     }],
/// )
/// .expect("valid");
///
/// // Only B is assigned: no headings exist, so the body is B's text…
/// let body = build_body(&snapshot, &project.id).expect("in the snapshot");
/// assert_eq!(body, "Second.");
///
/// // …and an unknown project has no body at all.
/// assert!(build_body(&snapshot, &ProjectId::new("nope".to_owned())).is_none());
/// ```
#[must_use]
pub fn build_body(snapshot: &BuildSnapshot, project: &ProjectId) -> Option<String> {
    if !snapshot.projects().iter().any(|known| known.id == *project) {
        return None;
    }

    let assigned = assigned_targets(snapshot, project);
    Some(build_body_from(snapshot.items(), &assigned))
}

/// Builds one project's body from the item list and the project's own
/// assignment targets (spec §9.2) — the borrowing seam the
/// multi-project passes of
/// [`content_build`](crate::content_build) call per project: items by
/// reference, the project's assignments as a map keyed by instruction
/// id (built once per pass by
/// [`BuildSnapshot::group_assignments`](crate::snapshot::BuildSnapshot::group_assignments),
/// looked up per project), so nothing is cloned, re-validated or
/// re-scanned per project.
///
/// The §9.2 `included` test — active AND assigned (D-11/DB-013) — is
/// evaluated at the lookups themselves, one walk of the items: an
/// instruction's block builds only when the item is active and the
/// map holds its target, and a heading's section-inclusion scan asks
/// the same question of every item in the range. The assignment join
/// is HashMap lookups only (no per-project vector search), so the
/// call is linear in the item count plus the map's size; resolving a
/// target's variant remains a linear scan of that one instruction's
/// variants — a pre-existing, D-593-deferred shape the store's schema
/// does not cap. Blocks are collected as [`Cow`]s — a text that
/// already satisfies ALG-002 rides along borrowed
/// ([`normalize::variant_text_cow`](crate::normalize)) — and joined
/// once at the end; only a heading block, a CR-carrying text or an
/// extend join allocates.
///
/// The map's keys may borrow from either side of the join — the
/// assignments' instruction ids or the items' own — DB-012 validation
/// guarantees the referenced instruction exists, so both spellings
/// resolve identically.
///
/// # Panics
///
/// Panics if an assignment's variant — a variant target or an extend
/// cell's base — is missing from its instruction's variants: the map
/// must come from a snapshot that passed
/// [`BuildSnapshot::new`](crate::snapshot::BuildSnapshot::new)'s
/// validation (DB-012); the panic marks a broken invariant, not a
/// data condition.
pub(crate) fn build_body_from<'a>(
    items: &'a [LibraryItem],
    assigned: &HashMap<&'a ItemId, &'a AssignmentTarget>,
) -> String {
    let mut blocks: Vec<Cow<'a, str>> = Vec::new();

    for (index, item) in items.iter().enumerate() {
        match item {
            LibraryItem::Heading(heading) => {
                // §9.2: end = first j > k with a heading of level <= L,
                // else len(items); the heading goes in when any item of
                // items[k+1..end) is included — an active instruction
                // with an assignment (the join, evaluated here).
                let level = heading.level.as_u8();
                let end = section_end(items, index, level);
                let section_includes =
                    items[index + 1..end]
                        .iter()
                        .any(|section_item| match section_item {
                            LibraryItem::Instruction(instruction) => {
                                instruction.is_active() && assigned.contains_key(&instruction.id)
                            }
                            LibraryItem::Heading(_) => false,
                        });
                if section_includes {
                    blocks.push(Cow::Owned(heading_block(level, &heading.title)));
                }
            }
            LibraryItem::Instruction(instruction) => {
                // The `included` test at the instruction's own lookup:
                // the map holds the assignment, the item supplies the
                // active half (a hidden instruction is never selected —
                // D-11/DB-013).
                let text = assigned
                    .get(&instruction.id)
                    .filter(|_| instruction.is_active())
                    .map(|target| match target {
                    AssignmentTarget::Variant(variant_id) => {
                        let variant = instruction
                            .variants
                            .iter()
                            .find(|variant| variant.id == *variant_id)
                            .expect(
                                "snapshot validation guarantees the assigned variant belongs to its instruction",
                            );
                        normalize::variant_text_cow(&variant.content)
                    }
                    AssignmentTarget::Custom(custom) => normalize::variant_text_cow(custom),
                    AssignmentTarget::Extend { base, supplement } => {
                        // ALG-023: the base is read at BUILD time — its
                        // current text in this snapshot — so library
                        // edits flow into the cell.
                        let variant = instruction
                            .variants
                            .iter()
                            .find(|variant| variant.id == *base)
                            .expect(
                                "snapshot validation guarantees the extend base belongs to its instruction",
                            );
                        compose_extend(
                            normalize::variant_text_cow(&variant.content),
                            normalize::variant_text_cow(supplement),
                        )
                    }
                });
                if let Some(text) = text
                    && !text.is_empty()
                {
                    blocks.push(text);
                }
            }
        }
    }

    blocks
        .iter()
        .map(|block| &**block)
        .collect::<Vec<&str>>()
        .join(BLANK_LINE)
}

/// Resolves the project's assignment targets from the snapshot's
/// whole assignment list — the per-project scoping of §9.2.
///
/// The returned map is the input half of [`build_body_from`]: this
/// project's assignments keyed by instruction id, targets borrowed
/// from the snapshot. The active-instruction join (the `included` set
/// proper) happens inside [`build_body_from`], over the items — the
/// §9.2 canon keeps its single home there. D-02 and snapshot assembly
/// guarantee one assignment per (project, instruction), so the map
/// holds at most one target per key.
fn assigned_targets<'a>(
    snapshot: &'a BuildSnapshot,
    project: &ProjectId,
) -> HashMap<&'a ItemId, &'a AssignmentTarget> {
    let mut assigned: HashMap<&'a ItemId, &'a AssignmentTarget> = HashMap::new();
    for assignment in snapshot.assignments() {
        if assignment.project_id == *project {
            assigned.insert(&assignment.instruction_id, &assignment.target);
        }
    }
    assigned
}

/// The exclusive end of the heading's section: the index of the first
/// heading after `heading_index` with a level less than or equal to
/// `level` (the schema's 2–6 integer,
/// [`HeadingLevel::as_u8`](crate::library::HeadingLevel::as_u8)), or
/// the item count (§9.2, ALG-020).
///
/// Levels only run 2–6, so every item lies in at most five sections
/// and the whole walk stays linear in the item count.
fn section_end(items: &[LibraryItem], heading_index: usize, level: u8) -> usize {
    items
        .iter()
        .enumerate()
        .skip(heading_index + 1)
        .find_map(|(end, item)| match item {
            LibraryItem::Heading(heading) if heading.level.as_u8() <= level => Some(end),
            _ => None,
        })
        .unwrap_or(items.len())
}

/// The heading's block: `repeat('#', L) + ' ' + title` (§9.2).
fn heading_block(level: u8, title: &str) -> String {
    let hashes = "#".repeat(usize::from(level));
    format!("{hashes} {title}")
}

#[cfg(test)]
mod tests {
    use std::convert::TryFrom;
    use std::path::Path;

    use super::*;
    use crate::assignment::{Assignment, AssignmentTarget};
    use crate::library::{
        Heading, HeadingLevel, Instruction, InstructionState, LibraryItem, Variant, VariantId,
    };
    use crate::project::{BaseName, ExtraFile, ExtraFilePosition, ProjectWriteSettings, Scheme};
    use crate::snapshot::SnapshotProject;

    // ---- fixtures ------------------------------------------------------

    /// A canonical scheme-A project value (not a §6.5 default — those
    /// belong to the store's settings repository, D-039). The body is
    /// scheme-independent; one test below varies the settings on
    /// purpose to pin that, all others keep this default.
    fn project(id: &str) -> SnapshotProject {
        SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: Path::new("/repos").join(id),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: ExtraFile {
                    enabled: false,
                    position: ExtraFilePosition::End,
                },
                extra_project: ExtraFile {
                    enabled: false,
                    position: ExtraFilePosition::End,
                },
            },
        }
    }

    fn heading(id: &str, level: u8, title: &str) -> LibraryItem {
        let level = HeadingLevel::try_from(level)
            .unwrap_or_else(|error| panic!("invalid level {level}: {error}"));
        LibraryItem::Heading(Heading {
            id: ItemId::new(id.to_owned()),
            level,
            title: title.to_owned(),
        })
    }

    /// An active instruction with one variant named `v-<id>`.
    fn instruction(id: &str, content: &str) -> LibraryItem {
        LibraryItem::Instruction(Instruction {
            id: ItemId::new(id.to_owned()),
            title: format!("Instruction title {id}"),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new(format!("v-{id}")),
                name: format!("Variant name {id}"),
                content: content.to_owned(),
            }],
        })
    }

    fn instruction_with_state(id: &str, content: &str, state: InstructionState) -> LibraryItem {
        let LibraryItem::Instruction(mut instruction) = instruction(id, content) else {
            unreachable!("instruction() always builds the instruction variant");
        };
        instruction.state = state;
        LibraryItem::Instruction(instruction)
    }

    /// An active instruction whose variants are given explicitly, for
    /// tests where two projects pick different variants of one
    /// instruction.
    fn instruction_with_variants(id: &str, contents: &[&str]) -> LibraryItem {
        LibraryItem::Instruction(Instruction {
            id: ItemId::new(id.to_owned()),
            title: format!("Instruction title {id}"),
            state: InstructionState::Active,
            variants: contents
                .iter()
                .enumerate()
                .map(|(number, content)| Variant {
                    id: VariantId::new(format!("v-{id}-{}", number + 1)),
                    name: format!("Variant name {id} #{}", number + 1),
                    content: (*content).to_owned(),
                })
                .collect(),
        })
    }

    fn assignment(project_id: &str, instruction_id: &str, variant_id: &str) -> Assignment {
        Assignment {
            project_id: ProjectId::new(project_id.to_owned()),
            instruction_id: ItemId::new(instruction_id.to_owned()),
            target: AssignmentTarget::Variant(VariantId::new(variant_id.to_owned())),
        }
    }

    /// The default assignment: project p1, the instruction's only
    /// variant `v-<id>`.
    fn assigned(instruction_id: &str) -> Assignment {
        assignment("p1", instruction_id, &format!("v-{instruction_id}"))
    }

    fn snapshot(
        projects: Vec<SnapshotProject>,
        items: Vec<LibraryItem>,
        assignments: Vec<Assignment>,
    ) -> BuildSnapshot {
        BuildSnapshot::new(projects, items, assignments)
            .expect("the test fixture is a valid snapshot")
    }

    fn body_of(snapshot: &BuildSnapshot, project_id: &str) -> String {
        let id = ProjectId::new(project_id.to_owned());
        build_body(snapshot, &id)
            .unwrap_or_else(|| panic!("project {project_id} is in the snapshot"))
    }

    // ---- the §9.2 oracle ------------------------------------------------

    #[test]
    fn spec_9_2_example_only_c_assigned_keeps_style_and_tests_drops_release() {
        // Library: ## Style → A, B; ### Tests → C; ## Release → D.
        // Only C is assigned: the body is ## Style, ### Tests, C's
        // text — and no ## Release. The expected string is hardcoded
        // from the spec's example, independent of the implementation.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-style", 2, "Style"),
                instruction("a", "Answer in English."),
                instruction("b", "Be brief."),
                heading("h-tests", 3, "Tests"),
                instruction("c", "Run the test suite before every commit."),
                heading("h-release", 2, "Release"),
                instruction("d", "Tag releases."),
            ],
            vec![assigned("c")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "## Style\n\n### Tests\n\nRun the test suite before every commit."
        );
    }

    #[test]
    fn custom_text_is_normalized_for_one_project_without_changing_the_shared_variant() {
        let custom = Assignment {
            project_id: ProjectId::new("p1".to_owned()),
            instruction_id: ItemId::new("a".to_owned()),
            target: AssignmentTarget::Custom("\u{feff}Project one.\r\nProject two.\r\n".to_owned()),
        };
        let snapshot = snapshot(
            vec![project("p1"), project("p2")],
            vec![
                heading("h-style", 2, "Style"),
                instruction("a", "Shared text."),
            ],
            vec![custom, assignment("p2", "a", "v-a")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "## Style\n\nProject one.\nProject two."
        );
        assert_eq!(body_of(&snapshot, "p2"), "## Style\n\nShared text.");
    }

    #[test]
    fn an_empty_custom_target_still_counts_as_assigned_for_heading_inclusion() {
        let custom = Assignment {
            project_id: ProjectId::new("p1".to_owned()),
            instruction_id: ItemId::new("a".to_owned()),
            target: AssignmentTarget::Custom(String::new()),
        };
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-style", 2, "Style"),
                instruction("a", "Shared text."),
            ],
            vec![custom],
        );

        assert_eq!(body_of(&snapshot, "p1"), "## Style");
    }

    // ---- MAIN-034 / ALG-023: the extend composition ----------------------

    /// An extend assignment: project p1 supplements `v-<id>` of the
    /// instruction with the given text.
    fn extending(instruction_id: &str, base: &str, supplement: &str) -> Assignment {
        Assignment {
            project_id: ProjectId::new("p1".to_owned()),
            instruction_id: ItemId::new(instruction_id.to_owned()),
            target: AssignmentTarget::Extend {
                base: VariantId::new(base.to_owned()),
                supplement: supplement.to_owned(),
            },
        }
    }

    #[test]
    fn an_extend_cell_composes_both_normalized_halves_with_exactly_one_blank_line() {
        // ALG-023: the non-empty halves of normalize(base) and
        // normalize(supplement), joined by exactly one blank line. The
        // expected string is written by hand from the spec's sentence —
        // BOM/CRLF/trailing junk in both halves fall to ALG-002 before
        // the join.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![instruction(
                "a",
                "\u{feff}Base line.\r\nSecond base line.\r\n   ",
            )],
            vec![extending(
                "a",
                "v-a",
                "\r\nSupplement one.\r\nSupplement two.\r\n",
            )],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "Base line.\nSecond base line.\n\nSupplement one.\nSupplement two."
        );
    }

    #[test]
    fn an_extend_cell_with_an_empty_base_contributes_only_the_supplement() {
        // An empty half contributes nothing (D-13): the supplement alone
        // builds, with no leading blank line.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![instruction("a", "   \r\n")],
            vec![extending("a", "v-a", "Supplement only.")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "Supplement only.");
    }

    #[test]
    fn an_extend_cell_with_an_empty_supplement_contributes_only_the_base() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![instruction("a", "Base only.")],
            vec![extending("a", "v-a", "")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "Base only.");
    }

    #[test]
    fn an_extend_cell_with_both_halves_empty_contributes_nothing_but_keeps_the_heading() {
        // Both halves empty: the cell contributes nothing, and it still
        // counts as assigned for ALG-020's heading rule (MAIN-034).
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-kept", 2, "Kept"),
                instruction("empty-base", ""),
                heading("h-next", 2, "Next"),
                instruction("full", "Full text."),
            ],
            vec![
                extending("empty-base", "v-empty-base", " \r\n"),
                assigned("full"),
            ],
        );

        assert_eq!(body_of(&snapshot, "p1"), "## Kept\n\n## Next\n\nFull text.");
    }

    #[test]
    fn the_extend_base_is_read_at_build_time_library_edits_flow_into_the_cell() {
        // D-203 reading 4b / ALG-023: the composition reads the base's
        // CURRENT text — the same extend assignment over an edited
        // variant builds the edited text (a library edit flows into the
        // cell until its mode changes or the custom instruction is
        // deleted).
        let items = |base_content: &str| vec![instruction("a", base_content)];
        let assignment = extending("a", "v-a", "supplement");

        let first = snapshot(
            vec![project("p1")],
            items("Original base."),
            vec![assignment.clone()],
        );
        assert_eq!(body_of(&first, "p1"), "Original base.\n\nsupplement");

        let second = snapshot(vec![project("p1")], items("Edited base."), vec![assignment]);
        assert_eq!(body_of(&second, "p1"), "Edited base.\n\nsupplement");
    }

    #[test]
    fn two_projects_compose_their_own_supplements_over_the_shared_base() {
        // MAIN-005's isolation shape for extend cells: one shared base
        // variant, two per-project supplements.
        let shared = instruction("a", "Shared base.");
        let snapshot = snapshot(
            vec![project("p1"), project("p2")],
            vec![shared],
            vec![
                Assignment {
                    project_id: ProjectId::new("p1".to_owned()),
                    instruction_id: ItemId::new("a".to_owned()),
                    target: AssignmentTarget::Extend {
                        base: VariantId::new("v-a".to_owned()),
                        supplement: "p1 supplement".to_owned(),
                    },
                },
                Assignment {
                    project_id: ProjectId::new("p2".to_owned()),
                    instruction_id: ItemId::new("a".to_owned()),
                    target: AssignmentTarget::Extend {
                        base: VariantId::new("v-a".to_owned()),
                        supplement: "p2 supplement".to_owned(),
                    },
                },
            ],
        );

        assert_eq!(body_of(&snapshot, "p1"), "Shared base.\n\np1 supplement");
        assert_eq!(body_of(&snapshot, "p2"), "Shared base.\n\np2 supplement");
    }

    // ---- ALG-020: heading inclusion by section --------------------------

    #[test]
    fn a_parent_heading_is_kept_by_a_nested_section_and_an_empty_sibling_is_dropped() {
        // `## Empty` closes at `## Full` (same level): nothing assigned
        // lives in its range, so it is dropped. `## Full` survives on
        // its own instruction, and a parent survives on a nested
        // section's instruction alone (the §9.2 example pins that half;
        // this pins the dropping half and the sibling boundary).
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-empty", 2, "Empty"),
                instruction("u", "Unassigned."),
                heading("h-full", 2, "Full"),
                instruction("f", "Assigned text."),
            ],
            vec![assigned("f")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "## Full\n\nAssigned text.");
    }

    #[test]
    fn a_section_closed_by_a_higher_level_heading_stops_there() {
        // ### Nested closes at the next heading with level <= 3, which
        // is #### Deeper? No: 4 > 3, so #### Deeper is INSIDE ###
        // Nested's range, and both are inside ## Top. The last H2
        // ## Other closes everything above it. With only the deepest
        // instruction assigned, three headings survive and the final
        // section does not.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-top", 2, "Top"),
                heading("h-nested", 3, "Nested"),
                heading("h-deeper", 4, "Deeper"),
                instruction("deep", "Deep text."),
                heading("h-other", 2, "Other"),
                instruction("other", "Other text."),
            ],
            vec![assigned("deep")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "## Top\n\n### Nested\n\n#### Deeper\n\nDeep text."
        );
    }

    #[test]
    fn a_skipped_heading_level_still_nests_inside_its_parent() {
        // ## then #### skips a level (allowed, MAIN-015): #### Deep is
        // inside ## Parent's range because its level 4 > 2, so the
        // parent is kept by the deep instruction alone.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-parent", 2, "Parent"),
                heading("h-deep", 4, "Deep"),
                instruction("deep", "Deep text."),
            ],
            vec![assigned("deep")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "## Parent\n\n#### Deep\n\nDeep text."
        );
    }

    // ---- ALG-021: preamble and ownership --------------------------------

    #[test]
    fn instructions_before_the_first_heading_open_the_body_without_a_heading() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                instruction("intro", "Intro text."),
                heading("h-later", 2, "Later"),
                instruction("later", "Later text."),
            ],
            vec![assigned("intro"), assigned("later")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "Intro text.\n\n## Later\n\nLater text."
        );
    }

    // ---- DB-013 / D-11: hidden instructions ------------------------------

    #[test]
    fn a_hidden_instruction_neither_builds_a_block_nor_keeps_a_heading() {
        // The hidden instruction IS assigned (the snapshot accepts the
        // assignment, D-11), but its section heading is dropped: the
        // §9.2 `included` set requires the active state, so nothing in
        // `## Buried`'s range is included. The active sibling section
        // builds normally.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-buried", 2, "Buried"),
                instruction_with_state("x", "Hidden text.", InstructionState::Hidden),
                heading("h-live", 2, "Live"),
                instruction("y", "Live text."),
            ],
            vec![assigned("x"), assigned("y")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "## Live\n\nLive text.");
    }

    #[test]
    fn a_project_of_only_hidden_assignments_builds_an_empty_body() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h", 2, "Hidden work"),
                instruction_with_state("x", "Hidden text.", InstructionState::Hidden),
            ],
            vec![assigned("x")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "");
    }

    // ---- D-13: the empty variant -----------------------------------------

    #[test]
    fn an_empty_variant_keeps_the_heading_but_writes_no_block() {
        // D-13: an empty variant "outputs no text. Counts as assigned
        // for the purpose of including headings."
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-kept", 2, "Kept"),
                instruction("empty", ""),
                heading("h-next", 2, "Next"),
                instruction("full", "Full text."),
            ],
            vec![assigned("empty"), assigned("full")],
        );

        // No empty line pair for the empty variant: its block simply
        // does not exist.
        assert_eq!(body_of(&snapshot, "p1"), "## Kept\n\n## Next\n\nFull text.");
    }

    #[test]
    fn a_variant_that_normalizes_to_empty_also_keeps_the_heading() {
        // Edge-whitespace-only content normalizes to the empty string
        // (ALG-002); D-13's rule reads the normalized text.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                heading("h-kept", 2, "Kept"),
                instruction("blank", "\r\n\u{feff}\n  \n\n"),
            ],
            vec![assigned("blank")],
        );

        assert_eq!(body_of(&snapshot, "p1"), "## Kept");
    }

    // ---- ALG-022: names and separators ------------------------------------

    #[test]
    fn instruction_and_variant_names_never_enter_the_body() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![instruction("i1", "Only the text.")],
            vec![assigned("i1")],
        );

        let body = body_of(&snapshot, "p1");
        assert_eq!(body, "Only the text.");
        assert!(!body.contains("Instruction title i1"));
        assert!(!body.contains("Variant name i1"));
    }

    #[test]
    fn blocks_are_separated_by_exactly_one_empty_line_and_nothing_trails() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                instruction("one", "One."),
                instruction("two", "Two."),
                instruction("three", "Three."),
            ],
            vec![assigned("one"), assigned("two"), assigned("three")],
        );

        let body = body_of(&snapshot, "p1");
        assert_eq!(body, "One.\n\nTwo.\n\nThree.");
        assert!(!body.ends_with('\n'));
        // Exactly one empty line: no "\n\n\n" anywhere.
        assert!(!body.contains("\n\n\n"));
    }

    // ---- OUT-001 / LIB-035 / DoD 5: order ---------------------------------

    #[test]
    fn the_library_order_wins_over_the_assignment_list_order() {
        // The assignments arrive in reverse; the body still follows the
        // library's position order (the snapshot's item order).
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                instruction("first", "First text."),
                instruction("second", "Second text."),
                instruction("third", "Third text."),
            ],
            vec![assigned("third"), assigned("first"), assigned("second")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "First text.\n\nSecond text.\n\nThird text."
        );
    }

    // ---- ALG-002 / D-044: normalization ------------------------------------

    #[test]
    fn variant_text_is_normalized_before_it_enters_the_body() {
        // Raw stored text: a BOM, Windows line breaks, leading empty
        // lines and trailing whitespace — none of it reaches the file.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                instruction("raw", "\u{feff}\r\n\r\nLine one.\r\nLine two.\r\n\n\r\n   "),
                heading("h", 2, "After"),
                instruction("clean", "Clean."),
            ],
            vec![assigned("raw"), assigned("clean")],
        );

        assert_eq!(
            body_of(&snapshot, "p1"),
            "Line one.\nLine two.\n\n## After\n\nClean."
        );
    }

    // ---- boundaries --------------------------------------------------------

    #[test]
    fn a_project_without_assignments_builds_the_empty_body() {
        // Some(""): a legitimate empty build (spec D-25's confirmation
        // case), not the absence of a project.
        let snapshot = snapshot(
            vec![project("p1")],
            vec![heading("h", 2, "Nothing here"), instruction("i", "Text.")],
            Vec::new(),
        );

        assert_eq!(body_of(&snapshot, "p1"), "");
    }

    #[test]
    fn an_unknown_project_builds_nothing() {
        let snapshot = snapshot(
            vec![project("p1")],
            vec![instruction("i1", "Text.")],
            vec![assigned("i1")],
        );

        let missing = ProjectId::new("p-missing".to_owned());
        assert_eq!(build_body(&snapshot, &missing), None);
    }

    #[test]
    fn an_empty_snapshot_builds_nothing_for_any_project() {
        let snapshot = snapshot(Vec::new(), Vec::new(), Vec::new());
        let any = ProjectId::new("p1".to_owned());
        assert_eq!(build_body(&snapshot, &any), None);
    }

    // ---- per-project scoping ------------------------------------------------

    #[test]
    fn two_projects_each_build_their_own_selected_variants() {
        // One instruction, two variants; each project picks another
        // one, and one project also gets an instruction the other does
        // not.
        let shared = instruction_with_variants("shared", &["P1 flavor.", "P2 flavor."]);
        let only_p2 = instruction("only-p2", "Only P2 text.");
        let snapshot = snapshot(
            vec![project("p1"), project("p2")],
            vec![shared, only_p2],
            vec![
                assignment("p1", "shared", "v-shared-1"),
                assignment("p2", "shared", "v-shared-2"),
                assignment("p2", "only-p2", "v-only-p2"),
            ],
        );

        assert_eq!(body_of(&snapshot, "p1"), "P1 flavor.");
        assert_eq!(body_of(&snapshot, "p2"), "P2 flavor.\n\nOnly P2 text.");
    }

    // ---- the combined scenario ------------------------------------------------

    #[test]
    fn the_body_is_the_same_for_every_scheme_and_setting() {
        // The §9.2 body ignores the write settings entirely (the module
        // boundary): three projects differing in every settings field —
        // scheme A/B/C, base name, both extra files enabled at both
        // positions — build byte-identical bodies from one library.
        // A future refactor that wires settings into the body fails
        // here even if every other test still passes.
        let settings = |scheme: Scheme,
                        base_name: BaseName,
                        local: ExtraFilePosition,
                        project: ExtraFilePosition| {
            ProjectWriteSettings {
                scheme,
                base_name,
                extra_local: ExtraFile {
                    enabled: true,
                    position: local,
                },
                extra_project: ExtraFile {
                    enabled: true,
                    position: project,
                },
            }
        };
        let mut pa = project("pa");
        pa.settings = settings(
            Scheme::A,
            BaseName::AgentsMd,
            ExtraFilePosition::Start,
            ExtraFilePosition::Start,
        );
        let mut pb = project("pb");
        pb.settings = settings(
            Scheme::B,
            BaseName::AgentsMd,
            ExtraFilePosition::End,
            ExtraFilePosition::End,
        );
        let mut pc = project("pc");
        pc.settings = settings(
            Scheme::C,
            BaseName::ClaudeMd,
            ExtraFilePosition::Start,
            ExtraFilePosition::End,
        );

        let snapshot = snapshot(
            vec![pa, pb, pc],
            vec![heading("h", 2, "Shared"), instruction("i1", "Same text.")],
            vec![
                assignment("pa", "i1", "v-i1"),
                assignment("pb", "i1", "v-i1"),
                assignment("pc", "i1", "v-i1"),
            ],
        );

        let expected = "## Shared\n\nSame text.";
        assert_eq!(body_of(&snapshot, "pa"), expected);
        assert_eq!(body_of(&snapshot, "pb"), expected);
        assert_eq!(body_of(&snapshot, "pc"), expected);
    }

    #[test]
    fn a_combined_scenario_builds_every_rule_into_one_body() {
        // Library:
        //   (preamble) P     assigned
        //   ## S1        A   assigned, raw text needing normalization
        //   ## S2        H   hidden but assigned — keeps no heading
        //   ### S2a      E   assigned, empty variant — keeps S2 and S2a
        //   ## S3        U   unassigned — S3 dropped entirely
        //   (after S3)  Z   unassigned
        let snapshot = snapshot(
            vec![project("p1")],
            vec![
                instruction("p", "Preamble text."),
                heading("h-s1", 2, "S1"),
                instruction("a", "\r\nS1 text.\r\n\r\n"),
                heading("h-s2", 2, "S2"),
                instruction_with_state("h", "Hidden.", InstructionState::Hidden),
                heading("h-s2a", 3, "S2a"),
                instruction("e", ""),
                heading("h-s3", 2, "S3"),
                instruction("u", "Unassigned."),
                instruction("z", "Also unassigned."),
            ],
            vec![assigned("p"), assigned("a"), assigned("h"), assigned("e")],
        );

        // S2 is kept by E: an empty variant counts as assigned for
        // headings (D-13), and E sits inside S2's range through the
        // nested S2a. S3 and both unassigned instructions are gone, H
        // left no trace, A's text arrived normalized.
        assert_eq!(
            body_of(&snapshot, "p1"),
            "Preamble text.\n\n## S1\n\nS1 text.\n\n## S2\n\n### S2a"
        );
    }
}

/// Property tests for [`build_body`] (spec §15.1: random trees).
///
/// The three properties are §15.1 verbatim, one per test: *the order
/// in the file equals the library order* (which, through the full-body
/// oracle below, also pins the contents — DoD 5–6), *the build is
/// idempotent*, and *a heading with no assigned instructions is not
/// output*. "Assigned" carries the §9.2 canon's meaning, assigned AND
/// active (D-053): a hidden instruction keeps no heading.
///
/// # The generator
///
/// [`raw_tree`] builds raw trees — 1–3 projects, 0–15 items (headings
/// of level 2–6 and instructions with 0–3 variants whose texts come
/// from a pool of normalization edges: empty, whitespace-only, BOM,
/// CRLF, trailing junk), plus one assignment choice per (project,
/// instruction) pair. [`assemble`] turns a raw tree into a
/// [`BuildSnapshot`] **through the validating constructor** and remaps
/// the two raw shapes the constructor rejects: an active instruction
/// with no variants gains the empty variant (DB-010; that empty
/// variant is itself D-13's case), and a choice pointing at a hidden
/// instruction without variants is dropped (an assignment needs a
/// variant to name, DB-012). Nothing bypasses `new`; a generator bug
/// surfaces as the `expect` inside `assemble`, i.e. as a failing
/// property.
///
/// # The oracle
///
/// The order property needs an expectation built from the same data by
/// a different route than the implementation, or the test would only
/// restate it. [`oracle_body`] computes the expected body in a form
/// deliberately opposite to the implementation's: the implementation
/// scans forward from each heading to its section's close and emits
/// while walking; the oracle walks backwards from each included
/// instruction, deriving its chain of ancestor headings with a running
/// minimum level (a heading is an ancestor iff its level is strictly
/// below every heading between it and the instruction — equivalent to
/// §9.2's "the section ends at the first heading of level ≤ L"), marks
/// those headings kept, and emits per item without any forward scan.
/// The two sides share only what the spec fixes verbatim:
/// [`normalize::variant_text`] (ALG-002, unit-tested on its own in
/// T-034), the `repeat('#', L) + ' ' + title` block form, and the
/// `"\n\n"` separator. A bug in the section geometry, the inclusion
/// rule, the emission order or the separators therefore fails the
/// comparison, while a refactor of either side alone cannot keep a
/// wrong body passing.
///
/// Heading titles are uniquified (`"<raw> [<index>]"`) so the absence
/// assertion of the third property cannot be fooled by two headings
/// sharing one block, and the text pool contains no `'#'`, so a
/// heading block can never hide inside a variant text.
///
/// # Determinism and replay
///
/// [`config`] pins the case budget (256 per property) and the RNG seed
/// (the task's number — only its fixedness matters), so every run —
/// local or CI, any OS — explores the same trees: a green run cannot
/// flake on a slow runner, and a red run reproduces byte for byte.
/// Deeper local exploration stays available through the crate's env
/// knobs (`PROPTEST_CASES`, `PROPTEST_RNG_SEED`), which override the
/// pinned values — no CI job sets them, and the determinism guarantee
/// assumes that stays true. Any failure is persisted by proptest's
/// standard file persistence into
/// `crates/eunomia-core/proptest-regressions/body.txt` (the crate-root
/// sibling directory of `src/`) and replayed on every later run; the
/// committed regressions file, if one ever appears, is part of the
/// suite.
#[cfg(test)]
mod property_tests {
    use std::convert::TryFrom;
    use std::path::Path;

    use proptest::prelude::*;
    use proptest::test_runner::{Config as ProptestConfig, RngSeed};

    use super::*;
    use crate::assignment::{Assignment, AssignmentTarget};
    use crate::library::{
        Heading, HeadingLevel, Instruction, InstructionState, Variant, VariantId,
    };
    use crate::project::{BaseName, ExtraFile, ExtraFilePosition, ProjectWriteSettings, Scheme};
    use crate::snapshot::SnapshotProject;

    // ---- the pinned run policy -----------------------------------------

    /// The deterministic run policy of every property below: 256 cases,
    /// one fixed seed (see the module docs).
    fn config() -> ProptestConfig {
        ProptestConfig {
            cases: 256,
            rng_seed: RngSeed::Fixed(36),
            ..ProptestConfig::default()
        }
    }

    // ---- raw trees -------------------------------------------------------

    /// Variant texts: the normalization edges plus plain bodies. The
    /// pool holds no `'#'`, so no variant text can forge a heading
    /// block (see the module docs).
    const CONTENT_POOL: &[&str] = &[
        "",                                          // empty variant (D-13): no block, heading kept
        " ",                                         // whitespace-only: normalizes to empty
        "\r\n",                                      // CRLF-only: normalizes to empty
        " \n\u{feff}\n\t",                           // whitespace lines with a BOM behind them
        "\u{feff}\r\nAlways search the web.\r\n   ", // BOM, CRLF, trailing junk
        "Be brief.",                                 // plain single line
        "Line one.\r\nLine two.",                    // CRLF inside becomes LF
        "\r\n\nLate first line",                     // leading empty lines dropped
        "Trailing two-space break  \r\n ",           // trailing whitespace of the block dropped
        "First.\n\nSecond.",                         // inner blank line survives
    ];

    /// Heading titles. Uniqueness comes from the index suffix
    /// [`assemble`] appends, not from this pool.
    const TITLE_POOL: &[&str] = &[
        "Style",
        "Tests",
        "",
        "Release",
        "Deploy & ship",
        "Тесты",
        "a",
    ];

    /// A library item before identifiers exist.
    #[derive(Clone, Debug)]
    enum RawItem {
        Heading { level: u8, title: String },
        Instruction { hidden: bool, contents: Vec<String> },
    }

    /// A raw tree: projects, items, and one assignment choice per
    /// (project, item) pair in project-major order. `Some(v)` proposes
    /// variant `v`, `None` leaves the item unassigned.
    #[derive(Clone, Debug)]
    struct RawTree {
        project_count: usize,
        items: Vec<RawItem>,
        choices: Vec<Option<usize>>,
    }

    fn raw_item() -> BoxedStrategy<RawItem> {
        let heading = (2u8..=6, prop::sample::select(TITLE_POOL)).prop_map(|(level, title)| {
            RawItem::Heading {
                level,
                title: title.to_owned(),
            }
        });
        let instruction = (
            prop::bool::ANY,
            prop::collection::vec(prop::sample::select(CONTENT_POOL), 0..=3),
        )
            .prop_map(|(hidden, contents)| RawItem::Instruction {
                hidden,
                contents: contents.into_iter().map(str::to_owned).collect(),
            });
        prop_oneof![heading, instruction].boxed()
    }

    fn raw_tree() -> impl Strategy<Value = RawTree> {
        (1usize..=3, 0usize..=15).prop_flat_map(|(project_count, item_count)| {
            (
                prop::collection::vec(raw_item(), item_count),
                prop::collection::vec(prop::option::of(0usize..=3), item_count * project_count),
            )
                .prop_map(move |(items, choices)| RawTree {
                    project_count,
                    items,
                    choices,
                })
        })
    }

    // ---- assembly: raw tree → snapshot (through `new`) + oracle view ------

    /// One item as the oracle sees it: generator bookkeeping applied
    /// (unique title, effective variant list, resolved choice per
    /// project), none of the §9.2 rules.
    #[derive(Debug)]
    enum OracleItem {
        Heading {
            level: u8,
            title: String,
        },
        Instruction {
            hidden: bool,
            contents: Vec<String>,
            /// Per project: the index into `contents` the assignment
            /// picked, or `None` when the item is unassigned (or the
            /// choice was dropped — hidden instructions without
            /// variants cannot be assigned).
            chosen: Vec<Option<usize>>,
        },
    }

    #[derive(Debug)]
    struct OracleTree {
        project_count: usize,
        items: Vec<OracleItem>,
    }

    /// What one generated case hands the tests: the snapshot
    /// [`build_body`] reads, and the raw-structure view the oracle
    /// reads — two representations of one tree.
    #[derive(Debug)]
    struct Assembled {
        snapshot: BuildSnapshot,
        oracle: OracleTree,
    }

    /// A canonical scheme-A value, mirroring the unit-test fixture (not
    /// a §6.5 default — those belong to the store, D-039). The body is
    /// scheme-independent; the unit suite pins that boundary.
    fn write_settings() -> ProjectWriteSettings {
        ProjectWriteSettings {
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            extra_local: ExtraFile {
                enabled: false,
                position: ExtraFilePosition::End,
            },
            extra_project: ExtraFile {
                enabled: false,
                position: ExtraFilePosition::End,
            },
        }
    }

    fn assemble(raw: RawTree) -> Assembled {
        let RawTree {
            project_count,
            items,
            choices,
        } = raw;
        let item_count = items.len();
        debug_assert_eq!(choices.len(), project_count * item_count);

        let projects: Vec<SnapshotProject> = (0..project_count)
            .map(|project| SnapshotProject {
                id: ProjectId::new(format!("p-{project}")),
                name: format!("project {project}"),
                root: Path::new("/repos").join(format!("p-{project}")),
                settings: write_settings(),
            })
            .collect();

        let mut snapshot_items: Vec<LibraryItem> = Vec::with_capacity(item_count);
        let mut oracle_items: Vec<OracleItem> = Vec::with_capacity(item_count);
        let mut assignments: Vec<Assignment> = Vec::new();

        for (index, raw) in items.into_iter().enumerate() {
            match raw {
                RawItem::Heading { level, title } => {
                    // The index suffix makes titles unique, so the
                    // third property's absence check is unambiguous.
                    let title = format!("{title} [{index}]");
                    snapshot_items.push(LibraryItem::Heading(Heading {
                        id: ItemId::new(format!("h-{index}")),
                        level: HeadingLevel::try_from(level)
                            .unwrap_or_else(|error| panic!("generated level {level}: {error}")),
                        title: title.clone(),
                    }));
                    oracle_items.push(OracleItem::Heading { level, title });
                }
                RawItem::Instruction { hidden, contents } => {
                    // Constructor invariant remap #1 (DB-010): an active
                    // instruction needs a variant; the generated empty
                    // list becomes the empty variant (D-13's own case).
                    let mut contents = contents;
                    if !hidden && contents.is_empty() {
                        contents.push(String::new());
                    }

                    let variants: Vec<Variant> = contents
                        .iter()
                        .enumerate()
                        .map(|(variant, content)| Variant {
                            id: VariantId::new(format!("v-{index}-{variant}")),
                            // Names must never leak into a body; the
                            // oracle's expectation contains none.
                            name: format!("name {index}.{variant}"),
                            content: content.clone(),
                        })
                        .collect();

                    let mut chosen: Vec<Option<usize>> = Vec::with_capacity(project_count);
                    for project in 0..project_count {
                        let proposed = choices[project * item_count + index];
                        let choice = match proposed {
                            Some(variant) if !variants.is_empty() => {
                                // The proposal is remapped onto the
                                // effective variant count.
                                let variant = variant % variants.len();
                                assignments.push(Assignment {
                                    project_id: ProjectId::new(format!("p-{project}")),
                                    instruction_id: ItemId::new(format!("i-{index}")),
                                    target: AssignmentTarget::Variant(VariantId::new(format!(
                                        "v-{index}-{variant}"
                                    ))),
                                });
                                Some(variant)
                            }
                            // Unassigned, or remap #2 (DB-012): a hidden
                            // instruction without variants cannot be
                            // assigned, the choice is dropped.
                            _ => None,
                        };
                        chosen.push(choice);
                    }

                    snapshot_items.push(LibraryItem::Instruction(Instruction {
                        id: ItemId::new(format!("i-{index}")),
                        title: format!("instruction {index} title"),
                        state: if hidden {
                            InstructionState::Hidden
                        } else {
                            InstructionState::Active
                        },
                        variants,
                    }));
                    oracle_items.push(OracleItem::Instruction {
                        hidden,
                        contents,
                        chosen,
                    });
                }
            }
        }

        // The validating constructor, never bypassed: a generator bug
        // fails here and shows up as a failing property.
        let snapshot = BuildSnapshot::new(projects, snapshot_items, assignments)
            .expect("the generator only builds snapshot-valid trees");
        Assembled {
            snapshot,
            oracle: OracleTree {
                project_count,
                items: oracle_items,
            },
        }
    }

    // ---- the oracle: §9.2 read backwards ----------------------------------

    /// The `included` set of §9.2 for one project, as the raw tree
    /// knows it: active AND assigned. Each included instruction maps
    /// to its chosen content; everything else is `None`.
    fn included(tree: &OracleTree, project: usize) -> Vec<Option<&str>> {
        tree.items
            .iter()
            .map(|item| match item {
                OracleItem::Instruction {
                    hidden: false,
                    contents,
                    chosen,
                } => chosen[project].map(|variant| contents[variant].as_str()),
                _ => None,
            })
            .collect()
    }

    /// Which headings §9.2 keeps for one project: a heading is kept iff
    /// some included instruction counts it as an ancestor — a backward
    /// walk from each included instruction, marking every heading
    /// whose level is strictly below all headings between it and the
    /// instruction (the mirror of the implementation's forward
    /// section-end scan; see the module docs).
    fn oracle_kept_headings(tree: &OracleTree, project: usize) -> Vec<bool> {
        let included = included(tree, project);
        let mut kept = vec![false; tree.items.len()];
        for (index, content) in included.iter().enumerate() {
            if content.is_none() {
                continue;
            }
            let mut min_level = u8::MAX;
            for (candidate, item) in tree.items[..index].iter().enumerate().rev() {
                if let OracleItem::Heading { level, .. } = item
                    && *level < min_level
                {
                    kept[candidate] = true;
                    min_level = *level;
                }
            }
        }
        kept
    }

    /// The expected body, derived without the implementation's forward
    /// scan: kept headings via [`oracle_kept_headings`], blocks per
    /// item in tree order, normalized texts, `"\n\n"` separators
    /// (§9.2's `BLANK_LINE`, spec-verbatim).
    fn oracle_body(tree: &OracleTree, project: usize) -> String {
        let included = included(tree, project);
        let kept = oracle_kept_headings(tree, project);
        let mut blocks: Vec<String> = Vec::new();
        for (index, item) in tree.items.iter().enumerate() {
            match item {
                OracleItem::Heading { level, title } => {
                    if kept[index] {
                        blocks.push(format!("{} {title}", "#".repeat(usize::from(*level))));
                    }
                }
                OracleItem::Instruction { .. } => {
                    if let Some(content) = included[index] {
                        let text = normalize::variant_text(content);
                        if !text.is_empty() {
                            blocks.push(text);
                        }
                    }
                }
            }
        }
        blocks.join("\n\n")
    }

    // ---- the properties (spec §15.1 verbatim) -----------------------------

    proptest! {
        #![proptest_config(config())]

        /// §15.1: "the order in the file equals the library order" —
        /// and, through the full-body oracle, the contents with it
        /// (DoD 5–6, OUT-001/LIB-035).
        #[test]
        fn for_random_trees_the_order_in_the_file_equals_the_library_order(
            assembled in raw_tree().prop_map(assemble),
        ) {
            for project in 0..assembled.oracle.project_count {
                let id = ProjectId::new(format!("p-{project}"));
                let body = build_body(&assembled.snapshot, &id)
                    .expect("the generated project is in the snapshot");
                prop_assert_eq!(body, oracle_body(&assembled.oracle, project));
            }
        }

        /// §15.1: "the build is idempotent" — a pure function must
        /// answer the same question twice with the same body.
        #[test]
        fn for_random_trees_the_build_is_idempotent(
            assembled in raw_tree().prop_map(assemble),
        ) {
            for project in 0..assembled.oracle.project_count {
                let id = ProjectId::new(format!("p-{project}"));
                let first = build_body(&assembled.snapshot, &id);
                let second = build_body(&assembled.snapshot, &id);
                prop_assert_eq!(first, second);
            }
        }

        /// §15.1: "a heading with no assigned instructions is not
        /// output" — with §9.2's canon reading of "assigned" (assigned
        /// AND active, D-053). Unique titles make the absence check
        /// exact; the text pool carries no `'#'`.
        #[test]
        fn for_random_trees_a_heading_with_no_assigned_instructions_is_not_output(
            assembled in raw_tree().prop_map(assemble),
        ) {
            for project in 0..assembled.oracle.project_count {
                let id = ProjectId::new(format!("p-{project}"));
                let body = build_body(&assembled.snapshot, &id)
                    .expect("the generated project is in the snapshot");
                let kept = oracle_kept_headings(&assembled.oracle, project);
                for (index, item) in assembled.oracle.items.iter().enumerate() {
                    if let OracleItem::Heading { level, title } = item
                        && !kept[index]
                    {
                        let absent =
                            format!("{} {title}", "#".repeat(usize::from(*level)));
                        prop_assert!(
                            !body.contains(&absent),
                            "heading {index} ({absent:?}) has no assigned instruction \
                             in its section yet appears in {body:?}"
                        );
                    }
                }
            }
        }
    }
}
