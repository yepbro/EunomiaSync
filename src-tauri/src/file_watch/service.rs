//! The service half of the watch service: the availability slot,
//! the pump thread's mapping, the re-arm follow-up scheduler, and
//! the single consumer task that serializes every pass. The
//! service-wide docs live in the parent module.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Runtime};
use tauri_specta::Event;

use eunomia_fs::watcher::{TargetWatcher, WatchEvent, WatcherInitError};

use crate::availability::ProjectAvailabilityEvent;
use crate::logging;
use crate::session_state::SessionState;

use super::pass::refresh_pass;
use super::{Command, FileWatchState};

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
/// anchor ([`super::BUS_CAPACITY`]). The single implementation of the arm:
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
pub(super) fn release_availability_slot(slot: &AtomicBool) {
    slot.store(false, Ordering::Release);
}

/// Subscribes to T-079's `state://project-availability` event: every
/// diff requests a refresh through the availability slot
/// ([`arm_availability_refresh`] — the P3-5 last-wins
/// coalescing), so the watch set follows folders that die and return
/// (SYS-007's add/remove rule) while a burst of diffs collapses into
/// ONE outstanding permit and a wave arriving mid-pass re-triggers a
/// fresh pass. Called by the shared session tail (D-186) BEFORE the
/// startup availability recheck is spawned —
/// Rust listeners deliver synchronously inside `emit`, so a listener
/// registered earlier cannot miss the session's first verdicts.
///
/// The managed state is resolved once through [`SessionState::missing`]
/// (the reading-A lookup edge). A missing state cannot register a
/// listener: the D-037 envelope is reported through the dedicated
/// [`logging::file_watch_state_missing`] edge (T-765 — no pass ran and
/// no trigger was queued) and the call returns without a listener,
/// never a panic.
pub(crate) fn listen_availability<R: Runtime>(app: &AppHandle<R>) {
    // The capture is the slot flag and the bus sender, cloned out of
    // the managed state — never the AppHandle itself: the closure
    // lives in the manager's listener map, and a captured handle
    // would cycle the manager through it (the round-1 review's
    // P3-3) — the Sender-only capture the pre-slot shape had, plus
    // the flag the slot needs.
    let state = match SessionState::missing::<FileWatchState, R>(
        app,
        "FileWatchStateMissing",
        "the file-watch state was not managed at startup",
    ) {
        Ok(state) => state,
        Err(error) => {
            logging::file_watch_state_missing(&error);
            return;
        }
    };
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
/// file — the partial re-read's input, SYS-008's noise filter. A
/// `DirRemoved` delivery (T-695: the watched directory's own removal,
/// carrying the watched-name paths it served) becomes the dedicated
/// `DirRemoved` command, whose arm re-arms through a full pass — a
/// partial pass could not heal the dead watch (D-581's boundary).
/// The backend's LOST-EVENTS signal ([`WatchEvent::Backend`], SYS-010: an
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
/// anchor — see [`super::BUS_CAPACITY`]), and a CLOSED bus (the service task
/// gone at app teardown) drops it too — never a panic, the same
/// delivery-while-the-consumer-lives contract as the watcher's sink.
/// The pump's permit is deliberately a plain `Refresh`, never the
/// availability variant: it must not release the slot whose permit
/// may still be queued (the identity rule — the round-1 review's
/// P2-1).
fn pump_event(event: WatchEvent, trigger: &tauri::async_runtime::Sender<Command>) {
    let command = match event {
        WatchEvent::Changed(path) | WatchEvent::Removed(path) => Command::FilesChanged(vec![path]),
        WatchEvent::DirRemoved(paths) => Command::DirRemoved(paths),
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
/// permit (the [`super::BUS_CAPACITY`] contract — the next anchor
/// re-derives without loss), a closed bus (teardown) drops it
/// silently, and a FAILED pass is the service loop's own §10 line
/// (D-155's every-error-once — the `Refresh` arm the command
/// lands in). `delay` is the caller's: production passes
/// [`FileWatchState`]'s [`super::REARM_FOLLOW_UP_DELAY`]; the tests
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

/// The tests' stop extraction (T-342): the one `#[cfg(test)]` arm of
/// this file's production region. The outer `Option` separates "a
/// stop arrived" from "an ack is owed": a `Shutdown` whose `done` is
/// `None` is the documented fire-and-forget stop and still stops the
/// task — only the ack differs (the round-1 review's P2-1). In
/// production the `Shutdown` variant does not exist, so this answers
/// `None` and the loops' wildcard arms are unreachable; under test it
/// hands the ack state to the loop, which then drops everything it
/// holds before answering (the tail below). Extracted so the
/// production loop in [`spawn_service`] carries no `cfg(test)` branch
/// of its own (D-626). The wildcard cost (round-1 P3-1): a future
/// production variant would also land here and be swallowed, so the
/// loop matches every production variant above the wildcard and the
/// source pin asserts they stay matched.
fn stop_ack_of(command: &Command) -> Option<Option<tauri::async_runtime::Sender<()>>> {
    match command {
        #[cfg(test)]
        Command::Shutdown { done } => Some(done.clone()),
        _ => None,
    }
}

/// Spawns the service: the fs watcher (failure to start it degrades —
/// no watching this session, the launch unaffected, SYS-010's
/// no-crash posture; the diagnostic line is
/// [`logging::file_watch_init_failed`], logged by the `lib.rs`
/// degrade arm), the pump thread that turns debounced
/// [`WatchEvent`]s into commands, and the single consumer task that
/// serializes every pass (the no-ticket guarantee of the diff
/// contract). The startup `Refresh` permit is dropped at the service
/// task's start, before its loop's first receive — the permit cannot
/// race that receive, and the pump thread and startup permit begin
/// only after the task has resolved the managed state through
/// [`SessionState::missing`] (T-738 reading A1; a missing state
/// reports the D-037 envelope through the dedicated
/// [`logging::file_watch_state_missing`] edge — T-765, no pass ran —
/// and ends the task).
///
/// # Errors
///
/// [`WatcherInitError`] when the watcher backend cannot be
/// constructed: nothing is spawned, the bus's receiving half is
/// dropped (later `try_send`s fail silently — the intended degrade).
#[allow(unreachable_patterns)]
pub(crate) fn spawn_service<R: Runtime>(
    app: AppHandle<R>,
    commands: tauri::async_runtime::Receiver<Command>,
    debounce: Duration,
) -> Result<(), WatcherInitError> {
    let (event_sender, event_receiver) = std::sync::mpsc::channel::<WatchEvent>();
    let watcher = Arc::new(Mutex::new(TargetWatcher::new(debounce, event_sender)?));

    let service_watcher = Arc::clone(&watcher);
    tauri::async_runtime::spawn(async move {
        // The managed state is resolved once at the task's start through
        // `SessionState::missing` (the reading-A lookup edge) and carried
        // as the borrow handle through the whole service loop; a missing
        // state reports the D-037 envelope through the dedicated
        // `file_watch_state_missing` edge (T-765 — no pass ran and no
        // trigger was queued) and ends the task, dropping the receiver,
        // watcher and channel — the same degrade as a refused watcher
        // start, never a panic.
        let state = match SessionState::missing::<FileWatchState, R>(
            &app,
            "FileWatchStateMissing",
            "the file-watch state was not managed at startup",
        ) {
            Ok(state) => state,
            Err(error) => {
                logging::file_watch_state_missing(&error);
                return;
            }
        };
        // The startup Refresh permit is dropped before the loop's first
        // receive (the dirty service's precedent: it cannot race that
        // first `recv`). The pump thread starts before the first pass's
        // `set_files` can arm any watch, so no watch event can be lost:
        // the debouncer's closure delivers onto a std channel from its
        // own thread, and this thread is the async side's bridge. It
        // exits when the watcher drops (the channel closes) — with the
        // service task at app teardown, or never in between. The
        // event→command step itself lives in [`pump_event`], extracted
        // so the mapping is testable without notify's event thread (the
        // `dispatch` precedent, D-139).
        state.trigger(Command::Refresh { done: None });
        let pump_trigger = state.trigger.clone();
        std::thread::spawn(move || {
            while let Ok(event) = event_receiver.recv() {
                pump_event(event, &pump_trigger);
            }
        });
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
        // holds — see the tail below. Unconditional locals: the
        // production loop carries no `cfg(test)` branch (the stop
        // extraction is `stop_ack_of`'s, below).
        let mut stop_ack: Option<tauri::async_runtime::Sender<()>> = None;
        let mut stopping = false;
        'service: while let Some(command) = commands.recv().await {
            match command {
                Command::Refresh { done } => {
                    let result =
                        refresh_pass(&app, state.inner(), &service_watcher, &mut by_path, None)
                            .await;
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
                    state.note_pass();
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
                    state.release_availability_refresh();
                    let result =
                        refresh_pass(&app, state.inner(), &service_watcher, &mut by_path, None)
                            .await;
                    // Fire-and-forget like the permit: the §10
                    // every-error line is this arm's own durable half
                    // (D-155).
                    if let Err(error) = &result {
                        logging::file_watch_pass_failed(error);
                    }
                    state.note_pass();
                    // A completed full pass pays the re-arm debt
                    // (D-581's coalescing flag).
                    rearm_follow_up_outstanding = false;
                }
                Command::DirRemoved(paths) => {
                    // T-695: the watched directory itself was removed
                    // (kernel DELETE_SELF / directory-level Remove) —
                    // its watch is dead, and only a full pass's
                    // `set_files` re-arms it (a partial pass cannot:
                    // D-581's boundary). Route the signal's
                    // watched-name paths through the current `by_path`
                    // table to the affected ids first — the consumer
                    // shape D-581's scheduler expects — and keep them
                    // for the follow-up decision after the rebuild.
                    // Deliberate asymmetry with the `FilesChanged` drain:
                    // this arm already runs a FULL pass, so a batch or a
                    // `Refresh` queued behind it converges on its own
                    // pass when the FIFO serves it next (the Refresh
                    // redundant but idempotent) — draining here would
                    // only duplicate the pass.
                    let affected: HashSet<String> = paths
                        .iter()
                        .filter_map(|path| by_path.get(path).cloned())
                        .collect();
                    logging::file_watch_dir_removed(paths.len());
                    let result =
                        refresh_pass(&app, state.inner(), &service_watcher, &mut by_path, None)
                            .await;
                    // Fire-and-forget like every watch-driven pass:
                    // the §10 every-error line is this arm's own
                    // durable half (D-155).
                    if let Err(error) = &result {
                        logging::file_watch_pass_failed(error);
                    }
                    state.note_pass();
                    // A completed full pass pays the re-arm debt
                    // (D-581's coalescing flag); the schedule below is
                    // therefore the ONE outstanding follow-up again.
                    rearm_follow_up_outstanding = false;
                    // An affected id absent from the rebuilt table
                    // had its root unavailable at pass time (the
                    // full pass excludes unavailable projects by
                    // SYS-007): arm ONE delayed full pass so a clone
                    // that lands shortly after the deletion still
                    // heals; a root already back (fast clone) is in
                    // the table and schedules nothing.
                    let covered: HashSet<&str> = by_path.values().map(String::as_str).collect();
                    let skipped = affected.iter().any(|id| !covered.contains(id.as_str()));
                    if skipped {
                        rearm_follow_up_outstanding = true;
                        schedule_rearm_follow_up(state.trigger.clone(), state.rearm_delay);
                    }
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
                    let mut dir_removed_paths: Vec<PathBuf> = Vec::new();
                    let mut refresh_seen = false;
                    let mut refresh_done = None;
                    while let Ok(next) = commands.try_recv() {
                        match next {
                            Command::FilesChanged(mut more) => all_paths.append(&mut more),
                            Command::DirRemoved(mut more) => {
                                // A watch-loss signal subsumes the
                                // partial batch too: its arm is the
                                // same full pass (T-695), with its
                                // own WARN and follow-up decision.
                                dir_removed_paths.append(&mut more);
                            }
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
                                state.release_availability_refresh();
                                break;
                            }
                            // A stop queued behind a file batch ends
                            // the task now; the batch's work is moot
                            // (the same `stop_ack_of` extraction as
                            // the top-level arm, D-626).
                            other => {
                                if let Some(done) = stop_ack_of(&other) {
                                    stop_ack = done;
                                    stopping = true;
                                    break 'service;
                                }
                            }
                        }
                    }
                    let affected_by_dir_removal: HashSet<String> = dir_removed_paths
                        .iter()
                        .filter_map(|path| by_path.get(path).cloned())
                        .collect();
                    if refresh_seen || !dir_removed_paths.is_empty() {
                        if !dir_removed_paths.is_empty() {
                            logging::file_watch_dir_removed(dir_removed_paths.len());
                        }
                        let result =
                            refresh_pass(&app, state.inner(), &service_watcher, &mut by_path, None)
                                .await;
                        // Same every-error-once rule as the Refresh
                        // arm: warn here only when no caller awaits
                        // the failure (D-155).
                        if let (Err(error), None) = (&result, refresh_done.as_ref()) {
                            logging::file_watch_pass_failed(error);
                        }
                        state.note_pass();
                        // A completed full pass pays the re-arm debt
                        // (D-581's coalescing flag); the schedule below
                        // is therefore the ONE outstanding follow-up.
                        rearm_follow_up_outstanding = false;
                        if !dir_removed_paths.is_empty() {
                            let covered: HashSet<&str> =
                                by_path.values().map(String::as_str).collect();
                            let skipped = affected_by_dir_removal
                                .iter()
                                .any(|id| !covered.contains(id.as_str()));
                            if skipped {
                                rearm_follow_up_outstanding = true;
                                schedule_rearm_follow_up(state.trigger.clone(), state.rearm_delay);
                            }
                        }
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
                        let result = refresh_pass(
                            &app,
                            state.inner(),
                            &service_watcher,
                            &mut by_path,
                            Some(&affected),
                        )
                        .await;
                        if let Err(error) = &result {
                            logging::file_watch_pass_failed(error);
                        }
                        state.note_pass();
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
                            schedule_rearm_follow_up(state.trigger.clone(), state.rearm_delay);
                        }
                    }
                }
                // The tests' stop command (T-342): its variant is
                // `#[cfg(test)]`-gated at the enum, so in production
                // this last wildcard arm is unreachable — the
                // extraction lives in `stop_ack_of`; the loop carries
                // no test branch (D-626).
                other => {
                    if let Some(done) = stop_ack_of(&other) {
                        stop_ack = done;
                        stopping = true;
                        break 'service;
                    }
                }
            }
        }
        // The stop's ack is answered LAST (T-342): the loop only ends
        // on a stop (or a bus that closed, where no ack exists), and
        // the caller awaits this before dropping its temp roots — so
        // the `AppHandle`, the watcher, the bus's receiving half and
        // the routing table are released first, not concurrently.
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

#[cfg(test)]
mod tests {
    //! The service halves: the pump's event→command mapping, the
    //! availability slot, the fault-signal survival, and the re-arm
    //! follow-up over the real service (moved verbatim, D-626).

    use std::collections::BTreeMap;
    use std::path::Path;

    use super::super::tests::{change, modified};
    use super::super::{
        BUS_CAPACITY, CLEAN, FileChangedEvent, MUTATION_REFRESH_BUDGET, ProjectFileChange,
        refresh_after_mutation,
    };
    use super::*;
    use eunomia_core::project::{BaseName, Scheme, target_file_name};
    use eunomia_fs::watcher::WatchRefusalKind;
    use tauri::Manager;

    #[test]
    fn an_availability_listener_without_the_state_reports_the_missing_edge() {
        // Reading A's fire-and-forget listener edge (T-738, D-662): a
        // stateless app cannot register the listener; the call reports
        // the D-037 missing-state envelope through the dedicated
        // `file_watch_state_missing` edge (T-765) and returns without
        // panicking.
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("the stateless mock app must build");
        let capture = crate::ipc_tests::WarnCapture::new();
        let subscriber = crate::ipc_tests::warn_capture_subscriber(&capture);

        tracing::subscriber::with_default(subscriber, || {
            listen_availability(app.handle());
        });

        let log = capture.text();
        assert!(
            log.contains("ERROR")
                && log.contains("code=\"E_DB_LOCKED\"")
                && log.contains("FileWatchStateMissing")
                && log.contains("the file-watch state was not managed at startup"),
            "the missing state must reach the file-watch state-missing edge with its \
             recorded label and sentence, got: {log}"
        );
        assert!(
            log.contains(
                "the file-watch state was not managed at startup; no pass ran and the \
                 trigger was skipped"
            ) && !log.contains("a file-watch pass failed"),
            "the listener missing-state site must log the dedicated edge's sentence, \
             never the pass-failure sentence, got: {log}"
        );
        assert_eq!(
            log.matches("FileWatchStateMissing").count(),
            1,
            "one call logs exactly one line, got: {log}"
        );
    }

    #[test]
    fn spawning_without_the_state_ends_the_task_and_drops_the_bus_receiver() {
        // Reading A's task-start missing-state edge (T-738, D-662): with
        // no FileWatchState managed, `spawn_service` builds the watcher
        // and the spawned task reports the missing state through the
        // dedicated `file_watch_state_missing` edge and returns,
        // dropping the command-bus receiver (and the watcher/channel)
        // instead of panicking or
        // looping forever. The failure direction: keeping the receiver
        // alive (e.g. falling through to the command loop) never closes
        // the cloned trigger before the deadline.
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("the stateless mock app must build");
        let (state, commands) = FileWatchState::new();
        let trigger = state.trigger.clone();
        drop(state);
        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher backend must start");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !trigger.is_closed() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(
            trigger.is_closed(),
            "the missing-state task must return and drop the bus receiver"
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
            Command::Refresh { .. }
            | Command::AvailabilityRefresh
            | Command::DirRemoved(_)
            | Command::Shutdown { .. } => {
                panic!("a file delivery must become a FilesChanged batch, not a Refresh");
            }
        }
    }

    #[test]
    fn a_dir_removed_event_becomes_a_dir_removed_command_with_its_watched_names() {
        // T-695's pump mapping: the directory-level removal signal
        // (carrying the watched-name file paths the dead directory
        // served) must land as the dedicated DirRemoved command —
        // routing it into FilesChanged would run only a partial pass
        // and leave the watch dead; folding it into Backend would
        // lose the by_path-routable paths and the WARN diagnostic.
        let watched = vec![
            PathBuf::from("/repo/AGENTS.md"),
            PathBuf::from("/repo/CLAUDE.md"),
        ];
        let (command, mut commands) = pumped(WatchEvent::DirRemoved(watched.clone()));
        match command {
            Command::DirRemoved(paths) => assert_eq!(
                paths, watched,
                "the signal's watched-name paths ride through unchanged"
            ),
            Command::Refresh { .. }
            | Command::AvailabilityRefresh
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
                panic!("a directory removal must become a DirRemoved command");
            }
        }
        assert!(
            commands.try_recv().is_err(),
            "one event forwards exactly one command"
        );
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
            Command::FilesChanged(_) | Command::DirRemoved(_) | Command::Shutdown { .. } => {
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
        pump_event(
            WatchEvent::DirRemoved(vec![PathBuf::from("/repo/AGENTS.md")]),
            &trigger,
        );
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
        // grounds — 100 ms is 100× a 1 ms task wake-up latency
        // and a quarter of the 400 ms delay. The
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
            Command::FilesChanged(_) | Command::DirRemoved(_) | Command::Shutdown { .. } => {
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
            Command::Refresh { .. }
            | Command::DirRemoved(_)
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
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
            Command::Refresh { .. }
            | Command::DirRemoved(_)
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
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
            Command::AvailabilityRefresh
            | Command::DirRemoved(_)
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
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
                Command::Refresh { .. }
                | Command::DirRemoved(_)
                | Command::FilesChanged(_)
                | Command::Shutdown { .. } => {}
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
                Command::Refresh { .. }
                | Command::DirRemoved(_)
                | Command::FilesChanged(_)
                | Command::Shutdown { .. } => noise += 1,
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
            Command::Refresh { .. }
            | Command::DirRemoved(_)
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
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
            Command::Refresh { .. }
            | Command::DirRemoved(_)
            | Command::FilesChanged(_)
            | Command::Shutdown { .. } => {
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

    /// T-695's acceptance proof over the real service and real inotify
    /// (Linux-gated): `rm -rf <repo> && git clone` — the watched
    /// directory is removed and a fresh one (new inode) takes its
    /// place before the debounced signal's pass runs. The kernel ends
    /// the old watch with `DELETE_SELF`; the watcher's new
    /// `DirRemoved` signal names the watched file path; the service's
    /// `DirRemoved` arm logs the WARN, runs ONE full pass whose
    /// `set_files` re-arms the new directory (the D-371 disarm-then-
    /// arm), and re-reads the verdict — the clone's target file is
    /// reported externally modified. The re-arm is proven in the
    /// direction that can fail: a later external edit must deliver a
    /// fresh partial pass through the NEW watch (the old inode's
    /// watch was dead; before the fix the signal delivered nothing at
    /// all and both waits time out).
    #[cfg(target_os = "linux")]
    #[test]
    fn a_fast_cloned_root_rearms_and_reclassifies_from_the_dir_removed_signal() {
        let (temp, app, commands) = watched_app_with_rearm_delay(TEST_REARM_DELAY);
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("D");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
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

        // Pass 1 — the startup full pass (clean, silent).
        crate::ipc_tests::wait_for_watch_passes(&app, 1);
        assert_eq!(state.pass_count(), 1, "the startup pass ran");
        assert!(
            event_rx.try_recv().is_err(),
            "a healthy never-synced startup is silent"
        );

        // The fast clone: the watched directory dies and a new inode
        // takes its place at the same path before the debounced signal
        // flushes. The old watch is dead (DELETE_SELF), so only the
        // DirRemoved signal can bring the service back to this root.
        std::fs::remove_dir_all(&repo).expect("removing the watched directory must work");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("recreating the repository folder and its .git entry must work");
        std::fs::write(&target, "A re-cloned tree's target file.\n")
            .expect("writing the re-cloned target must work");

        // Pass 2 — the DirRemoved signal's full pass: the recreated
        // root probes available, `set_files` re-arms the new inode,
        // and the re-read reports the clone's differing file.
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(
            state.pass_count(),
            2,
            "the dir-removed full pass ran (and no follow-up was armed)"
        );
        assert_eq!(
            next_event_changes(&event_rx),
            vec![change(&project_id, modified())],
            "the dir-removed full pass re-read the re-cloned tree and \
             reported its externally-modified target"
        );

        // The re-armed watch is alive: an edit after the pass reaches
        // the debounced partial path. Before the fix the watch stayed
        // dead on the old inode and this pass never ran.
        std::fs::write(&target, "An edit through the re-armed watch.\n")
            .expect("the post-rearm external edit must work");
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(
            state.pass_count(),
            3,
            "the re-armed watch delivered the post-clone edit"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    /// T-695's delayed half: the `DirRemoved` signal's full pass runs
    /// while the root is still GONE (the deletion landed alone), so
    /// the project is unavailable and excluded from the rebuilt table;
    /// the arm must schedule D-581's ONE delayed full pass under the
    /// shared coalescing flag. A clone that lands before the follow-up
    /// fires is then armed and classified without any anchor. Deleting
    /// the scheduling reddens the pass-3 wait (the dead watch and the
    /// unavailable root deliver nothing on their own).
    #[cfg(target_os = "linux")]
    #[test]
    fn a_dir_removed_signal_while_the_root_is_gone_schedules_the_delayed_rearm_follow_up() {
        let (temp, app, commands) = watched_app_with_rearm_delay(TEST_REARM_DELAY);
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("D");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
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

        // Pass 1 — the startup full pass (clean, silent).
        crate::ipc_tests::wait_for_watch_passes(&app, 1);
        assert_eq!(state.pass_count(), 1, "the startup pass ran");

        // The directory goes and stays gone at the signal's pass.
        std::fs::remove_dir_all(&repo).expect("removing the watched directory must work");
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(
            state.pass_count(),
            2,
            "the dir-removed full pass ran while the root was gone"
        );
        assert!(
            event_rx.try_recv().is_err(),
            "an unavailable root contributes no verdict and no event"
        );

        // The clone lands before the one-shot follow-up fires.
        std::fs::create_dir_all(repo.join(".git"))
            .expect("recreating the repository folder and its .git entry must work");
        std::fs::write(&target, "A clone that landed after the signal.\n")
            .expect("writing the re-cloned target must work");

        // Pass 3 — the delayed follow-up's full pass re-arms the root
        // and classifies the target.
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(
            state.pass_count(),
            3,
            "the delayed rearm follow-up pass ran"
        );
        assert_eq!(
            next_event_changes(&event_rx),
            vec![change(&project_id, modified())],
            "the follow-up full pass re-read the re-cloned tree"
        );

        // The follow-up's full pass re-armed the watch too.
        std::fs::write(&target, "An edit through the follow-up-rearmed watch.\n")
            .expect("the post-rearm external edit must work");
        crate::ipc_tests::wait_for_watch_passes(&app, 4);
        assert_eq!(
            state.pass_count(),
            4,
            "the follow-up's re-armed watch delivered the later edit"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    /// Review round 1 TA-P2: the `FilesChanged` drain's `DirRemoved`
    /// half. The service is provably blocked INSIDE pass 1 (the
    /// `FileChangedEvent` listener handshake), so a noise
    /// `FilesChanged` batch followed by a synthetic `DirRemoved` for
    /// the watched target are queued in that exact order before pass 1
    /// finishes (the root is unprobed by removing `.git`, which the
    /// watcher does not report — no real signal can race the branch):
    /// the next command is the noise batch, whose drain must
    /// accumulate the `DirRemoved` (not drop it into the stop-only
    /// wildcard), force the full pass (pass 2), see the unprobing root,
    /// and arm the D-581 delayed follow-up (pass 3 after `.git`
    /// returns). Deleting either the drain's accumulation arm or its
    /// follow-up decision reddens the pass-2 / pass-3 wait — the noise
    /// batch alone routes to no affected id and runs no pass at all.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_dir_removed_queued_behind_a_file_batch_is_drained_and_arms_the_follow_up() {
        let (temp, app, commands) = watched_app_with_rearm_delay(TEST_REARM_DELAY);
        let state = app.state::<FileWatchState>();
        let database = app.state::<crate::db::Db>().inner().clone();
        let repo = temp.path().join("repos").join("D");
        std::fs::create_dir_all(repo.join(".git"))
            .expect("creating the repository folder and its .git entry must work");
        let target = repo.join(target_file_name(Scheme::A, BaseName::AgentsMd));
        std::fs::write(&target, "A pre-existing file an editor left.\n")
            .expect("the pre-existing target must be writable");
        let project_id = seed_project(&database, &repo, "D");

        let (turn_tx, turn_rx) = std::sync::mpsc::channel::<()>();
        let (proceed_tx, proceed_rx) = std::sync::mpsc::channel::<()>();
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let listener_counter = Arc::clone(&counter);
        let recorded = Arc::new(Mutex::new(Vec::<FileChangedEvent>::new()));
        let recorded_sink = Arc::clone(&recorded);
        <FileChangedEvent as Event>::listen(&app, move |event| {
            recorded_sink
                .lock()
                .expect("the recorder lock is never poisoned in this test")
                .push(event.payload.clone());
            // Only pass 1's first observation blocks; later emissions
            // (the follow-up's diff) return at once.
            if listener_counter.fetch_add(1, Ordering::SeqCst) == 0 {
                let _ = turn_tx.send(());
                let _ = proceed_rx.recv();
            }
        });

        crate::file_watch::spawn_service(
            app.handle().clone(),
            commands,
            crate::ipc_tests::WATCH_DEBOUNCE,
        )
        .expect("the watcher must start");

        // The listener blocks INSIDE pass 1's emit (the blocking half,
        // by_path included, is already done): make the root unavailable
        // WITHOUT touching the watched directory (removing `.git` is
        // invisible to the watcher, so no real `DirRemoved` signal can
        // race this test), queue the noise batch then the synthetic
        // DirRemoved behind the live pass, and let pass 1 finish.
        assert_eq!(
            turn_rx.recv_timeout(TURN_DEADLINE),
            Ok(()),
            "pass 1's modified first observation emitted"
        );
        std::fs::remove_dir_all(repo.join(".git")).expect("removing the .git entry must work");
        state.trigger(Command::FilesChanged(vec![PathBuf::from(
            "/unroutable/noise",
        )]));
        state.trigger(Command::DirRemoved(vec![target.clone()]));
        proceed_tx
            .send(())
            .expect("the service must still be blocked in pass 1");

        // Pass 2 — the noise batch's drain found the DirRemoved behind
        // it and ran the full pass the pair forces (the noise alone
        // routes to no project and would run nothing; the watcher
        // itself is quiet because `.git` is not a watched name).
        crate::ipc_tests::wait_for_watch_passes(&app, 2);
        assert_eq!(
            state.pass_count(),
            2,
            "the drain's full pass ran for the queued DirRemoved"
        );

        // The root returns inside the shrunk follow-up window without
        // any watched-name write (only `.git` is restored): the drain's
        // follow-up decision must arm pass 3, whose full pass re-arms
        // and re-reads the pre-existing modified target.
        std::fs::create_dir_all(repo.join(".git")).expect("restoring the .git entry must work");
        crate::ipc_tests::wait_for_watch_passes(&app, 3);
        assert_eq!(
            state.pass_count(),
            3,
            "the drain's follow-up pass ran and re-read the restored root"
        );
        let events = recorded.lock().expect("the recorder lock").clone();
        assert!(
            events
                .iter()
                .any(|event| event.changes.contains(&change(&project_id, modified()))),
            "the follow-up pass reported the modified target again: {events:?}"
        );

        tauri::async_runtime::block_on(state.shutdown());
        drop(app);
        drop(temp);
    }

    #[test]
    fn the_production_loop_carries_no_test_shutdown_arm() {
        // D-626's pin: this file's production region (everything above
        // the tests module) carries exactly one `#[cfg(test)]` — the
        // `Shutdown` arm inside `stop_ack_of` — so the `spawn_service`
        // loop text stays free of test branches. Removing the gate
        // line or adding a `Shutdown` arm to the loop reddens this pin
        // (verified by mutation).
        let source = crate::config_tests::strip_comments(include_str!("service.rs"));
        let tests_at = source
            .find("\n#[cfg(test)]\nmod tests")
            .expect("the tests module follows the production region");
        let prod = &source[..tests_at];
        assert_eq!(
            prod.matches("#[cfg(test)]").count(),
            1,
            "the one gate: stop_ack_of's Shutdown arm"
        );
        assert_eq!(
            prod.matches("Command::Shutdown").count(),
            1,
            "the one gated arm"
        );
        let shutdown_at = prod
            .find("Command::Shutdown")
            .expect("the gated arm exists");
        let line_start = prod[..shutdown_at].rfind('\n').expect("a line start");
        let before_start = prod[..line_start].rfind('\n').map_or(0, |i| i + 1);
        assert_eq!(
            prod[before_start..line_start].trim(),
            "#[cfg(test)]",
            "the Shutdown arm sits immediately under its gate"
        );
        // The literal criterion (round-1 P2-3): `spawn_service`'s own
        // body — the last production item, so everything from its
        // signature to the tests module — carries neither a gate nor
        // a `Shutdown` arm, and still matches every production
        // variant explicitly (round-1 P3-1). Moving the gated arm
        // back into the loop reddens this even at a (1, 1) count.
        let body_at = prod
            .find("pub(crate) fn spawn_service")
            .expect("the loop lives in spawn_service");
        let body = &prod[body_at..];
        assert_eq!(
            body.matches("#[cfg(test)]").count(),
            0,
            "the production loop carries no cfg(test) branch"
        );
        assert_eq!(
            body.matches("Command::Shutdown").count(),
            0,
            "no shutdown arm in the loop — extraction only"
        );
        for arm in [
            "Command::Refresh { done }",
            "Command::AvailabilityRefresh",
            "Command::DirRemoved(paths)",
            "Command::FilesChanged(paths)",
        ] {
            assert!(
                body.contains(arm),
                "the loop still matches {arm} explicitly"
            );
        }
    }
}
