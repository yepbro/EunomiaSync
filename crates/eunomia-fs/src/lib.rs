//! File-system layer for EunomiaSync.
//!
//! This crate owns the file-system vocabulary of the project-target
//! side: repository scanning, path normalization and validation,
//! target-file backup copies before writes, atomic (write-then-rename)
//! file updates, and watching. It does NOT own every file-system
//! interaction in the app: the store does its own I/O over its own
//! artifacts (the database file and its `db-backups/` copies through
//! `storage.rs`, the retention deletes under `backups/` through
//! `backup_retention.rs` — D-048/D-122/D-129), and the shell owns its
//! own config/log/data-directory files and its services' target reads
//! — neither routes them through this crate, and the store and this
//! crate never import each other (the Layering contract,
//! ARCHITECTURE.md, pinned by `crate_layer_boundaries_hold` in
//! `src-tauri/src/layering_tests.rs`), with one exception: the SEC-007
//! mode step of the shell's layout and recovery paths goes through
//! this crate's [`perms::set_owner_only`] (DECISIONS.md D-540). The
//! crate has no dependency on Tauri
//! so that file-system logic can be developed and tested independently
//! of the UI layer, and it keeps the "touch real files" side effects
//! out of the pure-logic `eunomia-core` (see DECISIONS.md D-010).
//!
//! ## Modules (docs/spec.md 5.1, 5.2)
//!
//! - [`scan`] — repository tree traversal (spec 9.6, with
//!   [`scan_classify`] as its ALG-052/053 classification half)
//! - [`paths`] — path normalization, validation and target-path
//!   resolution
//! - [`perms`] — SEC-007's owner-only mode enforcement (the one home
//!   of the raw `0700`/`0600` mode values, DECISIONS.md D-540)
//! - [`backup`] — backup copies before writes (§7.6)
//! - [`atomic`] — atomic writes with retries (§9.5)
//! - [`free_space`], [`temp_files`], [`write_access`] — the §9.4
//!   preflight seams (volume space, the staging-name grammar and its
//!   sweep, write rights)
//! - [`watcher`] — target-file watching with the spec's 300 ms
//!   debounce (§5.7, SYS-007…009): the debounced watch over exactly
//!   the caller's file set, Tauri-free and project-free
//! - `fault_injection` — spec 15.1's failure points for tests,
//!   behind the non-default `fault-injection` feature (absent from
//!   release builds by construction; see its docs)
//! - `temp_repos` — self-cleaning temporary `.git` repository roots
//!   for the §12.2 benchmark data sets (fixture tooling, not product
//!   flow; task T-136)
//!
//! The module boundaries above are the crate's public contract
//! (DECISIONS.md D-019): implementing tasks fit their code into the
//! declared modules. Every module listed is implemented —
//! [`paths`] since the availability/canonicalization/root-lookup
//! tasks, [`scan`]/[`scan_classify`] since T-061/T-068,
//! [`free_space`]/[`temp_files`]/[`write_access`] since the §9.4
//! preflight tasks, [`backup`] since T-064/D-091, [`atomic`] since
//! T-066/T-067 (D-095/D-099), [`watcher`] since T-102 (spec 5.7,
//! together with the `notify-debouncer-full` dependency the §5.2 fs
//! row pins) and [`perms`] since T-598 (D-540).

pub mod atomic;
pub mod backup;
#[cfg(any(test, feature = "fault-injection"))]
pub mod fault_injection;
pub mod free_space;
pub mod paths;
pub mod perms;
pub mod scan;
pub mod scan_classify;
pub mod temp_files;
pub mod temp_repos;
pub mod watcher;
pub mod write_access;
