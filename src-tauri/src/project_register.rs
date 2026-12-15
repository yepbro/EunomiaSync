//! The new-project rules both add flows share (T-077, D-179; the
//! audit's part-4 P2 split, T-593/D-565): ONE implementation of
//! "how a repository root becomes a project row" — §6.9, DB-030,
//! DB-042, PRJ-012, D-29, LOG-001…004, D-051 — moved out of
//! `commands.rs` so `project_add_manual`'s body and the scan commit
//! (`scan.rs`) both import it instead of importing the whole command
//! surface.

use std::path::Path;

use eunomia_core::project::{Color, ProjectId};
use eunomia_fs::paths::NotARepoError;
use eunomia_fs::write_access::WriteAccessError;
use eunomia_store::action_log::Action;
use eunomia_store::projects::{ListScope, ProjectsError};
use eunomia_store::settings::SettingKey;

use crate::app_support::{projects_store_to_app_error, rejected_field};
use crate::errors::{AppError, ErrorCode, d037_fallback};
use crate::store_errors::{StorageFamily, storage_to_app_error};

// ---------------------------------------------------------------------------
// The new-project rules both add flows share (T-077, D-179): §6.9,
// DB-030, DB-042, PRJ-012, D-29, LOG-001…004, D-051
//
// ONE implementation of "how a repository root becomes a project row".
// `project_add_manual` (S1) and the scan commit (PRJ-002's "Add
// selected", `scan.rs`) both call the four items below, so a change to
// an add rule — a new `default.*` key, a new derivation — lands in one
// place and cannot leave the two flows disagreeing.
// ---------------------------------------------------------------------------

/// Everything a new project row derives from its canonical repository
/// root before the store is involved: S1's "Fields" step (§6.9) plus
/// the row's identity (DB-030).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProjectFields {
    /// The root's folder name, `validate_name`-passed (§6.9: 1–100
    /// characters after trimming).
    pub(crate) name: String,
    /// DB-042's derivation of the name (`default_label`, then
    /// `validate_label`: 1–6 visible characters).
    pub(crate) label: String,
    /// The add flows collect no description (§7.1): the constant empty
    /// text, `validate_description`-passed (the D-151 NUL addendum's
    /// save boundary — a NUL never reaches the column).
    pub(crate) description: String,
    /// The registered identity of the root — the key `find_by_path_key`
    /// answers and `create` stores (DB-030/DB-031).
    pub(crate) path_key: String,
    /// The stored `projects.path`: the canonical root's verbatim UTF-8
    /// text (DB-030; the D-086 addendum keeps keys and stored paths
    /// lossless).
    pub(crate) path: String,
}

impl ProjectFields {
    /// S1's "Fields" step over a canonical repository root. Pure over
    /// the path text — no I/O: `root` is the canonical form the caller
    /// already resolved.
    ///
    /// # Errors
    ///
    /// `E_VALIDATION` naming the failed field: the folder name the
    /// name validator refuses (the filesystem root itself has none —
    /// the app cannot register a nameless row the schema CHECKs would
    /// reject), and the recorded D-079 edge where a legal name's DB-042
    /// derivation is a label §6.9 cannot store (a control-character
    /// prefix). A root whose canonical text is not valid UTF-8 answers
    /// the D-086 encoding rejection — unreachable past a caller that
    /// went through `canonicalize` (its own gate refused), typed
    /// instead of assumed.
    pub(crate) fn derive(root: &Path) -> Result<Self, AppError> {
        let name = derived_name(root)?;
        let label_default = eunomia_core::project_validators::default_label(&name);
        let label = eunomia_core::project_validators::validate_label(&label_default)
            .map_err(|source| rejected_field("label", &label_default, &source.to_string()))?
            .to_owned();
        // The description crosses the same save boundary even though
        // the add flows collect none (§7.1): the value stored today is
        // the constant empty string — the PRJ-008 modal's edit path
        // landed with `project_update` (T-106; the modal's read half
        // is the UI task's) — routed through the
        // validator so every description THESE FLOWS store is
        // validator-passed by construction (the store itself does not
        // enforce it — store-level writers must route through the
        // validator, the D-151 NUL addendum's seam).
        let description = eunomia_core::project_validators::validate_description("")
            .map_err(|source| rejected_field("description", "", &source.to_string()))?;
        // The root's identity pair (verbatim UTF-8 text + DB-030 key)
        // comes from the one `repo_identity` spelling; a non-UTF-8
        // root refuses here with the shared encoding envelope before
        // any row is shaped.
        let (path, path_key) = eunomia_fs::paths::repo_identity(root)
            .map_err(|source| rejected_non_utf8_path(source.path()))?
            .into_parts();
        Ok(Self {
            name,
            label,
            description,
            path_key,
            path,
        })
    }
}

/// The PRJ-012 copy: the four write settings a new project takes from
/// the `default.*` keys at its creation. The copy is a copy — later
/// default changes never reach the row (DEF-005).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WriteDefaults {
    /// `default.scheme` → `projects.scheme`.
    pub(crate) scheme: eunomia_store::settings::Scheme,
    /// `default.base_name` → `projects.base_name`.
    pub(crate) base_name: eunomia_store::settings::BaseName,
    /// `default.extra_local` → the `AGENTS.local.md` hint columns.
    pub(crate) extra_local: eunomia_store::settings::ExtraFile,
    /// `default.extra_project` → the `AGENTS.project.md` hint columns.
    pub(crate) extra_project: eunomia_store::settings::ExtraFile,
}

impl WriteDefaults {
    /// Reads the four keys through the store's typed accessors (D-537,
    /// D-039) inside the caller's transaction — so the copy is atomic
    /// with the create that consumes it (a concurrent `settings_set`
    /// cannot split them). A missing row answers the §6.5 default; a
    /// corrupt cell answers the settings corrupt fallback
    /// (`StorageFamily::SettingsReads`, never `E_VALIDATION` — the
    /// T-027 round-2 rule: corruption is not the caller's input). The
    /// key→kind pairing is the store's own rule now: the accessors
    /// refuse a wrong-variant value with the one typed
    /// `SettingsError::Type`, so this seam has no "unreachable"
    /// arm of its own.
    ///
    /// # Errors
    ///
    /// The settings corrupt fallback for a cell that cannot be read.
    pub(crate) fn load(transaction: &rusqlite::Transaction<'_>) -> Result<Self, AppError> {
        let scheme = eunomia_store::settings::get_scheme(transaction, SettingKey::DefaultScheme)
            .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))?;
        let base_name =
            eunomia_store::settings::get_base_name(transaction, SettingKey::DefaultBaseName)
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))?;
        let extra_local =
            eunomia_store::settings::get_extra_file(transaction, SettingKey::DefaultExtraLocal)
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))?;
        let extra_project =
            eunomia_store::settings::get_extra_file(transaction, SettingKey::DefaultExtraProject)
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))?;
        Ok(Self {
            scheme,
            base_name,
            extra_local,
            extra_project,
        })
    }
}

/// D-29's input over ONE transaction: how many ACTIVE projects hold
/// each palette color, read once when the transaction starts and kept
/// current by [`record`](Self::record) as the transaction creates rows
/// — so the Nth row of a batch is colored against the active set as it
/// stands at that moment, earlier rows of the same batch included
/// (exactly what the manual add's per-add read gives a sequence of
/// single adds).
///
/// `pick_color` (core, the rule's one owner) takes the occupied colors
/// as a multiset slice and reads only the counts RELATIVE to the
/// least-used member: the least count selects the candidates and the
/// candidate count indexes the tie-break. Subtracting that minimum from
/// every count changes neither — so this type hands `pick_color` the
/// reduced multiset (one entry per unit above the minimum), whose size
/// is bounded by the active set that existed when the transaction
/// began and never grows with the batch. A batch is therefore linear
/// in its rows; re-listing the table per row would be quadratic (and a
/// growing full multiset would re-count it per row).
#[derive(Debug)]
pub(crate) struct ColorOccupancy {
    /// One count per palette member, in `Color::ALL` order.
    counts: [usize; Color::ALL.len()],
}

impl ColorOccupancy {
    /// The occupancy of a multiset of colors, one entry per ACTIVE
    /// project (the `occupied_colors` shape).
    pub(crate) fn from_colors(occupied: impl IntoIterator<Item = Color>) -> Self {
        let mut counts = [0usize; Color::ALL.len()];
        for color in occupied {
            counts[color_index(color)] += 1;
        }
        Self { counts }
    }

    /// The D-29 input: the colors held by the ACTIVE projects, read
    /// through the projects repository inside the caller's
    /// transaction. The `color` column has no schema CHECK (§6.2), so a
    /// stored cell outside the palette can only be corruption or a
    /// newer app version — the D-096 corrupt-cells fallback with a
    /// class-only diagnostic, never a guess.
    ///
    /// # Errors
    ///
    /// The store fallbacks of the active list read
    /// ([`projects_store_to_app_error`]) and of a stored color outside
    /// the palette (`ProjectsCorrupt`).
    pub(crate) fn load(transaction: &rusqlite::Transaction<'_>) -> Result<Self, AppError> {
        Ok(Self::from_colors(occupied_colors(transaction)?))
    }

    /// The color the next created row takes by D-29 over the counts as
    /// they stand: the least-used palette member, ties broken by the
    /// SHA-256 of `tie_break` (core's `pick_color`, the rule's one
    /// owner). Pure — [`record`](Self::record) the answer once the row
    /// exists.
    pub(crate) fn pick(&self, tie_break: &ProjectId) -> Color {
        // The reduced multiset (see the type docs): the minimum
        // exists — the palette is never empty.
        let least = *self
            .counts
            .iter()
            .min()
            .expect("the palette is never empty");
        let mut reduced: Vec<Color> = Vec::new();
        for (color, count) in Color::ALL.iter().zip(self.counts.iter()) {
            for _ in least..*count {
                reduced.push(*color);
            }
        }
        eunomia_core::color_pick::pick_color(&reduced, tie_break)
    }

    /// Records that an ACTIVE project now holds `color` — called once
    /// per created row, so the rest of the transaction sees it.
    pub(crate) fn record(&mut self, color: Color) {
        self.counts[color_index(color)] += 1;
    }
}

/// The palette position of a member — an invariant, not an input
/// check: `Color` has no value outside `Color::ALL`.
fn color_index(color: Color) -> usize {
    Color::ALL
        .iter()
        .position(|member| *member == color)
        .expect("every Color is a palette member")
}

/// What [`register_project`] answered.
#[derive(Debug)]
pub(crate) enum Registered {
    /// The row was created and journaled; the caller's `Db::run`
    /// commits it.
    Created(eunomia_store::projects::Project),
    /// `create` met the `path_key` UNIQUE constraint and the re-read
    /// found the row that holds the key — nothing was written by this
    /// call. Reachable only when no duplicate check preceded the call
    /// in the same transaction (one connection serializes every
    /// writer, D-037); the honest answer is still the existing row,
    /// never a masked conflict.
    Existing(eunomia_store::projects::Project),
}

/// The in-transaction create step both add flows share: D-29's color
/// over the occupancy, the store's `create` (the repository appends
/// `sort_order`), and the `project.added` journal entry (LOG-001…004,
/// info/user/ok, entity and project naming the new row) inside the
/// SAME transaction (D-051) — a rolled-back operation leaves no entry
/// claiming it happened, and the T-324/D-228 mirror buffer holds the
/// entry's record until the commit flushes it.
///
/// The caller owns the duplicate check ([`eunomia_store::projects::
/// find_by_path_key`], DB-015) and maps its typed answer; this step
/// only converges if `create` reports the conflict anyway.
///
/// # Errors
///
/// `E_DB_LOCKED`-coded store fallbacks: a `create` the SQLite CHECKs
/// refused or the database could not carry (through
/// [`projects_store_to_app_error`]), the base classifier's verdict for
/// a failed journal insert (`StorageFamily::ActivityLogReads`), and
/// the D-037 fallback when a duplicate conflict vanishes on the
/// re-read.
pub(crate) fn register_project(
    transaction: &rusqlite::Transaction<'_>,
    mirror: &mut crate::journal_mirror::MirrorBuffer,
    fields: &ProjectFields,
    added_via: eunomia_store::projects::AddedVia,
    defaults: &WriteDefaults,
    occupancy: &mut ColorOccupancy,
) -> Result<Registered, AppError> {
    // D-29/DB-041: the least-used palette color among ACTIVE
    // projects, tie-broken by a fresh UUIDv7's hash. The row's own id
    // is minted inside `create` and cannot be known before the color
    // is chosen; the tie-break therefore hashes a pre-generated
    // sibling id — both are fresh UUIDv7s at decision time, which is
    // the determinism D-29's parenthetical asks of a decision point
    // (D-103).
    let color = occupancy.pick(&ProjectId::new(eunomia_store::values::new_id()));
    // The stored path is the verbatim canonicalize output (DB-030) —
    // and, by the D-086 addendum, always valid UTF-8 (`ProjectFields`
    // refused anything else), so the TEXT-column boundary between the
    // row and the key is lossless.
    let new = eunomia_store::projects::NewProject {
        path: &fields.path,
        path_key: &fields.path_key,
        name: &fields.name,
        label: &fields.label,
        color: color.as_str(),
        description: &fields.description,
        added_via,
        scheme: defaults.scheme,
        base_name: defaults.base_name,
        extra_local: defaults.extra_local,
        extra_project: defaults.extra_project,
    };
    let created = match eunomia_store::projects::create(transaction, &new) {
        Ok(created) => created,
        Err(ProjectsError::DuplicatePathKey { .. }) => {
            let existing = eunomia_store::projects::find_by_path_key(transaction, &fields.path_key)
                .map_err(projects_store_to_app_error)?
                .ok_or_else(|| {
                    d037_fallback(
                        "ProjectsError",
                        "a duplicate path key conflict vanished on the re-read",
                    )
                })?;
            return Ok(Registered::Existing(existing));
        }
        Err(other) => return Err(projects_store_to_app_error(other)),
    };
    // LOG-001…004 ("adding … projects") inside the operation's own
    // transaction (D-051): the attributable project row — entity
    // and project carry the new id, no details — the row itself
    // holds the path (these flows write no file; the one
    // non-file-write `File` detail the app produces is
    // `exclusion_remove`'s, recorded in D-106). The shape's one
    // writer is `journal::info_user_ok_project_row` (D-633).
    crate::journal::info_user_ok_project_row(
        transaction,
        mirror,
        Action::ProjectAdded,
        created.id.as_str(),
    )?;
    // The row and its entry both exist (uncommitted): its color is
    // occupied from here on — recorded only now, so every recorded
    // color belongs to a fully written row whatever failed earlier.
    occupancy.record(color);
    Ok(Registered::Created(created))
}

/// The D-086-addendum encoding rejection (owner ruling 2026-11-20,
/// escalation variant 2): a path whose text is not valid UTF-8 can
/// never become a registered identity — keys and stored paths are
/// always lossless — so every boundary that meets one refuses it with
/// THIS one envelope: `E_VALIDATION` naming the path field, a lossy
/// rendering of the offending path echoed back (the only printable
/// form — at the session gate literally the caller's own input, at
/// the other seams the lossy spelling of the refused path; a
/// diagnostic, never stored, and paths may ride `params`, SEC-008),
/// and the honest reason naming the encoding and the fix.
/// `pub(crate)`
/// for the session gate's and the picker's reuse (the
/// [`rejected_field`] shape); no new §10 code — the registry has none
/// for this fact, and `E_VALIDATION`'s field/message family is
/// exactly the settings-shape seam.
pub(crate) fn rejected_non_utf8_path(path: &str) -> AppError {
    rejected_field(
        "path",
        path,
        "the folder path contains a name that is not valid UTF-8: the project cannot be \
         registered (rename the folder)",
    )
}

/// Maps the root-lookup failure onto §10 (the add and relink flows'
/// shared row): the negative lookup (`NoGitEntry` — the walk found
/// no `.git` anywhere, or the scan's own-root gate raised it for a
/// folder that resolves to an ancestor's root) is `E_NOT_A_REPO`,
/// §10's row for "A folder without `.git` is being added or
/// relinked as a project path"; a refused probe or a refused
/// canonicalization is
/// `E_PROJECT_UNAVAILABLE` — "could not check" is
/// not "checked and absent" (the D-090 split; §10 keeps the two
/// apart, and the user actions differ: retry or fix access vs. pick
/// the repository root). The one exception inside the refusal bucket
/// is the D-086 addendum's UTF-8 fact: a canonical form that is not
/// valid UTF-8 is not an availability problem at all (nothing moved,
/// nothing is unreadable) — it is the same encoding rejection the
/// boundaries answer, so it gets the same typed envelope. The walked
/// path travels in `params` (SEC-008: paths may) and the OS refusal,
/// when there is one, in `details` (§10's first-class log fact).
/// `pub(crate)` for the three flows whose root lookups fail the
/// same two ways: the manual add's walk (PRJ-003,
/// [`project_add_manual_impl`], `commands.rs`), the scan
/// commit's canonicalization and root checks (T-077/D-179,
/// `scan_commit_impl`, its gate-3 canonicalization and gate-4 root
/// walk), and the relink's Locate probe (D-09, `project_relink_impl`,
/// its shared admission walk).
pub(crate) fn repo_lookup_failed(source: &NotARepoError) -> AppError {
    let code = match source {
        NotARepoError::NoGitEntry { .. } => ErrorCode::NotARepo,
        NotARepoError::Canonicalize {
            source: eunomia_fs::paths::CanonicalizeError::NotUtf8 { .. },
        } => return rejected_non_utf8_path(source.path()),
        NotARepoError::Canonicalize { .. } | NotARepoError::NotReadable { .. } => {
            ErrorCode::ProjectUnavailable
        }
    };
    let mut app_error = AppError::new(code);
    app_error
        .params
        .insert("path".to_owned(), source.path().to_owned());
    match source.io_error() {
        Some(io) => app_error.with_os_error(io),
        None => app_error,
    }
}

/// The default display name of a new project (S1): the repository
/// root's own folder name, §6.9-validated through the core validator —
/// trimmed, 1–100 characters, code points. A canonical root always has
/// a folder name except the filesystem root itself (`/`, `C:\`), whose
/// empty derivation is the honest `E_VALIDATION` naming the field (a
/// repository mounted at the filesystem root is named by the user in
/// the settings modal afterwards — but the app cannot register a
/// nameless row, and the CHECKs would reject it anyway).
fn derived_name(root: &Path) -> Result<String, AppError> {
    let raw = root
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    eunomia_core::project_validators::validate_name(&raw)
        .map_err(|source| rejected_field("name", &raw, &source.to_string()))
}

/// The D-29 input: the colors held by ACTIVE projects, one entry per
/// project (a multiset — repetitions count, the archived contribute
/// nothing, DB-014). The `color` column has no schema CHECK (§6.2),
/// so a stored cell outside the palette can only be corruption or a
/// newer app version — the D-096 corrupt-cells fallback with a
/// class-only diagnostic, never a guess (and never the stored value on
/// a SEC-008 surface).
fn occupied_colors(transaction: &rusqlite::Transaction<'_>) -> Result<Vec<Color>, AppError> {
    eunomia_store::projects::list(transaction, ListScope::Active)
        .map_err(projects_store_to_app_error)?
        .into_iter()
        .map(|project| {
            eunomia_core::project_validators::validate_color(&project.color).map_err(|_| {
                d037_fallback(
                    "ProjectsCorrupt",
                    "a stored color cell is outside its palette",
                )
            })
        })
        .collect()
}

/// Shapes the §6.9 warning from the probe's verdict: the two rights
/// verdicts map to their wire classes; a refused probe maps to `None`
/// — "could not check" is not "no rights" (the D-090 split), the
/// project is added without a warning, and the sync preflight (where
/// the same probe's failure is an `E_NO_WRITE_ACCESS` skip, §9.4)
/// re-checks before any write. `pub(crate)` for the scan commit's
/// per-row probe (T-077).
pub(crate) fn write_access_warning(source: &WriteAccessError) -> Option<String> {
    match source {
        WriteAccessError::FolderNotWritable { .. } => Some("folder_not_writable".to_owned()),
        WriteAccessError::FileReadOnly { .. } => Some("file_read_only".to_owned()),
        WriteAccessError::ProbeFailed { .. } => None,
    }
}

#[cfg(test)]
mod tests {
    //! The registration rules' seam tests — the path-rejection
    //! mappings, the §6.9 derivations, D-29's color occupancy — moved
    //! from `commands.rs`'s test module with the rules (T-593/D-565).

    use super::*;

    #[test]
    fn a_negative_root_lookup_is_e_not_a_repo_with_the_picked_path() {
        // Arrange: the walk's negative verdict — every ancestor probed,
        // no `.git` anywhere (PRJ-003/D-08). No OS call failed, so the
        // §10 row's own effect and action: "Command rejected … Pick
        // the repository root".
        let source = NotARepoError::NoGitEntry {
            path: "/home/user/plain".to_owned(),
        };

        // Act
        let app_error = repo_lookup_failed(&source);

        // Assert: E_NOT_A_REPO with its default key, the walked path in
        // params (SEC-008: paths may), and no details — a fact about the
        // tree, not an OS failure.
        assert_eq!(app_error.code, ErrorCode::NotARepo);
        assert_eq!(app_error.message_key, "errors.not_a_repo");
        assert_eq!(
            app_error.params.get("path").map(String::as_str),
            Some("/home/user/plain")
        );
        assert!(app_error.details.is_none());
    }

    #[test]
    fn a_refused_root_probe_is_project_unavailable_with_the_os_facts() {
        // Arrange: the walk's refused probe — "could not check" is not
        // "checked and absent" (D-090), so the §10 row is
        // E_PROJECT_UNAVAILABLE, not E_NOT_A_REPO. Both io-backed
        // variants of the walk share the arm; the Canonicalize one is
        // the vanish race the pick itself can also hit (D-100).
        let refused = NotARepoError::NotReadable {
            path: "/home/user/locked".to_owned(),
            source: std::io::Error::from_raw_os_error(13),
        };
        let vanished = NotARepoError::Canonicalize {
            source: eunomia_fs::paths::canonicalize(Path::new("/definitely/not/here/t074"))
                .expect_err("a missing path must fail canonicalization"),
        };

        for source in [&refused, &vanished] {
            // Act
            let app_error = repo_lookup_failed(source);

            // Assert: the §10 row, the walked path in params, and the OS
            // refusal in details (§10's first-class log fact).
            assert_eq!(app_error.code, ErrorCode::ProjectUnavailable);
            assert_eq!(app_error.message_key, "errors.project_unavailable");
            assert!(app_error.params.contains_key("path"));
            let details = app_error.details.expect("the OS refusal travels");
            assert!(details.os_code.is_some(), "the raw OS code is present");
        }
    }

    #[test]
    fn a_non_utf8_root_lookup_failure_is_the_encoding_validation_envelope() {
        // The D-086 addendum inside the root-lookup mapping: a
        // canonicalize refusal that IS the UTF-8 fact is not an
        // availability error — nothing moved and nothing is
        // unreadable, the folder's name is simply unrepresentable as
        // a lossless identity — so it answers the shared encoding
        // envelope (E_VALIDATION naming the path field and the honest
        // reason), the same typed refusal the dialog and session
        // gates give. The lossy spelling rides only in the echoed
        // value, a diagnostic.
        let source = NotARepoError::Canonicalize {
            source: eunomia_fs::paths::CanonicalizeError::NotUtf8 {
                path: "/tmp/repo\u{fffd}".to_owned(),
            },
        };

        // Act
        let app_error = repo_lookup_failed(&source);

        // Assert: the encoding envelope, field/value/reason, no OS
        // details (a text fact, the D-090 split).
        assert_eq!(app_error.code, ErrorCode::Validation);
        assert_eq!(app_error.message_key, "errors.validation");
        assert_eq!(
            app_error.params.get("field").map(String::as_str),
            Some("path")
        );
        assert_eq!(
            app_error.params.get("value").map(String::as_str),
            Some("/tmp/repo\u{fffd}")
        );
        assert!(
            app_error
                .params
                .get("reason")
                .is_some_and(|reason| reason.contains("UTF-8")),
            "the reason names the encoding: {app_error:?}"
        );
        assert!(
            app_error.details.is_none(),
            "a text fact carries no OS details"
        );
    }

    #[test]
    fn the_derived_name_is_the_root_folder_name_section_69_validated() {
        // The S1 default: the repository root's own folder name, through
        // the core validator (trim, 1–100 code points). The edges a
        // canonical root can actually produce: a plain name, a padded
        // one (a folder literally named with edge spaces — legal on
        // Unix), a 100/101-character name, and the filesystem root
        // itself (no file name at all → the honest E_VALIDATION, since
        // the schema CHECKs would reject an empty name anyway).
        assert_eq!(
            derived_name(Path::new("/home/user/eunomia-repo")).unwrap(),
            "eunomia-repo"
        );
        assert_eq!(derived_name(Path::new("/home/user/ pad ")).unwrap(), "pad");
        let hundred = "r".repeat(100);
        assert_eq!(
            derived_name(Path::new("/home/user").join(&hundred).as_path()).unwrap(),
            hundred
        );
        let too_long = derived_name(Path::new("/home/user").join("r".repeat(101)).as_path())
            .expect_err("a 101-character folder name must be rejected");
        assert_eq!(too_long.code, ErrorCode::Validation);
        assert_eq!(
            too_long.params.get("field").map(String::as_str),
            Some("name")
        );
        assert!(
            too_long
                .params
                .get("reason")
                .is_some_and(|reason| reason.contains("101")),
            "the reason carries the validator's own wording: {:?}",
            too_long.params
        );
        let nameless = derived_name(Path::new("/")).expect_err("the filesystem root has no name");
        assert_eq!(nameless.code, ErrorCode::Validation);
        assert_eq!(
            nameless.params.get("field").map(String::as_str),
            Some("name")
        );
    }

    #[test]
    fn write_access_verdicts_map_to_warning_classes_and_refusals_stay_silent() {
        // The §6.9 warning classes on the wire: the two rights verdicts
        // (T-063/D-094) name their class; a refused probe answers None
        // — "could not check" is not "no rights" (the D-090 split), and
        // the sync preflight re-checks where a refusal is a skip.
        let folder = WriteAccessError::FolderNotWritable {
            path: "/repo/AGENTS.md".to_owned(),
            source: std::io::Error::from_raw_os_error(13),
        };
        assert_eq!(
            write_access_warning(&folder).as_deref(),
            Some("folder_not_writable")
        );
        let file = WriteAccessError::FileReadOnly {
            path: "/repo/AGENTS.md".to_owned(),
        };
        assert_eq!(
            write_access_warning(&file).as_deref(),
            Some("file_read_only")
        );
        let refused = WriteAccessError::ProbeFailed {
            path: "/repo/AGENTS.md".to_owned(),
            source: std::io::Error::other("vanished mid-probe"),
        };
        assert_eq!(write_access_warning(&refused), None);
    }

    // ---- The shared new-project rules (T-077, D-179) ---------------------

    #[test]
    fn project_fields_carry_the_derived_name_label_and_the_root_identity() {
        // S1's "Fields" step in one value: the root's folder name, its
        // DB-042 label (the first six characters, upper case), the
        // empty validator-passed description, and the identity the
        // store keys and stores (DB-030: the key of the canonical text
        // — the platform's own rule, compared through `path_key` itself
        // so the test holds on every OS — and the verbatim path text).
        let root = Path::new("/home/user/eunomia-repo");
        let fields = ProjectFields::derive(root).expect("a plain repository root derives");

        assert_eq!(fields.name, "eunomia-repo");
        assert_eq!(fields.label, "EUNOMI", "DB-042: the first six upper-cased");
        assert_eq!(fields.description, "", "the add flows collect none (§7.1)");
        assert_eq!(
            fields.path_key,
            eunomia_fs::paths::path_key(root).expect("UTF-8 text keys"),
            "the key is DB-030's own key of the canonical text"
        );
        assert_eq!(
            fields.path, "/home/user/eunomia-repo",
            "the stored path is verbatim"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_non_utf8_root_is_refused_by_the_encoding_envelope() {
        // T-648/D-642: the root identity comes from the shared
        // `repo_identity` spelling, so a non-UTF-8 root refuses with the
        // shared encoding envelope — field path, lossy echo value, the
        // UTF-8 reason, no OS details — before any row is shaped.
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let root = Path::new(OsStr::from_bytes(b"/home/user/repo\xff"));
        let error = ProjectFields::derive(root).expect_err("a non-UTF-8 root must be refused");
        assert_eq!(error.code, ErrorCode::Validation);
        assert_eq!(error.message_key, "errors.validation");
        assert_eq!(error.params.get("field").map(String::as_str), Some("path"));
        assert_eq!(
            error.params.get("value").map(String::as_str),
            Some("/home/user/repo\u{fffd}")
        );
        assert!(
            error
                .params
                .get("reason")
                .is_some_and(|reason| reason.contains("UTF-8")),
            "the reason names the encoding: {error:?}"
        );
        assert!(error.details.is_none());
    }

    #[test]
    fn an_unstorable_derived_label_is_rejected_naming_the_label() {
        // D-079's counterexample at the shared seam: a legal repository
        // name with a control-character prefix derives a label §6.9
        // cannot store ("\u{7}REPO") — the honest answer is the
        // E_VALIDATION envelope naming the LABEL field with the derived
        // spelling (the manual add's own edge, now the scan commit's
        // too). Pure over the path text, so no fixture is needed.
        let error = ProjectFields::derive(Path::new("/home/user/\u{7}repo"))
            .expect_err("an unstorable derived label must be rejected");

        assert_eq!(error.code, ErrorCode::Validation);
        assert_eq!(
            error.params.get("field").map(String::as_str),
            Some("label"),
            "the failed field is the derived label, not the name"
        );
        assert_eq!(
            error.params.get("value").map(String::as_str),
            Some("\u{7}REPO"),
            "the offending value is the derivation itself"
        );
    }

    #[test]
    fn the_color_occupancy_picks_what_the_full_multiset_picks() {
        // The equivalence the reduced-multiset trick rests on (the
        // `ColorOccupancy` docs): D-29 reads only the counts RELATIVE
        // to the least-used member, so the occupancy's pick over its
        // counts must equal core's own `pick_color` over the FULL
        // multiset — the independent oracle, computed without the
        // reduction. Swept over deterministic pseudo-random occupancy
        // vectors (an LCG: no RNG crate, reproducible everywhere) and
        // several tie-break ids, including the all-equal and all-zero
        // shapes where the reduction empties the slice.
        let mut state = 0x2545_f491_4f6c_dd1du64;
        let mut next = move |bound: u64| {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (state >> 33) % bound
        };
        let ids: Vec<ProjectId> = (0..7)
            .map(|n| ProjectId::new(format!("0193f1a0-0000-7000-8000-{n:012x}")))
            .collect();

        for round in 0..400u32 {
            let mut counts = [0usize; Color::ALL.len()];
            match round % 4 {
                0 => {}              // all zero: the first-ever project's shape
                1 => counts.fill(3), // all equal: the reduction empties
                _ => {
                    for count in &mut counts {
                        *count = (next(40)) as usize;
                    }
                }
            }
            let full: Vec<Color> = Color::ALL
                .iter()
                .zip(counts)
                .flat_map(|(&color, count)| std::iter::repeat_n(color, count))
                .collect();
            let occupancy = ColorOccupancy::from_colors(full.iter().copied());
            for id in &ids {
                assert_eq!(
                    occupancy.pick(id),
                    eunomia_core::color_pick::pick_color(&full, id),
                    "counts {counts:?}: the reduced pick must equal the full-multiset pick"
                );
            }
        }
    }

    #[test]
    fn a_batch_of_twelve_rows_takes_twelve_distinct_colors() {
        // PRJ-010's criterion at the shared seam, inside ONE batch: the
        // occupancy is updated per created row (`record`), so a
        // still-unused color always wins and twelve rows from an empty
        // library take twelve distinct colors; the thirteenth lands on
        // a used one (the tie-break's legal repeat, DB-041). The
        // rule's first half is what the criterion pins — not WHICH
        // color each row takes (that is D-29's hash, D-077).
        let mut occupancy = ColorOccupancy::from_colors(std::iter::empty());
        let mut taken: Vec<Color> = Vec::new();
        for n in 0..12 {
            let color =
                occupancy.pick(&ProjectId::new(format!("0193f1a0-0000-7000-8000-{n:012x}")));
            assert!(
                !taken.contains(&color),
                "row {n} must take a still-unused color; taken so far: {taken:?}"
            );
            taken.push(color);
            occupancy.record(color);
        }
        assert_eq!(
            taken.len(),
            Color::ALL.len(),
            "twelve rows, the whole palette"
        );
        let thirteenth = occupancy.pick(&ProjectId::new(
            "0193f1a0-6d6d-7cce-a3c0-1a2b3c4d5e6d".to_owned(),
        ));
        assert!(
            taken.contains(&thirteenth),
            "with the palette full the thirteenth row repeats a color (DB-041)"
        );
    }
}
