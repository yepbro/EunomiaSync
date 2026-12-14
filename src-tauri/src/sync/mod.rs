//! The sync pipeline folder (spec §9.4, §7.10's Sync module): the
//! nine modules that lived flat as `src/sync_*.rs` plus the run
//! machinery `commands.rs` owned, moved here as one seam family by
//! T-593/D-565 — a module per concern, the folder name carrying the
//! domain the flat files' `sync_` prefix used to carry.
//!
//! The state half: `running.rs` (the SYS-004 flag), `state.rs` (the
//! cancel token/slot/lease and the write-in-flight gate, moved from
//! `commands.rs`), `progress.rs` (the rate-bounded `sync://progress`
//! reporter, moved from `commands.rs`). The pipeline half:
//! `phase0.rs`…`phase4.rs` (§9.4's four phases), `run.rs` (the
//! `sync_run_with` driver and its stop/abort journaling, moved from
//! `commands.rs`). The command half: `cancel.rs`, `reads.rs`,
//! `close.rs` — the §7.10 Sync module's other commands, own modules
//! since T-120/T-121/T-123 and folder members since the split.

// The running module — the flat `src/sync_running.rs` file's content,
// moved into the folder as `running.rs`:
// The global `sync_running` flag (spec §5.4 SYS-004/MAIN-030, §9.4
// phase 0/phase 4, §10's `E_SYNC_RUNNING` row; T-105): the atomic
// take-once flag the sync pipeline (T-112+) acquires at its
// start and releases by RAII at its finish, plus the status read the
// project-changing commands' SYS-005 gate checks.
pub(crate) mod running;

// The sync state machinery, moved from `commands.rs` (T-593/D-565):
// the cooperative cancel seam (CancelToken, the managed
// SyncCancelSlot, the CancelLease RAII half — D-138/D-147's
// lifecycle), the write-in-flight gate (SyncWriteGate/
// WriteInFlightGuard, D-219 point 5 — the one fact the confirmed
// exit waits on), and the SYS-004 start seam (`begin_sync`) the
// phase-0 run takes the flag through.
pub(crate) mod state;

// The `sync://progress` event machinery, moved from `commands.rs`
// (T-593/D-565): the SYS-003 rate-bounded reporter, the wire DTOs
// (the phase words, the payload) and the emit seam — D-202's
// readings unchanged.
pub(crate) mod progress;

// The phase0 module — the flat `src/sync_phase0.rs` file's content,
// moved into the folder as `phase0.rs`:
// The sync pipeline's phase 0 (spec §9.4 phase 0, §5.4 SYS-004/
// SYS-005, ALG-001; T-112): the flag-guarded start — one read
// transaction snapshots the library, the build assembles every active
// project's managed content and DB-020 hash from that snapshot alone,
// and one write transaction records the `running` run with its
// `not_started` per-project rows. Phases 1–4 (T-113+) pick up the
// prepared run; the flag lease travels in the outcome (RAII, D-123).
pub(crate) mod phase0;

// The phase1 module — the flat `src/sync_phase1.rs` file's content,
// moved into the folder as `phase1.rs`:
// The sync pipeline's phase 1 — preflight (spec §9.4 phase 1, §10's
// skip rows, D-09/D-24/D-25, OUT-008; T-113): the read-only
// per-project gate over phase 0's built content — availability,
// resolved target path, write rights, the existing file (scheme B:
// UTF-8 and marker checks), the ALG-033 `unchanged` verdict, the
// D-25 confirmation list, the stale-tmp sweep — and the closing
// free-space rule that aborts the whole run with `E_DISK_FULL`
// before anything is written. No target file is touched; the
// verdicts land in `sync_run_projects` (T-118's command consumes
// the outcome).
pub(crate) mod phase1;

// The phase2 module — the flat `src/sync_phase2.rs` file's content,
// moved into the folder as `phase2.rs`:
// The sync pipeline's phase 2 — backups (spec §9.4 phase 2, §7.6
// BKP-001…011 through eunomia-fs's verified copy, §10's
// E_BACKUP_FAILED row, OUT-006/OUT-019; T-115): for every `ready`
// project whose target file exists, one copy into the §5.5 backups
// tree (size + SHA-256 checked, BKP-010) and one `backup_records`
// row through the new store writer; any error aborts the run before
// a single target byte moves — this run's copies deleted with
// `discarded` history rows, the per-project rows reset to
// `not_started` (except `skipped`), and the typed envelope carrying
// BKP-005's field list. After this phase succeeds the run cannot be
// canceled (§9.4 phase 2 step 3).
pub(crate) mod phase2;

// The phase3 module — the flat `src/sync_phase3.rs` file's content,
// moved into the folder as `phase3.rs`:
// The sync pipeline's phase 3 — the write (spec §9.4 phase 3, §9.5
// through eunomia-fs's atomic pipeline, §9.3's ALG-030/031/032
// assembly, §10's four write rows, DB-024/OUT-020; T-116): one
// `ready` project at a time, in order — the run's ONE creation
// marker (ALG-032, T-111's criterion) around phase 0's managed text,
// laid down atomically. Success lands `written` plus the project's
// `last_synced_at`/`last_synced_hash` in one short transaction; a
// refused write lands `failed` with its §10 code and the run takes
// the next project (the backup stays). Phase 4 (T-117) owns the
// final run verdict; the flag lease stays with the pipeline
// caller's guard unpacked from Phase0Outcome (D-123).
pub(crate) mod phase3;

// The phase4 module — the flat `src/sync_phase4.rs` file's content,
// moved into the folder as `phase4.rs`:
// The sync pipeline's phase 4 — the finish (spec §9.4 phase 4,
// §7.6's BKP-003 through the store retention service, §7.7's run
// journal, MAIN-027; T-117): the `unchanged` stamps, the backup
// retention sweep, the counted success/partial/failed verdict with
// `finished_at` (MAIN-027's derived last-success time), the D-051
// journal entries — all in ONE transaction — and the after-commit
// `state://dirty` recalculation (D-121's seam). Retention and
// journal refusals are reported, never the verdict's; the flag lease
// stays with the pipeline caller's guard unpacked from Phase0Outcome
// (its RAII drop is §9.4 phase 4 step 5's reset, D-123/T-118's to own).
pub(crate) mod phase4;

// The sync driver, moved from `commands.rs` (T-593/D-565):
// `sync_run_with` — the §9.4 composition the thin `sync_run`
// command in `commands.rs` delegates to — plus the P3-4 error
// wrapper (`pipeline_refusal`), the user-shaped stops
// (`stop_run`/`stop_run_if_running`), the committed-rows summary
// read, the SyncRunSeams injection bundle and (T-611/D-597) the
// production `state://dirty` seam `production_dirty` — the phases
// take `&Db`, so the app-bound seam lives where the handle is.
// D-138/D-197's contracts unchanged.
pub(crate) mod run;

// The cancel module — the flat `src/sync_cancel.rs` file's content,
// moved into the folder as `cancel.rs`:
// The Sync module's `sync_cancel` command (spec §7.10 Sync row,
// SYS-003, §9.4 phase 2 step 3; T-120, D-210): the consumer of the
// managed `SyncCancelSlot` D-147 published — the pinned path is
// `token().cancel()`, latching the same `Arc` the pipeline consults
// at its ONE check point, so no second cancellation channel exists.
// The answer is a three-state outcome over the slot's
// point-of-no-return knowledge latch (marked by `sync_run_with`
// after the consultation falls through, reset by the lease with the
// token): `cancelled` (advisory, the run will stop at its check),
// `tooLate` (certain, the run is past the point §9.4 phase 2 step 3
// names) and `nothingToCancel` (the converging no-op, the
// `scan_cancel` mirror). No SYS-005 gate — the command IS the escape
// hatch for a running sync — and no database access: the slot is the
// only state read.
pub(crate) mod cancel;

// The reads module — the flat `src/sync_reads.rs` file's content,
// moved into the folder as `reads.rs`:
// The Sync module's two READ commands (spec §7.10 Sync row's
// `sync_status` and `sync_last_result`, MAIN-024…027/031, LOG-007,
// OUT-009, §9.4 phase 4 step 4; T-121, D-217): the sync panel's
// cold-start facts and the last attempt's summary. `sync_status`
// answers four members — the SYS-004 flag (a plain load, the
// check-never-acquire posture), MAIN-027's derived last-success time,
// the "last attempt partial" fact over the newest TERMINAL run row,
// and the dirty count aggregated from the same `DirtyState` verdicts
// `projects_list`'s column serves. `sync_last_result` answers the
// newest terminal run's `SyncRunSummary` (the D-138 shape reused
// verbatim) plus the RUN row's `error_code` read through the ONE seam
// `run_error_code_or_none` (D-147's half 3 — this command is the
// cell's first production reader). No SYS-005 gate, no mutation, no
// journal; recovery mode answers the honest `NoDatabase`.
pub(crate) mod reads;

// The close module — the flat `src/sync_close.rs` file's content,
// moved into the folder as `close.rs`:
// The §9.4 "Closing the window or exiting the app during a sync"
// machinery (spec §9.4's closing paragraph, §7.10's events line and
// Sync row; T-123, T-387, T-402, D-219/D-275/D-380): the
// `main` window's `CloseRequested` interception (the
// `on_close_requested` seam `lib.rs`'s `on_window_event` wiring
// routes to — prevented while the flag is up, untouched while it is
// down, silent once an exit is pending), the event loop's
// `ExitRequested` interception (the `on_exit_requested` seam the run
// call below routes to — held for every answer but the programmatic
// one), the custom macOS Quit menu item (T-402, D-380: the
// `on_quit_menu_item` seam the run call's `MenuEvent` arm routes to —
// `install_macos_quit_menu` in `lib.rs` replaces the default menu's app
// submenu so the menubar's Quit and its Cmd+Q take this road instead
// of the native `terminate:` that bypasses every seam; the Dock's
// Quit stays native — the D-275/D-380 residual), the
// `sync://close-confirmation` ask (empty payload — the dialog is the
// UI wave's half), and the `sync_confirm_exit` command: latch, wait
// for the current write unit through the managed `sync::state::
// SyncWriteGate` (phase 3's per-project guard announces each unit),
// then exit through the event-loop path. The mock runtime drives no
// real window events, no menu events and its `request_exit` is
// unimplemented, so the wiring is pinned by source scans and the
// seams are tested directly — the D-025 posture.
pub(crate) mod close;

/// The blocking-pool hop the phase bodies share (SYS-001): the one
/// tauri name the pipeline family re-exports, so the phase modules
/// (`phase0.rs`…`phase4.rs`) name no tauri symbol while their
/// blocking halves keep the SAME executor `Db::run` itself uses
/// (D-037 — tauri's global runtime and its dedicated blocking pool).
/// T-611/D-597's de-Tauri: the phase signatures take `&Db` (phase 0's
/// entry — the recorded deviation — still holds the handle for the
/// SYS-004 flag and the cancel slot), and the audit's seven blocking
/// sites (phase0:1, phase1:2, phase2:3, phase3:1) hop through here.
/// `db.rs`'s own executor call and the non-phase modules are
/// deliberately NOT repathed — the re-export exists to keep tauri
/// names out of the phase modules, not to centralize the executor.
pub(crate) use tauri::async_runtime::spawn_blocking;
