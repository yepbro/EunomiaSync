//! Building every active project's content from one snapshot — the
//! chunked multi-project pass the dirty service (T-101/D-121), sync
//! phase 0 (T-112/D-130) and the §12.2 load benchmarks (T-137/D-135)
//! share; consolidated here from their three mirrored spellings
//! (T-265/D-145).
//!
//! One snapshot, many projects, one shape per project: the snapshot
//! project's own name and write settings carried forward (T-635/D-624),
//! the §9.2 body (`build_body_from` over the project's own assignments),
//! the ALG-030 managed text around it
//! ([`managed_text`] — scheme A's
//! reading lines spliced in), the §9.4 phase-1-step-2 target path, and
//! the DB-020 build hash of it all
//! ([`build_hash`]) — [`BuiltProject`]. The
//! dirty pass adds DB-021's comparison
//! ([`is_dirty`]) over the stored
//! `last_synced_hash` cells:
//! [`AssignmentGroups::compute_dirty_verdicts`].
//!
//! # The per-project scoping the §12.2 budget needs
//!
//! The body walk is per-project and its §9.2 `included` join reads
//! the project's own assignments, so a pass over many projects must
//! hand each project its assignments without rescanning the whole
//! list per project (500 × 100,000 comparisons on set L — the
//! quadratic the 500 ms budget cannot hold). The scoping is
//! [`BuildSnapshot::group_assignments`]: one pass over the
//! assignments builds the per-project index lists, each project's
//! `bodies_of_chunk` step turns its list into a borrowed `HashMap`
//! of targets, and the §9.2 walk runs over the snapshot's items by
//! reference — nothing is cloned but the map's keys, nothing is
//! re-validated, and the grouping is
//! body-equivalent by construction (filtering assignments by project
//! id is exactly the join the walk performs; the crossing-wires test
//! and the full-snapshot equivalence test below pin it).
//!
//! The grouping owns the snapshot it came from
//! ([`AssignmentGroups`], D-603): the method takes the
//! `Arc<BuildSnapshot>` by value, the returned value keeps it alive
//! with its index lists inside, and every pass below is a METHOD on
//! the groups — no function ever takes a snapshot and a grouping as
//! two parameters, so the audit's "a grouped map from a foreign
//! snapshot" pairing (index out of bounds → panic → abort under the
//! workspace's `panic = "abort"`) is not expressible anymore. The
//! parallel consumers share one `Arc<AssignmentGroups>` across
//! their `'static` chunk tasks (the dirty service's
//! `spawn_blocking` loop, the benchmark's `std::thread::scope`),
//! which keeps D-121's one-pass grouping: the map is built once per
//! pass, never rescan per chunk.
//!
//! [`PROJECTS_PER_CHUNK`] is the pass's chunk size — the
//! **parallel unit** the pool consumers (the dirty service's
//! `spawn_blocking` loop, the benchmark's `std::thread::scope`)
//! spread their tasks over, and the boundary every sequential pass
//! reuses through [`chunk_starts`].
//!
//! # Boundary
//!
//! Pure — no clock, no I/O, no database, no runtime (the crate's
//! discipline, D-006): the snapshot is an immutable value, the
//! stored hashes arrive as a map, and every error path below marks a
//! broken invariant of the caller's composition, never a data
//! condition. What deliberately stays with the consumers: reading
//! the snapshot and the hashes (the store's one-transaction shape,
//! SYS-005/D-105), spreading the chunks over a pool (the app's
//! `spawn_blocking`, the benchmark's `std::thread::scope` — both
//! call [`AssignmentGroups::chunk_verdicts`] as their per-chunk half
//! and [`AssignmentGroups::build_projects`] as the sequential one),
//! and everything UI (the `state://dirty` diff cache and emit, the
//! sync run's records).
//!
//! # Examples
//!
//! ```
//! use std::path::Path;
//! use std::sync::Arc;
//!
//! use eunomia_core::assignment::{Assignment, AssignmentTarget};
//! use eunomia_core::content_build::BuiltProject;
//! use eunomia_core::library::{
//!     Instruction, InstructionState, ItemId, LibraryItem, Variant, VariantId,
//! };
//! use eunomia_core::project::{
//!     BaseName, ExtraFile, ExtraFilePosition, ProjectId, ProjectWriteSettings, Scheme,
//! };
//! use eunomia_core::snapshot::{BuildSnapshot, SnapshotProject};
//!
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
//! let instruction = LibraryItem::Instruction(Instruction {
//!     id: ItemId::new("a".to_owned()),
//!     title: "Be brief".to_owned(),
//!     state: InstructionState::Active,
//!     variants: vec![Variant {
//!         id: VariantId::new("v-a".to_owned()),
//!         name: "Main".to_owned(),
//!         content: "Be brief.".to_owned(),
//!     }],
//! });
//! let snapshot = BuildSnapshot::new(
//!     vec![project],
//!     vec![instruction],
//!     vec![Assignment {
//!         project_id: ProjectId::new("p1".to_owned()),
//!         instruction_id: ItemId::new("a".to_owned()),
//!         target: AssignmentTarget::Variant(VariantId::new("v-a".to_owned())),
//!     }],
//! )
//! .expect("the example is a valid snapshot");
//!
//! // The grouping owns the snapshot (one Arc hop), then every pass
//! // is a method on it:
//! let built: Vec<BuiltProject> = Arc::new(snapshot).group_assignments().build_projects();
//! assert_eq!(built.len(), 1);
//! assert_eq!(built[0].managed, "Be brief.");
//! assert_eq!(built[0].project_id.as_str(), "p1");
//! ```

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use crate::assignment::AssignmentTarget;
use crate::body::build_body_from;
use crate::dirty::{ProjectState, is_dirty};
use crate::extra_files::extra_file_lines;
use crate::hash::build_hash;
use crate::library::ItemId;
use crate::project::{ProjectId, ProjectWriteSettings, target_file_name};
use crate::snapshot::{BuildSnapshot, SnapshotProject};
use crate::target_file::managed_text;

/// How many projects one chunk of the passes holds — the parallel
/// unit of the §12.2 set-L budget: one pool task per chunk in the
/// consumers' passes (the dirty service's `spawn_blocking` loop, the
/// benchmark's `std::thread::scope`, both driving
/// [`AssignmentGroups::chunk_verdicts`]), and the step
/// [`chunk_starts`] schedules the sequential passes by.
///
/// The per-project scoping runs through
/// [`BuildSnapshot::group_assignments`]'s borrowed maps: no item
/// clones, no re-validation (T-612/D-593). The value therefore weighs
/// only task-granularity trade-offs: smaller chunks pay more task
/// overhead, larger ones coarsen the pool's balance. The §12.2 budget
/// rows were measured at 25; changing it re-opens the measurement.
pub const PROJECTS_PER_CHUNK: usize = 25;

/// The stored-hash half of the dirty pass: `last_synced_hash` per
/// project, keyed by [`ProjectId`] (D-603 — the row id's domain
/// type; the map the store read hands the pass), `None` ≡ never
/// synced (DB-024's NULL until the first writer; an empty string
/// means the same thing, D-068).
pub type StoredHashes = HashMap<ProjectId, Option<String>>;

/// One active project's built content — the product of every
/// consumer's pass: what the pipeline will write, where, and under
/// which fingerprint, under the name and write settings the
/// snapshot carried (T-635/D-624: the facts phases 1–2 used to
/// buy back per project with a `projects` re-read now travel with
/// the build, from the same snapshot moment as the content).
///
/// The managed text is the markerless form (ALG-033's comparison
/// basis, the DB-020 hash input): the marker is a per-run wall-clock
/// line (ALG-032) the write phase stamps once for all projects, so it
/// deliberately does not exist here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuiltProject {
    /// The project's identifier (DB-002's UUIDv7 TEXT, D-603) — the
    /// snapshot project's own [`ProjectId`], not its raw string.
    pub project_id: ProjectId,
    /// The snapshot project's display name (the backup slug's and
    /// the `E_BACKUP_FAILED` envelope's input, verbatim from
    /// [`SnapshotProject::name`]).
    pub name: String,
    /// The snapshot project's write settings, verbatim (scheme,
    /// base name, both extra-file options — one `Copy` value, so
    /// no field can be crossed against a sibling).
    pub settings: ProjectWriteSettings,
    /// The ALG-030 managed text, marker excluded: scheme A's reading
    /// lines spliced around the §9.2 body, B and C the body alone.
    pub managed: String,
    /// The target file path — §9.4 phase 1 step 2's spelling:
    /// `<root>/<base_name>` (A, B) or `<root>/<STEM>.project.md` (C).
    /// Phase 1 resolves symlinks on it; a stored
    /// `sync_run_projects.target_path` keeps this snapshot-derived
    /// spelling.
    pub target_path: PathBuf,
    /// The DB-020 build hash of `managed` over this project's write
    /// settings — the value DB-024 stores into
    /// `projects.last_synced_hash` after `written`/`unchanged`, and
    /// the dirty pass compares against.
    pub build_hash: String,
}

/// The chunk boundaries of a pass over `project_count` projects —
/// every `start` a multiple of [`PROJECTS_PER_CHUNK`], the last
/// chunk possibly shorter (the scoping clamps its end). The boundary
/// arithmetic lives here, once: the consumers' substrates (the app's
/// `spawn_blocking` loop, the benchmark's `std::thread::scope`, the
/// sequential passes) iterate these starts so a loop step can never
/// drift from the constant the §12.2 budgets were measured at.
#[must_use = "the starts are the pass's whole schedule — iterating nothing silently builds no project"]
pub fn chunk_starts(project_count: usize) -> impl Iterator<Item = usize> {
    (0..project_count).step_by(PROJECTS_PER_CHUNK)
}

/// The assignment half of the batching, OWNED by the snapshot it
/// groups (D-603): row indices into that snapshot's assignment list,
/// grouped by [`ProjectId`] — one pass over the assignments instead
/// of a rescan per chunk, the grouping built once per pass and
/// shared (as an `Arc`) across the consumers' parallel chunk tasks.
/// The same map answers DB-021's `has_assignments` exception sentence
/// (a hidden instruction's assignment counts alike, DB-013).
///
/// The value is constructed by exactly one method —
/// [`BuildSnapshot::group_assignments`], which takes the
/// `Arc<BuildSnapshot>` by value and keeps it in the value — so the
/// index lists and the assignment list they index cannot be parted:
/// every pass below is a method on the groups, no function takes a
/// snapshot and a grouping as two parameters, and the audit's
/// foreign-snapshot pairing (index out of bounds → panic → abort
/// under the workspace's `panic = "abort"`; or a longer foreign list
/// silently mis-scoping) is not expressible. The fields are private
/// on purpose: readers go through the pass methods.
pub struct AssignmentGroups {
    /// The snapshot the indices index — the one this value was
    /// grouped from, kept alive here.
    snapshot: Arc<BuildSnapshot>,
    /// Row indices into `snapshot`'s assignment list, per project id.
    by_project: HashMap<ProjectId, Vec<usize>>,
}

impl BuildSnapshot {
    /// Groups this snapshot's assignments by project id — one pass
    /// over the assignments instead of a rescan per chunk, built once
    /// per pass and shared (as an `Arc`) with every chunk.
    ///
    /// The method consumes the `Arc` because the returned
    /// [`AssignmentGroups`] owns it (D-603): the indices stay with
    /// the assignment list they index for the value's whole life. A
    /// caller that still needs the snapshot afterwards keeps its own
    /// `Arc` clone and hands this one over.
    #[must_use = "the grouping is the pass's whole scoping — dropping it builds nothing"]
    pub fn group_assignments(self: Arc<Self>) -> AssignmentGroups {
        let assignments = self.assignments();
        let mut by_project: HashMap<ProjectId, Vec<usize>> =
            HashMap::with_capacity(self.projects().len());
        for (index, assignment) in assignments.iter().enumerate() {
            by_project
                .entry(assignment.project_id.clone())
                .or_default()
                .push(index);
        }
        AssignmentGroups {
            snapshot: self,
            by_project,
        }
    }
}

/// The per-chunk half every pass shares: the chunk's project slice
/// (clamped at the list's end) with each project's §9.2 body, built
/// from the snapshot's items **by reference** and the project's own
/// assignments scoped from the grouped index lists — the pass's one
/// spelling of "scope the assignments, walk the items" (the three
/// mirrored chunk loops it replaces, D-145/T-265). `None` names a
/// `start` past the project list's end.
fn bodies_of_chunk(
    groups: &AssignmentGroups,
    start: usize,
) -> Option<Vec<(&SnapshotProject, String)>> {
    let snapshot = &groups.snapshot;
    // The last chunk may be shorter — clamp the range end, or `get`
    // would answer None and silently drop the chunk's projects (the
    // release-suite catch D-121 records: every small fixture is one
    // partial chunk).
    let end = (start + PROJECTS_PER_CHUNK).min(snapshot.projects().len());
    let projects = snapshot.projects().get(start..end)?;
    let items = snapshot.items();
    let assignments = snapshot.assignments();
    let mut bodies: Vec<(&SnapshotProject, String)> = Vec::with_capacity(projects.len());
    for project in projects {
        // This project's assignments, scoped once from the grouped
        // indices into a borrowed target map — the body walk's join
        // input (DB-012 validation made each index resolvable when
        // the snapshot was assembled; D-02 keeps the map injective).
        // The indices are this snapshot's by construction (the
        // grouping owns it), so the index reads below cannot miss.
        let mut assigned: HashMap<&ItemId, &AssignmentTarget> = HashMap::new();
        if let Some(indices) = groups.by_project.get(&project.id) {
            assigned.reserve(indices.len());
            for &index in indices {
                let assignment = &assignments[index];
                assigned.insert(&assignment.instruction_id, &assignment.target);
            }
        }
        bodies.push((project, build_body_from(items, &assigned)));
    }
    Some(bodies)
}

/// One project's built content over a body the caller already built
/// — the per-project production slice the passes and the build
/// preview share (public since D-550/T-595): the ALG-030 managed
/// text, the §9.4 target path and the DB-020 hash, composed from
/// the same seams every pass uses. `body` must be this project's
/// [`build_body`](crate::body::build_body) output over a snapshot
/// that holds the project — the composition does not re-derive it;
/// the reasoned `expect`s guarding that live in the callers
/// (`bodies_of_chunk`'s project slice, the preview's own project
/// lookup).
pub fn build_one(project: &SnapshotProject, body: String) -> BuiltProject {
    let settings = &project.settings;
    // D-064's seam: the assembled managed block, marker excluded,
    // scheme A's reading lines included. The pair is one value
    // (D-603): §7.5's tie order and DB-020's field order live on the
    // pair's field names, never on this call's argument positions.
    let lines = extra_file_lines(settings.base_name, settings.extra_file_pair());
    let managed = managed_text(settings.scheme, &body, &lines);
    // The DB-020 target path: `<root>/<base_name>` (A, B) or
    // `<root>/<STEM>.project.md` (C) — §9.4 phase 1 step 2's
    // spelling, through the one public file-name owner.
    let target_path = project
        .root
        .join(target_file_name(settings.scheme, settings.base_name));
    let build_hash = build_hash(
        settings.scheme,
        &target_path,
        settings.extra_file_pair(),
        &managed,
    );
    BuiltProject {
        project_id: project.id.clone(),
        name: project.name.clone(),
        settings: project.settings,
        managed,
        target_path,
        build_hash,
    }
}

impl AssignmentGroups {
    /// How many projects the grouped snapshot holds — the chunk
    /// schedule's input ([`chunk_starts`]), so the pool consumers
    /// that hold only the groups (an `Arc` shared across tasks) still
    /// spell the schedule without reaching back for the snapshot.
    #[must_use]
    pub fn project_count(&self) -> usize {
        self.snapshot.projects().len()
    }

    /// Builds the projects of chunk `start..` (up to
    /// [`PROJECTS_PER_CHUNK`] of them): the §9.2 body through
    /// `bodies_of_chunk`, then [`build_one`], in chunk (=`sort_order`)
    /// order — the per-chunk half of [`Self::build_projects`].
    ///
    /// `start` is a boundary of [`chunk_starts`] over the snapshot's
    /// project count (the scoping clamps the last chunk's end).
    fn chunk_projects(&self, start: usize) -> Vec<BuiltProject> {
        let Some(bodies) = bodies_of_chunk(self, start) else {
            // `start` is always a chunk boundary of the caller's loop.
            return Vec::new();
        };
        bodies
            .into_iter()
            .map(|(project, body)| build_one(project, body))
            .collect()
    }

    /// Computes the verdicts of the projects of chunk `start..`: the
    /// same build slice as `chunk_projects`, then DB-020's
    /// comparison — `is_dirty` over the stored hash, the current
    /// one, the managed text and the assignments fact (DB-021) — in
    /// chunk (=`sort_order`) order. The per-chunk half of
    /// [`Self::compute_dirty_verdicts`] and the pool task of the
    /// parallel consumers (the dirty service's `spawn_blocking` loop,
    /// the benchmark's scoped threads).
    ///
    /// `start` is a boundary of [`chunk_starts`] over the snapshot's
    /// project count (the scoping clamps the last chunk's end).
    #[must_use]
    pub fn chunk_verdicts(
        &self,
        start: usize,
        stored_hashes: &StoredHashes,
    ) -> Vec<(ProjectId, bool)> {
        let Some(bodies) = bodies_of_chunk(self, start) else {
            // `start` is always a chunk boundary of the caller's loop.
            return Vec::new();
        };
        bodies
            .into_iter()
            .map(|(project, body)| {
                let built = build_one(project, body);
                let stored = stored_hashes
                    .get(&project.id)
                    .and_then(|hash| hash.as_deref());
                // The snapshot holds active projects only (ALG-001), so
                // the state fact is `Active` by construction — DB-014's
                // archived half is the store scope's work, already done;
                // `dirty_input` parses that state into the typed input
                // the predicate accepts.
                let dirty = ProjectState::Active
                    .dirty_input(
                        stored,
                        &built.build_hash,
                        &built.managed,
                        self.by_project.contains_key(&project.id),
                    )
                    .is_some_and(is_dirty);
                (built.project_id, dirty)
            })
            .collect()
    }

    /// Builds every active project's content from the grouped
    /// snapshot, in `sort_order` — the sequential whole-snapshot
    /// content pass (sync phase 0's build step; the benchmark's
    /// single-project row).
    ///
    /// Pure (no clock, no I/O, no database): the SYS-005 guarantee is
    /// structural for every caller — this function cannot observe an
    /// edit that committed after the snapshot's transaction, whatever
    /// connection committed it.
    #[must_use]
    pub fn build_projects(&self) -> Vec<BuiltProject> {
        let mut built: Vec<BuiltProject> = Vec::with_capacity(self.snapshot.projects().len());
        for start in chunk_starts(self.snapshot.projects().len()) {
            built.extend(self.chunk_projects(start));
        }
        built
    }

    /// Computes every active project's dirty verdict (DB-021) over
    /// the grouped snapshot, in `sort_order` — the sequential
    /// whole-snapshot verdict pass and the reference the parallel
    /// consumers' spelling is pinned against (the dirty service's L
    /// test, the benchmark's id-for-id pin).
    ///
    /// `stored_hashes` is keyed by [`ProjectId`]; a missing key reads
    /// as *never synced* (the column is NULL until DB-024's first
    /// writer — `None` and an empty string mean the same thing,
    /// D-068).
    #[must_use]
    pub fn compute_dirty_verdicts(&self, stored_hashes: &StoredHashes) -> Vec<(ProjectId, bool)> {
        let mut verdicts: Vec<(ProjectId, bool)> =
            Vec::with_capacity(self.snapshot.projects().len());
        for start in chunk_starts(self.snapshot.projects().len()) {
            verdicts.extend(self.chunk_verdicts(start, stored_hashes));
        }
        verdicts
    }

    /// Builds every active project's §9.2 body from the grouped
    /// snapshot, in `sort_order` — the sequential whole-snapshot
    /// bodies pass (the watch service's build step, T-267): the same
    /// per-project scoping as [`Self::build_projects`] without the
    /// wrapping, because that consumer's ALG-033 verdict is computed
    /// from the raw body through the per-scheme builders
    /// (`build_content`/`assemble`), not from the managed text — its
    /// classify contract is pinned by its own battery, so this seam
    /// hands it exactly the body half. The scoping is body-equivalent
    /// to the full snapshot by the same argument as every pass here
    /// (the crossing-wires and equivalence tests below).
    #[must_use]
    pub fn build_bodies(&self) -> Vec<(ProjectId, String)> {
        let mut bodies: Vec<(ProjectId, String)> =
            Vec::with_capacity(self.snapshot.projects().len());
        for start in chunk_starts(self.snapshot.projects().len()) {
            let Some(chunk) = bodies_of_chunk(self, start) else {
                // `start` is always a chunk boundary of the caller's
                // loop.
                return bodies;
            };
            for (project, body) in chunk {
                bodies.push((project.id.clone(), body));
            }
        }
        bodies
    }
}

#[cfg(test)]
mod tests {
    //! The shared mechanics' own suite: the DB-021 verdict semantics
    //! through the real build (relocated from the dirty service's
    //! unit tests when its private spelling dissolved, T-265/D-145),
    //! the chunk equivalence against an independent full-snapshot
    //! oracle, and the batching's edge cases.

    use std::collections::HashMap;
    use std::path::Path;
    use std::sync::Arc;

    use super::*;
    use crate::assignment::Assignment;
    use crate::assignment::AssignmentTarget;
    use crate::body::build_body;
    use crate::library::{Instruction, InstructionState, ItemId, LibraryItem, Variant, VariantId};
    use crate::project::{
        BaseName, ExtraFile, ExtraFilePair, ExtraFilePosition, ProjectId, ProjectWriteSettings,
        Scheme,
    };

    // ---- fixtures ------------------------------------------------------

    /// The extras-off option both fields default to in these fixtures.
    fn off() -> ExtraFile {
        ExtraFile {
            enabled: false,
            position: ExtraFilePosition::End,
        }
    }

    /// A canonical scheme-A project (the `body` module's fixture
    /// shape); tests vary the settings through mutation.
    fn project(id: &str) -> SnapshotProject {
        SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: Path::new("/repos").join(id),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        }
    }

    /// An active instruction with one variant `v-<id>` carrying
    /// `content`.
    fn instruction(id: &str, content: &str) -> LibraryItem {
        LibraryItem::Instruction(Instruction {
            id: ItemId::new(id.to_owned()),
            title: format!("Instruction {id}"),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new(format!("v-{id}")),
                name: "Main".to_owned(),
                content: content.to_owned(),
            }],
        })
    }

    fn assigned(project_id: &str, instruction_id: &str) -> Assignment {
        Assignment {
            project_id: ProjectId::new(project_id.to_owned()),
            instruction_id: ItemId::new(instruction_id.to_owned()),
            target: AssignmentTarget::Variant(VariantId::new(format!("v-{instruction_id}"))),
        }
    }

    fn snapshot(
        projects: Vec<SnapshotProject>,
        items: Vec<LibraryItem>,
        assignments: Vec<Assignment>,
    ) -> BuildSnapshot {
        BuildSnapshot::new(projects, items, assignments)
            .expect("the test fixture is a valid snapshot")
    }

    fn verdict(id: &str, dirty: bool) -> (ProjectId, bool) {
        (ProjectId::new(id.to_owned()), dirty)
    }

    /// The stored-hash side of [`AssignmentGroups::compute_dirty_verdicts`]'s
    /// input.
    fn stored(entries: &[(&str, Option<&str>)]) -> StoredHashes {
        entries
            .iter()
            .map(|(id, hash)| (ProjectId::new((*id).to_owned()), hash.map(str::to_owned)))
            .collect()
    }

    /// Computes the verdicts over a fixture snapshot — the tests
    /// speak in (id, verdict) pairs.
    fn verdicts_of(
        projects: Vec<SnapshotProject>,
        items: Vec<LibraryItem>,
        assignments: Vec<Assignment>,
        hashes: &[(&str, Option<&str>)],
    ) -> Vec<(ProjectId, bool)> {
        Arc::new(snapshot(projects, items, assignments))
            .group_assignments()
            .compute_dirty_verdicts(&stored(hashes))
    }

    /// The DB-020 target of the `id` fixture, built the way the pass
    /// builds it (`root.join(file)`): on Windows the join spells `\`,
    /// so a hardcoded `/repos/p1/AGENTS.md` literal diverges from the
    /// recomputed hash (CI 44947235666 — the D-111 platform-truth
    /// rule, path-spelling half).
    fn fixture_target(id: &str, file: &str) -> std::path::PathBuf {
        Path::new("/repos").join(id).join(file)
    }

    /// The hash of the plain `Be brief.` body over the fixture
    /// project's target path — the value a sync would store for that
    /// build (DB-024), spelled directly through the public core seam,
    /// never through the code under test.
    fn synced_hash_of_plain_body() -> String {
        build_hash(
            Scheme::A,
            &fixture_target("p1", "AGENTS.md"),
            ExtraFilePair {
                local: off(),
                project: off(),
            },
            "Be brief.",
        )
    }

    // ---- the chunk equivalence (the §9.2/ALG-030 oracle) ---------------

    /// The chunked pass must be body-equivalent to the independent
    /// full-snapshot spelling (D-121's construction, made
    /// falsifiable at the mechanics' own home): for every project of
    /// a boundary-crossing fixture (26 = one full chunk of 25 + one
    /// project in the second), the bytes and hash the chunked pass
    /// produced must equal what the FULL snapshot produces through
    /// the same core seams spelled here, independently of the chunk
    /// plumbing. A scoping leak (another chunk's assignments in, or
    /// this chunk's own dropped) breaks the equality.
    #[test]
    fn chunked_builds_equal_the_full_snapshot_builds() {
        let ids: Vec<String> = (0..26).map(|index| format!("p{index:02}")).collect();
        let projects: Vec<SnapshotProject> = (0..26).map(|index| project(&ids[index])).collect();
        // Odd projects on `Main`, even on `Compact` — a scoping leak
        // builds the wrong variant for a neighbour.
        let shared = LibraryItem::Instruction(Instruction {
            id: ItemId::new("shared".to_owned()),
            title: "Shared".to_owned(),
            state: InstructionState::Active,
            variants: vec![
                Variant {
                    id: VariantId::new("v-main".to_owned()),
                    name: "Main".to_owned(),
                    content: "Main body.".to_owned(),
                },
                Variant {
                    id: VariantId::new("v-compact".to_owned()),
                    name: "Compact".to_owned(),
                    content: "Compact body.".to_owned(),
                },
            ],
        });
        let assignments: Vec<Assignment> = (0..26)
            .map(|index| Assignment {
                project_id: ProjectId::new(ids[index].clone()),
                instruction_id: ItemId::new("shared".to_owned()),
                target: AssignmentTarget::Variant(VariantId::new(if index % 2 == 0 {
                    "v-compact".to_owned()
                } else {
                    "v-main".to_owned()
                })),
            })
            .collect();
        let full = Arc::new(snapshot(projects, vec![shared], assignments));
        let chunked = Arc::clone(&full).group_assignments().build_projects();

        // The oracle: each project rebuilt over the FULL snapshot
        // through the public core seams, spelled here independently
        // of the chunk plumbing and of `build_one` — the body over
        // the whole snapshot (`build_body`'s own project filter is
        // the equivalence's other side), the managed text, the
        // target path and the hash composed by hand.
        let expected: Vec<BuiltProject> = full
            .projects()
            .iter()
            .map(|project| {
                let body = build_body(&full, &project.id)
                    .expect("the full snapshot holds every project it lists");
                let settings = &project.settings;
                let lines = extra_file_lines(settings.base_name, settings.extra_file_pair());
                let managed = managed_text(settings.scheme, &body, &lines);
                let target_path = project
                    .root
                    .join(target_file_name(settings.scheme, settings.base_name));
                BuiltProject {
                    project_id: project.id.clone(),
                    name: project.name.clone(),
                    settings: project.settings,
                    build_hash: build_hash(
                        settings.scheme,
                        &target_path,
                        settings.extra_file_pair(),
                        &managed,
                    ),
                    managed,
                    target_path,
                }
            })
            .collect();
        assert_eq!(
            chunked, expected,
            "every project's chunked bytes, paths and hashes"
        );
        assert_eq!(chunked.len(), 26, "both chunks' projects are built");
    }

    /// T-635/D-624's carrier pin: each built project carries its OWN
    /// snapshot row's name and write settings — two projects with
    /// distinct names and distinct settings shapes (scheme, base
    /// name and both extras all differ), so carrying a neighbour's
    /// facts, or crossing the settings' fields, reddens the literal
    /// expectations. This is the pin that lets the sync phases drop
    /// their per-project `projects` re-reads: the facts must be the
    /// snapshot's, per project, verbatim.
    #[test]
    fn built_projects_carry_their_own_snapshot_name_and_settings() {
        let mut first = project("p1");
        first.settings = ProjectWriteSettings {
            scheme: Scheme::B,
            base_name: BaseName::ClaudeMd,
            extra_local: ExtraFile {
                enabled: true,
                position: ExtraFilePosition::Start,
            },
            extra_project: ExtraFile {
                enabled: false,
                position: ExtraFilePosition::End,
            },
        };
        let mut second = project("p2");
        second.settings = ProjectWriteSettings {
            scheme: Scheme::C,
            base_name: BaseName::AgentsMd,
            extra_local: ExtraFile {
                enabled: false,
                position: ExtraFilePosition::End,
            },
            extra_project: ExtraFile {
                enabled: true,
                position: ExtraFilePosition::Start,
            },
        };
        let built = Arc::new(snapshot(
            vec![first, second],
            vec![instruction("i1", "Be brief.")],
            vec![assigned("p1", "i1"), assigned("p2", "i1")],
        ))
        .group_assignments()
        .build_projects();
        assert_eq!(built.len(), 2);
        assert_eq!(built[0].name, "project p1");
        assert_eq!(
            built[0].settings,
            ProjectWriteSettings {
                scheme: Scheme::B,
                base_name: BaseName::ClaudeMd,
                extra_local: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::Start,
                },
                extra_project: ExtraFile {
                    enabled: false,
                    position: ExtraFilePosition::End,
                },
            },
            "the first project carries its own settings verbatim"
        );
        assert_eq!(built[1].name, "project p2");
        assert_eq!(
            built[1].settings,
            ProjectWriteSettings {
                scheme: Scheme::C,
                base_name: BaseName::AgentsMd,
                extra_local: ExtraFile {
                    enabled: false,
                    position: ExtraFilePosition::End,
                },
                extra_project: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::Start,
                },
            },
            "the second project carries its own settings verbatim"
        );
    }

    /// The bodies seam's own equivalence pin: over the same
    /// boundary-crossing shape (26 = one full chunk + one), the
    /// chunked bodies pass must equal the independent full-snapshot
    /// spelling — one `build_body` call per project over the whole
    /// snapshot, the same oracle half the content equivalence test
    /// uses, spelled without the chunk plumbing.
    #[test]
    fn build_bodies_equal_the_full_snapshot_bodies() {
        let ids: Vec<String> = (0..26).map(|index| format!("p{index:02}")).collect();
        let projects: Vec<SnapshotProject> = (0..26).map(|index| project(&ids[index])).collect();
        let shared = LibraryItem::Instruction(Instruction {
            id: ItemId::new("shared".to_owned()),
            title: "Shared".to_owned(),
            state: InstructionState::Active,
            variants: vec![
                Variant {
                    id: VariantId::new("v-main".to_owned()),
                    name: "Main".to_owned(),
                    content: "Main body.".to_owned(),
                },
                Variant {
                    id: VariantId::new("v-compact".to_owned()),
                    name: "Compact".to_owned(),
                    content: "Compact body.".to_owned(),
                },
            ],
        });
        // Alternating variants; the last five projects unassigned —
        // the missing-key case appears in both chunks (p21–p24 in
        // the full one, p25 in the partial; boundary variant scoping
        // is owned by the content equivalence test above, whose
        // p25 IS assigned).
        let assignments: Vec<Assignment> = (0..21)
            .map(|index| Assignment {
                project_id: ProjectId::new(ids[index].clone()),
                instruction_id: ItemId::new("shared".to_owned()),
                target: AssignmentTarget::Variant(VariantId::new(if index % 2 == 0 {
                    "v-compact".to_owned()
                } else {
                    "v-main".to_owned()
                })),
            })
            .collect();
        let full = Arc::new(snapshot(projects, vec![shared], assignments));
        let chunked = Arc::clone(&full).group_assignments().build_bodies();
        let expected: Vec<(ProjectId, String)> = full
            .projects()
            .iter()
            .map(|project| {
                (
                    project.id.clone(),
                    build_body(&full, &project.id)
                        .expect("the full snapshot holds every project it lists"),
                )
            })
            .collect();
        assert_eq!(chunked, expected, "every project's chunked body");
        assert_eq!(chunked.len(), 26, "both chunks' projects are built");
    }

    // ---- the batching's edge cases --------------------------------------

    #[test]
    fn a_partial_last_chunk_keeps_every_project_in_order() {
        // The release-suite catch (D-121): the first chunked version
        // dropped the last partial chunk; 26 projects = one full
        // chunk of 25 + one project in the second. Every id must come
        // back, in `sort_order`, with the per-project verdicts the
        // fixture decides (even-indexed projects assigned, odd ones
        // not).
        let ids: Vec<String> = (0..26).map(|index| format!("p{index:02}")).collect();
        let projects: Vec<SnapshotProject> = (0..26).map(|index| project(&ids[index])).collect();
        let assignments: Vec<Assignment> = (0..26)
            .filter(|index| index % 2 == 0)
            .map(|index| assigned(&ids[index], "i1"))
            .collect();
        let hashes: Vec<(&str, Option<&str>)> = ids.iter().map(|id| (id.as_str(), None)).collect();
        let verdicts = verdicts_of(
            projects,
            vec![instruction("i1", "Shared.")],
            assignments,
            &hashes,
        );
        let expected: Vec<(ProjectId, bool)> = (0..26)
            .map(|index| verdict(&ids[index], index % 2 == 0))
            .collect();
        assert_eq!(verdicts, expected);
    }

    #[test]
    fn group_assignments_indexes_every_assignment_once() {
        // The grouping map: every assignment's index lands under its
        // project's key, in snapshot order — the chunk scoping and
        // DB-021's `has_assignments` both read it. The map is the
        // groups' own private half (D-603), read here directly because
        // this suite lives inside the module: the same-module read is
        // what keeps the pin white-box on purpose (the public
        // equivalence tests below carry the observable half).
        let groups = Arc::new(snapshot(
            vec![project("p1"), project("p2")],
            vec![instruction("i1", "A."), instruction("i2", "B.")],
            vec![
                assigned("p1", "i1"),
                assigned("p2", "i2"),
                assigned("p1", "i2"),
            ],
        ))
        .group_assignments();
        let p1 = ProjectId::new("p1".to_owned());
        let p2 = ProjectId::new("p2".to_owned());
        let mut indices: Vec<usize> = groups.by_project.get(&p1).cloned().unwrap_or_default();
        indices.sort_unstable();
        assert_eq!(indices, vec![0, 2]);
        assert_eq!(
            groups.by_project.get(&p2).map(|v| v.as_slice()),
            Some(&[1usize][..])
        );
        assert!(
            !groups
                .by_project
                .contains_key(&ProjectId::new("p3".to_owned())),
            "an unassigned project has no key"
        );
    }

    // ---- the verdict computation (DB-021 through the real build) --------

    #[test]
    fn a_never_synced_project_with_assignments_and_a_build_is_dirty() {
        // DB-021's first clause: active, never synced (`NULL`), a
        // non-empty build — dirty. The empty-string spelling of
        // "never synced" agrees (D-068).
        for never_synced in [None, Some("")] {
            let verdicts = verdicts_of(
                vec![project("p1")],
                vec![instruction("i1", "Be brief.")],
                vec![assigned("p1", "i1")],
                &[("p1", never_synced)],
            );
            assert_eq!(
                verdicts,
                vec![verdict("p1", true)],
                "stored={never_synced:?}"
            );
        }
    }

    #[test]
    fn a_never_synced_project_without_assignments_is_not_dirty_even_with_reading_lines() {
        // DB-021's exception sentence is absolute: no assignments,
        // never synced — not counted as dirty, even though scheme A
        // with enabled reading lines builds a non-empty managed text
        // (ALG-030 joins the lines without a single assignment).
        let mut unsynced = project("p1");
        unsynced.settings.extra_local = ExtraFile {
            enabled: true,
            position: ExtraFilePosition::Start,
        };
        unsynced.settings.extra_project = ExtraFile {
            enabled: true,
            position: ExtraFilePosition::End,
        };
        let verdicts = verdicts_of(
            vec![unsynced],
            vec![instruction("i1", "Never assigned.")],
            Vec::new(),
            &[("p1", None)],
        );
        assert_eq!(verdicts, vec![verdict("p1", false)]);
    }

    #[test]
    fn a_stored_hash_matching_the_current_build_keeps_the_project_clean() {
        // The after-sync state (DB-024 stored the hash of the build
        // the run wrote): clean.
        let verdicts = verdicts_of(
            vec![project("p1")],
            vec![instruction("i1", "Be brief.")],
            vec![assigned("p1", "i1")],
            &[("p1", Some(&synced_hash_of_plain_body()))],
        );
        assert_eq!(verdicts, vec![verdict("p1", false)]);
    }

    #[test]
    fn a_stored_hash_of_a_different_build_is_dirty() {
        // The synced-clean project, then the edit: the stored hash no
        // longer fingerprints the build — dirty (the difference
        // clause; OUT-013's warning case).
        let verdicts = verdicts_of(
            vec![project("p1")],
            vec![instruction("i1", "Be very brief.")],
            vec![assigned("p1", "i1")],
            &[("p1", Some(&synced_hash_of_plain_body()))],
        );
        assert_eq!(verdicts, vec![verdict("p1", true)]);
    }

    #[test]
    fn enabling_an_extra_file_line_makes_a_synced_project_dirty() {
        // DB-023's family through the real inputs: a settings change
        // alone (no library edit) moves the build — the reading line
        // enters the managed text and the hash follows. The stored
        // value is the hash of the same project with both extras off.
        let mut synced = project("p1");
        synced.settings.extra_local = ExtraFile {
            enabled: true,
            position: ExtraFilePosition::Start,
        };
        let verdicts = verdicts_of(
            vec![synced],
            vec![instruction("i1", "Be brief.")],
            vec![assigned("p1", "i1")],
            &[("p1", Some(&synced_hash_of_plain_body()))],
        );
        assert_eq!(verdicts, vec![verdict("p1", true)]);
    }

    #[test]
    fn per_project_verdicts_follow_the_snapshot_order() {
        // `sort_order` in, `sort_order` out: the consumers' diff keeps
        // the column order.
        let verdicts = verdicts_of(
            vec![project("p1"), project("p2"), project("p3")],
            vec![instruction("i1", "Shared text.")],
            vec![assigned("p1", "i1"), assigned("p2", "i1")],
            &[("p1", None), ("p2", None), ("p3", None)],
        );
        assert_eq!(
            verdicts,
            vec![
                verdict("p1", true),
                verdict("p2", true),
                verdict("p3", false)
            ]
        );
    }

    #[test]
    fn scoped_builds_never_cross_projects_wires() {
        // The scoping's own proof: two projects pick different
        // variants of one shared instruction, and each verdict
        // follows its OWN build — p1's stored hash (spelled over the
        // `Main` body) keeps it clean exactly because its scoped
        // pass built that body, while p2, whose scoped build is
        // the `Compact` body the same instruction also carries, does
        // not match p1's stored value and is dirty. A scoping bug
        // that leaked p2's assignment into p1's map (or the
        // reverse) flips both cells.
        let shared = LibraryItem::Instruction(Instruction {
            id: ItemId::new("shared".to_owned()),
            title: "Shared".to_owned(),
            state: InstructionState::Active,
            variants: vec![
                Variant {
                    id: VariantId::new("v-main".to_owned()),
                    name: "Main".to_owned(),
                    content: "Main body.".to_owned(),
                },
                Variant {
                    id: VariantId::new("v-compact".to_owned()),
                    name: "Compact".to_owned(),
                    content: "Compact body.".to_owned(),
                },
            ],
        });
        let p1_stored = {
            // Spelled directly through the public core seam: the
            // DB-024 value a sync of p1's Main-variant build stores.
            let target = fixture_target("p1", "AGENTS.md");
            build_hash(
                Scheme::A,
                &target,
                ExtraFilePair {
                    local: off(),
                    project: off(),
                },
                "Main body.",
            )
        };
        let verdicts = verdicts_of(
            vec![project("p1"), project("p2")],
            vec![shared],
            vec![
                Assignment {
                    project_id: ProjectId::new("p1".to_owned()),
                    instruction_id: ItemId::new("shared".to_owned()),
                    target: AssignmentTarget::Variant(VariantId::new("v-main".to_owned())),
                },
                Assignment {
                    project_id: ProjectId::new("p2".to_owned()),
                    instruction_id: ItemId::new("shared".to_owned()),
                    target: AssignmentTarget::Variant(VariantId::new("v-compact".to_owned())),
                },
            ],
            &[
                ("p1", Some(p1_stored.as_str())),
                ("p2", Some(p1_stored.as_str())),
            ],
        );
        assert_eq!(
            verdicts,
            vec![verdict("p1", false), verdict("p2", true)],
            "p1 clean over its own Main build; p2 dirty over the \
             Compact build p1's stored hash does not fingerprint"
        );
    }

    // ---- clean pins for every scheme and settings shape ---------------

    /// A synced-clean verdict through an independently spelled stored
    /// hash: `settings` for the hash inputs, `path` for the target,
    /// `body` for the managed text (extras off → the body IS the
    /// managed; extras on → the reading lines join it, spelled here
    /// through the real `extra_file_lines` + the §7.5 join, not
    /// through `managed_text`).
    fn clean_pin(
        settings: ProjectWriteSettings,
        path: &Path,
        body: &str,
    ) -> Vec<(ProjectId, bool)> {
        let managed = if settings.extra_local.enabled || settings.extra_project.enabled {
            let lines = extra_file_lines(settings.base_name, settings.extra_file_pair());
            let mut parts: Vec<String> = Vec::new();
            if !lines.start.is_empty() {
                parts.push(lines.start.join("\n"));
            }
            parts.push(body.to_owned());
            if !lines.end.is_empty() {
                parts.push(lines.end.join("\n"));
            }
            parts.join("\n\n")
        } else {
            body.to_owned()
        };
        let stored_value = build_hash(settings.scheme, path, settings.extra_file_pair(), &managed);
        let mut synced = project("p1");
        synced.settings = settings;
        verdicts_of(
            vec![synced],
            vec![instruction("i1", body)],
            vec![assigned("p1", "i1")],
            &[("p1", Some(stored_value.as_str()))],
        )
    }

    #[test]
    fn scheme_b_c_and_enabled_extras_each_stay_clean_over_their_own_hash() {
        // The clean verdict must hold for every settings shape, each
        // with its stored hash spelled independently: a pair with the
        // two options' fields crossed, or a wrong target path, moves
        // the hash and the verdict turns dirty (the D-121 round-1
        // coverage hole, kept at the mechanics' new home).
        let extras =
            |local_enabled: bool,
             local_position: ExtraFilePosition,
             project_enabled: bool,
             project_position: ExtraFilePosition| ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: ExtraFile {
                    enabled: local_enabled,
                    position: local_position,
                },
                extra_project: ExtraFile {
                    enabled: project_enabled,
                    position: project_position,
                },
            };
        // Scheme B: `<root>/<base_name>`, no reading lines.
        let mut b = extras(false, ExtraFilePosition::End, false, ExtraFilePosition::End);
        b.scheme = Scheme::B;
        b.base_name = BaseName::ClaudeMd;
        assert_eq!(
            clean_pin(b, &fixture_target("p1", "CLAUDE.md"), "Body."),
            vec![verdict("p1", false)]
        );
        // Scheme C: `<root>/<STEM>.project.md`, no reading lines.
        let mut c = extras(false, ExtraFilePosition::End, false, ExtraFilePosition::End);
        c.scheme = Scheme::C;
        assert_eq!(
            clean_pin(c, &fixture_target("p1", "AGENTS.project.md"), "Body."),
            vec![verdict("p1", false)]
        );
        // Scheme A with the `.project.md` reading line enabled, at
        // start (`.local.md` off): the extras' positions and the
        // pair's field identities are fingerprinted by the stored
        // value — crossing the pair's fields moves the hash.
        let a_full = extras(
            false,
            ExtraFilePosition::End,
            true,
            ExtraFilePosition::Start,
        );
        assert_eq!(
            clean_pin(a_full, &fixture_target("p1", "AGENTS.md"), "Body."),
            vec![verdict("p1", false)]
        );
    }

    // ---- the stored-hash map's contract ---------------------------------

    #[test]
    fn a_missing_stored_key_reads_as_never_synced() {
        // The map is keyed by project id; an absent key (a project the
        // caller's read did not cover) must read like `None`, never
        // panic or default to clean-with-a-hash.
        let verdicts = Arc::new(snapshot(
            vec![project("p1")],
            vec![instruction("i1", "Be brief.")],
            vec![assigned("p1", "i1")],
        ))
        .group_assignments()
        .compute_dirty_verdicts(&HashMap::new());
        assert_eq!(verdicts, vec![verdict("p1", true)]);
    }
}
