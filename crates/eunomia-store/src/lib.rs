// The SQLite stack works through safe `rusqlite` — no FFI of its own.
// The crate must stay unsafe-free structurally: `forbid` (unlike
// `deny`) cannot be overridden by a local `#[allow]`. The sanctioned
// unsafe sites live in `eunomia-fs` and the shell (their
// SAFETY-commented blocks carry DECISIONS.md records); this crate's
// guarantee is DECISIONS.md D-555.
#![forbid(unsafe_code)]

//! Database layer for EunomiaSync.
//!
//! This crate owns everything SQLite: the schema migrations and the
//! storage/repository code on top of them. It intentionally has no
//! dependency on Tauri so that database logic can be developed and
//! tested independently of the UI layer (see DECISIONS.md D-010).

pub mod action_log;
pub mod backup_records;
pub mod backup_retention;
pub mod build_snapshot;
pub mod data_sets;
pub mod library;
pub mod library_versions;
pub mod projects;
pub mod settings;
pub mod storage;
pub mod sync_runs;
pub mod values;
