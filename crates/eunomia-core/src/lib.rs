// Pure application logic — no FFI, no raw memory, no intrinsics. The
// crate must stay unsafe-free structurally: `forbid` (unlike `deny`)
// cannot be overridden by a local `#[allow]`. The sanctioned unsafe
// sites live in `eunomia-fs` and the shell (their SAFETY-commented
// blocks carry DECISIONS.md records); this crate's guarantee is
// DECISIONS.md D-555.
#![forbid(unsafe_code)]

//! Core library for EunomiaSync.
//!
//! Pure application logic with no application input or output of its
//! own: the domain vocabulary of the app and the immutable build
//! snapshot live here, alongside the pure halves the later tasks
//! landed in this crate (the build, the comparison, the marker
//! machinery). The I/O halves of D-006's original sketch — markdown
//! rendering, the sync engine, watching — live in the shell (D-017
//! keeps I/O out of core; ARCHITECTURE.md's Layering contract is the
//! full statement). This crate knows neither SQLite nor
//! the file system nor Tauri (spec §5.2; DECISIONS.md D-006, D-010):
//! database access lives in `eunomia-store`, file-system access in
//! `eunomia-fs`, and the Tauri command layer in `src-tauri`, with the
//! contract's sanctioned exceptions recorded in that same section.
//! The store
//! layer assembles [`snapshot::BuildSnapshot`] (spec §9.1, ALG-001)
//! in one read transaction and hands it over for building. One
//! environment read exists by decision (D-104, an exemption to §5.2's
//! no-I/O rule recorded there): the creation-marker clock in
//! [`marker_clock`] reads the process clock and the system time zone
//! database — environment inputs, not application data, and confined
//! to that module's single capture function.
//!
//! The dependency surface is pinned by the spec (§5.2) and recorded in
//! DECISIONS.md D-017: `serde` (canonical forms of the domain
//! vocabulary), `thiserror` (domain error types) and `sha2` (the
//! build hash, D-064, and the color tie-break, D-077). `jiff` joined
//! for the creation-marker clock (ALG-032's once-per-run capture,
//! D-104). The optional, non-default `specta` feature (T-684, D-655)
//! adds `specta::Type` derives beside the serde derives on those
//! canonical forms, so the shell's wire DTOs consume the core
//! vocabulary as the source of the generated TypeScript types; with
//! the feature off (a standalone core build, store, fs, bench) the
//! dependency and its impls are absent. Nothing else joins without a
//! DECISIONS.md entry.
//!
//! ## Modules
//!
//! - [`project`] — the project write vocabulary: scheme, base name,
//!   the target file name, extra files, palette color
//! - [`library`] — library items: instructions, headings, variants
//! - [`assignment`] — the project ↔ instruction ↔ variant link
//! - [`snapshot`] — the immutable build snapshot (ALG-001)
//! - [`normalize`] — the ALG-002 variant text normalization the build
//!   applies to every snapshot text before it reaches a file
//! - [`body`] — the ALG-020…022 assembly of a project's file body
//!   from a snapshot (§9.2)
//! - [`content_build`] — the chunked multi-project content pass over
//!   one snapshot (§9.2 body + ALG-030 managed text + DB-020 hash per
//!   project, DB-021 verdicts; the batching the §12.2 budget needs)
//! - [`color_pick`] — the D-29 rule that assigns a new project the
//!   least-used palette color, hash-tie-broken by project ID
//! - [`heading_range`] — the ALG-060 branch range of a section
//!   heading, as an index range over the ordered items
//! - [`reorder`] — the ALG-061 move: cut a branch (or a one-item
//!   range), insert it at the target position, renumber `position`
//!   from 1
//! - [`levels`] — the ALG-062 level operations: change one
//!   heading's level point-wise, shift every heading of a branch
//!   by ±1
//! - [`gaps`] — the LIB-032 heading-level skips: where the next
//!   heading arrives more than one level deeper, as facts for the
//!   UI warning icon
//! - [`project_validators`] — the §6.9 rules of the editable
//!   project fields: name, label, description, color, file name,
//!   and the DB-042 default label derived from a project's name
//! - [`library_validators`] — the §6.9 rules of the editable library
//!   fields: instruction and heading names, variant name and text
//! - [`assembly_b`] — Scheme-B assembly: a block spliced into the
//!   user's markers (ALG-031)
//! - [`backup_name`] — the backup path grammar, the pure string half
//!   of §7.6/§5.5
//! - [`compare`] — the ALG-033 existing-file comparison: file vs
//!   build, the unchanged verdict
//! - [`dirty`] — the DB-021 dirty predicate: build hash vs stored
//! - [`extra_files`] — scheme-A extra-file reading lines,
//!   position-split
//! - [`hash`] — the DB-020 build hash (SHA-256): the framed,
//!   versioned formula only; the plain digest is [`digest`]'s
//! - [`digest`] — the plain SHA-256 byte-stream digest
//!   ([`Sha256Hex`](digest::Sha256Hex)) behind BKP-010's file
//!   checks: `eunomia-fs`'s file hasher, `sha2` kept core-internal
//!   (D-017)
//! - [`creation_marker`] — the creation-marker line format (ALG-032)
//! - [`marker_clock`] — the once-per-run clock seam: instant + zone
//!   capture (the D-104 environment-read exemption)
//! - [`block_markers`] — the Scheme-B marker parser: finds
//!   exactly one BEGIN/END marker pair
//! - [`target_file`] — the ALG-030 managed-text seam and the
//!   whole-file content for schemes A and C
//! - [`version_snapshot`] — the ALG-070 version snapshots of
//!   instructions/variants with SHA-256 hashes

pub mod assembly_b;
pub mod assignment;
pub mod backup_name;
pub mod block_markers;
pub mod body;
pub mod color_pick;
pub mod compare;
pub mod content_build;
pub mod creation_marker;
pub mod digest;
pub mod dirty;
pub mod extra_files;
pub mod gaps;
pub mod hash;
pub mod heading_range;
pub mod levels;
pub mod library;
pub mod library_validators;
pub mod marker_clock;
pub mod normalize;
pub mod project;
pub mod project_validators;
pub mod reorder;
pub mod snapshot;
pub mod target_file;
pub mod version_snapshot;
