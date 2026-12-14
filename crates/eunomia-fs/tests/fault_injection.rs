//! Integration tests for the spec 15.1 fault-injection points
//! (task T-069): each point is armed through the public
//! `fault_injection` API from OUTSIDE the crate — the way the
//! pipeline-level tests of later tasks and the NFR-024 kill tests
//! will drive them — and the observable behavior is asserted through
//! the production entry points:
//!
//! * the N-th backup copy failure (T-F1's fs-level half): only the
//!   armed copy refuses, the partial bytes are removed by the real
//!   cleanup, the copies before and after land;
//! * the backup between-passes hook (T-621/D-611, the audit part-2
//!   P3-8 window): the seam's own discipline — the hook fires once
//!   and dies with its guard (the substitution battery that drives
//!   the seam lives in the crate's unit suite, `backup.rs`'s tests);
//! * the replace failure (15.1's "`rename` failure"): the original
//!   stays whole, the staging file is cleaned, and the fault dies
//!   with its guard;
//! * the pre-write disk-full verdict (15.1's "out of space") is
//!   injected OVER the pipeline's own `free_bytes` probe (D-533 —
//!   there is no caller-owned probe to reach into, exactly the shape
//!   a higher-layer test has): the override masks what a SUCCESSFUL
//!   probe observed. A FAILED probe passes through untested here —
//!   that pin lives in `atomic.rs`'s unit suite through the private
//!   probe seam (`the_override_never_fabricates_a_shortage_from_a_
//!   failed_probe`); the mid-write `ENOSPC` shape rides the step fault;
//! * the read-only row: the write-rights gate is driven by a REAL
//!   read-only mark (it needs no injection — the mark is cheaply
//!   arrangeable and the probe is the production one), and the
//!   write path's read-only-shaped refusal (`EROFS` at the staging
//!   create) is injected;
//! * the locked replace (15.1's "locked file (Windows)"): the
//!   simulated lock drives the REAL §9.5 schedule on this Linux leg,
//!   ending typed `E_FILE_LOCKED` with the pauses recorded;
//! * the pause points (15.1's "force-killing the process between
//!   phases and inside a write", the T-F2/T-F3 windows): a parked
//!   worker thread is inspected from outside — the disk state in
//!   the window is exactly what a kill would leave — then released;
//!   the skip counter selects a later arrival, and the pause is
//!   one-shot;
//! * the rename→verify window (the D-364 follow-up, T-466): the
//!   pause parks the write AFTER the replace and BEFORE the verify
//!   re-read — an entry swapped to a symlink inside the window is
//!   refused by the anchored verify read's no-follow open (typed
//!   `E_VERIFY_FAILED`, ELOOP riding, the link never read through),
//!   and an external write in the window is caught by the digest
//!   check with the file kept and the backup intact; the green path
//!   at the same seam closes both tests.
//!
//! The real kill scenarios (SIGKILL against a child parked at these
//! points, NFR-024) are separate tasks: these tests pin the POINTS —
//! that they park exactly where the card says and that the disk
//! around them matches the windows' contracts.

// Not `#![cfg(feature = "fault-injection")]`: a crate-level cfg would
// silently compile this whole suite away (0 tests, exit 0) if the
// self dev-dependency that enables the feature were ever dropped or
// broken — the classic silent-skip shape. Instead the suite demands
// the feature loudly: in a healthy tree the dev-dependency edge
// always provides it, and without it the test target fails to build
// with a named error. (Brace form of the macro for the same SEC-008
// reason as in src/fault_injection.rs — see D-101's addendum.)
#[cfg(not(feature = "fault-injection"))]
compile_error! {
    "the eunomia-fs fault-injection tests require the `fault-injection` \
     feature: it arrives through the crate's self dev-dependency — if this \
     error fires, that edge was dropped or broken (T-069, DECISIONS.md D-101)"
}

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::Duration;

use eunomia_core::backup_name::BackupTime;
use eunomia_core::creation_marker::MarkerTime;
use eunomia_core::project::{BaseName, ProjectId, Scheme};
use eunomia_fs::atomic::{
    AtomicWriteError, VerifyMismatch, WriteStep, write_target_file, write_target_file_anchored,
};
use eunomia_fs::backup::{BackupError, BackupOutcome, BackupTarget, backup_target_file};
use eunomia_fs::fault_injection::{
    self, AtomicFault, AtomicStep, LockedReplacePlan, PausePlan, PausePoint,
};
use eunomia_fs::paths::resolve_target_path;
use eunomia_fs::perms::{OwnerOnlyMode, set_owner_only};
use eunomia_fs::temp_files::is_app_tmp_file;
use eunomia_fs::write_access::{WriteAccessError, check_write_access};

use tempfile::TempDir;

/// The FIPS 180-2 vector for "abc" — the independent oracle for the
/// written content's digest.
const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

/// The FIPS 180-2 vector for the empty input — the oracle for what
/// the injected external write of the rename→verify window left on
/// disk.
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// How long a test waits for a worker thread's cooperation: far more
/// than a healthy run needs, so a miss means a bug, not a flake.
const WAIT: Duration = Duration::from_secs(30);

/// A target file with `contents`, for the overwrite fixtures.
fn existing(dir: &Path, name: &str, contents: &[u8]) -> PathBuf {
    let path = dir.join(name);
    fs::write(&path, contents).expect("writing the fixture file must work");
    path
}

/// The sorted entry names of `folder` — the "what is on disk" oracle.
fn entry_names(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .expect("reading the fixture folder must work")
        .map(|entry| {
            entry
                .expect("iterating the fixture folder must work")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    names.sort();
    names
}

/// A canonical project id for the backup fixtures.
fn fixture_id() -> ProjectId {
    ProjectId::new("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d".to_owned())
}

/// The injected run time (D-061: time is a parameter).
fn fixture_time() -> BackupTime {
    BackupTime {
        time: MarkerTime {
            year: 2026,
            month: 11,
            day: 20,
            hour: 11,
            minute: 0,
            second: 0,
        },
        millisecond: 0,
    }
}

/// The one-call backup shape every fixture uses: scheme A,
/// AGENTS.md, the fixture id/name/time, no dedup input.
fn backup_call(source: &Path, data_dir: &Path) -> Result<BackupOutcome, BackupError> {
    backup_target_file(&BackupTarget {
        source,
        data_dir,
        project_id: &fixture_id(),
        project_name: "My Project",
        scheme: Scheme::A,
        base_name: BaseName::AgentsMd,
        time: fixture_time(),
        last_backup_sha256_hex: None,
    })
}

/// Every `.bak` file in the fixture project's backup folder, as
/// contents (what a reader observes), sorted.
fn backup_contents(data_dir: &Path) -> Vec<Vec<u8>> {
    let folder = data_dir
        .join("backups")
        .join("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d__my-project");
    let mut contents: Vec<Vec<u8>> = fs::read_dir(&folder)
        .expect("the backup folder must exist")
        .map(|entry| {
            let path = entry.expect("reading a backup entry must work").path();
            fs::read(&path).expect("reading the copy must work")
        })
        .collect();
    contents.sort();
    contents
}

// ---- the N-th backup copy failure (spec 15.1, T-F1's fs half) ----

#[test]
fn the_nth_backup_copy_failure_hits_only_that_copy() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let data_dir = dir.path().join("data");
    fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
    let source = existing(&data_dir, "AGENTS.md", b"one");

    // EIO: an environmental refusal no fixture can arrange portably.
    let guard = fault_injection::arm_backup_copy_failure(2, io::Error::from_raw_os_error(5));

    backup_call(&source, &data_dir).expect("the first copy must be created");
    fs::write(&source, b"two").expect("rewriting the source must work");
    let err = backup_call(&source, &data_dir).expect_err("the second copy must refuse to write");

    let BackupError::CopyFailed {
        path,
        source: refusal,
        cleanup,
    } = &err
    else {
        panic!("the injected refusal must be CopyFailed, got: {err:?}");
    };
    assert_eq!(
        refusal.raw_os_error(),
        Some(5),
        "the injected OS code rides"
    );
    assert!(
        cleanup.is_none(),
        "the partial copy was removed by the production cleanup"
    );
    assert!(!path.exists(), "no partial bytes linger under the name");

    fs::write(&source, b"three").expect("rewriting the source must work");
    backup_call(&source, &data_dir)
        .expect("the third copy must land — the fault was consumed by the second");

    let mut contents = backup_contents(&data_dir);
    assert_eq!(
        contents,
        [b"one".to_vec(), b"three".to_vec()],
        "exactly the copies before and after the armed one exist"
    );

    // The guard's drop resets the seam: a later copy lands normally.
    drop(guard);
    fs::write(&source, b"four").expect("rewriting the source must work");
    backup_call(&source, &data_dir).expect("a copy after the guard dropped must land");
    contents = backup_contents(&data_dir);
    assert_eq!(contents.len(), 3, "no fault leaked past the guard");
}

// ---- the backup between-passes hook (T-621/D-611) ---------------------

#[test]
fn the_backup_source_hook_fires_once_and_dies_with_its_guard() {
    // The fixture discipline the module promises in prose: one-shot
    // consumption and guard-drop disarm — the same pins the N-th-copy
    // fault carries above. The counter is the oracle: a hook left
    // armed by a broken `take()` re-fires on the second backup call;
    // a guard that fails to disarm fires after its drop.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let data_dir = dir.path().join("data");
    fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
    let source = existing(&data_dir, "AGENTS.md", b"one");

    let fired = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&fired);
    // `_guard` (not `_`): the binding must stay ALIVE through both
    // calls — armed for the first, spent but present for the second.
    let _guard = fault_injection::arm_backup_source_hook(move || {
        counter.fetch_add(1, Ordering::SeqCst);
    });

    backup_call(&source, &data_dir).expect("the first backup must be created");
    // Different bytes: a second copy under a distinct name (the same
    // content would collide on the fixed stamp), so the second call
    // passes the seam again for real.
    fs::write(&source, b"two").expect("rewriting the source must work");
    backup_call(&source, &data_dir).expect("the second backup must be created");
    assert_eq!(
        fired.load(Ordering::SeqCst),
        1,
        "the hook is one-shot: the second pass through the seam must not re-fire it"
    );

    // The guard's drop disarms the fixture: a later call sees no hook.
    let later = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&later);
    let guard = fault_injection::arm_backup_source_hook(move || {
        counter.fetch_add(1, Ordering::SeqCst);
    });
    drop(guard);
    fs::write(&source, b"three").expect("rewriting the source must work");
    backup_call(&source, &data_dir).expect("the third backup must be created");
    assert_eq!(
        later.load(Ordering::SeqCst),
        0,
        "a dropped guard leaves no armed hook behind"
    );
}

// ---- the replace failure (spec 15.1 "rename failure") ---------------

#[test]
fn an_injected_replace_refusal_keeps_the_original_and_cleans_up() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    let guard = fault_injection::arm_atomic_fault(AtomicFault::Fail(
        AtomicStep::Replace,
        io::Error::from_raw_os_error(13),
    ));

    let err =
        write_target_file(&target, b"abc").expect_err("the injected refusal must fail the write");

    let AtomicWriteError::WriteFailed(failed) = &err else {
        panic!("the refusal must be WriteFailed, got: {err:?}");
    };
    assert_eq!(failed.step, WriteStep::Replace);
    assert_eq!(err.os_code(), Some(13));
    assert!(failed.cleanup.is_none(), "the staging file was removed");
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
    assert_eq!(entry_names(dir.path()), ["AGENTS.md"], "no staging debris");

    drop(guard);
    write_target_file(&target, b"abc")
        .expect("a write after the guard dropped must land — no fault leaked");
    assert_eq!(fs::read(&target).expect("the write must land"), b"abc");
}

// ---- the owner-only chmod refusal (T-663, D-639) --------------------

#[test]
fn an_injected_chmod_refusal_reaches_the_primitive_and_is_one_shot() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let path = existing(dir.path(), "pre-migration.sqlite3", b"data");
    let guard = fault_injection::arm_perms_failure(io::Error::new(
        io::ErrorKind::PermissionDenied,
        "injected chmod refusal",
    ));

    let refused = set_owner_only(&path, OwnerOnlyMode::File)
        .expect_err("the armed refusal must surface as the primitive's raw error");
    assert_eq!(
        refused.kind(),
        io::ErrorKind::PermissionDenied,
        "the injected error enters the callers' mapping unchanged"
    );

    // One-shot: the firing consumed the fault, so the next call runs the
    // real arm instead of refusing again.
    set_owner_only(&path, OwnerOnlyMode::File)
        .expect("the fault must be consumed by its first firing");

    // The guard owns the fault: disarming on drop leaves no refusal behind.
    let armed = fault_injection::arm_perms_failure(io::Error::new(
        io::ErrorKind::PermissionDenied,
        "guard-owned refusal",
    ));
    drop(armed);
    set_owner_only(&path, OwnerOnlyMode::File)
        .expect("a dropped guard must leave no armed fault behind");
    drop(guard);
}

// ---- out of space (spec 15.1): the pre-write verdict, the mid-write --

#[test]
fn the_pre_write_disk_full_verdict_is_injectable_over_the_real_probe() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    // The pipeline probes free_bytes(folder) itself (D-533) — a real
    // statvfs over the fixture folder reporting whatever the live
    // volume has. An integration test of a HIGHER layer cannot reach
    // into that probe; the override stands in for the observed
    // volume: two free bytes against three demanded.
    let _guard = fault_injection::arm_free_space_override(2);

    let err = write_target_file(&target, b"abc")
        .expect_err("two free bytes against three demanded must refuse");

    let AtomicWriteError::DiskFull(failed) = &err else {
        panic!("the shortage verdict must be DiskFull, got: {err:?}");
    };
    assert_eq!(failed.free, Some(2), "the injected observation is the fact");
    assert_eq!(failed.required, 3);
    assert_eq!(failed.step, None, "no step had run yet");
    assert_eq!(err.os_code(), None, "a decision, not an OS failure");
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
    assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);

    // The override is a STATE, not a one-shot event: under the same
    // guard a second write's probe reports the same number (a
    // one-shot consumption would let this write through).
    let err = write_target_file(&target, b"abc")
        .expect_err("the second probe under the same guard must see the same shortage");
    assert!(
        matches!(err, AtomicWriteError::DiskFull(_) if err.os_code().is_none()),
        "the second verdict is the same pre-write shortage: {err:?}"
    );
}

// The override×failed-probe interplay ("the override never fabricates
// a shortage from a failed probe") moved to the unit suite (D-533):
// the failing closure it needs no longer exists at the public
// boundary, and the pin rides atomic.rs's private probe parameter.

#[test]
fn mid_write_enospc_is_injectable_as_disk_full() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    // The OS no-space refusal std maps to ErrorKind::StorageFull — the
    // mid-write verdict the module classifies by: ENOSPC (28) on Unix,
    // ERROR_DISK_FULL (112) on Windows (CI 44864444674: a raw 28 on
    // Windows is ERROR_OUT_OF_PAPER, which is correctly NOT DiskFull).
    #[cfg(unix)]
    let no_space = io::Error::from_raw_os_error(28);
    #[cfg(windows)]
    let no_space = io::Error::from_raw_os_error(112);
    #[cfg(unix)]
    let no_space_code = no_space
        .raw_os_error()
        .expect("a raw no-space code was just set");
    #[cfg(windows)]
    let no_space_code = 112;
    let _guard =
        fault_injection::arm_atomic_fault(AtomicFault::Fail(AtomicStep::WriteSync, no_space));

    let err =
        write_target_file(&target, b"abc").expect_err("a no-space refusal must fail the write");

    let AtomicWriteError::DiskFull(failed) = &err else {
        panic!("the no-space refusal must be classified DiskFull, got: {err:?}");
    };
    assert_eq!(failed.step, Some(WriteStep::WriteSync));
    assert_eq!(failed.free, None, "no probe number exists mid-write");
    assert_eq!(err.os_code(), Some(no_space_code));
    assert!(failed.cleanup.is_none(), "the staging file was removed");
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
    assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
}

// ---- read-only (spec 15.1): the gate by fixture, the write path ------

#[test]
fn the_read_only_gate_is_driven_by_a_real_read_only_mark() {
    // T-F5's shape. The write-rights gate answers a real mark — the
    // probe IS the production check, so the point is fixture-driven
    // (no injection: the mark is cheaply arrangeable, and injecting
    // here would only test the injection).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    // Keep the original rights for the restore: `set_readonly(false)`
    // would add write bits the file may never have had; putting the
    // original back is exact.
    let original = fs::metadata(&target)
        .expect("stating the fixture must work")
        .permissions();
    let mut marked = original.clone();
    marked.set_readonly(true);
    fs::set_permissions(&target, marked).expect("marking read-only must work");

    let err = check_write_access(&target).expect_err("a read-only target must be refused");

    assert!(
        matches!(err, WriteAccessError::FileReadOnly { .. }),
        "the verdict is the §10 E_NO_WRITE_ACCESS fact: {err:?}"
    );

    // Restore so the TempDir teardown can remove the file.
    fs::set_permissions(&target, original).expect("restoring must work");
}

#[test]
fn a_read_only_volume_refusal_on_the_write_path_is_injectable() {
    // The write path's own read-only shape (EROFS = 30 on Linux,
    // a read-only filesystem refusing the staging create): the same
    // one-shot step fault injects it, and the classification is the
    // plain E_WRITE_FAILED step fact.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    let _guard = fault_injection::arm_atomic_fault(AtomicFault::Fail(
        AtomicStep::TempCreate,
        io::Error::from_raw_os_error(30),
    ));

    let err =
        write_target_file(&target, b"abc").expect_err("an injected EROFS must fail the write");

    let AtomicWriteError::WriteFailed(failed) = &err else {
        panic!("a read-only-shaped refusal must be WriteFailed, got: {err:?}");
    };
    assert_eq!(failed.step, WriteStep::TempCreate);
    assert_eq!(err.os_code(), Some(30));
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
}

// ---- locked file (spec 15.1, T-F8's schedule) -------------------------

#[test]
fn a_locked_replace_exhausts_into_file_locked() {
    // ERROR_SHARING_VIOLATION = 32: the simulated lock drives the
    // REAL §9.5 retry schedule with the recording clock, so the
    // typed endgame is drivable from outside on every platform.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    let _guard = fault_injection::arm_locked_replace(LockedReplacePlan::Exhaust { code: 32 });

    let err = write_target_file(&target, b"abc")
        .expect_err("a permanently locked target must fail the write");

    let AtomicWriteError::FileLocked(failed) = &err else {
        panic!("exhausted lock retries are E_FILE_LOCKED, got: {err:?}");
    };
    assert_eq!(failed.path, target);
    assert!(
        err.to_string().contains("3 retries failed"),
        "the §10 text pins the whole §9.5 schedule ran (the retry count is the \
         Display's own constant since D-541): {err}"
    );
    assert_eq!(err.os_code(), Some(32));
    assert!(failed.cleanup.is_none(), "the staging file was removed");
    assert_eq!(
        fault_injection::recorded_lock_pauses(),
        [
            Duration::from_millis(100),
            Duration::from_millis(300),
            Duration::from_millis(900),
        ],
        "the real schedule ran, in order, without real sleeping"
    );
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
    assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
}

// ---- the pause points (spec 15.1 "force-killing the process") --------

#[test]
fn the_pause_inside_a_write_parks_between_staging_and_rename() {
    // T-F2's window: while the write is parked, the disk holds
    // exactly what a kill there would leave — the untouched original
    // plus one sweepable staging file. The pause state is
    // thread-local (the module's documented discipline), so the
    // worker thread arms it and hands the control end over.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let target = existing(dir.path(), "AGENTS.md", b"untouched");
    let (control_tx, control_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let worker = {
        let target = target.clone();
        let control_tx = control_tx;
        thread::spawn(move || {
            let (_guard, control) = fault_injection::arm_pause(PausePlan {
                point: PausePoint::StagingSettled,
                skip: 0,
            });
            control_tx.send(control).expect("handing the control over");
            let outcome = write_target_file(&target, b"new");
            done_tx
                .send(outcome.expect("the released write must complete"))
                .expect("reporting the outcome");
        })
    };

    let control = control_rx
        .recv_timeout(WAIT)
        .expect("the worker must arm the pause");
    assert_eq!(
        control.wait_for_arrival(WAIT),
        Some(PausePoint::StagingSettled),
        "the write must park inside the window"
    );

    // The disk state in the window: the original is whole, and
    // exactly one grammar-conforming staging file exists (the debris
    // a kill would leave, sweepable by temp_files' hour rule).
    assert_eq!(
        fs::read(&target).expect("the target must survive"),
        b"untouched"
    );
    let staging: Vec<String> = entry_names(dir.path())
        .into_iter()
        .filter(|name| name != "AGENTS.md")
        .collect();
    assert_eq!(staging.len(), 1, "exactly one staging file: {staging:?}");
    assert!(
        is_app_tmp_file(&staging[0], "AGENTS.md"),
        "the parked staging file is sweepable debris: {}",
        staging[0]
    );
    // The "written and settled" half of the window: the staging file
    // holds the COMPLETE new content — a pause parked one step
    // earlier (after the create, before the write) would leave an
    // empty file and fail this assert, so the point's position
    // within the write is pinned, not just its existence.
    assert_eq!(
        fs::read(dir.path().join(&staging[0])).expect("the parked staging file must be readable"),
        b"new",
        "the staging file is settled with the full new content"
    );
    // The worker is parked, not merely past the signal: no outcome
    // can exist before the release.
    assert!(
        done_rx.try_recv().is_err(),
        "the worker must be parked inside the window"
    );

    control.release();
    worker.join().expect("the worker must not panic");
    let written = done_rx
        .recv_timeout(WAIT)
        .expect("the released write must report");
    assert_eq!(fs::read(&target).expect("the write must land"), b"new");
    assert_eq!(written.size, 3);
    assert_eq!(entry_names(dir.path()), ["AGENTS.md"], "no debris left");

    // The guard died with the worker: no pause leaked into this
    // thread's writes.
    write_target_file(&target, b"again").expect("a write on the test thread must not park");
    assert_eq!(fs::read(&target).expect("the rewrite must land"), b"again");
}

#[test]
fn the_pause_between_phases_parks_before_anything_the_write_touches() {
    // The backup phase (§9.4 phase 2) has run; the write (§9.5) is
    // parked at its entry — the between-phases window. The disk
    // holds the completed backup and the untouched target.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let repo = dir.path().join("repo");
    fs::create_dir(&repo).expect("creating the fixture repo must work");
    let target = existing(&repo, "AGENTS.md", b"old");
    let data_dir = dir.path().join("data");
    fs::create_dir(&data_dir).expect("creating the fixture data dir must work");

    let (control_tx, control_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let worker = {
        let target = target.clone();
        let data_dir = data_dir.clone();
        let control_tx = control_tx;
        thread::spawn(move || {
            let (_guard, control) = fault_injection::arm_pause(PausePlan {
                point: PausePoint::WriteEntry,
                skip: 0,
            });
            control_tx.send(control).expect("handing the control over");
            backup_call(&target, &data_dir)
                .expect("the backup phase must complete before the pause");
            write_target_file(&target, b"new").expect("the released write must complete");
            done_tx.send(()).expect("reporting the outcome");
        })
    };

    let control = control_rx
        .recv_timeout(WAIT)
        .expect("the worker must arm the pause");
    assert_eq!(
        control.wait_for_arrival(WAIT),
        Some(PausePoint::WriteEntry),
        "the write must park at its entry"
    );

    // The between-phases disk state: the backup copy exists, the
    // target is untouched, nothing is staged.
    assert_eq!(
        backup_contents(&data_dir),
        [b"old".to_vec()],
        "phase 2's copy is complete and verified"
    );
    assert_eq!(
        fs::read(&target).expect("the target must be untouched"),
        b"old"
    );
    assert_eq!(entry_names(&repo), ["AGENTS.md"], "nothing is staged yet");
    // Parked, not merely past the signal (an implementation that
    // signalled without blocking would have the write done).
    assert!(
        done_rx.try_recv().is_err(),
        "the worker must be parked at the write's entry"
    );

    control.release();
    worker.join().expect("the worker must not panic");
    done_rx.recv_timeout(WAIT).expect("the write must finish");
    assert_eq!(fs::read(&target).expect("the write must land"), b"new");
    assert_eq!(
        backup_contents(&data_dir),
        [b"old".to_vec()],
        "the write phase does not add copies"
    );
    assert_eq!(entry_names(&repo), ["AGENTS.md"]);
}

#[test]
fn the_pause_skip_counter_selects_the_later_arrival() {
    // skip = 1: the FIRST write's entry passes unparked (target A is
    // already written when the pause fires — the discriminator: a
    // broken skip counter would park at A's entry, while A is still
    // old), the second write parks. One shot: a third write after
    // the release completes without parking (the done signal could
    // not arrive otherwise).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let repo = dir.path().join("repo");
    fs::create_dir(&repo).expect("creating the fixture repo must work");
    let target_a = existing(&repo, "A.md", b"old-a");
    let target_b = existing(&repo, "B.md", b"old-b");

    let (control_tx, control_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let worker = {
        let target_a = target_a.clone();
        let target_b = target_b.clone();
        let control_tx = control_tx;
        thread::spawn(move || {
            let (_guard, control) = fault_injection::arm_pause(PausePlan {
                point: PausePoint::WriteEntry,
                skip: 1,
            });
            control_tx.send(control).expect("handing the control over");
            write_target_file(&target_a, b"new-a")
                .expect("the skipped write must complete unparked");
            write_target_file(&target_b, b"new-b").expect("the released write must complete");
            write_target_file(&target_a, b"new-a-2")
                .expect("a one-shot pause must not park the third write");
            done_tx.send(()).expect("reporting the outcome");
        })
    };

    let control = control_rx
        .recv_timeout(WAIT)
        .expect("the worker must arm the pause");
    assert_eq!(
        control.wait_for_arrival(WAIT),
        Some(PausePoint::WriteEntry),
        "the second arrival must be the parked one"
    );
    assert_eq!(
        fs::read(&target_a).expect("A must already be written"),
        b"new-a",
        "the first arrival was skipped — a pause there would leave A old"
    );
    assert_eq!(fs::read(&target_b).expect("B must still be old"), b"old-b");
    // Parked on the SECOND arrival: B's write cannot be done before
    // the release.
    assert!(
        done_rx.try_recv().is_err(),
        "the worker must be parked on the second arrival"
    );

    control.release();
    worker.join().expect("the worker must not panic");
    done_rx
        .recv_timeout(WAIT)
        .expect("the one-shot pause let the third write through");
    assert_eq!(fs::read(&target_b).expect("B must land"), b"new-b");
    assert_eq!(
        fs::read(&target_a).expect("A must be rewritten"),
        b"new-a-2"
    );
    assert_eq!(entry_names(&repo), ["A.md", "B.md"]);
}

// ---- the rename→verify window (the D-364 follow-up, T-466) -----------

/// The pause parks the anchored write AFTER the replace and BEFORE
/// the verify re-read — the window the module docs document ("an
/// external editor writing between the rename and the verification")
/// but no fault point could reach deterministically (D-364's
/// deliberate gap, closed by this task). Two attacks, driven from
/// outside while the write is parked:
///
/// * an ENTRY swap — a symlink planted at the target's name — must
///   be refused by the verify read's no-follow open (typed
///   `E_VERIFY_FAILED` with the OS code riding), never read through;
/// * an external WRITE — the settled bytes replaced — must fail the
///   digest check with the file kept and the backup intact (§10's
///   remedy), the mismatch's actual side answering the FIPS oracle
///   of what is on disk.
///
/// Both tests close on the green path at the same seam: after the
/// guard died with the worker, a clean anchored write lands.
#[cfg(unix)]
#[test]
fn an_entry_swapped_in_the_rename_verify_window_refuses_the_nofollow_verify_read() {
    use std::os::unix::fs::symlink;

    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture root must work");
    existing(&root, "AGENTS.md", b"the original");
    // The external bait, planted for real: a same-named file with
    // distinct bytes — what a verify read that FOLLOWED the planted
    // link would have answered (the digest shape, not the refusal).
    let external = dir.path().join("external");
    fs::create_dir(&external).expect("the external fixture must be creatable");
    fs::write(external.join("AGENTS.md"), b"EXTERNAL DATA")
        .expect("planting the external file must work");
    let resolved = resolve_target_path(&root, "AGENTS.md").expect("the target must resolve");

    let (control_tx, control_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let worker = {
        let target = resolved.path().to_owned();
        let control_tx = control_tx;
        thread::spawn(move || {
            let (_guard, control) = fault_injection::arm_pause(PausePlan {
                point: PausePoint::Replaced,
                skip: 0,
            });
            control_tx
                .send(control)
                .expect("handing the control over must work");
            let outcome = write_target_file_anchored(&target, b"abc");
            done_tx
                .send(outcome)
                .expect("reporting the outcome must work");
        })
    };

    let control = control_rx
        .recv_timeout(WAIT)
        .expect("the worker must arm the pause");
    assert_eq!(
        control.wait_for_arrival(WAIT),
        Some(PausePoint::Replaced),
        "the write must park between the rename and the verify"
    );

    // The window's position pins: the rename already happened (the
    // target holds the new bytes — a pause parked one step earlier,
    // T-F2's window, would leave them old) and the rename consumed
    // the staging file.
    let target = resolved.path().to_owned();
    assert_eq!(
        fs::read(&target).expect("the replaced target must be readable"),
        b"abc",
        "the rename has happened: the target holds the new bytes"
    );
    assert_eq!(
        entry_names(&root),
        ["AGENTS.md"],
        "the rename consumed the staging file"
    );
    assert!(
        done_rx.try_recv().is_err(),
        "the worker must be parked before the verify read"
    );

    // THE SWAP: the bait link takes the target's NAME — the entry
    // attack of the rename→verify window. The verify read re-opens
    // the entry no-follow under the parent handle, so the link is
    // the entry it must refuse.
    fs::remove_file(&target).expect("removing the replaced entry must work");
    symlink(external.join("AGENTS.md"), &target).expect("planting the swap must work");

    control.release();
    worker.join().expect("the worker must not panic");
    let err = done_rx
        .recv_timeout(WAIT)
        .expect("the released write must report")
        .expect_err("the swapped entry must fail the verify read");

    let AtomicWriteError::VerifyFailed(failed) = &err else {
        panic!("the swapped entry must be VerifyFailed, got: {err:?}");
    };
    assert!(
        matches!(&failed.mismatch, VerifyMismatch::Unreadable { .. }),
        "the no-follow read refuses the link instead of reading it: {:?}",
        failed.mismatch
    );
    // ELOOP's spelling is platform-defined (paths/target.rs's
    // `is_filesystem_loop`, now carrying the platforms' own constants
    // — T-604/D-538): Linux 40, macOS 62 (xnu's
    // `bsd/sys/errno.h`). The exact code rides for the §10 log line;
    // a verify read that followed the link answers the digest shape
    // instead — this code is the no-follow oracle.
    #[cfg(target_os = "macos")]
    let eloop = 62;
    #[cfg(not(target_os = "macos"))]
    let eloop = 40;
    assert_eq!(err.os_code(), Some(eloop));
    // The post-replace target is not the module's to delete (§10's
    // remedy is the backup): the planted link is still the entry.
    assert!(
        fs::symlink_metadata(&target)
            .expect("the swapped entry must still exist")
            .file_type()
            .is_symlink(),
        "the planted link was not removed by the failed write"
    );
    // The bait is untouched, and no debris anywhere.
    assert_eq!(
        fs::read(external.join("AGENTS.md")).expect("the external file must be readable"),
        b"EXTERNAL DATA",
        "the link was never followed — the external file is untouched"
    );
    assert_eq!(entry_names(&external), ["AGENTS.md"]);
    assert_eq!(entry_names(&root), ["AGENTS.md"]);

    // The guard died with the worker. The green control at the same
    // seam: a clean anchored write replaces the planted link entry
    // (rename semantics — final components are never followed) and
    // lands verified.
    write_target_file_anchored(&target, b"abc")
        .expect("a write after the guard dropped must land — no pause leaked");
    assert_eq!(fs::read(&target).expect("the write must land"), b"abc");
    assert!(
        fs::symlink_metadata(&target)
            .expect("the entry must exist")
            .file_type()
            .is_file(),
        "the anchored rename replaced the link entry with the real file"
    );
    assert_eq!(entry_names(&root), ["AGENTS.md"]);
}

#[test]
fn an_external_write_in_the_rename_verify_window_fails_the_check_and_keeps_the_backup() {
    // The digest half of the window: the module docs' documented
    // scenario, made deterministic by the pause. §10's letter is
    // pinned whole — the verdict is `E_VERIFY_FAILED`, the file is
    // deliberately NOT deleted, and the backup copy (phase 2's real
    // product) keeps the old bytes as the remedy.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let repo = dir.path().join("repo");
    fs::create_dir(&repo).expect("creating the fixture repo must work");
    existing(&repo, "AGENTS.md", b"old");
    let data_dir = dir.path().join("data");
    fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
    let resolved = resolve_target_path(&repo, "AGENTS.md").expect("the target must resolve");

    let (control_tx, control_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let worker = {
        let target = resolved.path().to_owned();
        let data_dir = data_dir.clone();
        let control_tx = control_tx;
        thread::spawn(move || {
            let (_guard, control) = fault_injection::arm_pause(PausePlan {
                point: PausePoint::Replaced,
                skip: 0,
            });
            control_tx
                .send(control)
                .expect("handing the control over must work");
            backup_call(&target, &data_dir)
                .expect("the backup phase must complete before the write");
            let outcome = write_target_file_anchored(&target, b"abc");
            done_tx
                .send(outcome)
                .expect("reporting the outcome must work");
        })
    };

    let control = control_rx
        .recv_timeout(WAIT)
        .expect("the worker must arm the pause");
    assert_eq!(
        control.wait_for_arrival(WAIT),
        Some(PausePoint::Replaced),
        "the write must park between the rename and the verify"
    );
    // The canonical spelling the anchored entry's input contract
    // demands (D-412, D-378's class, D-364 reading 4: the handed
    // form is what `resolve_target_path` ANSWERED): the sibling
    // test's own shape. The RAW fixture spelling —
    // `dir.path().join(…)` — is follow-path material only, and CI
    // 46822674092 caught it doing the anchored control write's job:
    // on the hosted runners the raw spelling is exactly the form
    // the anchor refuses — Windows 8.3 (`RUNNER~1` canonicalizes
    // to the long form; the guard refuses the divergence) and macOS
    // `/var` (the no-follow walk meets the `→ /private/var`
    // symlink and answers ENOTDIR). A symlinked TMPDIR reproduces
    // the macOS leg on Linux verbatim.
    let target = resolved.path().to_owned();
    // The window's position pins: the backup is complete, the
    // rename has happened, the staging file is consumed.
    assert_eq!(
        backup_contents(&data_dir),
        [b"old".to_vec()],
        "phase 2's copy is complete and verified"
    );
    assert_eq!(
        fs::read(&target).expect("the replaced target must be readable"),
        b"abc",
        "the rename has happened: the target holds the new bytes"
    );
    assert_eq!(
        entry_names(&repo),
        ["AGENTS.md"],
        "the rename consumed the staging file"
    );
    assert!(
        done_rx.try_recv().is_err(),
        "the worker must be parked before the verify read"
    );

    // THE INJECTION: the external write in the window — the settled
    // target becomes the EMPTY content, whose FIPS 180-2 digest is
    // the independent oracle for the mismatch's actual side.
    fs::write(&target, b"").expect("the external write must work");

    control.release();
    worker.join().expect("the worker must not panic");
    let err = done_rx
        .recv_timeout(WAIT)
        .expect("the released write must report")
        .expect_err("the tampered target must fail the check");

    let AtomicWriteError::VerifyFailed(failed) = &err else {
        panic!("a digest mismatch must be VerifyFailed, got: {err:?}");
    };
    assert_eq!(
        failed.expected_sha256_hex, ABC_SHA256,
        "the expected side is the digest of what this run wrote"
    );
    let VerifyMismatch::Digest { actual_sha256_hex } = &failed.mismatch else {
        panic!(
            "the mismatch must carry the actual digest: {:?}",
            failed.mismatch
        );
    };
    assert_eq!(
        actual_sha256_hex, EMPTY_SHA256,
        "the actual side is the FIPS oracle of what is on disk"
    );
    // §10's remedy: the file is deliberately NOT deleted, and the
    // backup copy keeps the old bytes.
    assert_eq!(
        fs::read(&target).expect("the file must stay"),
        b"",
        "the written-over bytes must not be removed by the module"
    );
    assert_eq!(
        backup_contents(&data_dir),
        [b"old".to_vec()],
        "the backup survives as §10's remedy"
    );
    assert_eq!(entry_names(&repo), ["AGENTS.md"], "no debris");

    // The guard died with the worker. The green control at the same
    // seam: a clean anchored write lands.
    write_target_file_anchored(&target, b"abc")
        .expect("a write after the guard dropped must land — no pause leaked");
    assert_eq!(fs::read(&target).expect("the write must land"), b"abc");
    assert_eq!(
        backup_contents(&data_dir),
        [b"old".to_vec()],
        "the write phase does not add copies"
    );
    assert_eq!(entry_names(&repo), ["AGENTS.md"]);
}
