//! Settings repository (spec §6.5).
//!
//! All user-managed settings live in the `settings` table — SQLite is
//! the only store for them (spec D-18; the machine-level `config.toml`
//! of spec §5.8 is deliberately not a setting). Values are stored as
//! JSON text in the `value` column; this module owns the canonical key
//! list, the default values and the ranges of the §6.5 table.
//!
//! Reading applies the §6.5 default when a key has no row; a read
//! never writes. The single-key reads are the typed accessors
//! ([`get_int`], [`get_bool`], [`get_str_list`], [`get_scheme`],
//! [`get_base_name`], [`get_extra_file`]) — one per kind a single-key
//! reader consumes, each pairing the value's variant against its kind
//! and refusing a mismatch with the one typed
//! [`SettingsError::Type`]: the key→kind pairing rule is the store's
//! own, proved here once instead of re-proved (and re-refused) at
//! every consumer (D-537; audit part-6 P2-3). There is no generic
//! single-key read to downcast by hand. The bulk read ([`get_all`])
//! serves the settings screen, which needs every key's value as
//! stored. Writing ([`set`]) first checks that the value's variant
//! belongs to the key, then validates the value against the key's
//! type and range through the same parse
//! ([`SettingValue::from_json`]) that the read path and the IPC
//! commands (T-030) use, so whatever is stored can always be read
//! back. `set` runs inside the caller's transaction (it is a single
//! statement); a settings-save screen that must apply atomically wraps
//! its `set` calls in one transaction.
//!
//! A stored value that is not valid JSON, or valid JSON outside the
//! key's contract, fails the read with an explicit
//! [`StorageError::Settings`] — never a silent fallback to the
//! default. The settings table is machine-written (only [`set`]
//! writes it), so a bad cell means corruption or a version skew and
//! must surface; this deliberately differs from `config.toml`
//! (SYS-012), where a hand-edited broken file degrades to defaults
//! with a warning. Rows with keys outside the §6.5 set are ignored by
//! [`get_all`]: a newer app version may add keys, and this repository
//! serves the set it knows.
//!
//! `default.*` keys are defaults *for new projects* (spec §6.5,
//! DEF-005/PRJ-012): existing projects carry their own scheme, base
//! name and extra-file columns, and changing a default never rewrites
//! them. The copy into a newly created project belongs to the future
//! project-creation task; nothing in this module reads `default.*`
//! into any project row.
//!
//! The write-settings vocabulary itself (the `Scheme`, `BaseName`,
//! `Position` and `ExtraFile` this module has always served) is
//! re-exported from `eunomia_core::project` under those names
//! (D-543): the words, their literals and their single parse live in
//! core, and this repository neither twins nor re-parses them.
//!
//! The free-text shapes carry stated size bounds (D-531): a `Str`
//! value is at most 64 characters, a `StrList` at most 1,000 items of
//! at most 256 characters each, and `ui.language` must be one of the
//! locales the interface ships. The bounds are part of the key
//! contract on every path through [`SettingValue::from_json`] — a
//! stored cell over the bound fails its read under the corrupt-cell
//! policy, exactly like any other out-of-contract value.

use std::collections::HashMap;
use std::fmt;

use rusqlite::Connection;
use rusqlite::OptionalExtension;

use crate::row::JsonFailure;
use crate::storage::StorageError;
use crate::values::now_utc;

/// The §6.5 `backup.retention` range: 1–200 (owner decision D-17).
const BACKUP_RETENTION_RANGE: (i64, i64) = (1, 200);
/// The §6.5 `scan.max_depth` range: 1–20 (owner decision D-04).
const SCAN_MAX_DEPTH_RANGE: (i64, i64) = (1, 20);
/// The §6.5 `history.max_revisions` range: 10–1000.
const HISTORY_MAX_REVISIONS_RANGE: (i64, i64) = (10, 1000);
/// The §6.5 `log.max_entries` range: 1000–100000.
const LOG_MAX_ENTRIES_RANGE: (i64, i64) = (1000, 100000);
/// The §6.5 `log.max_days` range: 7–3650.
const LOG_MAX_DAYS_RANGE: (i64, i64) = (7, 3650);

/// The stated size bound of a §6.5 free-form string (D-531): at most
/// 64 characters. Any well-formed language tag fits with wide margin;
/// the bound is the key contract on every path (a longer stored cell
/// is refused as a range error before the vocabulary check).
const STR_MAX_CHARS: usize = 64;

/// The stated bounds of a §6.5 string list (D-531): at most 1,000
/// items — ~140× the seven-name `scan.exclude_names` default, and
/// far above any collapsed-section set the tree can produce.
const STR_LIST_MAX_ITEMS: usize = 1_000;

/// The stated per-item size bound of a §6.5 string list (D-531): at
/// most 256 characters per item. A filesystem name component is at
/// most 255 units on every supported platform (Unix `NAME_MAX` bytes,
/// NTFS UTF-16 units), so a longer exclusion could never match a real
/// folder; the cap admits every matchable name. Character counts
/// (`chars().count()`), the unit SQLite's `length()` measures.
const STR_LIST_ITEM_MAX_CHARS: usize = 256;

/// The `ui.language` members (D-531): the locales the interface
/// ships — one today (`src/i18n/index.ts`: `AppLocale = 'en'`, a
/// single catalog). A stored value outside the shipped set can never
/// be applied by the UI; when a second locale ships, this list grows
/// in the same change as the frontend's locale type, the store
/// staying the single owner of the §6.5 vocabulary.
const UI_LANGUAGE_MEMBERS: [&str; 1] = ["en"];

/// The §6.5 `scan.exclude_names` default (owner decision D-05).
const DEFAULT_SCAN_EXCLUDE_NAMES: [&str; 7] = [
    "node_modules",
    "vendor",
    ".git",
    "dist",
    "build",
    "target",
    ".venv",
];

/// The shape of a setting value — the §6.5 "Type" column, as one
/// typed vocabulary shared by [`SettingKey::value_kind`] and
/// [`SettingValue::kind`], so the pairing check of [`set`] compares
/// enum values rather than two hand-maintained string tables.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ValueKind {
    /// A scheme member.
    Scheme,
    /// A base-name member.
    BaseName,
    /// An enabled-plus-position pair.
    ExtraFile,
    /// A boolean.
    Boolean,
    /// An integer within the key's range.
    Integer,
    /// A closed-vocabulary string (the `ui.language` members, within
    /// the stated size bound).
    Str,
    /// A list of strings, within the stated size bounds.
    StrList,
}

impl ValueKind {
    /// The kind's name, for error messages.
    const fn as_str(&self) -> &'static str {
        match self {
            ValueKind::Scheme => "scheme",
            ValueKind::BaseName => "base name",
            ValueKind::ExtraFile => "extra file",
            ValueKind::Boolean => "boolean",
            ValueKind::Integer => "integer",
            ValueKind::Str => "string",
            ValueKind::StrList => "string list",
        }
    }
}

/// One key of the §6.5 settings table.
///
/// The variants are listed in §6.5 table order; [`SettingKey::ALL`]
/// preserves that order, so [`get_all`] returns the spec's order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SettingKey {
    /// `default.scheme` — scheme for new projects, one of A, B, C.
    DefaultScheme,
    /// `default.base_name` — target file for new projects.
    DefaultBaseName,
    /// `default.extra_local` — the `AGENTS.local.md` hint for new
    /// projects: enabled plus position.
    DefaultExtraLocal,
    /// `default.extra_project` — the `AGENTS.project.md` hint for new
    /// projects: enabled plus position.
    DefaultExtraProject,
    /// `backup.retention` — how many per-file backups are kept.
    BackupRetention,
    /// `sync.skip_identical` — do not overwrite byte-identical targets
    /// (owner decision D-24).
    SyncSkipIdentical,
    /// `scan.max_depth` — repository scan depth (owner decision D-04).
    ScanMaxDepth,
    /// `scan.exclude_names` — directory names the scan skips (owner
    /// decision D-05). Bounded (D-531): at most 1,000 names of at
    /// most 256 characters each — every matchable folder-name
    /// component fits, nothing unbounded reaches the walk.
    ScanExcludeNames,
    /// `history.max_revisions` — revisions kept per entity.
    HistoryMaxRevisions,
    /// `log.max_entries` — activity-log entries kept.
    LogMaxEntries,
    /// `log.max_days` — activity-log retention in days.
    LogMaxDays,
    /// `ui.language` — the interface language. One of the shipped
    /// locales, at most 64 characters (D-531): today exactly `"en"`,
    /// the single catalog the frontend carries.
    UiLanguage,
    /// `ui.tree_collapse` — the identity tokens of the collapsed
    /// section headings (UI-004's collapse state across launches;
    /// T-430/D-394). The tokens are the serving layer's own identity
    /// vocabulary; stale tokens (renamed or deleted headings) are
    /// inert — the walk simply never matches them. Bounded like every
    /// string list (D-531): at most 1,000 tokens of at most 256
    /// characters each.
    UiTreeCollapse,
    /// `update.check_on_start` — look for updates at launch.
    UpdateCheckOnStart,
}

impl SettingKey {
    /// Every §6.5 key, in table order.
    pub const ALL: [SettingKey; 14] = [
        SettingKey::DefaultScheme,
        SettingKey::DefaultBaseName,
        SettingKey::DefaultExtraLocal,
        SettingKey::DefaultExtraProject,
        SettingKey::BackupRetention,
        SettingKey::SyncSkipIdentical,
        SettingKey::ScanMaxDepth,
        SettingKey::ScanExcludeNames,
        SettingKey::HistoryMaxRevisions,
        SettingKey::LogMaxEntries,
        SettingKey::LogMaxDays,
        SettingKey::UiLanguage,
        SettingKey::UiTreeCollapse,
        SettingKey::UpdateCheckOnStart,
    ];

    /// The key's dotted form — the literal stored in the `settings`
    /// table and carried over the IPC (spec §6.5).
    pub const fn as_str(&self) -> &'static str {
        match self {
            SettingKey::DefaultScheme => "default.scheme",
            SettingKey::DefaultBaseName => "default.base_name",
            SettingKey::DefaultExtraLocal => "default.extra_local",
            SettingKey::DefaultExtraProject => "default.extra_project",
            SettingKey::BackupRetention => "backup.retention",
            SettingKey::SyncSkipIdentical => "sync.skip_identical",
            SettingKey::ScanMaxDepth => "scan.max_depth",
            SettingKey::ScanExcludeNames => "scan.exclude_names",
            SettingKey::HistoryMaxRevisions => "history.max_revisions",
            SettingKey::LogMaxEntries => "log.max_entries",
            SettingKey::LogMaxDays => "log.max_days",
            SettingKey::UiLanguage => "ui.language",
            SettingKey::UiTreeCollapse => "ui.tree_collapse",
            SettingKey::UpdateCheckOnStart => "update.check_on_start",
        }
    }

    /// Parses a dotted key string back into the enum.
    ///
    /// Returns `None` for anything outside the §6.5 set — the caller
    /// (the future IPC layer) turns that into its unknown-key error.
    pub fn from_key(key: &str) -> Option<Self> {
        Some(match key {
            "default.scheme" => SettingKey::DefaultScheme,
            "default.base_name" => SettingKey::DefaultBaseName,
            "default.extra_local" => SettingKey::DefaultExtraLocal,
            "default.extra_project" => SettingKey::DefaultExtraProject,
            "backup.retention" => SettingKey::BackupRetention,
            "sync.skip_identical" => SettingKey::SyncSkipIdentical,
            "scan.max_depth" => SettingKey::ScanMaxDepth,
            "scan.exclude_names" => SettingKey::ScanExcludeNames,
            "history.max_revisions" => SettingKey::HistoryMaxRevisions,
            "log.max_entries" => SettingKey::LogMaxEntries,
            "log.max_days" => SettingKey::LogMaxDays,
            "ui.language" => SettingKey::UiLanguage,
            "ui.tree_collapse" => SettingKey::UiTreeCollapse,
            "update.check_on_start" => SettingKey::UpdateCheckOnStart,
            _ => return None,
        })
    }

    /// The kind of value the key stores (§6.5 "Type" column), for the
    /// pairing check of [`set`]. Keys sharing a shape (`Integer`
    /// across the five ranged keys, `Boolean` across the two switches,
    /// the two extra files) share a kind; the per-key range and
    /// members are checked by [`SettingValue::from_json`].
    const fn value_kind(&self) -> ValueKind {
        match self {
            SettingKey::DefaultScheme => ValueKind::Scheme,
            SettingKey::DefaultBaseName => ValueKind::BaseName,
            SettingKey::DefaultExtraLocal | SettingKey::DefaultExtraProject => ValueKind::ExtraFile,
            SettingKey::BackupRetention
            | SettingKey::ScanMaxDepth
            | SettingKey::HistoryMaxRevisions
            | SettingKey::LogMaxEntries
            | SettingKey::LogMaxDays => ValueKind::Integer,
            SettingKey::SyncSkipIdentical | SettingKey::UpdateCheckOnStart => ValueKind::Boolean,
            SettingKey::ScanExcludeNames | SettingKey::UiTreeCollapse => ValueKind::StrList,
            SettingKey::UiLanguage => ValueKind::Str,
        }
    }

    /// The key's §6.5 default value.
    pub fn default_value(&self) -> SettingValue {
        match self {
            SettingKey::DefaultScheme => SettingValue::Scheme(Scheme::A),
            SettingKey::DefaultBaseName => SettingValue::BaseName(BaseName::AgentsMd),
            SettingKey::DefaultExtraLocal | SettingKey::DefaultExtraProject => {
                SettingValue::ExtraFile(ExtraFile {
                    enabled: false,
                    position: Position::End,
                })
            }
            SettingKey::BackupRetention => SettingValue::Int(10),
            SettingKey::SyncSkipIdentical => SettingValue::Bool(true),
            SettingKey::ScanMaxDepth => SettingValue::Int(6),
            SettingKey::ScanExcludeNames => SettingValue::StrList(
                DEFAULT_SCAN_EXCLUDE_NAMES
                    .iter()
                    .map(|name| (*name).to_owned())
                    .collect(),
            ),
            SettingKey::HistoryMaxRevisions => SettingValue::Int(200),
            SettingKey::LogMaxEntries => SettingValue::Int(10000),
            SettingKey::LogMaxDays => SettingValue::Int(180),
            SettingKey::UiLanguage => SettingValue::Str("en".to_owned()),
            // UI-004's resting default: all sections expanded (the
            // empty set — D-394's reading; the key persists the
            // collapse state across launches, starting collapsed at
            // nothing).
            SettingKey::UiTreeCollapse => SettingValue::StrList(Vec::new()),
            SettingKey::UpdateCheckOnStart => SettingValue::Bool(true),
        }
    }
}

// The project write-settings vocabulary is core's own (D-042),
// re-exported here under the names this module and its consumers
// have always used (D-543): the §6.5 `default.*` keys and the
// §6.2 `projects` columns speak `eunomia_core::project`'s types,
// and the store keeps no twin enums — the members, their canonical
// literals and their single parse (project_validators'
// `TryFrom<&str>`) live in core. `Position` is the store-side name
// of core's `ExtraFilePosition`.
pub use eunomia_core::project::BaseName;
pub use eunomia_core::project::ExtraFile;
pub use eunomia_core::project::ExtraFilePosition as Position;
pub use eunomia_core::project::Scheme;

/// The value of one setting, typed per the §6.5 "Type" column.
///
/// Each key accepts exactly one variant (see [`SettingValue::from_json`]);
/// a mismatched pairing is a validation error, not a panic.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SettingValue {
    /// A scheme member (`default.scheme`).
    Scheme(Scheme),
    /// A base-name member (`default.base_name`).
    BaseName(BaseName),
    /// An enabled-plus-position pair (`default.extra_*`).
    ExtraFile(ExtraFile),
    /// A boolean (`sync.skip_identical`, `update.check_on_start`).
    Bool(bool),
    /// An integer within the key's range (the five ranged keys).
    Int(i64),
    /// A closed-vocabulary string (`ui.language`: one of the shipped
    /// locales, at most 64 characters — D-531).
    Str(String),
    /// A list of strings (`scan.exclude_names`, `ui.tree_collapse`;
    /// at most 1,000 items of at most 256 characters — D-531).
    StrList(Vec<String>),
}

impl SettingValue {
    /// The value's kind, for the pairing check of [`set`].
    const fn kind(&self) -> ValueKind {
        match self {
            SettingValue::Scheme(_) => ValueKind::Scheme,
            SettingValue::BaseName(_) => ValueKind::BaseName,
            SettingValue::ExtraFile(_) => ValueKind::ExtraFile,
            SettingValue::Bool(_) => ValueKind::Boolean,
            SettingValue::Int(_) => ValueKind::Integer,
            SettingValue::Str(_) => ValueKind::Str,
            SettingValue::StrList(_) => ValueKind::StrList,
        }
    }

    /// Parses and validates a JSON value for `key` (§6.5 Type and
    /// Range columns). This is the single validation boundary: the
    /// read path, the write path and the future IPC layer all go
    /// through it, so a value is storable exactly when it is readable.
    ///
    /// Integers must be JSON integers within the key's inclusive
    /// range; enum members are case-sensitive strings matching the
    /// schema CHECK vocabularies; the extra-file shape is an object
    /// with exactly `enabled` (boolean) and `position`
    /// (`"start"`/`"end"`); the string lists are arrays whose every
    /// element is a string, within the stated size bounds (D-531: at
    /// most 1,000 items of at most 256 characters, empty lists and
    /// empty names included); `ui.language` is a shipped locale within
    /// the 64-character string bound — the size check runs first, so
    /// a long string reports the bound and a short non-member reports
    /// the vocabulary.
    ///
    /// # Errors
    ///
    /// Returns [`SettingsError::Type`] when the JSON value is not of
    /// the key's type, [`SettingsError::Range`] when an integer is
    /// outside the key's range or a string/list size is outside the
    /// key's bounds, [`SettingsError::Member`] when a string is not
    /// one of the key's allowed members, and [`SettingsError::Shape`]
    /// when the extra-file object does not have exactly the two
    /// required fields.
    pub fn from_json(key: SettingKey, json: &serde_json::Value) -> Result<Self, SettingsError> {
        match key {
            SettingKey::DefaultScheme => {
                let member = expect_string(json)?;
                Ok(SettingValue::Scheme(
                    // The single core parse (D-543); the store's
                    // Member refusal is class-only (T-660/D-634).
                    Scheme::try_from(member).map_err(|_| SettingsError::Member)?,
                ))
            }
            SettingKey::DefaultBaseName => {
                let member = expect_string(json)?;
                Ok(SettingValue::BaseName(
                    BaseName::try_from(member).map_err(|_| SettingsError::Member)?,
                ))
            }
            SettingKey::DefaultExtraLocal | SettingKey::DefaultExtraProject => {
                Ok(SettingValue::ExtraFile(extra_file_from_json(json)?))
            }
            SettingKey::BackupRetention => Ok(SettingValue::Int(integer_in_range(
                json,
                BACKUP_RETENTION_RANGE,
            )?)),
            SettingKey::SyncSkipIdentical | SettingKey::UpdateCheckOnStart => match json {
                serde_json::Value::Bool(flag) => Ok(SettingValue::Bool(*flag)),
                other => Err(type_error("boolean", other)),
            },
            SettingKey::ScanMaxDepth => Ok(SettingValue::Int(integer_in_range(
                json,
                SCAN_MAX_DEPTH_RANGE,
            )?)),
            SettingKey::ScanExcludeNames => Ok(SettingValue::StrList(string_list(json)?)),
            SettingKey::HistoryMaxRevisions => Ok(SettingValue::Int(integer_in_range(
                json,
                HISTORY_MAX_REVISIONS_RANGE,
            )?)),
            SettingKey::LogMaxEntries => Ok(SettingValue::Int(integer_in_range(
                json,
                LOG_MAX_ENTRIES_RANGE,
            )?)),
            SettingKey::LogMaxDays => Ok(SettingValue::Int(integer_in_range(
                json,
                LOG_MAX_DAYS_RANGE,
            )?)),
            SettingKey::UiLanguage => {
                // D-531: the size cap first, the shipped-locale
                // vocabulary second — both checks stay observable.
                let text = expect_string(json)?;
                if text.chars().count() > STR_MAX_CHARS {
                    return Err(size_out_of_bounds(text.chars().count(), STR_MAX_CHARS));
                }
                let Some(member) = UI_LANGUAGE_MEMBERS.iter().find(|kept| **kept == text) else {
                    return Err(SettingsError::Member);
                };
                Ok(SettingValue::Str((*member).to_owned()))
            }
            SettingKey::UiTreeCollapse => Ok(SettingValue::StrList(string_list(json)?)),
        }
    }

    /// The canonical JSON form of the value — what [`set`] stores in
    /// the `value` column. Compact when serialized: `"C"`, `10`,
    /// `{"enabled":true,"position":"end"}`,
    /// `["node_modules","vendor"]`.
    pub fn to_json(&self) -> serde_json::Value {
        match self {
            SettingValue::Scheme(scheme) => serde_json::Value::String(scheme.as_str().to_owned()),
            SettingValue::BaseName(name) => serde_json::Value::String(name.as_str().to_owned()),
            SettingValue::ExtraFile(extra) => serde_json::json!({
                "enabled": extra.enabled,
                "position": extra.position.as_str(),
            }),
            SettingValue::Bool(flag) => serde_json::Value::Bool(*flag),
            SettingValue::Int(number) => serde_json::Value::from(*number),
            SettingValue::Str(text) => serde_json::Value::String(text.clone()),
            SettingValue::StrList(items) => serde_json::Value::Array(
                items
                    .iter()
                    .map(|item| serde_json::Value::String(item.clone()))
                    .collect(),
            ),
        }
    }
}

/// Why a setting value failed validation or decoding.
#[derive(Debug)]
pub enum SettingsError {
    /// The value is not of the type the path requires: a wrong JSON
    /// type for a key (the parse path and [`set`]'s pairing check), or
    /// a wrong-kind key/value for a typed accessor (the single-key
    /// read path, D-537). Both funnel into this one variant so the
    /// consumers map one error.
    Type {
        /// The kind the path required — the key's §6.5 type for a
        /// parse or `set`, the accessor's kind for a single-key read
        /// (on a caller bug it is deliberately *not* what the key
        /// stores, D-537's reading 3).
        expected: &'static str,
        /// The kind the value carries — the JSON kind on the parse
        /// path, the §6.5 value kind on the accessor and `set` paths.
        found: &'static str,
    },
    /// A bounded quantity outside its inclusive bounds: an integer
    /// outside the key's §6.5 "Range" column, a string longer than the
    /// key's size bound, or a string list with more items than the
    /// key's count bound (D-531). `value` is the rejected QUANTITY —
    /// the integer, the character count, or the item count — never
    /// the text itself (rule 8), and `min`/`max` are the bound's
    /// inclusive lower and upper edges (0..=MAX for the size bounds).
    /// `value` is wide (i128) because a JSON integer can exceed i64
    /// while still being stored exactly (serde_json keeps up to u64;
    /// anything larger is held as a float and therefore reported as a
    /// type error instead).
    Range {
        /// The rejected quantity (an integer, a length, or a count).
        value: i128,
        /// The range's inclusive lower bound.
        min: i64,
        /// The range's inclusive upper bound.
        max: i64,
    },
    /// A string that is not one of the key's allowed members (scheme,
    /// base name, extra-file position, `ui.language` locale). The
    /// rejected string is not carried: the class-only refusal is the
    /// diagnostic (T-660/D-634).
    Member,
    /// The extra-file object does not have exactly the fields
    /// `enabled` and `position`: a required field is missing or
    /// unknown fields are present. The closed problem names only
    /// schema words and a count, never caller field names
    /// (T-660/D-634).
    Shape {
        /// Which closed shape class the object violates.
        problem: ShapeProblem,
    },
    /// The stored text is not valid JSON at all. The error keeps the
    /// serde error for its source chain, but the Display renders only
    /// its failure class and one-based position — never serde's own
    /// message, which can echo stored text (rule 8, SEC-008;
    /// T-744/D-671).
    Json(serde_json::Error),
}

impl fmt::Display for SettingsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SettingsError::Type { expected, found } => {
                write!(f, "expected {expected}, found {found}")
            }
            SettingsError::Range { value, min, max } => {
                write!(f, "{value} is outside the range {min}..={max}")
            }
            SettingsError::Member => write!(f, "the value is outside the allowed set"),
            SettingsError::Shape { problem } => write!(f, "malformed object: {problem}"),
            SettingsError::Json(err) => write!(f, "invalid JSON ({})", JsonFailure { error: err }),
        }
    }
}

impl std::error::Error for SettingsError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            SettingsError::Json(err) => Some(err),
            _ => None,
        }
    }
}

/// The closed class of an extra-file object shape refusal
/// ([`SettingsError::Shape`]): the names it renders are the two
/// schema words the pair requires, and an unknown-field refusal
/// carries only the count — never the caller's field names (rule 8,
/// T-660/D-634). The Display is byte-identical to the frontend
/// `mappers.ts` class-only vocabulary (T-515/D-452).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShapeProblem {
    /// The required `enabled` field is absent.
    MissingEnabled,
    /// The required `position` field is absent.
    MissingPosition,
    /// One or more fields other than `enabled`/`position` are present.
    UnknownFields {
        /// How many unknown fields the object carries.
        count: usize,
    },
}

impl fmt::Display for ShapeProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ShapeProblem::MissingEnabled => write!(f, "missing field \"enabled\""),
            ShapeProblem::MissingPosition => write!(f, "missing field \"position\""),
            ShapeProblem::UnknownFields { count } => write!(f, "{count} unknown field(s)"),
        }
    }
}

/// The JSON kind of a value, for [`SettingsError::Type`] messages.
/// Numbers split into exactly-stored integers and floating-point
/// values, so a fractional input reads "expected integer, found
/// floating-point number" instead of contradicting itself.
fn json_kind(json: &serde_json::Value) -> &'static str {
    match json {
        serde_json::Value::Null => "null",
        serde_json::Value::Bool(_) => "boolean",
        serde_json::Value::Number(number) if number.is_i64() || number.is_u64() => "integer",
        serde_json::Value::Number(_) => "floating-point number",
        serde_json::Value::String(_) => "string",
        serde_json::Value::Array(_) => "array",
        serde_json::Value::Object(_) => "object",
    }
}

/// Builds the type-mismatch error for `json`.
fn type_error(expected: &'static str, json: &serde_json::Value) -> SettingsError {
    SettingsError::Type {
        expected,
        found: json_kind(json),
    }
}

/// Extracts a JSON string, rejecting other kinds.
fn expect_string(json: &serde_json::Value) -> Result<&str, SettingsError> {
    match json {
        serde_json::Value::String(text) => Ok(text),
        other => Err(type_error("string", other)),
    }
}

/// Extracts a JSON integer within `range` (inclusive bounds), so that
/// out-of-range integers are distinguishable from non-integers.
fn integer_in_range(json: &serde_json::Value, range: (i64, i64)) -> Result<i64, SettingsError> {
    let serde_json::Value::Number(number) = json else {
        return Err(type_error("integer", json));
    };
    let Some(value) = number.as_i128() else {
        // Fractional, or an integer beyond u64 precision (which
        // serde_json already holds as a float): not an integer.
        return Err(type_error("integer", json));
    };
    let (min, max) = range;
    if (i128::from(min)..=i128::from(max)).contains(&value) {
        Ok(i64::try_from(value).expect("the range check bounds the value within i64"))
    } else {
        Err(SettingsError::Range { value, min, max })
    }
}

/// Extracts an array in which every element is a string, within the
/// stated size bounds (D-531): at most [`STR_LIST_MAX_ITEMS`] items,
/// each at most [`STR_LIST_ITEM_MAX_CHARS`] characters. An over-count
/// list reports the count; an over-length element reports its
/// character count — numbers on the error, never the text (rule 8).
fn string_list(json: &serde_json::Value) -> Result<Vec<String>, SettingsError> {
    let serde_json::Value::Array(items) = json else {
        return Err(type_error("array of strings", json));
    };
    if items.len() > STR_LIST_MAX_ITEMS {
        return Err(size_out_of_bounds(items.len(), STR_LIST_MAX_ITEMS));
    }
    let mut names = Vec::with_capacity(items.len());
    for item in items {
        let serde_json::Value::String(name) = item else {
            return Err(type_error("string array element", item));
        };
        let chars = name.chars().count();
        if chars > STR_LIST_ITEM_MAX_CHARS {
            return Err(size_out_of_bounds(chars, STR_LIST_ITEM_MAX_CHARS));
        }
        names.push(name.clone());
    }
    Ok(names)
}

/// The size-bound refusal (D-531): the rejected quantity and its
/// bound, as the shared `Range` carrier — the number travels, the
/// text does not.
fn size_out_of_bounds(found: usize, max: usize) -> SettingsError {
    SettingsError::Range {
        value: i128::from(found as u64),
        min: 0,
        max: i64::try_from(max).expect("the stated bounds fit i64"),
    }
}

/// Parses the `default.extra_*` object: exactly `enabled` (boolean)
/// and `position` (`"start"`/`"end"`), no other fields.
fn extra_file_from_json(json: &serde_json::Value) -> Result<ExtraFile, SettingsError> {
    let serde_json::Value::Object(fields) = json else {
        return Err(type_error("object with \"enabled\" and \"position\"", json));
    };
    let enabled = match fields.get("enabled") {
        Some(serde_json::Value::Bool(enabled)) => *enabled,
        Some(other) => return Err(type_error("boolean", other)),
        None => {
            return Err(SettingsError::Shape {
                problem: ShapeProblem::MissingEnabled,
            });
        }
    };
    let position = match fields.get("position") {
        Some(serde_json::Value::String(member)) => {
            // The single core parse (D-543); the store's Member
            // refusal is class-only (T-660/D-634).
            Position::try_from(member.as_str()).map_err(|_| SettingsError::Member)?
        }
        Some(other) => return Err(type_error("string (\"start\" or \"end\")", other)),
        None => {
            return Err(SettingsError::Shape {
                problem: ShapeProblem::MissingPosition,
            });
        }
    };
    let unknown_count = fields
        .keys()
        .filter(|name| *name != "enabled" && *name != "position")
        .count();
    if unknown_count > 0 {
        return Err(SettingsError::Shape {
            problem: ShapeProblem::UnknownFields {
                count: unknown_count,
            },
        });
    }
    Ok(ExtraFile { enabled, position })
}

/// Wraps a [`SettingsError`] with the key it belongs to.
fn invalid(key: SettingKey, source: SettingsError) -> StorageError {
    StorageError::Settings {
        key: key.as_str().to_owned(),
        source,
    }
}

/// Parses and validates a stored `value` cell for `key`.
fn parse_stored(key: SettingKey, text: &str) -> Result<SettingValue, StorageError> {
    let json = serde_json::from_str(text).map_err(|err| invalid(key, SettingsError::Json(err)))?;
    SettingValue::from_json(key, &json).map_err(|source| invalid(key, source))
}

/// Reads one setting, applying its §6.5 default when no row exists —
/// the single read path the typed accessors share.
fn read_one(conn: &Connection, key: SettingKey) -> Result<SettingValue, StorageError> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [key.as_str()],
            |row| row.get(0),
        )
        .optional()?;
    match stored {
        Some(text) => parse_stored(key, &text),
        None => Ok(key.default_value()),
    }
}

/// Reads an integer setting — the five ranged keys' kind (§6.5
/// "Type": integer), the value already inside the key's range (the
/// parse validates it).
///
/// The typed single-key read of the settings repository: the key→kind
/// pairing rule is the store's own, so the accessor refuses a value of
/// another variant with the one typed [`SettingsError::Type`] and the
/// caller maps one store error (D-537; audit part-6 P2-3) — no hand
/// downcast, no "unreachable" arm at the consumer. A missing row
/// answers the §6.5 default.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::Int`] — a corrupt stored cell and a caller bug
/// (this accessor on a non-integer key) surface identically — or any
/// other parse failure of the corrupt-cells policy, and
/// [`StorageError::Sql`] when the query fails.
pub fn get_int(conn: &Connection, key: SettingKey) -> Result<i64, StorageError> {
    match read_one(conn, key)? {
        SettingValue::Int(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::Integer.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads a boolean setting — the two switches' kind (§6.5 "Type":
/// boolean). The pairing refusal story is [`get_int`]'s.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::Bool`], any other parse failure of the
/// corrupt-cells policy, and [`StorageError::Sql`] when the query
/// fails.
pub fn get_bool(conn: &Connection, key: SettingKey) -> Result<bool, StorageError> {
    match read_one(conn, key)? {
        SettingValue::Bool(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::Boolean.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads a string-list setting — the two bounded lists' kind (§6.5
/// "Type": string list, D-531's stated bounds). The pairing refusal
/// story is [`get_int`]'s.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::StrList`], any other parse failure of the
/// corrupt-cells policy, and [`StorageError::Sql`] when the query
/// fails.
pub fn get_str_list(conn: &Connection, key: SettingKey) -> Result<Vec<String>, StorageError> {
    match read_one(conn, key)? {
        SettingValue::StrList(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::StrList.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads a scheme setting (§6.5 `default.scheme`, one of A/B/C). The
/// pairing refusal story is [`get_int`]'s.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::Scheme`], any other parse failure of the
/// corrupt-cells policy, and [`StorageError::Sql`] when the query
/// fails.
pub fn get_scheme(conn: &Connection, key: SettingKey) -> Result<Scheme, StorageError> {
    match read_one(conn, key)? {
        SettingValue::Scheme(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::Scheme.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads a base-name setting (§6.5 `default.base_name`). The pairing
/// refusal story is [`get_int`]'s.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::BaseName`], any other parse failure of the
/// corrupt-cells policy, and [`StorageError::Sql`] when the query
/// fails.
pub fn get_base_name(conn: &Connection, key: SettingKey) -> Result<BaseName, StorageError> {
    match read_one(conn, key)? {
        SettingValue::BaseName(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::BaseName.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads an extra-file setting (§6.5 `default.extra_*`). The pairing
/// refusal story is [`get_int`]'s.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] whose source is the one typed
/// [`SettingsError::Type`] when the value's variant is not
/// [`SettingValue::ExtraFile`], any other parse failure of the
/// corrupt-cells policy, and [`StorageError::Sql`] when the query
/// fails.
pub fn get_extra_file(conn: &Connection, key: SettingKey) -> Result<ExtraFile, StorageError> {
    match read_one(conn, key)? {
        SettingValue::ExtraFile(value) => Ok(value),
        found => Err(invalid(
            key,
            SettingsError::Type {
                expected: ValueKind::ExtraFile.as_str(),
                found: found.kind().as_str(),
            },
        )),
    }
}

/// Reads every §6.5 setting with defaults applied, in table order.
///
/// Rows with keys outside [`SettingKey::ALL`] are ignored (a newer app
/// version may have written them); every known key is present in the
/// result.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] when any stored value of a known
/// key is invalid, and [`StorageError::Sql`] when the query fails.
pub fn get_all(conn: &Connection) -> Result<Vec<(SettingKey, SettingValue)>, StorageError> {
    let mut statement = conn.prepare("SELECT key, value FROM settings")?;
    let stored: HashMap<String, String> = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<_, _>>()?;
    SettingKey::ALL
        .iter()
        .map(|&key| match stored.get(key.as_str()) {
            Some(text) => parse_stored(key, text).map(|value| (key, value)),
            None => Ok((key, key.default_value())),
        })
        .collect()
}

/// Validates and stores one setting (an upsert of the single row).
///
/// Two checks run before the write. First, the value's variant must
/// belong to the key (`SettingValue::kind` versus the key's §6.5
/// type): a Rust caller mistake like pairing [`SettingValue::Scheme`]
/// with `ui.language` is rejected instead of silently coercing through
/// the JSON form. Second, the value's canonical JSON is re-parsed
/// through [`SettingValue::from_json`] — the same parse the read path
/// and the future IPC layer use — so a value is storable exactly when
/// it is readable. The write is one statement inside the caller's
/// transaction; `updated_at` is stamped with the DB-002 UTC format.
///
/// # Errors
///
/// Returns [`StorageError::Settings`] when the value does not fit the
/// key's type or range (the row is left untouched — both checks run
/// before the write), and [`StorageError::Sql`] when the statement
/// fails.
pub fn set(conn: &Connection, key: SettingKey, value: SettingValue) -> Result<(), StorageError> {
    if value.kind() != key.value_kind() {
        return Err(invalid(
            key,
            SettingsError::Type {
                expected: key.value_kind().as_str(),
                found: value.kind().as_str(),
            },
        ));
    }
    let json = value.to_json();
    SettingValue::from_json(key, &json).map_err(|source| invalid(key, source))?;
    let text = serde_json::to_string(&json).expect("a serde_json::Value always serializes");
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (key) DO UPDATE SET
             value = excluded.value,
             updated_at = excluded.updated_at",
        rusqlite::params![key.as_str(), text, now_utc()],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The §6.5 key literals, in table order.
    const SPEC_KEYS: [&str; 14] = [
        "default.scheme",
        "default.base_name",
        "default.extra_local",
        "default.extra_project",
        "backup.retention",
        "sync.skip_identical",
        "scan.max_depth",
        "scan.exclude_names",
        "history.max_revisions",
        "log.max_entries",
        "log.max_days",
        "ui.language",
        "ui.tree_collapse",
        "update.check_on_start",
    ];

    /// Asserts `json` parses for `key` and returns the value
    /// (`SettingsError` carries a `serde_json::Error` and cannot be
    /// compared wholesale, so failures render through the panic).
    fn parsed(key: SettingKey, json: &serde_json::Value) -> SettingValue {
        SettingValue::from_json(key, json)
            .unwrap_or_else(|err| panic!("{}: {json} should parse, got {err}", key.as_str()))
    }

    #[test]
    fn keys_round_trip_the_spec_literals() {
        assert_eq!(SettingKey::ALL.len(), SPEC_KEYS.len());
        for (key, literal) in SettingKey::ALL.iter().zip(SPEC_KEYS) {
            assert_eq!(key.as_str(), literal);
            assert_eq!(SettingKey::from_key(literal), Some(*key));
        }
        for unknown in [
            "",
            "default",
            "default.extra",
            "default.extra_local.enabled",
            "backup.retention ",
            "UI.language",
        ] {
            assert_eq!(
                SettingKey::from_key(unknown),
                None,
                "{unknown:?} must not parse as a setting key"
            );
        }
    }

    #[test]
    fn every_keys_default_value_has_the_keys_kind() {
        // Cross-checks the two kind tables through the defaults: a
        // mismatch would make `set` reject the key's own default.
        for key in SettingKey::ALL {
            assert_eq!(
                key.default_value().kind(),
                key.value_kind(),
                "{}",
                key.as_str()
            );
        }
    }

    #[test]
    fn defaults_are_the_spec_6_5_values() {
        // Expected values hardcoded from the spec §6.5 table — an
        // oracle independent of the production constants.
        for key in SettingKey::ALL {
            let expected = match key {
                SettingKey::DefaultScheme => SettingValue::Scheme(Scheme::A),
                SettingKey::DefaultBaseName => SettingValue::BaseName(BaseName::AgentsMd),
                SettingKey::DefaultExtraLocal | SettingKey::DefaultExtraProject => {
                    SettingValue::ExtraFile(ExtraFile {
                        enabled: false,
                        position: Position::End,
                    })
                }
                SettingKey::BackupRetention => SettingValue::Int(10),
                SettingKey::SyncSkipIdentical => SettingValue::Bool(true),
                SettingKey::ScanMaxDepth => SettingValue::Int(6),
                SettingKey::ScanExcludeNames => SettingValue::StrList(
                    [
                        "node_modules",
                        "vendor",
                        ".git",
                        "dist",
                        "build",
                        "target",
                        ".venv",
                    ]
                    .iter()
                    .map(|name| (*name).to_owned())
                    .collect(),
                ),
                SettingKey::HistoryMaxRevisions => SettingValue::Int(200),
                SettingKey::LogMaxEntries => SettingValue::Int(10000),
                SettingKey::LogMaxDays => SettingValue::Int(180),
                SettingKey::UiLanguage => SettingValue::Str("en".to_owned()),
                SettingKey::UiTreeCollapse => SettingValue::StrList(Vec::new()),
                SettingKey::UpdateCheckOnStart => SettingValue::Bool(true),
            };
            assert_eq!(key.default_value(), expected, "default of {}", key.as_str());
        }
    }

    #[test]
    fn canonical_json_forms_round_trip_through_from_json() {
        let cases: Vec<(SettingKey, SettingValue, serde_json::Value)> = vec![
            (
                SettingKey::DefaultScheme,
                SettingValue::Scheme(Scheme::C),
                serde_json::json!("C"),
            ),
            (
                SettingKey::DefaultBaseName,
                SettingValue::BaseName(BaseName::ClaudeMd),
                serde_json::json!("CLAUDE.md"),
            ),
            (
                SettingKey::DefaultExtraLocal,
                SettingValue::ExtraFile(ExtraFile {
                    enabled: true,
                    position: Position::Start,
                }),
                serde_json::json!({"enabled": true, "position": "start"}),
            ),
            (
                SettingKey::BackupRetention,
                SettingValue::Int(200),
                serde_json::json!(200),
            ),
            (
                SettingKey::SyncSkipIdentical,
                SettingValue::Bool(false),
                serde_json::json!(false),
            ),
            (
                SettingKey::ScanMaxDepth,
                SettingValue::Int(1),
                serde_json::json!(1),
            ),
            (
                SettingKey::ScanExcludeNames,
                SettingValue::StrList(vec![".cache".to_owned(), "tmp".to_owned()]),
                serde_json::json!([".cache", "tmp"]),
            ),
            (
                SettingKey::HistoryMaxRevisions,
                SettingValue::Int(1000),
                serde_json::json!(1000),
            ),
            (
                SettingKey::LogMaxEntries,
                SettingValue::Int(100000),
                serde_json::json!(100000),
            ),
            (
                SettingKey::LogMaxDays,
                SettingValue::Int(3650),
                serde_json::json!(3650),
            ),
            (
                SettingKey::UiLanguage,
                SettingValue::Str("en".to_owned()),
                serde_json::json!("en"),
            ),
            (
                SettingKey::UiTreeCollapse,
                SettingValue::StrList(vec!["General".to_owned(), "Advanced".to_owned()]),
                serde_json::json!(["General", "Advanced"]),
            ),
            (
                SettingKey::UpdateCheckOnStart,
                SettingValue::Bool(false),
                serde_json::json!(false),
            ),
        ];
        assert_eq!(cases.len(), SettingKey::ALL.len() - 1); // extra_project shares its shape

        for (key, value, json) in cases {
            assert_eq!(value.to_json(), json, "to_json of {}", key.as_str());
            assert_eq!(parsed(key, &json), value, "from_json of {}", key.as_str());
        }
    }

    #[test]
    fn integer_ranges_accept_their_bounds_and_reject_one_past() {
        // Bounds hardcoded from the spec §6.5 table — an oracle
        // independent of the production range constants, so a mutated
        // constant fails here.
        let ranges: [(SettingKey, (i64, i64)); 5] = [
            (SettingKey::BackupRetention, (1, 200)),
            (SettingKey::ScanMaxDepth, (1, 20)),
            (SettingKey::HistoryMaxRevisions, (10, 1000)),
            (SettingKey::LogMaxEntries, (1000, 100000)),
            (SettingKey::LogMaxDays, (7, 3650)),
        ];
        for (key, (min, max)) in ranges {
            for bound in [min, max] {
                assert_eq!(
                    parsed(key, &serde_json::json!(bound)),
                    SettingValue::Int(bound),
                    "{}: {bound} is inside the range",
                    key.as_str()
                );
            }
            for rejected in [min - 1, max + 1] {
                match SettingValue::from_json(key, &serde_json::json!(rejected)) {
                    Err(SettingsError::Range {
                        value,
                        min: lo,
                        max: hi,
                    }) => {
                        assert_eq!(value, i128::from(rejected));
                        assert_eq!((lo, hi), (min, max));
                    }
                    other => panic!(
                        "{}: {rejected} must be rejected as out of range, got {other:?}",
                        key.as_str()
                    ),
                }
            }
        }
    }

    #[test]
    fn non_integers_are_type_errors_not_range_errors() {
        for (key, json, found_kind) in [
            (
                SettingKey::BackupRetention,
                serde_json::json!(1.5),
                "floating-point number",
            ),
            (
                SettingKey::BackupRetention,
                serde_json::json!(10.0),
                "floating-point number",
            ),
            (SettingKey::ScanMaxDepth, serde_json::json!("6"), "string"),
            (SettingKey::ScanMaxDepth, serde_json::json!(true), "boolean"),
        ] {
            match SettingValue::from_json(key, &json) {
                Err(SettingsError::Type { expected, found }) => {
                    assert_eq!(expected, "integer");
                    assert_eq!(found, found_kind, "{key:?} {json}");
                }
                other => panic!("{key:?} {json}: expected a type error, got {other:?}"),
            }
        }
    }

    #[test]
    fn integers_beyond_i64_still_report_their_range() {
        // serde_json keeps u64 exactly; a retention of ~10^19 is out
        // of range, not "not an integer".
        let huge = serde_json::json!(9_999_999_999_999_999_999u64);
        match SettingValue::from_json(SettingKey::BackupRetention, &huge) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 9_999_999_999_999_999_999i128);
                assert_eq!((min, max), (1, 200));
            }
            other => panic!("expected a range error, got {other:?}"),
        }
    }

    #[test]
    fn every_key_rejects_null_and_wrong_shapes() {
        for key in SettingKey::ALL {
            let err = SettingValue::from_json(key, &serde_json::Value::Null)
                .expect_err("null is never a setting value");
            assert!(
                matches!(err, SettingsError::Type { .. }),
                "{}: {err:?}",
                key.as_str()
            );
        }
        let mismatched: [(SettingKey, serde_json::Value, &str); 7] = [
            (SettingKey::DefaultScheme, serde_json::json!(true), "string"),
            (SettingKey::DefaultBaseName, serde_json::json!(1), "string"),
            (
                SettingKey::DefaultExtraLocal,
                serde_json::json!("end"),
                "object with \"enabled\" and \"position\"",
            ),
            (
                SettingKey::BackupRetention,
                serde_json::json!({}),
                "integer",
            ),
            (
                SettingKey::SyncSkipIdentical,
                serde_json::json!("true"),
                "boolean",
            ),
            (
                SettingKey::ScanExcludeNames,
                serde_json::json!("node_modules"),
                "array of strings",
            ),
            (SettingKey::UiLanguage, serde_json::json!(5), "string"),
        ];
        for (key, json, expected) in mismatched {
            match SettingValue::from_json(key, &json) {
                Err(SettingsError::Type { expected: want, .. }) => {
                    assert_eq!(want, expected, "{}", key.as_str());
                }
                other => panic!("{key:?} {json}: expected a type error, got {other:?}"),
            }
        }
    }

    #[test]
    fn string_lists_require_every_element_to_be_a_string() {
        match SettingValue::from_json(
            SettingKey::ScanExcludeNames,
            &serde_json::json!(["node_modules", 7]),
        ) {
            Err(SettingsError::Type { expected, .. }) => {
                assert_eq!(expected, "string array element");
            }
            other => panic!("expected a type error, got {other:?}"),
        }
        // §6.5 pins no content rules: an empty list is valid.
        assert_eq!(
            parsed(SettingKey::ScanExcludeNames, &serde_json::json!([])),
            SettingValue::StrList(Vec::new())
        );
    }

    /// Builds a JSON array of `count` string items, each `chars`
    /// characters long, with the item's index spelled at the tail.
    fn json_list(count: usize, chars: usize) -> serde_json::Value {
        serde_json::Value::Array(
            (0..count)
                .map(|at| {
                    let tail = format!("{at:06}");
                    serde_json::Value::String("x".repeat(chars.saturating_sub(tail.len())) + &tail)
                })
                .collect(),
        )
    }

    #[test]
    fn string_lists_accept_the_cap_boundary_and_reject_one_past() {
        // The stated bounds (D-531): 1,000 items, 256 characters per
        // item — hardcoded here, an oracle independent of the
        // production constants, so a mutated cap fails this test.
        let at_limit = json_list(1_000, 16);
        let expected: Vec<String> = match &at_limit {
            serde_json::Value::Array(items) => items
                .iter()
                .map(|item| item.as_str().expect("built strings").to_owned())
                .collect(),
            other => panic!("the helper must build an array, got {other:?}"),
        };
        assert_eq!(
            parsed(SettingKey::ScanExcludeNames, &at_limit),
            SettingValue::StrList(expected),
            "1,000 items is inside the cap"
        );
        match SettingValue::from_json(SettingKey::ScanExcludeNames, &json_list(1_001, 16)) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 1_001);
                assert_eq!((min, max), (0, 1_000));
            }
            other => panic!("1,001 items must be a range error, got {other:?}"),
        }
        // The second string-list key rides the same bounds.
        match SettingValue::from_json(SettingKey::UiTreeCollapse, &json_list(1_001, 16)) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 1_001);
                assert_eq!((min, max), (0, 1_000));
            }
            other => panic!("1,001 collapse tokens must be a range error, got {other:?}"),
        }
        // Per-item length: 256 characters parses, 257 is a range
        // error naming the size, never the text. The multibyte pair
        // pins the UNIT of the count — characters (`chars().count()`),
        // not bytes: "é" is 2 bytes, so a byte-counting implementation
        // refuses the at-limit name and reports 514 for the over-limit
        // one, and both wrong answers redden here.
        assert_eq!(
            parsed(SettingKey::ScanExcludeNames, &json_list(2, 256)),
            SettingValue::StrList(match json_list(2, 256) {
                serde_json::Value::Array(items) => items
                    .iter()
                    .map(|item| item.as_str().expect("built strings").to_owned())
                    .collect(),
                other => panic!("the helper must build an array, got {other:?}"),
            }),
            "256 characters per item is inside the cap"
        );
        match SettingValue::from_json(SettingKey::ScanExcludeNames, &json_list(1, 257)) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 257);
                assert_eq!((min, max), (0, 256));
            }
            other => panic!("a 257-character item must be a range error, got {other:?}"),
        }
        let two_byte = "é";
        let at_limit_two_byte = two_byte.repeat(256);
        assert_eq!(
            parsed(
                SettingKey::ScanExcludeNames,
                &serde_json::json!([at_limit_two_byte]),
            ),
            SettingValue::StrList(vec![two_byte.repeat(256)]),
            "256 two-byte characters (512 bytes) is inside the character cap"
        );
        match SettingValue::from_json(
            SettingKey::ScanExcludeNames,
            &serde_json::json!([two_byte.repeat(257)]),
        ) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 257, "the count is characters, not bytes");
                assert_eq!((min, max), (0, 256));
            }
            other => panic!("a 257-character item must be a range error, got {other:?}"),
        }
    }

    #[test]
    fn ui_language_is_the_shipped_locale_within_a_size_cap() {
        // D-531: the member set is the locales the interface ships —
        // `{"en"}` (src/i18n: `AppLocale = 'en'`, one catalog); any
        // other string is dead text the UI can never apply. The size
        // cap runs FIRST, so both checks stay observable: a
        // 65-character string reports the cap (Range), a short
        // non-member reports the vocabulary (Member) — the Member
        // refusal is class-only (no user text carried).
        assert_eq!(
            parsed(SettingKey::UiLanguage, &serde_json::json!("en")),
            SettingValue::Str("en".to_owned())
        );
        for rejected in ["ru", "cs", "", "EN"] {
            match SettingValue::from_json(SettingKey::UiLanguage, &serde_json::json!(rejected)) {
                Err(SettingsError::Member) => {}
                other => panic!("{rejected:?} must be a member error, got {other:?}"),
            }
        }
        match SettingValue::from_json(SettingKey::UiLanguage, &serde_json::json!("x".repeat(64))) {
            Err(SettingsError::Member) => {}
            other => panic!(
                "a 64-character string is inside the cap, so it must reach \
                            the member check, got {other:?}"
            ),
        }
        match SettingValue::from_json(SettingKey::UiLanguage, &serde_json::json!("x".repeat(65))) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 65);
                assert_eq!((min, max), (0, 64));
            }
            other => panic!("a 65-character string must be a range error, got {other:?}"),
        }
        // The multibyte pair pins the cap's UNIT — characters, not
        // bytes ("я" is 2 bytes): a byte-counting implementation
        // refuses the at-limit 64 as 128 and reports 130 for the
        // 65-character over-limit string, and both wrong answers
        // redden here.
        match SettingValue::from_json(SettingKey::UiLanguage, &serde_json::json!("я".repeat(64))) {
            Err(SettingsError::Member) => {}
            other => panic!(
                "a 64-character two-byte string is inside the cap, so it \
                 must reach the member check, got {other:?}"
            ),
        }
        match SettingValue::from_json(SettingKey::UiLanguage, &serde_json::json!("я".repeat(65))) {
            Err(SettingsError::Range { value, min, max }) => {
                assert_eq!(value, 65, "the count is characters, not bytes");
                assert_eq!((min, max), (0, 64));
            }
            other => panic!("a 65-character string must be a range error, got {other:?}"),
        }
    }

    #[test]
    fn enum_members_are_case_sensitive_and_closed() {
        for (key, json) in [
            (SettingKey::DefaultScheme, serde_json::json!("D")),
            (SettingKey::DefaultScheme, serde_json::json!("a")),
            (SettingKey::DefaultBaseName, serde_json::json!("agents.md")),
            (SettingKey::DefaultBaseName, serde_json::json!("AGENTS.MD")),
            (SettingKey::DefaultBaseName, serde_json::json!("README.md")),
        ] {
            match SettingValue::from_json(key, &json) {
                Err(SettingsError::Member) => {}
                other => panic!("{key:?} {json}: expected a member error, got {other:?}"),
            }
        }
        assert_eq!(
            SettingsError::Member.to_string(),
            "the value is outside the allowed set"
        );
    }

    /// The `Json` arm's line names only the serde failure class and
    /// its position — never serde's message, which for data errors
    /// echoes the refused input text (rule 8, SEC-008; T-744/D-671).
    #[test]
    fn json_error_display_names_class_and_position_only() {
        // A syntax error on line 2 of a document carrying a hostile
        // marker: the marker is input text and must not be echoed.
        let syntax_err = serde_json::from_str::<serde_json::Value>("{\n  \"LEAK-MARKER\": @\n}")
            .expect_err("a broken JSON document must not parse");
        assert_eq!(syntax_err.classify(), serde_json::error::Category::Syntax);
        let syntax = SettingsError::Json(syntax_err).to_string();
        assert_eq!(syntax, "invalid JSON (syntax error at line 2 column 18)");
        assert!(
            !syntax.contains("LEAK-MARKER"),
            "the input fragment must not be interpolated (SEC-008), got {syntax:?}"
        );

        // A data error whose serde message echoes the rejected string:
        // the oracle proves serde leaks it, and the Display does not.
        let data_err =
            serde_json::from_str::<u32>("\"LEAK-MARKER\"").expect_err("a string is not a u32");
        assert_eq!(data_err.classify(), serde_json::error::Category::Data);
        assert!(
            data_err.to_string().contains("LEAK-MARKER"),
            "precondition: serde's own message echoes the input"
        );
        let data = SettingsError::Json(data_err).to_string();
        assert_eq!(data, "invalid JSON (data error at line 1 column 13)");
        assert!(
            !data.contains("LEAK-MARKER"),
            "the input fragment must not be interpolated (SEC-008), got {data:?}"
        );

        // The store's error-message convention: lowercase start, no
        // trailing sentence punctuation (SEC-008 form).
        for line in [&syntax, &data] {
            let first = line.chars().next().expect("a diagnostic is non-empty");
            assert!(
                first.is_ascii_lowercase(),
                "a diagnostic line starts lowercase, got {line:?}"
            );
            assert!(
                !line.ends_with('.') && !line.ends_with('!') && !line.ends_with('?'),
                "a diagnostic line carries no trailing punctuation, got {line:?}"
            );
        }
    }

    #[test]
    fn extra_file_objects_need_exactly_enabled_and_position() {
        let key = SettingKey::DefaultExtraLocal;
        let malformed: [(serde_json::Value, ShapeProblem, &str); 3] = [
            (
                serde_json::json!({}),
                ShapeProblem::MissingEnabled,
                "malformed object: missing field \"enabled\"",
            ),
            (
                serde_json::json!({"enabled": true}),
                ShapeProblem::MissingPosition,
                "malformed object: missing field \"position\"",
            ),
            (
                serde_json::json!({"enabled": true, "position": "end", "note": 1, "x": 2}),
                ShapeProblem::UnknownFields { count: 2 },
                "malformed object: 2 unknown field(s)",
            ),
        ];
        for (json, expected_problem, expected_line) in malformed {
            match SettingValue::from_json(key, &json) {
                Err(SettingsError::Shape { problem }) => {
                    assert_eq!(problem, expected_problem);
                    let err = SettingsError::Shape { problem };
                    assert_eq!(err.to_string(), expected_line);
                    assert!(
                        !err.to_string().contains("note") && !err.to_string().contains("\"x\""),
                        "caller field names must not be interpolated"
                    );
                }
                other => panic!("{json}: expected a shape error, got {other:?}"),
            }
        }
        for (json, expected) in [
            (
                serde_json::json!({"position": "end"}),
                "missing field \"enabled\"",
            ),
            (
                serde_json::json!({"enabled": true, "position": 3}),
                "expected string",
            ),
            (
                serde_json::json!({"enabled": "yes", "position": "end"}),
                "expected boolean",
            ),
        ] {
            let err = SettingValue::from_json(key, &json)
                .expect_err("a malformed extra-file object must be rejected");
            assert!(
                err.to_string().contains(expected),
                "error {err} should contain {expected:?}"
            );
        }
        // The position member itself stays a closed vocabulary.
        match SettingValue::from_json(
            key,
            &serde_json::json!({"enabled": true, "position": "End"}),
        ) {
            Err(SettingsError::Member) => {}
            other => panic!("expected a member error, got {other:?}"),
        }
    }
}
