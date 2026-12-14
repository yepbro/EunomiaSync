//! The sync state machinery, moved from `commands.rs` (T-593/D-565):
//! the cooperative cancel seam (the token, the managed slot, the
//! lease), the write-in-flight gate and the SYS-004 start seam —
//! the halves of the run's state every other sync module reads.
//! D-138/D-147/D-210/D-219's recorded contracts move verbatim.

use std::sync::Arc;

use tauri::{AppHandle, Manager, Runtime};

use crate::app_support::{managed_sync_flag, sync_running_refusal};
use crate::errors::AppError;
use crate::session_state::SessionState;
use crate::sync::running;

/// The SYS-004 start seam: what the `sync_run` command (T-118/D-138)
/// calls as §9.4 phase 0 step 1 — "atomically take
/// `sync_running`; otherwise `E_SYNC_RUNNING`". `Ok` carries the
/// [`running::SyncGuard`] the pipeline holds for the whole run,
/// snapshot to summary (phase 4 step 5's "Reset `sync_running`" is
/// the guard's drop); `Err` is the typed refusal already rendered as
/// the §7.10 envelope through [`sync_running_refusal`] — the one
/// mapping from the seam's [`running::AlreadyRunning`] marker,
/// so the second start's wire answer and the commands' gate answer
/// cannot drift apart (deliberately not a `From`: the errors.rs
/// no-blanket-conversion rule). The phase-0 snapshot the run then
/// builds MUST be one `Db::run` read transaction — the
/// serialization argument in `crate::sync::running` module docs rests
/// on it.
pub(crate) fn begin_sync<R: Runtime>(app: &AppHandle<R>) -> Result<running::SyncGuard, AppError> {
    // The marker carries no payload; the envelope is the whole wire
    // answer (see `sync_running_refusal`).
    managed_sync_flag(app)?
        .try_acquire()
        .map_err(|_| sync_running_refusal())
}

/// The cooperative cancel seam (§9.4's "declining cancels the whole
/// run" and the `sync_cancel` entry of §7.10): a shared atomic flag the
/// pipeline consults at its ONE cancellation point — after the D-25
/// gate, before phase 2 ("After phase 2 succeeds, the run cannot be
/// canceled", §9.4 phase 2 step 3). Minimal by the card's ruling: a
/// bool, not a channel — the phases between the check and phase 2 are
/// already running, and everything after phase 2 is uncancellable by
/// spec, so a latched flag checked once is the whole policy.
///
/// The token the command drives the pipeline with is PUBLISHED for
/// the run's lifetime through the managed [`SyncCancelSlot`] (T-258,
/// D-138's recorded follow-up landed), so the `sync_cancel` command
/// (T-120) reaches this same latch; the check point and the abort
/// shape it triggers land here, tested through [`sync_run_with`].
#[derive(Debug, Clone, Default)]
pub(crate) struct CancelToken {
    cancelled: Arc<std::sync::atomic::AtomicBool>,
}

impl CancelToken {
    /// A token nobody has cancelled.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Latches the cancel request (Release: the pipeline's check must
    /// not read it early). The `sync_cancel` command's act (T-120),
    /// over the clone the slot publishes.
    pub(crate) fn cancel(&self) {
        self.cancelled
            .store(true, std::sync::atomic::Ordering::Release);
    }

    /// Whether a cancel was requested before the check point (Acquire,
    /// the flag seam's own ordering pair).
    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancelled.load(std::sync::atomic::Ordering::Acquire)
    }
}

/// Test-support identity probe for [`CancelToken`](CancelToken):
/// whether two tokens share one latch (the `Arc` inside) — the
/// discriminator that pins the managed slot's published token to the
/// very latch the pipeline's ONE check point reads, which no
/// behavioral outcome can (a post-point cancel is a no-op on any
/// token). Exists only under `cfg(test)`; no production caller can
/// reach it (the `Db::set_busy_timeout_for_tests` shape).
#[cfg(test)]
impl CancelToken {
    pub(crate) fn shares_latch(&self, other: &CancelToken) -> bool {
        Arc::ptr_eq(&self.cancelled, &other.cancelled)
    }
}

/// Test-support race constructor for the slot (T-636/D-549): the
/// step-0 `publish` the production path makes inside `sync_run_with`,
/// callable ALONE. The loser-won-the-publish / winner-took-the-flag
/// interleaving is not deterministically constructible through the
/// real API — the publish and the flag take share one await-free
/// span, so a test has no point at which to interpose; the
/// interleaving itself is REAL (it is the audit's race, brought about
/// by a thread deschedule between the two operations), which is why
/// the double-start test pins that outcome by publishing the loser's
/// token directly, then drives everything else — the winner's real
/// run, the loser's real refused start and its real lease drop, the
/// real IPC cancel — through production code. Exists only under
/// `cfg(test)`; no production caller (the `shares_latch` shape).
#[cfg(test)]
impl SyncCancelSlot {
    pub(crate) fn publish_for_tests(&self, token: &CancelToken) {
        self.publish(token);
    }
}

/// The managed slot publishing the LIVE run's cancel token (D-138's
/// recorded follow-up, landed here — T-258): [`sync_run_with`]
/// publishes the token it drives the pipeline with at the run's start
/// and clears it at the run's end, so the `sync_cancel` command
/// (§7.10, T-120) reaches the ONE cooperative cancel point through
/// the same latched token the pipeline consults (§9.4 phase 2
/// step 3's point of no return) — no second cancel mechanism exists
/// or is needed: `token().cancel()` IS the cancel, and its semantics
/// are D-138's law unchanged (a latch before the check point stops
/// the run before the backups; a latch after it is the no-op the
/// uncancellable tail already defines).
///
/// **The lifecycle — one mechanism, the [`running::SyncGuard`]
/// shape (D-123).**
///
/// | moment | the slot holds |
/// | ------ | -------------- |
/// | no run live (fresh app, between runs, recovery mode) | `None` |
/// | `sync_run_with` entered, before the phase-0 flag take | the start's token (`publish`: set-if-empty) |
/// | the flag take answered — inside phase 0, immediately after the take | the flag holder's token (`publish_owned`, unconditional: the pre-take race's loser must not stay published over the live run — the round-1 P2-1 fix, moved to the take itself by T-636/D-549, so the loser's exit can never empty the slot mid-run) |
/// | the run runs (phases 0–4) | the run's token — a refused second start publishes nothing and clears nothing (its token is not current) |
/// | the run answered — every exit: the finish, the D-25 stop, the cancel stop, the P3-4 wrapper's `Err`, a panic's unwind | `None` again (the [`CancelLease`] RAII drop's `clear_if_current`; the finish path drops the lease beside the guard, before the never-fatal aftermath — the D-138 P2-2 shape) |
/// | the process dies mid-run | the slot dies with it (in-memory state); the corpse row is the startup `interrupted` recovery's case (§9.4, T-258) |
///
/// The publication is TWO steps by construction: the pre-take
/// `publish` (set-if-empty) closes the missed-cancel window — a
/// cancel latched while phase 0 builds its snapshot is honored at the
/// check point — and the OWNED re-assertion (`publish_owned`,
/// unconditional, the flag holder alone) lands INSIDE phase 0,
/// immediately after the take (T-636/D-549 — the round-1 P2-1
/// reconciliation moved from phase 0's end to the take itself): a
/// start that pre-published but lost the flag would otherwise stay
/// published over the winner, and its lease's exit would empty the
/// slot mid-run. With the re-assertion at the take, the two races
/// that decide the slot and the run reconcile in one await-free span
/// — from the flag holder's `publish_owned` (a few instructions after
/// its CAS, same span) to the answer the slot holds the flag holder's
/// token, and a loser's `clear_if_current` no-ops over it (`ptr_eq`).
/// `publish` being set-if-empty means a second start can never evict
/// a live token, and `clear_if_current` clears only the lease's OWN
/// latch, so no run's exit can unpublish another's. The accepted
/// residual (D-549 reading 3): a cancel latching the eventual loser's
/// token — or a loser's clear briefly emptying the slot — in the
/// pre-publication span: the instructions between the two starts'
/// publishes and the flag CAS, and the few between the CAS and the
/// `publish_owned` store (nothing synchronizes the two states; the
/// window is a handful of instructions, versus the winner's whole
/// phase 0 before T-636). Either way the harmless no-op latch is the
/// loser's own, cleared by its lease. A stale token cannot exist past
/// the publication in a live process: every exit drops the lease, and
/// a release-build panic aborts the process (the slot dies with it,
/// the flag's own `panic = "abort"` caveat).
///
/// Managed by `setup` in every mode (recovery included) beside
/// [`running::SyncRunning`], for the same reason the flag is:
/// the `sync_cancel` command (T-120) must FIND the state in every
/// mode — in recovery mode it simply stays empty (a sync refuses at
/// phase 0). Since D-633 (T-638) the publish/current/clear machinery
/// is the shared [`CancelSlotCore`] over this slot's own token type
/// (D-153's separate-latch reading: the type, the token and the
/// managed state stay this slot's own; the LAWS are spelled once).
#[derive(Debug)]
pub(crate) struct SyncCancelSlot {
    /// The shared slot machinery (D-633): the set-if-empty publish,
    /// the unconditional re-assertion, the current read and the
    /// clear-by-identity law — over THIS slot's own token type,
    /// with this slot's own poison label. `None` inside it means
    /// no run is live; the guard never crosses an await point (each
    /// method body is one lock).
    core: crate::session_state::CancelSlotCore<CancelToken>,
    /// The point-of-no-return KNOWLEDGE (T-120, D-210): `true` from
    /// the moment the live run's ONE consultation fell through (the
    /// check read not-cancelled — the run enters §9.4 phase 2's
    /// uncancellable tail) until the lease clears the slot. An
    /// `AtomicBool` beside the token, not inside the mutex: the
    /// pipeline marks it once, the command reads it once, and
    /// neither takes the other's lock. KNOWLEDGE ONLY — the pipeline
    /// never reads it, no pipeline branch consults it, and it latches
    /// nothing: the single cancellation channel stays the token
    /// (D-138's law, the pinned T-284 path). Reset together with the
    /// token by `clear_if_current`, so the flag is always a fact
    /// about the run whose token is published (only the flag holder
    /// marks — a losing start never reaches a consultation — and the
    /// flag holder's lease always clears).
    past_point: std::sync::atomic::AtomicBool,
}

impl SyncCancelSlot {
    /// An empty slot — the state `setup` manages before anything that
    /// could fail.
    pub(crate) fn new() -> Self {
        Self {
            core: crate::session_state::CancelSlotCore::new("SyncCancelSlot"),
            past_point: std::sync::atomic::AtomicBool::new(false),
        }
    }

    /// Publishes `token` only when the slot is EMPTY: the live run's
    /// publisher wins, and a concurrent second start (the
    /// `E_SYNC_RUNNING` path) publishes nothing — it never evicts the
    /// running run's token.
    pub(crate) fn publish(&self, token: &CancelToken) {
        let _ = self.core.publish_if_empty(token);
    }

    /// The flag holder's re-assertion of ownership: stores `token`
    /// UNCONDITIONALLY, over whatever a losing start's pre-take
    /// `publish` left (the round-1 P2-1 fix). Ownership of the slot
    /// and ownership of the run are decided by different races —
    /// `publish` is set-if-empty, the flag is `compare_and_swap` — so
    /// a start that pre-published first but lost the flag would
    /// otherwise leave ITS token in the slot, and its lease's exit
    /// would then empty the slot over the LIVE run (a `sync_cancel`
    /// arriving next would find no run to cancel). Only the flag
    /// holder reaches this call, so exactly one run re-asserts; the
    /// loser's later `clear_if_current` no-ops over the winner's
    /// latch (`ptr_eq`), and the pre-take `publish`'s window — a
    /// cancel latching during phase 0's snapshot build — is kept.
    /// T-636/D-549 moved the call INSIDE phase 0, immediately after
    /// the take (`crate::sync::phase0::run_with_token`), so the two races
    /// reconcile in one await-free span and the loser's exit can
    /// never empty the slot mid-run.
    pub(crate) fn publish_owned(&self, token: &CancelToken) {
        self.core.publish_owned(token);
    }

    /// The live run's token, if one is published — the `sync_cancel`
    /// command's (T-120) read; cancelling the clone is cancelling the
    /// run's (one `Arc` latches both spellings).
    pub(crate) fn token(&self) -> Option<CancelToken> {
        self.core.current()
    }

    /// The pipeline's single knowledge mark (T-120, D-210): called
    /// ONCE per run, by [`sync_run_with`] immediately after the ONE
    /// consultation falls through — the check read not-cancelled, so
    /// the run enters §9.4 phase 2's uncancellable tail and a cancel
    /// latched from here on is the no-op the spec defines. Only the
    /// flag holder reaches the call site, so exactly one run marks;
    /// the lease's `clear_if_current` resets the flag with the token
    /// when that run answers.
    pub(crate) fn mark_past_point_of_no_return(&self) {
        self.past_point
            .store(true, std::sync::atomic::Ordering::Release);
    }

    /// The knowledge read (T-120): whether the live run — the run
    /// whose token the slot publishes — has passed §9.4 phase 2
    /// step 3's point of no return. `true` is read only by the
    /// `sync_cancel` command, after it latched the token. The
    /// CERTAINTY of the too-late verdict comes from the mark's
    /// PLACEMENT, not the atomics: the mark is stored only on the
    /// consultation's fall-through path, so a `true` read after a
    /// latch proves the consultation completed and read the
    /// pre-latch value (a latch before the consultation would have
    /// stopped the run and left the mark unset) — the Acquire/
    /// Release pair only makes that write visible in time.
    pub(crate) fn is_past_point_of_no_return(&self) -> bool {
        self.past_point.load(std::sync::atomic::Ordering::Acquire)
    }

    /// Clears the slot only while it still holds exactly `token`'s
    /// latch — a lease that published nothing (the slot was occupied)
    /// clears nothing, so no run's exit unpublishes another's token.
    /// The knowledge flag resets with the token (one lifecycle, the
    /// field's own doc): the next run starts with the point of no
    /// return unmarked. The reset rides the shared core's
    /// `clear_if_current` INSIDE its critical section (D-633): the
    /// clear and the reset stay one atomic step against a concurrent
    /// `publish_owned`, so a new holder can never land between the
    /// old holder's clear and its flag reset and have the reset wipe
    /// the new run's mark — the window an outside-the-lock reset
    /// would open, however narrow.
    fn clear_if_current(&self, token: &CancelToken) {
        self.core.clear_if_current(token, || {
            self.past_point
                .store(false, std::sync::atomic::Ordering::Release);
        });
    }
}

/// The sync token's latch identity (the [`CancelLatch`] half of the
/// shared core, D-633): the sync token's identity is its inner
/// latch — two spellings share a cancel exactly when they clone the
/// same `Arc<AtomicBool>` (the comparison the hand-rolled slot
/// spelled at its clear, now the one trait spelling).
impl crate::session_state::CancelLatch for CancelToken {
    fn shares_latch(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.cancelled, &other.cancelled)
    }
}

/// The publication's RAII other half (the [`running::SyncGuard`]
/// shape, D-123): clearing the slot on EVERY exit of
/// [`sync_run_with`] — held across the run, dropped at the answer;
/// an `Err`'s early return and a panic's unwind drop it the same way,
/// and the finish path drops it explicitly beside the guard, before
/// the never-fatal aftermath (a wedged after-run seam must not leave
/// a published token behind a finished run — the D-138 P2-2
/// reasoning, applied to the slot). The drop's state read is the
/// non-panicking `try_state` on purpose: publication already proved
/// the state exists (a panicking lookup there), and a `Drop` must not
/// turn a wiring bug into an abort mid-unwind.
pub(crate) struct CancelLease<R: Runtime> {
    /// The app handle the lease clears the managed slot through
    /// (`pub(crate)` for `sync::run`'s construction site, D-565).
    pub(crate) app: AppHandle<R>,
    /// The token whose latch the lease owns.
    pub(crate) token: CancelToken,
}

impl<R: Runtime> Drop for CancelLease<R> {
    fn drop(&mut self) {
        if let Some(slot) = self.app.try_state::<SyncCancelSlot>() {
            slot.clear_if_current(&self.token);
        }
    }
}

// ---------------------------------------------------------------------------
// The write-in-flight gate (T-123, §9.4's "Closing the window during
// a sync" — "The app finishes the current atomic write and then
// exits"; D-219 point 5): the one fact the confirmed exit waits on.
// ---------------------------------------------------------------------------

/// The write-in-flight gate — the one fact §9.4's closing paragraph
/// makes load-bearing: which phase-3 per-project write unit is in
/// flight RIGHT NOW. Phase 3's loop takes a [`WriteInFlightGuard`]
/// per project (before the blocking-pool §9.5 write) and drops it
/// after the verdict/stamp transaction (§9.4 phase 3 step 2) — the
/// guard's region IS the per-project unit, the DoD's "the file
/// stamped/verdict recorded" moment — and the `sync_confirm_exit`
/// command waits on [`SyncWriteGate::wait_quiet`] before it exits
/// (T-123, D-219).
///
/// The region covers phase 3's writes only, by the recorded reading:
/// §9.4's "atomic write" is §9.5's unit, and phase 2's backup copies
/// are not target writes. The honest boundary (D-219 point 5a): the
/// wait covers the write in flight WHEN THE WAIT BEGINS — a write
/// STARTING after the quiet observation races the process death, and
/// that arm is carried by exactly the machinery §9.4 itself defines
/// for a mid-write death: §9.5's old-or-new atomicity plus the
/// startup `interrupted` sweep (D-147). A "freeze new writes" gate
/// would need a pipeline stop §9.4 phase 2 step 3 forbids past the
/// point of no return.
///
/// Managed by `setup` in every mode beside [`SyncCancelSlot`] (the
/// pipeline-resident posture: phase 3 — a `crate::sync::state`
/// importer already — takes the guards, `sync::close` reads the
/// wait as a sibling consumer). [`Clone`] because the confirm command moves a
/// share into its blocking wait (the `Arc` behind it is the whole
/// cost).
#[derive(Clone, Debug, Default)]
pub(crate) struct SyncWriteGate {
    inner: std::sync::Arc<SyncWriteGateInner>,
}

/// The gate's shared half: the in-flight count under the mutex the
/// condvar pairs with — the count is the fact, the condvar is the
/// wakeup, and both live under ONE lock so no wakeup can be missed
/// (the `while` re-check under the mutex is the miss-proof shape).
#[derive(Debug, Default)]
struct SyncWriteGateInner {
    in_flight: std::sync::Mutex<usize>,
    write_finished: std::sync::Condvar,
}

impl SyncWriteGate {
    /// The quiet gate a fresh app starts from — the state `setup`
    /// manages before anything that could fail. Deliberately not
    /// `Default` in the caller: the constructor names the fresh state
    /// in the setup code.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Enters one write's region: counts the caller's unit as in
    /// flight. Called by phase 3's per-project loop (the guard's
    /// placement there is Rule 7's whole-region rule — the guard
    /// lives across the `spawn_blocking` write AND the verdict
    /// transaction's `.await`).
    pub(crate) fn enter(&self) -> WriteInFlightGuard {
        let mut in_flight = SessionState::lock_recovering(&self.inner.in_flight, "SyncWriteGate");
        *in_flight += 1;
        WriteInFlightGuard {
            inner: std::sync::Arc::clone(&self.inner),
        }
    }

    /// Waits until no write unit is in flight — the confirmed exit's
    /// wait (§9.4: "The app finishes the current atomic write and
    /// then exits"). BLOCKING by design: the condvar's `wait` parks
    /// the calling thread until a guard's drop notifies it, so the
    /// caller runs this on the blocking pool (SYS-001; the confirm
    /// command's `spawn_blocking`) and NO polling or fixed sleep
    /// exists anywhere near the wait (D-140 — the wait's return IS
    /// the rendezvous). The wait carries NO bound of its own: §9.5
    /// bounds its ladder's attempts, never a hung syscall's
    /// duration, so the bound is the CALLER's — the confirm flow
    /// arms its budget around this wait (T-605,
    /// `crate::sync::close::CONFIRM_EXIT_WAIT_BUDGET`).
    pub(crate) fn wait_quiet(&self) {
        let mut in_flight = SessionState::lock_recovering(&self.inner.in_flight, "SyncWriteGate");
        while *in_flight > 0 {
            // The condvar's `wait` re-acquires the same mutex, so it
            // can meet the same poison — and answers through the same
            // one policy (recover + clear + log): the count is plain
            // data whose guards drop on unwind (the RAII half below),
            // so the recovered count is exact, never a phantom unit
            // that would park this wait forever.
            in_flight = match self.inner.write_finished.wait(in_flight) {
                Ok(guard) => guard,
                Err(poisoned) => {
                    SessionState::recover_poisoned(&self.inner.in_flight, "SyncWriteGate", poisoned)
                }
            };
        }
    }

    /// Whether no write unit is in flight — the moment-of-read
    /// observability seam the gate's own suite uses. No production
    /// caller consults it (the confirm command WAITS, it never
    /// polls), so it exists only under `cfg(test)` (the
    /// `Db::set_busy_timeout_for_tests` shape).
    #[cfg(test)]
    pub(crate) fn is_quiet(&self) -> bool {
        *self
            .inner
            .in_flight
            .lock()
            .expect("the write gate must not be poisoned")
            == 0
    }
}

/// One write unit's in-flight lease (the [`running::SyncGuard`]
/// RAII shape): counted in on [`SyncWriteGate::enter`], counted out
/// and announced in `Drop` — the notify wakes exactly the waiter the
/// count's return to zero matters to. `Send + Sync` by construction
/// (an `Arc`), so phase 3's loop holds it across the write's and the
/// verdict transaction's `.await`s — the whole region the gate
/// protects (Rule 7: a take-and-immediately-drop is the bug the
/// rule exists for).
pub(crate) struct WriteInFlightGuard {
    inner: std::sync::Arc<SyncWriteGateInner>,
}

impl Drop for WriteInFlightGuard {
    fn drop(&mut self) {
        let mut in_flight = SessionState::lock_recovering(&self.inner.in_flight, "SyncWriteGate");
        *in_flight = in_flight
            .checked_sub(1)
            .expect("a write guard only ever drops on a counted unit");
        // notify_all, not notify_one: every waiter re-checks under
        // the mutex, so the shape needs no wakeup accounting.
        self.inner.write_finished.notify_all();
    }
}

#[cfg(test)]
mod tests {
    //! The write-in-flight gate's own battery (T-123, D-219 point 5):
    //! the pure RAII counting and the blocking wait over the gate's
    //! interface — moved from `commands.rs`'s test module with the
    //! gate (T-593/D-565). The ipc-level halves — phase 3's guard
    //! placement and the confirmed exit's wait-then-exit ordering —
    //! live in `ipc_tests.rs` (the mock-app harness with a real run).

    use super::*;

    // -----------------------------------------------------------------------
    // The write-in-flight gate (T-123, D-219 point 5): the pure RAII and
    // the blocking wait, over the gate's own interface. The ipc-level
    // halves — phase 3's guard placement and the confirmed exit's
    // wait-then-exit ordering — live in `ipc_tests.rs` (the mock-app
    // harness with a real run).
    // -----------------------------------------------------------------------

    #[test]
    fn the_write_gate_counts_one_unit_per_guard() {
        // The RAII counting seam: enter counts, drop uncounts, and the
        // gate is quiet exactly when no guard lives. A panic's unwind
        // releases the same way (the SyncGuard reasoning).
        let gate = SyncWriteGate::new();
        assert!(gate.is_quiet(), "a fresh gate is quiet");

        let first = gate.enter();
        assert!(!gate.is_quiet(), "one unit is in flight");
        let second = gate.enter();
        assert!(
            !gate.is_quiet(),
            "two units are in flight (no interleave assumption)"
        );
        drop(second);
        assert!(!gate.is_quiet(), "the first unit is still in flight");
        drop(first);
        assert!(gate.is_quiet(), "the last guard's drop quieted the gate");
    }

    #[test]
    fn a_panicking_write_unit_releases_the_gate() {
        // The RAII half: the unwind drops the guard, so a panicking
        // write unit cannot wedge the confirmed exit's wait forever.
        let gate = SyncWriteGate::new();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _in_flight = gate.enter();
            panic!("the write unit died mid-flight");
        }));
        assert!(result.is_err(), "the scenario itself must have panicked");
        assert!(gate.is_quiet(), "the unwinding unit released the gate");
    }

    #[test]
    fn wait_quiet_blocks_until_the_in_flight_unit_completes() {
        // The DoD's mechanism, isolated: `wait_quiet` called on a HELD
        // gate returns only after the unit's guard drops. The oracle
        // is an ORDERED shared log, not a timing sample: "dropped" is
        // logged strictly BEFORE the guard's decrement, and
        // "returned" is logged strictly after `wait_quiet` returns —
        // which can only be after the count reaches zero — so a
        // correct wait can never log "returned" before "dropped",
        // and a wait that returns early (the mutation this test
        // exists for) logs it immediately after "waiting". No sleep,
        // no poll: the causal order is the assertion.
        let gate = SyncWriteGate::new();
        let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::<&'static str>::new()));
        let (held_tx, held_rx) = std::sync::mpsc::channel::<()>();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let holder = {
            let gate = gate.clone();
            let log = std::sync::Arc::clone(&log);
            std::thread::spawn(move || {
                let in_flight = gate.enter();
                log.lock()
                    .expect("the log must not be poisoned")
                    .push("held");
                held_tx
                    .send(())
                    .expect("the test waits for the guard to be held");
                release_rx
                    .recv()
                    .expect("the test releases the holder before joining");
                // Strictly BEFORE the guard's decrement, so a correct
                // wait can never log "returned" ahead of "dropped".
                log.lock()
                    .expect("the log must not be poisoned")
                    .push("dropped");
                drop(in_flight);
            })
        };
        held_rx
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("the holder must signal its held guard");
        assert!(!gate.is_quiet(), "the unit is in flight");

        let (waiting_tx, waiting_rx) = std::sync::mpsc::channel::<()>();
        let waiter = {
            let gate = gate.clone();
            let log = std::sync::Arc::clone(&log);
            let waiting_tx = waiting_tx.clone();
            std::thread::spawn(move || {
                log.lock()
                    .expect("the log must not be poisoned")
                    .push("waiting");
                waiting_tx
                    .send(())
                    .expect("the test waits for the waiter to reach the wait");
                gate.wait_quiet();
                log.lock()
                    .expect("the log must not be poisoned")
                    .push("returned");
            })
        };
        drop(waiting_tx);
        waiting_rx
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("the waiter must reach its wait while the unit is held");
        // Only now — with the waiter inside `wait_quiet` over a held
        // gate — does the in-flight unit complete.
        release_tx
            .send(())
            .expect("the holder waits for this release");
        holder.join().expect("the holder must not panic");
        waiter.join().expect("the waiter must not panic");
        assert_eq!(
            *log.lock().expect("the log must not be poisoned"),
            ["held", "waiting", "dropped", "returned"],
            "the wait returned only after the in-flight unit completed"
        );
        assert!(gate.is_quiet(), "the wait observed the unit's completion");
    }
}
