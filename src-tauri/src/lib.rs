//! EunomiaSync Tauri application entry point.
//!
//! Commands are registered through `tauri-specta`, which generates the
//! typed TypeScript bindings in `src/bindings.ts` on debug builds. The
//! generated file is committed so the frontend can be type-checked
//! without a Rust toolchain.

// This gate is the exact union of the two consumers' cfg scopes — the
// debug-only bindings export in run() and the bindings test. The
// exactness is load-bearing: widening it re-imports without a consumer
// (the unused-import warning returns in the covered profile), narrowing
// it strands a consumer. It is silently coupled to run() staying
// ungated — a future cfg on run() would widen the debug_assertions leg
// past its consumer (D-599, D-607).
#[cfg(any(debug_assertions, test))]
use specta_typescript::Typescript;
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::{Builder, collect_commands, collect_events};

// The IPC error contract (spec §7.10, §10): AppError and the MVP
// error-code registry, exported to the frontend through the specta
// builder below.
pub(crate) mod errors;

// The store-error seam (spec §7.10, §10; D-093's boundary
// normalization, consolidated by T-591/D-564): one mapper per store
// error enum — the library/revision/storage/build-snapshot families
// — with the command family the verdicts diverge on. See that
// module's docs for what stays outside it by ruling.
pub(crate) mod store_errors;

// The machine-level `config.toml` (spec §5.8, SYS-011…013) is needed on
// every platform, exactly like the app itself.
pub(crate) mod config;

// The data directory layout (spec §5.5) is needed on every platform,
// exactly like the app itself.
pub(crate) mod data_dirs;

// The application database state and the one-transaction command
// executor (SYS-001/SYS-002, NFR-008; DECISIONS.md D-037).
pub(crate) mod db;

// The LOG-006 retention task (spec §7.7, §6.4 "Log and runs"):
// journal/sync-run cleanup at startup and once a day, over the
// `Db::run` executor with the limits read from the settings table in
// the same transaction (DECISIONS.md D-054).
pub(crate) mod retention;

// The orphaned project-backup report (T-332, the owner ruling of
// 2026-11-24): the read-only listing of `backups/` against the
// `backup_records` rows, run at the end of every successful
// `Db::open`. Never deletes — the debris is reported and the user
// decides (D-190).
pub(crate) mod backup_orphans;

// The recovery-screen backend (spec §7.10 command notes, §10
// E_DB_CORRUPT row; T-024): the file mechanics behind
// `db_recreate`/`db_restore_backup` and the `db-backups/` listing.
pub(crate) mod recovery;

// The command support layer (T-593, D-565): the managed-state
// accessors with the honest missing-state answers, the shared
// `E_VALIDATION` builder and its clamps, the journaling pairing
// seam, and the single-copy projects mapper — the items every
// command module imports, split out of `commands.rs` so the IPC
// wrappers and the domain modules stop importing the whole command
// surface.
pub(crate) mod app_support;

// The one session-state access home (T-633, D-628): the
// error-answering managed-state lookup and the one std-mutex
// poison policy every session-state consumer routes through
// (`SessionState::missing`, `SessionState::lock_recovering`) —
// the types the hook manages stay individual; the access
// policies are consolidated here.
pub(crate) mod session_state;

// The IPC commands (spec §7.10): the recovery-screen group of the
// System module (D-009) and the History module's `activity_list`
// (T-027) — the first registered commands since `greet` was removed
// (D-037); every later command task extends this module.
pub(crate) mod commands;

// The SEC-003 session allowlist and the reusable UI-path check (spec
// §5.6, T-073): the "picked in this session" half of the trust rule
// behind `dialog_pick_folder`, and the validator the path-consuming
// commands call at their boundary.
pub(crate) mod session_paths;

// The Markdown preview renderer (spec §7.10 Library module
// `markdown_preview`, §5.3, SEC-005, D-15; T-056): pulldown-cmark
// parse → raw-HTML escape → ammonia sanitize, editor-facing only —
// the §5.3 "not used when building files" note holds because the
// build path never calls it (its sole caller is the command).
pub(crate) mod markdown;

// The project-availability service (spec §7.10's
// `state://project-availability` event; D-09/DB-032's three check
// points; T-079): the D-084 re-probe of every active project, the
// session diff cache, and the startup/focus triggers wired below.
pub(crate) mod availability;

// The neutral §9.5 write seam (T-593/D-565): the production write
// aliases and the §10 write-code table, moved from `sync/phase3.rs`
// — `backups.rs` and the sync run's wiring import the same entries
// without a sync-module dependency (the audit's shared-code note).
pub(crate) mod fs_write;

// The sync pipeline (spec §9.4, §7.10's Sync module): the
// folder the flat `sync_*.rs` modules and the run machinery
// `commands.rs` owned moved into (T-593, D-565) — the flag,
// the cancel slot, the write gate, the progress reporter,
// the phases, the reads, the close machinery and the driver;
// see `sync/mod.rs`'s docs for the per-module map.
pub(crate) mod sync;

// The dirty-flag recalculation service (spec §7.10's `state://dirty`
// event; DB-021/DB-022's three recalculation points; T-101): the
// DB-021 verdict over the T-100 snapshot, the session diff cache, the
// coalescing debounce bus behind `Db::run`'s commit seam, and the
// startup/sync triggers wired below.
pub(crate) mod dirty_recalc;

// The target-file watch service (spec §5.7, SYS-007…009, OUT-014,
// §7.10's `state://file-changed` event; T-102): the debounced watch
// over the target files of active, available projects, the SYS-008
// re-read-and-compare verdicts, and the startup/availability/after-
// sync triggers wired below. Display-only: a watch event never
// writes a file.
pub(crate) mod file_watch;

// The scan commands and the `scan://progress` event (spec §7.10
// Projects module `scan_start`/`scan_cancel`/`scan_commit`, §9.6,
// PRJ-002, SYS-003/NFR-015, ALG-053, ERR-002; T-076, D-153; T-077,
// D-179): the command layer over the eunomia-fs walker and
// classifier — the SEC-003-validated root, the per-scan
// settings/registry snapshot, the blocking-pool walk with the
// ≥100 ms-throttled progress events, the managed cancel slot, and the
// found/candidate-set answer; the scan itself persists nothing. The
// module's one WRITER is `scan_commit` (T-077): the checked
// repositories of a completed scan's answer become project rows in
// one transaction through the new-project rules
// `project_register.rs` owns, admitted only through the session's discovered set (the SEC-003
// rule D-100 reserved, fixed in D-179).
pub(crate) mod scan;

// The new-project rules both add flows share (T-077, D-179; moved
// out of `commands.rs` by T-593/D-565): the §6.9/DB-030/DB-042/PRJ-
// 012/D-29 derivations, the in-transaction `register_project` step
// and the root-lookup mappings — `project_add_manual`'s body and the
// scan commit both call the ONE implementation.
pub(crate) mod project_register;

// The library tree read (T-083, D-187; moved out of `commands.rs` by
// T-593/D-565): the `library_get` DTOs, the one-transaction read,
// the tree assembly and the one-row extraction the instruction
// answers share — the thin command stays in `commands.rs`.
pub(crate) mod library_tree;

// The instruction lifecycle bodies (T-328, D-188; moved out of
// `commands.rs` by T-593/D-565): the four `instruction_*` command
// impls and their shared helpers — the thin commands stay in
// `commands.rs`.
pub(crate) mod instructions;

// The Library-module variant commands (spec §7.10): the by-id read
// `variant_get` (T-351, D-198 — the stored row plus the derived
// `is_empty`, journals nothing) and the five write commands (T-329;
// the batch absorbing T-087…T-091, D-189): `variant_create`,
// `variant_update`, `variant_set_main`, `variant_delete`,
// `variant_restore` — the command layer over the `eunomia-store`
// library repository, the §6.9 library validators, the §9.8 version
// recorder and the `variant.*` journal members. One `Db::run`
// transaction per command (the write, the version row and the
// journal entry commit or roll back together); no SYS-005 gate (§5.4
// allows library edits during a sync). Its own module beside
// `scan.rs` — the §7.10 command-group shape.
pub(crate) mod variants;

// The four Library-structure commands (spec §7.10, T-330; the batch
// absorbing T-092…T-095): `heading_create`, `heading_update`,
// `heading_delete`, `items_move` — core-driven hierarchy changes over
// the library repository, one transaction and one journal entry per
// real operation, with no heading revisions and no SYS-005 gate.
pub(crate) mod headings;

// The three Assignments-module commands (spec §7.10, T-331): variant
// toggles, one-transaction bulk row/column writes, and D-125's per-project
// custom-text editor target. No command touches project files.
pub(crate) mod assignments;

// The Projects module's `project_archive` command (spec §7.10, T-108;
// PRJ-013…018, §6.4, DB-014, D-10, SYS-005; the contract is D-194):
// one id-addressed transaction that archives the row, writes the
// PRJ-017 exclusion row for a scan-born project (converging over an
// existing one) and the single `project.archived` journal entry —
// no file I/O at all, and the SYS-005 gate first.
pub(crate) mod project_archive;

// The Projects module's `project_build_preview` command (spec §7.10,
// MAIN-033, T-358): the READ that answers what the next sync would
// write — the target path and the managed content (§9.2/§9.3) built
// from one §9.1 snapshot read (the `build_snapshot` landing zone),
// without the creation marker, scheme B answering the managed block
// only. No SYS-005, no journal, no write; an id naming no active
// project is the `project_update` refusal shape.
pub(crate) mod project_build_preview;

// The Projects module's `project_relink` command (spec §7.10, T-110;
// D-09, DB-015, SYS-005, SYS-007; the contract is D-208): the add
// flow's gate order — SYS-005, the SEC-003 session gate, the `.git`
// root probe on the blocking pool before any database work — over one
// id-addressed transaction that moves the row's `path` and
// `path_key` to the picked repository's canonical root together with
// the single `project.changed` journal entry. The assignments,
// position, origin, settings and sync cells stay verbatim (the dirty
// verdict is the recalculation service's row-decidable answer over
// the moved target path), no target file is written, a DB-015 key
// collision refuses naming `path` (the archived arm carrying the
// restore offer's id), and after the committed transition ONE
// awaited watch pass through the bounded mutation seam
// (never-fatal aftermath) moves the watch input with the row —
// T-279's last member.
pub(crate) mod project_relink;

// The Projects module's `project_restore` command (spec §7.10, T-109;
// PRJ-013…018, §6.4, D-10, DB-015, SYS-005, SYS-007; the contract is
// D-205 — the D-194 mirror): one id-addressed transaction that
// restores the row, deletes the exclusion row keyed by the row's
// `path_key` (reason-agnostic — a pre-existing manual exclusion the
// archive left in place goes too) and the single `project.restored`
// journal entry; the assignments and the stored sync hash stay where
// the archive kept them, no target file is written (the dirty
// verdict is the recalculation service's row-decidable answer), and
// after the committed transition ONE awaited watch pass through the
// bounded mutation seam (never-fatal aftermath) returns the row to
// the watched set. The SYS-005 gate first.
pub(crate) mod project_restore;

// The Projects module's `project_target_path` command (spec §7.10,
// T-407): the LIGHT read behind the "Unsynced changes" dialog's
// per-row target file — the §9.4 phase-1-step-2 path alone (the ONE
// join spelling `project_build_preview` answers its field with), one
// `projects::get` row lookup per call in one `Db::run` transaction,
// no §9.1 snapshot and no §9.2/§9.3 text built. No SYS-005, no
// journal, no write; an id naming no active project (unknown, or
// archived) is the preview's refusal shape.
pub(crate) mod project_target_path;

// The Projects module's `project_update` command (spec §7.10, T-106
// and T-107; PRJ-008/009/011/021, PRJ-012, §6.9, §7.5, SYS-005,
// SYS-007, LOG-001…004; the contracts are D-201 and D-204): one
// id-addressed patch over the §6.9-validated editable fields and the
// PRJ-012 write configuration (the scheme, the file name, the two
// extra-file options), one transaction carrying the store update and
// the single `project.changed` journal entry — the path and the
// origin untouched by the command's own surface, no target file
// written (DB-023: the old file stays; the dirty verdict is the
// recalculation service's row-decidable answer), and after a
// committed watch-input change ONE awaited watch pass through the
// bounded mutation seam (never-fatal aftermath). The SYS-005 gate
// first.
pub(crate) mod project_update;

// The History module's revision reads (spec §7.10, T-331):
// `revisions_list` and `revision_get` over the store's version repository.
pub(crate) mod revisions;

// The Backups module (spec §7.10, BKP-004/BKP-012, T-125/T-353/T-380):
// `backups_list` — one page of a project's `backup_records` history,
// every §6.2 CHECK status (§6.4 keeps the history as status), newest
// first, with the whole history's `total` beside the page (the
// `activity_list` paging form), through the store's per-project paged
// read on the one `Db::run`
// transaction executor — and `backup_save` — the id-addressed export
// of one stored copy to an OS-save-dialog location, verified against
// the record's BKP-010 columns through the §9.5 atomic write.
pub(crate) mod backups;

// The DB invariant checks and the `db_verify` command (spec §6.3
// DB-010…017, §7.10's System row, T-131): the consistency sweep that
// runs beside the open-time corruption gate — read-only SQL over the
// live connection, one journal entry per found violation at the
// error level (DB-017), the typed answer for diagnostics, no
// repair. Wired into the session tail below.
pub(crate) mod db_verify;

// File logging with daily rotation (spec §5.3, §7.7; SEC-008) — needed on
// every platform, exactly like the app itself. The logging family's head:
// the subscriber `init` (SYS-011/012) and the SEC-008 event facade every
// other module logs through; the rotation writer and the action-log
// mirror are the two sibling modules below (T-626's split).
pub(crate) mod logging;

// The rotation writer of the file log (T-255) — the `logs/` file grammar,
// the daily + 10 MB cap decision units, and [`CappedDailyWriter`] itself,
// split out of `logging.rs` by T-626 so the subscriber seam, the facade
// and the writer each live in their own module. Needed on every platform,
// exactly like the app itself.
pub(crate) mod log_writer;

// The `action_log` journal's mirror into the file log (T-324/D-228) — the
// mirror policy, the emission edge and the commit-aware buffer
// `Db::run_with_mirror` flushes after commit; `logging` re-exports the
// buffer for the executor's closure signatures. Split out of
// `logging.rs` by T-626.
pub(crate) mod journal_mirror;

// The journal's entry-shape writers (T-638, D-633): the closed set of
// (level, visibility, outcome) triples the app layer writes, each
// spelled once — the info/user/ok activity shape, the attributable
// project row and the sync-run abort row — above the pairing seam
// (`app_support::journal_and_record`, whose unity pin in
// `ipc_tests.rs` holds its one spelling to that file).
pub(crate) mod journal;

// SQLite's sibling-file spellings (T-638, D-633): the sidecar suffix
// table (`-journal`/`-wal`/`-shm`) and the append-after-the-whole-name
// arithmetic, shared by the preserve (`recovery`) and the sweep
// (`retention`) that previously each restated the other.
pub(crate) mod sidecar;

// The SYS-003 coalescing throttle (T-638, D-633): the emission rule
// both progress events share — first report admits, a later one iff
// ≥ the budget since the last admitted instant — parameterized by
// the caller's pinned budget constant (D-202's two constants stay
// in `scan.rs` and `sync/progress.rs`).
pub(crate) mod throttle;

// The single-instance handoff handler (SYS-006) is desktop-only, exactly
// like the plugin whose callback calls it below.
#[cfg(desktop)]
pub(crate) mod single_instance;

// The update-feed module (UPD-003, NFR-012/NFR-013, SEC-004, REL-004,
// D-229): the channel/endpoint truth the `plugins.updater` config is
// pinned to, the `update_check` command with UPD-001's startup half
// (T-134), its real cancellation and startup-status surfaces (T-372),
// and the confirmed `update_install` command (T-135) — every
// updater-network call site of the app lives in this one module.
// Needed on every platform, exactly like the plugin registered below.
pub(crate) mod updater;

/// Constructs the tauri-specta builder with all commands and events
/// registered. Shared by the app entry point and the binding export test.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        // The registered §7.10 commands: the recovery-screen group of
        // the System module (D-009), the History module's
        // `activity_list` (T-027), the Settings module's
        // `settings_get`/`settings_set` (T-030), the System
        // module's `app_info` (T-031), the Library module's
        // `markdown_preview` (T-056), the Library module's
        // `library_get` (T-083, D-187), its instruction
        // lifecycle `instruction_create`/`instruction_update`/
        // `instruction_hide`/`instruction_restore` (T-328) and its
        // variant commands — the by-id read `variant_get` (T-351,
        // D-198) and the writes `variant_create`/`variant_update`/
        // `variant_set_main`/`variant_delete`/`variant_restore`
        // (T-329, the batch absorbing T-087…T-091, D-189), the
        // Library-structure commands `heading_create`/
        // `heading_update`/`heading_delete`/`items_move` (T-330,
        // the batch absorbing T-092…T-095, D-191), the Assignments
        // module's `assignment_set`/`assignment_set_custom`/
        // `assignments_bulk` and the History module's
        // `revisions_list`/`revision_get` (T-331, D-192), the
        // Projects module's `projects_list` (T-072), the System
        // module's `dialog_pick_folder` (T-073), the Projects
        // module's `project_add_manual` (T-074), the Projects
        // module's `project_archive` (T-108, D-194), the Projects
        // module's `project_build_preview` (T-358, MAIN-033 — the
        // File-preview modal's read: the next sync's managed content,
        // marker excluded), the Projects
        // module's `project_relink` (T-110, D-208), the Projects
        // module's `project_restore` (T-109, D-205), the Projects
        // module's `project_target_path` (T-407 — the "Unsynced
        // changes" dialog's light per-row read: the §9.4 phase-1-step-2
        // target path through the one join spelling, no text built),
        // the Projects module's `project_update` (T-106, D-201), the Projects
        // module's `project_get` (T-382, D-293 — the PRJ-008 modal's
        // per-entity prefill read, the `variant_get` house pattern,
        // the archived row answered as stored), the Projects
        // module's `exclusions_list`/`exclusion_remove` (T-078), the
        // Projects module's `projects_reorder` (T-080), the
        // Projects module's `scan_start`/`scan_cancel`/`scan_commit`
        // (T-076/T-077), the Sync module's `sync_run` (T-118,
        // D-138), the Sync module's `sync_cancel` (T-120, D-210),
        // the Sync module's `sync_confirm_exit` (T-123, D-219),
        // the Sync module's `sync_status`/`sync_last_result` (T-121,
        // D-217) and the Backups module's `backups_list` (T-125,
        // D-193 — the project-settings "Backups" tab's read), the
        // Backups module's `backup_save` (T-353, BKP-012 — the
        // per-row export through the SEC-001 save dialog), the System
        // module's `db_verify` (T-131 — the §6.3 invariant check's
        // on-demand half, `db_verify.rs`), and the System module's
        // `update_check` (T-134 — UPD-001/002's check half: the About
        // window's on-demand check plus the plugin-backed startup
        // check, `updater.rs`), `update_cancel` and
        // `update_startup_status` (T-372 — real task cancellation and
        // the network-free startup verdict), and `update_install`
        // (T-135 — UPD-003/006's confirmed, sync-gated signed install).
        // Every later command task lists its own §7.10 names here.
        // The commands are runtime-generic (the tauri-specta shape for
        // commands that take an `AppHandle`), so the registration pins
        // the concrete runtime of the shipped app; `markdown_preview`
        // takes no state at all, hence the bare form.
        .commands(collect_commands![
            commands::activity_list::<tauri::Wry>,
            commands::app_info::<tauri::Wry>,
            commands::app_open_data_folder::<tauri::Wry>,
            commands::db_backups_list::<tauri::Wry>,
            commands::db_restore_backup::<tauri::Wry>,
            commands::db_recreate::<tauri::Wry>,
            db_verify::db_verify::<tauri::Wry>,
            commands::dialog_pick_folder::<tauri::Wry>,
            commands::exclusion_remove::<tauri::Wry>,
            commands::exclusions_list::<tauri::Wry>,
            commands::library_get::<tauri::Wry>,
            commands::instruction_create::<tauri::Wry>,
            commands::instruction_hide::<tauri::Wry>,
            commands::instruction_restore::<tauri::Wry>,
            commands::instruction_update::<tauri::Wry>,
            commands::markdown_preview,
            commands::project_add_manual::<tauri::Wry>,
            project_archive::project_archive::<tauri::Wry>,
            project_build_preview::project_build_preview::<tauri::Wry>,
            commands::project_get::<tauri::Wry>,
            project_relink::project_relink::<tauri::Wry>,
            project_restore::project_restore::<tauri::Wry>,
            project_target_path::project_target_path::<tauri::Wry>,
            project_update::project_update::<tauri::Wry>,
            commands::projects_list::<tauri::Wry>,
            commands::projects_reorder::<tauri::Wry>,
            scan::scan_cancel::<tauri::Wry>,
            scan::scan_commit::<tauri::Wry>,
            scan::scan_start::<tauri::Wry>,
            commands::settings_get::<tauri::Wry>,
            commands::settings_set::<tauri::Wry>,
            commands::sync_run::<tauri::Wry>,
            sync::cancel::sync_cancel::<tauri::Wry>,
            sync::close::sync_confirm_exit::<tauri::Wry>,
            sync::reads::sync_last_result::<tauri::Wry>,
            sync::reads::sync_status::<tauri::Wry>,
            variants::variant_create::<tauri::Wry>,
            variants::variant_delete::<tauri::Wry>,
            variants::variant_get::<tauri::Wry>,
            variants::variant_restore::<tauri::Wry>,
            variants::variant_set_main::<tauri::Wry>,
            variants::variant_update::<tauri::Wry>,
            headings::heading_create::<tauri::Wry>,
            headings::heading_delete::<tauri::Wry>,
            headings::heading_update::<tauri::Wry>,
            headings::items_move::<tauri::Wry>,
            assignments::assignment_set::<tauri::Wry>,
            assignments::assignment_set_custom::<tauri::Wry>,
            assignments::assignments_bulk::<tauri::Wry>,
            revisions::revision_get::<tauri::Wry>,
            revisions::revisions_list::<tauri::Wry>,
            backups::backups_list::<tauri::Wry>,
            backups::backup_save::<tauri::Wry>,
            updater::update_cancel::<tauri::Wry>,
            updater::update_check::<tauri::Wry>,
            updater::update_install::<tauri::Wry>,
            updater::update_startup_status::<tauri::Wry>,
        ])
        // The registered §7.10 events: `state://project-availability`
        // (T-079, D-09/DB-032), `state://dirty` (T-101,
        // DB-021/DB-022), `state://file-changed` (T-102, §5.7
        // SYS-007…009), `scan://progress` (T-076, SYS-003/ALG-053),
        // `sync://progress` (T-119, SYS-003/MAIN-026, D-202) and
        // `sync://close-confirmation` (T-123, §9.4's closing
        // paragraph, D-219 — the proposed name, the spec naming no
        // event) — the events the builder carries, emitted by
        // `availability::recheck_and_emit` at DB-032's three check
        // points, by `dirty_recalc::recalc_and_emit` at DB-022's
        // three recalculation points, by `file_watch`'s service
        // at §5.7's watch points, by the scan command's walk
        // callback through its throttled seam, by the sync
        // pipeline's `sync_run_with` through the rate-bounded
        // `sync::progress::SyncProgressReporter`, and by the close
        // interception (`sync::close::on_close_requested`, this
        // file's `on_window_event` wiring's route) when a sync holds
        // the flag. The wire names are the spec's literal
        // `state://…`/`scan://…`/`sync://…` spellings (pinned by
        // the manual `Event` implementations in `availability.rs`,
        // `dirty_recalc.rs`, `file_watch/mod.rs`, `scan.rs` and
        // `commands.rs`, plus the proposed `sync://close-
        // confirmation` pinned the same way in `sync/close.rs`);
        // the generated TypeScript accessors are their camelCase
        // forms (`stateProjectAvailability`, `stateDirty`,
        // `stateFileChanged`, `scanProgress`, `syncProgress`,
        // `syncCloseConfirmation`).
        .events(collect_events![
            availability::ProjectAvailabilityEvent,
            sync::progress::SyncProgressEvent,
            dirty_recalc::DirtyEvent,
            file_watch::FileChangedEvent,
            scan::ScanProgressEvent,
            sync::close::SyncCloseConfirmationEvent,
        ])
        // `AppError` (§7.10: every command returns `Result<T, AppError>`)
        // is registered directly instead of through a command
        // signature: the type must stay reachable even when a command
        // set change would otherwise drop it from the export, and
        // `typ` is tauri-specta's documented mechanism for types not
        // reachable from commands or events; the type (and its
        // `ErrorCode`/`ErrorDetails` dependencies) reaches
        // `src/bindings.ts` through it, pinned by `errors_tests.rs`.
        // The core `LibraryItem` canonical form joins for the same
        // reason (T-684, D-655): the `library_get` tree serves the
        // enriched shell projection `LibraryTreeItem`, not core's
        // externally tagged minimal row, so the bridge's canonical
        // type is registered directly and exported as a TS type from
        // its single core definition.
        .typ::<eunomia_core::library::LibraryItem>()
        .typ::<errors::AppError>()
}

pub fn run() {
    let builder = specta_builder();

    // Export the typed bindings only on debug builds; the generated
    // file is committed and linted as part of the frontend toolchain.
    #[cfg(debug_assertions)]
    builder
        .export(Typescript::default(), "../src/bindings.ts")
        .expect("Failed to export typescript bindings");

    // Tauri plugins (spec §5.3 table, SEC-001): all four are invoked from
    // Rust only — the webview gets neither their JavaScript packages nor
    // any `opener:`/`dialog:`/`updater:` permission, so their commands are
    // unreachable from the UI. `capabilities/default.json` carries one
    // conscious grant, the event-subscription pair
    // `core:event:allow-listen`/`-unlisten` (T-246/D-116); application
    // commands are not capability-gated, §7.10 events cross the IPC
    // boundary as Rust-emitted notifications the webview may subscribe
    // to, and only application commands (`dialog_pick_folder`,
    // `app_open_data_folder`, later `update_*`) cross it as calls.
    // `config_tests.rs` pins the exact plugin set and the registration
    // order below.
    let tauri_builder = tauri::Builder::default();

    // `single-instance` (SYS-006: a second launch must not start a second
    // process — the window of the first one is brought to the front) — the
    // plugin REQUIRES being registered before every other plugin, so it is
    // wired first. Desktop-only: the crate is compiled out on mobile, hence
    // the cfg. The callback hands off to the `single_instance::focus_main_window`
    // handler (that module documents the show/unminimize/set_focus order
    // and the missing-window case); the returned outcome is a test seam —
    // there is nothing to branch on here. `_argv`/`_cwd` are deliberately
    // unused: deep links are out of v1 (SEC-004) and no CLI behavior
    // consumes them yet. Diagnostics go through the logging facade
    // (`logging.rs`) into the tracing file log; argv/cwd are never
    // logged — they can carry user paths and the handoff needs none of
    // them. (The plugin registers before the `setup` hook below runs,
    // so a handoff arriving in that startup window is emitted before
    // the subscriber exists and is dropped — no crash, one lost
    // diagnostic line, accepted.)
    #[cfg(desktop)]
    let tauri_builder =
        tauri_builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            single_instance::focus_main_window(app);
        }));

    // `dialog` (SEC-001, SEC-003): the native folder picker runs in Rust
    // behind the `dialog_pick_folder` app command (T-073), so the
    // picked path is tracked per session and every other path stays
    // registered-project-only. The webview has no `dialog:` permission.
    let tauri_builder = tauri_builder.plugin(tauri_plugin_dialog::init());

    // `updater` (D-005/D-023/D-229, SEC-001: network belongs to Rust):
    // update check and install run in Rust behind the `update_check`
    // (T-134) / `update_install` (T-135) app commands in the `updater`
    // module beside the endpoint/channel truth; the webview never
    // contacts the release feed (no updater permission,
    // no network CSP source). The plugin initializes from the real
    // `plugins.updater` config: the embedded minisign public key —
    // signature verification is structural in the plugin (install
    // verifies before installing, download verifies the assembled
    // buffer before returning it) — and the one endpoint of the app's
    // single update channel, the stable GitHub Releases feed (REL-004;
    // D-023's EmptyEndpoints stub is gone, `updater()` builds). The
    // production key since D-484 (D-229's dev-grade pair retired;
    // docs/release-keys.md owns the runbook); the
    // request-content and module-isolation posture
    // (NFR-012/NFR-013): `updater.rs` module docs.
    let tauri_builder = tauri_builder.plugin(tauri_plugin_updater::Builder::new().build());

    // `opener` (SEC-001): "open the data folder" runs in Rust behind the
    // `app_open_data_folder` app command (T-024); the webview has
    // no `opener:` permission and cannot open arbitrary URLs/paths.
    let tauri_builder = tauri_builder.plugin(tauri_plugin_opener::init());

    // DB-032's window check point (D-09, T-079): every window event
    // routes through the availability trigger — a focus gain
    // (`Focused(true)`, which is also how "the window opened" is
    // delivered) rechecks all active projects in a fire-and-forget
    // task behind the in-flight slot; everything else is ignored by
    // the availability half. §9.4's "Closing the window or exiting
    // the app during a sync" (T-123, D-219) rides the SAME closure: a
    // `CloseRequested` on the `main` window is routed to the
    // `sync::close::on_close_requested` seam, and every decision but
    // `Proceed` — a live sync's ask, or an already-confirmed exit's
    // silent hold — calls `api.prevent_close()` (the process must
    // survive to finish the current write; the ask's emission happens
    // inside the seam, and a non-`main` window's close is the seam's
    // own `Proceed`). Routed through the `on_window_event` seam (not
    // per-window listeners) so every window of the app qualifies,
    // present and future, and neither handler blocks the event
    // loop's thread (SYS-001 — the probes run on the spawned task's
    // blocking pool, and the close decision is two atomic loads and
    // at most one event emit). The paragraph's OTHER termination
    // road — the event loop's exit (T-387: the `RunEvent::
    // ExitRequested` arm in the run call below) — shares this seam's
    // decision core (`sync::close::confirmation_decision`); the arm
    // above routes only the close road.
    let tauri_builder = tauri_builder.on_window_event(|window, event| {
        // The let-chain spelling the edition's clippy demands (the
        // D-202 emission-site note): the close is prevented for every
        // non-`Proceed` decision — the ask, or the confirmed exit's
        // silent hold.
        if let tauri::WindowEvent::CloseRequested { api, .. } = event
            && sync::close::on_close_requested(window.app_handle(), window.label())
                != sync::close::CloseDecision::Proceed
        {
            api.prevent_close();
        }
        if let availability::WindowEventReaction::Recheck(_pass) =
            availability::on_window_event(window.app_handle(), event)
        {
            // The reaction value is deliberately dropped here:
            // production never waits on a focus-triggered recheck —
            // the task runs on (the handle detaches on drop, tokio's
            // semantics). The `Recheck` payload carries the pass's
            // join handle only under `cfg(test)` (the IPC tests'
            // await seam); the production enum holds the unit type
            // (D-551 reading 5).
        }
    });

    tauri_builder
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            builder.mount_events(app);

            // The main window, built HERE rather than by tauri's
            // config-window pass (T-602, D-570): the config
            // declaration stays the single source for the window's
            // facts (`label`/`title`/sizes/`preventOverflow`, still
            // pinned by `config_tests.rs`), but `create: false`
            // stops the automatic build so the webview is created
            // through [`create_main_window`] — with the navigation
            // allow-list the config path cannot express
            // (`WebviewWindowBuilder::from_config` +
            // `on_navigation`, the pattern the `WindowConfig::create`
            // doc itself prescribes). With no handler of our own,
            // every navigation falls through to the plugins' hook,
            // which allows all — a link click in a preview could
            // replace the window with a remote page (the audit's P2:
            // the UI lost until restart, a sync running unseen). Now
            // every top-level navigation — the initial page load
            // included, wry runs the handler for it too — is checked
            // against [`is_app_origin`]. FIRST in the hook, before
            // any early return: every mode (the healthy path, the
            // corrupt-database recovery return, the parked-refusal
            // returns below) opens into its own UI. A build failure
            // aborts the launch through the hook's `Err` — the same
            // failure class a config-window build failure had (tauri
            // panics in the event loop's `Ready` handler with the
            // cause, D-027's reporting path).
            create_main_window(app)?;

            // Data directory (spec §5.5): resolve `app_local_data_dir()`
            // and create the layout (`db/`, `db-backups/`, `backups/`,
            // `logs/`) before any of the app's own code reads or writes
            // the directory — `config.toml` (SYS-011, the config task),
            // the database and the logs all live inside. (Tauri builds
            // the config-declared windows before this hook runs and
            // their WebView data sits under this root on Windows and
            // Linux, so the webview layer may create the root first —
            // irrelevant here: creation is idempotent.) Creation
            // converges to the full layout even after a partially
            // deleted directory. A failure aborts the launch: without
            // the layout there is no database, no logs and no config to
            // run with — and SYS-011 orders the layout *before* the
            // config and the config *before* logging, so no diagnostics
            // channel exists at this point; the error propagates out of
            // `setup`, and tauri then panics in the event-loop `Ready`
            // handler with `Failed to setup app: …`, whose message
            // carries the offending path and cause (DECISIONS.md
            // D-027).
            let data_dir = app.path().app_local_data_dir()?;
            data_dirs::ensure_data_layout(&data_dir)?;
            // The infallible session states, published before
            // anything that can fail (the resolved root, the
            // SEC-003 allowlist, the updater/sync/scan slots
            // and caches, the parked service start): one helper
            // below, `manage_parked_states`, keeps the setup
            // hook's own sequence (layout, then this, then
            // config, logging, open — T-633/D-628; the
            // per-state reasons travel with the helper).
            manage_parked_states(app, &data_dir)?;

            // Machine-level config (spec §5.8, SYS-011…013): read or
            // create `config.toml` from the data directory — before
            // logging (SYS-011: the log level comes from here) and
            // before the database (both spec §5.8; the failure policy is
            // DECISIONS.md D-028, the seam shape D-029). A missing file
            // is created with defaults; unknown keys are ignored with a
            // warning; unparseable content — invalid UTF-8, broken TOML
            // or an invalid `log_level` — falls back to in-memory
            // defaults with a warning and the file is never rewritten
            // (SYS-012). Only an unreadable/unwritable file aborts the
            // launch, like the layout above (still pre-logging, so
            // still no diagnostics channel to degrade into). The config
            // is published as managed state first; the logging step
            // below reads it back through `app.state::<AppConfig>()`.
            let (config, warnings) = config::load_or_create(&data_dir)?;
            app.manage(config);
            let level = app.state::<config::AppConfig>().log_level;

            // File logging (spec §5.3, §5.5, §7.7): initialized after
            // the config (SYS-011) with the `log_level` it holds, at
            // `<data dir>/logs/` explicitly — never Tauri's
            // `app_log_dir()` (macOS would move the logs out of the
            // data directory; pinned in `config_tests.rs`). `init`
            // never aborts the launch: logging is diagnostics, so a
            // broken log file degrades to a stderr subscriber with one
            // `error` event (module docs in `logging.rs`). The returned
            // `Logger` owns the non-blocking writer's guard; keeping it
            // as managed state holds the writer thread for the whole
            // run (dropping it early would silently stop the file log —
            // tauri exits the process without dropping managed state,
            // so the flush-at-exit path belongs to the worker's
            // per-batch flushing, not to this value's destructor). The
            // config warnings and the startup line are emitted after
            // `init`, so they land in the log file.
            let logs_dir = data_dir.join(data_dirs::LOGS_SUBDIRECTORY);
            let logger = logging::init(&logs_dir, level);
            app.manage(logger);
            config::emit_warnings(&warnings);
            logging::startup(&data_dir, level);

            // The database (SYS-002): one SQLite connection for the
            // whole app, opened from the data directory (the §5.5
            // paths — `db/eunomiasync.sqlite3` and the `db-backups/`
            // the migration run's safety copies go to — are derived
            // inside `db::Db::open`) with the DB-001 pragma set and
            // migrated to the latest schema, then published as managed
            // state. Every database command goes through its
            // `run` executor — one operation, one transaction, off
            // the async runtime (SYS-001, NFR-008; DECISIONS.md
            // D-037). A database newer than this app (DB-004,
            // NFR-010) is rejected before anything touches the file
            // and hands back the typed `E_DB_TOO_NEW` `AppError`
            // (`DbInitError::app_error`), logged here through the
            // facade with its §10 code. A migration step that failed
            // and was rolled back (UPD-004) is another: the error
            // names the pre-migration copy, and the typed
            // `E_UPDATE_FAILED` form is logged through its own facade
            // event. Since T-440 (D-397) these two TYPED verdicts do
            // not abort the launch: the arm below logs, parks the
            // envelope as the managed [`StartupDbRefusal`] and
            // returns `Ok` with no `Db` managed — the recovery-mode
            // posture with the typed answer standing in for the
            // anonymous `NoDatabase` one, so the frontend's startup
            // probe (the projects store's `projects_list` read)
            // receives the envelope the T-220/D-332 message screens
            // render ("Update the app" / "install the previous
            // version" — §10's user actions, now delivered by a live
            // session). A migration failure *without* a copy (the run
            // created the database) deliberately gets no facade line:
            // not the UPD-004 situation, it keeps the D-027
            // anonymous-abort treatment — the panic `Display` is its
            // report (D-043) — and so does every generic open
            // failure: no typed user situation exists to serve.
            //
            // A database damaged enough to fail `PRAGMA quick_check`
            // (spec §6.3, §10 `E_DB_CORRUPT`, T-F11's damaged-DB
            // half) is the deliberate exception since T-024: the
            // verdict is logged through the facade and the hook
            // returns `Ok` with **no** `Db` managed — recovery mode.
            // §10's effect for this code is a screen *instead of* the
            // app ("data directory path, the list of `db-backups/`
            // copies, 'Open data folder' and 'Start with empty
            // database' buttons"), which requires a live process: the
            // recovery commands (`db_backups_list`,
            // `db_restore_backup`, `db_recreate`,
            // `app_open_data_folder`) work in exactly this state over
            // the managed `DataRoot`, and the recreate/restore ones
            // reopen and manage the database themselves (§7.10: "…
            // and reopens it"). The frontend screen itself is the
            // recovery-UI task's; this hook's contract is: corrupt →
            // logged, alive, database-less.
            let database = match db::Db::open(&data_dir) {
                Ok(database) => database,
                Err(error @ db::DbInitError::Corrupt { .. }) => {
                    // The typed verdict exists (the match arm owns
                    // it); log it through the facade and continue
                    // without the database. `app_error()` is `Some`
                    // for this shape by construction (D-045).
                    if let Some(app_error) = error.app_error() {
                        logging::db_corrupt(&app_error);
                    }
                    // Recovery mode: no `Db` is managed, the shared
                    // tail below is skipped with it (there is no
                    // database to sweep, copy, publish or arm), and
                    // the window opens into the recovery UI. The
                    // command that recovers runs that tail itself
                    // over the reopened database — the parked service
                    // start above is exactly what it arms (T-322).
                    return Ok(());
                }
                Err(error) => {
                    // T-440 (D-397, D-332's round-1 P3-2): the two
                    // TYPED init refusals — a database newer than this
                    // app (DB-004) and a rolled-back migration with
                    // its pre-migration copy (UPD-004) — no longer
                    // abort the launch. Like the corrupt verdict
                    // above they log through the facade and return
                    // `Ok` with no `Db` managed; unlike it, the typed
                    // envelope is PARKED as the managed
                    // [`StartupDbRefusal`] so every database command
                    // answers it through `managed_db` (commands.rs)
                    // instead of the anonymous `NoDatabase`
                    // fallback — the honest answer for a session whose
                    // no-database REASON is known, and the envelope
                    // the frontend's startup probe (the projects
                    // store's `projects_list` read, T-220/D-332)
                    // renders the landed message screens over. The
                    // services stay parked and unarmed exactly like
                    // recovery mode (no database exists to arm over),
                    // the updater startup check never runs, and the
                    // non-database commands keep their own any-mode
                    // answers. A migration failure WITHOUT a copy
                    // (the run created the database, D-043) and every
                    // generic open failure deliberately keep the
                    // D-027/D-028 abort below: no typed user
                    // situation exists to serve, so the panic
                    // `Display` stays their report.
                    match (&error, error.app_error()) {
                        (db::DbInitError::TooNew { .. }, Some(app_error)) => {
                            logging::db_too_new(&app_error);
                            app.manage(StartupDbRefusal(app_error));
                            return Ok(());
                        }
                        (db::DbInitError::Migration { .. }, Some(app_error)) => {
                            logging::db_migration_failed(&app_error);
                            app.manage(StartupDbRefusal(app_error));
                            return Ok(());
                        }
                        _ => {}
                    }
                    return Err(error.into());
                }
            };
            // Everything after a successful open is the shared tail —
            // `start_database_session` (below): the §9.4 sweep, the
            // DB-022 commit seam, the ERR-001 daily copy, the
            // publication, and the state services over the published
            // database. The recovery commands run the same function
            // over the database they reopen (T-322), so the two open
            // paths cannot drift apart again.
            start_database_session(app.handle(), database);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            // The custom macOS Quit menu item's click (T-402, D-380):
            // the event loop's `RunEvent::MenuEvent` — muda forwards
            // every menu event through the proxy its global handler
            // installs at build time (tauri 2.12.6 `app.rs:
            // 2513-2521`) and the loop hands it to this callback
            // (`app.rs:2755-2775`) — is matched by the item's id
            // and routed to the `sync::close::on_quit_menu_item` seam,
            // the third §9.4 road: the shared decision core answers,
            // and only its `Proceed` row exits (`app.exit(0)` inside
            // the seam — a `code: Some` programmatic exit the
            // `ExitRequested` arm below lets through by design), a
            // live run gets the same `sync://close-confirmation` ask
            // the close road emits, and a pending exit is absorbed
            // silently. The arm is compiled for every DESKTOP
            // platform (the compile coverage the macOS-only install
            // cannot give) and is inert off macOS: the item exists
            // only there, and muda's predefined items emit no menu
            // events at all (muda `items/predefined.rs:316`), so no
            // event this arm could match exists on Windows or Linux.
            #[cfg(desktop)]
            if let tauri::RunEvent::MenuEvent(menu_event) = &event
                && menu_event.id() == sync::close::QUIT_MENU_ITEM_ID
            {
                sync::close::on_quit_menu_item(app_handle);
            }

            // §9.4's other termination road (T-387): the event loop's
            // `RunEvent::ExitRequested` is routed to the
            // `sync::close::on_exit_requested` seam, and every
            // decision but `Proceed` calls `api.prevent_exit()` —
            // during a live run the ask dialog is emitted and the
            // exit held, the close arm's exact table, for the road
            // as tauri delivers it: the last window's destruction
            // (`code: None` — tauri-runtime-wry 2.12.4 `lib.rs:
            // 4262-4275`; while a run holds `main` open that is an
            // exotic destroy the close arm cannot see) and
            // programmatic exits (`code: Some`). A programmatic exit
            // — `AppHandle::exit`, the confirmed flow's own ending,
            // and `restart` — proceeds untouched: holding the
            // machine's own exit would wedge the app forever, and
            // tauri ignores prevention for restarts (tauri 2.12.6
            // `app.rs:88-96`, `ExitRequestApi::prevent_exit`).
            // macOS's Cmd+Q/Dock Quit is NOT on this road — the
            // native `terminate:` path runs tao's
            // `applicationWillTerminate:` straight into
            // `LoopDestroyed`/`RunEvent::Exit`, bypassing this arm.
            // The menubar's Cmd+Q and Quit item take the custom-item
            // road above instead (T-402, D-275's owner ruling (i));
            // the DOCK's Quit stays on the native path — the
            // recorded residual (D-275/D-380; upstream:
            // tauri #13778/#9198/#12978). The seam is
            // code-driven and the wiring source-scan pinned
            // (`sync/close.rs`'s census) because the mock runtime
            // drives no `RunEvent` loop — its `request_exit`, the
            // event's only raiser, is `unimplemented!()`. The build/
            // run split replaces the `Builder::run` shorthand, which
            // is exactly `self.build(context)?.run(|_, _| {})`
            // (tauri 2.12.6 `app.rs:2616-2620`) — the same expect on
            // the same build error, this callback handed the events.
            if let tauri::RunEvent::ExitRequested { code, api, .. } = event
                && sync::close::on_exit_requested(app_handle, code)
                    != sync::close::ExitDecision::Proceed
            {
                api.prevent_exit();
            }
        });
}

/// Publishes the infallible session states before anything
/// that can fail (T-633, D-628) — the setup hook's pre-open
/// half, extracted so the hook itself reads as the spec
/// sequence (layout, config, logging, open, tail). The
/// order and each state's reason are unchanged from the
/// inline block this helper replaced (the per-state comments
/// travel with their `manage` calls below); the macOS Quit
/// menu keeps its position after the close machine's states
/// are managed and before the scan states. A failure aborts
/// the launch through the hook's `Err` (the menu install is
/// the only fallible step — its doc below).
fn manage_parked_states<R: Runtime>(
    app: &tauri::App<R>,
    data_dir: &std::path::Path,
) -> tauri::Result<()> {
    // The resolved root, published for the recovery commands
    // (T-024): they run exactly when the database step below
    // fails, so the one path fact they need must be managed
    // before it can fail — and being a plain value (not a
    // resolver call) is what keeps the IPC tests on temp
    // roots instead of the real user data directory.
    app.manage(data_dirs::DataRoot(data_dir.to_path_buf()));

    // The SEC-003 session allowlist (§5.6, T-073): the folders
    // the user picks in the system dialog this session. Also
    // managed before anything that could fail — the state is
    // infallible, and `dialog_pick_folder` must answer in any
    // mode (recovery included: no database is involved in
    // opening a picker).
    app.manage(session_paths::SessionPaths::new());

    // The updater plugin's liveness witness (UPD-001's startup
    // half, T-134): the plugin was registered by this same
    // builder chain above and initialized during the app build
    // — BEFORE this hook — so by the time this line runs the
    // plugin's state exists and `app.updater()` cannot panic.
    // The marker is managed because that state is PRIVATE to
    // the plugin (2.14.1 `lib.rs`): app code cannot
    // `try_state` it, while `UpdaterExt` PANICS on its
    // absence — and mock-runtime test harnesses genuinely run
    // without the plugin (a `mock_context` app cannot
    // initialize it at all; see `updater::PluginLive`'s docs).
    // The startup check and both updater commands probe this
    // marker first and answer the typed refusal instead of
    // panicking. Infallible, needed in every mode: the
    // marker exists in recovery mode too — on the corrupt
    // launch the hook returns before the tail runs (no
    // startup check happens there), and the marker's consumer
    // arrives when a recovery command reopens the database
    // and runs the shared tail, whose startup check finds it.
    app.manage(updater::PluginLive);

    // T-372's updater cancellation and observability state. Both
    // are infallible and managed in every mode before anything
    // can fail: `update_cancel` must find an empty slot in
    // recovery, and `update_startup_status` must answer
    // `notStarted` there rather than panic or contact the feed.
    app.manage(updater::UpdateCancelSlot::new());
    app.manage(updater::UpdateStartupState::new());

    // The global sync-running flag (SYS-004/MAIN-030, T-105):
    // taken atomically by the sync pipeline's start
    // (§9.4 phase 0 step 1), released by the guard's RAII drop
    // at its finish (phase 4 step 5), and read by the
    // project-changing commands' SYS-005 gate. Managed here
    // for the same reason as the allowlist — infallible,
    // needed in every mode: the gate runs before the
    // `managed_db` honest-recovery answer, so the flag state
    // must exist even in recovery mode, where no sync can run
    // (no database) and the flag simply stays down.
    app.manage(sync::running::SyncRunning::new());

    // The live run's published cancel token (§7.10's
    // `sync_cancel`, §9.4's one cancel point; T-258, D-138's
    // recorded follow-up): `sync_run` publishes the token it
    // drives the pipeline with for the run's lifetime and
    // clears it on every exit (the RAII lease inside
    // `sync_run_with`). Managed beside the flag for the same
    // reason — infallible, needed in every mode: the cancel
    // command (T-120) must FIND the state, and in recovery
    // mode the slot simply stays empty (a sync refuses at
    // phase 0, so there is never a live run to cancel).
    app.manage(sync::state::SyncCancelSlot::new());

    // The write-in-flight gate (§9.4's closing paragraph,
    // T-123/D-219): phase 3's per-project guard announces each
    // §9.5 write unit (the write AND its verdict/stamp
    // transaction) on it, and the `sync_confirm_exit` command
    // waits on it before the exit. Managed beside the slot
    // for the same reason — infallible, needed in every mode:
    // the phase and the command must FIND the state, and in
    // recovery mode it simply stays quiet (no sync can run).
    app.manage(sync::state::SyncWriteGate::new());

    // The close-confirmation flow's one-way latch (T-123,
    // D-219): set by the first `sync_confirm_exit`, read by
    // the close interception. Managed beside the gate for
    // the same reason — infallible, needed in every mode (the
    // interception must FIND the state before the event loop
    // can serve a close; in recovery mode it simply stays
    // down — no dialog exists to confirm).
    app.manage(sync::close::SyncCloseState::new());

    // The custom macOS Quit menu item (T-402, D-380 — D-275's
    // owner ruling (i) of 2026-11-30): the default menu's app
    // submenu, whose tail item is the predefined Quit (the
    // NATIVE `terminate:` that bypasses every §9.4 seam), is
    // replaced by a rebuilt submenu carrying OUR item with
    // the Cmd+Q accelerator, so the menubar's Quit and its
    // key equivalent route through the run call's
    // `MenuEvent` arm into `sync::close::on_quit_menu_item`
    // and the shared §9.4 machine. Installed here — after the
    // machine's states are managed above (the item's handler
    // reads them at click time) and before the corrupt-
    // database recovery return below, so every mode keeps the
    // same menubar (in recovery mode no sync can run, so the
    // item's answer is always the immediate exit — the flag
    // is down by construction). macOS only (rule 3): Windows
    // and Linux carry no app menu at all — tauri installs
    // its default menu on macOS alone (tauri 2.12.6
    // `app.rs:2409-2414`, and this app never sets
    // `Builder::menu`) — so the custom item is absent there a
    // fortiori, and their quit roads are unchanged (the
    // window close's last-window `ExitRequested { code:
    // None }`). A construction refusal
    // aborts the launch through this hook's `Err` — the same
    // failure class tauri's own build treats as fatal (the
    // documented "the app menu ... cannot be created" build
    // error, tauri 2.12.6 `app.rs:2389-2390`).
    #[cfg(target_os = "macos")]
    install_macos_quit_menu(app)?;

    // The live scan's published cancel token (§7.10's
    // `scan_cancel`, T-076): `scan_start` publishes the token
    // it drives the walk with for the scan's lifetime and
    // clears it on every exit (the RAII lease inside
    // `scan_start_with`) — the D-147 slot shape, one step (the
    // slot IS the guard). Managed beside the sync slot for
    // the same reason — infallible, needed in every mode: the
    // cancel command must FIND the state, and in recovery
    // mode the slot simply stays empty (a scan refuses at the
    // settings read — no database).
    app.manage(scan::ScanCancelSlot::new());

    // The session's discovered set (§7.10's `scan_commit`,
    // T-077/D-179): every COMPLETED scan publishes the keys of
    // the repositories it reported here, and the commit admits
    // only those paths — SEC-003's rule for a path the UI
    // sends back from a scan answer (D-100 reserved it). An
    // in-memory set, never persisted; the commit's transaction
    // is the only writer. Managed beside the cancel slot for
    // the same reason — infallible, needed in every mode: the
    // commit and the completed scan must FIND the state, and in
    // recovery mode it simply stays empty (a scan refuses at
    // the settings read — no database — before it could
    // publish, and the commit refuses at the database).
    app.manage(scan::ScanFindings::new());

    // The availability session cache (D-09/DB-032, T-079):
    // the last D-084 verdicts per active project, plus the
    // in-flight slot that coalesces overlapping rechecks.
    // Managed here for the same reason as the allowlist —
    // infallible, needed in every mode (window events start
    // only after this hook, and in recovery mode the recheck
    // answers the honest `NoDatabase` error over it instead
    // of panicking on a missing lookup).
    app.manage(availability::AvailabilityState::new());

    // The dirty-flag session cache (DB-021/DB-022, T-101):
    // the last known dirty verdicts per active project, the
    // capacity-1 trigger bus behind the 150 ms debounce, and
    // the pass counter. Managed here for the same reason as
    // the availability cache — infallible, needed in every
    // mode (the commit hook reads it through the managed
    // state at fire time, and in recovery mode it exists
    // unused until the recovery arms it). The bus's
    // receiving half is parked in `StateServices` (below)
    // for the shared tail — the pair travels together
    // because the channel is the state's own coalescing
    // seam.
    let (dirty_state, dirty_triggers) = dirty_recalc::DirtyState::new();
    app.manage(dirty_state);

    // The file-watch session cache (§5.7, T-102): the last
    // externally-changed/target-deleted verdicts per project
    // and the command bus's sending half. Managed here for
    // the same reason as the dirty cache — infallible, needed
    // in every mode (the availability listener and the pump
    // thread clone the sending half through the managed
    // state, and in recovery mode it exists unused until the
    // recovery arms it). The bus's receiving half is parked
    // with the dirty one.
    let (file_watch_state, file_watch_commands) = file_watch::FileWatchState::new();
    app.manage(file_watch_state);
    // The parked start of the state services (T-322): both
    // receiving halves wait here as managed state until a
    // database is published — on the healthy path a few steps
    // below, in recovery mode until `db_recreate`/
    // `db_restore_backup` reopens one. Managed with the
    // states that own the buses, before anything that can
    // fail: the tail reads it, and a hook returning early must
    // not drop it.
    app.manage(StateServices::parked(dirty_triggers, file_watch_commands));
    Ok(())
}

/// Installs the custom macOS Quit menu item (T-402, D-380) — D-275's
/// owner ruling (i) of 2026-11-30: the default menu's app submenu,
/// whose tail item is the predefined Quit (the NATIVE `terminate:`
/// that bypasses every §9.4 seam), is REPLACED by a rebuilt submenu
/// whose last item is OURS — id [`sync::close::QUIT_MENU_ITEM_ID`],
/// the Cmd+Q key equivalent the native item carried (muda's
/// predefined Quit pins `CMD_OR_CTRL+KeyQ`, muda
/// `items/predefined.rs:669`; the custom spelling `Cmd+Q` parses to
/// the same `Modifiers::META`, muda `accelerator/mod.rs:251`) — so
/// the menubar's Quit and its key equivalent route through the run
/// call's `MenuEvent` arm into [`sync::close::on_quit_menu_item`] and
/// the shared §9.4 machine, never the native terminate path.
///
/// The rebuild, not item surgery: a predefined item's public `kind()`
/// names only its CLASS (`MenuItemKind::Predefined`, muda
/// `items/predefined.rs:31-33`) — WHICH predefined item it is (Quit
/// vs About) lives in muda-internal state (`pub(crate)
/// PredefinedMenuItemState.predefined_item_type`, `:22-27`) and its
/// id is auto-generated (`:303`), so the native Quit among the
/// default's items cannot be identified in place except by position
/// or title — both recipe accidents (positional `remove_at` exists,
/// tauri `submenu.rs:333`, but couples the fix to the recipe's item
/// order). The app submenu is instead rebuilt from the SAME public
/// constructors the default recipe uses (tauri 2.12.6
/// `menu/menu.rs:176-194`), with
/// our item in the predefined one's place: the native quit simply
/// never lands in the served menu. The remaining submenus
/// (File/Edit/View/Window/Help) stay `Menu::default`'s own — About,
/// Edit and Window cannot regress by construction. The first
/// menubar menu is the app menu (AppKit's convention, the default
/// recipe's own construction), so the replacement is a
/// remove-and-prepend on position 0.
///
/// `set_menu` installs the result the documented way: it removes the
/// previous menu and re-runs tauri's own `init_app_menu`
/// (`init_for_nsapp` plus the Window/Help submenu roles, tauri
/// 2.12.6 `app.rs:1005-1010, 2654-2669`), and every menu operation
/// here runs synchronously on the main thread the loop is already
/// serving (setup runs inside `Ready`, tauri 2.12.6 `app.rs:1443`;
/// main-thread messages dispatch inline, tauri-runtime-wry 2.12.4
/// `lib.rs:259-269`). A refusal aborts the launch through `setup`'s
/// `Err` — the same failure class tauri's own build treats as fatal
/// ("the app menu ... cannot be created", `app.rs:2389-2390`): the
/// logging facade has no menu event, and a silent fallback to the
/// unguarded native Quit would hide the D-275 gap instead of closing
/// it.
///
/// macOS only (rule 3): Windows and Linux carry no app menu at all —
/// tauri installs its default menu on macOS alone (tauri 2.12.6
/// `app.rs:2409-2414`; this app never sets `Builder::menu`) — so the
/// item is absent there a fortiori, and the run call's `MenuEvent`
/// arm (compiled for every desktop) is inert without it (muda's
/// predefined items emit no menu events, muda
/// `items/predefined.rs:316`).
#[cfg(target_os = "macos")]
fn install_macos_quit_menu<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    let handle = app.handle();
    let menu = tauri::menu::Menu::default(handle)?;
    // The app submenu — the menubar's first menu on macOS, the
    // default recipe's own construction. `Menu::default` builds it
    // with the predefined Quit as its last item; the replacement
    // below carries every default item but that one, ours in its
    // place. A first menubar item that is not a submenu is a
    // default-recipe break upstream; the honest answer is the abort
    // documented above, not a silently unguarded menubar.
    let Some(default_app_menu) = menu
        .items()?
        .first()
        .and_then(|kind| kind.as_submenu())
        .cloned()
    else {
        return Err(tauri::Error::UnexpectedMenuKind);
    };
    // The About metadata, rebuilt exactly as `Menu::default` builds
    // it (tauri 2.12.6 `menu/menu.rs:144-150`): the item the recipe
    // would have served, minus the recipe's Quit.
    let about_metadata = tauri::menu::AboutMetadata {
        name: Some(handle.package_info().name.clone()),
        version: Some(handle.package_info().version.to_string()),
        copyright: handle.config().bundle.copyright.clone(),
        authors: handle.config().bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    // The custom Quit item: the id the run call's `MenuEvent` arm
    // matches, the Cmd+Q key equivalent, and the title in the native
    // item's own macOS form ("Quit <name>", muda
    // `items/predefined.rs:479`) — spelled from the tauri-side
    // package name (the same name the recipe's submenu title uses; a
    // localized or renamed bundle could show a different app name in
    // the native form — cosmetic, and the manual smoke list checks
    // the shape by hand). A parse failure of the accelerator is
    // silently swallowed by tauri's constructor (`menu/normal.rs:
    // 34,65`), so the literal is pinned by the wiring census in
    // `sync/close.rs`.
    let quit = tauri::menu::MenuItem::with_id(
        handle,
        sync::close::QUIT_MENU_ITEM_ID,
        format!("Quit {}", handle.package_info().name),
        true,
        Some("Cmd+Q"),
    )?;
    // The replacement app submenu: the default recipe's item list
    // with the predefined Quit swapped for ours — every standard
    // item (About, Services, Hide, Hide Others) kept in place.
    let app_menu = tauri::menu::Submenu::with_items(
        handle,
        handle.package_info().name.clone(),
        true,
        &[
            &tauri::menu::PredefinedMenuItem::about(handle, None, Some(about_metadata))?,
            &tauri::menu::PredefinedMenuItem::separator(handle)?,
            &tauri::menu::PredefinedMenuItem::services(handle, None)?,
            &tauri::menu::PredefinedMenuItem::separator(handle)?,
            &tauri::menu::PredefinedMenuItem::hide(handle, None)?,
            &tauri::menu::PredefinedMenuItem::hide_others(handle, None)?,
            &tauri::menu::PredefinedMenuItem::separator(handle)?,
            &quit,
        ],
    )?;
    // The swap: the default's app submenu (native Quit included)
    // leaves the menubar, ours takes its first position — the app
    // menu is positional on macOS, AppKit's own convention.
    menu.remove(&default_app_menu)?;
    menu.prepend(&app_menu)?;
    // The install: `set_menu` removes the default menu tauri's build
    // installed and runs its own `init_app_menu` over the new one —
    // the documented replacement path (tauri 2.12.6 `app.rs:981-1010`).
    app.set_menu(menu).map(|_| ())
}

/// Builds the `main` window from its `tauri.conf.json` declaration,
/// with the navigation allow-list attached (T-602, D-570).
///
/// The declaration is found by label, not position — the array may
/// grow (the UI-002 modal windows are planned), and a missing `main`
/// window is a config-integrity failure that aborts the launch
/// through the setup hook's `Err` (the typed
/// [`tauri::Error::WindowNotFound`], the same abort class a
/// config-window build failure had before `create: false`). The
/// window itself is built exactly as tauri's own config pass would
/// build it (`WebviewWindowBuilder::from_config`) — same label,
/// title, sizes, `preventOverflow` — with one addition the config
/// path cannot express: `on_navigation`, the closure that decides
/// every top-level navigation. The closure delegates to
/// [`is_app_origin`] with the dev URL the config carries in dev
/// builds (`cfg!(dev)` — the alias tauri-build emits into this
/// crate — gates it, so a production build never admits the dev
/// server's origin); `build()` is what sends the creation to the
/// event loop, so a failure surfaces here, not later at first
/// paint.
fn create_main_window<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    let handle = app.handle();
    let Some(window) = handle
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
    else {
        // A config without the `main` window declaration: nothing
        // this hook could open, and every mode below expects a
        // window — the honest abort, not a silent headless session.
        return Err(tauri::Error::WindowNotFound);
    };
    // The dev URL enters the allow-list only in dev builds (D-570
    // reading 3): read from the merged config, never hardcoded —
    // `cfg!(dev)` is tauri-build's alias, so a release build passes
    // `None` and the dev origin stays refused there.
    let dev_url = if cfg!(dev) {
        handle.config().build.dev_url.clone()
    } else {
        None
    };
    tauri::WebviewWindowBuilder::from_config(handle, &window)?
        .on_navigation(move |url| is_app_origin(url, dev_url.as_ref()))
        .build()
        .map(|_| ())
}

/// The navigation allow-list (T-602, D-570): `true` only for the
/// origins the app itself is served from.
///
/// Admitted, under either production spelling of the embedded-assets
/// origin (`protocol::origin`, tauri 2.12.6 `src/protocol/mod.rs:
/// 32-40`): `tauri://localhost` (macOS, Linux) and
/// `http://tauri.localhost` (Windows, Android) — matched by scheme
/// and host, port-free (custom-protocol origins carry no port) and
/// path-free (any path under the origin is the app's own document;
/// the initial load and reloads carry real paths). Admitted in dev
/// builds only: the dev server's origin, matched by scheme, host and
/// port — a different port is a different origin, and the dev URL is
/// whatever `build.devUrl` says (passed in by the caller, `None` in
/// production).
///
/// Everything else is refused — `https://example.com`, an
/// `http://tauri.localhost.evil.example` suffix trick, a
/// `tauri://`-schemed URL with a foreign host, the assets hosts
/// WITH a port (`tauri://localhost:9999` is a different URL — on
/// `http` a loopback network address), the dev origin with the
/// wrong port or in a production build, `mailto:`, `file:`,
/// `about:`, every scheme a hostile link could carry. The list is
/// deliberately exactly these origins: `https://tauri.localhost`
/// (the `useHttpsScheme` spelling) is NOT admitted — this config
/// never sets that key, and if it ever does the first navigation is
/// refused and the window opens blank: a loud failure D-570 points
/// at, not a silent widening here.
fn is_app_origin(url: &tauri::Url, dev_url: Option<&tauri::Url>) -> bool {
    match (url.scheme(), url.host_str()) {
        // The embedded-assets origin, both platform spellings — and
        // portless, as the origin is: a custom-protocol URL with a
        // port (`tauri://localhost:9999`, `http://tauri.localhost:9999`)
        // is a DIFFERENT URL, not this origin, and is refused (the
        // review's round-1 P2-2: on `http` it would be a loopback
        // network URL, whatever local server listens there).
        ("tauri", Some("localhost")) | ("http", Some("tauri.localhost"))
            if url.port().is_none() =>
        {
            true
        }
        // The dev server's origin, when the caller carries one.
        _ => matches!(
            dev_url,
            Some(dev)
                if url.scheme() == dev.scheme()
                    && url.host_str() == dev.host_str()
                    && url.port() == dev.port()
        ),
    }
}

/// The session's state services — the dirty recalculation, the
/// target-file watch, the availability recheck and the daily
/// retention task — and their one-shot start.
///
/// The two bus-driven services (dirty, watch) are started from the
/// RECEIVING halves of the buses their managed states own
/// ([`dirty_recalc::DirtyState`], [`file_watch::FileWatchState`]).
/// Those states are managed before anything that can fail, in every
/// mode, so the halves must outlive the `setup` hook's recovery-mode
/// return: they are parked here, as managed state, until a database
/// is published for them — on the healthy path moments later, in
/// recovery mode until `db_recreate`/`db_restore_backup` reopens one
/// (T-322: before it, the halves died with the hook, and a recovered
/// session ran without its services until a restart).
///
/// The take is the session's "armed exactly once" fact:
/// [`start_database_session`] spends the pair in the call that
/// publishes the session's database — and only in that call — and
/// arms the services over it; a later call finds a database already
/// managed (tauri keeps the first of a type) and stops before the
/// take. The shape is tauri's own recommendation — a managed value
/// cannot be safely replaced (`Manager::manage` keeps the first of a
/// type and answers `false`; `unmanage` is unsafe, and its docs name
/// `Mutex<Option<_>>` + `Option::take` as the supported way; tauri
/// 2.12.6, `src/state.rs` `StateManager::set` and `src/lib.rs`
/// `Manager::unmanage`).
///
/// The lock guards only the swap-out: a short synchronous critical
/// section with no `.await` to cross (both callers run the tail
/// synchronously — the hook before the event loop serves a command,
/// the recovery command under its own `RECOVERY_OPERATION` gate).
pub(crate) struct StateServices {
    /// The parked receiving halves of the dirty-trigger bus and the
    /// watch command bus — `None` once the session is armed.
    parked: std::sync::Mutex<
        Option<(
            tauri::async_runtime::Receiver<dirty_recalc::Trigger>,
            tauri::async_runtime::Receiver<file_watch::Command>,
        )>,
    >,
}

impl StateServices {
    /// Parks the two receiving halves for the shared tail — called
    /// where the buses are created, before anything that can fail.
    pub(crate) fn parked(
        dirty_triggers: tauri::async_runtime::Receiver<dirty_recalc::Trigger>,
        file_watch_commands: tauri::async_runtime::Receiver<file_watch::Command>,
    ) -> Self {
        Self {
            parked: std::sync::Mutex::new(Some((dirty_triggers, file_watch_commands))),
        }
    }

    /// Takes the parked halves: `Some` on the session's first — and
    /// only — start, `None` once the services are armed.
    fn take_parked(
        &self,
    ) -> Option<(
        tauri::async_runtime::Receiver<dirty_recalc::Trigger>,
        tauri::async_runtime::Receiver<file_watch::Command>,
    )> {
        session_state::SessionState::lock_recovering(&self.parked, "StateServicesParked").take()
    }
}

/// The typed DB-open refusal a startup parked for the session
/// (T-440, D-397): the `E_DB_TOO_NEW` verdict (DB-004) or the
/// rolled-back-migration verdict with its copy (UPD-004) — the two
/// init failures whose `DbInitError::app_error()` is a typed §10
/// user situation. Managed by the `setup` hook in exactly that
/// failure arm (after everything infallible is already managed), and
/// read by [`app_support::managed_db`] between the managed `Db` and the
/// anonymous `NoDatabase` fallback, so every database command in
/// this session answers the refusal the startup actually met —
/// "update the app" / "install the previous version" — instead of
/// the recovery-mode question mark. The corruption verdict parks
/// NOTHING (its §10 effect is the recovery screen, which the
/// no-database fallback alone carries); a migration failure without
/// a copy and a generic open failure park nothing either (no typed
/// user situation exists — they keep the D-027 abort).
///
/// A plain wrapper (the [`data_dirs::DataRoot`] shape): the value is
/// the envelope [`db::DbInitError::app_error`] built, never composed
/// here, so the wire form stays the producer's alone. Once a database
/// runs, the slot is shadowed by construction — `managed_db` reads
/// the `Db` first, and tauri keeps the first of a type so a recovery
/// command's publication simply wins (there is no `unmanage`; D-186
/// records the same fact for `StateServices`).
pub(crate) struct StartupDbRefusal(pub(crate) crate::errors::AppError);

/// Brings a freshly opened database into the session — the one tail
/// every open path runs after a successful [`db::Db::open`]: the
/// `setup` hook for a healthy launch, and the recovery commands for
/// the database `db_recreate`/`db_restore_backup` reopened (T-322;
/// the same function, so neither path can lag the other again).
///
/// The order is load-bearing and pinned by the `lib.rs` source scans
/// (`db_tests.rs`, `ipc_tests.rs`):
///
/// 1. **The §9.4 crash-recovery sweep** ("Recovery after a crash",
///    T-258): every `running` run row a dead process left is marked
///    `interrupted` — synchronously, before the event loop can serve
///    a command. On the startup path this is the moment every
///    `running` row is a corpse by definition (no command of this
///    process holds the flag yet), which a deferred pass could not
///    promise (a spawned sweep could race this process's own first
///    sync and mark a LIVE run); on the recovery path no run can be
///    live either — no database was managed until this command. The
///    per-project rows and the project stamps stay exactly as the
///    crash left them (§9.4: "the project status already reflects
///    what was written"; T-F3), and the hashes' recalculation is the
///    DB-022 startup pass below (T-101). Deliberately BEFORE the
///    commit hook: the marking touches only run rows, which the
///    scoped trigger ignores in any case (T-637/D-625) — the order
///    keeps the housekeeping ahead of the armed seam regardless. A
///    refusal degrades like the housekeeping steps (logged through
///    the facade, the session continues — D-046/D-054): the corpse
///    rows stay `running`, the next start retries the idempotent
///    sweep. Zero corpses (the normal case) logs nothing.
/// 2. **The DB-022 commit seam** (T-101): every transaction that
///    commits having touched a build-input table (T-637/D-625)
///    drops one trigger permit onto the dirty-recalc bus, which
///    debounces it 150 ms and recalculates.
///    Installed on the `mut` handle before the database is managed
///    and the first operation can run — `set_commit_hook`'s
///    `&mut self` is the proof nothing is in flight while the hook
///    appears.
/// 3. **The ERR-001 daily backup** (spec §10): after the database is
///    open and migrated, one `VACUUM INTO` copy per UTC day
///    (`db-backups/daily-YYYYMMDD.sqlite3`), the newest 7 kept —
///    idempotent within a day, decided by the file name. A fresh
///    first launch gets its copy too ("at every startup"): a cheap
///    copy of the empty database is an honest baseline for the day.
///    Degrade, never abort (DECISIONS.md D-046): the daily copy is
///    extra reliability, not a precondition — a failure is logged
///    through the facade and the session continues (unlike a failed
///    pre-migration copy, D-038). An existing same-day copy gets no
///    line: it is the idempotent no-op, and a line per restart would
///    only repeat itself.
/// 4. **The publication** — `app.manage(database)`: from here every
///    database command finds the handle.
/// 5. **The state services** over the published database, in an order
///    of their own (each step's reason is at the step).
/// 6. **The UPD-001 startup update check** (T-134, from the seam
///    D-239 documented): spawned at the tail's end, gated by §6.5's
///    `update.check_on_start` through the managed database — the
///    one network-touching startup step, and therefore the most
///    emphatically spawned one (never awaited; §12.2).
///
/// Infallible by contract: nothing here can fail the open that
/// succeeded — every refusal degrades through the facade. One-shot
/// per session: the callers' own guards make a second call
/// unreachable (the hook runs before any command; the recovery
/// command takes its operation gate first and refuses under it while
/// a database runs), and the tail holds that line on its own — a
/// call that finds a database already managed stops there, dropping
/// the handle it was handed unpublished and arming nothing, because
/// the parked start is spent only by the call that publishes.
///
/// Blocking by content (SQL, `VACUUM INTO`, the watcher's start):
/// the hook runs it on the main thread before the event loop, the
/// recovery command inside its `spawn_blocking` closure (SYS-001).
///
/// # Panics
///
/// Panics if [`StateServices`], [`dirty_recalc::DirtyState`] or
/// [`availability::AvailabilityState`] is not managed — impossible
/// in production: the `setup` hook manages all four before the open
/// can fail into recovery mode, and a test harness that forgets one
/// is a broken fixture, not a state to run on. (The two
/// [`file_watch::FileWatchState`] seams — `listen_availability` and
/// `spawn_service`'s task — resolve their state through
/// `SessionState::missing` and report a missing state on the
/// file-watch §10 edge instead of panicking, T-738/D-662.) Also
/// panics if the parked start is already spent at a successful
/// publication — only this function spends it, right after
/// publishing, so that is a broken composition of the module, not a
/// data condition.
pub(crate) fn start_database_session<R: Runtime>(app: &AppHandle<R>, mut database: db::Db) {
    match database.mark_interrupted_runs(&eunomia_store::values::now_utc()) {
        Ok(0) => {}
        Ok(count) => logging::sync_runs_interrupted(count),
        Err(error) => logging::sync_runs_interrupt_failed(error.code),
    }
    database.set_commit_hook(dirty_recalc::commit_hook(app.clone()));
    match database.ensure_daily_backup(jiff::Timestamp::now()) {
        Ok(eunomia_store::storage::DailyBackupOutcome::Written(path)) => {
            logging::db_backup_daily(&path);
        }
        Ok(eunomia_store::storage::DailyBackupOutcome::AlreadyPresent(_)) => {}
        Err(error) => logging::db_backup_daily_failed(&error),
    }
    // §6.3's startup invariant check (T-131, DB-017): the consistency
    // sweep beside the open-time corruption gate — every DB-010…016
    // data check over the session's database, each found violation
    // journaled at the error level (diagnostic visibility, the
    // file-log mirror naming rule and row) inside the one
    // `Db::run_with_mirror` transaction. **Degrade, never abort** —
    // the tail's own D-046/D-054 posture and DB-017's "no automatic
    // repair": a violation is a recorded fact, the launch continues
    // (the diagnostics answer is `db_verify`'s, on demand); a failure
    // of the check itself logs through the facade and the launch
    // continues too. After the daily copy above (the copy stays the
    // day's as-found snapshot — the entries it writes come after it)
    // and after the commit hook (its journal writes ride the seam
    // like every writer's).
    if let Err(error) = db_verify::startup_check(&database) {
        logging::db_verify_failed(&error);
    }
    // The retention task's handle is cloned AFTER the hook, the
    // shape the hook always had: the hook is a per-clone field of `Db`
    // (`Db::set_commit_hook`), so a clone taken earlier would run the
    // task's writes outside the commit seam. Nothing observable rides
    // on it today — the prunes touch the journal and the runs, not the
    // build's inputs, so the pass they trigger diffs empty — but every
    // writer of the session's database goes through the same seam.
    let retention_db = database.clone();
    let published = app.manage(database);
    if !published {
        // A database is already managed — unreachable through both
        // callers: the hook runs once, and the recovery command
        // refuses while a database runs, under the operation gate it
        // takes first, so no recovery can slip between that refusal's
        // check and this publication. tauri kept the FIRST handle of
        // the type; this one is dropped here, unpublished, and the
        // services the first call armed stay the session's.
        return;
    }
    // A successful publication is the session's first, and only this
    // function takes the parked start — right here — so the halves
    // are there. (Taken AFTER the publication, never before: a start
    // is spent only by the call that publishes a database and arms
    // over it.)
    let (dirty_triggers, file_watch_commands) = app.state::<StateServices>().take_parked().expect(
        "the parked service start is spent only by the call that published the session's database",
    );
    // DB-022's startup recalculation point (T-101): the service task
    // over the trigger bus, spawned — not awaited — so the set-L
    // build pass cannot hold the launch (SYS-001; NFR-002's startup
    // budget). The spawn sends the startup trigger itself, before
    // the retention task's first cleanup can occupy the bus's one
    // permit with a debounced Commit (either way exactly one pass
    // runs — the coalescing). The pass emits `state://dirty` only
    // for projects found dirty against the clean baseline (OUT-013's
    // startup warning; `dirty_recalc.rs` module docs); a failure
    // records nothing and waits for the next trigger (at-least-once).
    dirty_recalc::spawn_service(app.clone(), dirty_triggers);
    // §5.7's watch service (T-102): subscribe to the availability
    // event FIRST — the listener must exist before the startup
    // recheck below can emit, or the session's first verdicts would
    // miss it — then spawn the service with the SYS-007 debounce. A
    // watcher backend that fails to start degrades: no watching this
    // session, the launch unaffected (SYS-010's no-crash posture; the
    // facade warning line is logged in the arm below, D-155).
    file_watch::listen_availability(app);
    if let Err(init) =
        file_watch::spawn_service(app.clone(), file_watch_commands, file_watch::DEBOUNCE)
    {
        // The degrade is total but no longer silent: the bus's
        // receiving half was dropped with the refusal, later
        // `try_send`s fail harmlessly, and the app runs without
        // external-change detection until restart — the one-line warn
        // the logging follow-up owed (D-137's follow-up 1, D-155).
        logging::file_watch_init_failed(&init);
    }
    // The LOG-006 retention task (spec §7.7, §6.4): journal and
    // sync-run cleanup by the settings limits — the startup run fires
    // immediately inside the spawned task, then once a day.
    // Deliberately *after* the publication and after the ERR-001
    // daily copy above: the copy is the day's recovery point of the
    // state as the app found it, housekeeping shrinks it afterwards,
    // and commands keep answering through the whole pass — the
    // executor serializes them on the one connection behind the
    // prune's single transaction, a bounded queue rather than a
    // hang. A failure degrades exactly like the daily copy's — logged
    // through the facade, the launch unaffected (D-054).
    retention::spawn_daily_cleanup(retention_db);

    // DB-032's startup check point (D-09, T-079): one availability
    // recheck of every active project, spawned — not awaited — so
    // four metadata probes per project over possibly dead drives
    // cannot hold the launch (SYS-001; NFR-002's startup budget).
    // Deliberately the LAST service step: the event is mounted (the
    // hook's first line), the database is managed (the recheck reads the
    // project list through its executor), the diff cache exists, and
    // the watch listener above is registered. The pass emits
    // `state://project-availability` only when some project is found
    // unavailable (the baseline rule — `availability.rs` module
    // docs); a failure is logged through the facade, never fatal.
    availability::spawn_recheck(app.clone());
    // UPD-001's startup half (§7.9: "Update check at startup (if
    // turned on in settings)"), landed from the seam D-239 marked
    // here: the check belongs at the tail's end (the task card's
    // order closes the startup sequence with it), reads its
    // enablement through the managed database (§6.5's
    // update.check_on_start, the same state every command reads), and
    // is spawned — never awaited: a network round-trip on the launch
    // path would breach the same NFR-002 window budget the passes
    // above are spawned for (§12.2). The spawned task probes the
    // updater plugin's liveness first (the `PluginLive` witness the
    // hook manages — mock-runtime harnesses run without the plugin),
    // then runs the same check the `update_check` command serves
    // (`updater.rs`); its failure is logged with its §10 code and the
    // launch is unaffected (E_UPDATE_FAILED's "work continues").
    // Dropped join handle: production never waits on it (the
    // `availability::spawn_recheck` shape — the task runs on).
    updater::spawn_startup_check(app.clone());
}

// T-741's shared DB-002 tick wait (D-668): one `#[cfg(test)]` home
// for the app test suites instead of per-file copies.
#[cfg(test)]
mod test_clock;

#[cfg(test)]
mod config_tests;

#[cfg(test)]
mod updater_tests;

#[cfg(test)]
mod db_tests;

#[cfg(test)]
mod errors_tests;

#[cfg(test)]
mod store_errors_tests;

#[cfg(test)]
mod layering_tests;

#[cfg(test)]
mod recovery_tests;

#[cfg(test)]
mod ipc_tests;

#[cfg(test)]
mod dirty_recalc_tests;

#[cfg(test)]
mod sync_phase0_tests;

#[cfg(test)]
mod sync_phase1_tests;

#[cfg(test)]
mod sync_phase2_tests;

#[cfg(test)]
mod sync_phase3_tests;

#[cfg(test)]
mod sync_phase4_tests;

// T-126's cross-phase suite: the whole §9.4 pipeline on temporary Git
// repositories in all three schemes. Registered here, beside the phase
// suites, since T-341; it lived under a `#[path]` attribute inside
// `sync_phase4_tests` only because this block was a sibling task's
// frozen zone when the suite landed (DECISIONS.md D-183).
#[cfg(test)]
mod sync_pipeline_tests;

// T-130's kill suite: §15.2's T-F2/T-F3 and NFR-024's between-phases
// window — the real `sync_run` command inside a child process of this
// same test binary, force-killed inside the fault-injection pause
// windows (DECISIONS.md D-226).
#[cfg(test)]
mod sync_kill_tests;

#[cfg(test)]
mod scan_tests;

#[cfg(test)]
mod library_tests;

#[cfg(test)]
mod variants_tests;

#[cfg(test)]
mod headings_tests;

#[cfg(test)]
mod assignments_tests;

#[cfg(test)]
mod project_archive_tests;

#[cfg(test)]
mod project_build_preview_tests;

#[cfg(test)]
mod project_relink_tests;

#[cfg(test)]
mod project_restore_tests;

#[cfg(test)]
mod project_target_path_tests;

#[cfg(test)]
mod project_update_tests;

#[cfg(test)]
mod revisions_tests;

#[cfg(test)]
mod backups_tests;

#[cfg(test)]
mod db_verify_tests;

// T-132's startup-sequence suite: the §5.5 order pins, the two
// integration batteries (empty and existing database, over the real
// open path), and the §12.2 window-ready budget on set L; T-140's
// memory row joined it (the Linux-gated fresh-process RSS
// measurement on the same L world).
#[cfg(test)]
mod startup_tests;

#[cfg(test)]
mod tests {
    use super::*;

    /// The navigation allow-list table (T-602, D-570): every URL the
    /// `on_navigation` closure will ever be asked about, through the
    /// pure function the closure delegates to. The table is the
    /// policy's whole surface — the app's own origins under both
    /// production spellings (with paths: the initial load and
    /// reloads carry real paths), the dev URL (read from
    /// `tauri.conf.json`, as the dev build reads it) and the same
    /// URL with a path, admitted only with the dev pass, and the
    /// refusals: remote http(s), the `tauri.localhost` host-suffix
    /// trick, the https spelling of the assets origin
    /// (`useHttpsScheme` is never set here), a same-scheme foreign
    /// host, the assets origin WITH a port (round 1's P2-2), the
    /// dev origin's host with a wrong port, with no port, or with a
    /// foreign host, and the classic hostile schemes a preview link
    /// could carry. Mutating the predicate to `true` (or loosening
    /// one arm) turns this red — that is the test's falsifiability
    /// proof.
    #[test]
    fn the_navigation_allow_list_admits_only_the_app_origins() {
        // Arrange: the dev URL exactly as a dev build reads it —
        // from the same config file the app is built from
        // (`build.devUrl`), not a hand-typed literal, so a port
        // change in the config moves the fixture with it (the
        // round-1 review's P3-2) — and a URL parser helper.
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json must parse as JSON");
        let dev_url: tauri::Url = conf["build"]["devUrl"]
            .as_str()
            .expect("tauri.conf.json must carry build.devUrl")
            .parse()
            .expect("build.devUrl must parse as a URL");
        let url = |raw: &str| -> tauri::Url {
            raw.parse()
                .unwrap_or_else(|error| panic!("`{raw}` must parse as a URL: {error}"))
        };

        // Assert: the admitted URLs — the embedded-assets origin
        // under both spellings, with and without paths, in BOTH
        // modes (production never loses its own origins); the dev
        // URL and the same URL with a path, only when the dev URL
        // is carried (the dev build's pass).
        for raw in [
            "tauri://localhost".to_owned(),
            "tauri://localhost/index.html".to_owned(),
            "http://tauri.localhost/".to_owned(),
            "http://tauri.localhost/index.html".to_owned(),
        ] {
            let allowed = &url(&raw);
            assert!(
                is_app_origin(allowed, None) && is_app_origin(allowed, Some(&dev_url)),
                "`{raw}` is the app's own origin and must be admitted, \
                 with or without a dev URL: production never refuses \
                 its own assets origin"
            );
        }
        for raw in [
            dev_url.as_str().to_owned(),
            dev_url
                .join("index.html")
                .expect("joining a path onto the dev URL must work")
                .to_string(),
        ] {
            assert!(
                is_app_origin(&url(&raw), Some(&dev_url)),
                "`{raw}` is the dev server's origin and must be admitted \
                 in a dev build"
            );
            assert!(
                !is_app_origin(&url(&raw), None),
                "`{raw}` must stay refused without the dev pass: a \
                 production build never admits the dev server"
            );
        }

        // Assert: the refused URLs — none of them may pass in either
        // mode. Remote pages in both schemes; the host-suffix
        // forgery (`tauri.localhost.evil.example` is NOT the
        // `tauri.localhost` host); the `useHttpsScheme` spelling of
        // the assets origin (never enabled by this config); the
        // `tauri` scheme with a foreign host; the assets origin WITH
        // A PORT (a different URL — on `http` a loopback network
        // URL, round 1's P2-2); the dev origin's host with a wrong
        // port, with no port, or with a foreign host; and the
        // schemes a hostile preview link could carry.
        for raw in [
            "https://example.com/",
            "http://example.com/",
            "http://tauri.localhost.evil.example/",
            "https://tauri.localhost/",
            "tauri://other-host/",
            "http://tauri.localhost:9999/",
            "tauri://localhost:9999/",
            "http://localhost:9999/",
            "http://localhost/",
            "http://sub.localhost/",
            "mailto:someone@example.com",
            "about:blank",
            "javascript:alert(1)",
            "data:text/html;base64,PHNjcmlwdD4=",
            "file:///etc/passwd",
        ] {
            let refused = &url(raw);
            assert!(
                !is_app_origin(refused, None) && !is_app_origin(refused, Some(&dev_url)),
                "`{raw}` is not an app origin and must be refused by \
                 the navigation allow-list, in either mode"
            );
        }
    }

    /// Regenerates `src/bindings.ts` so `cargo test` keeps the committed
    /// bindings in sync with the Rust command definitions. Run
    /// `cargo test -p eunomia-sync` after changing any command, then commit
    /// the updated file.
    ///
    /// The export is followed by an equality check: the file is read back
    /// after the export and compared with the content `include_str!`
    /// embedded at compile time (before this test rewrote the working-tree
    /// copy). A developer who changed the Rust contract but has not
    /// regenerated `src/bindings.ts` sees the test red on that first run —
    /// the same run performs the regeneration, so repeating it is green;
    /// CI, which compiles the committed file before any export, stays red
    /// until the regenerated file is committed. Without the check the test
    /// would silently rewrite the file and stay green (D-034; tightened in
    /// the T-013 review).
    #[test]
    fn export_bindings_are_up_to_date() {
        specta_builder()
            .export(Typescript::default(), "../src/bindings.ts")
            .expect("Failed to export typescript bindings");
        let on_disk = std::fs::read_to_string("../src/bindings.ts")
            .expect("the exported bindings file must be readable");
        // EOL-normalized on both sides: a Windows checkout translates
        // text files to CRLF (the runner's git runs autocrlf), so the
        // compile-time `include_str!` bytes carry CRLF while the
        // exporter writes LF — the staleness check is about the
        // bindings CONTENT, not the checkout's line endings.
        assert_eq!(
            on_disk.replace("\r\n", "\n"),
            include_str!("../../src/bindings.ts").replace("\r\n", "\n"),
            "src/bindings.ts is stale: the committed bindings differ from \
             what the registered commands and types generate — commit the \
             regenerated file"
        );
    }

    /// The core canonical forms bridge's TypeScript side (T-684,
    /// D-655): the committed bindings export the core vocabulary types
    /// themselves with their canonical serde literals/shapes, and the
    /// wire DTOs consume them (no shell mirror type left). The oracle
    /// is the canonical serde form — the literals below are the
    /// schema's §6.2/§6.5/DB-040 words, not a re-echo of the
    /// generator: a DTO field reverting to `string`, a Type derive
    /// dropped from core, or a shell mirror enum returning reddens it
    /// once the bindings are regenerated.
    #[test]
    fn bindings_export_the_core_vocabulary_types() {
        let raw = include_str!("../../src/bindings.ts").replace("\r\n", "\n");
        // Comments stripped first: specta exports the Rust doc
        // comments (examples included, semicolons and all), and the
        // type-shape comparison must see only the type.
        let mut bindings = String::with_capacity(raw.len());
        let mut rest = raw.as_str();
        while let Some(open) = rest.find("/*") {
            bindings.push_str(&rest[..open]);
            let close = rest[open..]
                .find("*/")
                .expect("bindings.ts has an unterminated block comment");
            rest = &rest[open + close + 2..];
        }
        bindings.push_str(rest);

        // One `export type <name> = <body>;` body, whitespace removed —
        // the shape comparison is about the type, not its formatting.
        let definition = |name: &str| -> String {
            let marker = format!("export type {name} =");
            let start = bindings
                .find(&marker)
                .unwrap_or_else(|| panic!("bindings.ts must export `{name}`"))
                + marker.len();
            let rest = &bindings[start..];
            let end = rest
                .find(";\n")
                .unwrap_or_else(|| panic!("`{name}` must end with a top-level semicolon"));
            rest[..end].chars().filter(|c| !c.is_whitespace()).collect()
        };

        assert_eq!(definition("Scheme"), r#""A"|"B"|"C""#);
        assert_eq!(definition("BaseName"), r#""AGENTS.md"|"CLAUDE.md""#);
        assert_eq!(
            definition("Color"),
            r#""red"|"orange"|"amber"|"lime"|"green"|"teal"|"cyan"|"blue"|"indigo"|"violet"|"pink"|"slate""#
        );
        assert_eq!(definition("ExtraFilePosition"), r#""start"|"end""#);
        assert_eq!(definition("InstructionState"), r#""active"|"hidden""#);
        // `#[serde(into = "u8", try_from = "u8")]` — the schema
        // integer, not a string union of variant names.
        assert_eq!(definition("HeadingLevel"), "number");
        assert_eq!(
            definition("ExtraFile"),
            "{enabled:boolean,position:ExtraFilePosition,}"
        );
        assert_eq!(
            definition("ProjectWriteSettings"),
            "{scheme:Scheme,base_name:BaseName,extra_local:ExtraFile,extra_project:ExtraFile,}"
        );
        assert_eq!(
            definition("AssignmentTarget"),
            r#"{kind:"variant";value:VariantId}|{kind:"custom";value:string}|{kind:"extend";value:{base:VariantId,supplement:string,}}"#
        );
        assert_eq!(
            definition("Assignment"),
            "{project_id:ProjectId,instruction_id:ItemId,target:AssignmentTarget,}"
        );

        // The wire DTOs consume the core types (flattened where the
        // core struct is the row's canonical half) and the shell's
        // duplicate wrappers are gone.
        let project = definition("ProjectDto_Serialize");
        assert!(project.contains("color:Color,"), "{project}");
        assert!(project.ends_with("}&ProjectWriteSettings"), "{project}");
        let assignment_record = definition("AssignmentRecord");
        assert_eq!(
            assignment_record,
            "{created_at:string,updated_at:string,}&Assignment"
        );
        assert!(
            definition("ProjectLabelEntry_Serialize").contains("color:Color,"),
            "ProjectLabelEntry must carry core Color"
        );
        let heading = definition("LibraryHeadingEntry_Serialize");
        assert!(heading.contains("level:HeadingLevel,"), "{heading}");
        assert!(
            heading.contains("from_level:HeadingLevel|null"),
            "{heading}"
        );
        assert!(
            definition("LibraryInstructionEntry_Serialize").contains("state:InstructionState,"),
            "LibraryInstructionEntry must carry core InstructionState"
        );
        assert!(
            definition("LibraryItem")
                == "({heading:Heading})&{instruction?:never}|({instruction:Instruction})&{heading?:never}",
            "core LibraryItem exports its canonical externally tagged form"
        );
        assert!(!bindings.contains("export type AssignmentTargetRecord"));
        assert!(!bindings.contains("export type ProjectExtraFile"));
    }
}
