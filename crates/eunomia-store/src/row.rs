// The SQLite stack works through safe `rusqlite` — see lib.rs for
// the crate's unsafe-free guarantee (D-555).

//! The shared row-mapping plumbing of the repository modules
//! (DECISIONS.md D-616, the 2026-12-10 audit's part-3 P3).
//!
//! Every repository module keeps its own raw-row struct (the cells
//! exactly as rusqlite read them) and its own fallible decode into
//! the typed model — the vocabulary is per-module, and the D-039
//! corrupt-cells policy names each module's own error. What was
//! cloned per module — and therefore lives here, once — is the
//! mapping *shape*:
//!
//! * [`FromRow`] reads one raw row (`from_row`, in the fixed column
//!   order the statement's SELECT or RETURNING list spells — each
//!   module's `*_COLUMNS` const) and decodes it (`decode`, the
//!   fallible half);
//! * [`collect_rows`] runs that over a row-list statement (the fused
//!   `query_map → map_err(Sql) → decode` chain);
//! * [`optional_row`] runs it over a single-row statement (the
//!   `query_row → optional() → map → transpose` chain, which the
//!   hand-rolled `QueryReturnedNoRows → Ok(None)` match blocks
//!   spelled per module);
//! * [`MemberPayload`] is the same consolidation on the error side:
//!   the byte-identical class-only `Member` Display line the six
//!   shared repository error enums render, in one place (reshaped
//!   class-only by T-660/D-634);
//! * [`JsonFailure`] is the shared class-and-position suffix the two
//!   `Json(serde_json::Error)` arms render instead of serde's own
//!   message, which can echo stored text (T-744/D-671).

use std::fmt;

use rusqlite::Connection;
use rusqlite::OptionalExtension;

/// One repository row: the infallible raw-cell read plus the
/// fallible decode into the typed model.
///
/// `query_map` closures must stay infallible (rusqlite maps a
/// panicking closure to a `rusqlite::Error`), so the vocabulary
/// decoding always ran in a second, fallible step over collected raw
/// rows — this trait is that two-step pattern, shared (the
/// `ProjectRow`/`LogRow` shape every module used to re-spell).
pub(crate) trait FromRow: Sized {
    /// The typed model the raw row decodes into.
    type Model;
    /// The module's typed error; a rusqlite failure lifts into it
    /// through its `From` impl so the mapping chains compose with `?`
    /// (every repository error enum has one).
    type Error: From<rusqlite::Error>;

    /// Reads one row's raw cells — in the fixed column order the
    /// statement's SELECT/RETURNING list spells (each module's
    /// `*_COLUMNS` const is the order contract).
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self>;

    /// Decodes the vocabulary cells into the typed model — the
    /// fallible half. A cell outside its closed vocabulary surfaces
    /// as the module's `Member` error (D-039), never a guess.
    fn decode(self) -> Result<Self::Model, Self::Error>;
}

/// Runs a row-list query and decodes every row: the fused
/// `query_map → map_err(Sql) → decode` chain the repository lists
/// used to spell per module.
pub(crate) fn collect_rows<T: FromRow>(
    statement: &mut rusqlite::Statement<'_>,
    params: impl rusqlite::Params,
) -> Result<Vec<T::Model>, T::Error> {
    statement
        .query_map(params, T::from_row)?
        .map(|raw| raw.map_err(T::Error::from).and_then(T::decode))
        .collect()
}

/// Runs a single-row query and decodes the row when it exists: the
/// `query_row → optional() → map → transpose` chain — a
/// [`rusqlite::Error::QueryReturnedNoRows`] is `Ok(None)`, exactly
/// the hand-rolled `match` blocks it replaced.
pub(crate) fn optional_row<T: FromRow>(
    conn: &Connection,
    sql: &str,
    params: impl rusqlite::Params,
) -> Result<Option<T::Model>, T::Error> {
    conn.query_row(sql, params, T::from_row)
        .optional()?
        .map(T::decode)
        .transpose()
}

/// The shared payload of a closed-vocabulary `Member` refusal — the
/// column the offending cell came from — as every repository error
/// enum's `Member` arm renders it.
///
/// Six enums (`ActionLogError`, `BackupRecordsError`,
/// `LibraryError`, `RevisionError`, `ProjectsError`,
/// `SyncRunsError`) carry the same arm and spell the same class-only
/// Display line byte-identically; the line lives HERE once (D-616,
/// T-660/D-634). The enums keep the public `Member { column }`
/// variant shape and their `Display` arms render through this
/// payload (a borrowing view: rendering an error allocates nothing).
///
/// The line is byte-identical to the class-only sentence the shell's
/// wire mappers emit for a corrupt cell (`store_errors.rs`, `db.rs`,
/// `app_support.rs`), and those mappers pass this Display through
/// (D-634). `column` is a `&'static str` schema word fixed at every
/// construction site, never stored text; the offending cell value
/// left the variant entirely, so no arbitrary text can reach this
/// line.
pub(crate) struct MemberPayload<'a> {
    /// The column the value came from (a schema word).
    pub(crate) column: &'a str,
}

impl fmt::Display for MemberPayload<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "a stored {} cell is outside its vocabulary", self.column)
    }
}

/// The shared class-and-position suffix of a `serde_json::Error`
/// refusal — the failure class and the one-based line/column serde
/// reports, **never** serde's own message.
///
/// Two enums (`ActionLogError::Json`, `SettingsError::Json`) carry a
/// `serde_json::Error` and render the same parenthetical
/// `({class} at line {line} column {column})` inside their own fixed
/// prefix; the suffix lives HERE once (T-744/D-671). serde's message
/// is dropped because a data error (`invalid type: string "…",
/// expected …`) echoes the offending input text, which may be
/// stored database text (rule 8, SEC-008). `class` is one of the four
/// closed [`serde_json::error::Category`] words computed from the
/// installed API (`classify()`, `line()`, `column()`); `line` and
/// `column` are numbers, so no arbitrary text can reach this line.
pub(crate) struct JsonFailure<'a> {
    /// The serde error whose class and position are rendered.
    pub(crate) error: &'a serde_json::Error,
}

impl fmt::Display for JsonFailure<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let class = match self.error.classify() {
            serde_json::error::Category::Io => "i/o error",
            serde_json::error::Category::Syntax => "syntax error",
            serde_json::error::Category::Data => "data error",
            serde_json::error::Category::Eof => "eof error",
        };
        write!(
            f,
            "{class} at line {} column {}",
            self.error.line(),
            self.error.column()
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The class-only line the six shared repository error enums
    /// render byte-identically, pinned at the payload itself — each
    /// enum's own Display test covers its delegation, this one pins
    /// the one place the line is spelled. An oracle literal, not
    /// output re-derived from the code under test.
    #[test]
    fn the_member_line_names_the_column_class_only() {
        let payload = MemberPayload { column: "state" };
        assert_eq!(
            payload.to_string(),
            "a stored state cell is outside its vocabulary"
        );
    }
}
