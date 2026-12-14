//! Integration tests of the target-file watcher (spec 5.7, SYS-007;
//! T-102): a real `notify` backend over real temporary fixtures, the
//! same mechanics the app service will drive — a file set, external
//! edits around it, and the debounced deliveries that come back.
//!
//! Timing: the debounce window is the test's own (40 ms — SYS-007's
//! 300 ms value is the production knob the app layer pins); positive
//! assertions poll a generous deadline (a slow CI runner delays
//! delivery, never cancels it), and "nothing happens" assertions wait
//! a quiet window of many debounce periods before believing the
//! silence. Every test asserts on the events AS DELIVERED — the
//! classification (Changed/Removed) is this module's contract; what
//! the events mean for project state is the app service's concern.
//!
//! The SYS-010 watch limit (T-103) has its own battery below: no
//! fixture can make a healthy EXISTING directory refuse a watch on
//! demand (the kernel refuses only once
//! `fs.inotify.max_user_watches` is genuinely exhausted), so those
//! tests run the real convergence against an injected backend with
//! a controlled refusal — the `WatchBackend` seam, D-137's P3-7.
//! The liveness battery beside it (T-260, D-139's phantom-entry
//! follow-up) pins the honesty both ways: a refused re-arm that
//! PROVES the watch dead (the directory gone for good with a real
//! backend; the limit class with the seam) stops counting as
//! watched and reports the gap, while a non-evidential refusal
//! (`Other`) keeps a converged watch counted — no phantom entry,
//! and no phantom gap either. The class-carrying form of the seam
//! (`set_files`'s own answer, D-155/D-541) is pinned beside it: every
//! gap answers the refusal class that explains it — the data the
//! SYS-010 warning line and non-blocking notice consume.
//!
//! The re-arm hardening battery (T-401, D-371) sits beside the
//! re-arm pin: the production arm is disarm-then-arm now (on Linux
//! — the inotify platform), so a re-arm pass disarms and re-arms
//! EVERY
//! wanted directory — the untouched sibling's live watch must
//! survive that pair and keep delivering (the collateral guard of
//! the hardening itself), the healing must hold over consecutive
//! delete-recreate cycles (each cycle its own arm), and the
//! disarm/arm mechanics must stay silent at the seam (nothing of
//! the bookkeeping may reach the consumer). The race the hardening
//! closes needs the load protocol (D-256) to fire; these pins hold
//! the hardening's deterministic consequences — the shape every
//! loaded run leans on. The evidence battery beside those (the
//! round-1 P1 fix): a refusal the backend marked disarmed is
//! conclusive whatever its class — the disarmed `Other` refusal
//! stops a converged entry counting while the plain one carries
//! liveness (the back-to-back pin), and the real backend's
//! arm-time permission refusal (the linux chmod shape) reports the
//! gap instead of a phantom and heals when the permission returns.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use eunomia_fs::watcher::{
    TargetWatcher, WatchBackend, WatchEvent, WatchRefusalKind, WatchRefused,
};

/// The test debounce: short enough to keep the suite quick, a real
/// window the backend actually debounces inside.
const DEBOUNCE: Duration = Duration::from_millis(40);

/// How long a positive assertion waits for a delivery (generous for a
/// loaded runner; delivery is late, never absent).
const DELIVERY_DEADLINE: Duration = Duration::from_secs(60);

/// How long a negative assertion waits before believing silence
/// (many debounce periods — events the backend will deliver arrive
/// far inside it).
const QUIET_WINDOW: Duration = Duration::from_millis(800);

/// A watcher with its event receiver, the 40 ms test window.
fn watcher() -> (TargetWatcher, Receiver<WatchEvent>) {
    let (sender, receiver) = mpsc::channel();
    let watcher = TargetWatcher::new(DEBOUNCE, sender).expect("constructing the watcher must work");
    (watcher, receiver)
}

/// Collects everything that arrives within `wait`, panicking on the
/// backend's lost-events signal: a `Backend` event covers both of
/// D-139's shapes (the overflow rescan batch riding an ordinary
/// `Ok` batch, the stream-error batch) — events were lost, and the
/// suite must not paper over that by ignoring it.
fn events_within(receiver: &Receiver<WatchEvent>, wait: Duration) -> Vec<WatchEvent> {
    let deadline = Instant::now() + wait;
    let mut collected = Vec::new();
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return collected;
        }
        match receiver.recv_timeout(remaining) {
            Ok(WatchEvent::Backend) => {
                panic!("the watcher backend reported an error mid-test");
            }
            Ok(event) => collected.push(event),
            Err(mpsc::RecvTimeoutError::Timeout) => return collected,
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                panic!("the watcher died mid-test");
            }
        }
    }
}

/// Waits for one event matching `predicate` and returns it, failing
/// with everything that arrived instead if the deadline passes — the
/// positive-assertion shape that RETURNS as soon as the event lands
/// (a slow runner delays delivery, never cancels it, so the generous
/// ceiling is kept while the wall time is not burned).
fn expect_event(
    receiver: &Receiver<WatchEvent>,
    wait: Duration,
    predicate: impl Fn(&WatchEvent) -> bool,
) -> WatchEvent {
    let deadline = Instant::now() + wait;
    let mut seen = Vec::new();
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            panic!("no matching event within {wait:?}, saw {seen:?}");
        }
        match receiver.recv_timeout(remaining) {
            Ok(WatchEvent::Backend) => {
                panic!("the watcher backend reported an error mid-test");
            }
            Ok(event) => {
                if predicate(&event) {
                    return event;
                }
                seen.push(event);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                panic!("no matching event within {wait:?}, saw {seen:?}");
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                panic!("the watcher died mid-test");
            }
        }
    }
}

/// Waits until no event matching `predicate` arrives within `wait` —
/// the negative-assertion form of [`expect_event`]: it keeps
/// listening the whole window and reports what actually matched.
fn expect_no_event(
    receiver: &Receiver<WatchEvent>,
    wait: Duration,
    predicate: impl Fn(&WatchEvent) -> bool + Copy,
) {
    let matched: Vec<WatchEvent> = events_within(receiver, wait)
        .into_iter()
        .filter(predicate)
        .collect();
    assert!(
        matched.is_empty(),
        "no matching events expected, got {matched:?}"
    );
}

/// Asserts nothing arrives within the quiet window — the honest form
/// of "no event": collect, then fail with what actually came.
fn assert_quiet(receiver: &Receiver<WatchEvent>) {
    let stray = events_within(receiver, QUIET_WINDOW);
    assert!(stray.is_empty(), "no events expected, got {stray:?}");
}

/// A one-file set over an existing file.
fn one_file(path: &Path) -> Vec<PathBuf> {
    vec![path.to_path_buf()]
}

/// Writes a file with content, creating parents as needed.
fn write(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("creating the parent must work");
    }
    std::fs::write(path, content).expect("writing the fixture file must work");
}

// ---- the deliveries ----------------------------------------------------

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn an_external_edit_of_a_watched_file_delivers_changed() {
    // The base contract (SYS-008's trigger): an edit made outside the
    // app — a plain std write, exactly what an editor does — reaches
    // the consumer as one Changed event for that file.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    write(&target, "an external edit");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
    expect_no_event(&receiver, QUIET_WINDOW, |event| {
        matches!(event, WatchEvent::Removed(_))
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn an_atomic_rename_over_the_target_delivers_changed() {
    // The inode-trap pin, the reason the watch sits on the parent
    // directory (module docs): a save that stages a temp file and
    // renames it over the target — this app's own §9.5 write shape
    // and every atomic editor save — must still be seen. A watch
    // pinned to the old inode would go silent exactly here.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    write(&target, "old");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));

    let staged = temp.path().join(".AGENTS.md.eunomiasync-new");
    write(&staged, "the new bytes");
    std::fs::rename(&staged, &target).expect("the atomic replace must work");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn deleting_a_watched_file_delivers_removed() {
    // SYS-009's trigger: the external deletion is delivered as a
    // removal of the name.
    //
    // The window-separation contract (T-390; the D-227 debouncer
    // fact, verified in the installed notify-debouncer-full 0.7.0
    // sources): a file created and removed inside ONE debounce
    // window delivers NOTHING — `push_remove_event` drops a queue
    // that begins with a create (registry src/lib.rs:502-504), so a
    // delete sharing the create's window is cancelled outright and a
    // naive back-to-back shape reddens without a defect. The test
    // therefore runs the create INSIDE the watched window and
    // separates the windows BY CONSTRUCTION: the create's delivery
    // is awaited (`expect_event` — the debouncer drains its queues
    // and only THEN hands the batch to the delivery callback,
    // registry src/lib.rs:231-261 (the drain, drop-if-empty) and
    // :677-683 (drain under the lock, deliver after it), so the
    // OBSERVED delivery proves the file's queue consumed) BEFORE the
    // delete is issued, so the remove enters a fresh queue of its
    // own — no sleep, no reliance on spawn or startup latency. The contract this pins: a deletion
    // of a watched file is delivered whenever its own window opens
    // after the create's delivery was observed — never cancelled by
    // the history of the file.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    let (mut watcher, receiver) = watcher();
    // The watch sits on the parent DIRECTORY (module docs; the name
    // filter never checks the file itself), so the set converges
    // before the file exists — the create below is an event of the
    // watched window, not a fixture the watch missed.
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    write(&target, "created inside the watched window");
    // The control flush: the OBSERVED delivery of the create closes
    // its window — whatever the file's history, the delete below
    // opens a fresh one.
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });

    std::fs::remove_file(&target).expect("the deletion must work");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Removed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn renaming_a_watched_file_away_delivers_removed() {
    // The other way a name stops existing: the file moves elsewhere.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    write(&target, "moving");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));

    std::fs::rename(&target, temp.path().join("elsewhere.md")).expect("the rename must work");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Removed(target.clone())
    });
}

// ---- the set semantics --------------------------------------------------

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_sibling_file_in_a_watched_directory_is_not_reported() {
    // "Only the target files are watched": the directory watch is the
    // mechanism, the NAME filter is the contract — a neighboring file
    // the set never named must stay invisible.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    let sibling = temp.path().join("README.md");
    write(&target, "watched");
    write(&sibling, "not watched");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));

    write(&sibling, "a sibling edit");
    write(&target, "and a real edit to flush the window");
    let events = events_within(&receiver, DELIVERY_DEADLINE);
    assert!(
        !events.iter().any(|event| matches!(event, WatchEvent::Changed(p) | WatchEvent::Removed(p) if p == &sibling)),
        "the sibling's edit must not be reported: {events:?}"
    );
    assert!(
        events.contains(&WatchEvent::Changed(target.clone())),
        "the target's edit must be reported alongside: {events:?}"
    );
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn dropping_a_file_from_the_set_stops_its_events_and_readding_restores_them() {
    // SYS-007's removal half: a file that leaves the set (archived,
    // unavailable) stops being observed, and a later return is
    // observed again — the full-set update is a real convergence, not
    // an append.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));

    let _ = watcher.set_files(&[]);
    assert!(
        watcher.watched_files().is_empty(),
        "an empty set converges to no files"
    );
    write(&target, "unwatched now");
    assert_quiet(&receiver);

    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    write(&target, "watched again");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_repeated_identical_set_is_idempotent() {
    // principle: make operations idempotent. Setting the same set
    // twice must not duplicate watches (the converged set is stable)
    // nor double-deliver (one edit → its Changed events, nothing
    // synthetic from the set operation itself).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    // The first set may race real filesystem noise from the fixture
    // write; flush it so the pin below starts from a quiet channel.
    let _ = events_within(&receiver, QUIET_WINDOW);

    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    assert_quiet(&receiver);

    write(&target, "still exactly one logical watch");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
    // Settle the debounce window and count the duplicates: one std
    // write may surface as at most two backend events, never a storm.
    let late = events_within(&receiver, QUIET_WINDOW);
    let delivered = 1 + late
        .iter()
        .filter(|event| **event == WatchEvent::Changed(target.clone()))
        .count();
    assert!(
        delivered <= 2,
        "one std write must not fan out into a storm: {delivered} Changed events"
    );
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_file_under_a_missing_directory_converges_to_unwatched_without_an_error() {
    // The tolerance rule: an unavailable root means NO watch, never
    // an error (SYS-007's removal half, the module docs' "the map is
    // the truth"). The same file watches fine once its directory
    // exists and the set is set again — convergence is recoverable.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("unborn").join("AGENTS.md");
    let (mut watcher, receiver) = watcher();

    let _ = watcher.set_files(&one_file(&target));
    assert!(
        watcher.watched_files().is_empty(),
        "a file under a missing directory cannot be watched: {:#?}",
        watcher.watched_files()
    );
    assert_quiet(&receiver);

    write(&target, "the directory exists now");
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "the next set_files picks the now-existing directory up"
    );
    write(&target, "an edit the recovered watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn two_files_in_one_directory_are_both_served() {
    // The dedup is the watch BUDGET's (one backend watch per
    // directory), never the events': each file keeps its own
    // deliveries (§5.7's scheme-C pair shape: two target files in one
    // repository root).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let agents = temp.path().join("AGENTS.md");
    let stem = temp.path().join("AGENTS.project.md");
    write(&agents, "base");
    write(&stem, "stem");
    let both = vec![agents.clone(), stem.clone()];
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&both);
    assert_eq!(watcher.watched_files(), set_of(&both));

    write(&stem, "the stem file is edited");
    let events = events_within(&receiver, DELIVERY_DEADLINE);
    assert!(
        events.contains(&WatchEvent::Changed(stem.clone())),
        "the stem file's edit is delivered: {events:?}"
    );
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, WatchEvent::Changed(p) if p == &agents)),
        "the untouched base file has no event: {events:?}"
    );
}

/// The set-of helper, for stable comparisons.
fn set_of(paths: &[PathBuf]) -> BTreeSet<PathBuf> {
    paths.iter().cloned().collect()
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn removing_the_watched_directory_delivers_dir_removed_with_its_watched_file() {
    // D-581's probe, closed by T-695: removing the watched directory
    // itself (`IN_DELETE_SELF` on Linux) used to deliver ZERO events —
    // the debouncer dropped the child queues and the directory's own
    // `Remove` was dropped by the name filter. The watcher now
    // surfaces it as `WatchEvent::DirRemoved` carrying the watched
    // names that directory served, collected over D-581's two-second
    // window. Silence here (the pre-fix world) reddens the test.
    // On Windows the same delivery is reached through D-641's
    // translation: the backend emits no event of its own for the
    // deleted directory, so the child file's own removal — the one
    // event its stream carries — is probed against the parent's
    // existence at flush time and normalized into this same
    // `DirRemoved` (CI 49402372070's Windows leg was the red that
    // closed it).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    let events = events_within(&receiver, Duration::from_secs(2));
    assert_eq!(
        events,
        vec![WatchEvent::DirRemoved(vec![target.clone()])],
        "the deleted watched directory must deliver one DirRemoved naming \
         the watched file it served"
    );
}

// ---- the SYS-010 seam and the re-arm ------------------------------------

#[test]
fn a_wanted_directory_deleted_for_good_leaves_watched_files_and_reports_the_gap() {
    // D-139's phantom, the gone-for-good shape: a converged directory
    // that is deleted and never comes back must stop counting as
    // watched — the re-arm refusal (notify's PathNotFound) proves the
    // watch cannot exist (the kernel ended it with the silent
    // IN_IGNORED at deletion). Before the liveness fix the map kept
    // the entry: `watched_files` claimed a watch that could not exist
    // and `unwatched_files` under-reported. The directory's RETURN
    // re-arms on the very next set (the unconditional retry — the
    // D-139 missing-root recovery path).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, _receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    let _ = watcher.set_files(&one_file(&target)); // the refused re-arm
    assert!(
        watcher.watched_files().is_empty(),
        "a wanted directory deleted for good keeps no phantom watch: {:#?}",
        watcher.watched_files()
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&one_file(&target)),
        "the gone-for-good directory's file is reported through the seam, \
         not swallowed"
    );

    write(&target, "the directory exists again");
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "the returned directory re-arms on the next pass"
    );
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_refused_watch_is_reported_through_the_unwatched_seam() {
    // SYS-010's observable: a wanted file whose directory the backend
    // refuses to watch is not an error and not an event — it is the
    // unwatched set, the seam the app layer's warning line and
    // non-blocking notice read. Empty for a healthy converged set,
    // the exact missing files otherwise, cleared by the next
    // successful convergence.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let target = temp.path().join("unborn").join("AGENTS.md");
    let (mut watcher, _receiver) = watcher();

    let _ = watcher.set_files(&one_file(&target));
    assert!(
        watcher.watched_files().is_empty(),
        "a file under a missing directory cannot be watched"
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&one_file(&target)),
        "the refused watch is reported as wanted-but-unwatched, not \
         swallowed"
    );

    write(&target, "the directory exists now");
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_recreated_directory_is_re_armed_by_the_next_set() {
    // The kernel ends a directory's watch with a silent IN_IGNORED
    // when the directory is deleted; set_files re-arms every wanted
    // directory unconditionally (idempotent for a live watch), so the
    // deleted-and-recreated root is healed by the next full pass
    // without the caller having observed the loss. The map alone
    // ("already known") would keep the dead watch forever.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    write(&target, "recreated"); // the parent is created again — a NEW inode
    let _ = watcher.set_files(&one_file(&target)); // the re-arm the test pins
    write(&target, "an edit the healed watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_sibling_directory_keeps_delivering_through_the_hardened_re_arm() {
    // D-371's collateral guard: the production arm is disarm-then-arm
    // now, so a re-arm pass disarms and re-arms EVERY wanted
    // directory — the untouched sibling's LIVE watch included. A
    // disarm that lost the watch, or an arm that could not restore
    // one, surfaces exactly here: the sibling's edit after the
    // re-arm pass would stop delivering while the map still claims
    // it. Both halves asserted: the deleted-and-recreated directory
    // delivers through its healed watch, the sibling delivers
    // through its disarmed-and-re-armed live one, and the converged
    // set answers both — the seam's truth beside the delivery's.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let alpha_dir = temp.path().join("alpha");
    let alpha = alpha_dir.join("AGENTS.md");
    let beta_dir = temp.path().join("beta");
    let beta = beta_dir.join("AGENTS.md");
    write(&alpha, "one");
    write(&beta, "one");
    let both = vec![alpha.clone(), beta.clone()];
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&both);
    assert_eq!(watcher.watched_files(), set_of(&both));

    std::fs::remove_dir_all(&alpha_dir).expect("removing the directory must work");
    write(&alpha, "recreated"); // a NEW inode for the alpha root
    let _ = watcher.set_files(&both); // the hardened re-arm: disarm+arm BOTH
    assert_eq!(
        watcher.watched_files(),
        set_of(&both),
        "the re-arm pass converges the healed and the untouched directory alike"
    );
    write(&alpha, "an edit the healed watch must see");
    write(&beta, "an edit the re-armed live watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(alpha.clone())
    });
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(beta.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn a_recreated_directory_is_healed_by_every_consecutive_pass() {
    // D-371's repetition pin: the hardening is not a one-shot repair
    // but the standing shape of every re-arm — two delete-recreate
    // cycles, each healed by its own set_files pass and each proven
    // by a delivery through the freshly armed watch. A disarm-then-
    // arm that only survives its first cycle (a poisoned entry the
    // second pass cannot clear) would fail the second expect_event.
    // Under the D-256 load protocol each cycle is also an
    // independent exposure of the race the hardening closes.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    write(&target, "recreated once");
    let _ = watcher.set_files(&one_file(&target));
    write(&target, "an edit the first healed watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });

    std::fs::remove_dir_all(&dir).expect("removing the directory again must work");
    write(&target, "recreated twice");
    let _ = watcher.set_files(&one_file(&target));
    write(&target, "an edit the second healed watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

#[test]
#[cfg(not(target_os = "macos"))] // FSEvents latency on virtualized CI runners: events observed never arriving (CI 45006557685); the fake-backend seam tests below still run everywhere, and local macOS runs can lift the gate
fn the_hardened_re_arm_is_silent_at_the_seam() {
    // D-371's no-noise pin: the disarm and the arm are backend
    // bookkeeping — nothing of them may reach the consumer. A stray
    // Remove for the directory path itself, a Changed synthesized
    // by the mechanics, or a Backend signal would be the hardening
    // leaking its internals into the event stream. This is a pure
    // no-noise guard: it does NOT discriminate against the probe
    // direction D-371 records and declines — that probe's access
    // events are dropped by the classifier and would not leak here
    // either; the decline's reasons live in the record, not in this
    // assertion. The deletion itself delivers NOTHING to flush
    // (verified by probe and by the debouncer's sources,
    // notify-debouncer-full 0.7 `src/lib.rs:496`: a directory's own
    // remove CANCELS the pending child queues — the file's Remove
    // never expires — and the directory's Remove is name-filtered,
    // its parent not being a watched name); the quiet drain below
    // is the belt for the residual tick-boundary race where the
    // child's remove expires in the microseconds before the
    // directory's arrives. (Since T-695 the deletion does deliver one
    // `DirRemoved` signal — the directory-level loss — drained here so
    // the post-re-arm quiet check still measures the disarm/arm pair
    // alone.) The recreate write happens while no
    // kernel watch is live (the deletion ended it), so it
    // contributes nothing either — silence after the drain is the
    // disarm/arm pair alone.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    let _ = events_within(&receiver, QUIET_WINDOW); // the belt (comment above)
    write(&target, "recreated"); // no kernel watch is live: no event
    let _ = watcher.set_files(&one_file(&target)); // the hardened re-arm
    assert_quiet(&receiver);
    write(&target, "an edit the healed watch must see");
    expect_event(&receiver, DELIVERY_DEADLINE, |event| {
        *event == WatchEvent::Changed(target.clone())
    });
}

/// The disarming-refusal battery's backend (D-371's round-1 P1):
/// models the production arm's ARM shape — a plain re-arm, or the
/// disarm-then-arm whose refusals carry conclusive evidence —
/// refusing `watch` with class `Other` from a 1-based call number
/// on, so the two evidence rules can be pinned back to back on the
/// same scenario.
struct OtherRefusingBackend {
    /// Whether the refusal carries the disarm's conclusive evidence
    /// (the production arm's shape; see [`WatchRefused::disarmed`]).
    disarmed: bool,
    /// The 1-based call number from which arming is refused.
    refuse_from: usize,
    /// The arm calls made so far.
    calls: usize,
}

impl WatchBackend for OtherRefusingBackend {
    fn watch(&mut self, _dir: &Path) -> Result<(), WatchRefused> {
        self.calls += 1;
        if self.calls >= self.refuse_from {
            // The refusal carries its class alone (D-541: the former
            // reason string had no reader — the convergence under
            // test never branched on the text, and the app layer
            // warns counts per class).
            let refusal = if self.disarmed {
                WatchRefused::disarmed(WatchRefusalKind::Other)
            } else {
                WatchRefused::new(WatchRefusalKind::Other)
            };
            Err(refusal)
        } else {
            Ok(())
        }
    }

    fn unwatch(&mut self, _dir: &Path) {}
}

#[test]
fn a_disarmed_other_refusal_is_conclusive_where_a_plain_one_carries_liveness() {
    // D-371's round-1 P1 pin, both halves of the evidence rule on
    // the same scenario: a class-`Other` refusal is no evidence
    // about a watch the arm LEFT ALIVE (a non-disarming backend's
    // re-arm — an existing kernel watch keeps delivering through
    // one) — the converged entry keeps counting, no phantom gap.
    // But the production arm's shape is disarm-then-arm: its arm
    // refusal answers a watch the backend already removed, so the
    // SAME class must stop the entry counting and report the gap —
    // carrying liveness there is the phantom D-256 exists to remove
    // (reachable through an arm-time permission failure: the
    // round-1 finding, the linux chmod shape pinned beside this).
    // The class stays `Other` in both halves: the seam's phrasing
    // axis is untouched, only the evidence differs.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_dir, target) = target_under(&temp, "alpha");

    // The plain half: the non-disarming backend's `Other` refusal
    // keeps the converged watch counted (D-139's rule, unchanged).
    let mut plain = TargetWatcher::with_backend(OtherRefusingBackend {
        disarmed: false,
        refuse_from: 2,
        calls: 0,
    });
    let _ = plain.set_files(&one_file(&target)); // arm call 1: armed
    assert_eq!(plain.watched_files(), set_of(&one_file(&target)));
    let _ = plain.set_files(&one_file(&target)); // arm call 2: the plain refusal
    assert_eq!(
        plain.watched_files(),
        set_of(&one_file(&target)),
        "a plain `Other` refusal does not kill a converged watch: no \
         phantom gap"
    );
    assert!(plain.unwatched_files().is_empty());

    // The disarming half: the production arm's `Other` refusal is
    // conclusive — the entry stops counting, the gap surfaces with
    // the honest class.
    let mut disarmed = TargetWatcher::with_backend(OtherRefusingBackend {
        disarmed: true,
        refuse_from: 2,
        calls: 0,
    });
    let _ = disarmed.set_files(&one_file(&target)); // arm call 1: armed
    assert_eq!(disarmed.watched_files(), set_of(&one_file(&target)));
    let _ = disarmed.set_files(&one_file(&target)); // arm call 2: the disarmed refusal
    assert!(
        disarmed.watched_files().is_empty(),
        "a disarmed backend's `Other` arm refusal answers a watch that \
         cannot exist — no phantom entry: {:#?}",
        disarmed.watched_files()
    );
    assert_eq!(
        disarmed.unwatched_files(),
        set_of(&one_file(&target)),
        "the lost watch is reported through the seam, not swallowed"
    );
    assert_eq!(
        disarmed.set_files(&one_file(&target)),
        kinds_of(&[(target.clone(), WatchRefusalKind::Other)]),
        "the gap explains itself with the honest class — the phrasing \
         axis is untouched by the evidence rule (the class map is \
         `set_files`'s own answer since D-541)"
    );
}

#[test]
#[cfg(target_os = "linux")] // inotify's arm-time permission check — EACCES on inotify_add_watch for a directory without read permission — is the pinned platform fact (the stat pre-check passes either way: stat needs no read on the target); the chmod shape has no honest equivalent on the other backends
fn an_arm_permission_failure_after_the_disarm_reports_the_gap_not_a_phantom() {
    // The production mapping of D-371's round-1 P1 semantics, end to
    // end: the directory arms while readable; the read permission is
    // then withdrawn (the next set_files DISARMS the live watch —
    // the linux hardening — and the arm refuses `Other`); the
    // refusal is marked conclusive, so the entry stops counting and
    // the seam reports the gap with the honest class; the
    // permission's return heals on the next pass. Without the
    // conclusive marking this exact sequence reports a phantom:
    // watched_files would claim a watch the disarm just removed —
    // the failure class D-256 exists to remove, through the
    // disarm's own door.
    use std::os::unix::fs::PermissionsExt as _;
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, _receiver) = watcher();
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));

    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o111))
        .expect("withdrawing the read permission must work");
    let _ = watcher.set_files(&one_file(&target)); // the disarm, then the refused arm
    assert!(
        watcher.watched_files().is_empty(),
        "the disarmed watch the arm could not re-create stops counting: {:#?}",
        watcher.watched_files()
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&one_file(&target)),
        "the arm-time permission refusal is reported through the seam, \
         not swallowed"
    );
    assert_eq!(
        watcher.set_files(&one_file(&target)),
        kinds_of(&[(target.clone(), WatchRefusalKind::Other)]),
        "the honest class of an arm-time permission refusal is Other \
         (the class map is `set_files`'s own answer since D-541; the \
         re-run is the idempotent re-query)"
    );

    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755))
        .expect("restoring the permission must work");
    let _ = watcher.set_files(&one_file(&target));
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "the permission's return heals on the next pass"
    );
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );
}

// ---- the SYS-010 watch limit (the injected backend) --------------------

/// The shared plan: refuse `watch` from a 1-based call number on
/// (`None` = the lifted limit, arm everything).
type LimitPlan = Arc<Mutex<Option<usize>>>;

/// The shared re-arm log: every arm call's directory, in call order.
type WatchLog = Arc<Mutex<Vec<PathBuf>>>;

/// The injected backend of the watch-limit battery (the
/// `WatchBackend` seam, D-137's P3-7): every arm call is logged in
/// order, and from a chosen 1-based call number on, arming is
/// REFUSED — the `fs.inotify.max_user_watches` shape, where the
/// kernel refuses an EXISTING healthy directory and no fixture can.
/// The plan is shared with the test so the limit can be lifted with
/// the watcher already built; a refusal is persistent until the plan
/// says otherwise, which is what a kernel limit does. The refusal
/// carries a caller-chosen [`WatchRefusalKind`] so the liveness
/// battery can separate the evidence classes: `Limit` is the
/// faithful model of the watch limit, `Other` the no-evidence
/// refusal that must leave a converged watch counted.
struct LimitBackend {
    /// The refusal's evidence class (see [`WatchRefusalKind`]).
    kind: WatchRefusalKind,
    /// The shared plan (see [`LimitPlan`]).
    limit_from: LimitPlan,
    /// The shared re-arm log (see [`WatchLog`]) — what the
    /// convergence battery asserts on.
    watch_calls: WatchLog,
}

impl LimitBackend {
    /// The backend refusing with the `Limit` class from the
    /// `refuse_from`-th arm call on, plus the handles the test keeps
    /// (the plan to lift, the log to read).
    fn refusing_from(refuse_from: usize) -> (Self, LimitPlan, WatchLog) {
        Self::refusing_from_with(WatchRefusalKind::Limit, refuse_from)
    }

    /// The same backend with a caller-chosen refusal class — the
    /// liveness battery's way to separate an evidential refusal
    /// (`Limit`) from a non-evidential one (`Other`).
    fn refusing_from_with(
        kind: WatchRefusalKind,
        refuse_from: usize,
    ) -> (Self, LimitPlan, WatchLog) {
        let limit_from: LimitPlan = Arc::new(Mutex::new(Some(refuse_from)));
        let watch_calls: WatchLog = Arc::new(Mutex::new(Vec::new()));
        (
            Self {
                kind,
                limit_from: Arc::clone(&limit_from),
                watch_calls: Arc::clone(&watch_calls),
            },
            limit_from,
            watch_calls,
        )
    }
}

impl WatchBackend for LimitBackend {
    fn watch(&mut self, dir: &Path) -> Result<(), WatchRefused> {
        let call_number = {
            let mut log = self
                .watch_calls
                .lock()
                .expect("only the watcher calls this backend");
            log.push(dir.to_path_buf());
            log.len()
        };
        let limit = self
            .limit_from
            .lock()
            .expect("only the watcher calls this backend");
        if limit.is_some_and(|from| call_number >= from) {
            // The refusal carries its class alone (D-541: the former
            // reason string had no reader — the convergence under
            // test never branched on the text, and the app layer
            // warns counts per class).
            Err(WatchRefused::new(self.kind))
        } else {
            Ok(())
        }
    }

    fn unwatch(&mut self, _dir: &Path) {
        // The battery never removes a directory from the set; the
        // disarm half of the convergence is the real backend's
        // tests' concern above.
    }
}

#[test]
fn a_watch_limit_hit_mid_set_leaves_the_later_directories_unwatched() {
    // (D-371 round-2 additive note: the kernel premise below — "the
    // kernel updates the existing mark without allocating" —
    // describes this FAKE's plain MASK_ADD re-arm and holds for any
    // backend that arms over a live watch; the production arm
    // disarms before arming on Linux, so there its limit refusals
    // are conclusive by the disarm, not by the kernel's merge
    // semantics.)
    // SYS-010's refused-watch half at its least reachable point:
    // the limit refuses an EXISTING healthy directory mid-set (beta
    // onward; the wanted map's BTreeMap order is alpha, beta,
    // gamma). The honest degrade: the later directories are
    // unwatched — exactly them, through the seam — while the
    // already-converged directory keeps its convergence on the
    // FIRST pass. (A genuinely LIVE watch's re-arm cannot be
    // refused by the watches limit — the kernel updates the
    // existing mark without allocating — so once the NEXT pass's
    // re-arm of the converged directory is refused too, that
    // refusal PROVES the watch lost: the lost-watch-plus-limit
    // phantom of D-139's follow-up. The liveness attribute moves
    // the entry out of `watched_files` and into the seam — the map
    // still keeps its names (nothing is evicted), the reports stop
    // lying.) The same set again answers identically — idempotent
    // under the limit.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_alpha_dir, alpha) = target_under(&temp, "alpha");
    let (_beta_dir, beta) = target_under(&temp, "beta");
    let (_gamma_dir, gamma) = target_under(&temp, "gamma");
    let all = vec![alpha.clone(), beta.clone(), gamma.clone()];
    let (backend, _limit_from, _watch_calls) = LimitBackend::refusing_from(2);
    let mut watcher = TargetWatcher::with_backend(backend);

    let _ = watcher.set_files(&all);
    assert_eq!(
        watcher.watched_files(),
        set_of(std::slice::from_ref(&alpha)),
        "the directories before the limit hit keep their watches"
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&[beta.clone(), gamma.clone()]),
        "the seam answers exactly the refused directories' files"
    );

    let _ = watcher.set_files(&all);
    assert!(
        watcher.watched_files().is_empty(),
        "the converged directory's refused re-arm is a lost watch, not a \
         live one — no phantom entry: {:#?}",
        watcher.watched_files()
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&[alpha.clone(), beta.clone(), gamma.clone()]),
        "the whole set is honestly unwatched under the standing limit"
    );

    let _ = watcher.set_files(&all);
    assert!(
        watcher.watched_files().is_empty(),
        "a repeated pass under the limit answers identically"
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&[alpha, beta, gamma]),
        "the same set under the same limit answers identically"
    );
}

#[test]
fn a_limit_refused_re_arm_of_a_converged_directory_leaves_watched_files_and_reports_the_gap() {
    // (D-371 round-2 additive note: the kernel premise below — "the
    // kernel updates an existing mark without allocating" —
    // describes this FAKE's plain MASK_ADD re-arm and holds for any
    // backend that arms over a live watch; the production arm
    // disarms before arming on Linux, so there its limit refusals
    // are conclusive by the disarm, not by the kernel's merge
    // semantics — the premise is not the production arm's story.)
    // D-139's phantom, the lost-watch-plus-limit shape in its
    // minimal form: the backend lost the converged watch behind the
    // caller's back (a deleted-and-recreated directory's IN_IGNORED)
    // and the limit refuses the re-add — the exact shape a genuinely
    // live watch can never be in (the kernel updates an existing
    // mark without allocating). The liveness attribute reads the
    // refusal's class as proof the watch is gone: the entry stops
    // counting as watched, the gap surfaces through the seam, and
    // lifting the limit converges again with no flag to clear (the
    // unconditional re-arm IS the retry).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_dir, target) = target_under(&temp, "alpha");
    let (backend, limit_from, _watch_calls) = LimitBackend::refusing_from(2);
    let mut watcher = TargetWatcher::with_backend(backend);

    let _ = watcher.set_files(&one_file(&target)); // arm call 1: armed
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );

    let _ = watcher.set_files(&one_file(&target)); // arm call 2: the refused re-arm
    assert!(
        watcher.watched_files().is_empty(),
        "a limit-refused re-arm of a converged directory is a lost watch, \
         not a live one: {:#?}",
        watcher.watched_files()
    );
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&one_file(&target)),
        "the lost watch is reported through the seam, not swallowed"
    );

    let _ = watcher.set_files(&one_file(&target)); // arm call 3: still under the limit
    assert!(
        watcher.watched_files().is_empty(),
        "the refusal persists; so does the honest answer"
    );
    assert_eq!(watcher.unwatched_files(), set_of(&one_file(&target)));

    *limit_from
        .lock()
        .expect("the plan handle is the test's own") = None;
    let _ = watcher.set_files(&one_file(&target)); // arm call 4: the lift converges
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "the lifted limit lets the very next set converge"
    );
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );
}

#[test]
fn a_non_evidential_refused_re_arm_keeps_the_converged_watch_counted() {
    // The other half of the evidence rule — the reason the refusal
    // CLASS exists (D-139: "evicting on refusal reason alone cannot
    // fix both halves without evicting genuinely live watches"): a
    // refusal of class `Other` (an I/O hiccup, a permissions refusal)
    // says NOTHING about the watch's life — an existing kernel watch
    // keeps delivering through one — so a converged watch's carried
    // liveness stands. Collapsing the rule to "any refusal kills
    // liveness" would answer this world with a phantom GAP instead:
    // a wanted file reported unwatched while its watch still
    // delivers. The repeated pass under the standing refusal answers
    // identically, and the first successful re-arm is ordinary
    // convergence again.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_dir, target) = target_under(&temp, "alpha");
    let (backend, plan, _watch_calls) =
        LimitBackend::refusing_from_with(WatchRefusalKind::Other, 2);
    let mut watcher = TargetWatcher::with_backend(backend);

    let _ = watcher.set_files(&one_file(&target)); // arm call 1: armed
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report"
    );

    let _ = watcher.set_files(&one_file(&target)); // arm call 2: the `Other` refusal
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "a non-evidential refusal does not kill a converged watch: no \
         phantom gap"
    );
    assert!(
        watcher.unwatched_files().is_empty(),
        "the seam reports nothing the watcher has no evidence for"
    );

    let _ = watcher.set_files(&one_file(&target)); // arm call 3: the refusal persists
    assert_eq!(
        watcher.watched_files(),
        set_of(&one_file(&target)),
        "the carried liveness stands while the refusal stands"
    );
    assert!(watcher.unwatched_files().is_empty());

    *plan.lock().expect("the plan handle is the test's own") = None;
    let _ = watcher.set_files(&one_file(&target)); // arm call 4: ordinary convergence
    assert_eq!(watcher.watched_files(), set_of(&one_file(&target)));
    assert!(watcher.unwatched_files().is_empty());
}

#[test]
fn lifting_the_watch_limit_converges_the_refused_directories_on_the_next_set() {
    // The retry the seam promises, with no flag and no error
    // bookkeeping: the re-arm is unconditional, so the first
    // set_files after the limit lifts simply succeeds — the whole
    // set converges and the seam empties.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_alpha_dir, alpha) = target_under(&temp, "alpha");
    let (_beta_dir, beta) = target_under(&temp, "beta");
    let (_gamma_dir, gamma) = target_under(&temp, "gamma");
    let all = vec![alpha.clone(), beta.clone(), gamma.clone()];
    let (backend, limit_from, _watch_calls) = LimitBackend::refusing_from(2);
    let mut watcher = TargetWatcher::with_backend(backend);

    let _ = watcher.set_files(&all);
    assert_eq!(
        watcher.unwatched_files(),
        set_of(&[beta.clone(), gamma.clone()])
    );

    *limit_from
        .lock()
        .expect("the plan handle is the test's own") = None;
    let _ = watcher.set_files(&all);
    assert_eq!(watcher.watched_files(), set_of(&all));
    assert!(
        watcher.unwatched_files().is_empty(),
        "a converged set has no gap to report: {:#?}",
        watcher.unwatched_files()
    );
}

#[test]
fn every_pass_re_arms_every_wanted_directory_refused_or_not() {
    // The convergence's unconditional re-arm — the documented rule
    // that heals a kernel-lost watch — pinned through the injected
    // backend's log: every set_files pass arms every wanted
    // directory, the refused ones included (that IS the idempotent
    // retry the seam's recovery rides on), in the wanted map's
    // order. A convergence that trusted "already in the map" would
    // log the first pass only.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (alpha_dir, alpha) = target_under(&temp, "alpha");
    let (beta_dir, beta) = target_under(&temp, "beta");
    let (gamma_dir, gamma) = target_under(&temp, "gamma");
    let all = vec![alpha, beta, gamma];
    let (backend, _limit_from, watch_calls) = LimitBackend::refusing_from(2);
    let mut watcher = TargetWatcher::with_backend(backend);

    let _ = watcher.set_files(&all);
    let _ = watcher.set_files(&all);
    let logged = watch_calls
        .lock()
        .expect("the log handle is the test's own")
        .clone();
    assert_eq!(
        logged,
        vec![
            alpha_dir.clone(),
            beta_dir.clone(),
            gamma_dir.clone(),
            alpha_dir,
            beta_dir,
            gamma_dir,
        ],
        "two passes each arm every wanted directory, refused ones included"
    );
}

/// A written target file under a freshly created `<name>`
/// subdirectory of `temp`, with the directory's path alongside —
/// the fixture keeps the refused directories REAL (the limit
/// refuses healthy directories; a missing-root refusal is a
/// different, already-tested tolerance).
fn target_under(temp: &tempfile::TempDir, name: &str) -> (PathBuf, PathBuf) {
    let dir = temp.path().join(name);
    let target = dir.join("AGENTS.md");
    write(&target, "fixture");
    (dir, target)
}

// ---- the class-carrying seam (D-155) ------------------------------------

/// The map-of helper, the kinds seam's stable comparison form.
fn kinds_of(pairs: &[(PathBuf, WatchRefusalKind)]) -> BTreeMap<PathBuf, WatchRefusalKind> {
    pairs.iter().cloned().collect()
}

#[test]
fn the_unwatched_seam_answers_the_refusal_class_of_each_gap() {
    // The class-carrying form of the SYS-010 seam: the notice and
    // warning line do not just count the gap, they EXPLAIN it — the
    // watch budget (`Limit`) reads differently from a vanished
    // directory (`Gone`) in the UI's non-blocking notice, and the
    // non-evidential refusal (`Other`) is the honest "for an
    // unspecified reason". Pinned over the injected backend, the
    // only driver that can produce a limit refusal on demand: a
    // mid-set hit answers `Limit` for exactly the refused files, a
    // never-armed `Other` refusal answers `Other`, and a converged
    // healthy set answers the empty map — the notice's "nothing
    // lost" baseline.
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let (_alpha_dir, alpha) = target_under(&temp, "alpha");
    let (_beta_dir, beta) = target_under(&temp, "beta");
    let (_gamma_dir, gamma) = target_under(&temp, "gamma");
    let all = vec![alpha.clone(), beta.clone(), gamma.clone()];
    let (backend, _limit_from, _watch_calls) = LimitBackend::refusing_from(2);
    let mut watcher = TargetWatcher::with_backend(backend);

    assert_eq!(
        watcher.set_files(&all),
        kinds_of(&[
            (beta.clone(), WatchRefusalKind::Limit),
            (gamma.clone(), WatchRefusalKind::Limit),
        ]),
        "the mid-set limit hit answers the Limit class for exactly the \
         refused files"
    );

    let (other_backend, _plan, _log) = LimitBackend::refusing_from_with(WatchRefusalKind::Other, 1);
    let mut other_watcher = TargetWatcher::with_backend(other_backend);
    assert_eq!(
        other_watcher.set_files(&one_file(&alpha)),
        kinds_of(&[(alpha.clone(), WatchRefusalKind::Other)]),
        "a never-armed directory refused without evidence answers Other — \
         the honest catch-all, never a guess"
    );
}

#[test]
fn a_gone_directory_answers_the_gone_class_through_the_seam() {
    // The real backend's gone shape (the production classification
    // is notify's `PathNotFound` or the stat pre-check, platform-
    // neutrally): a wanted directory deleted for good answers its
    // file as `Gone` — the class a UI notice can phrase "the folder
    // is gone" from — and the directory's return clears the map
    // entirely (an armed watch keeps no refusal explanation).
    let temp = tempfile::tempdir().expect("creating a temp directory must work");
    let dir = temp.path().join("root");
    let target = dir.join("AGENTS.md");
    write(&target, "one");
    let (mut watcher, _receiver) = watcher();
    assert!(
        watcher.set_files(&one_file(&target)).is_empty(),
        "a converged set has no gap to explain"
    );

    std::fs::remove_dir_all(&dir).expect("removing the directory must work");
    assert_eq!(
        watcher.set_files(&one_file(&target)),
        kinds_of(&[(target.clone(), WatchRefusalKind::Gone)]),
        "the deleted-for-good directory's file is explained as Gone"
    );

    write(&target, "the directory exists again");
    assert!(
        watcher.set_files(&one_file(&target)).is_empty(),
        "the healed convergence clears the explanation with the gap"
    );
}

#[test]
fn a_file_with_no_classifiable_parent_answers_other_not_a_guess() {
    // The total-function half: `wanted_dirs` ignores a path with no
    // usable parent (malformed input, never the app layer's absolute
    // file paths), so such a file is unwatched with NO directory on
    // record — the seam must still answer, and `Other` (not evidence
    // of anything) is the honest class, never a panic and never a
    // fabricated Gone/Limit. Driven with a never-refusing backend so
    // the only cause is the path's own shape.
    let (backend, _plan, _log) = LimitBackend::refusing_from(usize::MAX);
    let mut watcher = TargetWatcher::with_backend(backend);
    let bare = PathBuf::from("bare.md");
    assert_eq!(
        watcher.set_files(std::slice::from_ref(&bare)),
        kinds_of(&[(bare, WatchRefusalKind::Other)]),
        "an unclassifiable gap answers Other — the catch-all"
    );
}
