//! The immutable build snapshot (spec §9.1, ALG-001).
//!
//! A sync builds every project from one immutable snapshot read in a
//! single read transaction (SYS-005, ALG-001): the active projects in
//! `sort_order` order, all library items in `position` order with
//! their active variants, and the assignments. The snapshot is the
//! only data the build sees — this crate touches neither the database
//! nor the file system, so the store layer assembles the value and
//! hands it over.
//!
//! Ordering is carried by collection order, not by repeated numbers:
//! DB-005 and DB-011 make library-item `position` a gapless `1..=N`
//! row, so the item vector preserves the 1-based position order
//! (`index + 1` is the position); the projects keep whatever order the
//! store's `ORDER BY sort_order` produced. No second copy of the same
//! fact is stored, because a copy could only drift.
//!
//! [`BuildSnapshot::new`] validates the whole graph once, at the
//! boundary, so the build code downstream can be a total function:
//! every assignment resolves to a known project, a known instruction
//! and one of that instruction's variants — no lookup can miss.

use std::collections::HashMap;
use std::path::PathBuf;

use thiserror::Error;

use crate::assignment::{Assignment, AssignmentTarget};
use crate::library::{ItemId, LibraryItem, VariantId};
use crate::project::{ProjectId, ProjectWriteSettings};

/// One active project as the build sees it (spec ALG-001).
///
/// Only build-relevant fields: identity (sync-run reporting and the
/// assignment join), the human name (sync summaries and the D-25
/// confirmation list), the repository root (target paths derive from
/// it: `<root>/<base_name>` or `<root>/<STEM>.project.md`), and the
/// write settings. UI-only attributes (label, color) and
/// housekeeping columns (timestamps, last-synced hash) are
/// deliberately absent — the snapshot is a build input, not a project
/// listing. Archived projects never appear in a snapshot, so there is
/// no state field to check.
///
/// Carrying a [`PathBuf`] is a value, not file-system access: this
/// crate never opens it.
///
/// # Examples
///
/// ```
/// use std::path::Path;
///
/// use eunomia_core::project::{
///     BaseName, ExtraFile, ExtraFilePosition, ProjectId, ProjectWriteSettings, Scheme,
/// };
/// use eunomia_core::snapshot::SnapshotProject;
///
/// let project = SnapshotProject {
///     id: ProjectId::new("p1".to_owned()),
///     name: "demo".to_owned(),
///     root: Path::new("/repos/demo").to_owned(),
///     settings: ProjectWriteSettings {
///         scheme: Scheme::A,
///         base_name: BaseName::AgentsMd,
///         extra_local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
///         extra_project: ExtraFile { enabled: false, position: ExtraFilePosition::End },
///     },
/// };
/// assert_eq!(project.name, "demo");
/// assert_eq!(project.settings.scheme, Scheme::A);
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SnapshotProject {
    /// The project's identifier.
    pub id: ProjectId,
    /// The project's display name.
    pub name: String,
    /// The project's repository root, in canonical form (DB-030).
    pub root: PathBuf,
    /// The project's write settings.
    pub settings: ProjectWriteSettings,
}

/// A violation found while assembling a [`BuildSnapshot`].
///
/// The schema's constraints (§6.2) and the store's invariants already
/// guarantee most of these facts for a healthy database; the checks
/// exist because the snapshot is assembled by hand-written queries,
/// and a wrong filter or join there must surface here — at sync start,
/// with a named cause — instead of as a mysterious write later in the
/// pipeline.
///
/// The variants are CLASS-ONLY (D-358, rule 8): they carry no ids and
/// no stored text, and their `Display` never interpolates any — the
/// snapshot's identifiers are opaque database TEXT (D-042), and a
/// tampered cell reaching a wire or log line through this error is
/// exactly the leak the class-only rule exists to prevent. The class
/// names the violated invariant; an operator who needs the offending
/// row inspects the database the snapshot was assembled from.
///
/// # Examples
///
/// ```
/// use eunomia_core::snapshot::SnapshotError;
///
/// let error = SnapshotError::VariantMismatch;
/// assert_eq!(
///     error.to_string(),
///     "the referenced variant is not an active variant of the referenced instruction"
/// );
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum SnapshotError {
    /// An assignment references a project missing from the snapshot
    /// (the assembly must scope assignments to the snapshot's active
    /// projects).
    #[error("an assignment references a project missing from the snapshot")]
    UnknownProject,
    /// An assignment references a library item missing from the
    /// snapshot.
    #[error("an assignment references a library item missing from the snapshot")]
    UnknownInstruction,
    /// An assignment targets a heading; only instructions can be
    /// assigned (§2).
    #[error("an assignment targets a heading; headings cannot be assigned")]
    AssignmentToHeading,
    /// The referenced variant — a variant target or an extend cell's base —
    /// is not an active variant of the referenced instruction (DB-012).
    #[error("the referenced variant is not an active variant of the referenced instruction")]
    VariantMismatch,
    /// A project already has an assignment for the instruction
    /// (D-02: one instruction, at most one content target per project).
    #[error("a project already has an assignment for the instruction")]
    DuplicateAssignment,
    /// Two snapshot projects share one identifier.
    #[error("two snapshot projects share one identifier")]
    DuplicateProjectId,
    /// Two library items share one identifier.
    #[error("two library items share one identifier")]
    DuplicateItemId,
    /// An active instruction carries no active variants (DB-010).
    #[error("an active instruction has no active variants")]
    NoActiveVariants,
}

/// The immutable data snapshot a sync builds from (spec §9.1, ALG-001).
///
/// The value holds exactly what ALG-001 names, in domain form:
///
/// * the **active** projects, in `sort_order` order (archived projects
///   and their assignments are filtered out at assembly — DB-014);
/// * **all** library items in `position` order, hidden instructions
///   and headings included (hidden instructions keep their
///   assignments, D-11; the build excludes them per ALG-020);
/// * the **active** variants of every instruction (soft-deleted
///   variants never reach a build);
/// * the assignments of the snapshot's projects.
///
/// Variant texts are carried as stored; normalization (ALG-002) is a
/// build-pipeline step applied downstream, not a snapshot concern.
///
/// # Examples
///
/// A minimal library tree — one heading, one instruction with one
/// variant, one assigned project:
///
/// ```
/// use std::path::Path;
///
/// use eunomia_core::assignment::{Assignment, AssignmentTarget};
/// use eunomia_core::library::{
///     Heading, HeadingLevel, Instruction, InstructionState, ItemId, LibraryItem, Variant,
///     VariantId,
/// };
/// use eunomia_core::project::{
///     BaseName, ExtraFile, ExtraFilePosition, ProjectId, ProjectWriteSettings, Scheme,
/// };
/// use eunomia_core::snapshot::{BuildSnapshot, SnapshotProject};
///
/// let project = SnapshotProject {
///     id: ProjectId::new("p1".to_owned()),
///     name: "demo".to_owned(),
///     root: Path::new("/repos/demo").to_owned(),
///     settings: ProjectWriteSettings {
///         scheme: Scheme::A,
///         base_name: BaseName::AgentsMd,
///         extra_local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
///         extra_project: ExtraFile { enabled: false, position: ExtraFilePosition::End },
///     },
/// };
/// let style = LibraryItem::Heading(Heading {
///     id: ItemId::new("h1".to_owned()),
///     level: HeadingLevel::H2,
///     title: "Style".to_owned(),
/// });
/// let concise = LibraryItem::Instruction(Instruction {
///     id: ItemId::new("i1".to_owned()),
///     title: "Be concise".to_owned(),
///     state: InstructionState::Active,
///     variants: vec![Variant {
///         id: VariantId::new("v1".to_owned()),
///         name: "Main".to_owned(),
///         content: "Be brief.".to_owned(),
///     }],
/// });
/// let assignment = Assignment {
///     project_id: project.id.clone(),
///     instruction_id: ItemId::new("i1".to_owned()),
///     target: AssignmentTarget::Variant(VariantId::new("v1".to_owned())),
/// };
///
/// let snapshot = BuildSnapshot::new(
///     vec![project],
///     vec![style, concise],
///     vec![assignment],
/// )
/// .expect("the minimal tree is valid");
///
/// assert_eq!(snapshot.projects().len(), 1);
/// assert_eq!(snapshot.items().len(), 2);
/// assert_eq!(snapshot.assignments().len(), 1);
/// // The items keep the library order they were handed over in:
/// assert!(matches!(snapshot.items()[0], LibraryItem::Heading(_)));
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuildSnapshot {
    projects: Vec<SnapshotProject>,
    items: Vec<LibraryItem>,
    assignments: Vec<Assignment>,
}

impl BuildSnapshot {
    /// Assembles and validates a snapshot from the three collections
    /// of ALG-001.
    ///
    /// # Errors
    ///
    /// Returns the first violation found, in collection order:
    ///
    /// * duplicate project or library-item identifiers
    ///   ([`SnapshotError::DuplicateProjectId`],
    ///   [`SnapshotError::DuplicateItemId`]);
    /// * an active instruction without active variants
    ///   ([`SnapshotError::NoActiveVariants`], DB-010 — hidden
    ///   instructions are not held to it, mirroring the invariant's
    ///   wording);
    /// * per assignment, in order: an unknown project
    ///   ([`SnapshotError::UnknownProject`]), an unknown item
    ///   ([`SnapshotError::UnknownInstruction`]), a heading where an
    ///   instruction is required
    ///   ([`SnapshotError::AssignmentToHeading`]), a second assignment
    ///   of the same instruction for one project
    ///   ([`SnapshotError::DuplicateAssignment`], D-02), or a variant —
    ///   a variant target or an extend cell's base (MAIN-034) — that is
    ///   not one of the instruction's active variants
    ///   ([`SnapshotError::VariantMismatch`], DB-012).
    ///
    /// Assignments to hidden instructions are valid (D-11, DB-013).
    /// An empty snapshot — no projects, no items — is valid (§9.4:
    /// a run with no active projects succeeds).
    pub fn new(
        projects: Vec<SnapshotProject>,
        items: Vec<LibraryItem>,
        assignments: Vec<Assignment>,
    ) -> Result<Self, SnapshotError> {
        use std::collections::HashSet;
        use std::collections::hash_map::Entry;

        // The membership sets key by reference (P3-5, T-612): a
        // validation of a set-L-sized snapshot used to clone one id
        // per project, per item and two per assignment into these
        // sets — ~400,000 short-lived strings on one pass — while
        // the borrowed forms answer the same questions in the same
        // expected O(1) lookups.
        let mut project_ids: HashSet<&ProjectId> = HashSet::with_capacity(projects.len());
        for project in &projects {
            if !project_ids.insert(&project.id) {
                return Err(SnapshotError::DuplicateProjectId);
            }
        }

        let mut items_by_id: HashMap<&ItemId, &LibraryItem> = HashMap::with_capacity(items.len());
        for item in &items {
            match items_by_id.entry(item.item_id()) {
                Entry::Vacant(slot) => {
                    slot.insert(item);
                }
                Entry::Occupied(_) => {
                    return Err(SnapshotError::DuplicateItemId);
                }
            }
        }

        for item in &items {
            if let LibraryItem::Instruction(instruction) = item
                && instruction.is_active()
                && instruction.variants.is_empty()
            {
                return Err(SnapshotError::NoActiveVariants);
            }
        }

        // DB-012's membership question runs once per assignment, and
        // neither the schema nor the store caps an instruction's
        // variant count (rule 6: the snapshot's rows are untrusted
        // data) — index the variants per instruction up front, so
        // each assignment resolves in expected O(1) instead of
        // rescanning its instruction's variant vector: linear in the
        // whole snapshot, O(items + variants + assignments).
        let mut variants_by_instruction: HashMap<&ItemId, HashSet<&VariantId>> =
            HashMap::with_capacity(items.len());
        for item in &items {
            if let LibraryItem::Instruction(instruction) = item {
                let mut variant_ids = HashSet::with_capacity(instruction.variants.len());
                variant_ids.extend(instruction.variants.iter().map(|variant| &variant.id));
                variants_by_instruction.insert(&instruction.id, variant_ids);
            }
        }

        let mut assigned_pairs: HashSet<(&ProjectId, &ItemId)> =
            HashSet::with_capacity(assignments.len());
        for assignment in &assignments {
            if !project_ids.contains(&assignment.project_id) {
                return Err(SnapshotError::UnknownProject);
            }
            let Some(item) = items_by_id.get(&assignment.instruction_id) else {
                return Err(SnapshotError::UnknownInstruction);
            };
            let LibraryItem::Instruction(_) = item else {
                return Err(SnapshotError::AssignmentToHeading);
            };
            if !assigned_pairs.insert((&assignment.project_id, &assignment.instruction_id)) {
                return Err(SnapshotError::DuplicateAssignment);
            }
            if let Some(variant_id) = match &assignment.target {
                // DB-012: a variant target — alone (MAIN-001) or as an
                // extend cell's base (MAIN-034) — must be one of the
                // instruction's active variants; the per-instruction
                // index built above answers it in expected O(1).
                AssignmentTarget::Variant(variant_id) => Some(variant_id),
                AssignmentTarget::Extend { base, .. } => Some(base),
                AssignmentTarget::Custom(_) => None,
            } && !variants_by_instruction
                .get(&assignment.instruction_id)
                .is_some_and(|variant_ids| variant_ids.contains(variant_id))
            {
                return Err(SnapshotError::VariantMismatch);
            }
        }

        Ok(Self {
            projects,
            items,
            assignments,
        })
    }

    /// The active projects, in `sort_order` order (ALG-001).
    #[must_use]
    pub fn projects(&self) -> &[SnapshotProject] {
        &self.projects
    }

    /// All library items, in `position` order — hidden instructions
    /// and headings included (ALG-001).
    #[must_use]
    pub fn items(&self) -> &[LibraryItem] {
        &self.items
    }

    /// The assignments of the snapshot's projects.
    #[must_use]
    pub fn assignments(&self) -> &[Assignment] {
        &self.assignments
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

    use std::collections::HashSet;
    use std::path::Path;
    use std::time::{Duration, Instant};

    use super::*;
    use crate::library::{Heading, HeadingLevel, Instruction, InstructionState, Variant};

    /// A minimal single-project fixture: one heading with one assigned
    /// instruction below it.
    struct Fixture {
        project: SnapshotProject,
        style: LibraryItem,
        concise: LibraryItem,
        assignment: Assignment,
    }

    impl Fixture {
        fn new() -> Self {
            Self {
                project: SnapshotProject {
                    id: ProjectId::new("p1".to_owned()),
                    name: "demo".to_owned(),
                    root: Path::new("/repos/demo").to_owned(),
                    settings: write_settings(),
                },
                style: LibraryItem::Heading(Heading {
                    id: ItemId::new("h1".to_owned()),
                    level: HeadingLevel::H2,
                    title: "Style".to_owned(),
                }),
                concise: LibraryItem::Instruction(Instruction {
                    id: ItemId::new("i1".to_owned()),
                    title: "Be concise".to_owned(),
                    state: InstructionState::Active,
                    variants: vec![Variant {
                        id: VariantId::new("v1".to_owned()),
                        name: "Main".to_owned(),
                        content: "Be brief.".to_owned(),
                    }],
                }),
                assignment: Assignment {
                    project_id: ProjectId::new("p1".to_owned()),
                    instruction_id: ItemId::new("i1".to_owned()),
                    target: AssignmentTarget::Variant(VariantId::new("v1".to_owned())),
                },
            }
        }
    }

    /// A canonical scheme-A test value (not a §6.5 default — those
    /// belong to the store's settings repository, D-039).
    fn write_settings() -> ProjectWriteSettings {
        use crate::project::{BaseName, ExtraFile, ExtraFilePosition, Scheme};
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

    #[test]
    fn new_accepts_the_minimal_tree_and_preserves_order() {
        let fixture = Fixture::new();
        let second_project = SnapshotProject {
            id: ProjectId::new("p2".to_owned()),
            name: "second".to_owned(),
            root: Path::new("/repos/second").to_owned(),
            settings: write_settings(),
        };
        let second_assignment = Assignment {
            project_id: second_project.id.clone(),
            instruction_id: ItemId::new("i1".to_owned()),
            target: AssignmentTarget::Variant(VariantId::new("v1".to_owned())),
        };

        let snapshot = BuildSnapshot::new(
            vec![fixture.project.clone(), second_project],
            vec![fixture.style.clone(), fixture.concise.clone()],
            vec![fixture.assignment.clone(), second_assignment],
        )
        .expect("the minimal tree is valid");

        assert_eq!(snapshot.projects().len(), 2);
        assert_eq!(snapshot.projects()[0].name, "demo");
        assert_eq!(snapshot.items().len(), 2);
        assert!(matches!(snapshot.items()[0], LibraryItem::Heading(_)));
        assert!(matches!(snapshot.items()[1], LibraryItem::Instruction(_)));
        assert_eq!(snapshot.assignments().len(), 2);
    }

    #[test]
    fn new_accepts_an_empty_snapshot() {
        let snapshot = BuildSnapshot::new(Vec::new(), Vec::new(), Vec::new())
            .expect("an empty snapshot is valid (§9.4)");
        assert!(snapshot.projects().is_empty());
        assert!(snapshot.items().is_empty());
        assert!(snapshot.assignments().is_empty());
    }

    #[test]
    fn new_rejects_an_assignment_to_an_unknown_project() {
        let fixture = Fixture::new();
        let mut assignment = fixture.assignment.clone();
        assignment.project_id = ProjectId::new("p-missing".to_owned());
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise],
            vec![assignment.clone()],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::UnknownProject);
    }

    #[test]
    fn new_rejects_an_assignment_to_an_unknown_instruction() {
        let fixture = Fixture::new();
        let mut assignment = fixture.assignment.clone();
        assignment.instruction_id = ItemId::new("i-missing".to_owned());
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise],
            vec![assignment],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::UnknownInstruction);
    }

    #[test]
    fn new_rejects_an_assignment_to_a_heading() {
        let fixture = Fixture::new();
        let mut assignment = fixture.assignment.clone();
        assignment.instruction_id = ItemId::new("h1".to_owned());
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise],
            vec![assignment],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::AssignmentToHeading);
    }

    #[test]
    fn new_rejects_a_variant_of_another_instruction() {
        let fixture = Fixture::new();
        let other = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i2".to_owned()),
            title: "Run tests".to_owned(),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new("v2".to_owned()),
                name: "Main".to_owned(),
                content: "cargo test".to_owned(),
            }],
        });
        let mut assignment = fixture.assignment.clone();
        assignment.target = AssignmentTarget::Variant(VariantId::new("v2".to_owned()));
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise, other],
            vec![assignment],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::VariantMismatch);
    }

    #[test]
    fn new_rejects_an_extend_base_that_is_not_the_instructions_variant() {
        // MAIN-034's DB-012 arm: the extend cell's base is held to the
        // same active-same-instruction rule as a variant target.
        let fixture = Fixture::new();
        let other = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i2".to_owned()),
            title: "Run tests".to_owned(),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new("v2".to_owned()),
                name: "Main".to_owned(),
                content: "cargo test".to_owned(),
            }],
        });
        let mut assignment = fixture.assignment.clone();
        assignment.target = AssignmentTarget::Extend {
            base: VariantId::new("v2".to_owned()),
            supplement: "supplement".to_owned(),
        };
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise, other],
            vec![assignment],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::VariantMismatch);
    }

    #[test]
    fn new_accepts_an_extend_target_over_the_instructions_own_variant() {
        // The legal complement: the base resolves inside the same
        // instruction, the snapshot accepts the pair.
        let fixture = Fixture::new();
        let mut assignment = fixture.assignment.clone();
        assignment.target = AssignmentTarget::Extend {
            base: VariantId::new("v1".to_owned()),
            supplement: "supplement".to_owned(),
        };
        let snapshot = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise],
            vec![assignment],
        )
        .expect("the extend pair over the instruction's own variant is valid");
        assert_eq!(snapshot.assignments().len(), 1);
    }

    #[test]
    fn new_rejects_two_assignments_of_one_instruction_in_one_project() {
        // D-02: one instruction has at most one assignment per project,
        // even when a second variant exists to pick.
        let fixture = Fixture::new();
        let concise_two_variants = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i1".to_owned()),
            title: "Be concise".to_owned(),
            state: InstructionState::Active,
            variants: vec![
                Variant {
                    id: VariantId::new("v1".to_owned()),
                    name: "Main".to_owned(),
                    content: "Be brief.".to_owned(),
                },
                Variant {
                    id: VariantId::new("v2".to_owned()),
                    name: "Verbose".to_owned(),
                    content: "Be brief, but explain why.".to_owned(),
                },
            ],
        });
        let mut duplicate = fixture.assignment.clone();
        duplicate.target = AssignmentTarget::Variant(VariantId::new("v2".to_owned()));
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, concise_two_variants],
            vec![fixture.assignment, duplicate],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::DuplicateAssignment);
    }

    #[test]
    fn new_allows_the_same_instruction_in_two_projects_and_two_variants_in_two_projects() {
        // The complement of the duplicate test: one instruction, two
        // variants, two projects — each project a different variant.
        let fixture = Fixture::new();
        let second_project = SnapshotProject {
            id: ProjectId::new("p2".to_owned()),
            name: "second".to_owned(),
            root: Path::new("/repos/second").to_owned(),
            settings: write_settings(),
        };
        let concise_two_variants = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i1".to_owned()),
            title: "Be concise".to_owned(),
            state: InstructionState::Active,
            variants: vec![
                Variant {
                    id: VariantId::new("v1".to_owned()),
                    name: "Main".to_owned(),
                    content: "Be brief.".to_owned(),
                },
                Variant {
                    id: VariantId::new("v2".to_owned()),
                    name: "Verbose".to_owned(),
                    content: "Be brief, but explain why.".to_owned(),
                },
            ],
        });
        let second_assignment = Assignment {
            project_id: second_project.id.clone(),
            instruction_id: ItemId::new("i1".to_owned()),
            target: AssignmentTarget::Variant(VariantId::new("v2".to_owned())),
        };
        let snapshot = BuildSnapshot::new(
            vec![fixture.project, second_project],
            vec![fixture.style, concise_two_variants],
            vec![fixture.assignment, second_assignment],
        )
        .expect("different projects may pick different variants (D-02)");
        assert_eq!(snapshot.assignments().len(), 2);
    }

    #[test]
    fn new_rejects_duplicate_project_ids() {
        let fixture = Fixture::new();
        let twin = SnapshotProject {
            id: ProjectId::new("p1".to_owned()),
            name: "twin".to_owned(),
            root: Path::new("/repos/twin").to_owned(),
            settings: write_settings(),
        };
        let error = BuildSnapshot::new(vec![fixture.project, twin], vec![], vec![]).unwrap_err();
        assert_eq!(error, SnapshotError::DuplicateProjectId);
    }

    #[test]
    fn new_rejects_duplicate_item_ids() {
        let fixture = Fixture::new();
        let twin = LibraryItem::Heading(Heading {
            id: ItemId::new("h1".to_owned()),
            level: HeadingLevel::H3,
            title: "Twin".to_owned(),
        });
        let error = BuildSnapshot::new(vec![fixture.project], vec![fixture.style, twin], vec![])
            .unwrap_err();
        assert_eq!(error, SnapshotError::DuplicateItemId);
    }

    #[test]
    fn new_rejects_an_active_instruction_without_variants() {
        let fixture = Fixture::new();
        let bare = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i2".to_owned()),
            title: "No variants".to_owned(),
            state: InstructionState::Active,
            variants: Vec::new(),
        });
        let error = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise, bare],
            vec![fixture.assignment],
        )
        .unwrap_err();
        assert_eq!(error, SnapshotError::NoActiveVariants);
    }

    // ---- the Display: class-only pins (D-358, rule 8) -------------------

    #[test]
    fn every_variant_displays_class_only_never_an_id() {
        // The pin is the exact line per variant: the classes are the
        // whole diagnostic, and any re-introduced interpolation — an
        // id, a title, any stored text — changes the line and reddens
        // this test. The variants cannot even HOLD a value to leak
        // (unit variants, D-358), so the exact lines are the pin's
        // whole teeth; no separate content sweep could see more.
        let lines = [
            (
                SnapshotError::UnknownProject,
                "an assignment references a project missing from the snapshot",
            ),
            (
                SnapshotError::UnknownInstruction,
                "an assignment references a library item missing from the snapshot",
            ),
            (
                SnapshotError::AssignmentToHeading,
                "an assignment targets a heading; headings cannot be assigned",
            ),
            (
                SnapshotError::VariantMismatch,
                "the referenced variant is not an active variant of the referenced instruction",
            ),
            (
                SnapshotError::DuplicateAssignment,
                "a project already has an assignment for the instruction",
            ),
            (
                SnapshotError::DuplicateProjectId,
                "two snapshot projects share one identifier",
            ),
            (
                SnapshotError::DuplicateItemId,
                "two library items share one identifier",
            ),
            (
                SnapshotError::NoActiveVariants,
                "an active instruction has no active variants",
            ),
        ];
        for (error, expected) in lines {
            let rendered = error.to_string();
            assert_eq!(rendered, expected, "{error:?} rendered as {rendered:?}");
        }
    }

    #[test]
    fn new_allows_a_hidden_instruction_without_variants() {
        // DB-010 requires variants for active instructions only; hidden
        // ones are held to the spec's letter, not more.
        let fixture = Fixture::new();
        let hidden = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i2".to_owned()),
            title: "Hidden".to_owned(),
            state: InstructionState::Hidden,
            variants: Vec::new(),
        });
        let snapshot = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, fixture.concise, hidden],
            vec![fixture.assignment],
        );
        assert!(snapshot.is_ok());
    }

    #[test]
    fn new_allows_an_assignment_to_a_hidden_instruction() {
        // D-11 / DB-013: hidden instructions keep their assignments.
        let fixture = Fixture::new();
        let hidden_concise = match fixture.concise.clone() {
            LibraryItem::Instruction(mut instruction) => {
                instruction.state = InstructionState::Hidden;
                LibraryItem::Instruction(instruction)
            }
            other => other,
        };
        let snapshot = BuildSnapshot::new(
            vec![fixture.project],
            vec![fixture.style, hidden_concise],
            vec![fixture.assignment],
        );
        assert!(snapshot.is_ok());
    }

    #[test]
    fn many_projects_on_one_variant_rich_instruction_validate_within_the_tripwire() {
        // Rule 6: neither the schema nor the store caps an
        // instruction's variant count or the project count, so the
        // DB-012 membership check must not rescan the variant vector
        // per assignment (the T-397 bug: O(assignments × variants),
        // reachable from build_snapshot::read — many projects
        // referencing one variant-rich instruction). The functional
        // oracle is exact: every project is assigned one valid variant
        // of the one instruction, and every assignment must resolve.
        // Every assignment targets the same (last) variant on
        // purpose: the reverted per-assignment `.any()` scan then
        // walks the whole variant vector per assignment — exactly
        // COUNT × COUNT id comparisons, with no short-circuit rescue —
        // while the index answers each lookup in expected O(1). The
        // ids are production-length (36 characters, hyphenated hex
        // like the store's UUIDv7 text) so the comparison cost
        // matches real rows. The timing mirrors the set-L tripwire
        // (D-121): measured and printed, asserted against a generous
        // ceiling — the linear pass costs well under a second in a
        // debug build even loaded, while the reverted scan measured
        // minutes in a debug build on this machine and cannot fit
        // the ceiling even in a release build several times faster.
        const COUNT: usize = 100_000;
        const TRIPWIRE: Duration = Duration::from_secs(10);

        let variants: Vec<Variant> = (0..COUNT)
            .map(|i| Variant {
                id: VariantId::new(format!("0193f1ab-6d6d-7cce-a3c0-3d1f2a{i:06}")),
                name: format!("Variant {i}"),
                content: String::new(),
            })
            .collect();
        assert_eq!(variants.len(), COUNT);
        // The red side is real only while the fixture holds COUNT
        // DISTINCT variant ids: a lost `{i}` in the format above
        // would collapse them onto one id, the target would then
        // match the scan's first element, and even the reverted scan
        // would go O(1)-fast (the round-1 review). Assert the
        // precondition.
        let mut distinct = HashSet::with_capacity(COUNT);
        for variant in &variants {
            assert!(
                distinct.insert(variant.id.as_str()),
                "the fixture's variant ids must be COUNT distinct ids"
            );
        }
        drop(distinct);
        let target = variants.last().expect("COUNT is nonzero").id.clone();
        let instruction = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i1".to_owned()),
            title: "Variant-rich".to_owned(),
            state: InstructionState::Active,
            variants,
        });
        let mut projects = Vec::with_capacity(COUNT);
        let mut assignments = Vec::with_capacity(COUNT);
        for i in 0..COUNT {
            let project_id = ProjectId::new(format!("0193f1aa-6d6d-7cce-a3c0-3d1f2b{i:06}"));
            projects.push(SnapshotProject {
                id: project_id.clone(),
                name: format!("project {i}"),
                root: Path::new("/repos/bench").to_owned(),
                settings: write_settings(),
            });
            assignments.push(Assignment {
                project_id,
                instruction_id: ItemId::new("i1".to_owned()),
                target: AssignmentTarget::Variant(target.clone()),
            });
        }

        let start = Instant::now();
        let snapshot = BuildSnapshot::new(projects, vec![instruction], assignments)
            .expect("each assignment targets one of the instruction's own variants");
        let elapsed = start.elapsed();
        eprintln!("large snapshot validation took {elapsed:?} (tripwire {TRIPWIRE:?})");
        assert_eq!(snapshot.projects().len(), COUNT);
        assert_eq!(snapshot.assignments().len(), COUNT);
        assert!(
            elapsed < TRIPWIRE,
            "the regression tripwire: an order of magnitude over the \
             linear pass means the per-assignment variant rescan is \
             back, not a slow runner"
        );
    }
}
