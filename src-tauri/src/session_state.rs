//! The one session-state access home (T-633, DECISIONS.md D-628):
//! the managed types the `setup` hook publishes stay individual
//! (`lib.rs` manages each concrete type, and the consumers read
//! them through tauri's type-keyed state), but the two access
//! policies every consumer shares live here and only here —
//! [`SessionState::missing`], the error-answering managed-state
//! lookup, and [`SessionState::lock_recovering`], the one
//! std-mutex poison policy. Before this module the
//! missing-state answer was spelled at nine sites (the audit's
//! count: the `app_support` accessors, `session_paths`'s
//! `managed_session`, the scan/sync wrappers and six inline
//! updater sites) and the poison answer at two dozen
//! `.lock().expect(...)` sites beside three recover spellings;
//! a drift in either policy had to be edited site by site.
//!
//! Since T-638 (D-633) the home also carries the cancel-slot
//! CORE the two managed cancel slots share —
//! [`CancelLatch`] + [`CancelSlotCore`]: the publish-set-if-empty,
//! current-read, clear-by-identity and unconditional re-assertion
//! laws both slots spelled twice. The TYPES stay separate (D-153:
//! the scan token is the walker's own primitive, the sync token
//! D-138's, and their latches never couple) — each slot wraps a
//! core over its own token; the leases stay separate too.
//!
//! What deliberately does NOT route through here (D-628's
//! rulings): the *optional* probes — plugin-liveness
//! predicates, RAII `Drop` cleanups and the dirty commit hook's
//! background read answer by option and have no wire to answer
//! on; the panicking internal lookups (`app.state::<T>()` in
//! the remaining services, where `setup` managed the type before
//! anything could fail and the site documents the broken-fixture
//! panic — the `file_watch` service's lookups joined the
//! missing-state home in T-738/D-662); and the DB-row invariant
//! refusals
//! (`SyncRunRowMissing`, the fingerprint refusals), which are
//! not managed-state lookups. The `app_support.rs` accessors
//! (`data_root`, `managed_db`, `managed_sync_flag`) were the
//! recorded residual of T-633 — that file was parallel-owned in
//! its window; T-737 re-pointed all three here, so the unity pin
//! in `errors_tests.rs` no longer exempts any path.

use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Manager, Runtime};

use crate::errors::{AppError, d037_fallback};
use crate::logging;

/// The session-state access point: the namespace every
/// managed-state consumer routes its two shared policies
/// through. A unit struct on purpose — the home is the type,
/// the policies are associated functions, and there is no
/// per-app value to carry (the app handle rides each call).
pub(crate) struct SessionState;

impl SessionState {
    /// The managed state `T`, or the honest missing-state
    /// answer (the D-037 fallback posture, D-274/D-388): the
    /// recorded `E_DB_LOCKED` envelope with the caller's
    /// class-only `label` (the `os_kind`, e.g.
    /// `"UpdateCancelSlotMissing"`) and `message` — not a
    /// panic, and not a silent default.
    ///
    /// Every site managed before anything can fail in `setup`
    /// (the states this answers for), so absence is an
    /// uninitialized-app wiring bug; the answer names it on the
    /// wire instead of aborting the command. The returned
    /// [`tauri::State`] derefs to `&T`, so callers use the seam
    /// directly. Both literals stay at the call site — they are
    /// the site's own diagnostic, pinned byte-identical by the
    /// landed label/message tests (D-628 reading B1).
    ///
    /// `T` is the first generic parameter on purpose: the call
    /// sites spell the managed type plus `_` for the runtime
    /// (`missing::<ScanCancelSlot, _>`), with `R` inferred from
    /// the app handle argument — a one-argument turbofish would
    /// be E0107 (rustc rejects partial generic-argument lists;
    /// the D-628 addendum records the corrected order).
    pub(crate) fn missing<'a, T: Send + Sync + 'static, R: Runtime>(
        app: &'a AppHandle<R>,
        label: &'static str,
        message: &'static str,
    ) -> Result<tauri::State<'a, T>, AppError> {
        app.try_state::<T>()
            .ok_or_else(|| d037_fallback(label, message))
    }

    /// Locks `mutex`, recovering from poison (the one poison
    /// policy, D-628 reading B2): a poisoned lock means an
    /// earlier holder panicked inside its short synchronous
    /// section over plain data, so the guard is recovered with
    /// `into_inner`, the poison is cleared (the failure it
    /// described has been handled — a later plain `lock()` must
    /// not keep seeing it), and the recovery is logged through
    /// the facade with the caller's static class `label`
    /// (rule 8: a literal at every site, never stored text).
    ///
    /// This is `db.rs`'s executor form (recover + clear,
    /// D-037) plus the log line the card asked for; the log
    /// goes through [`logging::mutex_poison_recovered`]
    /// because the SEC-008 pin keeps tracing construction in
    /// the logging family. The guard's region is the caller's
    /// existing one — this helper changes only who answers a
    /// poisoned lock, never how long any guard is held.
    pub(crate) fn lock_recovering<'a, T>(
        mutex: &'a Mutex<T>,
        label: &'static str,
    ) -> MutexGuard<'a, T> {
        match mutex.lock() {
            Ok(guard) => guard,
            Err(poisoned) => Self::recover_poisoned(mutex, label, poisoned),
        }
    }

    /// The recovery half of [`Self::lock_recovering`], shared
    /// with the one condvar-wait site whose `wait` re-acquires
    /// the same mutex and can meet the same poison
    /// (`SyncWriteGate::wait_quiet`): clear the poison, log the
    /// recovery, and hand back the guard. One clear, one log
    /// line, one form — the wait site must not grow a second
    /// spelling of the policy.
    pub(crate) fn recover_poisoned<'a, T>(
        mutex: &'a Mutex<T>,
        label: &'static str,
        poisoned: std::sync::PoisonError<MutexGuard<'a, T>>,
    ) -> MutexGuard<'a, T> {
        mutex.clear_poison();
        logging::mutex_poison_recovered(label);
        poisoned.into_inner()
    }
}

// ---------------------------------------------------------------------------
// The cancel-slot core (T-638, D-633) — the machinery BOTH managed
// cancel slots spell, over a token type the slots keep separate.
// ---------------------------------------------------------------------------

/// Identity of a cancel latch: whether two token spellings share
/// one latch. The two production token types answer differently —
/// the scan slot publishes the walker's own
/// `Arc<eunomia_fs::scan::CancelToken>` (identity IS the `Arc`), the
/// sync slot its own `CancelToken` (identity is the inner
/// `Arc<AtomicBool>`) — and the impls live beside their types
/// (`scan.rs`, `sync/state.rs`). The trait is what lets
/// [`CancelSlotCore`] compare whatever it holds: the identity law
/// ("no run's exit can unpublish another's token", D-147) is
/// spelled once, over any token.
pub(crate) trait CancelLatch: Clone {
    /// Whether `self` and `other` are two spellings of one latch —
    /// identity, not value equality.
    fn shares_latch(&self, other: &Self) -> bool;
}

/// The managed cancel-slot CORE (T-638, D-633): the token holder
/// behind both `ScanCancelSlot` and `SyncCancelSlot`, carrying the
/// laws the audit found spelled twice — publish-set-if-empty (the
/// single-step guard: a second start never evicts a live token),
/// the current read, clear-by-identity (a lease that lost the
/// race clears nothing), and the unconditional re-assertion
/// (`publish_owned`, D-549/T-636's flag-holder law). The TYPES
/// stay separate (D-153): each slot wraps a core over its own
/// token, and the leases stay each slot's own. Every method locks
/// through the one poison policy with the slot's own static label,
/// so a poisoned core recovers exactly the way the hand-rolled
/// slots did — the label is stored once, byte-identical to the
/// per-method literals it replaces.
///
/// The guard never crosses an await (each method body is one lock,
/// the D-628 discipline); `T` is plain data behind the mutex.
#[derive(Debug)]
pub(crate) struct CancelSlotCore<T> {
    /// The live token, or `None` when no run/scan is live.
    token: Mutex<Option<T>>,
    /// The poison-diagnostics label — the slot's own type name
    /// (rule 8: a literal, never stored text).
    label: &'static str,
}

impl<T: CancelLatch> CancelSlotCore<T> {
    /// An empty core with the slot's poison label.
    pub(crate) fn new(label: &'static str) -> Self {
        Self {
            token: Mutex::new(None),
            label,
        }
    }

    /// Publishes `token` only when the core is EMPTY, answering
    /// whether THIS caller won it: the single-step guard — the
    /// live holder's publisher wins, a concurrent second start is
    /// refused by the caller, and nothing here can evict a live
    /// token (D-147's set-if-empty law).
    pub(crate) fn publish_if_empty(&self, token: &T) -> bool {
        let mut slot = SessionState::lock_recovering(&self.token, self.label);
        if slot.is_none() {
            *slot = Some(token.clone());
            true
        } else {
            false
        }
    }

    /// The flag holder's re-assertion (D-549/T-636's law): stores
    /// `token` UNCONDITIONALLY, over whatever a losing start's
    /// pre-take publish left. Only the flag holder reaches the
    /// call — that discipline is the WRAPPER's to enforce (the
    /// sync slot's docs carry it); the core supplies the one
    /// spelling of the store.
    pub(crate) fn publish_owned(&self, token: &T) {
        *SessionState::lock_recovering(&self.token, self.label) = Some(token.clone());
    }

    /// The live token, if one is published — the cancel command's
    /// read (the clone shares the latch: cancelling it IS
    /// cancelling the holder's).
    pub(crate) fn current(&self) -> Option<T> {
        SessionState::lock_recovering(&self.token, self.label).clone()
    }

    /// Clears the core only while it still holds exactly `token`'s
    /// latch — a lease that published nothing (or lost the
    /// re-assertion) clears nothing, so no exit unpublishes
    /// another's token. `on_clear`, when invoked, runs INSIDE the
    /// same critical section — the sync slot's point-of-no-return
    /// flag resets there, so the clear and the reset stay one
    /// atomic step against a concurrent `publish_owned`: a new
    /// holder can never land between the old holder's clear and
    /// its flag reset and have the reset wipe the new run's mark
    /// (the race an outside-the-lock reset would open, however
    /// narrow). Scan passes `|| {}` — no extra state.
    pub(crate) fn clear_if_current(&self, token: &T, on_clear: impl FnOnce()) {
        let mut slot = SessionState::lock_recovering(&self.token, self.label);
        if slot
            .as_ref()
            .is_some_and(|current| current.shares_latch(token))
        {
            *slot = None;
            on_clear();
        }
    }
}

#[cfg(test)]
mod tests {
    //! The access home's behavior pins (T-633): `missing`'s two
    //! arms against independent literals (the D-037 envelope —
    //! `E_DB_LOCKED`, the caller's label and message verbatim,
    //! `os_code: null`), and `lock_recovering` against a real
    //! poisoned mutex (a panicking holder thread): the guard
    //! comes back with its pre-panic value, and the poison is
    //! cleared, so a following plain `lock()` succeeds. Dropping
    /// `clear_poison` from the helper reddens the second
    /// assertion; answering the wrong envelope reddens the
    /// first — each pin is falsifiable against its own mutation.
    use super::*;
    use crate::errors::ErrorCode;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    /// A stand-in managed type for the accessor pins: the lookup
    /// is generic over the managed type, so the pin's type is its
    /// own, never a production state's (a production type's
    /// fields would couple the pin to that state's shape).
    struct Probe(u32);

    fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        mock_builder()
            .build(mock_context(noop_assets()))
            .expect("the mock app must build")
    }

    #[test]
    fn missing_answers_the_d037_envelope_with_the_callers_label_and_message() {
        let app = mock_app();

        let error = match SessionState::missing::<Probe, _>(
            app.handle(),
            "ProbeMissing",
            "the probe state was not managed at startup",
        ) {
            Ok(_) => panic!("a stateless app cannot answer the probe state"),
            Err(error) => error,
        };

        assert_eq!(error.code, ErrorCode::DbLocked);
        assert_eq!(error.message_key, "errors.db_locked");
        assert!(error.params.is_empty(), "no params ride the fallback");
        let details = error.details.expect("the fallback carries details");
        assert_eq!(details.os_code, None);
        assert_eq!(details.os_kind.as_deref(), Some("ProbeMissing"));
        assert_eq!(
            details.os_message.as_deref(),
            Some("the probe state was not managed at startup"),
            "the caller's diagnostic travels verbatim"
        );
    }

    #[test]
    fn missing_returns_the_managed_state_when_it_is_managed() {
        let app = mock_app();
        app.manage(Probe(7));

        let state = SessionState::missing::<Probe, _>(
            app.handle(),
            "ProbeMissing",
            "the probe state was not managed at startup",
        )
        .expect("a managed probe answers its state");
        assert_eq!(state.0, 7, "the managed value itself comes back");
    }

    #[test]
    fn lock_recovering_recovers_a_poisoned_mutex_and_clears_the_poison() {
        let mutex = std::sync::Arc::new(Mutex::new(41_u32));
        let poisoner = {
            let mutex = std::sync::Arc::clone(&mutex);
            std::thread::spawn(move || {
                let _guard = mutex.lock().expect("the holder locks");
                panic!("the poison probe panics while holding the lock");
            })
        };
        assert!(
            poisoner.join().is_err(),
            "the holder thread must actually have panicked"
        );

        let guard = SessionState::lock_recovering(&mutex, "TestPoisonProbe");
        assert_eq!(
            *guard, 41,
            "the recovered guard carries the pre-panic value"
        );
        drop(guard);

        assert_eq!(
            *mutex.lock().expect("the poison must be cleared"),
            41,
            "a plain lock succeeds after the recovery cleared the poison"
        );
    }

    // -------------------------------------------------------------------
    // The cancel-slot core (T-638, D-633): the shared laws over a
    // probe latch, and the cluster's structural pins — the core's
    // spellings exactly once here, the two slot types and their
    // leases still separate (D-153).
    // -------------------------------------------------------------------

    /// A stand-in latch for the core's law battery: identity is the
    /// `Arc`, the scan token's own rule. Never a production state's
    /// type (the `Probe` discipline above).
    #[derive(Clone)]
    struct LatchProbe(std::sync::Arc<std::sync::atomic::AtomicBool>);

    impl LatchProbe {
        fn fresh() -> Self {
            Self(std::sync::Arc::new(std::sync::atomic::AtomicBool::new(
                false,
            )))
        }
    }

    impl CancelLatch for LatchProbe {
        fn shares_latch(&self, other: &Self) -> bool {
            std::sync::Arc::ptr_eq(&self.0, &other.0)
        }
    }

    #[test]
    fn the_first_publish_wins_and_a_second_never_evicts_it() {
        // D-147's set-if-empty law, at the core: the first token
        // publishes, a concurrent second start's token is refused
        // (the caller answers for it), and the live token is still
        // the FIRST's — an eviction would unpublish a live run.
        let core: CancelSlotCore<LatchProbe> = CancelSlotCore::new("ProbeSlot");
        let first = LatchProbe::fresh();
        let second = LatchProbe::fresh();

        assert!(
            core.publish_if_empty(&first),
            "the first publisher wins the empty core"
        );
        assert!(
            !core.publish_if_empty(&second),
            "a second publisher is refused while a token is live"
        );
        let current = core.current().expect("a token is published");
        assert!(
            current.shares_latch(&first),
            "the live token is still the first publisher's"
        );
    }

    #[test]
    fn publish_owned_stores_unconditionally() {
        // D-549/T-636's re-assertion law: the flag holder's store
        // overwrites whatever a losing start's pre-take publish
        // left (the wrapper's discipline decides WHO may call; the
        // core supplies the one spelling of the store).
        let core: CancelSlotCore<LatchProbe> = CancelSlotCore::new("ProbeSlot");
        let loser = LatchProbe::fresh();
        let holder = LatchProbe::fresh();
        core.publish_if_empty(&loser);
        core.publish_owned(&holder);
        let current = core.current().expect("a token is published");
        assert!(
            current.shares_latch(&holder),
            "the unconditional store holds the holder's token"
        );
    }

    #[test]
    fn the_clear_runs_only_for_the_own_latch_and_announces_itself() {
        // D-147's identity law: a lease clears the core only while
        // it still holds exactly its OWN latch; the `on_clear`
        // callback runs iff the clear ran — inside the same
        // critical section, the sync slot's flag-reset contract.
        let core: CancelSlotCore<LatchProbe> = CancelSlotCore::new("ProbeSlot");
        let own = LatchProbe::fresh();
        let foreign = LatchProbe::fresh();
        core.publish_if_empty(&own);

        let mut foreign_cleared = false;
        core.clear_if_current(&foreign, || foreign_cleared = true);
        assert!(
            !foreign_cleared,
            "a foreign token's clear is a no-op — the callback did not run"
        );
        assert!(
            core.current().is_some(),
            "the foreign clear left the live token published"
        );

        let mut own_cleared = false;
        core.clear_if_current(&own, || own_cleared = true);
        assert!(own_cleared, "the own token's clear ran the callback");
        assert!(
            core.current().is_none(),
            "the own token's clear emptied the core"
        );

        // The empty core: a re-send clears nothing, announces
        // nothing (the converging no-op).
        let mut re_cleared = false;
        core.clear_if_current(&own, || re_cleared = true);
        assert!(!re_cleared, "a clear over an empty core announces nothing");
    }

    #[test]
    fn the_on_clear_callback_runs_inside_the_clears_critical_section() {
        // D-633 reading 8's contract, pinned at the seam it exists
        // for: the closure runs while the core's own guard is still
        // HELD, so a same-thread `try_lock` on the token mutex
        // answers `WouldBlock` from inside the callback — the
        // atomicity sync's flag reset rides (a new run's
        // `publish_owned` cannot interleave between the clear and
        // the callback). The falsifiable mutation: moving the
        // `on_clear()` call after the guard drops makes the
        // `try_lock` succeed and this pin red.
        let core: CancelSlotCore<LatchProbe> = CancelSlotCore::new("ProbeSlot");
        let own = LatchProbe::fresh();
        core.publish_if_empty(&own);
        let mut ran_under_the_guard = false;
        core.clear_if_current(&own, || {
            ran_under_the_guard = matches!(
                core.token.try_lock(),
                Err(std::sync::TryLockError::WouldBlock)
            );
        });
        assert!(
            ran_under_the_guard,
            "the callback ran while the core's guard was still held — \
             an outside-the-lock callback answers the try_lock with Ok"
        );
        assert!(core.current().is_none(), "the clear itself landed");
    }

    #[test]
    fn the_cancel_slot_machinery_is_spelled_once_and_the_types_stay_separate() {
        // The cluster's structural pin (the acceptance's "grep the
        // duplicates per cluster"): the core's set-if-empty and
        // clear spellings appear in production sources only here,
        // counted per file so a same-file duplicate reddens too, and
        // the two slot TYPES plus their two lease types still exist
        // in their D-153 homes (a merged slot or lease type reddens
        // the type half). All six needles are built from parts (the
        // shared helper): their literal spellings must not count
        // this pin's own module, so the counts the maps assert are
        // the production spellings' alone — a rename or a deletion
        // reddens them as well. Scanned with comments stripped over
        // every workspace source; `*_tests.rs` files are the house
        // exemption.
        let files = crate::config_tests::workspace_rust_sources();
        assert!(
            !files.is_empty(),
            "the source walker must find the workspace sources"
        );
        let manifest_src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let set_if_empty_needle = crate::config_tests::joined_needle(&["slot.", "is_none()"]);
        let clear_store_needle = crate::config_tests::joined_needle(&["*slot", " = None"]);
        let scan_slot_needle = crate::config_tests::joined_needle(&["struct Scan", "CancelSlot"]);
        let sync_slot_needle = crate::config_tests::joined_needle(&["struct Sync", "CancelSlot"]);
        let scan_lease_needle = crate::config_tests::joined_needle(&["struct Scan", "Lease"]);
        let sync_lease_needle = crate::config_tests::joined_needle(&["struct Cancel", "Lease"]);
        let mut set_if_empty = std::collections::BTreeMap::new();
        let mut clear_store = std::collections::BTreeMap::new();
        let mut scan_slot = std::collections::BTreeMap::new();
        let mut sync_slot = std::collections::BTreeMap::new();
        let mut scan_lease = std::collections::BTreeMap::new();
        let mut sync_lease = std::collections::BTreeMap::new();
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
            // The TYPE needles name the two slot homes as paths
            // relative to the app layer's src root, so a hit outside
            // it (none expected) still names its own place honestly.
            // D-637: the home key is normalized to the pins' `/`
            // spelling — a Windows checkout's display string renders
            // the same components with `\` (CI 49378217874).
            let home = file
                .strip_prefix(&manifest_src)
                .map(crate::config_tests::relative_source_key)
                .unwrap_or_else(|_| name.to_owned());
            for (needle, hits) in [
                (&set_if_empty_needle, &mut set_if_empty),
                (&clear_store_needle, &mut clear_store),
                (&scan_slot_needle, &mut scan_slot),
                (&sync_slot_needle, &mut sync_slot),
                (&scan_lease_needle, &mut scan_lease),
                (&sync_lease_needle, &mut sync_lease),
            ] {
                let count = stripped.matches(needle.as_str()).count();
                if count > 0 {
                    hits.insert(home.clone(), count);
                }
            }
        }
        assert_eq!(
            set_if_empty,
            std::collections::BTreeMap::from([("session_state.rs".to_owned(), 1)]),
            "the set-if-empty publish law is spelled exactly once, in the core"
        );
        assert_eq!(
            clear_store,
            std::collections::BTreeMap::from([("session_state.rs".to_owned(), 1)]),
            "the clear-by-identity store is spelled exactly once, in the core"
        );
        assert_eq!(
            scan_slot,
            std::collections::BTreeMap::from([("scan.rs".to_owned(), 1)]),
            "the scan cancel slot type stays its own (D-153)"
        );
        assert_eq!(
            sync_slot,
            std::collections::BTreeMap::from([("sync/state.rs".to_owned(), 1)]),
            "the sync cancel slot type stays its own (D-153)"
        );
        assert_eq!(
            scan_lease,
            std::collections::BTreeMap::from([("scan.rs".to_owned(), 1)]),
            "the scan lease stays its own type (D-153)"
        );
        assert_eq!(
            sync_lease,
            std::collections::BTreeMap::from([("sync/state.rs".to_owned(), 1)]),
            "the sync lease stays its own type (D-153)"
        );
    }
}
