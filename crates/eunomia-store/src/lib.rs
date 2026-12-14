// The SQLite stack works through safe `rusqlite` — no FFI of its own.
// The crate must stay unsafe-free structurally: `forbid` (unlike
// `deny`) cannot be overridden by a local `#[allow]`. The sanctioned
// unsafe sites live in `eunomia-fs` and the shell (their
// SAFETY-commented blocks carry DECISIONS.md records); this crate's
// guarantee is DECISIONS.md D-555.
#![forbid(unsafe_code)]

//! Database layer for EunomiaSync.
//!
//! This crate owns the SQLite schema, its migrations and the
//! storage/repository code on top of them — the build shape's single
//! declaration point (D-010), intentionally with no dependency on
//! Tauri so that database logic can be developed and tested
//! independently of the UI layer. The sanctioned SQL outside this
//! crate — the shell's startup-gate pragmas and the `db_verify`
//! sweeps over the one `Db` connection (D-037/D-536) — is the
//! Layering contract's recorded exception (ARCHITECTURE.md, the
//! section this gloss points at).

pub mod action_log;
pub mod backup_records;
pub mod backup_retention;
pub mod build_snapshot;
/// Fixture tooling and test-only repository reads (spec §12.2's
/// generator, `recent`, `list_assignments_for_project`) — behind the
/// non-default `fixtures` feature (T-609, DECISIONS.md D-588): this
/// crate's own suites and the external test consumers reach it
/// through dev-dependency edges; every production build compiles it
/// out.
#[cfg(any(test, feature = "fixtures"))]
pub mod data_sets;
pub mod library;
pub mod library_versions;
pub mod projects;
/// The shared row-mapping plumbing of the repository modules
/// (DECISIONS.md D-616): the [`FromRow`](row::FromRow) two-step
/// (infallible raw-cell read + fallible vocabulary decode), the
/// [`collect_rows`](row::collect_rows)/[`optional_row`](row::optional_row)
/// chains the repositories' list and single-row reads run through,
/// and the shared `Member` Display line
/// ([`MemberPayload`](row::MemberPayload)). Crate-private: the
/// repositories' public API is unchanged; the shell tests behavior,
/// not plumbing.
mod row;
pub mod settings;
pub mod storage;
pub mod sync_runs;
/// The dynamic `UPDATE … WHERE id = ?` shared by the id-keyed
/// repository writers (DECISIONS.md D-616): [`push_field`] and
/// [`update_by_id`] — the write and its read-back in one
/// `RETURNING` statement. Crate-private for the same reason as
/// [`row`].
mod update;
pub mod values;
