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
//! run through one pass, [`pass::refresh_pass`]:
//!
//! - **Startup** — the shared session tail (`start_database_session`,
//!   D-186: run by the `setup` hook and, since T-322, by the recovery
//!   commands' path alike) spawns [`spawn_service`]; the service task
//!   resolves the managed state through `SessionState::missing` and
//!   drops the first `Refresh` permit at its start, before the loop's
//!   first `recv` (so the permit cannot race that receive).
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
//!   never a loop. The whole-DIRECTORY deletion — including the
//!   fast-clone shape (`rm -rf <repo> && git clone`, the root back
//!   before any pass runs) — reaches this layer as
//!   [`eunomia_fs::watcher::WatchEvent::DirRemoved`] (T-695),
//!   wherever the backend reports the directory's own removal and —
//!   on Windows, through D-641's translation — whenever the deleted
//!   directory is still gone at the debouncer's flush (the
//!   platform-reach paragraph below scopes both): the
//!   watcher carries the watched-name file paths the dead directory
//!   served, the pump maps them to [`Command::DirRemoved`], and the
//!   service routes them through `by_path`, logs the class-only WARN
//!   line, and runs ONE full `Refresh` — its unconditional
//!   `set_files` re-arms the recreated directory and re-reads the
//!   verdicts. When an affected id is absent from the rebuilt table
//!   (the root was gone at pass time), the same arm schedules the
//!   one delayed follow-up above, coalesced by the same flag, so a
//!   clone that lands shortly after the deletion still heals; a root
//!   back before the pass heals immediately and schedules nothing.
//!   The watched-name event trigger above still fires wherever a
//!   watched-name event meets an unprobing root (a missing `.git`,
//!   a folder replaced by a file, a lost permission). Platform
//!   reach: the directory-level signal exists where the backend
//!   reports the watched directory's own removal (Linux inotify's
//!   `DELETE_SELF`, and the FSEvents backend) — and on Windows by
//!   TRANSLATION since D-641 (the CI 49402372070 fix): the backend
//!   unwatches a deleted directory without emitting an event
//!   (`src/windows.rs:367-374`), so the watcher probes the parent's
//!   existence at flush time and normalizes the children's own
//!   removals into the same `DirRemoved`. Two honest residuals stay
//!   on the D-581 partial-skip/anchor path there (D-635's original
//!   boundary, narrowed by D-641 to these two shapes): a directory
//!   deleted AND recreated inside the debounce window reads alive
//!   at flush time, so its children deliver ordinary watched-name
//!   events (the in-window fast clone); and a deletion whose flush
//!   batch carries NO watched-name removal delivers nothing at all
//!   — the backend's unwatch is silent, and with no child event
//!   there is nothing to probe (the watched file's own removal
//!   flushed in an earlier batch while the parent still lived, or
//!   the names were absent from the directory at deletion).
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
//! The backend's lost-events signal ([`eunomia_fs::watcher::WatchEvent::Backend`], SYS-010)
//! also lands as a `Refresh`: the documented "re-check all target
//! files once" degrade, no crash. Both of the signal's shapes ask for
//! that one full re-check — an event-queue overflow (which inotify
//! delivers as a rescan flag riding an ORDINARY batch, not a stream
//! error: corrected by D-139) and a stream-error batch alike; the
//! pump's mapping (`service::pump_event`) is pinned per variant since T-259.
//! A REFUSED watch (an unwatchable root, the inotify limit) is the
//! other SYS-010 half: not an event but a persistent fact, recorded
//! per full pass as the wanted-but-unwatched set with the refusal
//! class that explains each entry
//! ([`FileWatchState::unwatched_projects`]) — the seam the
//! refused-watch warn line ([`crate::logging::file_watch_refused`], once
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
//! [`verdict::classify_target_file`] is the pure rule, per project:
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
//! the missing-state error (`file_watch_state_missing`, T-765,
//! closing D-662's P3-3 follow-up: the three entry points that
//! resolve `FileWatchState` through `SessionState::missing` without
//! awaiting a caller — the service task start, the availability
//! listener and the after-sync seam — log the D-037 envelope's own
//! code and `os_kind` (`FileWatchStateMissing`) / `os_message`
//! through this dedicated line, whose sentence states that no pass
//! ran and the trigger was skipped; it never carries the
//! pass-failure wording),
//! the pass-failure error (`file_watch_pass_failed`, §10's
//! every-error rule — logged by the service loop for the
//! FIRE-AND-FORGET triggers (startup, the lost-events signal, and the
//! after-sync seam's permit since T-589/D-532) when a pass actually
//! ran and failed); an
//! awaited mutation seam failure's durable half is the caller's own
//! line, so every failure logs exactly once — the callers' degrade warn
//! (`file_watch_mutation_refresh_degraded`, T-278, landed) covers the
//! three awaited classes: the gone service, the pass's §10 failure,
//! and the budget expiry (the D-156 boundary — a pass failure the
//! budget outlives answers the timeout at the caller and is logged
//! nowhere else),
//! the emit warn (`file_watch_emit_failed`, a missed UI update —
//! the at-least-once retry contract), the refused-watch warn
//! (`file_watch_refused`, once per degradation episode over the
//! recorded refusal classes — a converged pass logs nothing, the
//! D-046/D-054 no-line policy), and the directory-removal warn
//! (`file_watch_dir_removed`, one class-only line per
//! [`WatchEvent::DirRemoved`] signal, T-695). The lines fire from the service
//! task, where the tests' thread-local subscriber does not exist
//! (the D-032/D-143 worker-thread boundary): the lines are tested
//! in `logging.rs`, the gate (`pass::refused_warn_counts`) and the
//! recording are unit-tested here, and the one-line call-site
//! forwards are the honest unpinned remainder (the D-146 shape).

mod pass;
mod seam;
mod service;
mod verdict;

pub(crate) use pass::refusal_wire_class;
pub(crate) use seam::{refresh_after_mutation, refresh_after_sync};
pub(crate) use service::{listen_availability, spawn_service};

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri_specta::Event;

use eunomia_fs::watcher::WatchRefusalKind;

use crate::errors::AppError;
use crate::session_state::SessionState;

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
/// waits between a trigger that left an affected root healing to the
/// next full pass (a partial pass that skipped an affected root, or a
/// [`Command::DirRemoved`] full pass whose affected root was
/// unavailable at pass time — T-695) and the ONE fire-and-forget full
/// pass that asks for the re-arm. A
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
    /// `service::schedule_rearm_follow_up` (D-581).
    FilesChanged(Vec<PathBuf>),
    /// One watched directory's own removal ([`WatchEvent::DirRemoved`],
    /// T-695): the watched-name file paths that directory served, the
    /// kernel watch ended with it. The service routes them through
    /// `by_path`, logs the class-only WARN, runs ONE full pass (whose
    /// `set_files` re-arms the directory if it is back), and schedules
    /// the D-581 delayed follow-up when an affected id's root was
    /// unavailable at pass time.
    DirRemoved(Vec<PathBuf>),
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
    /// (`pass::blocking_half` owns both the watcher's path-keyed answer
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
    /// listener (`service::arm_availability_refresh`),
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
    /// [`MUTATION_REFRESH_BUDGET`]; `FileWatchState::with_budget` exists only so
    /// the tests can run a short window (the [`DEBOUNCE`] parameter
    /// precedent, T-280/D-156).
    mutation_budget: Duration,
    /// The re-arm follow-up's delay (D-581/T-607): how long the
    /// service waits between a partial pass that skipped an
    /// affected root and the one fire-and-forget full pass that
    /// asks for the re-arm — a window for a quick
    /// remove-and-recreate to complete so the follow-up probes a
    /// LIVE root (see [`REARM_FOLLOW_UP_DELAY`]). A field only so
    /// the tests can run a short window (the `FileWatchState::with_budget` knob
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

    /// [`FileWatchState::new`] with an explicit mutation-refresh budget — the test
    /// seam for the bounded wait ([`refresh_after_mutation`]):
    /// production constructs through [`FileWatchState::new`] with the recorded
    /// constant, while a harness parks a service that never acks and
    /// wants the expiry in milliseconds, not seconds. Test-only
    /// (every caller lives in a `#[cfg(test)]` module); before the
    /// re-arm knob it was reachable from [`FileWatchState::new`] in production, so
    /// the gate is new with D-581's constructor split.
    #[cfg(test)]
    pub(crate) fn with_budget(
        mutation_budget: Duration,
    ) -> (Self, tauri::async_runtime::Receiver<Command>) {
        Self::with_timings(mutation_budget, REARM_FOLLOW_UP_DELAY)
    }

    /// The one constructor that knows both timing windows, so
    /// [`FileWatchState::new`] and `FileWatchState::with_budget` cannot drift on which knob each
    /// carries (the D-156 knob posture: production keeps the
    /// recorded constants, the tests shrink what their windows
    /// need). Module-private: only this module's own proofs shrink
    /// the re-arm delay (the acceptance test's follow-up window),
    /// while other files' harnesses keep shrinking the budget alone
    /// through `FileWatchState::with_budget`.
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
        let last = SessionState::lock_recovering(&self.last, "FileWatchCache");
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
        SessionState::lock_recovering(&self.unwatched, "FileWatchUnwatched").clone()
    }

    /// Records the unwatched set (full passes only; a partial pass
    /// runs no `set_files`, so its answer would be stale) and returns
    /// the PREVIOUS recording — the episode gate's input: the caller
    /// warns through the facade only when a non-empty answer differs
    /// from it (`pass::refused_warn_counts`). `pub(crate)` because the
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
            &mut *SessionState::lock_recovering(&self.unwatched, "FileWatchUnwatched"),
            unwatched,
        )
    }

    /// Computes the changes `verdicts` carry against the cache,
    /// without recording them: a project is changed when its new
    /// flags differ from the recorded ones — or from [`CLEAN`] when
    /// it was never observed this session. The verdicts keep the
    /// snapshot's `sort_order`, so the diff does too.
    fn diff_against_last(&self, verdicts: &[(String, FileFlags)]) -> Vec<ProjectFileChange> {
        let last = SessionState::lock_recovering(&self.last, "FileWatchCache");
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
        let mut last = SessionState::lock_recovering(&self.last, "FileWatchCache");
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
        service::release_availability_slot(&self.refresh_pending);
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

#[cfg(test)]
mod tests {
    //! The root's pins: the wire name and timing literals, the diff
    //! semantics over the clean baseline, and the unwatched recording.
    //! The per-half suites live with their halves (`verdict.rs`,
    //! `pass.rs`, `service.rs`, `seam.rs`); the mock-runtime halves
    //! live in `ipc_tests.rs`. The small fixtures here are shared:
    //! `pub(super)` so the pass/service suites import them instead
    //! of copying them (D-626).

    use super::*;
    use eunomia_core::project::{ExtraFile, ExtraFilePosition};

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

    // ---- the diff semantics (D-112's shape over the clean baseline) ---

    /// The state without its receiver — the pure half's fixture.
    /// The extras-off option both extra fields default to (shared by
    /// the verdict battery and the pass fixtures, D-626).
    pub(super) fn off() -> ExtraFile {
        ExtraFile {
            enabled: false,
            position: ExtraFilePosition::End,
        }
    }

    pub(super) fn state_only() -> FileWatchState {
        FileWatchState::new().0
    }

    pub(super) fn verdict(id: &str, flags: FileFlags) -> (String, FileFlags) {
        (id.to_owned(), flags)
    }

    pub(super) fn modified() -> FileFlags {
        FileFlags {
            external_changed: true,
            file_deleted: false,
        }
    }

    pub(super) fn deleted() -> FileFlags {
        FileFlags {
            external_changed: false,
            file_deleted: true,
        }
    }

    pub(super) fn change(id: &str, flags: FileFlags) -> ProjectFileChange {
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
}
