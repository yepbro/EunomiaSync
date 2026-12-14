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
//! What deliberately does NOT route through here (D-628's
//! rulings): the *optional* probes — plugin-liveness
//! predicates, RAII `Drop` cleanups and the dirty commit hook's
//! background read answer by option and have no wire to answer
//! on; the panicking internal lookups (`app.state::<T>()` in
//! the services, where `setup` managed the type before anything
//! could fail and the site documents the broken-fixture
//! panic); and the DB-row invariant refusals
//! (`SyncRunRowMissing`, the fingerprint refusals), which are
//! not managed-state lookups. The `app_support.rs` accessors
//! (`data_root`, `managed_db`, `managed_sync_flag`) are the
//! recorded residual: that file was parallel-owned in T-633's
//! window, so its three constructions stay until the follow-up
//! re-points them here (the unity pin in `errors_tests.rs`
//! exempts that one path by name).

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
}
