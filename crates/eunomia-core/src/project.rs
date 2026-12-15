//! Project-side domain vocabulary (spec §2, §7.5).
//!
//! These types describe how a project's target file is written: the
//! write scheme, the target file base name, the target file name
//! itself ([`target_file_name`] — §5.7's closed list, T-616/D-606),
//! and the two extra-file "read this file" options (spec D-01). They
//! are domain types, not settings: the §6.5 `default.*` settings and
//! the §6.2 `projects` columns both speak this vocabulary, but
//! defaults and persistence belong to `eunomia-store`
//! (`eunomia_store::settings`, DECISIONS.md D-039) — this crate
//! defines the words, not the storage, and does not depend on the
//! store crate.
//!
//! The closed vocabularies serialize to their canonical database forms:
//! the `projects.scheme`, `projects.base_name` and `extra_*_position`
//! CHECK literals of schema §6.2, and the §6.5 JSON object shape
//! `{"enabled": …, "position": …}` for an extra file. The unit tests
//! pin every literal in both directions. The palette [`Color`]
//! serializes to its DB-040 literal; the §6.2 `projects.color` column
//! carries NO CHECK, so the palette gate lives in
//! [`project_validators`](crate::project_validators) (DECISIONS.md
//! D-075).

use std::fmt;

use serde::{Deserialize, Serialize};

/// The identifier of a project (spec DB-002).
///
/// An opaque TEXT identifier. This crate never validates the UUIDv7
/// form: generating identifiers is the store layer's job
/// (`eunomia_store::values::new_id`), and the `uuid` crate is outside
/// this crate's dependency allow-list (DECISIONS.md D-017). The newtype
/// still keeps project, item and variant identifiers from being mixed
/// up at call sites.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::ProjectId;
///
/// let id = ProjectId::new("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d".to_owned());
/// assert_eq!(id.as_str(), "0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d");
/// assert_eq!(id.to_string(), "0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d");
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ProjectId(String);

impl ProjectId {
    /// Wraps an identifier string.
    #[must_use]
    pub fn new(id: String) -> Self {
        Self(id)
    }

    /// The identifier as a string slice.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for ProjectId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<String> for ProjectId {
    fn from(id: String) -> Self {
        Self(id)
    }
}

/// The write scheme of a project (spec §2 "Write scheme", §7.5).
///
/// The serde form is the schema §6.2 `projects.scheme` CHECK literal,
/// and it is case-sensitive in both directions.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::Scheme;
///
/// assert_eq!(Scheme::A.as_str(), "A");
/// assert_eq!(serde_json::to_string(&Scheme::C).unwrap(), "\"C\"");
/// // Case-sensitive, like the schema CHECK:
/// assert!(serde_json::from_str::<Scheme>("\"a\"").is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Scheme {
    /// Full overwrite of the main file (`AGENTS.md` / `CLAUDE.md`).
    A,
    /// Managed block between the `EUNOMIASYNC` HTML comment markers
    /// (spec D-19); the file must already contain exactly one marker
    /// pair.
    B,
    /// Write to a separate `<STEM>.project.md` file; the main file is
    /// not edited (spec D-20).
    C,
}

impl Scheme {
    /// The canonical schema literal.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
        }
    }
}

/// The target file base name (spec §2 "File name (base name)", D-03).
///
/// The serde form is the schema §6.2 `projects.base_name` CHECK literal.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::BaseName;
///
/// assert_eq!(BaseName::AgentsMd.as_str(), "AGENTS.md");
/// assert_eq!(BaseName::ClaudeMd.stem(), "CLAUDE");
/// assert_eq!(serde_json::to_string(&BaseName::AgentsMd).unwrap(), "\"AGENTS.md\"");
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum BaseName {
    /// `AGENTS.md`.
    #[serde(rename = "AGENTS.md")]
    AgentsMd,
    /// `CLAUDE.md`.
    #[serde(rename = "CLAUDE.md")]
    ClaudeMd,
}

impl BaseName {
    /// The canonical schema literal (the file name itself).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AgentsMd => "AGENTS.md",
            Self::ClaudeMd => "CLAUDE.md",
        }
    }

    /// The stem without extension (spec §2: "The stem is `AGENTS` or
    /// `CLAUDE`"). Scheme C derives `<STEM>.project.md` and
    /// `<STEM>.local.md` from it (spec D-20); the `.project.md`
    /// literal's single owner is [`BaseName::project_file_name`]
    /// (below, D-547/T-614; the home moved here with
    /// `target_file_name` in D-606).
    #[must_use]
    pub const fn stem(self) -> &'static str {
        match self {
            Self::AgentsMd => "AGENTS",
            Self::ClaudeMd => "CLAUDE",
        }
    }

    /// The scheme-C project file name (spec D-20):
    /// `<STEM>.project.md` — the file a scheme-C sync fills with the
    /// managed snippet instead of editing the main file, and the
    /// `.project.md` extra file the
    /// [`extra_files`](crate::extra_files) reading line names.
    ///
    /// The one spelling of the two scheme-C literals (D-547, the
    /// audit's P3-9): [`target_file_name`]'s scheme-C arm and
    /// [`extra_files::extra_file_lines`](crate::extra_files::extra_file_lines)
    /// both read this method, so the name a sync writes and the name
    /// a reading line points at cannot drift apart.
    ///
    /// Schemes A and B write the main file — [`BaseName::as_str`].
    ///
    /// # Examples
    ///
    /// ```
    /// use eunomia_core::project::BaseName;
    ///
    /// assert_eq!(BaseName::AgentsMd.project_file_name(), "AGENTS.project.md");
    /// assert_eq!(BaseName::ClaudeMd.project_file_name(), "CLAUDE.project.md");
    /// ```
    #[must_use]
    pub const fn project_file_name(self) -> &'static str {
        match self {
            Self::AgentsMd => "AGENTS.project.md",
            Self::ClaudeMd => "CLAUDE.project.md",
        }
    }
}

/// The target file name a project's write carries (spec §5.5's
/// `<file>`; SEC-006: "The target file name is only a value from
/// the enum").
///
/// The closed list of §5.7's watched target files: schemes A and B
/// write the main file (`AGENTS.md` / `CLAUDE.md`, the [`BaseName`]
/// literal), scheme C writes `<STEM>.project.md` (D-20: the main
/// file is not edited) — the scheme-C arm reads
/// [`BaseName::project_file_name`], the one spelling of those two
/// literals (D-547). There is no free-form spelling — the name
/// arrives as two enum values and leaves as one of four literals,
/// which is what SEC-006's "only a value from the enum" asks the
/// target path to contain.
///
/// The owner of the target path's NAME across the app (T-616's
/// relocation): the sync, watch, preview and hash call sites read
/// this one function beside the vocabulary it speaks, and the
/// backup grammar — the old home, one caller among many — imports
/// it from here.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::{BaseName, Scheme, target_file_name};
///
/// assert_eq!(target_file_name(Scheme::A, BaseName::AgentsMd), "AGENTS.md");
/// assert_eq!(target_file_name(Scheme::B, BaseName::ClaudeMd), "CLAUDE.md");
/// assert_eq!(target_file_name(Scheme::C, BaseName::AgentsMd), "AGENTS.project.md");
/// assert_eq!(target_file_name(Scheme::C, BaseName::ClaudeMd), "CLAUDE.project.md");
/// ```
#[must_use]
pub fn target_file_name(scheme: Scheme, base_name: BaseName) -> &'static str {
    match scheme {
        Scheme::A | Scheme::B => base_name.as_str(),
        Scheme::C => base_name.project_file_name(),
    }
}

/// Where an extra file's "read this file" line goes (spec §6.2
/// `extra_local_position` / `extra_project_position`, §6.5).
///
/// The serde form is the schema CHECK literal.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::ExtraFilePosition;
///
/// assert_eq!(ExtraFilePosition::Start.as_str(), "start");
/// assert_eq!(serde_json::to_string(&ExtraFilePosition::End).unwrap(), "\"end\"");
/// assert!(serde_json::from_str::<ExtraFilePosition>("\"middle\"").is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum ExtraFilePosition {
    /// Before the managed content.
    #[serde(rename = "start")]
    Start,
    /// After the managed content.
    #[serde(rename = "end")]
    End,
}

impl ExtraFilePosition {
    /// The canonical schema literal.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::End => "end",
        }
    }
}

/// One extra-file option of a project (spec §7.5 "Scheme A", D-01):
/// whether the "read this file" line for `<STEM>.local.md` or
/// `<STEM>.project.md` is added to the main file at all, and where.
///
/// The serde shape is the §6.5 JSON object
/// `{"enabled": <bool>, "position": "start" | "end"}` — the same form
/// the settings table stores (DECISIONS.md D-039). A disabled option
/// still carries a position: the schema columns are `NOT NULL` with a
/// default, and the position is simply ignored while `enabled` is
/// false.
///
/// The options apply to scheme A only (ALG-030); under schemes B and C
/// the builder ignores them, mirroring the spec.
///
/// # Examples
///
/// ```
/// use eunomia_core::project::{ExtraFile, ExtraFilePosition};
///
/// let extra = ExtraFile { enabled: true, position: ExtraFilePosition::Start };
/// assert_eq!(
///     serde_json::to_string(&extra).unwrap(),
///     r#"{"enabled":true,"position":"start"}"#
/// );
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ExtraFile {
    /// Whether the line is added.
    pub enabled: bool,
    /// Where the line is added.
    pub position: ExtraFilePosition,
}

/// The two extra-file options as one value (D-603/T-615): the pair
/// [`extra_file_lines`](crate::extra_files::extra_file_lines) shapes
/// and [`build_hash`](crate::hash::build_hash) fingerprints. The two
/// spec orders the pair's halves appear in live on the FIELDS, not on
/// call sites: §7.5's tie order names the `.project.md` line before
/// the `.local.md` one, while DB-020's field order (the §6.2 column
/// order) feeds `extra_local` first — the functions read the pair by
/// name, so a swapped call cannot compile (the audit's P3-10: both
/// functions took the same-typed pair in different positional orders,
/// and only discipline held `build_one`'s two calls straight).
///
/// Constructed as a struct literal — field names are the contract —
/// or projected from a whole [`ProjectWriteSettings`] through
/// [`ProjectWriteSettings::extra_file_pair`].
///
/// # Examples
///
/// ```
/// use eunomia_core::project::{ExtraFile, ExtraFilePair, ExtraFilePosition};
///
/// let extras = ExtraFilePair {
///     project: ExtraFile { enabled: true, position: ExtraFilePosition::Start },
///     local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
/// };
/// assert!(extras.project.enabled);
/// assert!(!extras.local.enabled);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExtraFilePair {
    /// The `<STEM>.project.md` option (§7.5 Scheme A).
    pub project: ExtraFile,
    /// The `<STEM>.local.md` option (§7.5 Scheme A).
    pub local: ExtraFile,
}

/// How a project's target file is written (spec §7.5, PRJ-012).
///
/// Every project carries its own copy of these choices (spec PRJ-012);
/// new projects are seeded from the §6.5 `default.*` settings by the
/// project-creation task — deliberately no `Default` impl lives here,
/// because the §6.5 default values have one owner: the settings
/// repository (DECISIONS.md D-039).
///
/// # Examples
///
/// ```
/// use eunomia_core::project::{
///     BaseName, ExtraFile, ExtraFilePosition, ProjectWriteSettings, Scheme,
/// };
///
/// let settings = ProjectWriteSettings {
///     scheme: Scheme::A,
///     base_name: BaseName::AgentsMd,
///     extra_local: ExtraFile { enabled: false, position: ExtraFilePosition::End },
///     extra_project: ExtraFile { enabled: false, position: ExtraFilePosition::End },
/// };
/// assert_eq!(settings.scheme.as_str(), "A");
/// assert_eq!(settings.base_name.stem(), "AGENTS");
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ProjectWriteSettings {
    /// The write scheme (§2 "Write scheme").
    pub scheme: Scheme,
    /// The target file base name (§2 "File name (base name)").
    pub base_name: BaseName,
    /// The `<STEM>.local.md` option (§7.5 Scheme A).
    pub extra_local: ExtraFile,
    /// The `<STEM>.project.md` option (§7.5 Scheme A).
    pub extra_project: ExtraFile,
}

impl ProjectWriteSettings {
    /// The two extra-file options as one [`ExtraFilePair`] (D-603) —
    /// the value [`extra_file_lines`](crate::extra_files::extra_file_lines)
    /// and [`build_hash`](crate::hash::build_hash) take, so a caller
    /// holding the settings hands both functions the same pair without
    /// spelling the two fields positionally at either call.
    #[must_use]
    pub const fn extra_file_pair(&self) -> ExtraFilePair {
        ExtraFilePair {
            project: self.extra_project,
            local: self.extra_local,
        }
    }
}

/// A project color from the fixed palette (spec §6.8 DB-040).
///
/// The palette is closed — twelve colors, no more — and each one
/// passes a label-text contrast check of at least 4.5:1 in both
/// themes; that check was done when the palette was fixed, and core
/// only carries its words. The serde form is the palette literal,
/// case-sensitive in both directions, like every schema literal.
///
/// The §6.2 `projects.color` column stores this literal with NO
/// CHECK constraint, so nothing at the database level enforces the
/// palette — [`project_validators::validate_color`] is the gate
/// (DECISIONS.md D-075).
///
/// # Examples
///
/// ```
/// use eunomia_core::project::Color;
///
/// assert_eq!(Color::Teal.as_str(), "teal");
/// assert_eq!(serde_json::to_string(&Color::Slate).unwrap(), "\"slate\"");
/// // Case-sensitive, like the palette literal:
/// assert!(serde_json::from_str::<Color>("\"Red\"").is_err());
/// ```
///
/// [`project_validators::validate_color`]:
/// crate::project_validators::validate_color
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Color {
    /// `red`.
    #[serde(rename = "red")]
    Red,
    /// `orange`.
    #[serde(rename = "orange")]
    Orange,
    /// `amber`.
    #[serde(rename = "amber")]
    Amber,
    /// `lime`.
    #[serde(rename = "lime")]
    Lime,
    /// `green`.
    #[serde(rename = "green")]
    Green,
    /// `teal`.
    #[serde(rename = "teal")]
    Teal,
    /// `cyan`.
    #[serde(rename = "cyan")]
    Cyan,
    /// `blue`.
    #[serde(rename = "blue")]
    Blue,
    /// `indigo`.
    #[serde(rename = "indigo")]
    Indigo,
    /// `violet`.
    #[serde(rename = "violet")]
    Violet,
    /// `pink`.
    #[serde(rename = "pink")]
    Pink,
    /// `slate`.
    #[serde(rename = "slate")]
    Slate,
}

impl Color {
    /// The whole palette, in DB-040's order: `red`, `orange`,
    /// `amber`, `lime`, `green`, `teal`, `cyan`, `blue`, `indigo`,
    /// `violet`, `pink`, `slate`. Twelve colors, no more — the
    /// D-29 rule (PRJ-010) picks from this order when a new project
    /// gets its color.
    pub const ALL: [Self; 12] = [
        Self::Red,
        Self::Orange,
        Self::Amber,
        Self::Lime,
        Self::Green,
        Self::Teal,
        Self::Cyan,
        Self::Blue,
        Self::Indigo,
        Self::Violet,
        Self::Pink,
        Self::Slate,
    ];

    /// The palette literal (the stored `projects.color` word).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Red => "red",
            Self::Orange => "orange",
            Self::Amber => "amber",
            Self::Lime => "lime",
            Self::Green => "green",
            Self::Teal => "teal",
            Self::Cyan => "cyan",
            Self::Blue => "blue",
            Self::Indigo => "indigo",
            Self::Violet => "violet",
            Self::Pink => "pink",
            Self::Slate => "slate",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_id_wraps_and_displays_the_identifier() {
        let id = ProjectId::new("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d".to_owned());
        assert_eq!(id.as_str(), "0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d");
        assert_eq!(id.to_string(), "0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d");
        assert_eq!(
            ProjectId::from("id-2".to_owned()),
            ProjectId::new("id-2".to_owned())
        );
    }

    #[test]
    fn scheme_literals_round_trip_and_reject_other_strings() {
        for (scheme, literal) in [(Scheme::A, "A"), (Scheme::B, "B"), (Scheme::C, "C")] {
            assert_eq!(scheme.as_str(), literal);
            assert_eq!(
                serde_json::to_string(&scheme).unwrap(),
                format!("\"{literal}\"")
            );
            assert_eq!(
                serde_json::from_str::<Scheme>(&format!("\"{literal}\"")).unwrap(),
                scheme
            );
        }
        for rejected in ["a", "b", " D", ""] {
            assert!(serde_json::from_str::<Scheme>(&format!("\"{rejected}\"")).is_err());
        }
    }

    #[test]
    fn base_name_literals_and_stems_round_trip() {
        for (name, literal, stem) in [
            (BaseName::AgentsMd, "AGENTS.md", "AGENTS"),
            (BaseName::ClaudeMd, "CLAUDE.md", "CLAUDE"),
        ] {
            assert_eq!(name.as_str(), literal);
            assert_eq!(name.stem(), stem);
            assert_eq!(
                serde_json::to_string(&name).unwrap(),
                format!("\"{literal}\"")
            );
            assert_eq!(
                serde_json::from_str::<BaseName>(&format!("\"{literal}\"")).unwrap(),
                name
            );
        }
        assert!(serde_json::from_str::<BaseName>("\"agents.md\"").is_err());
        assert!(serde_json::from_str::<BaseName>("\"GEMINI.md\"").is_err());
    }

    #[test]
    fn target_file_name_maps_every_scheme_and_base_pair() {
        // §5.7's watched files, as the four literals: A and B write
        // the main file, C writes <STEM>.project.md (D-20).
        assert_eq!(target_file_name(Scheme::A, BaseName::AgentsMd), "AGENTS.md");
        assert_eq!(target_file_name(Scheme::A, BaseName::ClaudeMd), "CLAUDE.md");
        assert_eq!(target_file_name(Scheme::B, BaseName::AgentsMd), "AGENTS.md");
        assert_eq!(target_file_name(Scheme::B, BaseName::ClaudeMd), "CLAUDE.md");
        assert_eq!(
            target_file_name(Scheme::C, BaseName::AgentsMd),
            "AGENTS.project.md"
        );
        assert_eq!(
            target_file_name(Scheme::C, BaseName::ClaudeMd),
            "CLAUDE.project.md"
        );
    }

    #[test]
    fn extra_file_position_literals_round_trip() {
        for (position, literal) in [
            (ExtraFilePosition::Start, "start"),
            (ExtraFilePosition::End, "end"),
        ] {
            assert_eq!(position.as_str(), literal);
            assert_eq!(
                serde_json::to_string(&position).unwrap(),
                format!("\"{literal}\"")
            );
            assert_eq!(
                serde_json::from_str::<ExtraFilePosition>(&format!("\"{literal}\"")).unwrap(),
                position
            );
        }
        assert!(serde_json::from_str::<ExtraFilePosition>("\"middle\"").is_err());
        assert!(serde_json::from_str::<ExtraFilePosition>("\"Start\"").is_err());
    }

    #[test]
    fn extra_file_serializes_to_the_settings_json_shape() {
        let extra = ExtraFile {
            enabled: false,
            position: ExtraFilePosition::End,
        };
        assert_eq!(
            serde_json::to_string(&extra).unwrap(),
            r#"{"enabled":false,"position":"end"}"#
        );
        let parsed: ExtraFile =
            serde_json::from_str(r#"{"enabled":true,"position":"start"}"#).unwrap();
        assert_eq!(
            parsed,
            ExtraFile {
                enabled: true,
                position: ExtraFilePosition::Start
            }
        );
        // Missing members, unknown members and wrong types are
        // rejected, not defaulted — as strict as the settings
        // repository's own §6.5 shape check.
        assert!(serde_json::from_str::<ExtraFile>(r#"{"enabled":true}"#).is_err());
        assert!(
            serde_json::from_str::<ExtraFile>(r#"{"enabled":"yes","position":"end"}"#).is_err()
        );
        assert!(serde_json::from_str::<ExtraFile>(r#"{"enabled":true,"position":"top"}"#).is_err());
        assert!(
            serde_json::from_str::<ExtraFile>(r#"{"enabled":true,"position":"end","note":1}"#)
                .is_err()
        );
    }

    #[test]
    fn project_write_settings_round_trips_as_one_object() {
        let settings = ProjectWriteSettings {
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
        let json = serde_json::to_string(&settings).unwrap();
        assert_eq!(
            serde_json::from_str::<ProjectWriteSettings>(&json).unwrap(),
            settings
        );
        assert!(json.contains(r#""scheme":"B""#));
    }

    #[test]
    fn the_settings_pair_projection_keeps_each_option_its_own_field() {
        // The pair's whole point (D-603): the projection routes the
        // `.local` option into `local` and the `.project` option into
        // `project`. The two options carry different shapes here, so a
        // swapped projection reddens both asserts.
        let settings = ProjectWriteSettings {
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            extra_local: ExtraFile {
                enabled: true,
                position: ExtraFilePosition::Start,
            },
            extra_project: ExtraFile {
                enabled: false,
                position: ExtraFilePosition::End,
            },
        };
        let pair = settings.extra_file_pair();
        assert_eq!(pair.local, settings.extra_local);
        assert_eq!(pair.project, settings.extra_project);
    }

    #[test]
    fn color_literals_round_trip_and_reject_other_strings() {
        // DB-040's twelve literals, both directions, case-sensitive.
        for color in Color::ALL {
            let literal = color.as_str();
            assert_eq!(
                serde_json::to_string(&color).unwrap(),
                format!("\"{literal}\"")
            );
            assert_eq!(
                serde_json::from_str::<Color>(&format!("\"{literal}\"")).unwrap(),
                color
            );
        }
        for rejected in ["Red", "RED", "teal ", "", "purple"] {
            assert!(
                serde_json::from_str::<Color>(&format!("\"{rejected}\"")).is_err(),
                "the palette has no {rejected:?}"
            );
        }
    }

    #[test]
    fn the_palette_is_db_040s_twelve_colors_in_order() {
        let words: Vec<&str> = Color::ALL.iter().map(|color| color.as_str()).collect();
        assert_eq!(
            words,
            [
                "red", "orange", "amber", "lime", "green", "teal", "cyan", "blue", "indigo",
                "violet", "pink", "slate",
            ]
        );
        assert_eq!(Color::ALL.len(), 12);
    }
}
