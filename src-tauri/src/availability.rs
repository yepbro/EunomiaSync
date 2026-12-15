//! Project-availability tracking (D-09, DB-032, §7.10's
//! `state://project-availability` event; T-079): the service that
//! re-probes every active project's folder and tells the UI what
//! changed since the last probe.
//!
//! D-09/DB-032 fix three check points — startup, window open/focus,
//! and before a sync — and §9.4 phase 1 step 1 is the sync pipeline's
//! own per-project gate. This module owns the first three through one
//! recheck, [`recheck_and_emit`]:
//!
//! - **Startup** — the shared session tail (`start_database_session`,
//!   D-186: run by the `setup` hook and, since T-322, by the recovery
//!   commands' path alike) spawns it as the tail's last step, once
//!   the database is managed and the other state services are armed
//!   (DB-032's "at startup"; a background
//!   task, because four metadata probes per project over possibly
//!   dead drives must not hold the launch — §5.4 SYS-001, NFR-002's
//!   startup budget).
//! - **Window open/focus** — `lib.rs` routes every window event
//!   through [`on_window_event`]; `Focused(true)` is the recheck
//!   trigger, `Focused(false)` and every other event are ignored.
//!   The real "window opened" moment is platform-delivered as a
//!   focus gain (the window cannot be visible without focus), so one
//!   arm covers both DB-032 wordings.
//! - **Before a sync** — the reusable entry is the function itself:
//!   the future sync pipeline (§9.4, T-118) awaits
//!   [`recheck_and_emit`] as its DB-032 checkpoint and then runs its
//!   own phase-1 probes (the pipeline must never trust this cache —
//!   a verdict can go stale between the checkpoint and the write).
//!
//! The probe is `eunomia_fs::paths::check_project_available` (D-084,
//! read-only reuse): four metadata probes — exists, is a directory,
//! listable, has a `.git` entry — with no drive heuristics, so
//! network and removable drives pass exactly like local ones
//! (DB-032's allowance). The probes are blocking file I/O and run on
//! the blocking pool **after** the `Db::run` read (SYS-001, the
//! D-096 ordering: a dead drive delays only this pass, never the one
//! database lock). Since T-606 (D-576) each project's folder is
//! probed on its OWN blocking task under the per-project budget
//! ([`PROBE_BUDGET`]): the tasks all start together (spawned before
//! any is awaited; the diff keeps the rows' order), and a folder
//! whose probe never answers — a hard-mounted share that went away,
//! D-156's motivating case — degrades to [`Verdict::timed_out`]
//! instead of hanging the pass: the project is reported unavailable
//! with the `probe_timed_out` reason, one warn per pass with expired
//! probes records the degrade, and the OTHER projects keep their
//! verdicts and events.
//!
//! **The diff contract (D-09's "event with the list of changes").**
//! The last known verdicts live in the [`AvailabilityState`] managed
//! cache — session memory, deliberately not the database: availability
//! is a fact about the *machine's current filesystem*, meaningless
//! across restarts, so there is nothing honest to persist. A project
//! that has not been probed yet carries the implicit baseline
//! "available": the first check therefore reports only projects found
//! unavailable (T-072's `projects_list` already probes fresh on every
//! read, so an all-healthy startup has nothing to tell the UI), while
//! a later probe that *contradicts* a known verdict — in either
//! direction, unavailable → available included — is a change. The
//! event carries only the changed projects, in `sort_order` (the
//! probe order), and is not emitted at all when the diff is empty:
//! repeated checks with unchanged folders are silent, which is what
//! makes rechecking on every focus cheap and safe
//! (principle: make operations idempotent).
//!
//! **Delivery is at-least-once, not at-most-once.** The new verdicts
//! are recorded only *after* the event was emitted successfully: a
//! failed emit leaves the cache stale on purpose, so the next check
//! point re-detects the same change and re-emits it (a lost UI update
//! is permanent until the folder changes again; a duplicate is a
//! benign no-op for the listener). The price — two overlapping checks
//! can emit the same change twice, since the guarded spawn of the
//! startup/focus path can overlap the sync pipeline's direct await —
//! is accepted for exactly that reason.
//!
//! **The in-flight slot.** [`spawn_recheck`] coalesces focus storms:
//! while one recheck runs, a spawned one returns immediately instead
//! of queueing more probes behind it. The slot is an atomic flag
//! taken by `compare_exchange` and released by the RAII guard's
//! `Drop` — a guard that is `Send` (it owns an `Arc`), so it is held
//! across the task's `.await`s, which is the point: the whole pass,
//! DB read to emit, counts as "in flight" (round-1 review P1-1: the
//! first cut dropped a `std::sync::MutexGuard` at the end of the
//! `if` condition that took it — a `!Send` temporary that cannot
//! cross an `.await` at all, so the slot guarded nothing; the atomic
//! guard makes the lifetime compile-time visible). Nothing ever
//! waits on the slot, and a panic frees it with the unwind (the
//! guard drops) — a crashed recheck cannot silence every later one.
//! Neither can a HUNG one since T-606 (D-576): the guard drops when
//! the pass RETURNS, and the per-project probe budget bounds the
//! pass — the pre-budget slot was documented against a crash only,
//! so a pass parked on one dead mount (a stat that never returns)
//! held it FOREVER: every later focus recheck coalesced into the
//! dead pass, `state://project-availability` went silent for every
//! project, and the watch service lost the availability trigger it
//! re-arms subscriptions on (the audit's 2026-12-10 part-5 P2).
//!
//! **Recovery mode** (no database, the T-024 state) is honest the
//! house way: the recheck takes the [`crate::app_support::managed_db`]
//! error — the `NoDatabase` diagnostic the corrupt recovery state
//! answers with (a typed-refusal session answers its parked envelope
//! instead, D-397) — logs it through the facade, and emits nothing.
//! There are no project columns to mark on the recovery screen, so
//! there is nothing to pretend about.

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime, WindowEvent};
use tauri_specta::Event;

use eunomia_fs::paths::{ProjectUnavailableError, check_project_available};
use eunomia_store::projects::ListScope;

use crate::app_support::{managed_db, projects_store_to_app_error};
use crate::db::join_failure_to_app_error;
use crate::errors::AppError;
use crate::logging;
use crate::session_state::SessionState;

/// The per-project probe budget (T-606, D-576): a POLICY constant in
/// D-575's sense, not a proven bound over every healthy probe. It
/// covers, with orders of headroom, every healthy project's D-084
/// probe — four metadata calls, µs–ms locally, well under a second on
/// a slow-but-alive share — and it deliberately abandons a share that
/// answers a stat slower than the band: for the availability marking
/// that share is D-09's "drive disconnected" world, so the project is
/// reported unavailable rather than the pass parked forever. A false
/// expiry self-heals at the next check point (the diff contract: a
/// mount that answers again is a change) — the cheapest false-degrade
/// in the budget family (D-575's expiry abandoned a healthy write;
/// this one abandons a verdict the next focus re-derives). The pass's
/// wall time is ≈ max over projects, not the sum: every probe task is
/// spawned before any is awaited, so one hung folder delays the
/// others by zero — not even one budget period.
pub(crate) const PROBE_BUDGET: Duration = Duration::from_secs(10);

/// One project's availability as this service speaks about it: the
/// D-084 verdict pair behind the `available`/`unavailable_reason`
/// fields `projects_list` already serves (D-096), single-sourced here
/// so the command layer and this event share the reason vocabulary.
/// The spellings are the wire's own snake_case names of the D-084
/// verdict classes, not stored database cells — plus one spelling the
/// D-084 probe never produces: `probe_timed_out` (T-606, D-576), a
/// fact about the AWAIT rather than the filesystem. [`Verdict::probe`]
/// still answers only the four D-084 classes; the fifth comes from
/// [`Verdict::timed_out`] on a budget's expiry — here in [`probe_one`]
/// (T-606) and, since T-700 (D-610: D-576 reading 3's command
/// boundary closed), in the `projects_list` command's own bounded
/// probe loop, which can therefore report `probe_timed_out` too.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Verdict {
    /// Whether all four D-084 probes passed.
    pub(crate) available: bool,
    /// Why [`Verdict::available`] is `false` (`missing`,
    /// `not_a_directory`, `not_readable`, `no_git_entry` — or
    /// `probe_timed_out`, the budget expiry);
    /// `None` when the folder is available.
    pub(crate) unavailable_reason: Option<String>,
}

/// The budget-expiry reason spelling (D-576 reading 3): the one
/// verdict class about the await, not the filesystem. A named const
/// because the wire's consumers (the store's reason text, the facade
/// line) key off the exact spelling.
const TIMEOUT_REASON: &str = "probe_timed_out";

impl Verdict {
    /// The implicit baseline for a project this session has not probed
    /// yet: available. See the module docs for why the first check
    /// reports only unavailable projects.
    pub(crate) const AVAILABLE: Verdict = Verdict {
        available: true,
        unavailable_reason: None,
    };

    /// Runs the D-084 probe and shapes its verdict. Read-only; the
    /// blocking-pool placement is the caller's (this service probes on
    /// the pool after its transaction, the D-096 ordering).
    pub(crate) fn probe(root: &Path) -> Verdict {
        match check_project_available(root) {
            Ok(()) => Verdict::AVAILABLE,
            Err(error) => Verdict {
                available: false,
                unavailable_reason: Some(
                    match error {
                        ProjectUnavailableError::Missing { .. } => "missing",
                        ProjectUnavailableError::NotADirectory => "not_a_directory",
                        ProjectUnavailableError::NotReadable { .. } => "not_readable",
                        ProjectUnavailableError::NoGitEntry => "no_git_entry",
                    }
                    .to_owned(),
                ),
            },
        }
    }

    /// The budget-expiry verdict (T-606, D-576): unavailable with the
    /// timeout reason — a fact about the await, never produced by the
    /// D-084 probe itself. Constructed on a budget's expiry in
    /// [`probe_one`] (T-606) and, since T-700 (D-610: D-576 reading
    /// 3's command boundary closed), in the `projects_list` command's
    /// own bounded probe loop. The service's verdict is recorded in
    /// the cache like any verdict: the diff contract applies verbatim
    /// (a still-timed-out recheck is silent, a mount that answers
    /// again is a change); the command's is served in the response.
    pub(crate) fn timed_out() -> Verdict {
        Verdict {
            available: false,
            unavailable_reason: Some(TIMEOUT_REASON.to_owned()),
        }
    }
}

/// One entry of the `state://project-availability` diff (§7.10): the
/// project a change is about, addressed the way every project action
/// addresses it (its row id), plus the verdict that now holds. The
/// display name is deliberately absent — the UI already holds it
/// keyed by id from `projects_list`, and a copy here could only
/// drift.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectAvailabilityChange {
    /// The project row id (UUIDv7 TEXT, DB-002) whose availability
    /// changed since the previous check.
    pub(crate) project_id: String,
    /// The verdict that now holds for the folder.
    pub(crate) available: bool,
    /// Why [`ProjectAvailabilityChange::available`] is `false`, in the
    /// D-084 reason spellings (`missing`, `not_a_directory`,
    /// `not_readable`, `no_git_entry`) — plus `probe_timed_out`, the
    /// per-project probe budget's expiry verdict (T-606, D-576: a
    /// folder whose probe never answered, the dead-mount world);
    /// `None` when the folder is (again) available.
    pub(crate) unavailable_reason: Option<String>,
}

/// The `state://project-availability` event payload (§7.10): only the
/// projects whose verdict changed since the previous check, in probe
/// order (`sort_order`). Never emitted with an empty `changes`.
///
/// The event name is the spec's literal wire name (it is what the
/// frontend listens for), pinned by the manual
/// [`tauri_specta::Event`] implementation below — the crate's derive
/// macro would build the name from the struct's identifier and cannot
/// produce the `state://` prefix, and the `derive` cargo feature that
/// ships it is not enabled (the workspace pins
/// `tauri-specta = "=2.0.0-rc.29"` with `typescript` only).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct ProjectAvailabilityEvent {
    /// The changed projects; empty diffs are not emitted (see the
    /// module docs' diff contract).
    pub(crate) changes: Vec<ProjectAvailabilityChange>,
}

impl Event for ProjectAvailabilityEvent {
    /// The §7.10 wire name, verbatim. Tauri permits exactly the
    /// characters it contains (alphanumeric, `-`, `/`, `:`, `_`).
    const NAME: &'static str = "state://project-availability";
}

/// The in-flight coalescing flag behind [`spawn_recheck`]: `false` —
/// no spawned recheck is running, `true` — one is (from its slot-take
/// to its finish, DB read to emit). Taken by
/// [`RecheckSlot::try_take`]'s `compare_exchange`, released by the
/// returned guard's `Drop`.
///
/// `pub(crate)` in the `AvailabilityState` (the `running` field): the
/// IPC tests hold a pass "in flight" from outside through it (the
/// `projects_store_to_app_error` seam pattern — two real spawns
/// racing for the slot cannot be made deterministic).
pub(crate) struct RecheckSlot {
    running: AtomicBool,
}

impl RecheckSlot {
    /// The free slot a fresh launch starts from.
    pub(crate) fn new() -> Self {
        Self {
            running: AtomicBool::new(false),
        }
    }

    /// Takes the slot if no spawned recheck is running, returning the
    /// guard that holds it until dropped; `None` — a recheck is in
    /// flight, and the caller coalesces into it. The atomicity of the
    /// `compare_exchange` IS the mutual exclusion (the orderings are
    /// the conservative Acquire/Release pair around the flag; the
    /// pass's own data — the cache, the wire — is guarded by its own
    /// synchronization).
    pub(crate) fn try_take(self: &Arc<Self>) -> Option<RecheckSlotGuard> {
        self.running
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| RecheckSlotGuard {
                slot: Arc::clone(self),
            })
    }

    /// Whether a spawned recheck currently holds the slot — the
    /// observable the tests poll for a pass that has started but not
    /// finished (a pass mid-`Db::run` cannot be awaited without also
    /// driving it to completion). Test-only by design: production
    /// never asks, it only takes.
    #[cfg(test)]
    pub(crate) fn is_taken(&self) -> bool {
        self.running.load(Ordering::Acquire)
    }
}

/// The in-flight guard: holds [`RecheckSlot`] for its owner's
/// lifetime — across `.await`s included (`Send` by construction: it
/// owns an `Arc`), and freed by `Drop` even on a panic (the unwind
/// drops it), so a crashed recheck cannot leave the slot stuck taken
/// — and since T-606 neither can a HUNG one: the pass under it is
/// bounded by the per-project probe budget, so the guard's `Drop`
/// lands within about one budget of the spawn even when a folder
/// never answers.
pub(crate) struct RecheckSlotGuard {
    slot: Arc<RecheckSlot>,
}

impl Drop for RecheckSlotGuard {
    fn drop(&mut self) {
        self.slot.running.store(false, Ordering::Release);
    }
}

/// The session cache behind the diff (module docs): the last verdict
/// this session recorded per active project id, plus the in-flight
/// slot that coalesces overlapping spawned rechecks and the probe
/// budget the pass runs under.
///
/// Managed once in the `setup` hook before anything that could fail
/// (the [`crate::session_paths::SessionPaths`] shape): window events
/// cannot arrive before the event loop starts, and the startup
/// recheck is spawned after the database, so the state exists in
/// every mode — recovery included, where the recheck answers the
/// honest `NoDatabase` error instead of panicking on a lookup.
pub(crate) struct AvailabilityState {
    /// Last known verdict per active project id. Absent ≡ the
    /// [`Verdict::AVAILABLE`] baseline; entries for ids that left the
    /// active list (archived, removed) are pruned on every check.
    last: Mutex<HashMap<String, Verdict>>,
    /// The recheck coalescing slot ([`spawn_recheck`]); `Arc` so the
    /// spawned task's guard owns a share for the task's lifetime.
    pub(crate) running: Arc<RecheckSlot>,
    /// The per-project probe budget ([`PROBE_BUDGET`], D-576): a
    /// plain field on the managed state — the D-156 `with_budget` knob
    /// shape, because the recheck takes no parameters, so the
    /// injection point must be reachable from the app. Production is
    /// the constant; the tests inject a short window so the expiry
    /// arm is reachable without ten real seconds.
    probe_budget: Duration,
    /// One registered probe per project id (T-606, the round-1 review
    /// P1-1's fix): the flag is flipped by the probe's blocking
    /// closure when it finishes — by return or unwind, `ProbeDone`'s
    /// `Drop`. An entry whose flag is still false is a probe an
    /// earlier pass left DETACHED (a dead mount's stat that never
    /// returned): the next pass must not spawn a second blocking
    /// thread for the same project — tokio's blocking pool (which
    /// `Db::run` shares) has a hard cap and a parked thread never
    /// returns to it, so one-per-check-point accumulation would
    /// eventually wedge the whole blocking spine and re-create the
    /// slot-held-forever silence this task closes. The refusal in
    /// [`Self::begin_probe`] bounds the detached threads by the
    /// PROJECT COUNT instead.
    parked_probes: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl AvailabilityState {
    /// The empty session state a fresh launch starts from: the
    /// production probe budget.
    pub(crate) fn new() -> Self {
        Self::with_probe_budget(PROBE_BUDGET)
    }

    /// The budget knob: `new()` delegates with [`PROBE_BUDGET`], the
    /// tests pass a shorter window (the constructor is not test-only
    /// code, so no cfg marker — the D-156 shape).
    pub(crate) fn with_probe_budget(probe_budget: Duration) -> Self {
        Self {
            last: Mutex::new(HashMap::new()),
            running: Arc::new(RecheckSlot::new()),
            probe_budget,
            parked_probes: Mutex::new(HashMap::new()),
        }
    }

    /// Registers this pass's probe of `id`, or refuses it (the
    /// round-1 review P1-1's fix): `Some(finished)` — no unfinished
    /// probe of this project exists, a fresh one is registered and
    /// the flag flips when its blocking closure finishes; `None` — a
    /// probe this session already detached for this project is still
    /// parked, so the pass carries [`Verdict::timed_out`] for it
    /// instead of parking a second blocking thread. The refusal is
    /// what bounds the detached threads by the project count, not the
    /// check-point count (the field's doc above).
    ///
    /// Overlapping passes (the module docs' at-least-once world)
    /// cannot double-register: a new flag replaces an old one only
    /// when the old reads finished, and the only setter is the old
    /// closure's own `Drop` — so a still-running probe's marker is
    /// never replaced, and the replaced flag's already-set value is
    /// simply discarded. A refusal only ever defers.
    fn begin_probe(&self, id: &str) -> Option<Arc<AtomicBool>> {
        let mut parked =
            SessionState::lock_recovering(&self.parked_probes, "AvailabilityParkedProbes");
        if parked
            .get(id)
            .is_some_and(|finished| !finished.load(Ordering::Acquire))
        {
            return None;
        }
        let finished = Arc::new(AtomicBool::new(false));
        parked.insert(id.to_owned(), Arc::clone(&finished));
        Some(finished)
    }

    /// Whether the project's probe from an earlier pass is still
    /// unfinished (its closure has neither returned nor unwound).
    /// Test-only by design, the `RecheckSlot::is_taken` precedent:
    /// production asks the same question through [`Self::begin_probe`]
    /// and acts on it; the ipc battery polls this for the marker's
    /// recovery rendezvous (a released park must be observed finished
    /// before the next pass re-probes).
    #[cfg(test)]
    pub(crate) fn probe_unfinished(&self, id: &str) -> bool {
        self.parked_probes
            .lock()
            .expect("the parked-probe registry is locked only inside short synchronous sections")
            .get(id)
            .is_some_and(|finished| !finished.load(Ordering::Acquire))
    }

    /// Computes the changes `probes` carry against the cache, without
    /// recording them: a project is changed when its new verdict
    /// differs from the recorded one — or from the implicit
    /// [`Verdict::AVAILABLE`] baseline when it was never probed this
    /// session. Read-only against the cache (the write half is
    /// [`Self::record`], called after a successful emit; the module
    /// docs explain the at-least-once ordering).
    fn diff_against_last(&self, probes: &[(String, Verdict)]) -> Vec<ProjectAvailabilityChange> {
        let last = SessionState::lock_recovering(&self.last, "AvailabilityCache");
        probes
            .iter()
            .filter_map(|(id, verdict)| {
                let prior = last.get(id).unwrap_or(&Verdict::AVAILABLE);
                if prior == verdict {
                    None
                } else {
                    Some(ProjectAvailabilityChange {
                        project_id: id.clone(),
                        available: verdict.available,
                        unavailable_reason: verdict.unavailable_reason.clone(),
                    })
                }
            })
            .collect()
    }

    /// Records the probe verdicts and prunes the ids that are no
    /// longer active — the cache ends up exactly the probed world,
    /// whatever it held before. Pruning emits nothing: a project that
    /// left the active list has no column to mark anymore (archiving
    /// already re-renders the matrix), and a stale cache entry for it
    /// would only resurface as a phantom change if the project is
    /// restored later.
    fn record(&self, probes: &[(String, Verdict)]) {
        let mut last = SessionState::lock_recovering(&self.last, "AvailabilityCache");
        let live: HashSet<&str> = probes.iter().map(|(id, _)| id.as_str()).collect();
        last.retain(|id, _| live.contains(id.as_str()));
        for (id, verdict) in probes {
            last.insert(id.clone(), verdict.clone());
        }
    }
}

/// The DB-032 recheck every check point shares: read the active
/// projects (ALG-001's order — the probe order the event's diff
/// keeps), probe each folder on its own blocking task on the pool
/// (D-084, SYS-001, after the transaction — the D-096 ordering, each
/// project under its budget since T-606, D-576), diff against the
/// session cache, and emit `state://project-availability` when the
/// diff is non-empty.
///
/// The returned changes are exactly what the event carried (empty —
/// nothing was emitted): the future sync pipeline (§9.4, T-118)
/// awaits this as its DB-032 "before a sync" checkpoint and may log
/// or branch on the diff; its phase-1 per-project probes stay its own
/// gate. Failures propagate in the §7.10 `AppError` shape — the
/// honest `NoDatabase` answer in recovery mode, the classified store
/// errors otherwise — and emit nothing: a read that could not see the
/// project list has no diff worth claiming. An expired probe budget
/// is NOT a failure: the project's verdict is the timeout verdict and
/// the pass proceeds (one warn per pass with expired probes records
/// the degrade; a pass that only CARRIES earlier expiries — parked
/// probes skipped, not re-awakened — logs nothing new).
pub(crate) async fn recheck_and_emit<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Vec<ProjectAvailabilityChange>, AppError> {
    let database = managed_db(app)?;
    let rows = database
        .run(move |transaction| {
            eunomia_store::projects::list(transaction, ListScope::Active)
                .map_err(projects_store_to_app_error)
        })
        .await?;
    // The probes (D-084) are blocking file I/O over live folders, so
    // they run on the blocking pool, after the transaction — the
    // D-096 ordering: a dead drive delays only this pass, never the
    // one database lock. Each project's folder runs on its OWN
    // blocking task under the per-project budget (T-606, D-576):
    // every task is spawned before any is awaited, so the probes run
    // concurrently and the results keep the rows' `sort_order` — one
    // hung folder delays nobody else's verdict, and the pass's wall
    // time is ≈ the slowest probe, not the sum. A project whose probe
    // an earlier pass left parked is carried, not re-probed (the
    // round-1 P1-1 dedup): its verdict is the timeout verdict, the
    // same one the cache recorded, so the diff stays silent for it.
    let budget = app.state::<AvailabilityState>().probe_budget;
    let launches = {
        let state = app.state::<AvailabilityState>();
        let mut launches = Vec::with_capacity(rows.len());
        for project in rows {
            match state.begin_probe(&project.id) {
                Some(finished) => launches.push(ProbeLaunch::Task(tauri::async_runtime::spawn(
                    probe_one(project.id, project.path, budget, finished),
                ))),
                None => launches.push(ProbeLaunch::Carried((project.id, Verdict::timed_out()))),
            }
        }
        // The managed-state guard ends here, before the join loop's
        // awaits: every lock section it spans is synchronous (rule 7).
        launches
    };
    let mut probes = Vec::with_capacity(launches.len());
    let mut timed_out = 0_usize;
    for launch in launches {
        let pair = match launch {
            ProbeLaunch::Task(task) => {
                // Two joins to unwrap: this task's own (a panic in the
                // probe wrapper fails the pass) and the blocking
                // probe's (the pre-T-606 panic semantics, preserved:
                // the pass fails, the fire-and-forget callers log it
                // through `availability_check_failed`, and the slot
                // frees with the unwind).
                let outcome = task
                    .await
                    .map_err(join_failure_to_app_error)?
                    .map_err(join_failure_to_app_error)?;
                timed_out += usize::from(outcome.timed_out);
                (outcome.id, outcome.verdict)
            }
            // Not an expiry: the verdict is carried from the
            // still-parked probe, so it counts toward no warn line
            // (the count states what this pass's budgets saw).
            ProbeLaunch::Carried(pair) => pair,
        };
        probes.push(pair);
    }
    if timed_out > 0 {
        // One line per pass with expired probes (the pass is the
        // episode): the expired count and the budget are numbers —
        // class-only, rule 8.
        logging::availability_probe_timed_out(timed_out, budget);
    }

    let state = app.state::<AvailabilityState>();
    let changes = state.diff_against_last(&probes);
    if !changes.is_empty() {
        let event = ProjectAvailabilityEvent {
            changes: changes.clone(),
        };
        if let Err(error) = event.emit(app) {
            // Deliberately NOT recording the probes: the cache stays
            // stale so the next check point re-detects and re-emits
            // this diff (the module docs' at-least-once contract). The
            // recheck itself succeeded — the failure is the UI
            // plumbing's, so the changes still go back to the caller.
            logging::availability_emit_failed(&error);
            return Ok(changes);
        }
    }
    state.record(&probes);
    Ok(changes)
}

/// Spawns [`recheck_and_emit`] as a fire-and-forget task behind the
/// in-flight slot — the startup and window-focus shape. The slot is
/// taken inside the task and held by its RAII guard for the whole
/// pass, DB read to emit: a recheck already running makes the new
/// task return immediately (focus storms coalesce into the running
/// probe pass; the next focus rechecks again — a skipped run never
/// loses a verdict change for longer than one check point). The
/// guard frees the slot when the task ends, panics — or, since
/// T-606, merely has a probe hang: the pass is bounded by the
/// per-project budget, so even a dead-mount pass RETURNS within
/// about one budget and drops the guard.
///
/// Failures are logged through the facade, never propagated: the
/// callers (the shared session tail, the window-event route) have no
/// one to return them to, and a failed availability pass must not
/// disturb the launch or the window it was triggered by.
///
/// The returned join handle lets the IPC tests await the pass
/// deterministically; production callers drop it (the task runs on —
/// tauri's handle detaches on drop, like tokio's).
pub(crate) fn spawn_recheck<R: Runtime>(app: AppHandle<R>) -> tauri::async_runtime::JoinHandle<()> {
    let slot = app.state::<AvailabilityState>().running.clone();
    tauri::async_runtime::spawn(async move {
        // The guard is held for the task's whole lifetime — across
        // every `.await` below (a `Send` RAII guard over the atomic,
        // NOT a `std::sync::MutexGuard`: that is `!Send`, cannot cross
        // an `.await`, and one taken in an `if` condition is dropped
        // at the condition's end — the round-1 review P1-1 regression
        // this shape exists to make impossible). `None` IS the
        // coalescing: a recheck is in flight, and this task returns.
        let Some(_recheck_slot) = slot.try_take() else {
            return;
        };
        if let Err(error) = recheck_and_emit(&app).await {
            logging::availability_check_failed(&error);
        }
    })
}

/// The [`WindowEventReaction::Recheck`] variant's payload: the
/// spawned pass's join handle under `cfg(test)` — the IPC tests'
/// deterministic await seam (see [`spawn_recheck`]) — and the unit
/// type in production, so the production enum carries no test
/// plumbing (the part-5 audit's minor note; D-551 reading 5).
/// Production never reads the value: the task runs detached (tauri's
/// handle detaches on drop, tokio's semantics).
#[cfg(test)]
type RecheckPass = tauri::async_runtime::JoinHandle<()>;
#[cfg(not(test))]
type RecheckPass = ();

/// What [`on_window_event`] did with a window event — the observable
/// seam for the trigger rule (the mock runtime delivers no real focus
/// events, exactly like the single-instance handler's outcome: the
/// reaction value plus the emitted event are what the tests pin).
#[derive(Debug)]
pub(crate) enum WindowEventReaction {
    /// The event was the recheck trigger (`Focused(true)`); carries
    /// the spawned pass's join handle under `cfg(test)` (see
    /// [`spawn_recheck`]) — the unit type in production.
    Recheck(RecheckPass),
    /// The event does not recheck (anything but a focus gain — losing
    /// focus, resizes, theme changes, close requests, …).
    Ignored,
}

/// One project's probe outcome for the pass: the id–verdict pair the
/// cache consumes, and whether the pair is the budget's expiry
/// verdict — the pass logs the count once (the pass is the episode,
/// D-576 reading 5); downstream the pair is an ordinary verdict.
struct ProbeOutcome {
    id: String,
    verdict: Verdict,
    timed_out: bool,
}

/// One row's launch decision from [`AvailabilityState::begin_probe`]:
/// the spawned bounded probe, or the carried timeout verdict of a
/// project whose earlier probe is still parked. Kept in row order so
/// the collected `probes` preserve `sort_order` (ALG-001) whichever
/// arm a row took.
enum ProbeLaunch {
    Task(tauri::async_runtime::JoinHandle<Result<ProbeOutcome, tauri::Error>>),
    Carried((String, Verdict)),
}

/// The probe closure's completion flag, flipped by `Drop` — the
/// normal return AND a panic's unwind included (the
/// [`RecheckSlotGuard`] shape): the marker
/// [`AvailabilityState::begin_probe`] consults must clear exactly
/// when the closure dies, whichever way it dies, or a dead probe
/// would leave its project marked "still parked" forever.
struct ProbeDone(Arc<AtomicBool>);

impl Drop for ProbeDone {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

/// Probes one project's folder on its own blocking task under the
/// per-project budget (T-606, D-576): the D-084 probe is a
/// `spawn_blocking` closure — the blocking-pool placement the D-096
/// ordering demands — and the whole spawn-and-join region runs under
/// the budget (the D-156/D-575 whole-region argument: a blocking pool
/// slow to START the probe degrades at the same budget a parked one
/// does).
///
/// On expiry the verdict is [`Verdict::timed_out`] and the parked
/// blocking task is NOT cancelled: `spawn_blocking` has no cancel
/// seam, the dropped handle detaches the thread, and it is released
/// by the process exit — D-575's F7 note, applying verbatim (a future
/// graceful-shutdown change must revisit both arms). The detached
/// threads are bounded by the PROJECT COUNT, not the check-point
/// count: `begin_probe` refuses a second probe while the project's
/// earlier one is still parked (the round-1 review P1-1's fix — one
/// per check point would eventually exhaust tokio's blocking pool,
/// which `Db::run` shares, and re-create the very silence this task
/// closes). A probe that PANICS still fails the pass (the join error
/// propagates): the pre-T-606 semantics, preserved — and its
/// `ProbeDone` unwind clears the marker, so later passes probe again.
async fn probe_one(
    id: String,
    path: String,
    budget: Duration,
    finished: Arc<AtomicBool>,
) -> Result<ProbeOutcome, tauri::Error> {
    let joined = tauri::async_runtime::spawn_blocking(move || {
        // The completion flag's RAII half (see `ProbeDone`): dropped
        // when this closure returns or unwinds.
        let _finished = ProbeDone(Arc::clone(&finished));
        // The tests' hung-mount harness (a portable stuck stat is not
        // constructible — D-156/D-575's honest boundary): a probe of
        // a registered path parks BEFORE the real D-084 calls, the
        // exact shape of a stat on a dead hard mount. Compiled only
        // under `cfg(test)` (the `on_window_event` cfg-branch
        // precedent); production builds see none of it.
        #[cfg(test)]
        probe_park::hold_if_parked(Path::new(&path));
        Verdict::probe(Path::new(&path))
    });
    match tokio::time::timeout(budget, joined).await {
        Ok(joined) => Ok(ProbeOutcome {
            id,
            verdict: joined?,
            timed_out: false,
        }),
        Err(_elapsed) => Ok(ProbeOutcome {
            id,
            verdict: Verdict::timed_out(),
            timed_out: true,
        }),
    }
}

/// The hung-mount harness for this module's tests (T-606): a portable
/// stuck mount is not constructible, so a test registers the path
/// whose probe must park — [`hold_if_parked`] (called from the
/// blocking closure above) blocks exactly the way a stat on a dead
/// hard mount does: it does not return until the test drops its
/// [`ParkGuard`] at teardown, which wakes every waiter so no thread
/// stays parked past the test. Keyed by path, so parallel tests park
/// their own projects without interference. `#[cfg(test)]` all the
/// way down: production builds compile none of it.
#[cfg(test)]
pub(crate) mod probe_park {
    use std::{
        path::{Path, PathBuf},
        sync::{Arc, Condvar, Mutex},
    };

    /// One parked path: the release flag the waiters poll and the
    /// condvar they block on (the flag's guard lives across the whole
    /// wait — rule 7).
    struct Slot {
        released: Mutex<bool>,
        woken: Condvar,
    }

    /// The live parks: a `Vec` of (path, slot) pairs (`HashSet::new`
    /// is not const), one entry per [`park`] call.
    static SLOTS: Mutex<Vec<(PathBuf, Arc<Slot>)>> = Mutex::new(Vec::new());

    /// The lock-failure spelling shared by every registry/section
    /// lock in this harness (the module's own house phrasing).
    const LOCK_EXPECT: &str =
        "the probe-park registry is locked only inside short synchronous sections";

    /// Registers `path` as hung: every probe of that path parks until
    /// the returned guard drops.
    pub(crate) fn park(path: PathBuf) -> ParkGuard {
        let slot = Arc::new(Slot {
            released: Mutex::new(false),
            woken: Condvar::new(),
        });
        SLOTS
            .lock()
            .expect(LOCK_EXPECT)
            .push((path, Arc::clone(&slot)));
        ParkGuard { slot }
    }

    /// The blocking closure's half: parks while `path` is registered.
    /// The registry lock is NOT held across the wait — only the
    /// slot's own flag guard is, across the whole condvar wait.
    pub(crate) fn hold_if_parked(path: &Path) {
        let slot = SLOTS
            .lock()
            .expect(LOCK_EXPECT)
            .iter()
            .find(|(parked, _)| parked.as_path() == path)
            .map(|(_, slot)| Arc::clone(slot));
        let Some(slot) = slot else {
            return;
        };
        let mut released = slot
            .released
            .lock()
            .expect("the probe-park slot is locked only by its guard and its waiters");
        while !*released {
            released = slot
                .woken
                .wait(released)
                .expect("the probe-park slot is locked only by its guard and its waiters");
        }
    }

    /// The test-side registration guard: dropping it releases every
    /// waiter of the parked path and forgets the park (later probes
    /// of the path run for real).
    pub(crate) struct ParkGuard {
        slot: Arc<Slot>,
    }

    impl Drop for ParkGuard {
        fn drop(&mut self) {
            *self
                .slot
                .released
                .lock()
                .expect("the probe-park slot is locked only by its guard and its waiters") = true;
            self.slot.woken.notify_all();
            // Forget the park after the wake: later probes of the
            // path run for real, and a concurrent `hold_if_parked`
            // that already holds the slot leaves through the released
            // flag either way.
            SLOTS
                .lock()
                .expect(LOCK_EXPECT)
                .retain(|(_, parked)| !Arc::ptr_eq(parked, &self.slot));
        }
    }
}

/// The DB-032 window trigger: route one window event to the recheck
/// decision. Only `Focused(true)` rechecks — the window being visible
/// to the user is the moment a stale marking misleads, and "the
/// window opens" arrives as its first focus gain. Any window of this
/// app qualifies, not just `main`: every window renders project
/// state (future UI-002 windows included), and the in-flight slot
/// already makes the extra passes harmless. The spawning is
/// fire-and-forget — the event loop's thread must not wait on probes
/// (SYS-001).
pub(crate) fn on_window_event<R: Runtime>(
    app: &AppHandle<R>,
    event: &WindowEvent,
) -> WindowEventReaction {
    match event {
        WindowEvent::Focused(true) => {
            let pass = spawn_recheck(app.clone());
            #[cfg(test)]
            let reaction = WindowEventReaction::Recheck(pass);
            #[cfg(not(test))]
            let reaction = {
                // Production never reads the handle: the task runs
                // detached (the handle detaches on drop, tokio's
                // semantics) — dropped here, at the spawn's own site.
                drop(pass);
                WindowEventReaction::Recheck(())
            };
            reaction
        }
        _ => WindowEventReaction::Ignored,
    }
}

#[cfg(test)]
mod tests {
    //! The pure halves of the service (the diff semantics and the
    //! cache's lifecycle rules) — behavior tests over the state's own
    //! interface. The mock-runtime halves (the event round trip, the
    //! triggers, the criterion move-folder scenario) live in
    //! `ipc_tests.rs`, which already owns the mock app harness.

    use super::*;

    /// A probe pair with an owned id, the shape `recheck_and_emit`
    /// hands the cache.
    fn probe(id: &str, verdict: Verdict) -> (String, Verdict) {
        (id.to_owned(), verdict)
    }

    #[test]
    fn the_event_name_is_the_spec_literal() {
        // The wire name is the frontend's whole contract: every
        // round-trip test reads the same constant on both sides, so a
        // typo in it would stay green — pinned here against the §7.10
        // literal (tauri permits exactly its characters).
        assert_eq!(
            ProjectAvailabilityEvent::NAME,
            "state://project-availability"
        );
    }

    #[test]
    fn the_in_flight_slot_is_taken_once_and_freed_by_the_guard() {
        // The slot mechanism the round-1 review P1-1 made load-bearing:
        // exactly one taker while the guard lives, and the flag back to
        // free the moment it drops — including the panic path (the
        // unwind runs `Drop`, asserted here through a scoped drop
        // rather than an actual panic).
        let slot = Arc::new(RecheckSlot::new());
        assert!(!slot.is_taken(), "a fresh slot is free");

        let guard = slot.try_take().expect("a free slot must be takeable");
        assert!(slot.is_taken(), "the slot is taken while the guard lives");
        assert!(
            slot.try_take().is_none(),
            "a second taker is coalesced while the guard lives"
        );

        drop(guard);
        assert!(
            !slot.is_taken(),
            "dropping the guard frees the slot (the panic path drops it the same way)"
        );
        assert!(
            slot.try_take().is_some(),
            "the freed slot is takeable again"
        );
    }

    #[test]
    fn the_probe_budget_is_the_recorded_ten_seconds() {
        // D-576 reading 2: the POLICY constant, not a config key —
        // pinned as the literal so a silent value change reddens here
        // (the `MUTATION_REFRESH_BUDGET` literal-pin precedent). The
        // derivation lives in the constant's doc; the pin only keeps
        // the value and the doc from drifting apart.
        assert_eq!(PROBE_BUDGET, Duration::from_secs(10));
    }

    #[test]
    fn new_delegates_the_production_budget_and_the_knob_overrides_it() {
        // The D-156 knob shape: `new()` is the production constant
        // (every real launch), `with_probe_budget` is the tests'
        // short window — pinned so a wiring mistake (a swapped or
        // hard-coded default) cannot hide behind the constructor.
        assert_eq!(
            AvailabilityState::new().probe_budget,
            PROBE_BUDGET,
            "`new()` must launch with the production budget"
        );
        let short = Duration::from_millis(150);
        assert_eq!(
            AvailabilityState::with_probe_budget(short).probe_budget,
            short,
            "the knob must carry exactly the budget it was given"
        );
    }

    #[test]
    fn the_timeout_verdict_is_unavailable_with_its_own_reason() {
        // D-576 reading 3: the expiry's own spelling — the FIFTH
        // reason class, a fact about the await, not the filesystem:
        // `Verdict::probe` still answers only D-084's four (missing,
        // not_a_directory, not_readable, no_git_entry — the distinct
        // classes the exact literal below cannot collide with). Pinned
        // as the exact literal because the wire's consumers (the
        // store's reason text, the facade line) key off the spelling.
        let verdict = Verdict::timed_out();
        assert!(
            !verdict.available,
            "an expired probe marks the project unavailable"
        );
        assert_eq!(
            verdict.unavailable_reason.as_deref(),
            Some("probe_timed_out"),
            "the expiry's own reason spelling"
        );
    }

    /// The verdict of a folder that failed the D-084 probe, in one of
    /// the wire spellings.
    fn unavailable(reason: &str) -> Verdict {
        Verdict {
            available: false,
            unavailable_reason: Some(reason.to_owned()),
        }
    }

    #[test]
    fn a_first_probe_of_an_available_project_is_no_change() {
        // The baseline rule: an unprobed project counts as available,
        // so a healthy first check has nothing to report — an
        // all-healthy startup emits nothing.
        let state = AvailabilityState::new();
        let changes = state.diff_against_last(&[probe("p1", Verdict::AVAILABLE)]);
        assert_eq!(changes, Vec::new());
    }

    #[test]
    fn a_first_probe_of_an_unavailable_project_is_a_change() {
        // The other half of the baseline: D-09's marking exists for
        // unavailable projects, so the very first check must report
        // one found missing (id + the verdict, nothing else).
        let state = AvailabilityState::new();
        let changes = state.diff_against_last(&[probe("p1", unavailable("missing"))]);
        assert_eq!(
            changes,
            vec![ProjectAvailabilityChange {
                project_id: "p1".to_owned(),
                available: false,
                unavailable_reason: Some("missing".to_owned()),
            }]
        );
    }

    #[test]
    fn a_changed_verdict_is_reported_in_both_directions() {
        // available → unavailable (the moved-folder case) and back
        // (the folder returned) are both changes: the marking has to
        // be set AND cleared.
        let state = AvailabilityState::new();
        state.record(&[probe("p1", Verdict::AVAILABLE)]);
        assert_eq!(
            state.diff_against_last(&[probe("p1", unavailable("missing"))]),
            vec![ProjectAvailabilityChange {
                project_id: "p1".to_owned(),
                available: false,
                unavailable_reason: Some("missing".to_owned()),
            }]
        );
        // The recovery direction, against a RECORDED unavailable
        // verdict: available again, with the reason gone.
        state.record(&[probe("p1", unavailable("missing"))]);
        assert_eq!(
            state.diff_against_last(&[probe("p1", Verdict::AVAILABLE)]),
            vec![ProjectAvailabilityChange {
                project_id: "p1".to_owned(),
                available: true,
                unavailable_reason: None,
            }]
        );
    }

    #[test]
    fn an_unchanged_verdict_is_not_a_change_even_unavailable() {
        // Idempotence, both halves: a still-available project is no
        // news, and a project that STAYS unavailable is no news
        // either — repeated focus checks emit nothing.
        let state = AvailabilityState::new();
        state.record(&[probe("p1", unavailable("missing"))]);
        assert_eq!(
            state.diff_against_last(&[probe("p1", unavailable("missing"))]),
            Vec::new()
        );
        assert_eq!(
            state.diff_against_last(&[probe("p2", Verdict::AVAILABLE)]),
            Vec::new()
        );
    }

    #[test]
    fn a_reason_flip_between_two_unavailable_verdicts_is_a_change() {
        // `missing` → `not_readable` is a different verdict pair: the
        // UI's text half (D-09's reason) must follow the new class.
        let state = AvailabilityState::new();
        state.record(&[probe("p1", unavailable("missing"))]);
        assert_eq!(
            state.diff_against_last(&[probe("p1", unavailable("not_readable"))]),
            vec![ProjectAvailabilityChange {
                project_id: "p1".to_owned(),
                available: false,
                unavailable_reason: Some("not_readable".to_owned()),
            }]
        );
    }

    #[test]
    fn recording_prunes_ids_that_left_the_active_list() {
        // The prune rule: an archived/removed project's cache entry
        // disappears with the next check. Observable through the
        // diff: restoring the id later must look like a FIRST probe
        // (baseline available), not like a recovery from a verdict
        // the active list no longer holds.
        let state = AvailabilityState::new();
        state.record(&[
            probe("p1", unavailable("missing")),
            probe("p2", Verdict::AVAILABLE),
        ]);
        state.record(&[probe("p2", Verdict::AVAILABLE)]); // p1 gone
        // p1 returns, still missing: first-probe semantics — one
        // change, exactly as at startup.
        assert_eq!(
            state.diff_against_last(&[
                probe("p1", unavailable("missing")),
                probe("p2", Verdict::AVAILABLE)
            ]),
            vec![ProjectAvailabilityChange {
                project_id: "p1".to_owned(),
                available: false,
                unavailable_reason: Some("missing".to_owned()),
            }]
        );
    }

    #[test]
    fn the_changes_keep_the_probe_order() {
        // The event's diff is in `sort_order` (the probe order), so
        // the UI applies changes in column order — pinned against a
        // HashMap cache deliberately (iteration order of the cache
        // must never leak into the wire).
        let state = AvailabilityState::new();
        state.record(&[
            probe("p1", Verdict::AVAILABLE),
            probe("p2", Verdict::AVAILABLE),
            probe("p3", Verdict::AVAILABLE),
        ]);
        let changes = state.diff_against_last(&[
            probe("p1", Verdict::AVAILABLE),
            probe("p2", unavailable("missing")),
            probe("p3", unavailable("no_git_entry")),
        ]);
        let ids: Vec<&str> = changes
            .iter()
            .map(|change| change.project_id.as_str())
            .collect();
        assert_eq!(ids, ["p2", "p3"]);
    }
}
