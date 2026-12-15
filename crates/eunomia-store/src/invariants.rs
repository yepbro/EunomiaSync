//! Read-only schema sweeps for the §6.3 database invariants
//! (DB-010…016; task T-698, closing D-578 residue 3).
//!
//! The store owns the schema, so the seven `SELECT` sweeps the
//! `db_verify` shell classifies live here — one read function per
//! sweep, named by the invariant it feeds:
//!
//! * [`db_010_active_variant_counts`](crate::invariants::db_010_active_variant_counts) — DB-010: per active instruction,
//!   its active and active-main variant counts (the LEFT JOIN keeps a
//!   variant-less instruction as zero counts);
//! * [`db_011_ordered_positions`](crate::invariants::db_011_ordered_positions) — DB-011: every library row in
//!   position order (headings and instructions in one list);
//! * [`db_012_assignment_variant_links`](crate::invariants::db_012_assignment_variant_links) — DB-012: every
//!   variant-referencing assignment joined to the variant row it names
//!   (the LEFT JOIN keeps a dangling reference as `None` owners);
//! * [`db_014_project_archive_mismatches`](crate::invariants::db_014_project_archive_mismatches) — DB-014's state/archived_at
//!   coherence rows;
//! * [`db_015_duplicated_path_keys`](crate::invariants::db_015_duplicated_path_keys) — DB-015: every row of a
//!   duplicated `path_key` group in deterministic order;
//! * [`db_016_variant_marker_candidates`](crate::invariants::db_016_variant_marker_candidates) and
//!   [`db_016_custom_marker_candidates`](crate::invariants::db_016_custom_marker_candidates) — DB-016: stored variant texts
//!   and per-project custom texts whose SQL prefilter sees a reserved
//!   marker literal.
//!
//! # Raw cells, verdict elsewhere
//!
//! Every function returns the columns exactly as the statement reads
//! them — TEXT/INTEGER cells in plain row structs, no vocabulary
//! decode. These sweeps exist for data no writer of this app can
//! produce (the `db_verify` threat model: an external writer, a
//! foreign-keys-off session, damaged bytes), so a corrupt cell is a
//! finding's evidence, not a repository `Member` error (D-039 applies
//! to the typed repository reads); the verdict — thresholds, ordering
//! arithmetic, the first-of-group skip, the `reserved_line` predicate —
//! stays in `src-tauri/src/db_verify.rs`, the typed-report/journal/
//! command shell.
//!
//! Every function joins the caller's transaction like every repository
//! function (D-037/D-051): `db_verify` runs all seven inside its one
//! check transaction (DB-017). The reads write nothing and journal
//! nothing.

use rusqlite::Connection;

use eunomia_core::block_markers::{BEGIN_MARKER, END_MARKER};

use crate::row::{FromRow, collect_rows};

/// Why an invariant sweep read failed.
///
/// Returned directly by every function of this module: the sweeps do
/// no vocabulary decode, so the only failure mode is the statement
/// itself.
#[derive(Debug)]
pub enum InvariantsError {
    /// The statement or query itself failed (a closed connection, a
    /// tampered schema, a SQLite failure).
    Sql(rusqlite::Error),
}

impl std::fmt::Display for InvariantsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            InvariantsError::Sql(err) => write!(f, "database error: {err}"),
        }
    }
}

impl std::error::Error for InvariantsError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            InvariantsError::Sql(err) => Some(err),
        }
    }
}

/// Lets `?` lift a rusqlite failure into the typed error.
impl From<rusqlite::Error> for InvariantsError {
    fn from(err: rusqlite::Error) -> Self {
        InvariantsError::Sql(err)
    }
}

/// One active instruction's variant counts (DB-010's aggregate row).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveVariantCounts {
    /// The active instruction's row id.
    pub instruction_id: String,
    /// How many of its rows are active variants.
    pub active: i64,
    /// How many of its rows are active main variants.
    pub active_main: i64,
}

impl FromRow for ActiveVariantCounts {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            instruction_id: row.get(0)?,
            active: row.get(1)?,
            active_main: row.get(2)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One library row in position order (DB-011).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderedPosition {
    /// The row id.
    pub id: String,
    /// The stored `kind` cell.
    pub kind: String,
    /// The stored `position` cell.
    pub position: i64,
}

impl FromRow for OrderedPosition {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            kind: row.get(1)?,
            position: row.get(2)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One variant-referencing assignment joined to the variant row its
/// `variant_id` names (DB-012; both variant columns are `None` when no
/// row has that id).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssignmentVariantLink {
    /// The assignment's project.
    pub project_id: String,
    /// The assignment's instruction.
    pub instruction_id: String,
    /// The variant id the assignment names.
    pub variant_id: String,
    /// The instruction the variant actually belongs to.
    pub variant_owner: Option<String>,
    /// The variant's stored state cell.
    pub variant_state: Option<String>,
}

impl FromRow for AssignmentVariantLink {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            project_id: row.get(0)?,
            instruction_id: row.get(1)?,
            variant_id: row.get(2)?,
            variant_owner: row.get(3)?,
            variant_state: row.get(4)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One project row whose `state` and `archived_at` disagree (DB-014's
/// data half).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectArchiveMismatch {
    /// The offending project's row id.
    pub project_id: String,
    /// The stored `state` cell.
    pub state: String,
}

impl FromRow for ProjectArchiveMismatch {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            project_id: row.get(0)?,
            state: row.get(1)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One row of a duplicated `path_key` group (DB-015), ordered by
/// `path_key`, then `created_at`, then id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuplicatedPathKeyRow {
    /// The project row id.
    pub project_id: String,
    /// The duplicated canonical path key.
    pub path_key: String,
}

impl FromRow for DuplicatedPathKeyRow {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            project_id: row.get(0)?,
            path_key: row.get(1)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One stored variant text whose SQL prefilter matches a reserved D-19
/// marker literal (DB-016's variant half).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VariantMarkerCandidate {
    /// The variant row id.
    pub variant_id: String,
    /// The stored content cell.
    pub content: String,
}

impl FromRow for VariantMarkerCandidate {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            variant_id: row.get(0)?,
            content: row.get(1)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// One stored per-project custom text whose SQL prefilter matches a
/// reserved D-19 marker literal (DB-016's custom-text half).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomTextMarkerCandidate {
    /// The assignment's project.
    pub project_id: String,
    /// The assignment's instruction.
    pub instruction_id: String,
    /// The stored custom-text cell.
    pub custom_text: String,
}

impl FromRow for CustomTextMarkerCandidate {
    type Model = Self;
    type Error = InvariantsError;

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            project_id: row.get(0)?,
            instruction_id: row.get(1)?,
            custom_text: row.get(2)?,
        })
    }

    fn decode(self) -> Result<Self::Model, Self::Error> {
        Ok(self)
    }
}

/// DB-010's sweep: per active instruction, its active and active-main
/// variant counts, ordered by instruction id. The LEFT JOIN keeps an
/// instruction with no variant rows at all (zero counts).
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_010_active_variant_counts(
    conn: &Connection,
) -> Result<Vec<ActiveVariantCounts>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT i.id, \
                COALESCE(SUM(CASE WHEN v.state = 'active' THEN 1 ELSE 0 END), 0), \
                COALESCE(SUM(CASE WHEN v.state = 'active' AND v.is_main = 1 THEN 1 ELSE 0 END), 0) \
           FROM library_items AS i \
           LEFT JOIN instruction_variants AS v ON v.instruction_id = i.id \
          WHERE i.kind = 'instruction' AND i.state = 'active' \
          GROUP BY i.id \
          ORDER BY i.id",
    )?;
    collect_rows::<ActiveVariantCounts>(&mut statement, [])
}

/// DB-011's sweep: every library row (headings and instructions in one
/// list) in position-then-id order.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_011_ordered_positions(
    conn: &Connection,
) -> Result<Vec<OrderedPosition>, InvariantsError> {
    let mut statement =
        conn.prepare("SELECT id, kind, position FROM library_items ORDER BY position, id")?;
    collect_rows::<OrderedPosition>(&mut statement, [])
}

/// DB-012's sweep: every variant-referencing assignment
/// (`variant_id IS NOT NULL`), joined to the variant row it names,
/// ordered by project then instruction.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_012_assignment_variant_links(
    conn: &Connection,
) -> Result<Vec<AssignmentVariantLink>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT pi.project_id, pi.instruction_id, pi.variant_id, \
                v.instruction_id, v.state \
           FROM project_instructions AS pi \
           LEFT JOIN instruction_variants AS v ON v.id = pi.variant_id \
          WHERE pi.variant_id IS NOT NULL \
          ORDER BY pi.project_id, pi.instruction_id",
    )?;
    collect_rows::<AssignmentVariantLink>(&mut statement, [])
}

/// DB-014's data-half sweep: project rows whose `state` and
/// `archived_at` disagree, ordered by id.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_014_project_archive_mismatches(
    conn: &Connection,
) -> Result<Vec<ProjectArchiveMismatch>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT id, state FROM projects \
          WHERE (state = 'archived' AND archived_at IS NULL) \
             OR (state = 'active' AND archived_at IS NOT NULL) \
          ORDER BY id",
    )?;
    collect_rows::<ProjectArchiveMismatch>(&mut statement, [])
}

/// DB-015's sweep: every row of a duplicated `path_key` group, ordered
/// by key, then creation stamp, then id.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_015_duplicated_path_keys(
    conn: &Connection,
) -> Result<Vec<DuplicatedPathKeyRow>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT p.id, p.path_key \
           FROM projects AS p \
           JOIN (SELECT path_key FROM projects \
                  GROUP BY path_key HAVING COUNT(*) > 1) AS d \
             ON d.path_key = p.path_key \
          ORDER BY p.path_key, p.created_at, p.id",
    )?;
    collect_rows::<DuplicatedPathKeyRow>(&mut statement, [])
}

/// DB-016's variant sweep: stored variant contents whose SQL prefilter
/// matches either reserved D-19 marker literal, ordered by id.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_016_variant_marker_candidates(
    conn: &Connection,
) -> Result<Vec<VariantMarkerCandidate>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT id, content FROM instruction_variants \
          WHERE content LIKE '%' || ?1 || '%' OR content LIKE '%' || ?2 || '%' \
          ORDER BY id",
    )?;
    collect_rows::<VariantMarkerCandidate>(
        &mut statement,
        rusqlite::params![BEGIN_MARKER, END_MARKER],
    )
}

/// DB-016's custom-text sweep: stored per-project custom texts whose
/// SQL prefilter matches either reserved D-19 marker literal, ordered
/// by project then instruction.
///
/// # Errors
///
/// Returns [`InvariantsError::Sql`] when the query fails.
pub fn db_016_custom_marker_candidates(
    conn: &Connection,
) -> Result<Vec<CustomTextMarkerCandidate>, InvariantsError> {
    let mut statement = conn.prepare(
        "SELECT project_id, instruction_id, custom_text FROM project_instructions \
          WHERE custom_text LIKE '%' || ?1 || '%' OR custom_text LIKE '%' || ?2 || '%' \
          ORDER BY project_id, instruction_id",
    )?;
    collect_rows::<CustomTextMarkerCandidate>(
        &mut statement,
        rusqlite::params![BEGIN_MARKER, END_MARKER],
    )
}
