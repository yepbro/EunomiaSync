// The SQLite stack works through safe `rusqlite` — see lib.rs for
// the crate's unsafe-free guarantee (D-555).

//! The dynamic `UPDATE … WHERE id = ?` shared by the id-keyed
//! repository writers (DECISIONS.md D-616, the 2026-12-10 audit's
//! part-3 P3).
//!
//! `projects::update` used to inline this assembly while `library`
//! carried its own twin (`push_field` + `update_by_id`); both now
//! come from here. The statement is built from fixed column-name
//! literals only — a field name or value never enters the SQL text
//! (values travel as bound parameters, the [`push_field`] order
//! fixes the placeholder order).

use rusqlite::Connection;
use rusqlite::OptionalExtension;

use crate::row::FromRow;

/// Adds one SET assignment and its bound value to the dynamic UPDATE
/// of a repository writer: `None` fields contribute nothing, so the
/// SQL never mentions them. A free helper (not a closure) keeps the
/// two vectors readable between pushes.
pub(crate) fn push_field(
    assignments: &mut Vec<&'static str>,
    values: &mut Vec<Box<dyn rusqlite::ToSql>>,
    assignment: &'static str,
    value: Box<dyn rusqlite::ToSql>,
) {
    assignments.push(assignment);
    values.push(value);
}

/// Builds and runs the dynamic `UPDATE <table> SET … WHERE id = ?`
/// and returns the matched row decoded: the write and its read-back
/// in one statement — `RETURNING <columns>`, the
/// `action_log::insert` precedent (D-616). `Ok(Some(model))` when
/// the WHERE matched; `Ok(None)` when it matched nothing (the
/// caller's `changed == 0` branch).
///
/// `returning` must spell the column list of the row type `T` reads
/// (each module's `*_COLUMNS` const — [`FromRow::from_row`] reads by
/// fixed index, so the const is the order contract).
///
/// The contract is single-row: `WHERE id = ?` over a primary key
/// matches at most one row, so the row `query_row` hands back **is**
/// the row the caller asked about. SQLite applies every matched row
/// during the first `sqlite3_step()` (the RETURNING output is
/// embargoed until all changes complete — the engine's documented
/// processing order, sqlite.org/lang_returning.html §2.1), but
/// `query_row` keeps only the FIRST row of a multi-row output and
/// ignores the rest, so a statement that could match several rows
/// would answer with an arbitrary row of the set — such writers
/// stay on plain `execute`.
///
/// The SET placeholders come first; the WHERE clause's id is bound
/// last — the convention the caller's `push_field` order fixes. The
/// `values` vector is consumed: the id is appended here, so reusing
/// one vector across two calls would bind a stray parameter — build
/// a fresh vector per statement (every current caller does; the
/// round-2 review's note, adopted as the contract's doc).
pub(crate) fn update_by_id<T: FromRow>(
    conn: &Connection,
    table: &'static str,
    returning: &'static str,
    assignments: &[&'static str],
    values: &mut Vec<Box<dyn rusqlite::ToSql>>,
    id: &str,
) -> Result<Option<T::Model>, T::Error> {
    let sql = format!(
        "UPDATE {table} SET {} WHERE id = ? RETURNING {returning}",
        assignments
            .iter()
            .map(|assignment| format!("{assignment} = ?"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    // The last placeholder is the WHERE clause's id.
    values.push(Box::new(id.to_owned()));
    let param_refs: Vec<&dyn rusqlite::ToSql> = values.iter().map(|value| value.as_ref()).collect();
    conn.query_row(sql.as_str(), param_refs.as_slice(), T::from_row)
        .optional()?
        .map(T::decode)
        .transpose()
}
