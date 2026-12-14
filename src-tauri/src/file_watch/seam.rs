//! The caller-facing seams of the watch service: the
//! fire-and-forget after-sync trigger and the one bounded awaited
//! mutation seam. The service-wide docs live in the parent module.

use tauri::{AppHandle, Manager, Runtime};

use crate::app_support::managed_db;
use crate::errors::{AppError, d037_fallback};

use super::{Command, FileWatchState, ProjectFileChange};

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
/// arm ([`crate::logging::file_watch_pass_failed`], D-155's every-error-once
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
/// [`FileWatchState`]'s budget ([`super::MUTATION_REFRESH_BUDGET`] in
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
    //! The seam's two not-answering answers, pinned as full
    //! envelopes (moved verbatim, D-626).

    use super::*;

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
}
