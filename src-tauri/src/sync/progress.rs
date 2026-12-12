//! The `sync://progress` event machinery, moved from `commands.rs`
//! (T-593/D-565): the SYS-003 rate-bounded reporter, the wire DTOs
//! (the phase words, the payload) and the display-only emit seam.
//! D-202's readings move verbatim.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};
use tauri_specta::Event;

use crate::logging;

// ---------------------------------------------------------------------------
// The `sync://progress` event (T-119, §7.10's events line, SYS-003,
// MAIN-026, §9.4): the run's live "k of N" and the current phase,
// emitted no more than ten times per second. D-202 holds the readings.
// ---------------------------------------------------------------------------

/// The minimum spacing between two `sync://progress` emissions
/// (SYS-003: "no more than 10 times per second" — one tenth of a
/// second between consecutive emissions). Pinned by a unit test
/// against the literal, the `dirty_recalc::DEBOUNCE` pin shape. The
/// scan twin ([`crate::scan::PROGRESS_MIN_INTERVAL`]) stays scan's
/// own const — its doc ties it to ALG-053's walk; two literals for
/// one SYS-003 bound, each pinned by its own suite (D-202).
pub(crate) const SYNC_PROGRESS_MIN_INTERVAL: std::time::Duration =
    std::time::Duration::from_millis(100);

/// §9.4's phase words on the `sync://progress` wire, serialized as
/// the spec's own lower-case spellings — the [`crate::scan::
/// ScanClassWire`] shape. No `start` member: phase 0 is
/// command-internal (the flag, the ALG-001 snapshot build, the row —
/// one step with no per-project loop the event could report on, and
/// no injectable seam inside it), so its completion IS preflight's
/// start, and the first emission announces `preflight` (D-202).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub(crate) enum SyncPhaseWire {
    /// §9.4 phase 1 — the per-project preflight.
    #[serde(rename = "preflight")]
    Preflight,
    /// §9.4 phase 2 — the per-project backups.
    #[serde(rename = "backups")]
    Backups,
    /// §9.4 phase 3 — the per-project atomic writes.
    #[serde(rename = "write")]
    Write,
    /// §9.4 phase 4 — the finish.
    #[serde(rename = "finish")]
    Finish,
}

/// The `sync://progress` event payload (§7.10, SYS-003, MAIN-026):
/// the live "k of N" region's two numbers and the current phase —
/// `done` counts the run's projects with a TERMINAL §9.4 verdict
/// (`skipped`/`unchanged` from phase 1's transaction on, plus
/// `written`/`failed` as phase 3 completes each write; the per-write
/// report rides the write's own completion, so it can lead the
/// verdict row's transaction by the microseconds between them — a
/// display-only preview, never a claim the row is already visible),
/// `total` is the run's active project count, constant for the whole
/// run (MAIN-026's region reads one scale per run, never rescales
/// mid-run).
///
/// The event name is the spec's literal wire name, pinned by the
/// manual [`Event`] implementation (the D-112 ruling: the derive
/// macro cannot produce the `://` spelling). Emitted from Rust only;
/// the webview subscribes through the T-246 listen/unlisten grant
/// (SEC-001 — the generated `emit`/`emitTo` stay capability-denied).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub(crate) struct SyncProgressEvent {
    /// The phase the run is in (§9.4's own word).
    pub(crate) phase: SyncPhaseWire,
    /// The run's projects with a terminal §9.4 verdict so far (k).
    pub(crate) done: u32,
    /// The run's active project count (N, fixed at phase 0).
    pub(crate) total: u32,
}

impl Event for SyncProgressEvent {
    /// The §7.10 wire name, verbatim. Tauri permits exactly the
    /// characters it contains (alphanumeric, `-`, `/`, `:`, `_`).
    const NAME: &'static str = "sync://progress";
}

/// The rate-bounded `sync://progress` reporter (SYS-003): the ONE
/// seam every progress fact consults — the four phase-boundary
/// reports the command makes between phases and the per-write
/// reports phase 3's injected operation carries (D-202).
///
/// Shared across the command's task and the write wrapper's
/// blocking-pool closures (an [`Arc`]), so the last-emission instant
/// lives behind a [`std::sync::Mutex`]; the guard covers exactly the
/// rate decision and the EMIT is the caller's, outside the lock. The
/// clock is the injected [`SyncRunSeams::progress_clock`] (the D-197
/// abort-clock pattern): production answers [`std::time::Instant::now`],
/// the tests answer simulated instants — the ≤10/s bound is a
/// property of simulated windows, never wall seconds (the D-140
/// posture; no fixed sleeps anywhere near the rate tests).
pub(crate) struct SyncProgressReporter {
    clock: ProgressClock,
    min_interval: std::time::Duration,
    state: std::sync::Mutex<SyncProgressReporterState>,
}

/// The reporter's shared half: when the last emission fired (the
/// first report has emitted nothing yet).
struct SyncProgressReporterState {
    last_emit: Option<std::time::Instant>,
}

impl SyncProgressReporter {
    /// The reporter over the seam's clock (the `min_interval` is
    /// SYS-003's literal, [`SYNC_PROGRESS_MIN_INTERVAL`]).
    pub(crate) fn new(clock: ProgressClock) -> Self {
        Self {
            clock,
            min_interval: SYNC_PROGRESS_MIN_INTERVAL,
            state: std::sync::Mutex::new(SyncProgressReporterState { last_emit: None }),
        }
    }

    /// Records one progress fact and decides its emission:
    /// `Some(payload)` iff this fact may reach the wire now — the
    /// first report, or the first after a full `min_interval` since
    /// the last emission. The coalescing rule is the scan
    /// [`ProgressTracker`](crate::scan) rule: a suppressed report's
    /// state is simply not sent, and the next emission carries its
    /// OWN newest state — never a stale intermediate.
    pub(crate) fn report(
        &self,
        phase: SyncPhaseWire,
        done: u32,
        total: u32,
    ) -> Option<SyncProgressEvent> {
        // The clock is read INSIDE the critical section (round-2's
        // hardening note, taken): reading it before the lock would
        // let an overlapping caller hand an earlier instant to a
        // `last_emit` a later one installed, and `duration_since`
        // panics on reversed instants. The shipped pipeline never
        // overlaps the two callers (phase 3 awaits each write), but
        // the invariant is structural here, not incidental.
        let mut state = self
            .state
            .lock()
            .expect("the sync progress reporter must not be poisoned");
        let now = (self.clock)();
        let may_emit = match state.last_emit {
            None => true,
            Some(last) => now.duration_since(last) >= self.min_interval,
        };
        if !may_emit {
            return None;
        }
        state.last_emit = Some(now);
        Some(SyncProgressEvent { phase, done, total })
    }
}

/// The progress clock (the `SyncRunSeams::progress_clock` arm) —
/// `Sync` for the same structural reason as the other arms: the seam
/// struct crosses the command's await points whole, and the reporter
/// consults it from phase 3's blocking-pool closures too.
pub(crate) type ProgressClock = Arc<dyn Fn() -> std::time::Instant + Send + Sync>;

/// A `usize` count on the `sync://progress` wire (u32 — the
/// reasoned-panic posture of [`wire_i32`], its u32 twin on this event
/// wire: a run's project count fits).
pub(crate) fn progress_count(count: usize) -> u32 {
    u32::try_from(count).expect("a run's project count fits the wire's u32")
}

/// Emits one `sync://progress` fact through the shared reporter —
/// the display-only seam: the reporter's rate gate decides whether
/// the fact reaches the wire, and a refused emission is logged and
/// never fatal (the run's ANSWER carries the terminal state the
/// events preview — the scan callback's posture).
pub(crate) fn emit_sync_progress<R: Runtime>(
    app: &AppHandle<R>,
    progress: &SyncProgressReporter,
    phase: SyncPhaseWire,
    done: u32,
    total: u32,
) {
    if let Some(payload) = progress.report(phase, done, total)
        && let Err(error) = payload.emit(app)
    {
        logging::sync_progress_emit_failed(&error);
    }
}

#[cfg(test)]
mod tests {
    //! The `sync://progress` reporter battery (T-119, SYS-003,
    //! D-202): the literals, the coalescing rule and the rate bound
    //! — over a simulated clock, never wall seconds — moved from
    //! `commands.rs`'s test module with the reporter (T-593/D-565).

    use super::*;

    // -------------------------------------------------------------------
    // The `sync://progress` reporter (T-119, SYS-003, D-202): the
    // literals, the coalescing rule and the rate bound — over a
    // simulated clock, never wall seconds.
    // -------------------------------------------------------------------

    /// The simulated clock's epoch (the scan suite's `t0` shape:
    /// `Instant::now()` is only the anchor synthetic offsets are
    /// added to; every assertion compares offsets, so the anchor's
    /// real value never matters).
    fn t0() -> std::time::Instant {
        std::time::Instant::now()
    }

    /// A clock that answers the given instants in order, one per
    /// call — the coalescing tests' scripted timeline. The queue
    /// rides a `Mutex` so the closure stays `Fn` (the clock type's
    /// bound).
    fn scripted_clock(instants: Vec<std::time::Instant>) -> ProgressClock {
        let queue = std::sync::Mutex::new(std::collections::VecDeque::from(instants));
        Arc::new(move || {
            queue
                .lock()
                .expect("the scripted clock queue must not be poisoned")
                .pop_front()
                .expect("the scripted clock answers one instant per call")
        })
    }

    /// A clock that answers `start`, `start + 1 ms`,
    /// `start + 2 ms`, … — one simulated millisecond per call, the
    /// rate battery's timeline.
    fn millisecond_clock(start: std::time::Instant) -> ProgressClock {
        let tick = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let clock = Arc::clone(&tick);
        Arc::new(move || {
            let step = clock.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            start + std::time::Duration::from_millis(step)
        })
    }

    #[test]
    fn the_sync_progress_min_interval_is_the_spec_derived_literal() {
        // "No more than 10 times per second" (SYS-003) is one tenth
        // of a second of spacing — pinned against the literal the
        // way `dirty_recalc::DEBOUNCE` is.
        assert_eq!(
            SYNC_PROGRESS_MIN_INTERVAL,
            std::time::Duration::from_millis(100)
        );
    }

    #[test]
    fn the_sync_progress_event_name_is_the_spec_literal() {
        // The wire name is the frontend's whole contract; pinned
        // against the §7.10 literal exactly like `scan://progress`'s.
        assert_eq!(SyncProgressEvent::NAME, "sync://progress");
    }

    #[test]
    fn the_phase_words_serialize_as_the_spec_spellings() {
        // The wire vocabulary (round-1's P3): the generated bindings
        // type the phase as a string-literal union, so the serde
        // renames ARE the frontend's contract — each word pinned
        // against §9.4's own spelling, the payload whole beside it.
        for (phase, word) in [
            (SyncPhaseWire::Preflight, "preflight"),
            (SyncPhaseWire::Backups, "backups"),
            (SyncPhaseWire::Write, "write"),
            (SyncPhaseWire::Finish, "finish"),
        ] {
            let payload = serde_json::to_string(&SyncProgressEvent {
                phase,
                done: 1,
                total: 2,
            })
            .expect("the event payload must serialize");
            assert_eq!(
                payload,
                format!("{{\"phase\":\"{word}\",\"done\":1,\"total\":2}}"),
                "the {word} word rides the wire as §9.4 spells it"
            );
        }
    }

    #[test]
    fn the_first_sync_progress_report_emits_immediately_with_its_own_facts() {
        // MAIN-026's live region opens with the run: the very first
        // report reaches the wire at once, carrying its own phase,
        // k and N (a one-project run must not show a silent window
        // for a tenth of a second).
        let reporter = SyncProgressReporter::new(scripted_clock(vec![t0()]));
        let payload = reporter
            .report(SyncPhaseWire::Preflight, 0, 1)
            .expect("the first report emits");

        assert_eq!(
            (payload.phase, payload.done, payload.total),
            (SyncPhaseWire::Preflight, 0, 1)
        );
    }

    #[test]
    fn reports_inside_the_interval_are_suppressed_and_the_newest_state_lands() {
        // The coalescing rule (SYS-003's bound made of spacing):
        // reports inside the 100 ms quiet window are answered with
        // `None`, and the first report after the window carries ITS
        // OWN newest state — never the stale intermediate that opened
        // the window.
        let start = t0();
        let reporter = SyncProgressReporter::new(scripted_clock(vec![
            start,
            start + std::time::Duration::from_millis(10),
            start + std::time::Duration::from_millis(50),
            start + std::time::Duration::from_millis(99),
            start + SYNC_PROGRESS_MIN_INTERVAL,
        ]));

        reporter
            .report(SyncPhaseWire::Preflight, 0, 4)
            .expect("the first report emits");
        assert!(
            reporter.report(SyncPhaseWire::Preflight, 1, 4).is_none(),
            "10 ms after the last emission is inside the window"
        );
        assert!(
            reporter.report(SyncPhaseWire::Write, 2, 4).is_none(),
            "50 ms after the last emission is inside the window"
        );
        assert!(
            reporter.report(SyncPhaseWire::Write, 3, 4).is_none(),
            "99 ms after the last emission is still inside the window"
        );
        let payload = reporter
            .report(SyncPhaseWire::Write, 4, 4)
            .expect("a full interval after the last emission emits");
        assert_eq!(
            (payload.phase, payload.done, payload.total),
            (SyncPhaseWire::Write, 4, 4),
            "the emission after the window carries the newest state"
        );
    }

    #[test]
    fn a_simulated_run_never_exceeds_ten_sync_progress_emissions_per_second() {
        // The card's own bound, as SYS-003 words it: one report per
        // simulated millisecond over a ten-second run (10_001
        // reports — real runs report far faster, the bound must hold
        // for any rate), and EVERY sliding one-second window of the
        // emission timeline holds at most ten. The total is pinned
        // to the arithmetic the interval dictates (emissions at 0,
        // 100, …, 10_000 ms — 101), so a throttle that emitted one
        // extra time anywhere fails the count, and one that lost the
        // gate fails the window sweep by orders of magnitude.
        let start = t0();
        let reporter = SyncProgressReporter::new(millisecond_clock(start));
        let mut emission_times: Vec<std::time::Instant> = Vec::new();

        for step in 0..=10_000u64 {
            let done = u32::try_from(step).expect("the simulated step fits the wire's u32");
            if let Some(payload) = reporter.report(SyncPhaseWire::Write, done, 10_001) {
                assert_eq!((payload.done, payload.total), (done, 10_001));
                emission_times.push(start + std::time::Duration::from_millis(step));
            }
        }

        assert_eq!(
            emission_times.len(),
            101,
            "a 10-second run at one report per millisecond emits exactly at 0,100,…,10_000 ms"
        );
        for window in emission_times.windows(2) {
            let spacing = window[1].duration_since(window[0]);
            assert!(
                spacing >= SYNC_PROGRESS_MIN_INTERVAL,
                "consecutive emissions are at least {SYNC_PROGRESS_MIN_INTERVAL:?} apart; \
                 saw {spacing:?}"
            );
        }
        for from in &emission_times {
            let in_window = emission_times
                .iter()
                .filter(|time| {
                    let time = **time;
                    time >= *from && time.duration_since(*from) < std::time::Duration::from_secs(1)
                })
                .count();
            assert!(
                in_window <= 10,
                "a sliding one-second window holds at most 10 emissions; one starting at \
                 {:?} holds {in_window}",
                from.duration_since(start)
            );
        }
    }
}
