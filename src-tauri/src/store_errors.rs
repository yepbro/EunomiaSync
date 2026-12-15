//! The store-error seam: one mapper per store error enum, the shell's
//! single spelling of how a `eunomia-store` failure becomes the §7.10
//! wire envelope (spec §7.10, §10; D-093's boundary normalization,
//! consolidated by T-591/D-564).
//!
//! Before this module, `LibraryError → AppError` was spelled six
//! times, `RevisionError` three times and `StorageError` four times
//! across the command and service modules, and the copies disagreed
//! (the audit's part-4/part-5 P2): `DuplicateInstructionTitle` was
//! `E_VALIDATION` on the instruction paths but fell into the heading
//! mapper's catch-all and answered `E_DB_LOCKED`; a corrupt revision
//! cell carried two different labels; three mappers ended in a `_ =>`
//! wildcard that would silently absorb the next store variant. The
//! verdict table now lives once per enum here, parameterized by the
//! **command family** — the one axis the verdicts actually diverge on
//! (which wire field a refusal names, whether the caller's id is
//! echoed, which outcomes the family's commands can honestly
//! refuse). Every arm is exhaustive over both the store enum and the
//! family: a variant added to either fails this module's compilation
//! instead of silently entering the D-037 fallback — the exhaustive
//! match discipline (no `_ =>` anywhere).
//!
//! Not here, by ruling (D-564): the `db.rs` sync-run pair
//! (`sync_runs_to_app_error`/`backup_records_to_app_error`, D-149's
//! own consolidation home); the single-copy
//! `projects_store_to_app_error` — kept out of this module by
//! D-149's "second-copy trigger" ruling, homed in
//! `crate::app_support` since T-593 (D-565); the
//! `LibraryFieldError` mappers (`variants.rs`'s
//! `library_field_to_app_error`, `headings.rs`'s `heading_title_error`,
//! `assignments.rs`'s `custom_text_error`, `instructions.rs`'s
//! `rejected_title_field`/`rejected_text_field` — homed there by
//! T-593/D-565) — that enum is an
//! `eunomia-core` type whose §6.9 verdicts are per-command-field, not
//! a store enum; and the SQLite base classifier (`db.rs`'s
//! `sqlite_error_to_app_error`), which every `Sql` arm here delegates
//! to, as the deleted per-module spellings did.
//!
//! No `From<LibraryError> for AppError` and friends exist or will be
//! added: [`crate::errors`]'s no-`From` policy — which §10 code an
//! OS-level failure maps to is context-dependent, so the context is
//! this module's explicit family parameter, never an implicit `?`
//! conversion. The `E_VALIDATION` builders this module needs
//! (`rejected_field` and its clamps) live in `crate::app_support`
//! since T-593 (D-565) beside their other importers; the no-echo
//! twin [`field_refusal`] (previously spelled byte-identically in
//! `variants.rs`, `headings.rs` and `assignments.rs` — the audit's
//! part-4 P3 cluster) lives here beside the mappers that share it.

use eunomia_core::library::InvalidHeadingLevel;
use eunomia_store::action_log::ActionLogError;
use eunomia_store::build_snapshot::BuildSnapshotError;
use eunomia_store::library::{CoreItemsError, LibraryError};
use eunomia_store::library_versions::RevisionError;
use eunomia_store::settings::SettingsError;
use eunomia_store::storage::StorageError;

use crate::app_support::{
    bounded_echo, bounded_param, projects_store_to_app_error, rejected_field,
};
use crate::db;
use crate::errors::{AppError, ErrorCode, d037_fallback};

// ---------------------------------------------------------------------------
// The shared E_VALIDATION builder
// ---------------------------------------------------------------------------

/// An `E_VALIDATION` refusal naming the field — the
/// [`rejected_field`] shape without a `value` param: these refusals
/// carry only the field, the rule and the measured numbers (D-189
/// reading 7 — the project commands' `value` precedent is not
/// followed for name and text, and the id-shaped refusals that DO
/// carry one build themselves through [`rejected_field`]). Previously
/// spelled byte-identically in `variants.rs`, `headings.rs` and
/// `assignments.rs` (the audit's part-4 P3 divergence row); those
/// three import it from here now.
pub(crate) fn field_refusal(field: &str, reason: &str) -> AppError {
    let mut error = AppError::new(ErrorCode::Validation);
    error.params.insert("field".to_owned(), field.to_owned());
    error.params.insert("reason".to_owned(), reason.to_owned());
    error
}

// ---------------------------------------------------------------------------
// LibraryError
// ---------------------------------------------------------------------------

/// The command family a [`LibraryError`] surfaced from — the one axis
/// the library verdicts diverge on. Every member is a real consumer
/// set with its own column of the verdict table; an outcome a family
/// cannot produce answers the D-037 family fallback with a
/// class-only, per-outcome diagnostic (never the stored ids — the
/// T-027 round-2 rule).
pub(crate) enum LibraryFamily {
    /// The `variant_*` command set: by-id refusals echo the caller's
    /// id (machine text, [`rejected_field`]); the variant-lifecycle
    /// outcomes are `E_VALIDATION` field refusals naming their field.
    Variants,
    /// The `heading_*` structure command set: refusals are class-only
    /// `field_refusal`s; the order outcomes keep the `LibraryOrder`
    /// label. A `DuplicateInstructionTitle` here answers
    /// `E_VALIDATION` naming `name` — the verdict the heading path
    /// owed the §6.9 probe all along (T-591's wire fix; T-590/D-539
    /// removed the error's only heading-path producer, and this arm
    /// is the honest answer should a future one appear).
    Headings,
    /// The `assignment_*` command set: refusals name the assignment
    /// wire fields (`instruction_id`, `variant_id`, `project_id`'s
    /// family), class-only.
    Assignments,
    /// The instruction commands' context-free column — every
    /// instruction command except the two name-bearing writes, plus
    /// the build snapshot's library read (a read-only consumer of the
    /// same shape): `DuplicateInstructionTitle` is the T-328 arm
    /// (`field` + class-only reason, never the stored title — the
    /// restore path can collide the row's own stored title, and
    /// stored text never travels, SEC-008); by-id write outcomes are
    /// unreachable (the commands resolve rows first) and answer the
    /// family fallback.
    Instructions,
    /// The instruction create/update writes: the [`Instructions`]
    /// verdicts plus the caller's own sent name as the duplicate-title
    /// refusal's `value` echo, bounded by the D-115 cap (T-328).
    InstructionWrites {
        /// The name the caller sent — the only text this family
        /// echoes, and only on the title-collision arm.
        sent_name: String,
    },
}

/// Maps a [`LibraryError`] onto the §7.10 wire for the given command
/// family: SQLite failures through the shared base classifier; a
/// corrupt vocabulary cell the D-037 fallback with a class-only
/// `LibraryCorrupt` diagnostic naming the column (never the stored
/// value); the caller-shaped outcomes the family's own verdict — the
/// honest §10 fit of the frozen registry (no not-found code exists,
/// and the D-037 fallback would misname a stale screen as a database
/// problem, the `exclusion_remove` rule); and every outcome the family
/// cannot produce the D-037 family fallback with a per-outcome,
/// class-only diagnostic.
pub(crate) fn library_to_app_error(error: LibraryError, family: LibraryFamily) -> AppError {
    match error {
        LibraryError::Sql(source) => db::sqlite_error_to_app_error(source),
        // Family-independent: every consumer of the library repository
        // shares the corrupt-cell posture (D-039/D-274). The store's
        // class-only Display is the one spelling of the sentence
        // (T-660/D-634).
        error @ LibraryError::Member { .. } => d037_fallback("LibraryCorrupt", &error.to_string()),
        // By-id writers: an id that matches no row is the caller's
        // stale screen, not a database fault. The variants family
        // echoes the id (D-189 reading 7); the structure families
        // refuse class-only; the instruction commands pre-empt the
        // outcome by resolving the row first, so it is their fallback.
        LibraryError::NotFound { id } => match family {
            LibraryFamily::Variants => rejected_field("id", &id, "no variant with this id"),
            LibraryFamily::Headings => field_refusal("id", "no library row has this id"),
            LibraryFamily::Assignments => field_refusal("id", "no assignment row has this id"),
            LibraryFamily::Instructions | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a by-id write outcome reached a command that does not map it",
            ),
        },
        LibraryError::NotAnInstruction { id } => match family {
            LibraryFamily::Variants => {
                rejected_field("instruction_id", &id, "a heading has no variants")
            }
            LibraryFamily::Headings
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a heading-only outcome reached a command that does not map it",
            ),
            LibraryFamily::Assignments => {
                field_refusal("instruction_id", "a heading has no assignment cell")
            }
        },
        LibraryError::NotAHeading { .. } => match family {
            LibraryFamily::Headings => field_refusal("id", "the row is not a heading"),
            LibraryFamily::Variants
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an instruction-only outcome reached a command that does not map it",
            ),
        },
        // The NOCASE-twin title rejection. The stored title never
        // travels (SEC-008 — the restore path can carry the row's own
        // stored title); only the write family echoes the caller's own
        // sent name (T-328, D-115-capped).
        LibraryError::DuplicateInstructionTitle { .. } => match family {
            LibraryFamily::Headings | LibraryFamily::Instructions => field_refusal(
                "name",
                "a visible instruction already carries this name, case-insensitive (6.9)",
            ),
            LibraryFamily::InstructionWrites { sent_name } => rejected_field(
                "name",
                &bounded_echo(&sent_name),
                "a visible instruction already carries this name, case-insensitive (6.9)",
            ),
            LibraryFamily::Variants | LibraryFamily::Assignments => d037_fallback(
                "LibraryError",
                "a name-conflict outcome reached a command that does not map it",
            ),
        },
        // The name is deliberately NOT carried (rule 8): the UI holds
        // the draft; the log gets the field and the rule.
        LibraryError::DuplicateVariantName { .. } => match family {
            LibraryFamily::Variants => field_refusal(
                "variant_name",
                "an active variant of this instruction already carries this name \
                 (case-insensitive)",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a name-conflict outcome reached a command that does not map it",
            ),
        },
        LibraryError::MainVariantExists { .. } => match family {
            LibraryFamily::Variants => field_refusal(
                "instruction_id",
                "the instruction already has an active main variant",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a main-variant outcome reached a command that does not map it",
            ),
        },
        LibraryError::MainRequired { .. } | LibraryError::NoActiveMain { .. } => match family {
            LibraryFamily::Variants | LibraryFamily::Assignments => field_refusal(
                "instruction_id",
                "the instruction has no active main variant (DB-010)",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a main-variant outcome reached a command that does not map it",
            ),
        },
        LibraryError::LastVariant { .. } => match family {
            LibraryFamily::Variants => field_refusal(
                "id",
                "the last active variant of an instruction cannot be deleted",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a delete-replacement outcome reached a command that does not map it",
            ),
        },
        LibraryError::ReplacementRequired { .. } => match family {
            LibraryFamily::Variants => field_refusal(
                "replacement",
                "deleting the main variant requires naming its successor",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a delete-replacement outcome reached a command that does not map it",
            ),
        },
        LibraryError::ReplacementInvalid { replacement, .. } => match family {
            LibraryFamily::Variants => rejected_field(
                "replacement",
                &replacement,
                "the replacement is not an active variant of the same instruction",
            ),
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "a delete-replacement outcome reached a command that does not map it",
            ),
        },
        LibraryError::PositionOutOfRange { requested, max } => match family {
            LibraryFamily::Headings => {
                let mut error =
                    field_refusal("target", "the target position is outside the library");
                error
                    .params
                    .insert("requested".to_owned(), requested.to_string());
                error.params.insert("max".to_owned(), max.to_string());
                error
            }
            LibraryFamily::Variants
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an order/position outcome reached a command that does not map it",
            ),
        },
        // The heading structure commands own the permutation arms
        // (ALG-060/061's precondition); impossible order data keeps
        // the distinct `LibraryOrder` label.
        LibraryError::InvalidItemOrder { .. }
        | LibraryError::DuplicateOrderId { .. }
        | LibraryError::UnknownOrderId { .. } => match family {
            LibraryFamily::Headings => d037_fallback(
                "LibraryOrder",
                "the core order did not form an exact library permutation",
            ),
            LibraryFamily::Variants
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an order/position outcome reached a command that does not map it",
            ),
        },
        LibraryError::AlreadyAssigned { .. } => match family {
            LibraryFamily::Assignments => field_refusal(
                "instruction_id",
                "the project already has this instruction assigned",
            ),
            LibraryFamily::Variants
            | LibraryFamily::Headings
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an assignment outcome reached a command that does not map it",
            ),
        },
        LibraryError::VariantNotAssignable { .. } => match family {
            LibraryFamily::Assignments => field_refusal(
                "variant_id",
                "the variant must be active and belong to the same instruction (DB-012)",
            ),
            LibraryFamily::Variants
            | LibraryFamily::Headings
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an assignment outcome reached a command that does not map it",
            ),
        },
        LibraryError::VariantNotActive { id } => match family {
            LibraryFamily::Variants => {
                rejected_field("id", &id, "the variant is soft-deleted; restore it first")
            }
            LibraryFamily::Headings
            | LibraryFamily::Assignments
            | LibraryFamily::Instructions
            | LibraryFamily::InstructionWrites { .. } => d037_fallback(
                "LibraryError",
                "an assignment outcome reached a command that does not map it",
            ),
        },
    }
}

// ---------------------------------------------------------------------------
// RevisionError
// ---------------------------------------------------------------------------

/// The command family a [`RevisionError`] surfaced from.
pub(crate) enum RevisionFamily {
    /// `revisions_list` — the by-instruction lookup: `NotFound` is
    /// the caller's stale `instruction_id`.
    LookupByInstruction,
    /// `revision_get` — the by-revision lookup: `NotFound` is the
    /// caller's stale `id`.
    LookupById,
    /// Version recording inside a library write's transaction (the
    /// variant and instruction commands' `record_*` calls): the
    /// by-id outcomes are unreachable (the row was just written
    /// inside the same transaction on the one connection, D-037) and
    /// answer the family fallback.
    Recording,
}

/// Maps a version-recording failure onto the §7.10 wire: SQLite
/// through the shared base classifier; a corrupt vocabulary cell the
/// D-037 fallback with a class-only `RevisionCorrupt` diagnostic
/// naming the column; the lookup families' by-id outcomes the honest
/// `E_VALIDATION` refusal (a stale screen, not a database fault);
/// and the recording family's unreachable by-id outcomes the family
/// fallback — the member name is never the whole diagnostic, the
/// entity's id never travels (the consolidated canonical spelling:
/// the pre-T-591 `variants.rs` copy answered `RevisionError` with an
/// entity-member message that named no column — D-564's divergence
/// fix).
pub(crate) fn revision_to_app_error(error: RevisionError, family: RevisionFamily) -> AppError {
    match error {
        RevisionError::Sql(source) => db::sqlite_error_to_app_error(source),
        error @ RevisionError::Member { .. } => {
            d037_fallback("RevisionCorrupt", &error.to_string())
        }
        RevisionError::NotFound { .. } => match family {
            RevisionFamily::LookupByInstruction => {
                field_refusal("instruction_id", "no instruction has this id")
            }
            RevisionFamily::LookupById => field_refusal("id", "no revision has this id"),
            RevisionFamily::Recording => d037_fallback(
                "RevisionError",
                "a by-id recording outcome reached a command that does not map it",
            ),
        },
        RevisionError::NotAnInstruction { .. } => match family {
            RevisionFamily::LookupByInstruction | RevisionFamily::LookupById => field_refusal(
                "instruction_id",
                "a heading has no version history (LIB-026/6.2)",
            ),
            RevisionFamily::Recording => {
                d037_fallback("RevisionError", "a heading row reached a version recording")
            }
        },
    }
}

// ---------------------------------------------------------------------------
// StorageError
// ---------------------------------------------------------------------------

/// The command family a [`StorageError`] surfaced from — the axis the
/// storage verdicts diverge on, because one enum member can mean
/// opposite things: a `Settings` failure on a write is the caller's
/// value (the store-contract twin of the command's own validation,
/// `E_VALIDATION`); on a read it is a stored cell outside its
/// contract (corruption, the D-037 `SettingsCorrupt` fallback); on
/// the action-log read the query-bound twins split the same way.
pub(crate) enum StorageFamily {
    /// The action-log read family — `activity_list` and every
    /// journaling edge that maps an insert failure: the query-bound
    /// outcomes (`Timestamp`/`Range`) are the caller's input
    /// (`E_VALIDATION`); corrupt journal cells take the
    /// `ActionLogCorrupt` fallback.
    ActivityLogReads,
    /// The `settings_set` write path: a `Settings` rejection is the
    /// store-contract twin of the command's own validation
    /// (`E_VALIDATION`, `key` + clamped reason).
    SettingsWrites,
    /// Settings reads (`settings_get`, the `get_all` tail, the
    /// pipeline's typed reads): a `Settings` failure is a corrupt
    /// stored cell (the `SettingsCorrupt` fallback, class-only).
    SettingsReads,
    /// The LOG-006 retention pass — a background degrade path, not a
    /// command answer: class-only reasons with the settings key named
    /// (a machine-vocabulary dotted key, not stored user text).
    RetentionPass,
}

/// Maps a [`StorageError`] onto the §7.10 wire for the given command
/// family: SQLite through the shared base classifier; the
/// family-specific verdicts above; and the unreachable storage
/// variants the D-037 fallback — the variant's own `Display` travels
/// for the command families on the path-and-code variants (`Open`,
/// `JournalMode`, `Backup`, `Permissions`, `Migration` —
/// infrastructure fact which rule 8 allows). The `Settings`/`ActionLog`
/// members at another family's seam keep the same `Display` the
/// pre-T-591 `other` arms carried (each is unreachable there — those
/// seams run on an open, migrated database and read only their own
/// repository's tables); the class-only rule bites one level down, at
/// the corrupt-cell diagnostics, for stored text. The retention pass
/// keeps its class-only wording throughout (a log line, never a
/// user-facing message).
pub(crate) fn storage_to_app_error(error: StorageError, family: StorageFamily) -> AppError {
    match error {
        StorageError::Sql(source) => db::sqlite_error_to_app_error(source),
        StorageError::Settings { key, source } => match family {
            StorageFamily::SettingsWrites => {
                let mut app_error = AppError::new(ErrorCode::Validation);
                app_error.params.insert("key".to_owned(), key);
                // The write-path store Display is class-only since
                // T-660/D-634 (Member and Shape carry no caller text;
                // the sentence is fixed or names only schema
                // words/counts); the `Json` arm renders class and
                // position only (T-744/D-671) and is unreachable on
                // this write path. The clamp stays as defense in
                // depth on the reason param (D-553).
                app_error
                    .params
                    .insert("reason".to_owned(), bounded_param(&source.to_string()));
                app_error
            }
            StorageFamily::SettingsReads => {
                d037_fallback("SettingsCorrupt", &settings_corrupt_diagnostic(&source))
            }
            StorageFamily::ActivityLogReads => d037_fallback(
                "StorageError",
                &StorageError::Settings { key, source }.to_string(),
            ),
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                &format!("reading the {key} setting failed (corrupt cell or version skew, D-039)"),
            ),
        },
        StorageError::ActionLog { source } => match family {
            StorageFamily::ActivityLogReads => match source {
                // The caller's bounds, not the database: the honest
                // `E_VALIDATION` (normally pre-empted by the command's
                // own validation; this is the store-contract twin).
                ActionLogError::Timestamp { field, found } => {
                    let mut app_error = AppError::new(ErrorCode::Validation);
                    app_error
                        .params
                        .insert("field".to_owned(), field.to_owned());
                    // Clamped (D-553): the bound is caller input.
                    app_error
                        .params
                        .insert("value".to_owned(), bounded_param(&found));
                    app_error.params.insert(
                        "reason".to_owned(),
                        "must be a DB-002 UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ)".to_owned(),
                    );
                    app_error
                }
                ActionLogError::Range { from, to } => {
                    let mut app_error = AppError::new(ErrorCode::Validation);
                    app_error.params.insert(
                        "reason".to_owned(),
                        format!("inverted date range: {from} is later than {to}"),
                    );
                    app_error
                }
                // A stored cell outside its contract — corruption, not
                // caller input. `E_VALIDATION` would tell the user to
                // fix their input (a lie about the database) and
                // `E_DB_CORRUPT` is the other lie D-037 already
                // rejected, so this is the fallback with its own
                // label; the raw cell deliberately does not travel.
                corrupt @ (ActionLogError::Member { .. }
                | ActionLogError::Json(_)
                | ActionLogError::TsCell
                | ActionLogError::FailureCode) => {
                    d037_fallback("ActionLogCorrupt", &corrupt_cell_diagnostic(&corrupt))
                }
            },
            StorageFamily::SettingsWrites | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::ActionLog { source }.to_string(),
            ),
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "an action-log read failed (corrupt cell or version skew, D-039)",
            ),
        },
        // Unreachable from the command families' seams (they run on an
        // OPEN, migrated database) — the honest fallback with the
        // variant's own reason; the retention pass keeps its
        // class-only wording (a log line, never a user message).
        StorageError::Migration { source, backup } => match family {
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "a storage failure of class migration (no further detail recorded)",
            ),
            StorageFamily::ActivityLogReads
            | StorageFamily::SettingsWrites
            | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::Migration { source, backup }.to_string(),
            ),
        },
        StorageError::Open { path, source } => match family {
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "a storage failure of class open (no further detail recorded)",
            ),
            StorageFamily::ActivityLogReads
            | StorageFamily::SettingsWrites
            | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::Open { path, source }.to_string(),
            ),
        },
        StorageError::JournalMode { path, mode } => match family {
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "a storage failure of class journal-mode (no further detail recorded)",
            ),
            StorageFamily::ActivityLogReads
            | StorageFamily::SettingsWrites
            | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::JournalMode { path, mode }.to_string(),
            ),
        },
        StorageError::Backup { path, source } => match family {
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "a storage failure of class backup (no further detail recorded)",
            ),
            StorageFamily::ActivityLogReads
            | StorageFamily::SettingsWrites
            | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::Backup { path, source }.to_string(),
            ),
        },
        StorageError::Permissions { path, source } => match family {
            StorageFamily::RetentionPass => d037_fallback(
                "StorageError",
                "a storage failure of class permissions (no further detail recorded)",
            ),
            StorageFamily::ActivityLogReads
            | StorageFamily::SettingsWrites
            | StorageFamily::SettingsReads => d037_fallback(
                "StorageError",
                &StorageError::Permissions { path, source }.to_string(),
            ),
        },
    }
}

/// The fixed-text diagnostic of a corrupt journal cell for the
/// [`StorageFamily::ActivityLogReads`] corrupt arms: the failing
/// column and the failure class, **never the stored value** — a
/// tampered cell is arbitrary database text that must not reach the
/// log line or the wire (SEC-008; the round-2 review finding). The
/// `Member`/`TsCell` arms pass the store's class-only Display
/// through (T-660/D-634); the remaining arms carry no raw cell and
/// keep their fixed sentences. Total over the enum on purpose: the
/// caller's bound arms are matched before the corrupt arm, and a
/// future call-site regression degrades to a class-only label, never
/// to a leak.
fn corrupt_cell_diagnostic(corrupt: &ActionLogError) -> String {
    match corrupt {
        // The store's class-only Display is the one spelling of the
        // member/ts-cell corrupt sentences (T-660/D-634); the other
        // arms keep their fixed class-only texts.
        ActionLogError::Member { .. } | ActionLogError::TsCell => corrupt.to_string(),
        ActionLogError::Json(_) => "a stored details cell is not valid JSON".to_owned(),
        ActionLogError::FailureCode => {
            "a stored code cell failed the §10 registry shape check".to_owned()
        }
        ActionLogError::Timestamp { .. } => {
            "a query bound was not the DB-002 timestamp shape".to_owned()
        }
        ActionLogError::Range { .. } => "an inverted query range".to_owned(),
    }
}

/// The fixed-text diagnostic of a corrupt settings cell for the
/// [`StorageFamily::SettingsReads`] arm: the failure class only,
/// **never the stored value or key** — a tampered cell is arbitrary
/// database text (the [`corrupt_cell_diagnostic`] rule, applied to
/// the settings table). `SettingsError`'s Display is class-only for
/// the write path's arms since T-660/D-634, and class-and-position
/// for the `Json` arm (T-744/D-671, unreachable on the write path);
/// the read path keeps its per-class fixed sentences and never names
/// the key or cell.
fn settings_corrupt_diagnostic(source: &SettingsError) -> String {
    match source {
        SettingsError::Json(_) => "a stored settings value cell is not valid JSON".to_owned(),
        SettingsError::Type { .. } => {
            "a stored settings value cell is the wrong JSON type".to_owned()
        }
        SettingsError::Range { .. } => {
            "a stored settings value cell is outside its key's range".to_owned()
        }
        SettingsError::Member => {
            "a stored settings value cell is outside its key's vocabulary".to_owned()
        }
        SettingsError::Shape { .. } => {
            "a stored settings value cell has the wrong object shape".to_owned()
        }
    }
}

// ---------------------------------------------------------------------------
// CoreItemsError
// ---------------------------------------------------------------------------

/// The corrupt stored-heading-level envelope for a decoded level
/// outside core's `2..=6` range — one spelling for the snapshot read
/// (`BuildSnapshotError::HeadingLevel`) and the heading structure
/// commands' `CoreItemsError::Level` arm (D-569 reading 2).
fn heading_level_outside_core_range(source: &InvalidHeadingLevel) -> AppError {
    d037_fallback(
        "LibraryCorrupt",
        &format!("a stored heading level is outside 2..=6: {source}"),
    )
}

/// Maps a [`CoreItemsError`] from the heading structure commands onto
/// the §7.10 wire (D-569 reading 2, D-560): core's range refusal
/// keeps the snapshot arm's `LibraryCorrupt` sentence, the NULL arm
/// rides [`library_to_app_error`]'s family-independent `Member` class
/// for the `heading_level` column. Both are class-only (rule 8); the
/// refusal replaces an aborting expect under `panic = "abort"`.
pub(crate) fn core_items_to_app_error(error: CoreItemsError) -> AppError {
    match error {
        CoreItemsError::Level(source) => heading_level_outside_core_range(&source),
        CoreItemsError::Missing(source) => library_to_app_error(source, LibraryFamily::Headings),
    }
}

// ---------------------------------------------------------------------------
// BuildSnapshotError
// ---------------------------------------------------------------------------

/// Maps a build-snapshot read failure onto the §7.10 wire (the
/// T-100/ALG-001 read every sync, watch and preview pass stands on):
/// the projects arm through its own mapper, the library arm through
/// the [`LibraryFamily::Instructions`] column (a read-only consumer),
/// the heading-level arm the `LibraryCorrupt` fallback naming the
/// rejected value (a decoder/map drift, not a data state), and the
/// graph-validation arm the `SnapshotInvalid` fallback with its
/// class-only `Display` (D-358).
///
/// Homed here since T-591 (previously `dirty_recalc.rs`): four
/// unrelated modules imported a service for an error conversion (the
/// audit's part-5 P3) — the mapper belongs with the store seam, not
/// with the dirty service that merely calls it first.
pub(crate) fn build_snapshot_to_app_error(error: BuildSnapshotError) -> AppError {
    match error {
        BuildSnapshotError::Projects(source) => projects_store_to_app_error(source),
        BuildSnapshotError::Library(source) => {
            library_to_app_error(source, LibraryFamily::Instructions)
        }
        BuildSnapshotError::HeadingLevel(source) => heading_level_outside_core_range(&source),
        BuildSnapshotError::Invalid(source) => d037_fallback(
            "SnapshotInvalid",
            &format!("the assembled snapshot is inconsistent: {source}"),
        ),
    }
}
