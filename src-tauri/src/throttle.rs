//! The SYS-003 coalescing throttle (T-638, the audit's part-5 P3):
//! the one spelling of the emission rule both progress events use —
//! "no more than 10 times per second" (spec SYS-003/ALG-053) as
//! ≥ `min_interval` spacing between consecutive emissions. Before
//! this module the rule was spelled twice, scan's
//! [`ProgressTracker`](crate::scan) and sync's
//! [`SyncProgressReporter`](crate::sync::progress), as two
//! hand-rolled `last_emit` + `duration_since` decisions; the DECISION
//! and the bookkeeping live here once, and each consumer holds the
//! throttle over its OWN pinned budget constant — D-202's ruling
//! ("two literals for one SYS-003 bound, each pinned by its own
//! literal test") is untouched: [`crate::scan::
//! PROGRESS_MIN_INTERVAL`] stays in `scan.rs`, [`crate::sync::
//! progress::SYNC_PROGRESS_MIN_INTERVAL`] in `sync/progress.rs`,
//! and this module takes the budget as a parameter (the card's
//! "one limiter with a budget parameter") — it owns no constant of
//! its own, so no hidden third budget can exist.
//!
//! The rule, stated once (D-202's wording, the scan precedent): the
//! first report admits; a later report admits iff at least
//! `min_interval` passed since the last ADMITTED instant; a
//! suppressed report records nothing — the next emission carries
//! its own newest state, never a stale intermediate. Pure over the
//! instant the caller hands in: scan passes the walk event's
//! timestamp, sync reads its injected clock inside its lock (D-202's
//! round-2 hardening) — the throttle itself never reads a clock,
//! which is what keeps the rate batteries over simulated instants
//! honest (no test sleeps on wall seconds, the D-140 posture).

use std::time::{Duration, Instant};

/// The coalescing gate for one emission stream: `min_interval` (the
/// budget) and when the last emission was admitted (`None` until
/// the first). Callers that share the stream across threads keep
/// the throttle behind their own lock (sync's reporter does, over
/// the one poison policy); callers inside a single callback's
/// critical section hold it inline (scan's tracker, behind
/// `WalkState`'s mutex) — the guard discipline stays the caller's
/// (rule 7).
#[derive(Debug)]
pub(crate) struct Throttle {
    /// The minimum spacing between admitted emissions (the budget,
    /// SYS-003's bound — the caller's pinned constant).
    min_interval: Duration,
    /// When the last emission was admitted; `None` until the first.
    last_emit: Option<Instant>,
}

impl Throttle {
    /// The throttle over `min_interval` (the caller's pinned
    /// constant — this module owns none).
    pub(crate) fn new(min_interval: Duration) -> Self {
        Self {
            min_interval,
            last_emit: None,
        }
    }

    /// Decides this instant's emission and records it: `true` iff
    /// the report may reach the wire now — the first report, or the
    /// first after a full `min_interval` since the last admitted
    /// one. A refused report records nothing, so the window re-arms
    /// from the last EMISSION, never from a suppressed attempt (a
    /// burst of suppressed reports cannot push the next admission
    /// further out — the property the rate batteries sweep).
    pub(crate) fn admit(&mut self, now: Instant) -> bool {
        let may_emit = match self.last_emit {
            None => true,
            Some(last) => now.duration_since(last) >= self.min_interval,
        };
        if may_emit {
            self.last_emit = Some(now);
        }
        may_emit
    }
}

#[cfg(test)]
mod tests {
    //! The rule's own battery (the coalescing arithmetic over
    //! simulated instants — never wall seconds), plus the cluster's
    //! structural pins: the decision and the bookkeeping field each
    //! spelled exactly once in production sources, here. The rate
    //! bound batteries (the 10_001-report sweeps) stay at the two
    //! consumers, where they prove the integration.

    use super::*;

    /// The simulated clock's epoch (the scan suite's `t0` shape:
    /// `Instant::now()` is only the anchor synthetic offsets are
    /// added to; every assertion compares offsets).
    fn t0() -> Instant {
        Instant::now()
    }

    #[test]
    fn the_first_report_admits() {
        // The window opens with the stream: the very first report
        // reaches the wire at once (a one-event stream must not
        // hold its only report back).
        let mut throttle = Throttle::new(Duration::from_millis(100));
        assert!(throttle.admit(t0()), "the first report admits");
    }

    #[test]
    fn reports_inside_the_budget_are_refused_and_record_nothing() {
        // The quiet window: reports inside the budget answer false
        // and leave the last ADMISSION unchanged — the next
        // admission is judged against the emission, never against a
        // suppressed attempt.
        let start = t0();
        let mut throttle = Throttle::new(Duration::from_millis(100));
        assert!(throttle.admit(start), "the first report admits");
        assert!(
            !throttle.admit(start + Duration::from_millis(10)),
            "10 ms after the emission is inside the window"
        );
        assert!(
            !throttle.admit(start + Duration::from_millis(99)),
            "99 ms after the emission is still inside the window"
        );
        assert!(
            throttle.admit(start + Duration::from_millis(100)),
            "a full budget after the EMISSION admits — the suppressed \
             attempts did not push the window out"
        );
    }

    #[test]
    fn the_boundary_is_inclusive() {
        // `>=` is the rule's own edge: a report exactly one budget
        // after the last emission admits; one millisecond less
        // refuses. An off-by-one in the comparison reddens here.
        let start = t0();
        let mut throttle = Throttle::new(Duration::from_millis(100));
        assert!(throttle.admit(start));
        assert!(
            !throttle.admit(start + Duration::from_millis(99)),
            "one millisecond under the budget refuses"
        );
        assert!(
            throttle.admit(start + Duration::from_millis(100)),
            "exactly the budget admits"
        );
    }

    #[test]
    fn the_budgets_stay_their_own_d202_constants() {
        // D-202's ruling, pinned structurally: two literals for one
        // SYS-003 bound, each in its recorded home — scan's
        // `PROGRESS_MIN_INTERVAL` in `scan.rs` (tied to ALG-053's
        // walk), sync's `SYNC_PROGRESS_MIN_INTERVAL` in
        // `sync/progress.rs`. The throttle owns NO constant of its
        // own (no hidden third budget — every construction is fed a
        // caller's pinned constant), so moving, merging or adding a
        // budget literal reddens here.
        let files = crate::config_tests::workspace_rust_sources();
        assert!(
            !files.is_empty(),
            "the source walker must find the workspace sources"
        );
        // The constant needles are built from parts (the shared
        // helper): their homes are scan.rs and sync/progress.rs, so
        // their literals must not count this pin's own module.
        let scan_needle = crate::config_tests::joined_needle(&["const PROGRESS", "_MIN_INTERVAL"]);
        let sync_needle =
            crate::config_tests::joined_needle(&["const SYNC_PROGRESS", "_MIN_INTERVAL"]);
        let manifest_src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut scan_budget = Vec::new();
        let mut sync_budget = Vec::new();
        for file in &files {
            let name = file
                .file_name()
                .and_then(|name| name.to_str())
                .expect("file names must be UTF-8");
            if name.ends_with("_tests.rs") {
                continue;
            }
            let text =
                std::fs::read_to_string(file).expect("a listed source file must be readable");
            let stripped = crate::config_tests::strip_comments(&text);
            // D-637: the budget homes are normalized to the pins' `/`
            // spelling — a Windows checkout's display string renders
            // the same components with `\` (CI 49378217874).
            let home = |file: &std::path::Path| {
                file.strip_prefix(&manifest_src)
                    .map(crate::config_tests::relative_source_key)
                    .unwrap_or_else(|_| name.to_owned())
            };
            if stripped.contains(scan_needle.as_str()) {
                scan_budget.push(home(file));
            }
            if stripped.contains(sync_needle.as_str()) {
                sync_budget.push(home(file));
            }
        }
        assert_eq!(
            scan_budget,
            vec!["scan.rs".to_owned()],
            "scan's budget constant stays in scan.rs (D-202), each budget \
             pinned by its own literal test there"
        );
        assert_eq!(
            sync_budget,
            vec!["sync/progress.rs".to_owned()],
            "sync's budget constant stays in sync/progress.rs (D-202), each \
             budget pinned by its own literal test there"
        );
    }

    #[test]
    fn the_rate_rule_is_spelled_once_in_production_sources() {
        // The cluster's pin: the decision
        // (`duration_since(last) >= self.min_interval`) and the
        // bookkeeping field (`last_emit:`) appear in production
        // sources only here, counted per file so a same-file
        // duplicate reddens too. A reintroduced hand-rolled limiter
        // (the drift class the audit found: scan and sync spelling
        // the rule twice) reddens either map. The needles are built
        // from parts (the shared helper) so this pin's own literals
        // do not count this module — the counts the map asserts are
        // the production spellings' alone (the decision once, in
        // `admit`; the field twice, its declaration and its
        // initializer in `new`), so a rename or a deletion reddens
        // the map as well. Scanned with comments stripped over every
        // workspace source; `*_tests.rs` files are the house
        // exemption.
        let files = crate::config_tests::workspace_rust_sources();
        assert!(
            !files.is_empty(),
            "the source walker must find the workspace sources"
        );
        let decision_needle =
            crate::config_tests::joined_needle(&["duration_since(last)", " >= self.min_interval"]);
        let field_needle = crate::config_tests::joined_needle(&["last", "_emit:"]);
        let mut decision_hits = std::collections::BTreeMap::new();
        let mut field_hits = std::collections::BTreeMap::new();
        for file in &files {
            let name = file
                .file_name()
                .and_then(|name| name.to_str())
                .expect("file names must be UTF-8");
            if name.ends_with("_tests.rs") {
                continue;
            }
            let text =
                std::fs::read_to_string(file).expect("a listed source file must be readable");
            let stripped = crate::config_tests::strip_comments(&text);
            let decisions = stripped.matches(decision_needle.as_str()).count();
            if decisions > 0 {
                decision_hits.insert(name.to_owned(), decisions);
            }
            let fields = stripped.matches(field_needle.as_str()).count();
            if fields > 0 {
                field_hits.insert(name.to_owned(), fields);
            }
        }
        assert_eq!(
            decision_hits,
            std::collections::BTreeMap::from([("throttle.rs".to_owned(), 1)]),
            "the admission decision is spelled exactly once, in throttle.rs"
        );
        assert_eq!(
            field_hits,
            std::collections::BTreeMap::from([("throttle.rs".to_owned(), 2)]),
            "the last-emission bookkeeping lives only in throttle.rs — the \
             field's declaration and its initializer, two spellings of one \
             fact"
        );
    }
}
