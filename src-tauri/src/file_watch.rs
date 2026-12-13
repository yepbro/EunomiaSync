//! The target-file watch service (spec §5.7, SYS-007…009, OUT-014,
//! MAIN-028, §7.10's `state://file-changed` event; T-102, T-F13):
//! watches the target files of active, available projects, re-reads
//! them on debounced events, and tells the UI which projects'
//! externally-changed / target-deleted verdicts changed.
//!
//! Watching is **display-only** (OUT-014): a watch event never writes
//! a file, never merges, never opens a dialog — the next sync
//! overwrites as it would anyway. The service's only effects are the
//! [`state://file-changed`][`FileChangedEvent`] event and its own
//! session caches; the write-back half of T-F13 belongs to the sync
//! pipeline (T-118), which this service prepares and proves readiness
//! for (the clearing pass after a simulated sync write, below).
//!
//! # The two layers (the crate split of D-010, applied to §5.7)
//!
//! - [`eunomia_fs::watcher`] owns the mechanics: one debounced
//!   `notify` watch per parent directory of the wanted files,
//!   name-filtered so each target file is observed individually
//!   (SYS-007), tolerant of unwatchable roots.
//! - This module owns the semantics: WHICH files (active + available
//!   projects, one file per project through
//!   [`eunomia_core::project::target_file_name`] — §5.7's closed
//!   list, D-080's reading: A|B → `AGENTS.md`/`CLAUDE.md`, C →
//!   `<STEM>.project.md`), watched and read at their RESOLVED path
//!   (§9.4 preflight step 2: a symlinked `CLAUDE.md` resolving to
//!   `AGENTS.md` is watched as the real file — the name external
//!   editors change), and WHAT an event means (SYS-008's re-read
//!   and comparison).
//!
//! # When the set and the state are computed
//!
//! SYS-007 fixes the watch-set points, SYS-008 the state points; both
//! run through one pass, [`refresh_pass`]:
//!
//! - **Startup** — the shared session tail (`start_database_session`,
//!   D-186: run by the `setup` hook and, since T-322, by the recovery
//!   commands' path alike) spawns [`spawn_service`], which
//!   drops the first `Refresh` permit before its spawn (the dirty
//!   service's precedent: the permit cannot race the task's first
//!   `recv`).
//! - **Availability changes** — [`listen_availability`] subscribes to
//!   T-079's `state://project-availability` event; every diff (either
//!   direction) requests a refresh through the availability slot
//!   (`FileWatchState::refresh_pending`, the P3-5 last-wins
//!   coalescing): at most ONE permit outstanding, a burst of diffs
//!   collapsing into it, a wave arriving while the pass is live
//!   re-triggering a fresh pass — the pass re-derives the whole world,
//!   so the LAST state wins and no wave's information is lost (the
//!   mock's semantics, D-298). Watches follow folders that die and
//!   return. Registered in `lib.rs` BEFORE the startup
//!   availability recheck is spawned, so the session's first verdict
//!   cannot slip past the listener.
//! - **After a sync** — [`refresh_after_sync`], the FIRE-AND-FORGET
//!   trigger (T-589/D-532) the sync pipeline (T-118/D-138) calls once
//!   its writes and DB-024 hash updates committed: files may have
//!   appeared, and every written/unchanged project's external state
//!   must be re-computed (SYS-008's "right after a sync"). The run
//!   row is terminal and the flag released before the call, so the
//!   permit is pushed and the sync's answer never waits on this
//!   service's liveness (the pre-T-589 await parked `sync_run` on a
//!   wedged pass — the audit's P1); a failed pass is the service's
//!   own §10 line (D-155).
//! - **Debounced watch events** — the pump thread turns the watcher's
//!   file deliveries into `FilesChanged` batches (the backend's
//!   lost-events signal becomes a full `Refresh`, below); the pass
//!   re-reads only the affected projects (the noise filter SYS-008
//!   names). A partial pass whose affected root is UNAVAILABLE at
//!   pass time schedules ONE delayed fire-and-forget `Refresh`
//!   (D-581), COALESCED to at most one outstanding between full
//!   passes: a partial pass cannot heal what it skipped
//!   (`set_files` runs on full passes only), and a follow-up fired
//!   at pass time would probe the same dead world — the delay is
//!   what lets the trigger and the heal coexist. One shot: a root
//!   still gone at the follow-up pass waits for the next anchor,
//!   never a loop. Honest boundary (D-581's probe, pinned
//!   empirically): the whole-DIRECTORY deletion delivers no event
//!   at this layer at all — the debouncer drops every child queue
//!   when the directory's own removal arrives
//!   (`push_remove_event`'s retain, notify-debouncer-full 0.7
//!   `src/lib.rs:492-503`), and the surviving directory-level
//!   `Remove` is dropped by the watcher's name filter (the
//!   directory is not a watched name) — so the folder-died-and-
//!   returned-while-unfocused shape needs the watcher crate's own
//!   dir-removal signal (a follow-up card in the board's INBOX);
//!   this module's trigger fires wherever a watched-name event
//!   meets an unprobing root (a missing `.git`, a folder replaced
//!   by a file, a lost permission); the follow-up machinery here
//!   is the consumer such a signal would feed — its routing keys
//!   on watched-name file paths, so the card that lands the
//!   signal owns arriving in that shape.
//! - **Project mutations** — SYS-007's own set points: a project
//!   ADDED joins the watched set (`project_add_manual`'s committed
//!   arm awaits the bounded mutation seam
//!   [`refresh_after_mutation`] since T-280 — the after-sync seam's
//!   twin with a wait budget, so the watch pass can no longer hang
//!   the interactive answer; the add flow's own older probe
//!   exposure stays D-144's recorded boundary), and the seam follows
//!   every set-point member SYS-007 names, all of them landed:
//!   `project_update`'s scheme/file-name/extra arm (T-107/D-204 — a
//!   committed patch that moved a watch input awaits the bounded
//!   seam; that command's name/label/color/description fields
//!   (T-106/D-201) deliberately call NO seam, none of them a watch
//!   input), `project_restore` (T-109/D-205 — the row returns to
//!   the set) and `project_relink` (T-110/D-208 — the root is a
//!   watch input and it moves), while `project_archive`
//!   (T-108/D-194) is the deliberate non-member: the leaver exits
//!   the set at the next anchor's pass, which every full pass's own
//!   re-derivation prunes. With the relink landed, T-279's list is
//!   complete. No
//!   commit-hook piggyback exists here by design: the
//!   DB-022 hook is the dirty service's, and this service's pass
//!   probes folders — a hook that fires inside the connection's
//!   mutex must never block (D-121).
//!
//! The backend's lost-events signal ([`WatchEvent::Backend`], SYS-010)
//! also lands as a `Refresh`: the documented "re-check all target
//! files once" degrade, no crash. Both of the signal's shapes ask for
//! that one full re-check — an event-queue overflow (which inotify
//! delivers as a rescan flag riding an ORDINARY batch, not a stream
//! error: corrected by D-139) and a stream-error batch alike; the
//! pump's mapping ([`pump_event`]) is pinned per variant since T-259.
//! A REFUSED watch (an unwatchable root, the inotify limit) is the
//! other SYS-010 half: not an event but a persistent fact, recorded
//! per full pass as the wanted-but-unwatched set with the refusal
//! class that explains each entry
//! ([`FileWatchState::unwatched_projects`]) — the seam the
//! refused-watch warn line ([`logging::file_watch_refused`], once
//! per degradation episode) and the non-blocking notice (the
//! `projects_list` carrier, D-155) read. A refused RE-ARM counts the
//! same way (since the watcher's liveness fix, D-139's phantom-entry
//! follow-up): a watch the backend proves dead — the directory gone
//! for good, the watch lost with the limit blocking the re-add — is
//! reported as unwatched, never kept as a phantom entry that
//! `watched_files` would count.
//!
//! # The verdict (SYS-008, SYS-009)
//!
//! [`classify_target_file`] is the pure rule, per project:
//!
//! - The **build** is the project's §9.2 body over the T-100 snapshot
//!   (the shared chunked pass, `eunomia_core::content_build` over a
//!   snapshot scoped to the wanted subset — D-145's consolidation,
//!   joined by this service in T-267);
//!   the comparison is ALG-033 (`compare::contents_match`) against
//!   the build's markerless new side — the core seams that own the
//!   shapes (D-550): `target_file::markerless_from_managed` of the
//!   built managed text for A/C, `assembly_b::markerless_block` for
//!   B. Scheme B's existing side is the managed region only (the
//!   slice the marker parser fenced): everything outside the pair is
//!   the user's, so a marker-shaped line after the end marker never
//!   reaches the comparison (D-550 — the whole-file comparison this
//!   service once derived answered `externally modified` forever for
//!   exactly such files). A scheme-B file whose markers are gone or
//!   invalid, or whose bytes are not UTF-8, can never match the build
//!   (the sync will answer `E_MARKERS_INVALID` / `E_NOT_UTF8`) —
//!   externally modified is the honest verdict.
//! - A **missing file** after a recorded sync (`last_synced_hash`
//!   non-empty, DB-024/D-068) is *target deleted* (SYS-009). A
//!   never-synced project with no file is not: OUT-005's sync creates
//!   the file, there is nothing "deleted" yet — the flag would mark
//!   every fresh project's column. A file that exists but differs is
//!   externally modified regardless of sync history (a pre-existing
//!   `AGENTS.md` a sync would overwrite IS worth showing).
//! - The two flags are mutually exclusive in the verdict; a project
//!   leaving the watch set (archived, unavailable) is pruned from the
//!   cache silently — its column shows unavailable/archived, and a
//!   later return is a first observation against the clean baseline.
//!
//! # The diff contract (D-112's shape, third instance)
//!
//! The [`FileWatchState`] cache holds the last verdicts per project
//! — session memory, like availability's and dirty's. The baseline is
//! **clean** (`external_changed`/`file_deleted` both false): the
//! startup pass reports exactly the projects found modified or
//! deleted (an all-healthy startup is silent), later passes report
//! contradictions in both directions (a sync's write clears the
//! marking — the MAIN-028 icon must clear, and it does through this
//! event), empty diffs emit nothing, and emit-then-record keeps
//! delivery at-least-once. Unlike the dirty service there is **no
//! ticket guard**: every pass — startup, availability-triggered,
//! after-sync, debounced — runs on the single service task, so passes
//! serialize on the bus and cannot finish out of order;
//! [`refresh_after_mutation`] (the one awaited seam since T-589) does
//! not run a pass of its own but awaits one on that task through its
//! ack channel, and [`refresh_after_sync`] asks for one
//! fire-and-forget.
//!
//! # Recovery mode
//!
//! No database (the T-024 state): the awaited mutation seam answers
//! the honest `NoDatabase` refusal through the
//! [`crate::app_support::managed_db`] edge, no event, no panic; the
//! service is never spawned there (no database is managed until a
//! recovery command's shared tail runs, and nothing is armed before
//! that). The after-sync fire-and-forget permit is unreachable there
//! in practice (`sync_run` needs the database), and were it pushed
//! anyway the bus is PARKED, not dead — the setup parks the receiving
//! half in `StateServices` until a recovery arms the service, so the
//! permit would queue and run when that happens; only a closed bus
//! (teardown, or a test fixture that drops the receiver) drops the
//! send silently — never a hang and never a panic.
//!
//! # The diagnostic edges (D-137's follow-up 1, landed D-155)
//!
//! The facade lines this service's failure paths flow through, all
//! in `logging.rs` (SEC-008's structural pin): the watcher-init warn
//! (`file_watch_init_failed`, `lib.rs`'s degrade arm — no watching
//! this session, the launch unaffected, SYS-010's no-crash posture),
//! the pass-failure error (`file_watch_pass_failed`, §10's
//! every-error rule — logged by the service loop for the
//! FIRE-AND-FORGET triggers (startup, the lost-events signal, and the
//! after-sync seam's permit since T-589/D-532); an awaited mutation
//! seam failure's durable half is the caller's own line, so every
//! failure logs exactly once — the callers' degrade warn
//! (`file_watch_mutation_refresh_degraded`, T-278, landed) covers the
//! three awaited classes: the gone service, the pass's §10 failure,
//! and the budget expiry (the D-156 boundary — a pass failure the
//! budget outlives answers the timeout at the caller and is logged
//! nowhere else),
//! the emit warn (`file_watch_emit_failed`, a missed UI update —
//! the at-least-once retry contract) and the refused-watch warn
//! (`file_watch_refused`, once per degradation episode over the
//! recorded refusal classes — a converged pass logs nothing, the
//! D-046/D-054 no-line policy). The lines fire from the service
//! task, where the tests' thread-local subscriber does not exist
//! (the D-032/D-143 worker-thread boundary): the lines are tested
//! in `logging.rs`, the gate ([`refused_warn_counts`]) and the
//! recording are unit-tested here, and the one-line call-site
//! forwards are the honest unpinned remainder (the D-146 shape).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use eunomia_core::assembly_b::markerless_block;
use eunomia_core::assignment::Assignment;
use eunomia_core::block_markers::parse as parse_markers;
use eunomia_core::compare::contents_match;
use eunomia_core::extra_files::{ExtraFileLines, extra_file_lines};
use eunomia_core::project::Scheme;
use eunomia_core::project::target_file_name;
use eunomia_core::snapshot::{BuildSnapshot, SnapshotProject};
use eunomia_core::target_file::{managed_text, markerless_from_managed};
use eunomia_fs::paths::{TargetPathError, resolve_target_path};
use eunomia_fs::watcher::{
    TargetWatcher, WatchBackend, WatchEvent, WatchRefusalKind, WatcherInitError,
};
use eunomia_store::build_snapshot::read as read_build_snapshot;
use eunomia_store::projects::ListScope;
use eunomia_store::projects::Project;

use crate::app_support::{managed_db, projects_store_to_app_error};
use crate::availability::{ProjectAvailabilityEvent, Verdict};
use crate::db::join_failure_to_app_error;
use crate::errors::{AppError, d037_fallback};
use crate::logging;
use crate::store_errors::build_snapshot_to_app_error;

/// SYS-007's debounce: every watch delivery waits this window before
/// the service sees it. A parameter of [`spawn_service`] only so the
/// tests can run a short window; production passes this constant.
pub(crate) const DEBOUNCE: Duration = Duration::from_millis(300);

/// How long an INTERACTIVE caller waits for its mutation-initiated
/// refresh pass ([`refresh_after_mutation`], T-280/D-156) before
/// degrading and answering without the pass — the bounded twin of the
/// RETIRED after-sync seam's unbounded wait (T-589/D-532: the
/// after-sync trigger is fire-and-forget, so this is the only awaited
/// seam left). Ten seconds sits an order of
/// magnitude above every healthy full pass's worst case (local-fs
/// work: one DB transaction, per project a stat, a symlink
/// resolution, a read and an in-memory build — milliseconds per
/// project, sub-second for hundreds), so a loaded machine cannot
/// trip a false degrade, while staying inside the band where the
/// user still reads the answer instead of retrying. A constant, not
/// a config key (§5.8/D-129's ruling for this class); a field of
/// [`FileWatchState`] only so the tests can run a short window (the
/// [`DEBOUNCE`] parameter precedent).
pub(crate) const MUTATION_REFRESH_BUDGET: Duration = Duration::from_secs(10);

/// The re-arm follow-up's delay (T-607/D-581): how long the service
/// waits between a partial pass that skipped an affected root (the
/// root was unavailable AT pass time — its watch died with the
/// directory's inode, and `set_files` runs only on full passes) and
/// the ONE fire-and-forget full pass that asks for the re-arm. A
/// heuristic window, not a spec bound: it must cover a quick
/// remove-and-recreate-and-settle (the recreated folder's new inode
/// is armed only if the root is back when the follow-up runs) while
/// staying far below anything a user would read as a stall — 2 s
/// sits in the `MUTATION_REFRESH_BUDGET` band. A folder still gone
/// at the follow-up pass is the anchors' to heal (focus, sync,
/// restart), never a loop of follow-ups. A named constant, not a
/// config key (§5.8/D-129's ruling for this class); a field of
/// [`FileWatchState`] only so the tests can run a short window
/// (the `with_budget` knob posture).
const REARM_FOLLOW_UP_DELAY: Duration = Duration::from_secs(2);

/// The watch read's size cap (T-589/D-532): a target file larger than
/// this is treated as unreadable — the project keeps its last known
/// flags (the unreadable posture) and the next pass retries, so the
/// flags unfreeze when the file shrinks — instead of being read whole
/// into memory. The over-cap freeze is not silent (T-674): every pass
/// that freezes a target for this cap warns one class-only line
/// ([`logging::file_watch_target_over_cap`]) with the size it
/// observed and this cap; the posture's other causes (a non-regular
/// entry, a failed read) stay unnamed — they are not this constant's
/// facts. The value is a heuristic ceiling, not a spec bound: the
/// store caps one instruction's CONTENT at 262 144 characters (up to
/// ~1 MiB of UTF-8 bytes), and no spec rule names a target file's
/// size, so the ceiling sits well above any plausible managed file
/// while keeping a pass's memory bounded. The read itself is
/// hard-bounded ([`read_bounded`]): a file growing between the gate's
/// stat and EOF is still read at most one byte past the cap. A named
/// constant, not a setting — the `MUTATION_REFRESH_BUDGET` precedent
/// (§5.8's constants-not-config ruling for this class).
const TARGET_READ_CAP_BYTES: u64 = 16 * 1024 * 1024;

/// The capacity of the command bus: room for a burst of debounced
/// batches behind a running pass. The pump uses `try_send` — a drop
/// is covered by the next refresh point (the reconciliation anchor;
/// watch events are best-effort triggers, refresh points are the
/// correctness anchors), never by a lost state: the verdict is
/// recomputed from the file on the next pass whatever this batch saw.
/// The availability trigger cannot flood the bus by itself: its
/// refresh slot (the P3-5 coalescing) keeps at most ONE permit
/// outstanding, so a wave burst costs one slot, not one per diff.
/// `pub(crate)` for the full-bus test's fill and post-expiry length
/// check (the mutation seam's send-half pin, D-156).
pub(crate) const BUS_CAPACITY: usize = 64;

/// One entry of the `state://file-changed` diff (§7.10): the project
/// a change is about, addressed by its row id, plus the two §5.7
/// flags that now hold. The display name is deliberately absent — the
/// UI already holds it keyed by id from `projects_list` (D-112).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectFileChange {
    /// The project row id (UUIDv7 TEXT, DB-002) whose target-file
    /// verdict changed since the previous pass.
    pub(crate) project_id: String,
    /// SYS-008: the target file on disk does not match the project's
    /// current build by the ALG-033 comparison.
    pub(crate) external_changed: bool,
    /// SYS-009: the target file is gone after a recorded sync.
    pub(crate) file_deleted: bool,
}

/// The `state://file-changed` event payload (§7.10): only the
/// projects whose verdict changed since the previous pass, in
/// `sort_order` (the snapshot order). Never emitted with an empty
/// `changes`.
///
/// The event name is the spec's literal wire name, pinned by the
/// manual [`tauri_specta::Event`] implementation below for the same
/// reason as `availability`'s and `dirty`'s (D-112): the derive macro
/// cannot produce the `state://` prefix, and the `derive` cargo
/// feature that ships it is not enabled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub(crate) struct FileChangedEvent {
    /// The changed projects; empty diffs are not emitted (see the
    /// module docs' diff contract).
    pub(crate) changes: Vec<ProjectFileChange>,
}

impl Event for FileChangedEvent {
    /// The §7.10 wire name, verbatim. Tauri permits exactly the
    /// characters it contains (alphanumeric, `-`, `/`, `:`, `_`).
    const NAME: &'static str = "state://file-changed";
}

/// What wakes the service task: a full pass (subscriptions + every
/// verdict) or a debounced batch touching one file set. A full pass
/// may carry an ack — the completion channel of the one AWAITED seam
/// ([`refresh_after_mutation`], T-280/D-156); the fire-and-forget
/// triggers (startup, the backend's lost-events signal, and — since
/// T-589/D-532 — the after-sync refresh) pass `None`: no caller waits
/// on those outcomes. `pub(crate)` because it rides the pub(crate)
/// signatures of [`FileWatchState::new`], [`FileWatchState::trigger`]
/// and [`spawn_service`].
pub(crate) enum Command {
    /// Recompute the watch set and every available project's verdict.
    /// `done` receives the pass's result (the awaited mutation seam
    /// only); the fire-and-forget triggers (startup, the backend's
    /// lost-events signal, the after-sync refresh) pass `None`, and
    /// the service logs a failed pass itself in that shape
    /// (D-155's every-error-once). The availability trigger
    /// does NOT ride this command: its permit is the dedicated
    /// [`Command::AvailabilityRefresh`] variant below, whose
    /// consumption is the one thing that releases the slot.
    Refresh {
        done: Option<tauri::async_runtime::Sender<Result<Vec<ProjectFileChange>, AppError>>>,
    },
    /// The availability slot's fire-and-forget permit (the P3-5 slot,
    /// D-382): pushed by the availability listener on the slot's
    /// false→true arming, released by the service at its consumption.
    /// A DISTINCT variant — not a plain fire-and-forget `Refresh` —
    /// because the release needs IDENTITY: the startup push and the
    /// pump's lost-events signal ride `Refresh { done: None }` too,
    /// and releasing on those could free the slot while the
    /// availability permit is still queued (the round-1 review's
    /// P2-1) — two availability passes for one wave. The slot's
    /// permit is exactly this variant, so "at most one outstanding
    /// availability permit" is exact.
    AvailabilityRefresh,
    /// Debounced watcher deliveries: re-check only the projects whose
    /// target files are named here (SYS-008's noise filter). A
    /// partial pass born of this command that SKIPS an affected id
    /// (its root was unavailable at pass time) schedules the delayed
    /// re-arm follow-up — see the module docs and
    /// [`schedule_rearm_follow_up`] (D-581).
    FilesChanged(Vec<PathBuf>),
    /// Stop the service task (the tests' deterministic teardown seam,
    /// T-342): the loop releases the `AppHandle` clone and the rest of
    /// its state, then answers `done` and returns — without this the
    /// task outlives every test that spawned it and keeps the temp
    /// data root alive to process exit.
    /// Production never sends it: there the task dies with the
    /// process, and an app that stops watching mid-run would be a
    /// behaviour change, not a teardown nicety.
    #[cfg(test)]
    Shutdown {
        /// Receives the `()` once the loop has returned (the tests'
        /// "the handles are released" fact). `None` is a fire-and-
        /// forget stop for a caller that cannot await.
        done: Option<tauri::async_runtime::Sender<()>>,
    },
}

/// The two §5.7 flags as one comparable value — the diff cache's
/// currency and the event's payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileFlags {
    external_changed: bool,
    file_deleted: bool,
}

/// The implicit baseline of the diff contract: an unobserved project
/// counts as clean (module docs).
const CLEAN: FileFlags = FileFlags {
    external_changed: false,
    file_deleted: false,
};

/// The session state behind the service: the diff cache, the bus's
/// sending half, and the pass counter.
///
/// Managed in the `setup` hook before anything that could fail (the
/// [`crate::session_paths::SessionPaths`] shape, like the
/// availability and dirty states); in recovery mode it exists unused
/// — no service is spawned, no listener registered, until a recovery
/// command's shared tail arms both.
pub(crate) struct FileWatchState {
    /// Last recorded verdicts per project id (absent ≡ [`CLEAN`]).
    /// Guarded by a short synchronous critical section, never held
    /// across an `.await` or a watch syscall.
    last: Mutex<HashMap<String, FileFlags>>,
    /// The wanted-but-unwatched target files of the last full pass,
    /// keyed by their PROJECT id with the refusal class that explains
    /// each — SYS-010's observable, the seam the refused-watch warn
    /// line and the non-blocking notice read (a refused watch is
    /// persistent, not an event; the watcher's docs explain why it
    /// must not loop). Recorded by the service task after each full
    /// pass; the id key is composed at the recording seam itself
    /// ([`blocking_half`] owns both the watcher's path-keyed answer
    /// and the path→id routing table), so every consumer reads a
    /// project-addressed fact.
    unwatched: Mutex<BTreeMap<String, WatchRefusalKind>>,
    /// The command bus's sending half (capacity
    /// [`BUS_CAPACITY`]). Cloned into the availability listener and
    /// the pump thread; a `try_send` onto a full bus is the intended
    /// drop (see [`BUS_CAPACITY`]).
    trigger: tauri::async_runtime::Sender<Command>,
    /// The availability trigger's refresh-pending slot (the P3-5 fix,
    /// D-137's follow-up 6 / D-298 reading 2): set by the availability
    /// listener ([`FileWatchState::arm_availability_refresh`]),
    /// released by the service when it consumes an
    /// [`Command::AvailabilityRefresh`] permit
    /// ([`FileWatchState::release_availability_refresh`]), the permit
    /// pushed only on the false→true arming. At most one availability
    /// permit is outstanding at a time — the arming requires the
    /// false state and the only release is a permit's consumption — a
    /// burst of waves collapses into it (the pass re-derives the whole
    /// world at run time — the LAST state wins, the mock's semantics,
    /// D-298), and a wave arriving while the pass is LIVE re-arms a
    /// fresh permit (the release happens at consumption, before the
    /// pass — the wave re-triggers instead of being swallowed).
    ///
    /// The flag is behind an [`Arc`] for the listener's capture: the
    /// closure lives in the manager's listener map, and capturing the
    /// `AppHandle` would cycle the manager through it (the round-1
    /// review's P3-3) — the listener takes this flag and the bus
    /// sender, the same Sender-only capture shape the pre-slot
    /// listener had.
    refresh_pending: Arc<AtomicBool>,
    /// How many passes ran (attempted — success or failure). The
    /// tests' deterministic observable for "a pass happened" (an
    /// empty diff is silent by contract). Written by the service loop
    /// in production too, read by nothing outside the tests.
    passes: AtomicU64,
    /// The bounded wait's budget for mutation-initiated refreshes
    /// ([`refresh_after_mutation`]): the production default is
    /// [`MUTATION_REFRESH_BUDGET`]; [`with_budget`] exists only so
    /// the tests can run a short window (the [`DEBOUNCE`] parameter
    /// precedent, T-280/D-156).
    mutation_budget: Duration,
    /// The re-arm follow-up's delay (D-581/T-607): how long the
    /// service waits between a partial pass that skipped an
    /// affected root and the one fire-and-forget full pass that
    /// asks for the re-arm — a window for a quick
    /// remove-and-recreate to complete so the follow-up probes a
    /// LIVE root (see [`REARM_FOLLOW_UP_DELAY`]). A field only so
    /// the tests can run a short window (the [`with_budget`] knob
    /// posture — the delay is a timing the service task itself
    /// owns, so the DEBOUNCE parameter route is closed by
    /// `spawn_service`'s frozen signature); production carries the
    /// constant through [`FileWatchState::new`].
    rearm_delay: Duration,
}

impl FileWatchState {
    /// The empty session state and the bus's receiving half, which
    /// [`spawn_service`] consumes — created together because the
    /// channel is the state's own seam.
    pub(crate) fn new() -> (Self, tauri::async_runtime::Receiver<Command>) {
        Self::with_timings(MUTATION_REFRESH_BUDGET, REARM_FOLLOW_UP_DELAY)
    }

    /// [`new`] with an explicit mutation-refresh budget — the test
    /// seam for the bounded wait ([`refresh_after_mutation`]):
    /// production constructs through [`new`] with the recorded
    /// constant, while a harness parks a service that never acks and
    /// wants the expiry in milliseconds, not seconds. Test-only
    /// (every caller lives in a `#[cfg(test)]` module); before the
    /// re-arm knob it was reachable from [`new`] in production, so
    /// the gate is new with D-581's constructor split.
    #[cfg(test)]
    pub(crate) fn with_budget(
        mutation_budget: Duration,
    ) -> (Self, tauri::async_runtime::Receiver<Command>) {
        Self::with_timings(mutation_budget, REARM_FOLLOW_UP_DELAY)
    }

    /// The one constructor that knows both timing windows, so
    /// [`new`] and [`with_budget`] cannot drift on which knob each
    /// carries (the D-156 knob posture: production keeps the
    /// recorded constants, the tests shrink what their windows
    /// need). Module-private: only this module's own proofs shrink
    /// the re-arm delay (the acceptance test's follow-up window),
    /// while other files' harnesses keep shrinking the budget alone
    /// through [`with_budget`].
    fn with_timings(
        mutation_budget: Duration,
        rearm_delay: Duration,
    ) -> (Self, tauri::async_runtime::Receiver<Command>) {
        let (trigger, commands) = tauri::async_runtime::channel(BUS_CAPACITY);
        (
            Self {
                last: Mutex::new(HashMap::new()),
                unwatched: Mutex::new(BTreeMap::new()),
                trigger,
                refresh_pending: Arc::new(AtomicBool::new(false)),
                passes: AtomicU64::new(0),
                mutation_budget,
                rearm_delay,
            },
            commands,
        )
    }

    /// The session's current verdicts, one entry per observed project
    /// in id order — the read side the `projects_list` column carrier
    /// reads (T-257, D-137's round-1 P1-1): the startup diff reaches
    /// the webview's listener only through a replayed read like this,
    /// because events are not replayed to late listeners. The shape
    /// is the event's own [`ProjectFileChange`], so the carrier is a
    /// read, not a redesign.
    pub(crate) fn snapshot(&self) -> Vec<ProjectFileChange> {
        let last = self
            .last
            .lock()
            .expect("the file-watch cache is locked only inside short synchronous sections");
        let mut entries: Vec<ProjectFileChange> = last
            .iter()
            .map(|(id, flags)| ProjectFileChange {
                project_id: id.clone(),
                external_changed: flags.external_changed,
                file_deleted: flags.file_deleted,
            })
            .collect();
        entries.sort_by(|a, b| a.project_id.cmp(&b.project_id));
        entries
    }

    /// The wanted-but-unwatched target files of the last full pass,
    /// keyed by project id with the refusal class that explains each
    /// — SYS-010's observable, the data the refused-watch warn line
    /// counts and the non-blocking notice serves per row (empty
    /// until the first full pass records).
    pub(crate) fn unwatched_projects(&self) -> BTreeMap<String, WatchRefusalKind> {
        self.unwatched
            .lock()
            .expect("the file-watch cache is locked only inside short synchronous sections")
            .clone()
    }

    /// Records the unwatched set (full passes only; a partial pass
    /// runs no `set_files`, so its answer would be stale) and returns
    /// the PREVIOUS recording — the episode gate's input: the caller
    /// warns through the facade only when a non-empty answer differs
    /// from it ([`refused_warn_counts`]). `pub(crate)` because the
    /// ipc carrier tests seed the recording through this same seam —
    /// a real refusal is unreachable through the real backend at the
    /// app layer (D-148's boundary: the availability probe gates the
    /// watch set), while the composite unit proof below drives the
    /// real recording path over the fake backend.
    pub(crate) fn note_unwatched(
        &self,
        unwatched: BTreeMap<String, WatchRefusalKind>,
    ) -> BTreeMap<String, WatchRefusalKind> {
        std::mem::replace(
            &mut *self
                .unwatched
                .lock()
                .expect("the file-watch cache is locked only inside short synchronous sections"),
            unwatched,
        )
    }

    /// Computes the changes `verdicts` carry against the cache,
    /// without recording them: a project is changed when its new
    /// flags differ from the recorded ones — or from [`CLEAN`] when
    /// it was never observed this session. The verdicts keep the
    /// snapshot's `sort_order`, so the diff does too.
    fn diff_against_last(&self, verdicts: &[(String, FileFlags)]) -> Vec<ProjectFileChange> {
        let last = self
            .last
            .lock()
            .expect("the file-watch cache is locked only inside short synchronous sections");
        verdicts
            .iter()
            .filter_map(|(id, flags)| {
                if last.get(id).copied().unwrap_or(CLEAN) == *flags {
                    None
                } else {
                    Some(ProjectFileChange {
                        project_id: id.clone(),
                        external_changed: flags.external_changed,
                        file_deleted: flags.file_deleted,
                    })
                }
            })
            .collect()
    }

    /// Records the verdicts; a full pass also prunes the ids that
    /// left the watch set (archived, unavailable) — the cache ends up
    /// exactly the intended world. The prune set is the ids the pass
    /// COVERED (the projects it set out to classify), not the ids it
    /// managed to classify: a project whose file could not be read
    /// contributed no verdict, and dropping it here would reset its
    /// last known flags to the clean baseline — the opposite of the
    /// unreadable branch's "keep the last known state" promise. A
    /// partial pass (debounced re-checks, `prune_to: None`) merges
    /// only its projects: the rest of the world was not re-read, and
    /// dropping it would reset live verdicts to the baseline.
    fn record(&self, verdicts: &[(String, FileFlags)], prune_to: Option<&[String]>) {
        let mut last = self
            .last
            .lock()
            .expect("the file-watch cache is locked only inside short synchronous sections");
        if let Some(covered) = prune_to {
            let live: HashSet<&str> = covered.iter().map(String::as_str).collect();
            last.retain(|id, _| live.contains(id.as_str()));
        }
        for (id, flags) in verdicts {
            last.insert(id.clone(), *flags);
        }
    }

    /// Drops one permit onto the bus; a full bus swallows it (see
    /// [`BUS_CAPACITY`]). `pub(crate)`: the tests fire triggers
    /// without naming the channel type.
    pub(crate) fn trigger(&self, command: Command) {
        let _ = self.trigger.try_send(command);
    }

    /// The service's half of the refresh slot: releasing the pending
    /// flag when an [`Command::AvailabilityRefresh`] permit is
    /// consumed — the direct arm and the `FilesChanged` drain are the
    /// two consumption points, both BEFORE the pass runs, so a wave
    /// arriving while the pass is live re-arms (the last-wins
    /// re-trigger). NOTHING else releases: the permit is the
    /// dedicated variant, so a plain fire-and-forget `Refresh` (the
    /// startup push, the pump's lost-events signal) or an awaited
    /// seam command never frees a slot whose permit may still be
    /// queued (the round-1 review's P2-1 — the identity rule).
    fn release_availability_refresh(&self) {
        release_availability_slot(&self.refresh_pending);
    }

    /// Stops the service task and waits until it has returned — the
    /// tests' teardown seam (T-342). The loop releases its `AppHandle`,
    /// the watcher, the bus's receiving half and its routing table
    /// FIRST and only then answers this ack, so a caller that awaits
    /// knows everything the task held is gone before it drops its temp
    /// roots; without the seam the task lives to process exit and keeps
    /// a temp data root alive. A `Refresh` still queued behind the stop
    /// is not run: dropping the bus's receiving half drops it with its
    /// ack sender, so an awaiting caller sees the closed channel at once
    /// instead of waiting on a task that will never answer (the seam is
    /// a teardown, called with no call in flight, but the queue cannot
    /// strand anybody either way).
    ///
    /// # Panics
    ///
    /// Never on the happy path: a bus nobody consumes means the service
    /// was not spawned (the caller has nothing to stop — the send
    /// fails and the call returns), and a task that died before the
    /// ack closes the channel, which also returns. Only being called
    /// from outside a runtime panics, the same as every
    /// `block_on`-driven seam here.
    #[cfg(test)]
    pub(crate) async fn shutdown(&self) {
        let (done, mut ack) = tauri::async_runtime::channel::<()>(1);
        if self
            .trigger
            .send(Command::Shutdown { done: Some(done) })
            .await
            .is_err()
        {
            return;
        }
        let _ = ack.recv().await;
    }

    /// Whether the service's bus still has a receiver — the tests'
    /// "the task is gone" observable (T-342): after [`shutdown`] the
    /// receiving half is dropped with the task, so a refresh request
    /// can no longer be delivered.
    #[cfg(test)]
    pub(crate) fn service_alive(&self) -> bool {
        !self.trigger.is_closed()
    }

    /// Notes that one pass ran (the tests' observable).
    fn note_pass(&self) {
        self.passes.fetch_add(1, Ordering::Release);
    }

    /// The number of passes that ran — the tests' deterministic
    /// observable for the debounce and trigger assertions.
    #[cfg(test)]
    pub(crate) fn pass_count(&self) -> u64 {
        self.passes.load(Ordering::Acquire)
    }
}

// ---- the verdict (SYS-008, SYS-009) ------------------------------------

/// SYS-008's answer for one project's target file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TargetFileVerdict {
    /// The file on disk is (still) the project's current build by the
    /// ALG-033 comparison — nothing to report.
    Matches,
    /// The file exists but differs from the build (ALG-033): SYS-008's
    /// externally modified.
    ExternallyModified,
    /// The file is gone after a recorded sync: SYS-009's target
    /// deleted.
    Deleted,
}

impl TargetFileVerdict {
    /// The event's flags for this verdict (mutually exclusive by
    /// construction: a missing file reports deleted, not modified).
    fn flags(self) -> FileFlags {
        match self {
            Self::Matches => CLEAN,
            Self::ExternallyModified => FileFlags {
                external_changed: true,
                file_deleted: false,
            },
            Self::Deleted => FileFlags {
                external_changed: false,
                file_deleted: true,
            },
        }
    }
}

/// Computes SYS-008's verdict for one project's target file. Pure: no
/// I/O, no clock — the caller read the bytes.
///
/// `body` is the project's §9.2 body; `lines` its scheme-A reading
/// lines; `disk` the target file's current bytes, [`None`] when the
/// file does not exist; `ever_synced` whether a past sync recorded a
/// build hash for the project (DB-024; `NULL`/empty ≡ never, D-068).
///
/// The comparison is ALG-033 against the build's markerless new side
/// — the core seams that own the shapes (D-550), no probe marker and
/// no local spelling: A/C compares the whole file (the app owns every
/// byte of it) against `markerless_from_managed`; scheme B compares
/// the managed region the marker parser fenced against
/// `markerless_block`, so the user's text outside the pair never
/// enters the verdict (a marker-shaped line after the end marker
/// cannot outvote the real one inside the block — D-550's ruling).
pub(crate) fn classify_target_file(
    scheme: Scheme,
    body: &str,
    lines: &ExtraFileLines,
    disk: Option<&[u8]>,
    ever_synced: bool,
) -> TargetFileVerdict {
    let Some(bytes) = disk else {
        // SYS-009's flag exists only for a file that a sync once left
        // behind; a never-synced project simply has no file yet
        // (OUT-005 creates it) and must not light up every fresh
        // column.
        return if ever_synced {
            TargetFileVerdict::Deleted
        } else {
            TargetFileVerdict::Matches
        };
    };
    let matches = match scheme {
        Scheme::A | Scheme::C => {
            contents_match(bytes, &markerless_overwrite_side(scheme, body, lines))
        }
        Scheme::B => scheme_b_region_matches(bytes, body),
    };
    if matches {
        TargetFileVerdict::Matches
    } else {
        TargetFileVerdict::ExternallyModified
    }
}

/// The ALG-033 new side for the full-overwrite schemes (A, C): the
/// core seam's markerless form of the built managed text — exactly
/// the tail `build_content` writes, minus its marker line (D-550;
/// the seam owns the shape, so no probe-marker derivation can drift
/// from ALG-030).
fn markerless_overwrite_side(scheme: Scheme, body: &str, lines: &ExtraFileLines) -> String {
    markerless_from_managed(&managed_text(scheme, body, lines))
}

/// The scheme-B comparison, region-scoped (D-550): the managed region
/// the marker pair fences, dropped its own marker line by ALG-033,
/// against the markerless managed block the next splice would write
/// (`markerless_block`) — everything outside the pair is the user's
/// (an edit there does NOT make a B project externally modified; the
/// build follows the file), so it never enters the comparison. `false`
/// when the sides cannot be built: the bytes are not UTF-8, or the
/// marker pair is missing/invalid (the sync will answer
/// `E_NOT_UTF8` / `E_MARKERS_INVALID` — SYS-009's B sentence for the
/// deleted-file case is the same skip).
fn scheme_b_region_matches(bytes: &[u8], body: &str) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let Ok(span) = parse_markers(text) else {
        return false;
    };
    let block = markerless_block(text, &span, body);
    contents_match(
        &text.as_bytes()[span.managed_start..span.managed_end],
        &block,
    )
}

// ---- the build half ------------------------------------------------------

/// The per-project facts a pass needs from the database side.
struct ProjectFact {
    id: String,
    /// The project's repository root (DB-030's canonical stored
    /// path); the target path is `root` + [`target_file_name`].
    root: PathBuf,
    scheme: Scheme,
    base_name: eunomia_core::project::BaseName,
    extra_local: eunomia_core::project::ExtraFile,
    extra_project: eunomia_core::project::ExtraFile,
    /// A sync recorded a build hash (DB-024; `NULL`/empty ≡ never).
    ever_synced: bool,
}

/// Joins the snapshot's projects (settings, root — ALG-001 order)
/// with the stored hashes (`rows`, keyed by id). Pure.
fn facts_of(snapshot: &BuildSnapshot, rows: &[Project]) -> Vec<ProjectFact> {
    let stored: HashMap<&str, Option<&str>> = rows
        .iter()
        .map(|row| (row.id.as_str(), row.last_synced_hash.as_deref()))
        .collect();
    snapshot
        .projects()
        .iter()
        .map(|project| {
            let settings = &project.settings;
            ProjectFact {
                id: project.id.as_str().to_owned(),
                root: project.root.clone(),
                scheme: settings.scheme,
                base_name: settings.base_name,
                extra_local: settings.extra_local,
                extra_project: settings.extra_project,
                // D-068: an empty hash cell means the same as NULL.
                ever_synced: stored
                    .get(project.id.as_str())
                    .copied()
                    .flatten()
                    .is_some_and(|hash| !hash.is_empty()),
            }
        })
        .collect()
}

/// Builds the §9.2 bodies of the wanted projects over the snapshot,
/// in snapshot order — the shared chunked pass
/// (`AssignmentGroups::build_bodies`, the grouping owning its
/// snapshot since D-603) over a snapshot scoped to the wanted subset:
/// the same items, only those projects and their assignments (D-121's
/// §12.2 set-L reasoning, owned by core since T-265/D-145). The
/// scoping is body-equivalent to the full snapshot: filtering
/// projects and assignments by project id preserves each project's
/// assignment sequence, which is all `build_body` reads. The ids come
/// back as core's `ProjectId` values (D-603) and convert to this
/// module's string-keyed routing facts at the boundary. Pure;
/// CPU-heavy, so the pass runs it on the blocking pool.
fn bodies_of(
    snapshot: &BuildSnapshot,
    wanted: &HashSet<&str>,
) -> Vec<(eunomia_core::project::ProjectId, String)> {
    let scoped_projects: Vec<SnapshotProject> = snapshot
        .projects()
        .iter()
        .filter(|project| wanted.contains(project.id.as_str()))
        .cloned()
        .collect();
    if scoped_projects.is_empty() {
        return Vec::new();
    }
    let scoped_assignments: Vec<Assignment> = snapshot
        .assignments()
        .iter()
        .filter(|assignment| wanted.contains(assignment.project_id.as_str()))
        .cloned()
        .collect();
    let scoped = BuildSnapshot::new(
        scoped_projects,
        snapshot.items().to_vec(),
        scoped_assignments,
    )
    .expect("the full snapshot passed the same validation: a subset cannot fail it");
    std::sync::Arc::new(scoped)
        .group_assignments()
        .build_bodies()
}

// ---- the pass -------------------------------------------------------------

/// The answer of one pass to its caller (the service loop): the
/// diff the pass delivered, plus the skip signal a partial pass
/// computed — the affected ids whose roots were unavailable at pass
/// time, the re-arm follow-up's trigger (D-581: `set_files` runs
/// only on full passes, so the partial pass cannot heal the dead
/// watch itself; the loop schedules one delayed full pass on this
/// signal instead). The ack channel carries only `changes` (the
/// awaited seam's contract is the diff, never the loop's scheduling
/// internals), so the two facts travel together only as far as the
/// loop.
struct PassReport {
    /// The diff the pass delivered (empty when the pass was silent
    /// — the diff contract; the ack's payload).
    changes: Vec<ProjectFileChange>,
    /// The affected ids skipped (partial passes only; a full pass
    /// answers empty — see [`PassOutcome::skipped_affected`]).
    skipped_affected: Vec<String>,
}

/// The outcome of the blocking half of a pass.
struct PassOutcome {
    /// The new path → project id routing table (full passes only;
    /// partial passes keep the caller's table untouched).
    by_path: Option<HashMap<PathBuf, String>>,
    /// Every project the pass covered — the intended classification
    /// set, verdict or not (an unreadable file contributed no verdict
    /// but IS covered; its last known flags must survive the prune).
    covered: Vec<String>,
    /// The verdicts computed, in snapshot order.
    verdicts: Vec<(String, FileFlags)>,
    /// The wanted-but-unwatched files of this full pass's
    /// `set_files`, keyed by their PROJECT id with the refusal class
    /// that explains each (SYS-010's observable, composed here where
    /// both the watcher's path-keyed answer and the routing table
    /// live; partial passes run no `set_files` and change nothing).
    unwatched: Option<BTreeMap<String, WatchRefusalKind>>,
    /// The affected ids this PARTIAL pass skipped — their roots were
    /// unavailable at pass time (an affected id that is not in
    /// `covered`: an unprobing root, or an id the routing table
    /// still names whose row left the world between full passes —
    /// the latter's follow-up is one redundant converging pass that
    /// rebuilds the table and forgets the id, the accepted cost of
    /// computing the signal where the covered set already lives),
    /// the trigger for the delayed re-arm follow-up (D-581):
    /// `set_files` runs only on full passes, so a partial pass
    /// cannot heal the watch itself, and a follow-up fired at
    /// pass time would probe the same dead world — the service loop
    /// schedules one delayed full pass instead (coalesced: at most
    /// one outstanding between full passes). Empty on every full
    /// pass by construction (no affected set exists there); sorted
    /// so the observable is deterministic.
    skipped_affected: Vec<String>,
}

/// The blocking half of every pass: probe availability (the same
/// D-084 probes the availability service runs — the pass's own truth,
/// never a stale cache), converge the watch set (full passes), read
/// the target files, and classify. Runs on the blocking pool
/// (SYS-001); the watcher mutex is taken only by this half and only
/// here — never across an `.await` — and the watcher's own watch map
/// follows its inner discipline (short critical sections, syscalls
/// outside them). Generic over [`WatchBackend`] (the `TargetWatcher`
/// default-parameter shape) so the composite unit proof drives this
/// same half over the fake backend — the limit seam no kernel
/// fixture can produce (D-139's premise) at the layer that consumes
/// it; production instantiates the real `NotifyBackend` through
/// [`spawn_service`].
fn blocking_half<B: WatchBackend>(
    watcher: &Arc<Mutex<TargetWatcher<B>>>,
    snapshot: &BuildSnapshot,
    facts: &[ProjectFact],
    affected: Option<&HashSet<String>>,
) -> PassOutcome {
    let full = affected.is_none();
    // The relevant projects: all of them on a full pass, exactly the
    // affected ids on a debounced partial (whose siblings are not
    // classified there anyway — probing them would spend four
    // metadata probes per project per event for nothing).
    let relevant: Vec<&ProjectFact> = facts
        .iter()
        .filter(|fact| {
            affected
                .map(|ids| ids.contains(fact.id.as_str()))
                .unwrap_or(true)
        })
        .collect();
    // The routing table (and, on full passes, the watch set) is built
    // from the AVAILABLE projects only — SYS-007's removal rule; the
    // probe is this pass's own, so a folder that died a moment ago
    // cannot leave a watch or a verdict behind.
    let available: Vec<&ProjectFact> = relevant
        .iter()
        .copied()
        .filter(|fact| Verdict::probe(&fact.root).available)
        .collect();
    // §9.4 preflight step 2's resolution, once per project: the
    // watched and read path is the REAL file behind a symlinked
    // target (`CLAUDE.md` → `AGENTS.md`, the spec's "common case") —
    // the name an external editor actually changes. A resolution
    // refusal is the WatchOnly half of [`PassTarget`] (its docs): the
    // plain joined path is watched, never read.
    let targets: HashMap<String, PassTarget> = available
        .iter()
        .map(|fact| (fact.id.clone(), target_of(fact)))
        .collect();
    let by_path: Option<HashMap<PathBuf, String>> = full.then(|| {
        available
            .iter()
            .map(|fact| {
                (
                    targets
                        .get(fact.id.as_str())
                        .expect("every available fact has a resolved target")
                        .path()
                        .to_owned(),
                    fact.id.clone(),
                )
            })
            .collect::<HashMap<PathBuf, String>>()
    });
    let mut unwatched: Option<BTreeMap<String, WatchRefusalKind>> = None;
    if let Some(table) = &by_path {
        let files: Vec<PathBuf> = table.keys().cloned().collect();
        let mut watcher = watcher
            .lock()
            .expect("the watcher is locked only inside short synchronous sections");
        // SYS-010's observable: the wanted files the backend refused
        // (an unwatchable root, the inotify limit), WITH the refusal
        // class that explains each — re-keyed by project id here, the
        // one seam where both the watcher's path-keyed answer and the
        // path→id routing table live (a total mapping: every
        // unwatched file came from the wanted table `set_files` was
        // handed). The answer is `set_files`'s own return value since
        // T-619/D-541 — the pass asks its one question once.
        unwatched = Some(
            watcher
                .set_files(&files)
                .into_iter()
                .map(|(path, kind)| {
                    (
                        table
                            .get(&path)
                            .expect("every unwatched file came from the wanted table")
                            .clone(),
                        kind,
                    )
                })
                .collect(),
        );
    }
    let classified = available;
    let wanted: HashSet<&str> = classified.iter().map(|fact| fact.id.as_str()).collect();
    let bodies: HashMap<String, String> = bodies_of(snapshot, &wanted)
        .into_iter()
        .map(|(id, body)| (id.as_str().to_owned(), body))
        .collect();
    let mut verdicts = Vec::with_capacity(classified.len());
    for fact in &classified {
        let Some(body) = bodies.get(fact.id.as_str()) else {
            continue;
        };
        // §7.5's tie order rides the pair's field names (D-603): the
        // two options share a type, so the pair — one value, named
        // fields — is what keeps `.project.md` before `.local.md`
        // here without a positional contract to keep straight.
        let lines = extra_file_lines(
            fact.base_name,
            eunomia_core::project::ExtraFilePair {
                project: fact.extra_project,
                local: fact.extra_local,
            },
        );
        let target = targets
            .get(fact.id.as_str())
            .expect("every classified fact has a resolved target");
        // The watch read's split (T-589/D-532): a REFUSED resolution
        // is never read — reading the fallback path would read
        // through the very link or entry the sync's own preflight
        // refuses (the audit's `AGENTS.md -> /dev/zero` shape). The
        // project keeps its last known flags, exactly like the
        // unreadable file below: staying OUT of the verdicts is what
        // keeps the promise (the prune set is the covered ids, not
        // the classified-successful ones — record's docs). The one
        // exception is the DANGLING chain: the refusal itself proves
        // the target is gone, so it answers the absence fact with no
        // read at all (SYS-009's hint — the round-1 review's P2-1).
        let disk = match target {
            PassTarget::WatchOnly(_) => continue,
            PassTarget::Gone(_) => None,
            PassTarget::Readable(path) => match read_watch_target(path) {
                ReadOutcome::Bytes(bytes) => Some(bytes),
                ReadOutcome::Absent => None,
                ReadOutcome::KeepLast { over_cap } => {
                    // An unreadable file (permissions, a dying drive,
                    // a non-regular entry, a file over the cap) is
                    // not a verdict: keep the last known state and
                    // let the next pass try again — claiming "deleted"
                    // or "matches" here would be a guess. The over-cap
                    // freeze is not silent (T-674): ONE class-only
                    // line per freeze episode — per pass, per file,
                    // the D-541 sweep-warn discipline — with the two
                    // measured facts (the observed size, the cap);
                    // rule 8/SEC-008 — no file content, no arbitrary
                    // text, the path rides the facade's field.
                    if let Some(observed) = over_cap {
                        logging::file_watch_target_over_cap(
                            &fact.id,
                            target.path(),
                            observed,
                            TARGET_READ_CAP_BYTES,
                        );
                    }
                    continue;
                }
            },
        };
        let verdict =
            classify_target_file(fact.scheme, body, &lines, disk.as_deref(), fact.ever_synced);
        verdicts.push((fact.id.clone(), verdict.flags()));
    }
    // The covered ids: every project the pass intended to classify,
    // verdict or not — the prune set of a full record.
    let covered: Vec<String> = classified
        .iter()
        .map(|fact| fact.id.clone())
        .collect::<Vec<String>>();
    // D-581's skip signal: the affected ids the pass could not even
    // probe (their roots were unavailable at pass time) — the exact
    // complement of `covered` inside the affected set, computed where
    // the outcome already knows the covered set. A full pass answers
    // empty by construction (`affected` is `None` there: its
    // unavailable roots are the normal SYS-007 removal flow, the
    // availability anchors own the return).
    let skipped_affected = affected
        .map(|ids| {
            let covered: HashSet<&str> = covered.iter().map(String::as_str).collect();
            let mut skipped: Vec<String> = ids
                .iter()
                .filter(|id| !covered.contains(id.as_str()))
                .cloned()
                .collect();
            skipped.sort();
            skipped
        })
        .unwrap_or_default();
    PassOutcome {
        by_path,
        covered,
        verdicts,
        unwatched,
        skipped_affected,
    }
}

/// The pass's target for one project (T-589/D-532): §9.4 preflight
/// step 2's resolution split into its verdict halves. A resolution
/// that ANSWERED (`Ok`) means a regular file or an absent creation
/// case — the path is read (through the watch read's own gate and
/// cap) and watched. A resolution that proved the chain DANGLING
/// (a `CLAUDE.md` → `AGENTS.md` link whose real file was deleted
/// outside the app — `BrokenLink` with a `NotFound` cause) is the
/// deleted-verdict's own evidence: the pass answers "absent" from the
/// refusal itself, with no read — the pre-T-589 fallback read of the
/// link answered `ENOENT` immediately, and this variant preserves
/// that SYS-009 hint without the read. Every OTHER refusal (a loop
/// the OS refuses to follow, a target escaping the root, a failed
/// probe, a non-regular entry) keeps only the watch half: the plain
/// joined path is watched (the honest "gone" shape for the WATCH —
/// events still route) but NEVER read, because reading it means
/// reading THROUGH the link or entry the resolution refused — the
/// audit's `/dev/zero` shape (a loop's old fallback read answered
/// `ELOOP` immediately and kept the flags; the flags-keeping is
/// preserved the same way).
enum PassTarget {
    /// The resolution answered: read (gated) and watch this path.
    Readable(PathBuf),
    /// The resolution proved the chain dangling: the deleted
    /// verdict's input, answered without any read; the path is
    /// watched.
    Gone(PathBuf),
    /// The resolution refused: watch the plain joined path, never
    /// read it — the project keeps its last known flags until a
    /// later pass resolves again.
    WatchOnly(PathBuf),
}

impl PassTarget {
    /// The path all halves carry: the routing table's key and the
    /// watch set's member.
    fn path(&self) -> &Path {
        match self {
            PassTarget::Readable(path) | PassTarget::Gone(path) | PassTarget::WatchOnly(path) => {
                path
            }
        }
    }
}

/// The watched and read path of one project's target: §9.4 preflight
/// step 2's resolution — a symlinked target (`CLAUDE.md` points at
/// `AGENTS.md`, the spec's "common case") resolves to the REAL file,
/// so the watch sits on the name external editors actually change and
/// the read sees the bytes a sync would compare (an event delivered
/// for the link spelling would never fire: §9.5 writes and atomic
/// saves rename over the real file). A dangling chain is
/// [`PassTarget::Gone`] (the refusal IS the absence fact — the
/// SYS-009 hint, answered with no read); every other refusal
/// (a loop, a target escaping the root, a non-regular entry, a failed
/// probe) is [`PassTarget::WatchOnly`] — the plain joined path,
/// watched but never read (the pre-T-589 fallback read through the
/// link the sync refuses; D-532's reading).
fn target_of(fact: &ProjectFact) -> PassTarget {
    let name = target_file_name(fact.scheme, fact.base_name);
    match resolve_target_path(&fact.root, name) {
        Ok(resolved) => PassTarget::Readable(resolved.path().to_owned()),
        // A dangling chain (the kernel answered NotFound somewhere on
        // it): the resolution itself is the "the target is gone"
        // evidence — the pre-T-589 fallback read answered ENOENT
        // immediately, and this arm answers the same fact without the
        // read (the round-1 review's P2-1: the blanket keep-flags
        // would have frozen the SYS-009 hint).
        Err(TargetPathError::BrokenLink { source, .. })
            if source.kind() == std::io::ErrorKind::NotFound =>
        {
            PassTarget::Gone(fact.root.join(name))
        }
        Err(_) => PassTarget::WatchOnly(fact.root.join(name)),
    }
}

/// One watched target's read outcome (T-589/D-532): the watch read is
/// GATED — a non-regular entry refuses before the open (an
/// open-for-read on an empty FIFO blocks, the D-131 host-verified
/// fact), and a regular file above [`TARGET_READ_CAP_BYTES`] refuses
/// with the same posture — the classification cannot honestly
/// compute a verdict it cannot read, so the project keeps its last
/// known flags and the next pass retries. The over-cap refusal
/// carries the size it observed (T-674): the freeze warn's numeric
/// fact, measured at the refusing seam.
enum ReadOutcome {
    /// The file was read.
    Bytes(Vec<u8>),
    /// The target is absent — the deleted/missing verdict's input.
    Absent,
    /// Not a regular file, over the cap, or unreadable: keep the last
    /// known flags (the `blocking_half` unreadable posture).
    /// `over_cap` is `Some(observed)` exactly when the freeze's cause
    /// is the cap — the size the gate stat measured, or the length
    /// the bounded read stopped at one byte past the cap (the growth
    /// race) — the freeze warn's fact (T-674); every other cause (a
    /// non-regular entry, a failed read) carries `None` — those
    /// freezes are not the cap's facts, and stay unnamed (the
    /// card's scope: the cap freeze only).
    KeepLast { over_cap: Option<u64> },
}

/// The gated watch read: one no-follow stat answers the entry kind
/// and the size (the cap's input — a regular file's length is the
/// truth the read would allocate), then the bounded read itself. The
/// gate's own window (a swap between the stat and the open) is the
/// honest TOCTOU posture the module's probes already carry (D-084):
/// the verdict is what the probes observed at their moment.
fn read_watch_target(path: &Path) -> ReadOutcome {
    match std::fs::symlink_metadata(path) {
        // A regular file under the cap: read it, hard-bounded.
        Ok(metadata) if metadata.is_file() && metadata.len() <= TARGET_READ_CAP_BYTES => {
            match read_bounded(path) {
                Ok(Some(bytes)) => within_cap(bytes),
                Ok(None) => ReadOutcome::Absent,
                Err(_unseen) => ReadOutcome::KeepLast { over_cap: None },
            }
        }
        // A regular file above the cap: the freeze-until-shrinks
        // posture, and the stat's length rides as the observed size —
        // the freeze warn's numeric fact (T-674), the truth the read
        // would have allocated.
        Ok(metadata) if metadata.is_file() => ReadOutcome::KeepLast {
            over_cap: Some(metadata.len()),
        },
        // Not a regular file (a FIFO, socket, device node — or a
        // symlink the resolution already refused): no verdict, keep
        // the last known flags. No size fact exists for a non-regular
        // entry — this freeze is not the cap's.
        Ok(_) => ReadOutcome::KeepLast { over_cap: None },
        // Absent at the gate: the creation case — the read loop's
        // `None` (the deleted/missing verdict).
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => ReadOutcome::Absent,
        Err(_unseen) => ReadOutcome::KeepLast { over_cap: None },
    }
}

/// The bounded read's verdict: bytes that stayed within the cap are
/// the answer; a read that crossed it (a file growing between the
/// gate's stat and EOF — [`read_bounded`] stops one byte past the
/// cap) takes the keep-the-flags posture, with the stopped length
/// riding as the observed size (the same over-cap fact the gate
/// carries — T-674's freeze warn). Pure so the cap's edge is
/// unit-testable without a growth race (the round-2 review's P3-3).
fn within_cap(bytes: Vec<u8>) -> ReadOutcome {
    if (bytes.len() as u64) <= TARGET_READ_CAP_BYTES {
        ReadOutcome::Bytes(bytes)
    } else {
        ReadOutcome::KeepLast {
            over_cap: Some(bytes.len() as u64),
        }
    }
}

/// The bounded read behind the gate: opens the path and reads at most
/// `TARGET_READ_CAP_BYTES + 1` bytes — the hard bound that holds even
/// for a file GROWING between the gate's stat and EOF (a plain
/// `fs::read` would follow the growth). Answers `None` for a file
/// that vanished between the probes (the creation/deletion race the
/// read itself resolves); every other refusal is the caller's
/// keep-the-flags posture.
fn read_bounded(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    let mut capped = file.take(TARGET_READ_CAP_BYTES + 1);
    capped.read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

/// The pass every trigger shares (the service task's own body):
/// read the snapshot and the stored hashes in one transaction
/// (SYS-005/D-105 — both halves must describe one committed
/// moment), run the blocking half on the pool, then diff, emit and
/// record. `affected: None` is the full pass (subscriptions + every
/// available project); `Some(ids)` re-checks only those projects and
/// leaves the routing table and the pruning alone. Generic over
/// [`WatchBackend`] only so the composite unit proof drives this
/// half's pieces over the fake backend; production runs the real
/// backend.
///
/// Failures propagate in the §7.10 `AppError` shape and emit
/// nothing; nothing is recorded either, so the next trigger re-runs
/// the pass (at-least-once). A failed emit is a missed update, not
/// lost state: the cache deliberately stays unrecorded and the
/// [`logging::file_watch_emit_failed`] warn marks it. A full pass's
/// refused-watch set is recorded here and, when a non-empty answer
/// differs from the previously recorded one, the one-line
/// [`logging::file_watch_refused`] warn opens the degradation
/// episode ([`refused_warn_counts`] — the gate).
async fn refresh_pass<B: WatchBackend + Send + 'static, R: Runtime>(
    app: &AppHandle<R>,
    watcher: &Arc<Mutex<TargetWatcher<B>>>,
    by_path: &mut HashMap<PathBuf, String>,
    affected: Option<&HashSet<String>>,
) -> Result<PassReport, AppError> {
    let database = managed_db(app)?;
    let (snapshot, rows) = database
        .run(move |transaction| {
            let snapshot = read_build_snapshot(transaction).map_err(build_snapshot_to_app_error)?;
            let rows = eunomia_store::projects::list(transaction, ListScope::Active)
                .map_err(projects_store_to_app_error)?;
            Ok((snapshot, rows))
        })
        .await?;
    let facts = facts_of(&snapshot, &rows);
    let snapshot = Arc::new(snapshot);
    let pool_watcher = Arc::clone(watcher);
    let affected = affected.cloned();
    // Captured before the move: the recording pass below needs to
    // know whether this was a full pass (pruning) after the closure
    // consumed the set.
    let full_pass = affected.is_none();
    let mut outcome = tauri::async_runtime::spawn_blocking(move || {
        blocking_half(&pool_watcher, &snapshot, &facts, affected.as_ref())
    })
    .await
    .map_err(join_failure_to_app_error)?;

    if let Some(ref new_table) = outcome.by_path {
        *by_path = new_table.clone();
    }
    // The skip signal leaves the outcome before `finish_pass`
    // consumes it: the loop reads it after the bookkeeping, so the
    // extraction cannot borrow what the recording is about to take.
    let skipped_affected = std::mem::take(&mut outcome.skipped_affected);
    let state = app.state::<FileWatchState>();
    let changes = finish_pass(&state, outcome, full_pass, |event| event.emit(app));
    Ok(PassReport {
        changes,
        skipped_affected,
    })
}

/// The post-pass bookkeeping every pass shares — diff, deliver,
/// record — factored around an injectable emitter (the round-2 F-1
/// fix) so the unit suite can drive the production sequence,
/// failing emitter included:
///
/// - The refused-watch fact is recorded and its episode gated BEFORE
///   the delivery, deliberately outside the at-least-once verdict
///   discipline: a refused watch is a fact about the WATCH, not about
///   any file's content, so a failed diff emit must neither drop the
///   episode's warn nor leave the notice one pass stale (the round-1
///   P2-1 ordering — pinned by the failing-emitter test, which is the
///   reason this function exists).
/// - The diff is delivered through `emit`; a failure logs the
///   missed-update warn and deliberately records NOTHING — the cache
///   stays stale so the next trigger re-detects and re-emits
///   (at-least-once).
/// - A delivered diff (or an empty one) records the verdicts, a full
///   pass pruning to its covered set.
fn finish_pass<F>(
    state: &FileWatchState,
    outcome: PassOutcome,
    full_pass: bool,
    emit: F,
) -> Vec<ProjectFileChange>
where
    F: FnOnce(&FileChangedEvent) -> Result<(), tauri::Error>,
{
    if let Some(unwatched) = outcome.unwatched
        && let Some((gone, limit, other)) = record_refusals(state, unwatched)
    {
        logging::file_watch_refused(gone, limit, other);
    }
    let changes = state.diff_against_last(&outcome.verdicts);
    if !changes.is_empty() {
        let event = FileChangedEvent {
            changes: changes.clone(),
        };
        if let Err(error) = emit(&event) {
            logging::file_watch_emit_failed(&error);
            return changes;
        }
    }
    state.record(
        &outcome.verdicts,
        if full_pass {
            Some(&outcome.covered)
        } else {
            None
        },
    );
    changes
}

/// Records a full pass's refused-watch set into the session state and
/// answers whether the pass opened (or reshaped) a degradation
/// episode — the transition [`logging::file_watch_refused`] warns on
/// ([`refused_warn_counts`] is the pure decision). Extracted as one
/// step so the composite proof drives the production sequence
/// (record, then gate on the swap's previous) instead of mirroring it
/// (the round-1 P3-3 fix): a dropped or reordered half fails the
/// unit suite, not just the code reader.
fn record_refusals(
    state: &FileWatchState,
    unwatched: BTreeMap<String, WatchRefusalKind>,
) -> Option<(usize, usize, usize)> {
    let previous = state.note_unwatched(unwatched.clone());
    refused_warn_counts(&unwatched, &previous)
}

/// The refused-watch warn's decision and payload (D-155): a full pass
/// warns through [`logging::file_watch_refused`] only when its
/// refused map is NON-EMPTY and differs from the previously recorded
/// one — the transition opens (or reshapes) a degradation episode,
/// the `log_rotation_failed` gate — and the payload is the per-class
/// counts. A standing refusal (`new == previous`, both non-empty)
/// repeats nothing; a recovered pass (`new` empty) logs nothing at
/// all: the no-line policy for converged passes, the healed
/// convergence speaks for itself. Pure over the two maps so the gate
/// is unit-testable apart from the service task the warn fires from
/// (the thread-local subscriber cannot capture the runtime's
/// threads — the D-032/D-143 boundary; the line itself is tested in
/// `logging.rs`, the call site is a one-line forward).
fn refused_warn_counts(
    new: &BTreeMap<String, WatchRefusalKind>,
    previous: &BTreeMap<String, WatchRefusalKind>,
) -> Option<(usize, usize, usize)> {
    if new.is_empty() || new == previous {
        return None;
    }
    let count = |kind: WatchRefusalKind| new.values().filter(|k| **k == kind).count();
    Some((
        count(WatchRefusalKind::Gone),
        count(WatchRefusalKind::Limit),
        count(WatchRefusalKind::Other),
    ))
}

/// The wire spelling of a refusal class — the closed vocabulary the
/// SYS-010 non-blocking notice serves per row (`"gone" | "limit" |
/// "other"`, the `unavailable_reason` precedent for a closed
/// vocabulary on the `projects_list` wire). Single-sourced here so
/// the notice carrier and any later consumer cannot drift.
pub(crate) fn refusal_wire_class(kind: WatchRefusalKind) -> &'static str {
    match kind {
        WatchRefusalKind::Gone => "gone",
        WatchRefusalKind::Limit => "limit",
        WatchRefusalKind::Other => "other",
    }
}

// ---- the service ----------------------------------------------------------

/// The availability listener's half of the refresh slot (the P3-5
/// fix, D-298 reading 2), over the captured pair — the flag and the
/// bus sender the listener clones out of the managed state. One wave
/// arms the slot and pushes ONE [`Command::AvailabilityRefresh`]
/// permit on the false→true arming, so a burst of waves collapses
/// into the one outstanding permit (the queued pass re-derives the
/// whole world at run time, so the LAST state wins and no trigger's
/// information is lost — the mock's semantics, D-298); a wave
/// arriving while the permit is already consumed and the pass is live
/// re-arms a fresh one (the release half runs at consumption, before
/// the pass — the wave re-triggers instead of being swallowed). The
/// one residual drop window is a FULL bus at the exact arming
/// instant: the push failure releases the slot, so a later wave
/// retries instead of the slot staying armed forever with nothing
/// queued (a dead slot would swallow EVERY later wave) — the drop
/// itself is covered by the next refresh point, the reconciliation
/// anchor ([`BUS_CAPACITY`]). The single implementation of the arm:
/// the listener drives it over its captured pair (the capture must
/// not be the `AppHandle`: the round-1 review's P3-3 cycle), the
/// tests over the state's own fields.
fn arm_availability_refresh(slot: &AtomicBool, trigger: &tauri::async_runtime::Sender<Command>) {
    if slot.swap(true, Ordering::AcqRel) {
        return;
    }
    if trigger.try_send(Command::AvailabilityRefresh).is_err() {
        slot.store(false, Ordering::Release);
    }
}

/// The consumption half of the refresh slot — the flag's release. The
/// single implementation; [`FileWatchState::release_availability_refresh`]
/// delegates, and the caller sites (the direct
/// [`Command::AvailabilityRefresh`] arm and the drain) run it BEFORE
/// the pass.
fn release_availability_slot(slot: &AtomicBool) {
    slot.store(false, Ordering::Release);
}

/// Subscribes to T-079's `state://project-availability` event: every
/// diff requests a refresh through the availability slot
/// ([`FileWatchState::arm_availability_refresh`] — the P3-5 last-wins
/// coalescing), so the watch set follows folders that die and return
/// (SYS-007's add/remove rule) while a burst of diffs collapses into
/// ONE outstanding permit and a wave arriving mid-pass re-triggers a
/// fresh pass. Called by the shared session tail (D-186) BEFORE the
/// startup availability recheck is spawned —
/// Rust listeners deliver synchronously inside `emit`, so a listener
/// registered earlier cannot miss the session's first verdicts.
pub(crate) fn listen_availability<R: Runtime>(app: &AppHandle<R>) {
    // The capture is the slot flag and the bus sender, cloned out of
    // the managed state — never the AppHandle itself: the closure
    // lives in the manager's listener map, and a captured handle
    // would cycle the manager through it (the round-1 review's
    // P3-3) — the Sender-only capture the pre-slot shape had, plus
    // the flag the slot needs.
    let state = app.state::<FileWatchState>();
    let slot = Arc::clone(&state.refresh_pending);
    let trigger = state.trigger.clone();
    <ProjectAvailabilityEvent as Event>::listen(app, move |_diff| {
        arm_availability_refresh(&slot, &trigger);
    });
}

/// The pump's one step, extracted after the watcher's own `dispatch`
/// precedent (D-139, its round-1 P2-2 follow-up) so the mapping is
/// drivable without notify's event thread: one debounced
/// [`WatchEvent`] becomes the command the service task consumes on
/// the bus. A `Changed`/`Removed` delivery names exactly its own
/// file — the partial re-read's input, SYS-008's noise filter. The
/// backend's LOST-EVENTS signal ([`WatchEvent::Backend`], SYS-010: an
/// event-queue overflow — delivered by inotify as a rescan flag
/// riding an ordinary batch — or a stream-error batch alike, D-139)
/// is the one full re-check of everything, FIRE-AND-FORGET:
/// `done: None`, because no caller waits on this trigger's outcome
/// (the one awaited seam — the mutation twin — builds its own ack
/// pair).
///
/// The send is a `try_send` onto the bounded bus: a FULL bus drops
/// the delivery instead of blocking the pump behind a slow pass (the
/// drop is covered by the next refresh point, the reconciliation
/// anchor — see [`BUS_CAPACITY`]), and a CLOSED bus (the service task
/// gone at app teardown) drops it too — never a panic, the same
/// delivery-while-the-consumer-lives contract as the watcher's sink.
/// The pump's permit is deliberately a plain `Refresh`, never the
/// availability variant: it must not release the slot whose permit
/// may still be queued (the identity rule — the round-1 review's
/// P2-1).
fn pump_event(event: WatchEvent, trigger: &tauri::async_runtime::Sender<Command>) {
    let command = match event {
        WatchEvent::Changed(path) | WatchEvent::Removed(path) => Command::FilesChanged(vec![path]),
        // SYS-010's degrade: one full re-check of everything.
        WatchEvent::Backend => Command::Refresh { done: None },
    };
    let _ = trigger.try_send(command);
}

/// D-581's scheduler: ONE delayed fire-and-forget full pass, armed
/// by the service loop when a partial pass skipped an affected id
/// (its root was unavailable at pass time — the timing wall: a
/// follow-up fired AT the partial pass would probe the same dead
/// world and arm nothing, while a root back at pass time never
/// triggers; the delay is what lets the trigger and the heal
/// coexist). The caller coalesces: the loop's own outstanding flag
/// keeps at most ONE scheduled follow-up between full passes (the
/// card's "coalesced" — a permit dropped by a full bus leaves the
/// flag set until the next full pass, the honest-abandonment
/// posture). The task is detached on tauri's async runtime and
/// holds ONLY this `Sender` clone — never the `AppHandle` (the
/// round-1 P3-3 capture discipline) — and its send is a
/// `try_send` of the PLAIN fire-and-forget `Refresh`, never the
/// availability variant (the identity rule: the slot is released
/// by its own permit's consumption alone, and a follow-up shaped
/// as a permit would free the slot without a wave and swallow the
/// next availability pass). A full bus honestly abandons the
/// permit (the [`BUS_CAPACITY`] contract — the next anchor
/// re-derives without loss), a closed bus (teardown) drops it
/// silently, and a FAILED pass is the service loop's own §10 line
/// (D-155's every-error-once — the `Refresh` arm the command
/// lands in). `delay` is the caller's: production passes
/// [`FileWatchState`]'s [`REARM_FOLLOW_UP_DELAY`]; the tests
/// shrink it.
fn schedule_rearm_follow_up(trigger: tauri::async_runtime::Sender<Command>, delay: Duration) {
    tauri::async_runtime::spawn(async move {
        // The D-054 retention-tick precedent: tauri's async runtime
        // re-exports its task API but not its timers, so the sleep
        // is tokio's own `time` feature — already this crate's
        // dependency row, no new edge crosses the rule 9 line.
        tokio::time::sleep(delay).await;
        let _ = trigger.try_send(Command::Refresh { done: None });
    });
}

/// Spawns the service: the fs watcher (failure to start it degrades —
/// no watching this session, the launch unaffected, SYS-010's
/// no-crash posture; the diagnostic line is
/// [`logging::file_watch_init_failed`], logged by the `lib.rs`
/// degrade arm), the pump thread that turns debounced
/// [`WatchEvent`]s into commands, and the single consumer task that
/// serializes every pass (the no-ticket guarantee of the diff
/// contract). The startup `Refresh` permit is dropped before the
/// spawn (the dirty service's precedent).
///
/// # Errors
///
/// [`WatcherInitError`] when the watcher backend cannot be
/// constructed: nothing is spawned, the bus's receiving half is
/// dropped (later `try_send`s fail silently — the intended degrade).
pub(crate) fn spawn_service<R: Runtime>(
    app: AppHandle<R>,
    commands: tauri::async_runtime::Receiver<Command>,
    debounce: Duration,
) -> Result<(), WatcherInitError> {
    let (event_sender, event_receiver) = std::sync::mpsc::channel::<WatchEvent>();
    let watcher = Arc::new(Mutex::new(TargetWatcher::new(debounce, event_sender)?));
    app.state::<FileWatchState>()
        .trigger(Command::Refresh { done: None });

    // The pump: the debouncer's closure delivers onto a std channel
    // from its own thread; this thread is the async side's bridge.
    // It exits when the watcher drops (the channel closes) — with the
    // service task at app teardown, or never in between. The
    // event→command step itself lives in [`pump_event`], extracted so
    // the mapping is testable without notify's event thread (the
    // `dispatch` precedent, D-139).
    let pump_trigger = app.state::<FileWatchState>().trigger.clone();
    std::thread::spawn(move || {
        while let Ok(event) = event_receiver.recv() {
            pump_event(event, &pump_trigger);
        }
    });

    let service_watcher = Arc::clone(&watcher);
    tauri::async_runtime::spawn(async move {
        let mut commands = commands;
        let mut by_path: HashMap<PathBuf, String> = HashMap::new();
        // D-581's coalescing flag (the round-1 review's P3-2): at most
        // ONE delayed follow-up is outstanding. A plain loop local,
        // not a state slot: both edges live on this single task —
        // the skipping partial pass SETS it as it schedules, every
        // COMPLETED full pass clears it (whatever triggered the pass,
        // it re-derived the world and paid the debt; the follow-up
        // already queued still runs, converging and idempotent). A
        // permit dropped by a full bus leaves the flag set until the
        // next full pass — the honest-abandonment posture, never
        // worse than the pre-fix world.
        let mut rearm_follow_up_outstanding = false;
        // The tests' stop ack (T-342): taken out of the command and
        // answered only after this task has dropped everything it
        // holds — see the tail below.
        #[cfg(test)]
        let mut stop_ack: Option<tauri::async_runtime::Sender<()>> = None;
        #[cfg(test)]
        let mut stopping = false;
        // The label is consumed by the `cfg(test)` stop arms only, so a
        // production build sees it unused (the trait of a test seam
        // living inside the production loop).
        #[cfg_attr(not(test), allow(unused_labels))]
        'service: while let Some(command) = commands.recv().await {
            match command {
                Command::Refresh { done } => {
                    let result = refresh_pass(&app, &service_watcher, &mut by_path, None).await;
                    // The §10 every-error line, only for the
                    // fire-and-forget trigger (startup, the
                    // lost-events signal, and — since T-589/D-532 —
                    // the after-sync seam's permit): an awaited
                    // failure's durable half is the CALLER's (the
                    // `file_watch_mutation_refresh_degraded` warn,
                    // T-278), so every failure is logged exactly
                    // once (D-155).
                    if let (Err(error), None) = (&result, done.as_ref()) {
                        logging::file_watch_pass_failed(error);
                    }
                    app.state::<FileWatchState>().note_pass();
                    // A completed full pass pays the re-arm debt
                    // (D-581's coalescing flag).
                    rearm_follow_up_outstanding = false;
                    if let Some(done) = done {
                        // The ack carries the DIFF alone: the awaited
                        // seam's contract is `Vec<ProjectFileChange>`
                        // — the skip signal is the loop's own input,
                        // never a caller's answer (D-581).
                        let _ = done.try_send(result.map(|report| report.changes));
                    }
                }
                Command::AvailabilityRefresh => {
                    // The slot's consumption half (the P3-5 slot): the
                    // release happens BEFORE the pass, so a wave
                    // arriving while this pass runs arms a fresh
                    // permit (the last-wins re-trigger). ONLY this
                    // command releases — it IS the availability
                    // permit; the startup push and the pump's
                    // lost-events signal ride the plain fire-and-
                    // forget `Refresh` and must not free a slot whose
                    // permit may still be queued (the round-1 review's
                    // P2-1 identity rule).
                    app.state::<FileWatchState>().release_availability_refresh();
                    let result = refresh_pass(&app, &service_watcher, &mut by_path, None).await;
                    // Fire-and-forget like the permit: the §10
                    // every-error line is this arm's own durable half
                    // (D-155).
                    if let Err(error) = &result {
                        logging::file_watch_pass_failed(error);
                    }
                    app.state::<FileWatchState>().note_pass();
                    // A completed full pass pays the re-arm debt
                    // (D-581's coalescing flag).
                    rearm_follow_up_outstanding = false;
                }
                #[cfg(test)]
                Command::Shutdown { done } => {
                    stop_ack = done;
                    stopping = true;
                    break 'service;
                }
                Command::FilesChanged(paths) => {
                    // Coalesce: batches queued behind this one collapse
                    // into a single re-read; a Refresh queued behind
                    // file events SUBSUMES them (it re-checks
                    // everything) and runs instead — whether or not it
                    // wants an ack. `refresh_seen` is tracked apart
                    // from the ack sender precisely because a
                    // fire-and-forget Refresh carries `done: None`:
                    // storing the sender alone would collapse "a
                    // Refresh happened" into "an ack is owed" and
                    // silently downgrade the availability listener's
                    // and the SYS-010 lost-events re-checks into a
                    // partial pass (the round-1 review's P1-2).
                    let mut all_paths = paths;
                    let mut refresh_seen = false;
                    let mut refresh_done = None;
                    while let Ok(next) = commands.try_recv() {
                        match next {
                            Command::FilesChanged(mut more) => all_paths.append(&mut more),
                            Command::Refresh { done } => {
                                refresh_seen = true;
                                refresh_done = done;
                                break;
                            }
                            Command::AvailabilityRefresh => {
                                // The availability permit subsumed by
                                // the drain's full pass — the slot's
                                // consumption half at the drain, the
                                // same before-the-pass rule as the
                                // direct arm.
                                refresh_seen = true;
                                app.state::<FileWatchState>().release_availability_refresh();
                                break;
                            }
                            // A stop queued behind a file batch ends
                            // the task now; the batch's work is moot.
                            #[cfg(test)]
                            Command::Shutdown { done } => {
                                stop_ack = done;
                                stopping = true;
                                break 'service;
                            }
                        }
                    }
                    if refresh_seen {
                        let result = refresh_pass(&app, &service_watcher, &mut by_path, None).await;
                        // Same every-error-once rule as the Refresh
                        // arm: warn here only when no caller awaits
                        // the failure (D-155).
                        if let (Err(error), None) = (&result, refresh_done.as_ref()) {
                            logging::file_watch_pass_failed(error);
                        }
                        app.state::<FileWatchState>().note_pass();
                        // A completed full pass pays the re-arm debt
                        // (D-581's coalescing flag).
                        rearm_follow_up_outstanding = false;
                        if let Some(done) = refresh_done {
                            // The ack carries the DIFF alone — the
                            // same contract note as the Refresh arm.
                            let _ = done.try_send(result.map(|report| report.changes));
                        }
                        continue;
                    }
                    let affected: HashSet<String> = all_paths
                        .iter()
                        .filter_map(|path| by_path.get(path).cloned())
                        .collect();
                    // Empty after routing = noise (events for files
                    // no longer in the set): no pass, no read.
                    if !affected.is_empty() {
                        // A partial pass carries no ack by construction
                        // — fire-and-forget like its trigger, so the
                        // durable half of a failure is here (D-155).
                        let result =
                            refresh_pass(&app, &service_watcher, &mut by_path, Some(&affected))
                                .await;
                        if let Err(error) = &result {
                            logging::file_watch_pass_failed(error);
                        }
                        app.state::<FileWatchState>().note_pass();
                        // D-581's trigger: the pass skipped an affected
                        // id — its root was unavailable AT PASS TIME,
                        // the one fact a partial pass cannot act on
                        // (`set_files` runs on full passes only) while
                        // the watch on the old inode is dead (Linux:
                        // the folder's deletion ended it). ONE delayed
                        // fire-and-forget full pass asks for the re-arm
                        // — and the coalescing flag keeps it ONE
                        // outstanding while no full pass has run since:
                        // an actively edited root that stays unavailable
                        // would otherwise buy a full-workspace pass per
                        // debounced batch (the round-1 review's P3-2,
                        // the card's own "coalesced"). The folder is
                        // typically back by the follow-up, and a root
                        // still gone at it is the anchors' to heal —
                        // never a loop here.
                        if let Ok(report) = result
                            && !report.skipped_affected.is_empty()
                            && !rearm_follow_up_outstanding
                        {
                            rearm_follow_up_outstanding = true;
                            let state = app.state::<FileWatchState>();
                            schedule_rearm_follow_up(state.trigger.clone(), state.rearm_delay);
                        }
                    }
                }
            }
        }
        // The stop's ack is answered LAST (T-342): the loop only ends
        // on a stop (or a bus that closed, where no ack exists), and
        // the caller awaits this before dropping its temp roots — so
        // the `AppHandle`, the watcher, the bus's receiving half and
        // the routing table are released first, not concurrently.
        #[cfg(test)]
        if stopping {
            drop(app);
            drop(service_watcher);
            drop(commands);
            drop(by_path);
            if let Some(done) = stop_ack.take() {
                let _ = done.try_send(());
            }
        }
    });
    Ok(())
}

/// The after-sync seam (SYS-008's "right after a sync"; the §9.4
/// pipeline's T-118 entry), FIRE-AND-FORGET (T-589/D-532): one FULL
/// pass is requested — subscriptions re-converged (a sync may have
/// created files), every available project's verdict recomputed,
/// `written`/`unchanged` projects therefore clean again — by pushing
/// a `Refresh { done: None }` permit onto the service bus and
/// returning at once. The run row is terminal and the SYS-004 flag is
/// released BEFORE the sync pipeline calls this seam, so NOTHING
/// about the sync's answer may wait on the watch service: the
/// pre-T-589 await parked `sync_run` forever on the one consumer
/// task's liveness (the audit's P1 — a wedged pass is exactly the
/// world the await could not outlive, and D-156's "the phases would
/// have hung first" premise was disproved by the watch pass reading a
/// path the phases refuse).
///
/// The never-fatal posture is structural now: a full bus drops the
/// permit (the [`FileWatchState::trigger`] contract — honest
/// abandonment, convergence is the anchor set's: every full pass
/// re-derives the watch set from the project table, and the next
/// anchor re-derives it without loss), and a CLOSED bus (teardown, or
/// a receiver a caller dropped) drops it silently — while the
/// recovery-mode bus is merely PARKED (`StateServices` holds the
/// receiving half until a recovery command arms the service), so a
/// permit pushed there would queue and run at the arming. The seam is
/// unreachable without a database anyway (`sync_run` needs one). A
/// FAILED pass is logged by the service loop's own fire-and-forget
/// arm ([`logging::file_watch_pass_failed`], D-155's every-error-once
/// — the durable half that `sync_run_degraded`'s retired `watch`
/// member used to carry). The callers that DO need an answer — the
/// interactive project mutations — await the bounded twin
/// ([`refresh_after_mutation`], T-280/D-156); this seam asks for
/// convergence, never for a result.
///
/// # Panics
///
/// Never: the send is the whole body, and `try_send` onto a full or
/// dead bus is the intended drop, not an error path.
pub(crate) fn refresh_after_sync<R: Runtime>(app: &AppHandle<R>) {
    app.state::<FileWatchState>()
        .trigger(Command::Refresh { done: None });
}

/// The BOUNDED awaited seam for INTERACTIVE mutation callers
/// (T-280/D-156; since T-589/D-532 the only awaited seam — the
/// after-sync trigger is fire-and-forget): the same `Refresh`
/// command and ack, but the caller waits at most
/// [`FileWatchState`]'s budget ([`MUTATION_REFRESH_BUDGET`] in
/// production) for the answer, because an interactive command's
/// response must not hang on a stuck mount the pass probes. The
/// budget bounds the WHOLE send-and-await region: a full bus
/// backpressures the send behind a hung pass just as it would delay
/// the ack, and bounding only half the region would leave the
/// unbounded path (D-156).
///
/// # Degrade (the honest reading, D-156)
///
/// On expiry the caller answers [`mutation_refresh_timeout`] — the
/// class-only "the pass did not answer in time" error — and the
/// refresh CONTINUES IN THE BACKGROUND, never cancelled: an
/// enqueued command stays queued (the service runs the pass whenever
/// it becomes free; its ack then fires into this caller's dropped
/// receiver and is ignored by the service's own `let _`), and if the
/// bus was full the send was dropped and never enqueued — that
/// refresh is honestly abandoned. Either way convergence is the
/// anchor set's, not the wait's: every full pass re-derives the
/// watch set from the project table (D-144's idempotent
/// convergence), so the next anchor re-derives it without loss.
/// Cancelling the walk is deliberately NOT offered — for an ADD the
/// verdict inputs the user just created matter, and a walk the
/// service can still finish is worth more than a walk nobody ran.
///
/// # Errors
///
/// The pass's [`AppError`] when the pass answered within the budget;
/// [`send_error()`]'s `FileWatchGone` when the bus itself is gone
/// (no service — the fast refusal, unchanged by the budget);
/// [`mutation_refresh_timeout`] when the budget expires. Recovery
/// mode is answered HERE with the honest `NoDatabase` through
/// [`managed_db`], never a wait (the after-sync seam, fire-and-forget
/// since T-589/D-532, has no answer to give and no wait to arm).
pub(crate) async fn refresh_after_mutation<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Vec<ProjectFileChange>, AppError> {
    managed_db(app)?;
    let budget = app.state::<FileWatchState>().mutation_budget;
    let (done_sender, mut done) =
        tauri::async_runtime::channel::<Result<Vec<ProjectFileChange>, AppError>>(1);
    // The region bounded is send + ack BOTH (the doc above): one
    // timeout wraps them together, so a backpressured send degrades
    // at the same budget the ack would. `tokio::time` is already a
    // dependency of this crate (D-054's retention tick; no new
    // feature crosses the rule 9 line — D-156).
    let bounded = async {
        send_refresh_command(app, done_sender).await?;
        await_ack(&mut done).await
    };
    match tokio::time::timeout(budget, bounded).await {
        Ok(result) => result,
        Err(_expired) => Err(mutation_refresh_timeout()),
    }
}

/// The command send of the one awaited seam
/// ([`refresh_after_mutation`]): one `Refresh` with an ack, onto
/// the single service task's bus — there is no second refresh path
/// (D-144), and since T-589 no second WAIT POLICY either (the
/// after-sync trigger is fire-and-forget).
async fn send_refresh_command<R: Runtime>(
    app: &AppHandle<R>,
    done: tauri::async_runtime::Sender<Result<Vec<ProjectFileChange>, AppError>>,
) -> Result<(), AppError> {
    app.state::<FileWatchState>()
        .trigger
        .clone()
        .send(Command::Refresh { done: Some(done) })
        .await
        .map_err(|_send| send_error())
}

/// The ack await of the one awaited seam: the pass's own result, or
/// the honest "the service is not answering" fallback when the
/// channel closed first.
async fn await_ack(
    done: &mut tauri::async_runtime::Receiver<Result<Vec<ProjectFileChange>, AppError>>,
) -> Result<Vec<ProjectFileChange>, AppError> {
    match done.recv().await {
        Some(result) => result,
        None => Err(send_error()),
    }
}

/// The honest "the watch service is not answering" fallback — the
/// D-037 class-only diagnostic shape.
fn send_error() -> AppError {
    d037_fallback("FileWatchGone", "the file-watch service is not running")
}

/// The bounded mutation seam's expiry answer — [`send_error`]'s
/// D-037 class-only shape with its own discriminable kind: the
/// service exists, the pass simply did not answer within the
/// budget (the stuck-mount world; T-280/D-156). Never logged by
/// this seam: the caller degrades with its own
/// `file_watch_mutation_refresh_degraded` warn (T-278, landed —
/// the gone service, the pass failure and this timeout are that
/// line's three classes; the D-156 boundary's recorded window).
fn mutation_refresh_timeout() -> AppError {
    d037_fallback(
        "FileWatchTimeout",
        "the watch pass did not answer within the mutation budget",
    )
}

#[cfg(test)]
mod tests {
    //! The pure halves of the service — the SYS-008 verdict over
    //! literal file bytes, the diff semantics over the clean
    //! baseline, the wire name, the debounce literal, the pump's
    //! event→command mapping over a bounded channel, and the SYS-010
    //! refused-watch halves (the recording/swap, the warn gate, the
    //! wire vocabulary, and the composite proof over the fake
    //! backend). The mock-runtime halves (the card's criteria, the
    //! triggers, the subscription changes, the notice carrier) live
    //! in `ipc_tests.rs`, which owns the mock-app harness.

    use std::path::Path;

    use super::*;
    use eunomia_core::assignment::AssignmentTarget;
    use eunomia_core::creation_marker::{MarkerTime, creation_marker_line};
    use eunomia_core::extra_files::ExtraFileLines;
    use eunomia_core::library::{
        Instruction, InstructionState, ItemId, LibraryItem, Variant, VariantId,
    };
    use eunomia_core::project::{
        BaseName, ExtraFile, ExtraFilePosition, ProjectId, ProjectWriteSettings,
    };
    use eunomia_core::snapshot::SnapshotProject;
    use eunomia_core::target_file::build_content;

    // ---- the wire name and the debounce literal ------------------------

    #[test]
    fn the_event_name_is_the_spec_literal() {
        // The wire name is the frontend's whole contract; pinned
        // against the §7.10/§5.7 literal exactly like the other two
        // state events.
        assert_eq!(FileChangedEvent::NAME, "state://file-changed");
    }

    #[test]
    fn the_debounce_is_the_sys_007_literal() {
        // SYS-007 fixes 300 ms; the constant is production's only
        // spelling of it (the service's parameter exists for the
        // tests' short windows).
        assert_eq!(DEBOUNCE, Duration::from_millis(300));
    }

    #[test]
    fn the_mutation_budget_is_the_recorded_ten_seconds() {
        // D-156's recorded value: an order of magnitude above any
        // healthy full pass's worst case (no false degrade under
        // load), inside the interactive-patience band. Pinned so the
        // value cannot drift silently — changing it is a decision,
        // and the decision trail lives in DECISIONS.md.
        assert_eq!(MUTATION_REFRESH_BUDGET, Duration::from_secs(10));
    }

    #[test]
    fn the_state_defaults_to_the_recorded_mutation_budget() {
        // Production constructs through `new()`; the constructor's
        // default IS the constant (the knob changes only what a test
        // explicitly overrides).
        assert_eq!(state_only().mutation_budget, MUTATION_REFRESH_BUDGET);
        assert_eq!(
            FileWatchState::with_budget(Duration::from_millis(1))
                .0
                .mutation_budget,
            Duration::from_millis(1)
        );
    }

    #[test]
    fn the_rearm_follow_up_delay_is_the_recorded_two_seconds() {
        // The literal pin (the MUTATION_REFRESH_BUDGET precedent):
        // the value is D-581's recorded heuristic — a window wide
        // enough for a quick remove-and-recreate to complete inside
        // it (the follow-up heals only a root that is back), far
        // below anything a user would read as a stall — and the pin
        // forces any future change to touch this line and the record
        // together.
        assert_eq!(
            REARM_FOLLOW_UP_DELAY,
            Duration::from_secs(2),
            "the re-arm follow-up delay (D-581): the recorded policy value"
        );
    }

    #[test]
    fn the_state_defaults_to_the_recorded_rearm_delay() {
        // The knob posture's wiring pin (the mutation-budget twin):
        // `new()` and `with_budget()` carry the recorded constant, so
        // the deployed delay is the one D-581 records — a production
        // seam built from a literal would drift from the record
        // (only this module's own acceptance proof shrinks it).
        assert_eq!(state_only().rearm_delay, REARM_FOLLOW_UP_DELAY);
        assert_eq!(
            FileWatchState::with_budget(Duration::from_millis(1))
                .0
                .rearm_delay,
            REARM_FOLLOW_UP_DELAY,
            "with_budget shrinks the BUDGET alone — the re-arm delay \
             keeps the recorded constant"
        );
    }

    #[test]
    fn the_two_not_answering_answers_carry_the_d037_envelope() {
        // The seam's two `Err` constructors (D-423's fold): the
        // full-envelope oracle the ipc pins leave at kind-and-code
        // granularity — the label AND the class-only sentence are
        // the wire contract the add flow's degrade line and the
        // expiry answer read, so both are pinned as literals here
        // (the `retention.rs` `the_fallback_shape_carries_the_reason`
        // shape: a direct drive of the private constructor, no
        // visibility widened). `os_code` is `None` by the family's
        // shape — no OS fact exists for "the service is not
        // answering".
        for (name, error, kind, message) in [
            (
                "the gone refusal",
                send_error(),
                "FileWatchGone",
                "the file-watch service is not running",
            ),
            (
                "the expiry answer",
                mutation_refresh_timeout(),
                "FileWatchTimeout",
                "the watch pass did not answer within the mutation budget",
            ),
        ] {
            assert_eq!(error.code.as_str(), "E_DB_LOCKED", "{name}: the code");
            assert_eq!(error.message_key, "errors.db_locked", "{name}: the key");
            assert!(error.params.is_empty(), "{name}: no params");
            let Some(details) = error.details else {
                panic!("{name}: the details carry the cause")
            };
            assert_eq!(details.os_code, None, "{name}: no OS fact");
            assert_eq!(details.os_kind.as_deref(), Some(kind), "{name}: the label");
            assert_eq!(
                details.os_message.as_deref(),
                Some(message),
                "{name}: the class-only sentence"
            );
        }
    }

    // ---- the diff semantics (D-112's shape over the clean baseline) ---

    /// The state without its receiver — the pure half's fixture.
    fn state_only() -> FileWatchState {
        FileWatchState::new().0
    }

    fn verdict(id: &str, flags: FileFlags) -> (String, FileFlags) {
        (id.to_owned(), flags)
    }

    fn modified() -> FileFlags {
        FileFlags {
            external_changed: true,
            file_deleted: false,
        }
    }

    fn deleted() -> FileFlags {
        FileFlags {
            external_changed: false,
            file_deleted: true,
        }
    }

    fn change(id: &str, flags: FileFlags) -> ProjectFileChange {
        ProjectFileChange {
            project_id: id.to_owned(),
            external_changed: flags.external_changed,
            file_deleted: flags.file_deleted,
        }
    }

    #[test]
    fn a_first_observation_of_a_clean_project_is_no_change() {
        // The baseline rule: an unobserved project counts as clean, so
        // an all-healthy startup has nothing to report.
        let state = state_only();
        assert_eq!(state.diff_against_last(&[verdict("p1", CLEAN)]), Vec::new());
    }

    #[test]
    fn first_observations_of_modified_and_deleted_projects_are_changes() {
        // SYS-008's startup warning and SYS-009's hint both surface on
        // the very first pass — no second pass may be needed.
        let state = state_only();
        assert_eq!(
            state.diff_against_last(&[
                verdict("p1", modified()),
                verdict("p2", deleted()),
                verdict("p3", CLEAN),
            ]),
            vec![change("p1", modified()), change("p2", deleted())]
        );
    }

    #[test]
    fn a_changed_verdict_is_reported_in_both_directions() {
        // modified → clean (a sync rewrote the file: MAIN-028's icon
        // must clear) and clean → modified (the external edit) are
        // both changes the event carries.
        let state = state_only();
        state.record(&[verdict("p1", modified())], None);
        assert_eq!(
            state.diff_against_last(&[verdict("p1", CLEAN)]),
            vec![change("p1", CLEAN)]
        );
        state.record(&[verdict("p1", CLEAN)], None);
        assert_eq!(
            state.diff_against_last(&[verdict("p1", modified())]),
            vec![change("p1", modified())]
        );
    }

    #[test]
    fn an_unchanged_verdict_is_not_a_change_even_flagged() {
        // Idempotence: repeated passes over an unchanged world are
        // silent — what makes the debounced re-checks cheap and safe.
        let state = state_only();
        state.record(&[verdict("p1", modified()), verdict("p2", deleted())], None);
        assert_eq!(
            state.diff_against_last(&[verdict("p1", modified()), verdict("p2", deleted())]),
            Vec::new()
        );
    }

    #[test]
    fn a_full_record_prunes_but_a_partial_record_merges() {
        // The two recording rules: a full pass ends with exactly the
        // covered world (an archived/unavailable project's entry
        // goes, and its return is a FIRST observation), while a
        // debounced partial pass touches only its projects — dropping
        // the rest would reset live verdicts to the baseline.
        let state = state_only();
        let covered =
            |ids: &[&str]| -> Vec<String> { ids.iter().map(|id| (*id).to_owned()).collect() };
        state.record(
            &[verdict("p1", modified()), verdict("p2", deleted())],
            Some(&covered(&["p1", "p2"])),
        );
        // Partial: p1 re-checked clean; p2 was not re-read. The proof
        // the merge kept p2: re-reporting p2's recorded verdict is NO
        // change — it would be a change (against the clean baseline)
        // had the partial pass dropped it.
        state.record(&[verdict("p1", CLEAN)], None);
        assert_eq!(
            state.diff_against_last(&[verdict("p2", deleted())]),
            Vec::new(),
            "p2 was not re-observed; its recorded verdict stands"
        );
        assert_eq!(
            state.diff_against_last(&[verdict("p1", CLEAN)]),
            Vec::new(),
            "the partial pass recorded p1's fresh verdict"
        );
        // Full over a smaller world: p2 left the watch set (archived,
        // unavailable) — not covered, so pruned; its return looks
        // first-observed.
        state.record(&[verdict("p1", CLEAN)], Some(&covered(&["p1"])));
        assert_eq!(
            state.diff_against_last(&[verdict("p1", CLEAN), verdict("p2", deleted())]),
            vec![change("p2", deleted())],
            "the pruned project is a first observation again, not an \
             unchanged verdict"
        );
    }

    #[test]
    fn a_full_record_prunes_to_the_covered_not_the_successful() {
        // The round-1 review's P2-3 pin: a project whose file could
        // not be read contributed NO verdict but WAS covered — its
        // last known flags must survive the full pass's prune. Were
        // the prune set the verdict ids, the entry would reset to the
        // clean baseline and the later recovery (the file readable
        // again and matching the build) would emit NO clearing event
        // — a column stuck on "externally modified" for the session.
        let state = state_only();
        state.record(
            &[verdict("p1", modified()), verdict("p2", modified())],
            Some(&["p1".to_owned(), "p2".to_owned()]),
        );
        // A full pass covering both, but p2's read failed: only p1
        // reports (clean — the sync rewrote it).
        state.record(
            &[verdict("p1", CLEAN)],
            Some(&["p1".to_owned(), "p2".to_owned()]),
        );
        // p2's stuck verdict survived: when its file becomes readable
        // again and matches, the clearing IS a change against the
        // recorded (not baseline-reset) state.
        assert_eq!(
            state.diff_against_last(&[verdict("p1", CLEAN), verdict("p2", CLEAN)]),
            vec![change("p2", CLEAN)],
            "p2's recorded modified verdict survived the prune; its \
             recovery emits the clearing event"
        );
        // And the snapshot carrier (P1-1's read side) serves the
        // same survival: p2 still shows its last known flags.
        assert_eq!(
            state.snapshot(),
            vec![change("p1", CLEAN), change("p2", modified())]
        );
    }

    #[test]
    fn the_snapshot_serves_the_recorded_world_in_id_order() {
        // The P1-1 enabler: the future column carrier reads the
        // session's verdicts (events are not replayed to late
        // listeners); the shape is the event's own, the order is
        // stable (id-sorted) so the consumer can merge by id.
        let state = state_only();
        assert!(
            state.snapshot().is_empty(),
            "an unobserved session has no verdicts to serve"
        );
        state.record(
            &[
                verdict("p2", deleted()),
                verdict("p1", modified()),
                verdict("p3", CLEAN),
            ],
            None,
        );
        assert_eq!(
            state.snapshot(),
            vec![
                change("p1", modified()),
                change("p2", deleted()),
                change("p3", CLEAN)
            ]
        );
    }

    #[test]
    fn the_changes_keep_the_snapshot_order() {
        // The diff is in `sort_order`, so the UI applies changes in
        // column order — pinned against the HashMap cache
        // deliberately.
        let state = state_only();
        state.record(
            &[
                verdict("p1", CLEAN),
                verdict("p2", CLEAN),
                verdict("p3", CLEAN),
            ],
            None,
        );
        assert_eq!(
            state.diff_against_last(&[
                verdict("p1", CLEAN),
                verdict("p2", modified()),
                verdict("p3", deleted()),
            ]),
            vec![change("p2", modified()), change("p3", deleted())]
        );
    }

    #[test]
    fn the_unwatched_recording_is_served_and_swapped_across_full_passes() {
        // SYS-010's observable seam (D-155's id-keyed form): the
        // service records the refused-watch gap after each full pass
        // (`note_unwatched`), keyed by project id WITH the refusal
        // class — the shape both consumers read (the warn gate counts
        // the classes, the notice serves them per row). The swap
        // returns the PREVIOUS recording (the episode gate's input);
        // empty before the first pass, the last full pass's answer
        // afterwards, cleared by a later healthy convergence.
        let state = state_only();
        assert!(
            state.unwatched_projects().is_empty(),
            "no full pass yet — no gap to report"
        );
        let refused = BTreeMap::from([("p1".to_owned(), WatchRefusalKind::Gone)]);
        let previous = state.note_unwatched(refused.clone());
        assert!(
            previous.is_empty(),
            "the first recording swaps out the empty baseline — the gate \
             sees a new episode"
        );
        assert_eq!(
            state.unwatched_projects(),
            refused,
            "the refused watch is the served observable, class included"
        );
        let previous = state.note_unwatched(BTreeMap::new());
        assert_eq!(
            previous, refused,
            "the swap hands back the recording it replaced"
        );
        assert!(
            state.unwatched_projects().is_empty(),
            "a later healthy full pass clears the gap"
        );
    }

    #[test]
    fn the_warn_gate_opens_only_on_a_changed_non_empty_refused_set() {
        // The refused-watch warn's decision, pure over the two maps
        // (D-155, the `log_rotation_failed` episode precedent): a
        // NON-EMPTY answer that DIFFERS from the previous recording
        // warns with the per-class counts; a standing refusal repeats
        // nothing; a converged or recovered pass (empty) logs nothing
        // at all — the no-line policy for converged passes.
        let empty = BTreeMap::new();
        let one_limit = BTreeMap::from([("p1".to_owned(), WatchRefusalKind::Limit)]);
        let one_gone = BTreeMap::from([("p1".to_owned(), WatchRefusalKind::Gone)]);
        let two = BTreeMap::from([
            ("p1".to_owned(), WatchRefusalKind::Limit),
            ("p2".to_owned(), WatchRefusalKind::Gone),
            ("p3".to_owned(), WatchRefusalKind::Other),
        ]);
        // The episode transitions that DO warn, with their counts.
        assert_eq!(
            refused_warn_counts(&one_limit, &empty),
            Some((0, 1, 0)),
            "the first refusal opens the episode with its class count"
        );
        assert_eq!(
            refused_warn_counts(&two, &one_limit),
            Some((1, 1, 1)),
            "a reshaped refusal is a new episode — gone/limit/other counted"
        );
        assert_eq!(
            refused_warn_counts(&one_gone, &one_limit),
            Some((1, 0, 0)),
            "a changed class on the same project is a new episode too"
        );
        // The transitions that stay silent.
        assert_eq!(
            refused_warn_counts(&empty, &empty),
            None,
            "a converged world logs nothing"
        );
        assert_eq!(
            refused_warn_counts(&one_limit, &one_limit),
            None,
            "a standing refusal repeats nothing — the episode is already open"
        );
        assert_eq!(
            refused_warn_counts(&two, &two),
            None,
            "an unchanged multi-file refusal repeats nothing"
        );
        assert_eq!(
            refused_warn_counts(&empty, &one_limit),
            None,
            "a recovered pass logs nothing — the healed convergence speaks \
             for itself"
        );
    }

    #[test]
    fn the_wire_refusal_vocabulary_is_the_closed_snake_case_set() {
        // The notice's closed vocabulary (the `unavailable_reason`
        // precedent): exactly the three snake_case spellings of the
        // refusal classes, single-sourced in `refusal_wire_class` so
        // the column and any later consumer cannot drift.
        assert_eq!(refusal_wire_class(WatchRefusalKind::Gone), "gone");
        assert_eq!(refusal_wire_class(WatchRefusalKind::Limit), "limit");
        assert_eq!(refusal_wire_class(WatchRefusalKind::Other), "other");
    }

    // ---- the composite SYS-010 proof over the fake backend ---------------

    /// The composite proof's backend (the D-139 `WatchBackend` seam):
    /// refuses exactly the directories the shared plan names, with
    /// the chosen class — everything else arms. The plan is shared
    /// with the test so the refusal can be lifted with the watcher
    /// already built, exactly the LimitBackend battery's shape.
    struct RefusingBackend {
        plan: std::sync::Arc<std::sync::Mutex<std::collections::BTreeSet<PathBuf>>>,
        kind: WatchRefusalKind,
    }

    impl WatchBackend for RefusingBackend {
        fn watch(
            &mut self,
            dir: &std::path::Path,
        ) -> Result<(), eunomia_fs::watcher::WatchRefused> {
            if self
                .plan
                .lock()
                .expect("only the watcher calls this backend")
                .contains(dir)
            {
                Err(eunomia_fs::watcher::WatchRefused::new(self.kind))
            } else {
                Ok(())
            }
        }

        fn unwatch(&mut self, _dir: &std::path::Path) {}
    }

    /// A repository root that passes the D-084 availability probe —
    /// the pass probes before it watches, so the fixture must be a
    /// real available root (the ipc suite's `repo_dir` shape).
    fn repo_root(temp: &tempfile::TempDir, name: &str) -> PathBuf {
        let root = temp.path().join(name);
        std::fs::create_dir_all(root.join(".git"))
            .expect("creating the repository root and its .git entry must work");
        root
    }

    #[test]
    fn a_limit_refused_target_flows_through_the_real_pass_to_the_gate_and_notice() {
        // The card's composite proof: the REAL `blocking_half` probes,
        // converges and composes over the fake backend's limit seam —
        // the refusal shape no kernel fixture can produce on demand
        // (D-139's premise) and, at the app layer, no real backend
        // can produce at all (D-148's boundary: the availability
        // probe gates the watch set first). A limit-refused target
        // flows to the recording WITH its class, opens exactly one
        // warn episode, is served by the notice seam, and the healed
        // pass clears everything with no second warn.
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        let healthy_root = repo_root(&temp, "healthy");
        let limited_root = repo_root(&temp, "limited");
        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("limited", &limited_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The pass names watch dirs through the §9.4 resolution's
        // CANONICAL spelling (`resolve_target_path` canonicalizes the
        // root before the join), so the plan must name the refused
        // dir the same way: the raw tempdir spelling diverges from
        // the resolved form on macOS (`/var` → `/private/var`; on
        // Windows the resolved form need not equal the env spelling
        // either), and the refusal would never fire off ubuntu
        // (the a19fe45 class — fixtures spell paths the way the
        // production pass resolves them, whatever the platform
        // does to spellings).
        let refused_dir = eunomia_fs::paths::canonicalize(&limited_root)
            .expect("the fresh fixture canonicalizes");
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::from([
            refused_dir,
        ])));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan: std::sync::Arc::clone(&plan),
            kind: WatchRefusalKind::Limit,
        })));

        // The refused pass: the healthy sibling stays clean, the
        // refused target lands in the seam id-keyed with its class.
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let refused = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert_eq!(
            refused,
            BTreeMap::from([("limited".to_owned(), WatchRefusalKind::Limit)]),
            "exactly the limit-refused target, keyed by its project, class \
             included — the healthy sibling is watched"
        );

        // The recording and the gate, through the production step
        // (record_refusals — the same call refresh_pass makes, the
        // round-1 P3-3 fix): one episode opens, a repeated pass under
        // the standing refusal adds no second warn.
        let state = state_only();
        assert_eq!(
            record_refusals(&state, refused.clone()),
            Some((0, 1, 0)),
            "the first refused pass opens the warn episode with the class \
             count — the facade line the service task fires"
        );
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let refused_again = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert_eq!(
            record_refusals(&state, refused_again),
            None,
            "the standing refusal repeats nothing"
        );

        // The notice seam: the poll-able read serves the loss with
        // its class — the data the `projects_list` carrier maps onto
        // the row.
        assert_eq!(
            state.unwatched_projects(),
            refused,
            "the notice reads exactly what the pass recorded"
        );

        // The healed pass: the plan lifts, everything arms, the
        // recording clears and the gate stays silent — the converged
        // no-line policy.
        plan.lock()
            .expect("the plan handle is the test's own")
            .clear();
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let healed = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert!(healed.is_empty(), "the lifted refusal converges everything");
        assert_eq!(
            record_refusals(&state, healed),
            None,
            "the healed pass logs nothing"
        );
        assert!(
            state.unwatched_projects().is_empty(),
            "the notice reports no lost files after the heal"
        );
    }

    #[test]
    fn a_partial_pass_names_exactly_the_affected_roots_unavailable_at_pass_time() {
        // D-581's trigger, computed where the outcome already knows
        // the covered set (the blocking half — the same harness shape
        // as the composite proof above): a partial pass over one
        // healthy and one never-created root answers the missing id
        // in `skipped_affected` — the audit's "affected root
        // unavailable at pass time" — while the healthy sibling is
        // covered and classified, the routing table is the caller's
        // (a partial pass runs no `set_files`), and no refusal
        // answer exists. The full-pass control answers empty: a root
        // gone at a FULL pass is the normal SYS-007 removal flow
        // (the availability anchors own the return), never a
        // follow-up trigger. The reverse subtraction
        // (covered − affected), a dropped computation, a full pass
        // that reports a skip, or a ghost filter (the round-1
        // review's P3-4 branch) each redden exactly one assert.
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        let healthy_root = repo_root(&temp, "healthy");
        let missing_root = temp.path().join("never-created");
        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("missing", &missing_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The watcher is never consulted by a partial pass (no
        // `set_files`); the empty plan keeps the full-pass control
        // arming everything it is asked.
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan: std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new())),
            kind: WatchRefusalKind::Limit,
        })));

        // The partial pass: the healthy root probes available and is
        // classified (never-synced, no file — the clean verdict);
        // the never-created root probes unavailable and is skipped —
        // exactly it, and nothing else. The GHOST id (the round-1
        // review's P3-4) is named by the affected set but holds no
        // row in the world: a stale routing entry whose row left
        // between full passes. It is reported as skipped too — the
        // documented reading: its follow-up is one redundant
        // converging pass that rebuilds the routing table and
        // forgets the id (the accepted cost of computing the signal
        // where the covered set already lives), and filtering it
        // here would need a facts-membership pass the trigger does
        // not otherwise require.
        let affected: HashSet<String> = [
            "healthy".to_owned(),
            "missing".to_owned(),
            "ghost".to_owned(),
        ]
        .into();
        let outcome = blocking_half(&watcher, &snapshot, &facts, Some(&affected));
        assert_eq!(
            outcome.skipped_affected,
            vec!["ghost".to_owned(), "missing".to_owned()],
            "exactly the affected ids whose roots were unavailable at \
             pass time, the stale ghost entry included (sorted)"
        );
        assert_eq!(
            outcome.covered,
            vec!["healthy".to_owned()],
            "the healthy sibling was covered and classified"
        );
        assert!(
            outcome.by_path.is_none(),
            "a partial pass keeps the caller's routing table (no set_files)"
        );
        assert!(
            outcome.unwatched.is_none(),
            "a partial pass runs no set_files, so no refusal answer exists"
        );

        // The full-pass control: no affected set, no skip signal —
        // the unavailable root simply leaves the wanted world.
        let full = blocking_half(&watcher, &snapshot, &facts, None);
        assert!(
            full.skipped_affected.is_empty(),
            "a full pass never reports a skip: its unavailable roots are the \
             SYS-007 removal flow, not a follow-up trigger"
        );
        assert_eq!(
            full.covered,
            vec!["healthy".to_owned()],
            "the full pass covered the available world only"
        );
    }

    // ---- the gated watch read (T-589/D-532) -------------------------------

    #[test]
    fn the_watch_read_cap_is_the_recorded_sixteen_mebibytes() {
        // The literal pin (the MUTATION_REFRESH_BUDGET precedent): the
        // cap is a recorded decision, not a tunable — a heuristic
        // ceiling above any plausible managed file (the store caps an
        // instruction's content at 262 144 characters; no spec rule
        // names a target file's size).
        assert_eq!(TARGET_READ_CAP_BYTES, 16 * 1024 * 1024);
    }

    #[test]
    fn the_gated_read_answers_bytes_absent_and_keep_last() {
        // The pure gate's three honest arms over a regular file, an
        // absent path and a file ABOVE the cap (a sparse file: the
        // length is the truth the read would allocate, no bytes are
        // written to get it).
        let dir = tempfile::tempdir().expect("a temp directory must be creatable");
        let regular = dir.path().join("regular.md");
        std::fs::write(&regular, b"a healthy target\n")
            .expect("writing the fixture file must work");
        match read_watch_target(&regular) {
            ReadOutcome::Bytes(bytes) => assert_eq!(bytes, b"a healthy target\n"),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a regular file under the cap must be read")
            }
        }

        match read_watch_target(&dir.path().join("absent.md")) {
            ReadOutcome::Absent => {}
            ReadOutcome::Bytes(_) | ReadOutcome::KeepLast { .. } => {
                panic!("an absent target must answer Absent (the deleted verdict's input)")
            }
        }

        let huge = dir.path().join("huge.md");
        std::fs::File::create(&huge)
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES + 1))
            .expect("extending the sparse fixture must work");
        match read_watch_target(&huge) {
            ReadOutcome::KeepLast {
                over_cap: Some(observed),
            } => assert_eq!(
                observed,
                TARGET_READ_CAP_BYTES + 1,
                "the freeze carries the gate stat's observed size (the \
                 freeze warn's numeric fact, T-674)"
            ),
            ReadOutcome::KeepLast { over_cap: None } => {
                panic!("an over-cap freeze must carry the observed size")
            }
            ReadOutcome::Bytes(_) | ReadOutcome::Absent => {
                panic!("a file above the cap must keep the last known flags")
            }
        }

        // The boundary itself (the round-1 review's P3-1): a file at
        // EXACTLY the cap is read — the comparison is `<=`, and an
        // off-by-one to `<` must redden here.
        let at_cap = dir.path().join("at-cap.md");
        std::fs::File::create(&at_cap)
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES))
            .expect("extending the sparse boundary fixture must work");
        match read_watch_target(&at_cap) {
            ReadOutcome::Bytes(bytes) => assert_eq!(
                bytes.len() as u64,
                TARGET_READ_CAP_BYTES,
                "the boundary file is read whole"
            ),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a file at exactly the cap must be read")
            }
        }
    }

    #[test]
    fn a_read_that_crossed_the_cap_keeps_the_flags() {
        // The grew-past-cap arm's pure pin (the round-2 review's
        // P3-3): a read that crossed the cap — a file growing between
        // the gate's stat and EOF, `read_bounded` stopping one byte
        // past it — takes the keep-the-flags posture. The pure
        // decision is pinned at both edges without a growth race.
        let at_cap = vec![0u8; TARGET_READ_CAP_BYTES as usize];
        match within_cap(at_cap) {
            ReadOutcome::Bytes(bytes) => assert_eq!(
                bytes.len() as u64,
                TARGET_READ_CAP_BYTES,
                "a read at exactly the cap is the answer"
            ),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a read at exactly the cap must be the bytes")
            }
        }
        match within_cap(vec![0u8; TARGET_READ_CAP_BYTES as usize + 1]) {
            ReadOutcome::KeepLast {
                over_cap: Some(observed),
            } => assert_eq!(
                observed,
                TARGET_READ_CAP_BYTES + 1,
                "the crossed read carries its stopped length (the freeze \
                 warn's numeric fact, T-674)"
            ),
            ReadOutcome::KeepLast { over_cap: None } => {
                panic!("a crossed read's freeze must carry the observed size")
            }
            ReadOutcome::Bytes(_) | ReadOutcome::Absent => {
                panic!("a read that crossed the cap must keep the flags")
            }
        }
    }

    #[test]
    fn an_over_cap_freeze_warns_the_class_and_both_sizes_once() {
        // T-674's wiring: the freeze that `KeepLast` kept silent now
        // leaves ONE class-only warn line per freeze episode — per
        // pass, per file (the D-541 sweep-warn discipline). The
        // fixture is real, over the REAL `blocking_half` under a warn
        // capture: TWO sparse files one byte over the cap (the
        // per-file half: one pass over two frozen files warns twice),
        // a file at EXACTLY the cap (read whole, no freeze — the
        // boundary file must not warn: warn iff frozen) and a healthy
        // sibling; the pass is driven TWICE over the same snapshot
        // (the per-pass half: the second pass warns again — a standing
        // over-cap file repeats per pass, no once-per-process gate).
        // An implementation that drops the freeze warn reddens this on
        // the empty capture (the mutation check); one that dedupes per
        // pass or per process, or warns for the in-cap siblings too,
        // reddens the counts. The frozen target's path VALUE is pinned
        // (canonical, the spelling the pass composes — the a19fe45
        // class), the verdict ids pin the warn's frame (the huge
        // projects contribute no verdict, the in-cap siblings
        // classified), and the full message sentence is pinned
        // contiguous so a broken literal junction cannot slip. The
        // gate's own edges are the tests above; the numeric literals
        // are the pin, independent of the constant (its value has its
        // own literal pin above).
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let huge_root = repo_root(&temp, "huge");
        let huge_two_root = repo_root(&temp, "huge-two");
        let atcap_root = repo_root(&temp, "atcap");
        let healthy_root = repo_root(&temp, "healthy");
        for root in [&huge_root, &huge_two_root] {
            std::fs::File::create(root.join("AGENTS.md"))
                .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES + 1))
                .expect("extending the sparse fixture must work");
        }
        std::fs::File::create(atcap_root.join("AGENTS.md"))
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES))
            .expect("extending the sparse boundary fixture must work");
        std::fs::write(healthy_root.join("AGENTS.md"), b"a healthy target\n")
            .expect("writing the healthy fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("huge", &huge_root),
                project("huge2", &huge_two_root),
                project("atcap", &atcap_root),
                project("healthy", &healthy_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The empty plan: the fake backend refuses nothing, so the
        // watch set arms for every wanted path and the pass's only
        // possible warns are the freezes'.
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let capture = crate::ipc_tests::WarnCapture::new();
        let subscriber = crate::ipc_tests::warn_capture_subscriber(&capture);
        let outcome = tracing::subscriber::with_default(subscriber, || {
            blocking_half(&watcher, &snapshot, &facts, None)
        });

        // The full message sentence, contiguous — the junction of the
        // literal's two halves is part of the format; the boundary is
        // "within the cap (or gone)": a file at EXACTLY the cap is
        // read again (`<=`), and deletion unfreezes into the deleted
        // verdict (the review round 1's P3-2).
        const FROZEN_LINE: &str = "the target file is over the read cap; its flags \
             keep their last known state until the file is back within \
             the cap (or gone)";
        let log = capture.text();
        assert_eq!(
            log.matches(" WARN ").count(),
            2,
            "exactly one warn per frozen file in the pass — the \
             over-cap freeze's line; the at-cap file is read (no \
             freeze, no warn) and the healthy sibling's classification \
             stays silent, got: {log}"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains("project=\"huge\"")
                && log.contains("project=\"huge2\"")
                && log.matches("observed=16777217").count() == 2
                && log.matches("cap=16777216").count() == 2
                && log.matches(FROZEN_LINE).count() == 2,
            "each freeze warn must carry the project, the file path and \
             both sizes, got: {log}"
        );
        // The frozen target's path VALUE: the resolved (canonical)
        // spelling the pass composes, not just a field label.
        let huge_canonical = eunomia_fs::paths::canonicalize(&huge_root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md");
        assert!(
            log.contains(&format!("file={}", huge_canonical.display())),
            "the freeze warn must carry the frozen target's resolved \
             path, got: {log}"
        );
        // The warn's frame: the frozen projects contributed NO verdict
        // (flags kept — the freeze posture, unchanged); the at-cap
        // file was read whole and the healthy sibling classified; all
        // four stay covered. The ids are pinned, not the count — a
        // swap (a frozen project classified, a sibling lost) must
        // redden.
        let verdict_ids: Vec<&str> = outcome
            .verdicts
            .iter()
            .map(|(id, _flags)| id.as_str())
            .collect();
        assert_eq!(
            verdict_ids,
            ["atcap", "healthy"],
            "the frozen projects contribute no verdict (flags kept); \
             the in-cap siblings are classified, in snapshot order"
        );
        assert_eq!(
            outcome.covered.len(),
            4,
            "all four projects stay covered (the prune set keeps the \
             frozen projects' last known flags)"
        );

        // The per-pass half: the same standing freeze warns again on
        // the next pass — no once-per-process or once-per-episode
        // gate (a pass is the episode; the D-541 sweep-warn shape).
        let capture_two = crate::ipc_tests::WarnCapture::new();
        let subscriber_two = crate::ipc_tests::warn_capture_subscriber(&capture_two);
        tracing::subscriber::with_default(subscriber_two, || {
            blocking_half(&watcher, &snapshot, &facts, None)
        });
        let log_two = capture_two.text();
        assert_eq!(
            log_two.matches(" WARN ").count(),
            2,
            "the second pass warns once per frozen file again — the \
             episode is the pass, got: {log_two}"
        );
        assert!(
            log_two.contains("project=\"huge\"") && log_two.contains("project=\"huge2\""),
            "the second pass's warns name the same frozen projects, got: {log_two}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_fifo_is_refused_by_the_read_gate_before_the_open() {
        // The gate's own unit pin (independent of the resolution
        // verdict — the belt behind it): a FIFO handed to the read
        // gate answers KeepLast without opening it. The watchdog (the
        // sync_phase1_tests precedent): a gate regression — a read
        // attempted on the FIFO — blocks, and THIS test fails loudly
        // instead of hanging the harness.
        let dir = tempfile::tempdir().expect("a temp directory must be creatable");
        let fifo = dir.path().join("pipe.md");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");

        let probe_fifo = fifo.clone();
        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let outcome = read_watch_target(&probe_fifo);
            settled.send(outcome).expect("the channel must be alive");
        });
        let outcome = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(outcome) => outcome,
            Err(_) => panic!(
                "the read gate regressed: the FIFO read did not settle \
                 within 60 s — the open is blocking the pass"
            ),
        };
        assert!(
            matches!(outcome, ReadOutcome::KeepLast { over_cap: None }),
            "a FIFO must answer KeepLast, never a read, and its freeze \
             is not the cap's — no size fact rides (T-674: only the \
             over-cap freeze warns)"
        );
        worker.join().expect("the probe worker must not panic");
    }

    #[cfg(unix)]
    #[test]
    fn refused_resolutions_are_watched_but_never_read() {
        // T-589/D-532's composite pin over the REAL `blocking_half`
        // (the fake backend never refuses): the audit's two entry
        // shapes — a plain FIFO named like a target, and a target
        // SYMLINK whose chain leaves the root for a special file (the
        // `/dev/zero` class, built as an outside-root FIFO so a
        // read-through regression BLOCKS instead of streaming without
        // end) — contribute NO verdict (flags kept), stay covered and
        // watched (the routing table names their paths), and the
        // healthy sibling is classified normally. The watchdog turns
        // a read-through regression into THIS test failing by name.
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let healthy_root = repo_root(&temp, "healthy");
        let fifo_root = repo_root(&temp, "fifo");
        let linked_root = repo_root(&temp, "linked");
        std::fs::write(healthy_root.join("AGENTS.md"), b"An editor left this.\n")
            .expect("writing the healthy fixture must work");
        let status = std::process::Command::new("mkfifo")
            .arg(fifo_root.join("AGENTS.md"))
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");
        // The second shape: a target symlink whose chain leaves the
        // root — the resolution refuses (the entry-kind verdict is
        // the nearer cause, the IsDir-before-containment precedent),
        // and reading the LINK (the pre-T-589 fallback) would follow
        // it to the special file.
        let outside_fifo = temp.path().join("outside-pipe");
        let status = std::process::Command::new("mkfifo")
            .arg(&outside_fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");
        std::os::unix::fs::symlink(&outside_fifo, linked_root.join("AGENTS.md"))
            .expect("creating the link fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("fifo", &fifo_root),
                project("linked", &linked_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The empty plan: the fake backend refuses nothing, so the
        // watch set arms for every wanted path.
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let outcome = blocking_half(&watcher, &snapshot, &facts, None);
            settled.send(outcome).expect("the channel must be alive");
        });
        let outcome = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(outcome) => outcome,
            Err(_) => panic!(
                "the pass regressed: it did not settle within 60 s — a \
                 refused resolution is being read through (the blocking \
                 FIFO open, or the endless device stream)"
            ),
        };
        // The verdicts: ONLY the healthy sibling — the FIFO and the
        // outside-root link kept their (clean baseline) flags.
        assert_eq!(
            outcome.verdicts,
            vec![(
                "healthy".to_owned(),
                FileFlags {
                    external_changed: true,
                    file_deleted: false,
                }
            )],
            "the pre-existing differing file is reported; the refused \
             resolutions contributed no verdict"
        );
        // Covered: all three (the prune set is the covered ids, not
        // the classified-successful ones — the record's own rule).
        assert_eq!(outcome.covered.len(), 3);
        // The routing table: every target is WATCHED. The refused
        // halves ride as the SNAPSHOT root's plain joined spelling
        // (WatchOnly never resolves — target_of's fallback), the
        // healthy half as the CANONICAL resolved path (the
        // a19fe45 class: fixtures spell paths the way the pass
        // composes them, whatever the platform does to spellings).
        let by_path = outcome.by_path.expect("a full pass builds the table");
        assert!(
            by_path.contains_key(
                &eunomia_fs::paths::canonicalize(&healthy_root)
                    .expect("the fixture root must canonicalize")
                    .join("AGENTS.md")
            ),
            "the resolved half is keyed by its canonical spelling"
        );
        assert!(
            by_path.contains_key(&fifo_root.join("AGENTS.md"))
                && by_path.contains_key(&linked_root.join("AGENTS.md")),
            "the watch-only halves are keyed by the plain joined spelling"
        );
        worker.join().expect("the pass worker must not panic");
    }

    #[cfg(unix)]
    #[test]
    fn a_dangling_target_link_reports_the_deleted_hint_a_loop_keeps_the_flags() {
        // The round-1 review's P2-1: the blanket keep-flags froze the
        // SYS-009 "target deleted" hint for a SYMLINKED target whose
        // real file was deleted outside the app — the pre-T-589
        // fallback read of the dangling link answered ENOENT
        // immediately and the hint showed. The `Gone` half restores
        // exactly that fact with NO read at all (the resolution's own
        // NotFound refusal is the evidence); a LOOP the OS refuses to
        // follow keeps the flags (the old fallback read answered
        // ELOOP → the unreadable posture). Both projects here are
        // ever-synced (a hand-built row carries a stored build hash,
        // DB-024), which is what makes "absent" mean the deleted hint.
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let dangling_root = repo_root(&temp, "dangling");
        let loop_root = repo_root(&temp, "loop");
        // `CLAUDE.md -> gone.md`: the chain dangles immediately.
        std::os::unix::fs::symlink("gone.md", dangling_root.join("CLAUDE.md"))
            .expect("creating the dangling link fixture must work");
        // `CLAUDE.md -> loop-a`, `loop-a -> CLAUDE.md`: a cycle.
        std::os::unix::fs::symlink("loop-a", loop_root.join("CLAUDE.md"))
            .expect("creating the loop link fixture must work");
        std::os::unix::fs::symlink("CLAUDE.md", loop_root.join("loop-a"))
            .expect("creating the loop cycle fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::ClaudeMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("dangling", &dangling_root),
                project("loop", &loop_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        // A store row carrying a stored build hash for the DANGLING
        // project only: `facts_of` joins the row to make it
        // ever-synced (DB-024/D-068), the difference between the
        // deleted hint and a never-synced project's clean absence.
        let rows = [eunomia_store::projects::Project {
            id: "dangling".to_owned(),
            path: format!("{}", dangling_root.display()),
            path_key: format!("{}", dangling_root.display()),
            name: "project dangling".to_owned(),
            label: "d".to_owned(),
            color: "blue".to_owned(),
            description: String::new(),
            state: eunomia_store::projects::ProjectState::Active,
            added_via: eunomia_store::projects::AddedVia::Manual,
            sort_order: 1,
            scheme: eunomia_store::settings::Scheme::A,
            base_name: eunomia_store::settings::BaseName::ClaudeMd,
            extra_local: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            extra_project: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            last_synced_at: Some("2026-12-11T00:00:00.000Z".to_owned()),
            last_synced_hash: Some("a-stored-build-hash".to_owned()),
            created_at: "2026-12-11T00:00:00.000Z".to_owned(),
            updated_at: "2026-12-11T00:00:00.000Z".to_owned(),
            archived_at: None,
        }];
        let facts = facts_of(&snapshot, &rows);
        assert!(
            facts
                .iter()
                .find(|fact| fact.id == "dangling")
                .expect("the dangling project is in the facts")
                .ever_synced,
            "the row's hash makes the dangling project ever-synced"
        );

        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        // The dangling link answers the DELETED hint (SYS-009) from
        // the refusal itself; the loop keeps its flags (no verdict).
        assert_eq!(
            outcome.verdicts,
            vec![(
                "dangling".to_owned(),
                FileFlags {
                    external_changed: false,
                    file_deleted: true,
                }
            )],
            "the dangling chain is the absence fact; the loop is not a \
             verdict (flags kept, the unreadable posture)"
        );
        assert_eq!(outcome.covered.len(), 2);
        // Both are still WATCHED at their plain spellings.
        let by_path = outcome.by_path.expect("a full pass builds the table");
        assert!(
            by_path.contains_key(&dangling_root.join("CLAUDE.md"))
                && by_path.contains_key(&loop_root.join("CLAUDE.md")),
            "both halves are keyed by the plain joined spelling"
        );
    }

    #[test]
    fn a_failed_emit_still_records_the_refused_watch_and_opens_the_episode() {
        // The round-2 F-1 pin, the reason `finish_pass` exists: the
        // round-1 P2-1 property — the refused-watch fact is recorded
        // and its episode opened even when the diff emit FAILS — was
        // correct in code but nothing drove its call site (the
        // round's isolated-copy mutations proved the whole suite
        // green with the recording moved after the emit branch, or
        // deleted). Driving the production bookkeeping with a failing
        // emitter makes both regressions red: the recording is the
        // watch's own fact, owed by the pass that observed it,
        // while the VERDICT cache deliberately stays stale
        // (at-least-once).
        let state = state_only();
        let refusal = BTreeMap::from([("p2".to_owned(), WatchRefusalKind::Limit)]);
        let outcome = PassOutcome {
            by_path: None,
            covered: vec!["p1".to_owned()],
            verdicts: vec![verdict("p1", modified())],
            unwatched: Some(refusal.clone()),
            skipped_affected: Vec::new(),
        };
        let changes = finish_pass(&state, outcome, true, |_event| {
            Err(tauri::Error::WindowLabelAlreadyExists("main".to_owned()))
        });
        assert_eq!(
            changes,
            vec![change("p1", modified())],
            "the undelivered diff is still the pass's answer"
        );
        assert_eq!(
            state.unwatched_projects(),
            refusal,
            "the refused-watch fact is recorded DESPITE the failed emit — \
             the notice is not left a pass stale"
        );
        assert_eq!(
            record_refusals(&state, refusal),
            None,
            "the failed-emit pass opened the episode: an identical repeated \
             recording would not re-warn"
        );
        assert!(
            state.snapshot().is_empty(),
            "the verdict cache stays stale on the failed emit (at-least-once)"
        );

        // The delivered control: the same world through a healthy
        // emitter records the verdicts and prunes to the covered set.
        let state = state_only();
        let outcome = PassOutcome {
            by_path: None,
            covered: vec!["p1".to_owned(), "p2".to_owned()],
            verdicts: vec![verdict("p1", modified())],
            unwatched: Some(BTreeMap::from([("p2".to_owned(), WatchRefusalKind::Limit)])),
            skipped_affected: Vec::new(),
        };
        let _ = finish_pass(&state, outcome, true, |_event| Ok(()));
        assert_eq!(
            state.snapshot(),
            vec![change("p1", modified())],
            "a delivered diff records its verdicts"
        );
    }

    // ---- the pump mapping (D-139's round-1 P2-2, the dispatch
    // precedent) ---------------------------------------------------

    /// Drives one [`WatchEvent`] through the extracted pump step and
    /// hands back the command it landed on, plus the drained bus: the
    /// same observable the service task consumes, read without
    /// notify's event thread — the reason the step is extracted (the
    /// watcher's `dispatch` shape, D-139).
    fn pumped(event: WatchEvent) -> (Command, tauri::async_runtime::Receiver<Command>) {
        let (trigger, mut commands) = tauri::async_runtime::channel(BUS_CAPACITY);
        pump_event(event, &trigger);
        let command = commands
            .try_recv()
            .expect("try_send lands the command on the bus before the step returns");
        (command, commands)
    }

    /// The FilesChanged shape asserted without `Command: Debug` (the
    /// enum deliberately carries no derives): exactly one path, the
    /// event's own.
    fn assert_files_changed(command: Command, path: &str) {
        match command {
            Command::FilesChanged(paths) => {
                assert_eq!(
                    paths,
                    vec![PathBuf::from(path)],
                    "the batch names its own file"
                );
            }
            Command::Refresh { .. } | Command::AvailabilityRefresh | Command::Shutdown { .. } => {
                panic!("a file delivery must become a FilesChanged batch, not a Refresh");
            }
        }
    }

    #[test]
    fn changed_and_removed_events_become_files_changed_batches_of_their_own_path() {
        // SYS-008's noise filter, input side: one delivery names
        // EXACTLY its own file. A dropped path would re-check nothing
        // (the empty batch is noise to the consumer), a swapped or
        // widened batch would re-check the wrong projects — both
        // variants are pinned separately because the shared or-pattern
        // could hide a variant swap behind one combined assertion.
        let (command, mut commands) = pumped(WatchEvent::Changed(PathBuf::from("/repo/AGENTS.md")));
        assert_files_changed(command, "/repo/AGENTS.md");
        assert!(
            commands.try_recv().is_err(),
            "one event forwards exactly one command"
        );
        let (command, mut commands) = pumped(WatchEvent::Removed(PathBuf::from("/repo/CLAUDE.md")));
        assert_files_changed(command, "/repo/CLAUDE.md");
        assert!(
            commands.try_recv().is_err(),
            "one event forwards exactly one command"
        );
    }

    #[test]
    fn a_backend_event_becomes_a_fire_and_forget_full_refresh() {
        // SYS-010's lost-events signal: since D-139 the `Backend`
        // event carries BOTH of its shapes (the overflow rescan batch
        // and the stream-error batch), and the pump's whole answer is
        // the one full re-check the spec sanctions — a `Refresh` with
        // no ack. `done` must be `None`: no caller waits on this
        // trigger (the one awaited seam builds its own ack pair), so
        // a sender here would answer a channel nobody receives.
        let (command, mut commands) = pumped(WatchEvent::Backend);
        match command {
            Command::Refresh { done } => assert!(
                done.is_none(),
                "the pump's Refresh is fire-and-forget: done must be None"
            ),
            // The availability variant is NEVER the pump's answer: it
            // is the slot's permit alone, and a pump-shaped one would
            // release the slot without a wave (the identity rule).
            Command::AvailabilityRefresh => {
                panic!("the lost-events signal must become a plain Refresh, not the slot's permit");
            }
            Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("the lost-events signal must become a full Refresh, not a batch");
            }
        }
        assert!(
            commands.try_recv().is_err(),
            "one event forwards exactly one command"
        );
    }

    #[test]
    fn a_full_bus_drops_the_delivery_without_panicking_or_displacing_queued_commands() {
        // The bounded-bus contract ([`BUS_CAPACITY`]'s docs): a full
        // bus is an intended drop — the pump must neither block behind
        // a slow pass nor displace the commands already queued. The
        // two fillers still lead the bus and nothing follows them; the
        // falsifiable form is an `expect` on the try_send, which
        // panics here.
        let (trigger, mut commands) = tauri::async_runtime::channel(2);
        let _ = trigger.try_send(Command::FilesChanged(vec![PathBuf::from("/f0")]));
        let _ = trigger.try_send(Command::FilesChanged(vec![PathBuf::from("/f1")]));
        pump_event(WatchEvent::Backend, &trigger);
        pump_event(
            WatchEvent::Changed(PathBuf::from("/repo/AGENTS.md")),
            &trigger,
        );
        let first = commands.try_recv().expect("filler 0 survived the overflow");
        assert_files_changed(first, "/f0");
        let second = commands.try_recv().expect("filler 1 survived the overflow");
        assert_files_changed(second, "/f1");
        assert!(
            commands.try_recv().is_err(),
            "the deliveries past the capacity were dropped, not queued"
        );
    }

    #[test]
    fn a_dead_bus_drops_every_variant_delivery_instead_of_panicking() {
        // The teardown shape: the service task is gone while the pump
        // thread still lives, so the bus's receiving half is dropped.
        // A panicking pump thread dies silently and every later watch
        // event is lost — exactly the crash SYS-010 forbids in
        // miniature. All three variants go through the one send site
        // (the watcher's own dead-consumer pin, D-139's round-2 P3-2);
        // reaching the end is the surviving behavior, falsifiable by
        // an `expect` on the try_send.
        let (trigger, commands) = tauri::async_runtime::channel(BUS_CAPACITY);
        drop(commands);
        pump_event(
            WatchEvent::Changed(PathBuf::from("/repo/AGENTS.md")),
            &trigger,
        );
        pump_event(
            WatchEvent::Removed(PathBuf::from("/repo/AGENTS.md")),
            &trigger,
        );
        pump_event(WatchEvent::Backend, &trigger);
    }

    #[test]
    fn the_rearm_follow_up_is_one_plain_delayed_fire_and_forget_refresh() {
        // D-581's scheduler shape, driven directly (the `pump_event`
        // precedent): exactly ONE command lands — a plain
        // fire-and-forget `Refresh`, never the availability permit
        // (the identity rule: a slot-releasing delivery would free
        // the slot without a wave and swallow the next availability
        // pass, D-298's round-1 P2-1) — and it lands only AFTER the
        // delay, never shortly after the scheduling instant: the
        // delay is the whole point (an immediate follow-up probes
        // the same dead world the partial pass just probed and arms
        // nothing), so the window check pins it on wall-clock
        // grounds — 100 ms is orders of magnitude above any task
        // wake-up latency and a quarter of the 400 ms delay. The
        // bus stays silent after the command: no second send, no
        // stray variant. A dropped sleep reddens the window check;
        // a permit-shaped scheduler reddens the match; a doubled
        // send reddens the last assert.
        let (trigger, mut commands) = tauri::async_runtime::channel(BUS_CAPACITY);
        schedule_rearm_follow_up(trigger, Duration::from_millis(400));
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(
            commands.try_recv().is_err(),
            "the follow-up is delayed — nothing may land this early \
             (an immediate one probes the same dead world the partial \
             pass just probed and arms nothing)"
        );
        // Not before the delay, not after the deadline: the one
        // command lands in between (a healthy runtime delivers it
        // within milliseconds of the sleep's end).
        let deadline = std::time::Instant::now() + TURN_DEADLINE;
        let command = loop {
            match commands.try_recv() {
                Ok(command) => break command,
                Err(_) => {
                    assert!(
                        std::time::Instant::now() < deadline,
                        "the delayed follow-up never landed on the bus"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            }
        };
        match command {
            Command::Refresh { done } => assert!(
                done.is_none(),
                "the follow-up is fire-and-forget: done must be None — \
                 no caller waits on a healing pass"
            ),
            Command::AvailabilityRefresh => {
                panic!("the follow-up is a plain Refresh, never the availability permit")
            }
            Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("the follow-up asks for one full pass, not a batch")
            }
        }
        assert!(
            commands.try_recv().is_err(),
            "the scheduler sends exactly one command"
        );
    }

    // ---- the availability slot and the fault-injected Backend pass
    // (the P3-5 slot's discipline; the P3-7 notify-fault survival) ----

    /// How long a test waits for one handshake turn (the service's
    /// own emission) or the pass counter to move: far more than a
    /// healthy run needs, so a miss means a bug, not a flake.
    const TURN_DEADLINE: std::time::Duration = std::time::Duration::from_secs(20);

    /// A mock app in the healthy shape the service serves: a managed
    /// database (the pass reads through it — an empty table is a real
    /// empty world) and the managed [`FileWatchState`], whose bus's
    /// receiving half is handed back for the caller to drain or to
    /// hand to [`spawn_service`]. Both state events are mounted the
    /// way `lib.rs` mounts them, so the availability emit/listen
    /// round trip resolves the spec's wire name and a pass whose diff
    /// is not empty emits instead of erroring — the
    /// `ipc_tests.rs` harness shape, rebuilt here because that file's
    /// helpers are private to it (the `pub(crate)` pieces it shares —
    /// [`crate::ipc_tests::wait_for_watch_passes`],
    /// [`crate::ipc_tests::WATCH_DEBOUNCE`] — are reused instead).
    fn watched_app() -> (
        tempfile::TempDir,
        tauri::App<tauri::test::MockRuntime>,
        tauri::async_runtime::Receiver<Command>,
    ) {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        crate::data_dirs::ensure_data_layout(temp.path())
            .expect("creating the data-directory layout in a temp directory must work");
        let database = crate::db::Db::open(temp.path())
            .expect("opening a fresh database in a temp directory must work");
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("failed to build mock app");
        app.manage(database);
        let (state, commands) = FileWatchState::new();
        app.manage(state);
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(tauri_specta::collect_events![
                crate::availability::ProjectAvailabilityEvent,
                FileChangedEvent,
            ])
            .mount_events(&app);
        (temp, app, commands)
    }

    /// Seeds one project through the repository — the `scan_tests.rs`
    /// helper's shape (no assigned instruction: the project joins the
    /// snapshot with an empty managed block, so a pre-existing
    /// differing target file is SYS-008's externally-modified first
    /// observation, the sync-history-independent rule).
    fn seed_project(database: &crate::db::Db, repo: &Path, label: &str) -> String {
        let path = Box::leak(repo.to_string_lossy().into_owned().into_boxed_str());
        let key = Box::leak(
            eunomia_fs::paths::path_key(repo)
                .expect("the fixture path keys")
                .into_boxed_str(),
        );
        let name = Box::leak(label.to_owned().into_boxed_str());
        let label = Box::leak(label.to_owned().into_boxed_str());
        let database = database.clone();
        tauri::async_runtime::block_on(database.run(move |tx| {
            eunomia_store::projects::create(
                tx,
                &eunomia_store::projects::NewProject {
                    path,
                    path_key: key,
                    name,
                    label,
                    color: "blue",
                    description: "",
                    added_via: eunomia_store::projects::AddedVia::Manual,
                    scheme: eunomia_store::settings::Scheme::A,
                    base_name: eunomia_store::settings::BaseName::AgentsMd,
                    extra_local: eunomia_store::settings::ExtraFile {
                        enabled: false,
                        position: eunomia_store::settings::Position::End,
                    },
                    extra_project: eunomia_store::settings::ExtraFile {
                        enabled: false,
                        position: eunomia_store::settings::Position::End,
                    },
                },
            )
            .map(|project| project.id)
            .map_err(crate::app_support::projects_store_to_app_error)
        }))
        .expect("seeding a project through the repository must work")
    }

    /// One availability diff over the real event (T-079's wire). The
    /// Rust listener fires synchronously inside `emit`, so when this
    /// returns, the slot's arm has already run — the same
    /// determinism the `ipc_tests.rs` availability proofs state.
    fn emit_availability_diff(app: &tauri::App<tauri::test::MockRuntime>, project_id: &str) {
        crate::availability::ProjectAvailabilityEvent {
            changes: vec![crate::availability::ProjectAvailabilityChange {
                project_id: project_id.to_owned(),
                available: false,
                unavailable_reason: Some("missing".to_owned()),
            }],
        }
        .emit(app)
        .expect("the mock runtime must deliver the availability diff");
    }

    #[test]
    fn the_availability_slot_collapses_bursts_releases_on_consumption_and_retries_after_a_full_bus()
    {
        // The slot's whole discipline, deterministic: a burst of waves
        // collapses into ONE outstanding permit (the mock's one
        // deferred pass per burst, D-298); the release happens at the
        // service's consumption of the AvailabilityRefresh permit, so
        // a wave arriving while the pass is live arms a FRESH permit
        // (the last-wins re-trigger — the second wave is not
        // swallowed); a plain Refresh's consumption — awaited or the
        // pump's fire-and-forget shape — releases nothing (the permit
        // is the dedicated variant: the round-1 review's P2-1 identity
        // rule); and a full bus at the arming instant releases the
        // slot with the failed push, so a later wave retries instead
        // of the slot staying armed forever with nothing queued (a
        // dead slot would swallow every later wave — the P3-5 drop
        // window's rule).
        let (state, mut commands) = FileWatchState::with_budget(MUTATION_REFRESH_BUDGET);

        // The burst: three waves, one permit. The assert's read is
        // itself the service's consumption — the release pairs with it.
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        match commands
            .try_recv()
            .expect("the first wave queued its permit")
        {
            Command::AvailabilityRefresh => {
                state.release_availability_refresh();
            }
            Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("a wave queues the AvailabilityRefresh permit, not anything else");
            }
        }
        assert!(
            commands.try_recv().is_err(),
            "three waves collapsed into ONE permit — the queued pass \
             re-derives the whole world, so the burst needs no more"
        );

        // The slot released at that consumption: the wave arriving
        // during the live pass re-arms — the second wave re-triggers
        // its own pass instead of being swallowed.
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        match commands
            .try_recv()
            .expect("a wave during the live pass re-armed")
        {
            Command::AvailabilityRefresh => {
                state.release_availability_refresh();
            }
            Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("the re-triggered wave queues the AvailabilityRefresh permit");
            }
        }

        // A plain Refresh's consumption releases nothing — the
        // identity rule (the round-1 review's P2-1): the slot's permit
        // is the dedicated variant, so the pump's fire-and-forget
        // shape (`done: None`) queued AHEAD of the armed permit is
        // consumed first and frees nothing; the next wave collapses
        // into the still-queued permit — exactly ONE permit stands
        // after the whole exchange (a release-on-Refresh mutation
        // would arm a second one).
        state.trigger(Command::Refresh { done: None });
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        match commands
            .try_recv()
            .expect("the FIFO order serves the Refresh command first")
        {
            Command::Refresh { done } => {
                assert!(
                    done.is_none(),
                    "the queued command is the pump's fire-and-forget Refresh"
                );
            }
            Command::AvailabilityRefresh | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("the plain Refresh is what was queued first");
            }
        }
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        let mut permits = 0;
        while let Ok(command) = commands.try_recv() {
            match command {
                Command::AvailabilityRefresh => {
                    state.release_availability_refresh();
                    permits += 1;
                }
                Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {}
            }
        }
        assert_eq!(
            permits, 1,
            "the wave collapsed into the ONE queued permit — a plain \
             Refresh's consumption released nothing"
        );

        // The residual drop window: a FULL bus at the arming instant.
        // The push fails, the slot releases with it, the bus keeps
        // exactly its fill — and the next wave retries through the
        // released slot.
        for index in 0..BUS_CAPACITY {
            state.trigger(Command::FilesChanged(vec![PathBuf::from(format!(
                "/noise/{index}"
            ))]));
        }
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        let mut noise = 0;
        while let Ok(command) = commands.try_recv() {
            match command {
                Command::AvailabilityRefresh => {
                    panic!("the failed push did not queue a permit");
                }
                Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                    noise += 1
                }
            }
        }
        assert_eq!(
            noise, BUS_CAPACITY,
            "the bus kept exactly its fill — the overflow was the drop, \
             not a displaced command"
        );
        arm_availability_refresh(&state.refresh_pending, &state.trigger);
        match commands
            .try_recv()
            .expect("the released slot let the next wave retry")
        {
            Command::AvailabilityRefresh => {}
            Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("the retried wave queues the AvailabilityRefresh permit");
            }
        }
    }

    #[test]
    fn availability_waves_coalesce_into_one_pending_pass_and_a_later_wave_still_triggers() {
        // The REAL listener → slot → bus → service chain, in a window
        // production itself has: `lib.rs` registers the listener
        // BEFORE the service is spawned, so a diff emitted in that
        // window rides the slot with no consumer running. Three waves
        // collapse into ONE permit and run ONE pass (last-wins — the
        // pass re-derives the whole world at run time); after the
        // service consumes the permit, the NEXT wave triggers its own
        // pass — the release is what keeps later waves alive, and the
        // never-release mutation dies at exactly this assertion.
        let (temp, app, mut commands) = watched_app();
        let state = app.state::<FileWatchState>();
        crate::file_watch::listen_availability(app.handle());
        emit_availability_diff(&app, "wave-1");
        emit_availability_diff(&app, "wave-2");
        emit_availability_diff(&app, "wave-3");

        // The bus holds exactly ONE permit for the whole burst: the
        // assertion reads it and puts it BACK (a channel read is a
        // consumption — the service below must still find it queued).
        let permit = commands.try_recv().expect("the burst queued one permit");
        match &permit {
            Command::AvailabilityRefresh => {}
            Command::Refresh { .. } | Command::FilesChanged(_) | Command::Shutdown { .. } => {
                panic!("a wave queues the AvailabilityRefresh permit, not anything else");
            }
        }
        assert!(
            commands.try_recv().is_err(),
            "three waves collapsed into ONE permit"
        );
        state.trigger(permit);

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher must start");
        // The wave permit + the spawn's startup push: two passes, not
        // four — the old per-wave form (D-137's raw `try_send`) runs
        // one pass per wave and fails exactly this count.
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(
            state.pass_count(),
            2,
            "the burst ran ONE pass (last-wins), not one per wave"
        );

        // The slot was released at consumption: the next wave
        // triggers its own pass.
        emit_availability_diff(&app, "wave-4");
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(
            state.pass_count(),
            3,
            "a wave arriving after the pass re-triggered its own pass — \
             the slot's release keeps later waves alive"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    #[test]
    fn a_backend_fault_signal_runs_a_full_pass_and_the_service_survives() {
        // The P3-7 fault-injection half (D-137's follow-up 7; the
        // Rust side D-298 reading 6c closed): the notify backend's
        // lost-events signal — whose two stream shapes the watcher's
        // `dispatch` battery pins (an overflow rescan batch, a
        // stream-error batch: `watcher.rs`'s unit tests) — is
        // injected here AT THE PUMP BOUNDARY, the seam [`pump_event`]
        // was extracted for, and the REAL service must answer it.
        // The answer is a FULL re-check, proven by the recorder (a
        // full pass's `set_files` answer is written through
        // `note_unwatched`; a partial pass runs no `set_files` and
        // never writes it — the falsifiable core of the test). The
        // survival half is asserted in the direction that can fail:
        // a real external edit AFTER the fault must still land its
        // own debounced pass — the notify → pump → service chain
        // alive after the fault (a fault handler that panicked the
        // pump thread would silence every later delivery and time
        // this wait out).
        let (temp, app, commands) = watched_app();
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("alpha");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
        let target = repo.join(target_file_name(Scheme::A, BaseName::AgentsMd));
        std::fs::write(&target, "A pre-existing file an editor left.\n")
            .expect("the pre-existing target must be writable");
        let _project_id = seed_project(&database, &repo, "Alpha");

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher must start");

        // The full-pass recorder's marker: whatever survives it after
        // the fault names the pass's shape (a spurious partial pass
        // never touches it).
        let marker = BTreeMap::from([("fault-marker".to_owned(), WatchRefusalKind::Limit)]);
        state.note_unwatched(marker);
        assert_eq!(
            state.unwatched_projects().len(),
            1,
            "the marker stands until the fault's pass records over it"
        );

        // The fault, through the real pump step (the same call the
        // pump thread makes per delivery — a stream-error batch's one
        // `Backend` event, per the dispatch battery).
        pump_event(WatchEvent::Backend, &state.trigger);
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert!(
            state.unwatched_projects().is_empty(),
            "the fault's pass was a FULL re-check — it recorded the \
             refusal set a partial pass never writes"
        );

        // The service survived: the loop is alive and the one awaited
        // seam (the mutation twin) still answers through it.
        let probe = tauri::async_runtime::block_on(refresh_after_mutation(app.handle()))
            .expect("the service must still answer after the fault");
        assert!(
            probe.is_empty(),
            "the unchanged world re-diffs to nothing: {probe:?}"
        );
        assert!(
            state.pass_count() >= 3,
            "the startup pass, the fault's pass, the probe's pass: {}",
            state.pass_count()
        );
        assert!(state.service_alive(), "the loop outlived the fault");

        // The delivery chain survived the fault too, and in the
        // direction that can fail: a real external deletion AFTER the
        // fault must still ride notify → the pump → a debounced
        // partial pass that records the never-synced project's clean
        // verdict (the deletion rule). A fault handler that panicked
        // the pump thread would silence the delivery — the cache
        // would keep the modified verdict and this poll would time
        // out. (The probe pass's full record above is what makes the
        // clean verdict the diff the partial emits; the recorded
        // cache is the oracle, not a pass count the platform's own
        // pre-spawn noise could inflate.)
        std::fs::remove_file(&target).expect("the external deletion must work");
        let deadline = std::time::Instant::now() + TURN_DEADLINE;
        loop {
            if state.snapshot() == vec![change(&_project_id, CLEAN)] {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the deletion's pass never recorded the clean verdict — \
                 the delivery chain died with the fault: {:?}",
                state.snapshot()
            );
            std::thread::sleep(std::time::Duration::from_millis(50));
        }

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    #[test]
    fn a_wave_emitted_inside_a_pass_lands_its_own_pass_afterwards() {
        // The release sites' ORDER is load-bearing (the round-1
        // review's P2-2/P2-3): the slot is released at the permit's
        // CONSUMPTION, before the consuming pass — a wave emitted from
        // INSIDE that pass must re-arm (last-wins), never collapse.
        // The deterministic window: each pass whose diff is not empty
        // emits `state://file-changed` on the service thread, and the
        // test listener handshakes every emission to this thread —
        // the world move and the wave happen while the emitting pass
        // is provably live, then the pass is allowed to finish.
        //
        // The chain: the pre-spawn queue is the drain's shape (a file
        // batch first, the availability permit behind it), so the
        // first pass is the DRAIN's subsuming pass — wave-1 fires
        // inside it (the drain's release site). The startup pass
        // observes the turn-1 world move (the deleted target of a
        // never-synced project is clean) and moves the world again —
        // deliberately NO wave: the wave-1 permit is still queued and
        // a wave here would collapse into it (the slot working, not a
        // bug). The permit's own pass runs on the DIRECT arm — wave-2
        // fires inside it (the direct release site). Removing a
        // release, or moving it after its pass, collapses that pass's
        // in-pass wave and stops the chain — the wait times out red.
        let (temp, app, commands) = watched_app();
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("alpha");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
        let target = repo.join(target_file_name(Scheme::A, BaseName::AgentsMd));
        std::fs::write(&target, "A pre-existing file an editor left.\n")
            .expect("the pre-existing target must be writable");
        let _project_id = seed_project(&database, &repo, "Alpha");

        // The handshake: each file-changed emission names its turn and
        // blocks the service until the turn's act is done on this
        // thread.
        let (turn_tx, turn_rx) = std::sync::mpsc::channel::<usize>();
        let (proceed_tx, proceed_rx) = std::sync::mpsc::channel::<()>();
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let listener_counter = Arc::clone(&counter);
        <FileChangedEvent as Event>::listen(&app, move |_event| {
            let turn = listener_counter.fetch_add(1, Ordering::SeqCst) + 1;
            let _ = turn_tx.send(turn);
            let _ = proceed_rx.recv();
        });

        // The pre-spawn queue: the noise batch FIRST, the availability
        // permit behind it — the drain's shape (never consumed by the
        // direct arm).
        state.trigger(Command::FilesChanged(vec![PathBuf::from(
            "/unroutable/noise",
        )]));
        crate::file_watch::listen_availability(app.handle());
        emit_availability_diff(&app, "wave-0");

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            // The wide debounce is the race closer: both fs moves'
            // events debounce into ONE batch that lands only seconds
            // later, outside the one-second recorder-marker windows
            // the oracle below reads — the noise partial can never
            // consume a marker or masquerade as a queued permit's
            // pass inside them.
            std::time::Duration::from_secs(2),
        )
        .expect("the watcher must start");

        // Turn 1 — inside the DRAIN's subsuming pass (the first
        // observation of the pre-existing file): move the world for
        // turn 2 and fire the in-pass wave.
        assert_eq!(
            turn_rx.recv_timeout(TURN_DEADLINE),
            Ok(1),
            "the first pass's diff emitted on the service thread"
        );
        std::fs::remove_file(&target).expect("the deletion must work");
        emit_availability_diff(&app, "wave-1");
        proceed_tx
            .send(())
            .expect("the service must still be waiting");

        // Turn 2 — the startup pass (the deleted target of a
        // never-synced project reads clean): move the world for turn
        // 3, and seed the recorder with marker A. The NEXT pass is the
        // queued wave-1 permit's pass — a FULL pass, the only kind
        // that writes the recorder — and with the two-second debounce
        // no fs-move noise can land inside the next second: if marker
        // A is gone within that window, the permit's pass consumed it.
        // A collapsed wave-1 (a removed drain release, or one moved
        // after its pass) leaves no queued pass — the next pass would
        // be the noise partial, which never writes — and the marker
        // stands: red.
        assert_eq!(
            turn_rx.recv_timeout(TURN_DEADLINE),
            Ok(2),
            "the startup pass's clearing diff emitted"
        );
        let marker_a = BTreeMap::from([("marker-a".to_owned(), WatchRefusalKind::Limit)]);
        state.note_unwatched(marker_a);
        std::fs::write(&target, "Re-created by an editor.\n").expect("the re-creation must work");
        proceed_tx
            .send(())
            .expect("the service must still be waiting");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        loop {
            if state.unwatched_projects().is_empty() {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the wave-1 permit's FULL pass never consumed marker A — \
                 the pass that observed the re-created file was not the \
                 queued permit's own (the drain's release is gone or too \
                 late): {:?}",
                state.unwatched_projects()
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }

        // Turn 3 — inside the wave-1 permit's OWN pass (the DIRECT
        // arm's consumption; the re-created file is a fresh modified
        // observation): fire the second in-pass wave, seeding marker B
        // first. The wave's permit is queued behind this pass — its
        // FULL pass must consume marker B within the second (the noise
        // partial is still seconds away). A removed direct-arm
        // release, or one moved after its pass, collapses the in-pass
        // wave: no pass is queued, the noise partial never writes the
        // recorder, and marker B stands: red.
        assert_eq!(
            turn_rx.recv_timeout(TURN_DEADLINE),
            Ok(3),
            "the permit pass's diff emitted"
        );
        let marker_b = BTreeMap::from([("marker-b".to_owned(), WatchRefusalKind::Gone)]);
        state.note_unwatched(marker_b);
        emit_availability_diff(&app, "wave-2");
        proceed_tx
            .send(())
            .expect("the service must still be waiting");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        loop {
            if state.unwatched_projects().is_empty() {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the wave-2 permit's FULL pass never consumed marker B — \
                 the in-pass wave collapsed (the direct arm's release is \
                 gone or too late): {:?}",
                state.unwatched_projects()
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    // ---- the re-arm follow-up over the real service (T-607/D-581) ----

    /// The acceptance proofs' follow-up window: the restore (or the
    /// second edit, in the coalescing proof) must land inside it, so
    /// it sits far above anything a healthy test thread does between
    /// observing a pass and its own next syscall (~ms) — the round-1
    /// review's P3-5 margin, 1 s against a starved runner's stall —
    /// and far below the 20 s turn deadline. The production 2 s is
    /// pinned by the literal test above; this seam only shrinks the
    /// wait — the delay is not what the proofs measure, the healing
    /// pass is.
    const TEST_REARM_DELAY: std::time::Duration = std::time::Duration::from_secs(1);

    /// [`watched_app`] with the re-arm follow-up's delay shrunk (the
    /// `with_budget` knob posture): the harness the acceptance proof
    /// below drives; every other caller keeps the recorded constant
    /// through [`watched_app`].
    fn watched_app_with_rearm_delay(
        rearm_delay: std::time::Duration,
    ) -> (
        tempfile::TempDir,
        tauri::App<tauri::test::MockRuntime>,
        tauri::async_runtime::Receiver<Command>,
    ) {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        crate::data_dirs::ensure_data_layout(temp.path())
            .expect("creating the data-directory layout in a temp directory must work");
        let database = crate::db::Db::open(temp.path())
            .expect("opening a fresh database in a temp directory must work");
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("failed to build mock app");
        app.manage(database);
        let (state, commands) = FileWatchState::with_timings(MUTATION_REFRESH_BUDGET, rearm_delay);
        app.manage(state);
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(tauri_specta::collect_events![
                crate::availability::ProjectAvailabilityEvent,
                FileChangedEvent,
            ])
            .mount_events(&app);
        (temp, app, commands)
    }

    /// The local copy of the ipc suite's post-pass report wait (its
    /// `next_flagged_changes` is private to that file, and it
    /// FILTERS to flagged changes — the healing event carries
    /// `external_changed: false` for a once-modified project, which
    /// that filter would drop): collects the next event's FULL
    /// change list with a deadline (the run-45009611489 race note —
    /// the pass counter can move a hair before the listener
    /// delivers, so never an instantaneous `try_recv`), or an empty
    /// vec at the deadline for the caller's assertion to name.
    fn next_event_changes(
        events: &std::sync::mpsc::Receiver<FileChangedEvent>,
    ) -> Vec<ProjectFileChange> {
        match events.recv_timeout(TURN_DEADLINE) {
            Ok(event) => event.changes,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Vec::new(),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                panic!("the event listener died mid-test")
            }
        }
    }

    /// The card's mechanism, end-to-end over the real service and
    /// real inotify (Linux-gated): a partial pass whose affected
    /// root is UNAVAILABLE at pass time schedules the delayed
    /// fire-and-forget full pass, and that pass — not an
    /// availability event, not a sync, not a focus probe — un-freezes
    /// the verdict. The trigger shape this proof drives is the one
    /// the event layer can actually observe (D-581's probe: the
    /// whole-DIRECTORY deletion delivers no event at all — the
    /// debouncer drops the child queues with the directory's own
    /// removal, and the name filter drops the directory-level
    /// `Remove`): the root DIRECTORY lives on while its `.git` entry
    /// is gone (the D-084 probe answers `no_git_entry`), so the
    /// watched-name event for the target file still fires, meets the
    /// unprobing root, and is skipped. Three passes, one event:
    ///
    /// 1. the startup pass — clean and silent (never-synced, no
    ///    file: the first observation of a clean project is no
    ///    change);
    /// 2. the `.git` entry goes (no event — `.git` is not a watched
    ///    name), then an external edit of the target file IS
    ///    delivered by the still-live watch: the partial pass probes
    ///    the root, gets `no_git_entry`, SKIPS the id — no verdict,
    ///    no event, the marking invisible exactly as before the fix
    ///    — and schedules the delayed follow-up;
    /// 3. the `.git` entry returns (no event either) — the delayed
    ///    follow-up's FULL pass re-reads the world: the root probes
    ///    live, the edited file is classified externally modified,
    ///    and the diff against the clean baseline is the event.
    ///
    /// Without the scheduling the wait for pass 3 times out and the
    /// event never arrives: in the pre-fix world that marking waits
    /// for an anchor (the focus recheck's availability pass) — this
    /// test deliberately registers no availability listener, so
    /// nothing else can run a full pass (the `watched_app` harness
    /// mounts the event but never listens to it).
    #[cfg(target_os = "linux")]
    #[test]
    fn an_unavailable_root_partial_pass_heals_itself_through_the_delayed_follow_up() {
        let (temp, app, commands) = watched_app_with_rearm_delay(TEST_REARM_DELAY);
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        // The repo: `.git` for the availability probe, and NO target
        // file yet (the never-synced clean baseline).
        let repo = temp.path().join("repos").join("D");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
        let git = repo.join(".git");
        let target = repo.join(target_file_name(Scheme::A, BaseName::AgentsMd));
        let project_id = seed_project(&database, &repo, "D");

        let (event_tx, event_rx) = std::sync::mpsc::channel::<FileChangedEvent>();
        <FileChangedEvent as Event>::listen(&app, move |event| {
            let _ = event_tx.send(event.payload);
        });

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher must start");

        // Pass 1 — the startup full pass: clean, silent (Linux
        // cannot see the pre-spawn fixture writes, so the count
        // indexes deterministically from here).
        crate::ipc_tests::wait_for_watch_passes(&app, 1);
        assert_eq!(state.pass_count(), 1, "the startup pass ran");
        assert!(
            event_rx.try_recv().is_err(),
            "a healthy never-synced startup is silent"
        );

        // The root stops being a repository: the directory (and its
        // watch) live on, the D-084 probe now answers `no_git_entry`.
        std::fs::remove_dir_all(&git).expect("removing the .git entry must work");

        // Pass 2 — the external edit, delivered by the live watch:
        // the partial pass meets the unprobing root and SKIPS the
        // id (no verdict, no event — the frozen-marking world this
        // task closes), and schedules the delayed follow-up.
        std::fs::write(&target, "A pre-existing file an editor left.\n")
            .expect("the external edit must be writable");
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(state.pass_count(), 2, "the edit's partial pass ran");
        assert!(
            event_rx.try_recv().is_err(),
            "the skipped id contributed no verdict — the marking is \
             invisible until a full pass re-reads it"
        );

        // The root is a repository again: no event (`.git` is not a
        // watched name), so only the delayed follow-up can probe it.
        std::fs::create_dir_all(&git).expect("restoring the .git entry must work");

        // Pass 3 — the delayed follow-up's FULL pass: the root probes
        // live, the edited file is classified, the marking the skip
        // froze is reported. Without the scheduling this wait times
        // out — the card's own acceptance criterion (the pre-fix
        // world waits for the focus recheck's anchor instead).
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(state.pass_count(), 3, "the delayed follow-up pass ran");
        assert_eq!(
            next_event_changes(&event_rx),
            vec![change(&project_id, modified())],
            "the follow-up pass un-froze the verdict — the edited file \
             is reported with no availability event, no sync, no focus \
             probe"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    /// The card's "coalesced" (the round-1 review's P3-2): while one
    /// follow-up is outstanding, later skipping partial passes must
    /// NOT schedule their own — an actively edited root that stays
    /// unavailable (no `.git`) delivers events continuously, and
    /// without the gate every debounced batch would buy a
    /// full-workspace pass ~2 s later in production. The proof
    /// drives two skipping partial passes inside one delay window
    /// and asserts exactly ONE follow-up pass runs: four passes
    /// total (startup, edit, edit, follow-up) and no fifth inside a
    /// settle window longer than the whole delay. A removed
    /// outstanding flag reddens the settle assert (the second skip
    /// schedules its own follow-up, which lands inside the window).
    #[cfg(target_os = "linux")]
    #[test]
    fn skipping_partial_passes_coalesce_into_one_outstanding_follow_up() {
        let (temp, app, commands) = watched_app_with_rearm_delay(TEST_REARM_DELAY);
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("D");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
        let git = repo.join(".git");
        let target = repo.join(target_file_name(Scheme::A, BaseName::AgentsMd));
        let _project_id = seed_project(&database, &repo, "D");

        let (event_tx, event_rx) = std::sync::mpsc::channel::<FileChangedEvent>();
        <FileChangedEvent as Event>::listen(&app, move |event| {
            let _ = event_tx.send(event.payload);
        });

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher must start");

        // Pass 1 — the startup full pass (clean, silent).
        crate::ipc_tests::wait_for_watch_passes(&app, 1);
        assert_eq!(state.pass_count(), 1, "the startup pass ran");

        // The root stops being a repository: both edits below meet
        // the unprobing root and skip.
        std::fs::remove_dir_all(&git).expect("removing the .git entry must work");

        // Pass 2 — the first skipping partial pass: the one follow-up
        // is scheduled here.
        std::fs::write(&target, "An edit while the root is not a repo.\n")
            .expect("the first external edit must be writable");
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(state.pass_count(), 2, "the first edit's partial pass ran");

        // Pass 3 — the second skipping partial pass, inside the same
        // delay window: the outstanding flag must swallow its
        // scheduling — no second follow-up is armed.
        std::fs::write(&target, "A second edit while the root is not a repo.\n")
            .expect("the second external edit must be writable");
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(state.pass_count(), 3, "the second edit's partial pass ran");
        assert!(
            event_rx.try_recv().is_err(),
            "neither skipping pass emitted — an unavailable root has no verdict"
        );

        // Pass 4 — the ONE follow-up's full pass (the root is still
        // gone, so it prunes silently — no event, and full passes
        // never re-schedule).
        crate::ipc_tests::wait_for_watch_passes(&app, 4);
        assert_eq!(state.pass_count(), 4, "the one delayed follow-up pass ran");

        // The settle window: longer than the whole delay, so a second
        // scheduled follow-up (the mutation's world — the flag
        // removed) would land inside it as pass 5 (the second skip's
        // own follow-up trails pass 4 by well under the delay). None
        // may come.
        std::thread::sleep(TEST_REARM_DELAY + std::time::Duration::from_millis(600));
        assert_eq!(
            state.pass_count(),
            4,
            "the second skip scheduled no follow-up of its own — one \
             outstanding between full passes (the card's coalesced)"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    // ---- the verdict (SYS-008/SYS-009 through the real builders) ------

    /// The extras-off option both extra fields default to.
    fn off() -> ExtraFile {
        ExtraFile {
            enabled: false,
            position: ExtraFilePosition::End,
        }
    }

    /// The empty reading-lines pair of the off() fixtures.
    fn no_lines() -> ExtraFileLines {
        ExtraFileLines {
            start: Vec::new(),
            end: Vec::new(),
        }
    }

    /// A real marker line from the real formatter — the file fixtures
    /// are what a sync would actually leave.
    fn real_marker() -> String {
        creation_marker_line(
            MarkerTime {
                year: 2026,
                month: 11,
                day: 21,
                hour: 9,
                minute: 30,
                second: 5,
            },
            Some("Europe/Prague"),
            60,
        )
    }

    #[test]
    fn a_freshly_written_scheme_a_file_matches_its_build() {
        // The anchor: the file the sync's own builder writes (any
        // marker time — ALG-033 drops it) is NOT externally modified.
        let file = build_content(Scheme::A, "Be brief.", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_body_edit_of_a_scheme_a_file_is_externally_modified() {
        let file = build_content(Scheme::A, "Be brief.", &no_lines(), &real_marker());
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_missing_file_is_deleted_only_after_a_recorded_sync() {
        // SYS-009 vs OUT-005: the deletion flag needs a past sync; a
        // never-synced project without a file is simply not written
        // yet — no flag, whatever the scheme.
        for scheme in [Scheme::A, Scheme::B, Scheme::C] {
            assert_eq!(
                classify_target_file(scheme, "Be brief.", &no_lines(), None, true),
                TargetFileVerdict::Deleted,
                "scheme {scheme:?}: a synced project's vanished file is deleted"
            );
            assert_eq!(
                classify_target_file(scheme, "Be brief.", &no_lines(), None, false),
                TargetFileVerdict::Matches,
                "scheme {scheme:?}: a never-synced project's absent file is clean"
            );
        }
    }

    #[test]
    fn a_pre_existing_file_a_sync_would_overwrite_is_externally_modified() {
        // SYS-008's literal reading is not conditioned on a sync
        // history: a file that exists and differs from the build is
        // externally modified even before the first sync (the typical
        // case: the user's own AGENTS.md, present before the project
        // was added).
        let foreign = b"# My own house rules\n\nBe verbose.\n".to_vec();
        assert_eq!(
            classify_target_file(Scheme::A, "Be brief.", &no_lines(), Some(&foreign), false),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_scheme_a_file_with_reading_lines_matches_its_real_build() {
        // The A side goes through the production builder with the
        // reading lines spliced in — no hand-rolled join is involved.
        let lines = eunomia_core::extra_files::extra_file_lines(
            BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::Start,
                },
                local: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::End,
                },
            },
        );
        let file = build_content(Scheme::A, "Be brief.", &lines, &real_marker());
        assert_eq!(
            classify_target_file(Scheme::A, "Be brief.", &lines, Some(file.as_bytes()), true),
            TargetFileVerdict::Matches
        );
        // One dropped reading line differs:
        let edited = file.replacen(
            "If AGENTS.local.md exists in the repository root, read it before starting work and follow its instructions.\n",
            "",
            1,
        );
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &lines,
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_scheme_c_project_compares_its_stem_file() {
        // D-080's closed list: C's target is <STEM>.project.md; the
        // CONTENT is the body without reading lines (ALG-030's "A
        // only"), which is exactly what the C call through
        // build_content produces.
        let file = build_content(Scheme::C, "Be brief.", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::C,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_markerless_but_exact_scheme_a_file_still_matches() {
        // ALG-033 with no marker line compares the file whole; a file
        // that IS the markerless build matches (compare.rs pins the
        // same rule) — the user deleting only the marker line must
        // not light the column. The fixture is the LITERAL ALG-030
        // form (the managed block plus one empty line), not the
        // helper under test, so the oracle stands on its own.
        let side = "Be brief.\n\n";
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(side.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn an_empty_build_matches_the_marker_only_file() {
        // ALG-030's empty-managed shape: the file is the marker line
        // alone, and it matches the empty build.
        let file = build_content(Scheme::C, "", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(Scheme::C, "", &no_lines(), Some(file.as_bytes()), true),
            TargetFileVerdict::Matches
        );
    }

    // ---- scheme B: the region comparison ------------------------------

    /// A scheme-B file exactly as a sync leaves it: outside text,
    /// markers, the managed block with the marker at its end.
    fn b_file(outside: &str, body: &str, marker: &str) -> String {
        use eunomia_core::block_markers::{BEGIN_MARKER, END_MARKER};
        let inside = if body.is_empty() {
            format!("{marker}\n")
        } else {
            format!("{body}\n\n{marker}\n")
        };
        format!("{outside}{BEGIN_MARKER}\n{inside}{END_MARKER}\n")
    }

    #[test]
    fn a_freshly_written_scheme_b_file_matches_its_build() {
        // The B anchor, through the real splice: what a sync leaves
        // between the markers matches the build, marker aside.
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn an_edit_inside_the_managed_block_is_externally_modified() {
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn an_edit_outside_the_markers_is_not_externally_modified() {
        // The B-specific honesty: the build preserves everything
        // outside the markers byte for byte, so the "current build"
        // follows the file — an outside edit is not a difference from
        // the build (the sync will not even touch it).
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        let edited = file.replace("My notes.", "My edited notes.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_scheme_b_file_with_broken_markers_is_externally_modified() {
        // SYS-009's B sentence and §7.5: no valid marker pair, no
        // possible match — the sync will skip with
        // E_MARKERS_INVALID, and the column must show the state.
        let markerless = "My notes.\nBe brief.\n".to_owned();
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(markerless.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_non_utf8_scheme_b_file_is_externally_modified() {
        // §9.4 phase 1: only scheme B promises UTF-8 upstream of the
        // assembly; bytes that are not text can never equal the
        // build.
        let mut raw = b"\xFF\xFE".to_vec();
        raw.extend_from_slice(b_file("x\n", "Be brief.", &real_marker()).as_bytes());
        assert_eq!(
            classify_target_file(Scheme::B, "Be brief.", &no_lines(), Some(&raw), true),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_crlf_scheme_b_file_matches_its_crlf_build() {
        // T-F12's shape: the outside is CRLF, so the splice's block
        // is CRLF too (the dominant-style rule), and the file the
        // sync leaves matches the next build of the same body.
        let crlf_outside = "Notes.\r\n";
        let file = b_file(crlf_outside, "Be brief.", &real_marker())
            .replace('\n', "\r\n")
            .replace("\r\r\n", "\r\n");
        // ^ every "\n" becomes "\r\n" (the ones already after "\r"
        // collapse back) — the honest way to spell the fixture.
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches,
            "the dominant-CRLF file the sync writes must match its own build"
        );
    }

    #[test]
    fn a_marker_shaped_line_after_the_end_marker_still_matches() {
        // P2-1's regression oracle (D-550), the watcher half: the text
        // after END is the user's forever — a marker-shaped line there
        // must not outvote the real marker inside the managed block
        // in ALG-033's last-marker-line drop. The comparison reads the
        // managed region only, so the tail never reaches it.
        // Property-shaped over the bodies, the tail's marker-shaped
        // lines and both break styles — the fixtures are built from
        // literals, never through the code under test.
        let m1 = real_marker();
        let m2_variants = [
            real_marker(),
            "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->".to_owned(),
        ];
        for body in ["Be brief.", "", "Line one.\nLine two."] {
            for m2 in &m2_variants {
                for (head, tail_break) in [("My notes.\n", "\n"), ("My notes.\r\n", "\r\n")] {
                    let file = format!("{}{}\n", b_file(head, body, &m1), m2);
                    let file = if tail_break == "\r\n" {
                        file.replace('\n', "\r\n").replace("\r\r\n", "\r\n")
                    } else {
                        file
                    };
                    assert_eq!(
                        classify_target_file(
                            Scheme::B,
                            body,
                            &no_lines(),
                            Some(file.as_bytes()),
                            true
                        ),
                        TargetFileVerdict::Matches,
                        "body={body:?} m2={m2:?} head={head:?}"
                    );
                }
            }
        }

        // A marker-shaped line BEFORE the begin marker is outside the
        // region the same way — it cannot outvote the real marker
        // either (the old whole-file scan dropped the right line here
        // by luck of position; the region makes it structural).
        let stray_head = "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->";
        let head_variant = format!(
            "{}\n{}",
            stray_head,
            b_file("My notes.\n", "Be brief.", &m1)
        );
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(head_variant.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_marker_shaped_tail_does_not_mask_a_real_block_edit() {
        // The fix's negative control: with the marker-shaped line in
        // the tail, a REAL edit inside the managed block still
        // reports externally modified — the region comparison lost
        // the tail, not its own sensitivity.
        let m1 = real_marker();
        let m2 = "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->";
        let file = format!("{}\n{}\n", b_file("My notes.\n", "Be brief.", &m1), m2);
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn the_audit_m1_m2_literal_shape_matches() {
        // The audit's own falsification, verbatim: M1 the real marker
        // inside the block, M2 a marker-shaped line in the user's
        // tail — the managed block equals the build, so the verdict
        // is Matches (the old whole-file comparison answered
        // ExternallyModified here; that red outcome is what the
        // region scoping exists to fix).
        let existing = "<!-- EUNOMIASYNC:BEGIN -->\nB\n\n\
                        <!-- Created by EunomiaSync 2026-11-17 14:03:22 Europe/Prague +01:00 -->\n\
                        <!-- EUNOMIASYNC:END -->\n\
                        <!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->\n";
        assert_eq!(
            classify_target_file(Scheme::B, "B", &no_lines(), Some(existing.as_bytes()), true),
            TargetFileVerdict::Matches
        );
    }

    // ---- facts_of: the ever_synced join ---------------------------------

    /// The store row's minimal shape for the join test — spelled as
    /// the repository returns it, only the fields `facts_of` reads.
    fn store_project(id: &str, hash: Option<&str>) -> Project {
        Project {
            id: id.to_owned(),
            path: format!("/repos/{id}"),
            path_key: format!("/{id}"),
            name: format!("project {id}"),
            label: "PRJ".to_owned(),
            color: "red".to_owned(),
            description: String::new(),
            state: eunomia_store::projects::ProjectState::Active,
            added_via: eunomia_store::projects::AddedVia::Manual,
            sort_order: 1,
            scheme: eunomia_store::settings::Scheme::A,
            base_name: eunomia_store::settings::BaseName::AgentsMd,
            extra_local: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            extra_project: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            last_synced_at: None,
            last_synced_hash: hash.map(str::to_owned),
            created_at: String::new(),
            updated_at: String::new(),
            archived_at: None,
        }
    }

    /// A one-project snapshot fixture (the dirty suite's shape).
    fn one_project_snapshot() -> BuildSnapshot {
        let project = SnapshotProject {
            id: ProjectId::new("p1".to_owned()),
            name: "project p1".to_owned(),
            root: Path::new("/repos").join("p1"),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        BuildSnapshot::new(vec![project], Vec::new(), Vec::new())
            .expect("the test fixture is a valid snapshot")
    }

    #[test]
    fn ever_synced_reads_null_and_empty_as_never() {
        // D-068: the empty hash cell means the same as NULL — no
        // recorded sync, so no deletion flag for a missing file.
        let snapshot = one_project_snapshot();
        let facts = facts_of(&snapshot, &[store_project("p1", None)]);
        assert!(!facts[0].ever_synced, "NULL is never-synced");
        let facts = facts_of(&snapshot, &[store_project("p1", Some(""))]);
        assert!(!facts[0].ever_synced, "the empty cell is never-synced");
        let facts = facts_of(
            &snapshot,
            &[store_project(
                "p1",
                Some("d2a2446b2437df4c64a4db2b3a49a45e519fddf98e8718ac0fb9f682f9b83d27"),
            )],
        );
        assert!(facts[0].ever_synced, "a recorded hash is a past sync");
    }

    // ---- bodies_of: the chunked build over a real snapshot --------------

    #[test]
    fn bodies_of_builds_each_wanted_project_once() {
        // Two projects, one assigned instruction each: the bodies come
        // out in snapshot order, only for the wanted ids, with the
        // assignment's variant text (§9.2 through the real builder).
        let instruction = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i1".to_owned()),
            title: "Style".to_owned(),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new("v1".to_owned()),
                name: "Main".to_owned(),
                content: "Be brief.".to_owned(),
            }],
        });
        let mut p1 = one_project_snapshot().projects()[0].clone();
        p1.id = ProjectId::new("p1".to_owned());
        let mut p2 = p1.clone();
        p2.id = ProjectId::new("p2".to_owned());
        let assigned = |project: &str| Assignment {
            project_id: ProjectId::new(project.to_owned()),
            instruction_id: ItemId::new("i1".to_owned()),
            target: AssignmentTarget::Variant(VariantId::new("v1".to_owned())),
        };
        let snapshot = BuildSnapshot::new(
            vec![p1, p2],
            vec![instruction],
            vec![assigned("p1"), assigned("p2")],
        )
        .expect("the fixture is a valid snapshot");
        let wanted: HashSet<&str> = ["p2"].into_iter().collect();
        let bodies = bodies_of(&snapshot, &wanted);
        assert_eq!(
            bodies,
            vec![(ProjectId::new("p2".to_owned()), "Be brief.".to_owned())],
            "only the wanted project is built, in snapshot order — the \
             bare instruction's body is its variant text (§9.2: the \
             heading line belongs to assigned headings, and this \
             fixture has none)"
        );
        let empty: HashSet<&str> = HashSet::new();
        assert!(bodies_of(&snapshot, &empty).is_empty());
    }
}
