//! Target-file watching (spec 5.7, SYS-007/SYS-009; DECISIONS.md D-004):
//! the debounced file-system watcher over exactly the set of target
//! files the caller hands in — one logical watch per file, no tree
//! walks, no other responsibility.
//!
//! The module is deliberately mechanic, not semantic: it knows file
//! paths and events, nothing about projects, builds or schemes. The
//! app-layer service (`src-tauri/src/file_watch/mod.rs`) decides WHICH
//! files make up the set (active + available projects, §5.7's closed
//! name list) and what an event MEANS (the SYS-008 re-read and
//! comparison); this crate only keeps the watches and the debounce
//! honest. That split keeps the file-system half testable without a
//! database and without Tauri (the crate's standing boundary, D-010).
//!
//! # The watch sits on the parent directory, one per directory
//!
//! SYS-007 words the mechanics "one watch per file", and the watcher
//! honors that as a PER-FILE guarantee: every file in the set is
//! observed individually (its events, and only its events, are
//! delivered), no file is watched twice, and no directory tree is
//! ever walked recursively. The underlying `notify` watch is placed
//! on the file's PARENT directory, non-recursively, because the
//! inotify backend watches inodes: this app's own atomic writes
//! (§9.5 write-then-rename) and every editor's atomic save replace
//! the target with a NEW inode, and a watch pinned to the old inode
//! would silently stop seeing the file — exactly the external edits
//! this watcher exists to catch. A directory watch survives the
//! rename by construction. Directories are deduplicated: two target
//! files in one repository root share one watch, which is also the
//! kind posture toward `fs.inotify.max_user_watches` (SYS-010's
//! budget).
//!
//! # The converged set and the tolerated root
//!
//! [`TargetWatcher::set_files`] is a full-set operation, the
//! idempotent way in: it converges the live watches to exactly the
//! wanted files (adds the new directories, drops the emptied ones,
//! keeps the rest), however many times it runs and whatever the
//! previous set was. A directory that CANNOT be watched — the root
//! is gone, a dead drive, permissions — is not an error: the file
//! simply leaves the converged set `TargetWatcher::watched_files`
//! answers, and the next `set_files` retries it (an unavailable
//! project has no watch, per SYS-007's removal rule; the
//! availability gate itself is the caller's) — with one deliberate
//! exception: a refusal that is no evidence about the watch's life
//! (class [`WatchRefusalKind::Other`], from an arm that did not
//! disarm first) leaves a converged entry's carried liveness
//! standing. Nothing panics and nothing is
//! watched half-way: the map is the truth — and the map has TWO
//! halves, the names (the event filter) and each entry's LIVENESS
//! (the reporting truth). The re-arm every pass performs is the
//! liveness probe: an armed watch is live, a refusal of class
//! [`WatchRefusalKind::Gone`] or [`Limit`](WatchRefusalKind::Limit) proves the watch cannot
//! exist (the phantom shapes D-139 recorded — a directory deleted
//! for good, a watch lost to a delete-recreate with the limit
//! blocking the re-add — no longer count as watched and surface in
//! `TargetWatcher::unwatched_files` instead), a refusal of
//! class [`WatchRefusalKind::Other`] is no evidence, the entry's
//! last known liveness standing — and a refusal marked
//! [`WatchRefused::disarmed`] (the production arm's
//! disarm-then-arm, D-371) is conclusive whatever its class: the
//! backend removed the watch before the arm refused, so there is
//! no watch left to carry.
//!
//! # Events
//!
//! All deliveries pass through `notify-debouncer-full`'s debounce
//! window (SYS-007's 300 ms in production; a caller-chosen
//! [`Duration`], so tests run a short window) and land on the
//! caller's [`std::sync::mpsc::Sender`] as [`WatchEvent`]s — one per
//! affected watched file: [`WatchEvent::Changed`] for anything that
//! created, modified or renamed onto the name, [`WatchEvent::Removed`]
//! for a removal or a rename-away of it. A removal of the watched
//! DIRECTORY itself — the kernel's `IN_DELETE_SELF`, which inotify
//! reports as a directory-level `Remove` whose path is the watched
//! directory — arrives as [`WatchEvent::DirRemoved`] carrying the
//! watched file paths that directory served: the kernel ended the
//! watch, and the event is what tells the caller to converge the
//! watch set again (D-581's probe: without this passthrough a whole-
//! directory deletion delivered nothing at all). On Windows the
//! backend emits NO event for the directory itself — it unwatches
//! silently (notify 8.2.2 `src/windows.rs:367-374`, D-641's verified
//! boundary) — so the same contract is reached by TRANSLATION there:
//! a watched name's removal whose parent directory is gone at flush
//! time, the only shape Windows delivers for a deleted watched
//! directory, is normalized into the same `DirRemoved` (the
//! existence probe is the cfg-gated platform fact, rule 3; the
//! translation branch itself runs on every platform). Two Windows
//! residuals stay on the anchor/next-full-pass path: a directory
//! recreated inside the debounce window reads alive at flush (its
//! children deliver ordinary `Removed`s), and a deletion whose
//! flush batch carries no watched-name removal delivers nothing at
//! all — the backend's unwatch is silent. `notify` access-only noise
//! (reads) is dropped. The backend's LOST-EVENTS signals arrive as
//! [`WatchEvent::Backend`] — one event per debouncer batch: the
//! event-queue overflow (SYS-010's case, which inotify delivers as
//! a rescan flag riding an ordinary batch, with no paths of its
//! own) and a stream error batch alike. The caller's documented
//! response is to re-check every target file once, and the logging
//! of the failure belongs to the app layer's facade. A REFUSED
//! WATCH (an unwatchable root, the inotify watches limit) is a
//! different, persistent fact: it never reaches the event stream —
//! the file stays out of the converged set (freshly refused, or —
//! once the refusal's class proves the watch dead, the liveness
//! rule above — refused on re-arm), and the caller
//! reads the gap from `TargetWatcher::unwatched_files` instead
//! (turning a refusal into an event would loop: `Backend` →
//! re-check → `set_files` → `Backend`, with nothing new to say).
//! [`TargetWatcher::set_files`]'s own answer carries the same gap
//! WITH the refusal's evidence class per file — the form the SYS-010
//! warning line and non-blocking notice consume (D-155). The
//! classification is advisory — honest state comes from
//! re-reading the file — but it is tested as delivered.
//!
//! # The backend seam
//!
//! The two calls `set_files` makes of the watching backend — arm
//! and disarm one non-recursive directory watch — sit behind
//! [`WatchBackend`], with [`NotifyBackend`] (one
//! `notify-debouncer-full` debouncer) as the production arm. The
//! seam is D-137's recorded follow-up P3-7: the inotify watches
//! limit refuses an EXISTING, healthy directory, and no filesystem
//! fixture can reproduce that on demand — the kernel refuses only
//! once `fs.inotify.max_user_watches` is genuinely exhausted
//! (notify 8.2 surfaces it as `MaxFilesWatch` after the kernel's
//! watch-limit `ENOSPC`; the separate INSTANCES limit `EMFILE`
//! fails the watcher at CONSTRUCTION — `inotify_init` allocating
//! the descriptor — which is [`WatcherInitError`]'s
//! no-watch-at-all degrade, not a per-directory refusal: adding a
//! watch allocates no descriptor and cannot fail with `EMFILE`).
//! Tests substitute a backend with a controlled refusal and drive
//! the REAL convergence, while [`TargetWatcher::new`] stays the
//! unchanged production constructor and
//! `TargetWatcher::with_backend` is the seam's way in.
//!
//! The production arm is DISARM-THEN-ARM on Linux (the platform
//! whose `RecommendedWatcher` is the inotify backend; D-371, the
//! owner's hardening of D-256's diagnosed race):
//! [`NotifyBackend::watch`] unwatches the path before arming it,
//! every time. notify 8.2.2's inotify backend keys its watch map by
//! PATH STRING and cleans up a deleted directory's watch only when
//! the event loop reaches the kernel's queued `IN_DELETE_SELF` — so
//! a re-arm of a deleted-and-recreated directory can race that
//! cleanup: the arm merges masks with the stale path entry,
//! re-resolves the path onto the NEW inode (a fresh descriptor,
//! `Ok` answered), and the delayed `DELETE_SELF` then removes the
//! FRESH entry and kills the FRESH descriptor — a watch the caller
//! was told was armed, silently dead, with the seam reporting
//! nothing. Removing the watch first closes the race by
//! construction and order-invariance (the mechanics, with the
//! source citations, live on [`NotifyBackend::watch`]); no probe
//! event and no timing verdict is involved — the arm cannot be
//! killed, rather than being detected after the fact. The refusal
//! that follows a disarm is conclusive evidence the watch cannot
//! exist ([`WatchRefused::disarmed`], the round-1 P1 semantics) —
//! the arm-time permission failure has no live watch to hide
//! behind. The other platforms keep the plain re-arm (the race is
//! the inotify path-keyed cleanup; re-watching on FSEvents or
//! Windows would churn a per-path stream per pass for no
//! diagnosed gain), and their refusals keep the class-based
//! evidence rule.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ffi::OsString;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, mpsc::Sender};
use std::time::Duration;

use notify_debouncer_full::notify::RecommendedWatcher;
use notify_debouncer_full::notify::RecursiveMode;
use notify_debouncer_full::notify::event::{EventKind, ModifyKind, RenameMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};

/// One debounced fact about the watched set (spec 5.7): one file was
/// changed (created, written, renamed over) or removed (deleted,
/// renamed away), the watched directory itself was removed, or the
/// backend reported trouble.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchEvent {
    /// The file name now holds different (or new) bytes. The event is
    /// advisory: the honest check is reading the file.
    Changed(PathBuf),
    /// The file name no longer exists on disk (a removal or a
    /// rename-away).
    Removed(PathBuf),
    /// The watched DIRECTORY itself was removed (Linux inotify's
    /// `IN_DELETE_SELF` / a directory-level `Remove`): the backend
    /// ended the directory's watch, so every watched name the
    /// directory served is no longer observed (D-581's probe: the
    /// debouncer flushes the directory's own `Remove`, and the
    /// name-filter would otherwise drop it because the directory is
    /// not a watched file name). Windows translation (D-641, the CI
    /// 49402372070 fix): notify 8.2.2's Windows backend unwatches a
    /// deleted directory without emitting an event
    /// (`src/windows.rs:367-374`), so `dispatch` normalizes there
    /// instead — a watched name's removal whose parent directory is
    /// gone at flush time (the children's own `FILE_ACTION_REMOVED`s
    /// are the only shape the Windows stream carries for a deleted
    /// watched directory) becomes this same variant: the platform
    /// fact sits behind the cfg-gated existence probe
    /// (`watched_dir_is_gone`) while the translation itself runs
    /// on every platform. Residual boundaries — honestly narrower
    /// than D-635's original, but two, both Windows-only and both
    /// owned by the anchors and the next full pass: (i) a directory
    /// deleted AND recreated inside the debounce window reads alive
    /// at flush time, so its children deliver ordinary [`Removed`](WatchEvent::Removed)
    /// events (the pre-signal shape — the in-window fast clone);
    /// (ii) a deletion whose flush batch carries NO watched-name
    /// removal leaves nothing to probe — the watched file's own
    /// removal flushed in an earlier batch while the parent still
    /// lived, or the names were absent from the directory at
    /// deletion — and the backend's unwatch is silent, so no event
    /// of any kind arrives (the pre-T-695 shape, D-581's original
    /// silence).
    /// Carries those watched file paths —
    /// the same watched-name path vocabulary as `Changed`/`Removed`,
    /// deterministic order — so the caller can route them to the
    /// projects they name. The caller's response is ONE full refresh
    /// (its `set_files` re-arms the directory if it is back); a
    /// partial file-check cannot heal the dead watch.
    DirRemoved(Vec<PathBuf>),
    /// The watcher backend lost or cannot trust its event stream
    /// (SYS-010's event-queue overflow — delivered by inotify as a
    /// rescan flag riding an ordinary batch — or a stream error
    /// batch; a refused watch is NOT this, see
    /// `TargetWatcher::unwatched_files`). The failure's details
    /// belong to the app layer's logging; the sanctioned reaction
    /// here is one full re-check of every target file.
    Backend,
}

/// The failure of [`TargetWatcher::new`]: the debouncer and its
/// backend could not be constructed at all (a system watcher limit, a
/// resource error). Watching individual directories cannot fail this
/// way — [`TargetWatcher::set_files`] tolerates those (module docs).
/// Carries a class-only diagnostic string, never file content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WatcherInitError(String);

impl WatcherInitError {
    /// Wraps the class-only diagnostic — the backend's own error text,
    /// never file content. The construction seam for callers that need
    /// to state an init failure the backend did not produce (the
    /// logging facade's line tests; a fake backend's refusal),
    /// mirroring [`WatchRefused::new`]. Test/fixture-only since
    /// T-609: production init failures come from the backend itself;
    /// the external line tests reach this constructor through the
    /// `fixtures` feature (eunomia-sync's dev edge), and this crate's
    /// own suites through `cfg(test)`.
    #[cfg(any(test, feature = "fixtures"))]
    pub fn new(reason: String) -> Self {
        Self(reason)
    }
}

impl fmt::Display for WatcherInitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "the file watcher backend failed to start: {}", self.0)
    }
}

impl std::error::Error for WatcherInitError {}

/// The class of a [`WatchRefused`]: what the refusal SAYS happened —
/// the phrasing axis `set_files`'s answer reports. The liveness axis
/// [`TargetWatcher::set_files`] reads is
/// [`WatchRefused::proves_dead`] (the class rule OR the backend's
/// disarm marking, D-371): a converged entry whose re-arm is refused
/// must stop counting as watched when — and only when — the refusal
/// proves the watch cannot exist (D-139's recorded follow-up).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WatchRefusalKind {
    /// The directory watch cannot exist because the path is not a
    /// directory anymore: the production backend establishes this by
    /// the STAT (a missing path, or a file standing where the
    /// directory was) before it arms anything, because notify's
    /// backends disagree on how a missing path reaches the caller
    /// (the Windows backend refuses with a generic error — see
    /// [`NotifyBackend::watch`]); inotify's `PathNotFound` maps here
    /// too. Any watch the directory had cannot exist: the kernel
    /// ends a deleted directory's watch with the silent `IN_IGNORED`.
    Gone,
    /// The watch-limit refusal (`fs.inotify.max_user_watches`,
    /// SYS-010; notify's `MaxFilesWatch`). For an arm that did not
    /// disarm first, the kernel never refuses the re-arm of a
    /// genuinely live watch — a `MASK_ADD` re-add updates the
    /// existing mark without allocating — so a limit refusal of a
    /// converged directory proves the watch was LOST. The production
    /// arm is disarm-then-arm (D-371): at re-arm time there IS no
    /// kernel watch (the disarm removed it), every arm allocates,
    /// and a limit refusal is conclusive by construction — the
    /// [`WatchRefused::disarmed`] evidence, which this class
    /// implies either way.
    Limit,
    /// Any other refusal (an I/O error, an unreachable mount,
    /// permissions): its evidence depends on the arm's shape. For a
    /// backend that arms over a live watch it is NOT evidence about
    /// the watch's life — an existing kernel watch keeps delivering
    /// through one — so the entry's last known liveness stands. For
    /// an arm that ran after the backend DISARMED the directory
    /// (the production arm, D-371) there is no watch left to carry:
    /// such a refusal is built with [`WatchRefused::disarmed`] and
    /// is conclusive regardless of this class (the round-1 P1 fix —
    /// otherwise an arm-time permission failure would report a
    /// phantom watch, exactly the failure class D-256 removes).
    Other,
}

/// The refusal of one directory watch: the backend would not arm a
/// watch on the directory — on Linux the WATCHES limit
/// (`fs.inotify.max_user_watches`, surfaced by notify 8.2 as
/// `MaxFilesWatch` after the kernel's `ENOSPC`), elsewhere an
/// unwatchable or vanished root. (The separate INSTANCES limit
/// `EMFILE` never gets this far: `inotify_init` fails at watcher
/// CONSTRUCTION, which is [`WatcherInitError`]'s no-watch-at-all
/// degrade — adding a watch allocates no descriptor.) It is the
/// refusal's EVIDENCE envelope, not a diagnostic: it carries the
/// refusal's [`WatchRefusalKind`] — the phrasing class the seam
/// reports through `set_files`'s answer — and the liveness marking,
/// and no text, because nothing ever read one (the audit's
/// diagnostics-nobody-reads finding, D-541: the class is the log
/// fact, the app layer warns counts per class). The watcher's
/// response never branches on any per-refusal detail: a refusal is a
/// persistent fact about the directory, answered by the converged
/// set and `set_files`'s answer, not an error and not an event
/// (module docs).
///
/// The evidence has TWO axes, kept deliberately separate: the CLASS
/// (what happened — `set_files`'s answer's phrasing axis, honest for
/// the UI) and whether the refusal PROVES the watch cannot exist
/// (the liveness axis [`TargetWatcher::set_files`] reads). They
/// coincide for a backend that arms over a live watch — a
/// `Gone`/`Limit` class proves the watch dead, an `Other` class
/// proves nothing and the entry's carried liveness stands — but they
/// DIVERGE for the production arm's disarm-then-arm (D-371): a
/// refusal that arrives after the backend disarmed the directory
/// answers a watch that no longer exists, whatever the class says.
/// Such refusals are built with [`WatchRefused::disarmed`] and read
/// with [`WatchRefused::proves_dead`], which is conclusive for them
/// regardless of class.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WatchRefused {
    /// What the refusal proves about the watch (see
    /// [`WatchRefusalKind`]).
    kind: WatchRefusalKind,
    /// Whether the refusing arm ran over a backend that had just
    /// DISARMED the directory — the refusal then answers a watch
    /// that no longer exists (see [`WatchRefused::disarmed`]).
    disarmed: bool,
}

impl WatchRefused {
    /// The refusal of an arm that did NOT disarm first: its class
    /// alone is the evidence ([`WatchRefusalKind::Gone`] and
    /// [`Limit`](WatchRefusalKind::Limit) prove the watch dead, [`Other`](WatchRefusalKind::Other) proves nothing).
    pub fn new(kind: WatchRefusalKind) -> Self {
        Self {
            kind,
            disarmed: false,
        }
    }

    /// The refusal of an arm that ran after the backend DISARMED the
    /// directory (the production arm's disarm-then-arm, D-371): the
    /// old watch is already gone, so the refusal proves the watch
    /// cannot exist whatever its class says — an `Other` refusal
    /// here (an arm-time permission or I/O failure) is a dead watch,
    /// not "no evidence" (the round-1 P1 fix: carrying liveness
    /// through it would report a phantom — the exact failure class
    /// D-256 exists to remove, reachable through the disarm's own
    /// door). The class stays what it is: the seam's phrasing axis
    /// is untouched, only the evidence is conclusive.
    pub fn disarmed(kind: WatchRefusalKind) -> Self {
        Self {
            kind,
            disarmed: true,
        }
    }

    /// The refusal's evidence class: what this refusal proves about
    /// the watch (see [`WatchRefusalKind`]).
    #[must_use]
    pub fn kind(&self) -> WatchRefusalKind {
        self.kind
    }

    /// Whether the refusal PROVES the watch cannot exist: the
    /// class rule (a `Gone`/`Limit` class proves it) or the backend's
    /// own disarm (see [`WatchRefused::disarmed`]) — the liveness
    /// half of the convergence's evidence reading, kept separate
    /// from the class the seam reports.
    #[must_use]
    pub fn proves_dead(&self) -> bool {
        self.disarmed || self.kind != WatchRefusalKind::Other
    }
}

/// The watching backend [`TargetWatcher`] drives: the two calls
/// `set_files` makes — arm one non-recursive directory watch, disarm
/// one — nothing more. The production arm is [`NotifyBackend`] over
/// `notify-debouncer-full`; the seam (D-137's recorded follow-up
/// P3-7) exists so a test can refuse a watch on an EXISTING healthy
/// directory — the exact shape of the inotify watch limit
/// (SYS-010), which no filesystem fixture can reproduce on demand —
/// and observe the real convergence's answer to it.
///
/// The contract of [`WatchBackend::watch`]: arming a directory that
/// is already armed must behave like arming it fresh (the caller
/// re-arms unconditionally — the kernel can lose a watch behind its
/// back, so every wanted directory gets the syscall again on every
/// pass; the production arm implements this LITERALLY on Linux
/// (the inotify platform), as disarm-then-arm — see
/// [`NotifyBackend::watch`] and D-371). A backend that DISARMS
/// before arming must build its arm refusals with
/// [`WatchRefused::disarmed`] — the refusal then proves the watch
/// cannot exist whatever its class, because the backend removed it;
/// a backend that arms over a live watch keeps the plain
/// [`WatchRefused::new`] and the class-based evidence rule. A
/// refusal is a fact until a later call succeeds; the caller never
/// retries within one `set_files` pass.
pub trait WatchBackend {
    /// Arms (re-arms) the non-recursive watch of `dir`.
    ///
    /// # Errors
    ///
    /// [`WatchRefused`] when the backend will not arm the watch —
    /// the watch limit, an unwatchable root, a dead volume. The
    /// caller reads the refusal's evidence
    /// ([`WatchRefused::proves_dead`]) for its liveness bookkeeping
    /// and its class for the seam's phrasing; the caller's response
    /// is the converged set, not the error.
    fn watch(&mut self, dir: &Path) -> Result<(), WatchRefused>;

    /// Disarms the watch of `dir`. The caller treats the directory
    /// as forgotten either way: a failure here means the backend
    /// already dropped the watch (or the volume died), and the next
    /// `set_files` re-adds it cleanly — so there is nothing to
    /// report.
    fn unwatch(&mut self, dir: &Path);
}

/// The production [`WatchBackend`]: one `notify-debouncer-full`
/// debouncer (SYS-007's 300 ms window in production) whose event
/// thread runs the extracted `dispatch` over the shared watch map
/// and the caller's sink. Built by [`TargetWatcher::new`]; dropping
/// it stops the backend.
///
/// [`NotifyBackend::watch`] is disarm-then-arm on the inotify
/// platform — the D-371 hardening of D-256's diagnosed same-path
/// re-arm race (module docs): every arm first unwatches the path, so
/// notify's path-keyed stale entry (and its descriptor mirror) is
/// gone before `inotify_add_watch` runs, and the delayed kernel
/// events of a deleted-and-recreated directory can no longer kill
/// the freshly armed descriptor. The arm's refusals are then
/// conclusive evidence (marked [`WatchRefused::disarmed`], the
/// round-1 P1 semantics): the disarm already removed the watch, so
/// whatever the refusal's class, no watch exists to carry. The
/// other platforms keep the plain re-arm and the class-based rule
/// (module docs).
pub struct NotifyBackend {
    /// The debouncer guard; owns the backend thread and stops it on
    /// drop. `watch`/`unwatch` are the only calls made on it.
    debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

impl NotifyBackend {
    /// Builds the debouncer with the `debounce` window, wiring its
    /// event thread to `dirs` (the shared filter map) and `events`
    /// (the sink). The callback is a one-line forward into
    /// `dispatch` — the mapping itself lives there, extracted so
    /// both of its arms (deliveries and the overflow signal) are
    /// testable without notify's own event thread.
    fn new(
        debounce: Duration,
        dirs: WatchedDirs,
        events: Sender<WatchEvent>,
    ) -> Result<Self, WatcherInitError> {
        let filter_dirs = dirs;
        let sink = events;
        let debouncer = new_debouncer(debounce, None, move |result: DebounceEventResult| {
            dispatch(result, &filter_dirs, &sink);
        })
        .map_err(|error| WatcherInitError(error.to_string()))?;
        Ok(Self { debouncer })
    }
}

impl WatchBackend for NotifyBackend {
    fn watch(&mut self, dir: &Path) -> Result<(), WatchRefused> {
        // The gone-for-good fact is established by the STAT, not by
        // the backend's refusal vocabulary: notify's backends
        // disagree on how a missing path reaches the caller (inotify
        // remaps the kernel's ENOENT to `PathNotFound` — 8.2.2
        // `src/inotify.rs:451-457` — and FSEvents pre-checks with
        // `path_not_found()` — `src/fsevent.rs:372-375` — but the
        // Windows backend refuses with a GENERIC error before any
        // syscall — `src/windows.rs:557-564`), so the error kind
        // alone cannot carry the class. The stat is one metadata
        // probe per directory per full pass, beside the watch
        // syscall the pass already pays; any other stat failure is
        // no evidence and falls through to the backend, whose own
        // refusal (if any) classifies there — as does the TOCTOU
        // race (the directory vanishing between the stat and the
        // syscall).
        if dir_absent_by_stat(dir) {
            return Err(WatchRefused::new(WatchRefusalKind::Gone));
        }
        // DISARM-THEN-ARM (D-371, the owner's hardening of D-256's
        // race, round-1 amended): the arm must not merge with a
        // stale path entry. notify 8.2.2's INOTIFY backend keys
        // `watches` by PATH STRING and removes a deleted directory's
        // entry only when the event loop reads the kernel's queued
        // IN_DELETE_SELF — a re-arm processed FIRST finds the stale
        // entry, merges masks with it (inotify.rs:441-444, MASK_ADD)
        // and re-resolves the path onto the recreated directory's
        // NEW inode: a fresh descriptor, Ok answered — and the
        // delayed DELETE_SELF then resolves the dead descriptor's
        // mirrored path, removes the FRESH entry and runs
        // inotify_rm_watch on the FRESH descriptor (inotify.rs
        // :305-315 the path-keyed handler, :379-383 the post-batch
        // cleanup, :475-503 the removal): the watch this call
        // reported armed is silently dead, the seam reports nothing,
        // delivery is empty at any deadline. Unwatching first closes
        // it by construction: `unwatch` travels the same FIFO
        // channel to the same event-loop thread and blocks for its
        // reply exactly like the arm, and `remove_watch(path, ..)`
        // (inotify.rs:475-503) removes the path's CURRENT map entry
        // and that entry's own descriptor mirror — the rm_watch
        // EINVAL of an already kernel-invalidated descriptor is
        // logged and ignored at :527-531, the map cleanup runs
        // regardless — so the arm below finds no entry to merge
        // with, and the stale kernel event, whenever the loop reads
        // it, resolves to an unknown descriptor and is dropped
        // (:222-228; in practice — the kernel reuses a descriptor
        // NUMBER only after wrapping its whole space, so a recycled
        // id colliding with the stale event is a documented
        // theoretical, per inotify(7) BUGS). Order-invariant: a
        // DELETE_SELF processed before the disarm removes the stale
        // entry itself and the unwatch answers WatchNotFound —
        // ignored here, equally safe; a failure of any other kind is
        // the already-dropped-watch case `unwatch`'s contract
        // tolerates.
        //
        // The closure against the twice-raced shape (a stale
        // `paths[old_wd]` mirror surviving while `watches[path]`
        // holds a fresh entry) is UNREACHABILITY, not a sweep: the
        // non-recursive `remove_watch` behind unwatch does NOT
        // remove other descriptors' mirrors (:486-498 is gated on
        // `is_recursive || remove_recursive`, both false here) — but
        // that poisoned state needs an arm that merged with a stale
        // entry (the MASK_ADD arm's replacing `Ok` arm,
        // inotify.rs:461-468, which leaves the old mirror behind),
        // and with every arm preceded by this disarm no arm can ever
        // take it. Nothing else inserts into the maps for our
        // non-recursive watches.
        //
        // The arm's refusal is then CONCLUSIVE whatever its class
        // (round-1 P1): the disarm already removed the watch, so an
        // `Other`-class arm failure (an arm-time permission or I/O
        // refusal, reachable by a mid-session chmod) answers a
        // watch that cannot exist — `arm_refusal` marks it
        // [`WatchRefused::disarmed`] and the convergence drops
        // liveness instead of carrying it into a phantom.
        //
        // Cost and surface (recorded in D-371): one round-trip and
        // one rm_watch syscall per directory per pass; a
        // sub-millisecond window per directory where it is unwatched
        // mid-pass; kernel events of the disarmed descriptor that
        // the loop reads AFTER the disarm drop as unknown-descriptor
        // noise (those read before it still resolve through the old
        // mirror and deliver — the disarm is not an event barrier) —
        // all three healed by the full pass's own re-read of every
        // wanted file (the caller arms, then re-reads); the watch
        // budget only loosens (the kernel frees the old watch before
        // the new one allocates). The disarm is gated to Linux, the
        // platform whose `RecommendedWatcher` is the inotify backend
        // (rule 3): the diagnosed race is notify's inotify
        // path-keyed cleanup; the FSEvents and Windows backends have
        // no such map, and re-watching there churns a per-path
        // STREAM per pass for no diagnosed gain — their behavior
        // stays the pre-fix plain re-arm, unchanged and CI-proven.
        #[cfg(target_os = "linux")]
        let _ = self.debouncer.unwatch(dir);
        self.debouncer
            .watch(dir, RecursiveMode::NonRecursive)
            .map_err(|error| arm_refusal(&error))
    }

    fn unwatch(&mut self, dir: &Path) {
        let _ = self.debouncer.unwatch(dir);
    }
}

/// Maps notify's platform-neutral error kind onto the refusal's
/// evidence class ([`WatchRefusalKind`]) — the FALLBACK half of the
/// production classification, reached when the stat pre-check in
/// [`NotifyBackend::watch`] proved nothing and the backend's own
/// arming refused: verified in the registry sources, notify 8.2.2
/// `src/inotify.rs:451-457` — the watches limit's kernel `ENOSPC`
/// is remapped to `MaxFilesWatch`, an io `NotFound` (the TOCTOU
/// race) to `PathNotFound` — and the debouncer hands the watcher's
/// synchronous `Result` through untouched (notify-debouncer-full
/// 0.7.0 `src/lib.rs:600-608`). Everything else stays `Other`: an
/// I/O or permissions refusal is not evidence about a watch's life.
fn refusal_kind(error: &notify_debouncer_full::notify::Error) -> WatchRefusalKind {
    use notify_debouncer_full::notify::ErrorKind;
    match &error.kind {
        ErrorKind::PathNotFound => WatchRefusalKind::Gone,
        ErrorKind::MaxFilesWatch => WatchRefusalKind::Limit,
        _ => WatchRefusalKind::Other,
    }
}

/// The arm's refusal, carrying the evidence the convergence reads:
/// on Linux (the inotify platform) the arm ran disarm-then-arm
/// (D-371), so
/// the refusal answers a watch the disarm already removed —
/// CONCLUSIVE whatever the class, marked
/// [`WatchRefused::disarmed`] (the round-1 P1 fix: an `Other`-class
/// arm failure there is a dead watch, not "no evidence", and
/// carrying liveness through it would report a phantom). The other
/// platforms keep the plain re-arm (the disarm is inotify-only,
/// rule 3) and with it the class-based rule: their arm did not
/// remove anything, so an `Other` refusal still proves nothing
/// about a watch that may keep delivering.
fn arm_refusal(error: &notify_debouncer_full::notify::Error) -> WatchRefused {
    // The backend's own error text is deliberately not carried
    // (D-541): nothing ever read it — the class is the log fact, the
    // app layer warns counts per class — and notify's Display
    // renders the full directory paths, a payload no consumer wanted.
    #[cfg(target_os = "linux")]
    let refused = WatchRefused::disarmed(refusal_kind(error));
    #[cfg(not(target_os = "linux"))]
    let refused = WatchRefused::new(refusal_kind(error));
    refused
}

/// The live watch map shared with the debouncer's event thread: the
/// watched directories and, per directory, the exact file names the
/// events are filtered to. Behind a [`Mutex`] because the debouncer's
/// closure reads it from its own thread while `set_files` mutates it;
/// every critical section is short and never blocks on I/O, and every
/// production lock goes through [`lock_watch_map`] (D-664).
type WatchedDirs = Arc<Mutex<HashMap<PathBuf, BTreeSet<OsString>>>>;

/// Locks the live watch map, recovering from poison (T-739, D-664).
///
/// This crate has no logging facility, and the owner's dependency
/// constraint forbids adding one, so unlike the shell's recover +
/// clear + log policy this helper is recover + clear only: a poisoned
/// lock means an earlier holder panicked inside one of the short
/// synchronous sections over the plain watch map, the stored map is
/// recovered with [`PoisonError::into_inner`], and `clear_poison`
/// stops later locks from re-seeing a failure that was handled.
///
/// [`PoisonError::into_inner`]: std::sync::PoisonError::into_inner
fn lock_watch_map(dirs: &WatchedDirs) -> MutexGuard<'_, HashMap<PathBuf, BTreeSet<OsString>>> {
    match dirs.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            dirs.clear_poison();
            poisoned.into_inner()
        }
    }
}

/// A debounced watcher over a caller-defined set of target files
/// (spec 5.7, SYS-007): constructed once with the debounce window and
/// the event sink, then driven entirely through
/// [`TargetWatcher::set_files`] — the full-set, idempotent update.
///
/// Dropping the value stops the backend; the sender passed to
/// [`TargetWatcher::new`] sees the channel close.
///
/// Generic over the [`WatchBackend`] seam (module docs): the default
/// is the production [`NotifyBackend`], so plain `TargetWatcher`
/// everywhere means the real thing, and
/// `TargetWatcher::with_backend` is the test seam's way in.
pub struct TargetWatcher<B: WatchBackend = NotifyBackend> {
    /// The watching backend (the seam, module docs):
    /// [`NotifyBackend`] from [`TargetWatcher::new`], a test fake
    /// through `TargetWatcher::with_backend`.
    backend: B,
    /// The live watch map (module docs) — shared with the event
    /// closure, which filters by it.
    dirs: WatchedDirs,
    /// The liveness half of the converged map: the wanted directories
    /// whose watch the backend ARMED at the last `set_files` pass, or
    /// whose last known liveness stands because a later re-arm
    /// refusal carried no evidence (class [`WatchRefusalKind::Other`]
    /// — D-139's phantom-entry follow-up). Kept beside the shared
    /// `dirs` map, not inside it: the debouncer's event thread
    /// filters by NAMES only (a dead watch delivers nothing anyway,
    /// and a carried-live entry must keep delivering), so liveness
    /// never crosses that lock — only `set_files` and the queries
    /// touch it, all on the caller's side. Invariant: every live
    /// directory is a key of the map.
    live: BTreeSet<PathBuf>,
    /// The refusal-evidence half: the CLASS of the last refusal each
    /// wanted directory's re-arm answered, cleared by a successful
    /// arm and dropped when the directory leaves the wanted set —
    /// the phrasing class the seam reports, kept so `set_files`'s
    /// answer can explain every wanted-but-unwatched file with its
    /// parent directory's class — the SYS-010 notice and warning
    /// line's data (D-155). The
    /// liveness half of that evidence lives in the refusal itself
    /// ([`WatchRefused::proves_dead`], read at arm time — this map
    /// keeps only the class). A file
    /// with no recorded parent class answers [`WatchRefusalKind::
    /// Other`] — the honest catch-all, never a guess.
    refused: HashMap<PathBuf, WatchRefusalKind>,
    /// The converged file set: every wanted file whose directory is
    /// actually watched LIVE right now. This, not the last
    /// `set_files` input and not bare map membership, is the truth
    /// `TargetWatcher::watched_files` answers.
    files: BTreeSet<PathBuf>,
    /// The last `set_files` input verbatim — the "wanted" half of
    /// `TargetWatcher::unwatched_files`'s difference.
    wanted: BTreeSet<PathBuf>,
}

impl TargetWatcher<NotifyBackend> {
    /// Builds the watcher: one `notify-debouncer-full` debouncer with
    /// the given `debounce` window (SYS-007: 300 ms in production;
    /// tests pass their own) delivering [`WatchEvent`]s to `events`.
    ///
    /// The watcher starts with an empty set — nothing is watched
    /// until the first [`TargetWatcher::set_files`].
    ///
    /// # Errors
    ///
    /// [`WatcherInitError`] when the debouncer or its backend cannot
    /// be constructed (nothing is running then; there is nothing to
    /// degrade to — the caller refuses to start watching).
    pub fn new(debounce: Duration, events: Sender<WatchEvent>) -> Result<Self, WatcherInitError> {
        let dirs: WatchedDirs = Arc::new(Mutex::new(HashMap::new()));
        let backend = NotifyBackend::new(debounce, Arc::clone(&dirs), events)?;
        Ok(Self {
            backend,
            dirs,
            live: BTreeSet::new(),
            refused: HashMap::new(),
            files: BTreeSet::new(),
            wanted: BTreeSet::new(),
        })
    }
}

impl<B: WatchBackend> TargetWatcher<B> {
    /// The seam constructor (module docs, D-137's P3-7): a watcher
    /// over a caller-supplied [`WatchBackend`] instead of the
    /// production debouncer — the entry the watch-limit tests use
    /// to refuse a watch on an existing healthy directory, the one
    /// refusal shape no filesystem fixture can produce. Production
    /// code has no reason past [`TargetWatcher::new`].
    /// Test/fixture-only since T-609: this crate's own suites reach
    /// it under `cfg(test)`, the app layer's `file_watch` tests
    /// through the `fixtures` feature (eunomia-sync's dev edge).
    ///
    /// The watcher starts with an empty set, exactly as `new` does.
    #[cfg(any(test, feature = "fixtures"))]
    pub fn with_backend(backend: B) -> Self {
        Self {
            backend,
            dirs: Arc::new(Mutex::new(HashMap::new())),
            live: BTreeSet::new(),
            refused: HashMap::new(),
            files: BTreeSet::new(),
            wanted: BTreeSet::new(),
        }
    }

    /// Converges the watched set to exactly `files` — the idempotent
    /// full-set update (module docs): directories enter the watch as
    /// needed, leave it when none of their files remains, and are
    /// RE-ARMED otherwise (the backend can lose a watch behind the
    /// caller's back — a deleted-and-recreated directory ends its
    /// inotify watch with a silent `IN_IGNORED` — so "already in the
    /// map" never substitutes for the syscall; `watch` is idempotent
    /// for a live watch). Files under a directory that cannot be
    /// watched are left OUT of the converged set, silently by design:
    /// "no watch" is the honest answer for an unavailable root, not
    /// an error (SYS-007's removal rule; the retry is the next call) —
    /// and the gap stays OBSERVABLE through this call's own answer
    /// (the class-carrying form the SYS-010 notice and warn line
    /// read, D-155) and its path-set twin
    /// `TargetWatcher::unwatched_files` (the form this crate's
    /// own battery asserts on).
    ///
    /// The re-arm's outcome is EVIDENCE about the watch's life, read
    /// per the refusal's class and shape (the liveness half of the
    /// map, D-139's phantom-entry follow-up): an armed watch is
    /// live; a refused re-arm of class `Gone` or `Limit` PROVES the
    /// watch cannot exist (the directory is gone, or — for an arm
    /// over a live watch, the kernel never refuses a genuinely live
    /// watch's re-arm — the watch was lost and the limit blocks the
    /// re-add), and so does a refusal the backend marked
    /// [`WatchRefused::disarmed`] — the production arm's
    /// disarm-then-arm removed the watch before arming, so whatever
    /// the class says, there is no watch left to carry (D-371's
    /// round-1 P1: an arm-time permission failure there must not
    /// phantom the entry); so the entry stops counting as watched
    /// even though the map keeps its names (a converged entry is
    /// never evicted: the names stay the event filter's evidence);
    /// a plain `Other` refusal is no evidence either way (an
    /// existing kernel watch keeps delivering through one — the
    /// non-disarming backends' shape), and the entry's last known
    /// liveness stands. The unconditional re-arm is therefore also
    /// the whole recovery: a directory that comes back arms `Ok` on
    /// the very next pass, with no flag to clear.
    ///
    /// Returns the wanted-but-unwatched files WITH the refusal class
    /// that explains each — the class-carrying answer of THIS pass
    /// (D-541: the former `unwatched_kinds` query, whose only
    /// production reader called it immediately after `set_files`
    /// under the same lock, merged into the call it was always asked
    /// with). Every unwatched file answers the class its parent
    /// directory's last re-arm refusal carried — `Gone` (the
    /// directory is not there), `Limit` (the watch budget refused
    /// the arm), `Other` (a refusal whose reason the vocabulary does
    /// not name — a plain non-evidential refusal from a backend that
    /// arms over a live watch, or an arm-time refusal the production
    /// arm's disarm proved conclusive, or a file whose parent holds
    /// no recorded class — the honest catch-all, never a guess). The
    /// classes are the PASS's own record: a directory armed `Ok`
    /// clears its record, so the answer always describes the last
    /// `set_files`, never stale history. A non-empty answer means the
    /// backend refused a root (an unwatchable folder, the inotify
    /// watch limit) or proved a converged watch dead by refusing its
    /// re-arm — the phantom shapes D-139 recorded, honestly reported
    /// since the liveness fix — and those files' external edits are
    /// invisible until the backend arms them again (the next
    /// `set_files` retries unconditionally). Deliberately NOT a
    /// [`WatchEvent::Backend`] emission: a refused watch is a
    /// persistent fact the next `set_files` re-evaluates, and turning
    /// it into an event would loop (`Backend` → full re-check →
    /// `set_files` → `Backend`) with nothing new to say. The SYS-010
    /// seam consumes the answer (the notice and warning line's data,
    /// D-155); a caller that ignores it mints the unlogged-refusal
    /// gap this answer exists to close (review round 1's P3-5: the
    /// type system enforces what this doc demands — the deliberate
    /// ignores spell `let _ =`).
    #[must_use = "ignoring the class map re-opens the unlogged-refusal gap (D-541)"]
    pub fn set_files(&mut self, files: &[PathBuf]) -> BTreeMap<PathBuf, WatchRefusalKind> {
        self.wanted = files.iter().cloned().collect();
        let wanted = wanted_dirs(files);
        // The refusal evidence of directories no longer wanted goes
        // with them: the leaving-set loop below iterates the CONVERGED
        // map, which never held a never-armed refused directory, so
        // the prune cannot live there (the round-1 P3-1 fix) — a
        // stale entry could never change an answer (every wanted
        // directory is re-armed and its record overwritten before any
        // read), but the map would grow by one entry per distinct
        // refused-then-removed directory for the session.
        self.refused.retain(|dir, _| wanted.contains_key(dir));
        // Plan against a snapshot of the live map, run the watch
        // syscalls with NO lock held (the event thread reads the map
        // while they run), then commit the converged result in one
        // short critical section.
        let current: BTreeMap<PathBuf, BTreeSet<OsString>> = {
            let dirs = lock_watch_map(&self.dirs);
            dirs.iter()
                .map(|(dir, names)| (dir.clone(), names.clone()))
                .collect()
        };
        let mut converged: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        for (dir, names) in &current {
            if wanted.contains_key(dir) {
                converged.insert(dir.clone(), names.clone());
            } else {
                // Nothing of this directory is wanted anymore: the
                // watch goes, and with it the directory's liveness. A
                // failure means the backend already dropped it (or the
                // volume died) — either way the map forgets it, and
                // the next set_files re-adds it cleanly.
                self.backend.unwatch(dir);
                self.live.remove(dir);
            }
        }
        for (dir, names) in &wanted {
            // Unconditional: the backend may have LOST a watch it still
            // reported as live (a deleted-and-recreated directory ends
            // its inotify watch with a silent IN_IGNORED), so every
            // wanted directory is re-armed every time — idempotent for
            // a live watch, healing for a lost one, and the refused
            // one's retry too (the next pass arms it again).
            match self.backend.watch(dir) {
                Ok(()) => {
                    converged.insert(dir.clone(), names.clone());
                    self.live.insert(dir.clone());
                    // An armed watch needs no refusal explanation;
                    // a previous pass's refusal stops describing it.
                    self.refused.remove(dir);
                }
                Err(refused) => {
                    // The refusal's evidence decides liveness: a
                    // `Gone`/`Limit` class proves the watch cannot
                    // exist (a phantom entry would lie —
                    // watched_files must not count it), and so does
                    // a refusal marked disarmed (the production
                    // arm's disarm-then-arm, D-371's round-1 P1: the
                    // disarm already removed the watch, so an
                    // `Other`-class arm failure answers a watch that
                    // cannot exist — carrying liveness through it
                    // would report a phantom, the exact failure
                    // class D-256 removes); a plain `Other` refusal
                    // says nothing about a watch that may keep
                    // delivering, and the carried liveness stands.
                    // Either way the class is the last fact known
                    // about the directory — the evidence the pass's
                    // own answer explains the gap with (D-155).
                    self.refused.insert(dir.clone(), refused.kind());
                    if refused.proves_dead() {
                        self.live.remove(dir);
                    }
                }
            }
        }
        {
            let mut dirs = lock_watch_map(&self.dirs);
            *dirs = converged;
        }
        self.files = {
            let dirs = lock_watch_map(&self.dirs);
            files
                .iter()
                .filter(|file| is_live_watched_name(&dirs, &self.live, file))
                .cloned()
                .collect()
        };
        // The class-carrying answer of THIS pass: every wanted file
        // with no live watch, explained by its parent directory's
        // last refusal's class (the honest `Other` catch-all where
        // no class was recorded).
        self.wanted
            .iter()
            .filter(|file| !self.files.contains(*file))
            .map(|file| {
                let kind = file
                    .parent()
                    .and_then(|parent| self.refused.get(parent).copied())
                    .unwrap_or(WatchRefusalKind::Other);
                (file.clone(), kind)
            })
            .collect()
    }

    /// The converged set: exactly the files of the last
    /// [`TargetWatcher::set_files`] whose parent directory's watch is
    /// LIVE right now — armed at the last pass, or carried through a
    /// non-evidential refusal (the liveness half of the map; a
    /// refused re-arm that proves the watch dead leaves the names in
    /// the filter map but does not count). A BTreeSet for a stable,
    /// order-independent answer. Test/fixture-only since T-609:
    /// production reads the class-carrying form of the same fact
    /// (`set_files`'s return value, D-541); this crate's own suites
    /// assert on the path-set twin under `cfg(test)` and the
    /// `fixtures` feature.
    #[cfg(any(test, feature = "fixtures"))]
    #[must_use]
    pub fn watched_files(&self) -> BTreeSet<PathBuf> {
        self.files.clone()
    }

    /// The wanted-but-unwatched set: the files of the last
    /// [`TargetWatcher::set_files`] that have NO live watch right
    /// now — the path-set half of the SYS-010 seam (this crate's own
    /// battery asserts on it; the app layer reads the class-carrying
    /// form as `set_files`'s return value, D-541). A non-empty answer
    /// means the backend refused a root (an unwatchable folder, the
    /// inotify watch limit) or proved a converged watch dead by
    /// refusing its re-arm (the directory gone for good, the watch
    /// lost to a delete-recreate with the limit blocking the re-add)
    /// — the phantom shapes D-139 recorded, honestly reported here
    /// since the liveness fix — and those files' external edits are
    /// invisible until the backend arms them again (the next
    /// `set_files` retries unconditionally). Deliberately NOT a
    /// [`WatchEvent::Backend`] emission: a refused watch is a
    /// persistent fact the next `set_files` re-evaluates, and turning
    /// it into an event would loop (`Backend` → full re-check →
    /// `set_files` → `Backend`) with nothing new to say.
    /// Test/fixture-only since T-609: same disposition as
    /// `watched_files` above — the app layer reads the class-carrying
    /// form, this crate's own battery asserts on this twin.
    #[cfg(any(test, feature = "fixtures"))]
    #[must_use]
    pub fn unwatched_files(&self) -> BTreeSet<PathBuf> {
        self.wanted
            .iter()
            .filter(|file| !self.files.contains(*file))
            .cloned()
            .collect()
    }
}

/// Whether the stat says `dir` cannot be a live watched directory:
/// the path is missing, or a NON-DIRECTORY stands where the
/// directory was — both mean a directory watch cannot exist there.
/// The one classification both callers of the fact read (extracted
/// by D-641's review round 1 so the two sites cannot drift):
/// [`NotifyBackend::watch`]'s stat pre-check answers its `Gone`
/// refusal from it, and the Windows flush-time probe
/// ([`watched_dir_is_gone`]) answers "gone" from it. Any OTHER stat
/// failure (permissions, a dying mount) answers `false` — no
/// evidence either way; the callers' own fallbacks own that world
/// (the arm falls through to the backend's refusal, the probe keeps
/// the ordinary removal delivery).
fn dir_absent_by_stat(dir: &Path) -> bool {
    match std::fs::metadata(dir) {
        Ok(metadata) => !metadata.is_dir(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => true,
        Err(_unproven) => false,
    }
}

/// Whether a watched directory is GONE at flush time — the platform
/// fact of D-641's Windows translation (rule 3: behind a cfg gate).
/// ReadDirectoryChangesW reports a deleted watched directory as NO
/// event at all: the `ERROR_ACCESS_DENIED` completion on a vanished
/// directory makes notify 8.2.2 unwatch it and return
/// (`src/windows.rs:367-374`), so the directory-level `Remove` that
/// drives the `DirRemoved` passthrough on inotify never arrives —
/// the only evidence the Windows stream carries is the children's
/// own `FILE_ACTION_REMOVED`s (`src/windows.rs:465-469`), whose kind
/// is indistinguishable from an ordinary file deletion. The
/// directory's EXISTENCE is the discriminator, probed at flush time
/// (after the debounce window, so the deletion has settled) and
/// after the map lock is dropped (a stat is filesystem I/O; the
/// critical section stays I/O-free, the module's standing rule).
/// The classification itself is the shared, platform-neutral
/// [`dir_absent_by_stat`] (the arm-side pre-check's own rule, pinned
/// by a unit test on every platform — only the PROBE is Windows').
#[cfg(target_os = "windows")]
fn watched_dir_is_gone(dir: &Path) -> bool {
    dir_absent_by_stat(dir)
}

/// The probe on the platforms whose backends DELIVER the watched
/// directory's own removal (inotify's `IN_DELETE_SELF` → the
/// directory-level `Remove` the passthrough matches; FSEvents):
/// constant "not gone". A watched-name removal still passes through
/// the [`Planned::Probe`] deferral there — the deferral records one
/// item per removal event and this twin answers "the parent lives",
/// so the delivery is the ordinary `Removed`, byte-identical to the
/// pre-D-641 shape (nothing observable changes; the probe call
/// itself is memoized once per directory per batch). Gating this
/// TWIN rather than the translation branch itself is what keeps the
/// Windows path testable everywhere: the branch runs on every
/// platform, and only the fact it branches on is Windows' (rule 3's
/// cfg discipline and rule 4's falsifiability, satisfied by the
/// same shape).
#[cfg(not(target_os = "windows"))]
fn watched_dir_is_gone(_dir: &Path) -> bool {
    false
}

/// One step of the dispatch walk's ordered plan: recorded under the
/// map lock (phase 1, no I/O) and executed after it drops (phase 2).
/// Recording instead of sending inline keeps the lock's critical
/// section I/O-free while preserving the batch's event order — a
/// deferred item emits exactly where its event sat.
enum Planned {
    /// An emission decided outright under the lock: sent unchanged,
    /// in batch order, in phase 2.
    Emit(WatchEvent),
    /// A watched name's REMOVAL, deferred to the existence probe
    /// (D-641's Windows translation): the probe's answer picks the
    /// emission — the parent directory gone at flush time, the
    /// `DirRemoved` naming every watched file it served; the parent
    /// alive, the ordinary `Removed` the classification computed.
    Probe {
        /// The removed file's parent — a watched directory key.
        dir: PathBuf,
        /// That key's watched names at flush time — the
        /// `DirRemoved` payload if the probe answers gone.
        names: BTreeSet<OsString>,
        /// The ordinary classification of the event — the emission
        /// if the probe answers alive.
        removal: Vec<WatchEvent>,
    },
}

/// The debouncer callback's production binding: the contract and
/// body live on [`dispatch_with_probe`]; the probe bound in here is
/// [`watched_dir_is_gone`] — the cfg-gated platform fact (D-641), a
/// real stat on Windows, the constant "not gone" everywhere else.
fn dispatch(result: DebounceEventResult, dirs: &WatchedDirs, sink: &Sender<WatchEvent>) {
    dispatch_with_probe(result, dirs, sink, watched_dir_is_gone);
}

/// The debouncer callback's body, extracted so both arms are
/// drivable without notify's own event thread (D-137's P3-7: the
/// fault-injection feature cannot reach notify's stream, but the
/// mapping is the contract and it runs here unchanged) — and, since
/// D-641, parameterized over the directory-existence probe so the
/// Windows translation is drivable with synthetic probe answers on
/// every platform. An `Ok` batch is walked in TWO phases: under the
/// map lock every event is decided into an ordered [`Planned`]
/// (no I/O inside the critical section — set_files never holds it
/// across its watch syscalls, so phase 1 is never blocked behind a
/// filesystem operation, and the probe's stat cannot run inside
/// it); after the lock drops the plan is executed in batch order,
/// each deferred removal probing its parent directory before its
/// emission is picked. The plan's items: the name-filtered
/// [`classify_event`] results; one [`WatchEvent::DirRemoved`] per
/// event whose path is a watched directory key itself (the watched
/// directory's own removal, D-581's probe — the name filter would
/// drop it, so it is matched before [`classify_event`]); and the
/// deferred watched-name removals (D-641: a parent gone at flush
/// time emits the `DirRemoved` instead of the ordinary `Removed`,
/// ONE per directory — the payload already names every watched file
/// the directory served, the parity of the debouncer's own
/// child-queue pruning on the inotify side, notify-debouncer-full
/// 0.7 `src/lib.rs:495-496`). The lookup is against the map's state
/// at flush time: a full pass that converged the directory out of
/// the map inside the debounce window drops the pending `Remove`
/// (the directory is already unwatched — the root-unavailable
/// anchors own that world; D-635 records the boundary). A
/// batch that carries the backend's LOST-EVENTS signal delivers ONE
/// extra [`WatchEvent::Backend`] for the whole batch (the
/// sanctioned response is one full re-check, not one per signal);
/// an `Err` batch — the event stream itself failed — is that ONE
/// `Backend` event alone. A closed channel drops every delivery
/// (the contract is delivery while the consumer lives).
///
/// The lost-events signal comes in two shapes (both SYS-010's, both
/// mapped here to the same one Backend event): the event-queue
/// OVERFLOW, which inotify delivers as a rescan flag riding an
/// ordinary `Ok` batch (`IN_Q_OVERFLOW` becomes
/// `EventKind::Other` + `Flag::Rescan` with no paths of its own —
/// `classify_event` correctly maps it to nothing, so the batch-
/// level signal is detected here, before classification), and an
/// `Err` batch (a stream read failure).
fn dispatch_with_probe(
    result: DebounceEventResult,
    dirs: &WatchedDirs,
    sink: &Sender<WatchEvent>,
    dir_is_gone: impl Fn(&Path) -> bool,
) {
    match result {
        Ok(debounced) => {
            let mut plan: Vec<Planned> = Vec::new();
            let mut rescan = false;
            {
                // Phase 1 — decide the whole batch under one short
                // lock, no I/O: set_files never holds it across its
                // watch syscalls (it commits after them), so this
                // phase is never blocked behind a filesystem
                // operation, and the probe's stat runs only after
                // it (phase 2 below).
                let dirs = lock_watch_map(dirs);
                // SYS-010's overflow rides this batch as the rescan
                // flag; ordinary deliveries go out as usual, and one
                // Backend for the whole batch follows them.
                for event in debounced {
                    if event.event.need_rescan() {
                        rescan = true;
                        continue;
                    }
                    // The watched directory's own removal (inotify
                    // DELETE_SELF or a platform directory `Remove`):
                    // the path equals a watched directory key, not a
                    // watched file name, so the name filter below would
                    // drop it (D-581's probe). Surface it as
                    // `DirRemoved` with that directory's watched-name
                    // file paths — the caller's routing vocabulary —
                    // before classifying the batch event.
                    if matches!(&event.event.kind, EventKind::Remove(_))
                        && let [dir] = event.event.paths.as_slice()
                        && let Some(names) = dirs.get(dir)
                    {
                        let files: Vec<PathBuf> = names.iter().map(|name| dir.join(name)).collect();
                        plan.push(Planned::Emit(WatchEvent::DirRemoved(files)));
                        continue;
                    }
                    // A removal of a watched NAME (D-641's Windows
                    // evidence): the Windows backend emits nothing
                    // for a deleted watched directory itself, so the
                    // children's own removals are all its stream
                    // carries — a kind indistinguishable from an
                    // ordinary file deletion. Defer the emission to
                    // the existence probe after the lock: the parent
                    // gone at flush time means the removal WAS the
                    // directory's, and the emission becomes the
                    // `DirRemoved` the inotify shape would have
                    // delivered; the parent alive keeps the ordinary
                    // `Removed`. On the other platforms the probe is
                    // the constant "not gone", so every such removal
                    // takes the ordinary path unchanged.
                    if matches!(&event.event.kind, EventKind::Remove(_))
                        && let [file] = event.event.paths.as_slice()
                        && is_watched_name(&dirs, file)
                        && let Some(dir) = file.parent()
                        && let Some(names) = dirs.get(dir)
                    {
                        plan.push(Planned::Probe {
                            dir: dir.to_owned(),
                            names: names.clone(),
                            removal: classify_event(&event.event.kind, &event.event.paths),
                        });
                        continue;
                    }
                    for watch_event in classify_event(&event.event.kind, &event.event.paths)
                        .into_iter()
                        .filter(|watch_event| match watch_event {
                            WatchEvent::Changed(path) | WatchEvent::Removed(path) => {
                                is_watched_name(&dirs, path)
                            }
                            // classify_event never emits these.
                            WatchEvent::DirRemoved(_) | WatchEvent::Backend => false,
                        })
                    {
                        plan.push(Planned::Emit(watch_event));
                    }
                }
            }
            // Phase 2 — execute the plan with NO lock held: the probe
            // may stat the filesystem (memoized per directory per
            // batch, so one call however many children the batch
            // carries), and the batch order is the plan's order.
            let mut probed: HashMap<PathBuf, bool> = HashMap::new();
            let mut dir_removed: BTreeSet<PathBuf> = BTreeSet::new();
            for planned in plan {
                match planned {
                    // A closed channel (the consumer was dropped)
                    // drops the event: the contract is delivery
                    // while the consumer lives, not outliving it.
                    Planned::Emit(event) => {
                        let _ = sink.send(event);
                    }
                    Planned::Probe {
                        dir,
                        names,
                        removal,
                    } => {
                        let gone = *probed
                            .entry(dir.clone())
                            .or_insert_with(|| dir_is_gone(&dir));
                        if !gone {
                            // The parent lives: the removal is the
                            // file's own — the ordinary delivery the
                            // classification computed under the lock.
                            for event in removal {
                                let _ = sink.send(event);
                            }
                            continue;
                        }
                        // The parent is gone: this child removal was
                        // the directory's — the DirRemoved the
                        // inotify shape would have delivered. ONE
                        // per directory: a later child of the same
                        // gone parent is already named in the
                        // payload (the map snapshot carried every
                        // watched file the directory served).
                        if dir_removed.insert(dir.clone()) {
                            let files: Vec<PathBuf> =
                                names.iter().map(|name| dir.join(name)).collect();
                            let _ = sink.send(WatchEvent::DirRemoved(files));
                        }
                    }
                }
            }
            if rescan {
                // Same degrade as the Err arm below, one event for
                // the whole batch; the diagnostic line is the app
                // layer's (module docs).
                let _ = sink.send(WatchEvent::Backend);
            }
        }
        Err(_errors) => {
            // SYS-010's degrade: no crash, no silent state — one
            // Backend event tells the consumer to re-check
            // everything once. The diagnostic line is the app
            // layer's (module docs).
            let _ = sink.send(WatchEvent::Backend);
        }
    }
}

/// Whether `path` is one of the names filtered in for its parent
/// directory in the live map. A path with no parent (a root) or a
/// relative path (an empty parent) never matches: the caller's files
/// are absolute repository paths.
fn is_watched_name(dirs: &HashMap<PathBuf, BTreeSet<OsString>>, path: &Path) -> bool {
    path.parent().is_some_and(|parent| {
        !parent.as_os_str().is_empty()
            && dirs
                .get(parent)
                .is_some_and(|names| path.file_name().is_some_and(|name| names.contains(name)))
    })
}

/// Whether `path` counts as converged-watched: its parent directory
/// holds a map entry naming it AND that entry's watch is LIVE — the
/// liveness half of the map decides the reports (a refused re-arm
/// that proves the watch dead leaves the names in the filter map,
/// where they are inert — a dead watch delivers nothing — but must
/// not count as watched).
fn is_live_watched_name(
    dirs: &HashMap<PathBuf, BTreeSet<OsString>>,
    live: &BTreeSet<PathBuf>,
    path: &Path,
) -> bool {
    is_watched_name(dirs, path) && path.parent().is_some_and(|parent| live.contains(parent))
}

/// Maps one notify event onto the advisory deliveries for its paths:
/// removals and rename-aways are [`WatchEvent::Removed`], creations,
/// modifications and rename-intos are [`WatchEvent::Changed`],
/// access-only noise (reads) is dropped. A rename the backend paired
/// (`RenameMode::Both`) carries its paths as `[source, destination]`
/// — notify's convention — so the source's name is reported gone and
/// the destination's reported changed. The classification is
/// advisory: the consumer's honest state comes from re-reading the
/// file either way (module docs).
fn classify_event(kind: &EventKind, paths: &[PathBuf]) -> Vec<WatchEvent> {
    match kind {
        EventKind::Access(_) => Vec::new(),
        EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(RenameMode::From)) => paths
            .iter()
            .map(|path| WatchEvent::Removed(path.clone()))
            .collect(),
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => paths
            .iter()
            .enumerate()
            .map(|(index, path)| {
                if index == 0 {
                    WatchEvent::Removed(path.clone())
                } else {
                    WatchEvent::Changed(path.clone())
                }
            })
            .collect(),
        _ => paths
            .iter()
            .map(|path| WatchEvent::Changed(path.clone()))
            .collect(),
    }
}

/// Groups the wanted files by parent directory — the desired watch
/// map of [`TargetWatcher::set_files`]. Files with no file name or no
/// usable parent are ignored (malformed input, not a watchable
/// thing).
fn wanted_dirs(files: &[PathBuf]) -> BTreeMap<PathBuf, BTreeSet<OsString>> {
    let mut wanted: BTreeMap<PathBuf, BTreeSet<OsString>> = BTreeMap::new();
    for file in files {
        if let (Some(dir), Some(name)) = (file.parent(), file.file_name()) {
            wanted
                .entry(dir.to_owned())
                .or_default()
                .insert(name.to_owned());
        }
    }
    wanted
}

#[cfg(test)]
mod tests {
    //! # Testing plan
    //!
    //! (Moved from the module-level docs by the T-620 split, so the
    //! plan sits next to the tests it describes.)
    //!
    //! Integration tests over real temporary fixtures (`tests/watcher.rs`):
    //! an external edit and an atomic rename-over both deliver a Changed
    //! event for the file; a deletion and a rename-away deliver Removed; a
    //! sibling file in the same watched directory delivers nothing (the
    //! name filter); dropping a file from the set stops its events and
    //! re-adding restores them; a repeated identical `set_files` keeps
    //! the converged set stable (idempotence); a file under a nonexistent
    //! directory converges to unwatched without an error, and the same
    //! file watches fine once the directory exists and the set is set
    //! again; two files in one directory are both served (the dedup is
    //! the watch budget's, not the events').
    //!
    //! The SYS-010 halves beyond that: the watch-limit battery runs
    //! through `TargetWatcher::with_backend` with a refusing backend
    //! — a limit hit mid-set leaves the later directories unwatched
    //! (the unwatched seam answers exactly them) while the directories
    //! armed before the hit keep their convergence on that first pass;
    //! the NEXT pass's refused re-arm of such a directory is read as
    //! proof the watch was lost (the liveness rule above), so from
    //! there on the whole set answers honestly unwatched, identically
    //! on every repeated pass, until lifting the
    //! limit lets the very next `set_files` converge everything; and
    //! every pass re-arms every wanted directory (the refused ones
    //! included — the idempotent retry). The liveness battery (D-139's
    //! phantom-entry follow-up): a wanted directory deleted for good
    //! stops counting as watched and reports the gap until it returns
    //! (a real backend), a limit-refused re-arm of a converged
    //! directory does the same (the refusal proves the watch lost),
    //! while a refusal of class `Other` keeps a converged watch
    //! counted (no evidence, no overreach) — UNLESS it is marked
    //! disarmed (D-371's round-1 P1 pin: a disarm-then-arm backend's
    //! `Other` refusal is conclusive, the production arm's shape, and
    //! the contrast is pinned back to back with the plain refusal; the
    //! real backend's arm-time permission refusal — the linux chmod
    //! shape — pins the production mapping end to end, and its healing
    //! once the permission returns). The event-queue overflow
    //! half is
    //! pinned at the extracted `dispatch` by constructing the batches
    //! notify's public API allows (the overflow is a rescan-flag
    //! `Ok` batch — pin: one `Backend` per batch, ordinary events
    //! alongside it still delivered, and a mixed batch delivers both;
    //! a stream error `Err` batch is one `Backend` too; a dead
    //! consumer is not a panic). Beside those, since D-641, the
    //! Windows directory-removal translation battery at
    //! `dispatch_with_probe`: the verified Windows event shape (the
    //! child's own `Remove(Any)` at the FILE's path) driven with
    //! synthetic probe answers — gone parent → the same `DirRemoved`
    //! inotify delivers, living parent → the ordinary `Removed`, two
    //! children of one gone directory → one coalesced `DirRemoved`
    //! with the probe called once per directory (a mixed batch
    //! resolving each directory independently), both probe arms'
    //! send sites dead-consumer-safe, and the shared gone-stat
    //! classification pinned over real temp paths on every platform.
    //! The watch-map lock policy is pinned by poisoning the lock from
    //! a panicking holder: the next lock recovers the pre-panic map
    //! without a second panic and clears the poison (T-739, D-664).

    use super::*;
    use std::ffi::OsString;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use notify_debouncer_full::DebouncedEvent;
    use notify_debouncer_full::notify::event::{Event, EventKind, Flag};
    use notify_debouncer_full::notify::{Error as NotifyError, ErrorKind as NotifyErrorKind};

    #[test]
    fn a_poisoned_watch_map_lock_recovers_with_the_pre_panic_map_and_clears_the_poison() {
        let expected: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::from([(
            PathBuf::from("/repo"),
            BTreeSet::from([OsString::from("AGENTS.md")]),
        )]);
        let dirs: WatchedDirs = Arc::new(Mutex::new(expected.clone()));
        let poisoner = {
            let dirs = Arc::clone(&dirs);
            std::thread::spawn(move || {
                let _guard = lock_watch_map(&dirs);
                panic!("the poison probe panics while holding the watch-map lock");
            })
        };
        assert!(
            poisoner.join().is_err(),
            "the holder thread must actually have panicked"
        );

        let guard = lock_watch_map(&dirs);
        assert_eq!(
            *guard, expected,
            "the recovered guard carries the pre-panic map"
        );
        drop(guard);

        assert_eq!(
            *dirs.lock().expect("the poison must be cleared"),
            expected,
            "a plain lock succeeds after the recovery cleared the poison"
        );
    }

    #[test]
    fn notify_error_kinds_map_onto_the_refusal_evidence_classes() {
        // The FALLBACK half of the production classification, pinned
        // by value against notify's own kind vocabulary (verified in
        // the registry sources, notify 8.2.2 `src/inotify.rs:451-
        // 457`: the watches limit's kernel ENOSPC arrives remapped as
        // `MaxFilesWatch`, an io `NotFound` — the TOCTOU race — as
        // `PathNotFound`). Everything else is `Other`: not evidence
        // about a watch's life.
        assert_eq!(
            refusal_kind(&NotifyError::new(NotifyErrorKind::PathNotFound)),
            WatchRefusalKind::Gone
        );
        assert_eq!(
            refusal_kind(&NotifyError::new(NotifyErrorKind::MaxFilesWatch)),
            WatchRefusalKind::Limit
        );
        assert_eq!(
            refusal_kind(&NotifyError::generic("an I/O failure")),
            WatchRefusalKind::Other
        );
        assert_eq!(
            refusal_kind(&NotifyError::io(std::io::Error::other("a dying drive"))),
            WatchRefusalKind::Other
        );
    }

    #[test]
    fn the_production_backend_refuses_a_gone_directory_as_gone_on_every_platform() {
        // The ROUND-1 P1 pin: notify's backends disagree on how a
        // missing path reaches the caller — inotify remaps ENOENT to
        // `PathNotFound`, but the Windows backend refuses with a
        // GENERIC error before any syscall (notify 8.2.2
        // `src/windows.rs:557-564`) — so the kind mapping alone
        // cannot classify it and the production backend's stat
        // pre-check owns the class. Both gone shapes through the
        // REAL constructor: a path that does not exist, and a path
        // that exists but is not a directory (on Linux a bare
        // inotify watch on a FILE would arm — a phantom of another
        // flavor; the pre-check refuses it as Gone everywhere).
        let (sender, _receiver) = mpsc::channel();
        let dirs: WatchedDirs = Arc::new(Mutex::new(HashMap::new()));
        let mut backend = NotifyBackend::new(Duration::from_millis(10), dirs, sender)
            .expect("constructing the debouncer must work");
        let missing = std::env::temp_dir().join("eunomia-sync-watch-gone-test");
        let _ = std::fs::remove_dir_all(&missing); // a previous run's debris, if any
        let refused = backend
            .watch(&missing)
            .expect_err("a missing directory cannot be armed");
        assert_eq!(
            refused.kind(),
            WatchRefusalKind::Gone,
            "the missing directory is Gone whatever the platform backend"
        );
        let not_a_directory = std::env::temp_dir().join("eunomia-sync-watch-file-test.txt");
        std::fs::write(&not_a_directory, "a file, not a directory")
            .expect("writing the fixture must work");
        let refused = backend
            .watch(&not_a_directory)
            .expect_err("a file cannot be armed as a directory watch");
        assert_eq!(
            refused.kind(),
            WatchRefusalKind::Gone,
            "a file standing where the directory was is Gone everywhere"
        );
        let _ = std::fs::remove_file(&not_a_directory);
    }

    #[test]
    fn the_shared_gone_stat_classifies_the_three_shapes_on_every_platform() {
        // D-641's review round 1 P3-3: the gone classification the
        // arm's stat pre-check and the Windows flush-time probe
        // share (`dir_absent_by_stat`) is one function with one pin,
        // so the two sites cannot drift — and the pin runs on every
        // platform, the Windows twin being only the cfg-gated
        // binding of the probe to this helper. The arm-side shapes
        // are already pinned end to end by
        // `the_production_backend_refuses_a_gone_directory_as_gone_
        // on_every_platform` above; this pin adds the third side — a
        // LIVE directory answers "not gone" — over real temp paths.
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        let missing = temp.path().join("absent");
        let file = temp.path().join("a-file.txt");
        std::fs::write(&file, "a file, not a directory").expect("writing the fixture must work");
        assert!(
            dir_absent_by_stat(&missing),
            "a missing path cannot be a watched directory"
        );
        assert!(
            dir_absent_by_stat(&file),
            "a file standing where the directory was cannot be watched"
        );
        assert!(
            !dir_absent_by_stat(temp.path()),
            "the live directory is not gone"
        );
    }

    #[test]
    fn a_never_armed_refusal_leaves_no_evidence_once_its_directory_is_unwanted() {
        // The evidence map's prune (D-155's round-1 P3-1 fix): the
        // leaving-set loop of `set_files` iterates the CONVERGED map,
        // which never held a never-armed refused directory, so the
        // prune must run against the wanted set up front. White-box on
        // `refused` deliberately: the leak is not observable through
        // the public queries (every wanted directory's record is
        // rewritten by the unconditional re-arm before any read), so
        // this unit module — the one place that can see the field —
        // owns the pin.
        struct AlwaysRefusing;
        impl WatchBackend for AlwaysRefusing {
            fn watch(&mut self, _dir: &Path) -> Result<(), WatchRefused> {
                Err(WatchRefused::new(WatchRefusalKind::Limit))
            }
            fn unwatch(&mut self, _dir: &Path) {}
        }
        let file = std::env::temp_dir()
            .join("eunomia-sync-watch-unwanted")
            .join("AGENTS.md");
        let mut watcher = TargetWatcher::with_backend(AlwaysRefusing);
        let unwatched = watcher.set_files(std::slice::from_ref(&file));
        assert_eq!(unwatched.len(), 1);
        assert_eq!(
            watcher.refused.len(),
            1,
            "the never-armed refusal recorded its class"
        );
        let _ = watcher.set_files(&[]);
        assert!(
            watcher.refused.is_empty(),
            "a directory that left the wanted set leaves no evidence behind"
        );
    }

    /// One event-stream error in notify's own shape. Which variant
    /// it is never reaches the mapping under test: the whole `Err`
    /// batch is the one signal (a stream I/O failure) — so the test
    /// uses the plainest constructor, not an OS errno (D-111: a raw
    /// errno in a test is a platform statement, and nothing here
    /// branches on one).
    fn stream_error() -> notify_debouncer_full::notify::Error {
        notify_debouncer_full::notify::Error::generic("the event stream failed")
    }

    /// The event-queue overflow's exact debounced shape (verified in
    /// the vendored sources, notify 8.2.2 `src/inotify.rs:212-214`
    /// and notify-debouncer-full 0.7 `src/lib.rs:282-284`): inotify
    /// reports `IN_Q_OVERFLOW` as `EventKind::Other` with the
    /// rescan flag and NO paths of its own, and the debouncer
    /// expires it inside an ordinary `Ok` batch — so the real
    /// overflow is publicly constructible and pinned here, no
    /// forcing of notify's stream needed.
    fn rescan_event() -> DebouncedEvent {
        DebouncedEvent::new(
            Event::new(EventKind::Other).set_flag(Flag::Rescan),
            Instant::now(),
        )
    }

    #[test]
    fn a_stream_error_batch_is_delivered_as_exactly_one_backend_event() {
        // A stream error batch (the backend's event stream failed a
        // read): the consumer's signal to re-check everything once
        // arrives — as one Backend event for the whole batch, never
        // a storm of one-per-error.
        let (sender, receiver) = mpsc::channel();
        let dirs: WatchedDirs = Arc::new(Mutex::new(HashMap::new()));
        dispatch(Err(vec![stream_error()]), &dirs, &sender);
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Backend));
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "one Err batch is one Backend event, not one per error"
        );
    }

    #[test]
    fn a_batch_of_two_stream_errors_is_still_one_backend_event() {
        // The count is per BATCH: notify may coalesce several stream
        // failures into one callback, and each of them describes the
        // same fact (the stream is broken) — the one full re-check
        // the Backend event asks for covers them all.
        let (sender, receiver) = mpsc::channel();
        let dirs: WatchedDirs = Arc::new(Mutex::new(HashMap::new()));
        dispatch(Err(vec![stream_error(), stream_error()]), &dirs, &sender);
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Backend));
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "two errors in one batch still ask for one re-check"
        );
    }

    #[test]
    fn an_event_queue_overflow_batch_is_delivered_as_one_backend_event() {
        // SYS-010's event-queue overflow, the real shape: inotify's
        // Q_OVERFLOW rides an ORDINARY batch as the rescan flag
        // (module docs) — classify_event rightly maps the pathless
        // event to nothing, and the batch-level Backend signal is
        // the watcher's whole honest answer. Two rescan notices in
        // one batch are still ONE re-check request.
        let (sender, receiver) = mpsc::channel();
        let dirs: WatchedDirs = Arc::new(Mutex::new(HashMap::new()));
        dispatch(Ok(vec![rescan_event(), rescan_event()]), &dirs, &sender);
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Backend));
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "an overflow batch asks for exactly one re-check"
        );
    }

    #[test]
    fn an_overflow_batch_still_delivers_its_ordinary_events() {
        // The overflow never displaces the batch's own deliveries
        // (the debouncer expires the rescan notice TOGETHER with the
        // window's ordinary events): a watched file's Changed event
        // is delivered, then the one Backend for the batch — the
        // consumer's full re-check covers the file either way, so
        // the order is deliver-then-signal.
        let (sender, receiver) = mpsc::channel();
        let target = PathBuf::from("/repo/AGENTS.md");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(
            PathBuf::from("/repo"),
            BTreeSet::from([OsString::from("AGENTS.md")]),
        );
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let ordinary = DebouncedEvent::new(
            Event::new(EventKind::Any).add_path(target.clone()),
            Instant::now(),
        );
        dispatch(Ok(vec![rescan_event(), ordinary]), &dirs, &sender);
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Changed(target.clone())));
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Backend));
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "the mixed batch delivers its Changed event and one Backend, nothing else"
        );
    }

    #[test]
    fn a_watched_directory_removal_surfaces_as_dir_removed_with_its_watched_names() {
        // D-581's empirical finding: the debouncer flushes the watched
        // directory's own `Remove` (DELETE_SELF), and the name filter
        // dropped it because a directory is not a watched file name.
        // The new passthrough (T-695) matches the directory key BEFORE
        // classification and delivers the watched-name file paths that
        // directory served, in the map's deterministic order — the
        // shape the app's `by_path` routing keys on. Deleting the
        // passthrough block reddens this test (no event reaches the
        // receiver).
        let (sender, receiver) = mpsc::channel();
        let dir = PathBuf::from("/repo");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(
            dir.clone(),
            BTreeSet::from([OsString::from("AGENTS.md"), OsString::from("CLAUDE.md")]),
        );
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let removal = DebouncedEvent::new(
            Event::new(EventKind::Remove(
                notify_debouncer_full::notify::event::RemoveKind::Folder,
            ))
            .add_path(dir),
            Instant::now(),
        );
        dispatch(Ok(vec![removal]), &dirs, &sender);
        assert_eq!(
            receiver.try_recv(),
            Ok(WatchEvent::DirRemoved(vec![
                PathBuf::from("/repo/AGENTS.md"),
                PathBuf::from("/repo/CLAUDE.md"),
            ]))
        );
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "one removal event delivers one DirRemoved"
        );
    }

    /// The Windows backend's child-removal event (notify 8.2.2
    /// `src/windows.rs:465-469`: `FILE_ACTION_REMOVED` →
    /// `Remove(Any)` with the FILE's path) — the only shape the
    /// Windows stream carries for a deleted watched directory
    /// (`src/windows.rs:367-374` emits nothing for the directory
    /// itself): the D-641 input the translation tests below drive
    /// through the real code path with synthetic probe answers.
    fn windows_child_removal(file: &Path) -> DebouncedEvent {
        DebouncedEvent::new(
            Event::new(EventKind::Remove(
                notify_debouncer_full::notify::event::RemoveKind::Any,
            ))
            .add_path(file.to_path_buf()),
            Instant::now(),
        )
    }

    #[test]
    fn a_child_removal_under_a_gone_directory_becomes_dir_removed() {
        // D-641's Windows translation, the synthetic twin of the CI
        // 49402372070 integration leg that failed on Windows: the
        // backend there reports a deleted watched directory as NO
        // event of its own, so the only evidence is the children's
        // own removals — driven here through the real translation
        // code path with the probe answering "gone" (the directory
        // deleted and still absent at flush time). The delivery must
        // be the SAME DirRemoved the inotify shape delivers above —
        // the contract on every platform. Reverting the translation
        // branch reddens this test (the delivery becomes the
        // ordinary Removed).
        let (sender, receiver) = mpsc::channel();
        let dir = PathBuf::from("/repo");
        let target = dir.join("AGENTS.md");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(dir, BTreeSet::from([OsString::from("AGENTS.md")]));
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let removal = windows_child_removal(&target);
        dispatch_with_probe(Ok(vec![removal]), &dirs, &sender, |_| true);
        assert_eq!(
            receiver.try_recv(),
            Ok(WatchEvent::DirRemoved(vec![target]))
        );
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "the gone parent's child removal delivers one DirRemoved, \
             nothing else"
        );
    }

    #[test]
    fn a_child_removal_under_a_living_directory_stays_removed() {
        // The translation must not over-fire: an ordinary file
        // deletion (the parent alive at flush time) stays the
        // ordinary Removed — the partial-pass trigger, not the full
        // refresh. This pin is also the non-Windows parity guard:
        // the production probe there answers "not gone" on every
        // watched-name removal, so making the branch fire on a
        // living parent would turn every file deletion into a full
        // refresh on every platform.
        let (sender, receiver) = mpsc::channel();
        let dir = PathBuf::from("/repo");
        let target = dir.join("AGENTS.md");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(dir, BTreeSet::from([OsString::from("AGENTS.md")]));
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let removal = windows_child_removal(&target);
        dispatch_with_probe(Ok(vec![removal]), &dirs, &sender, |_| false);
        assert_eq!(receiver.try_recv(), Ok(WatchEvent::Removed(target)));
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "a living parent's child removal is the ordinary Removed"
        );
    }

    #[test]
    fn two_child_removals_of_one_gone_directory_deliver_one_dir_removed() {
        // The coalescing half of the translation: the debouncer
        // prunes the child queues when a directory-level `Remove`
        // arrives (notify-debouncer-full 0.7 `src/lib.rs:495-496`),
        // so the inotify world never flushes two child removals of a
        // deleted directory — Windows does (one
        // `FILE_ACTION_REMOVED` per child), and the translation
        // keeps the parity: ONE DirRemoved whose payload names every
        // watched file the directory served, the later child's own
        // emission dropped as already covered. Without the memoized
        // one-shot this batch would deliver two DirRemoveds. The
        // counting probe pins the memoization itself (the probe
        // answers once per DIRECTORY, not once per child — dropping
        // the `probed` map reddens the call count) and the mixed
        // batch (a living sibling directory beside the gone one)
        // pins that each directory resolves independently.
        let (sender, receiver) = mpsc::channel();
        let dir = PathBuf::from("/repo");
        let agents = dir.join("AGENTS.md");
        let claude = dir.join("CLAUDE.md");
        let living = PathBuf::from("/other");
        let memo = living.join("MEMO.md");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(
            dir.clone(),
            BTreeSet::from([OsString::from("AGENTS.md"), OsString::from("CLAUDE.md")]),
        );
        names.insert(living, BTreeSet::from([OsString::from("MEMO.md")]));
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let calls = std::cell::RefCell::new(0_usize);
        dispatch_with_probe(
            Ok(vec![
                windows_child_removal(&agents),
                windows_child_removal(&claude),
                windows_child_removal(&memo),
            ]),
            &dirs,
            &sender,
            |parent| {
                *calls.borrow_mut() += 1;
                parent == dir.as_path()
            },
        );
        assert_eq!(
            *calls.borrow(),
            2,
            "the probe answers once per directory, not once per child"
        );
        assert_eq!(
            receiver.try_recv(),
            Ok(WatchEvent::DirRemoved(vec![agents, claude]))
        );
        assert_eq!(
            receiver.try_recv(),
            Ok(WatchEvent::Removed(memo)),
            "the living sibling directory's child is the ordinary Removed"
        );
        assert_eq!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty),
            "one gone directory is one DirRemoved, its whole payload"
        );
    }

    #[test]
    fn every_send_site_drops_delivery_to_a_dead_consumer_instead_of_panicking() {
        // The delivery contract is "while the consumer lives": a
        // dropped receiver must not panic the event thread — a
        // panicking debouncer thread dies silently (no events, no
        // error), which is exactly the crash SYS-010 forbids in
        // miniature. One dead consumer, then a batch through EVERY
        // send site: an ordinary Changed delivery, the overflow's
        // trailing Backend, a stream-error batch's Backend, and —
        // since D-641 — both arms of the deferred probe walk (the
        // gone parent's DirRemoved, the living parent's ordinary
        // Removed) — each site's `let _` is its own code, so each
        // must be pinned. The falsifiable form: re-introduce an
        // expect() on any of the five sends and this test panics;
        // reaching the end is the surviving behavior the module
        // docs promise.
        let (sender, receiver) = mpsc::channel();
        drop(receiver);
        let target = PathBuf::from("/repo/AGENTS.md");
        let mut names: HashMap<PathBuf, BTreeSet<OsString>> = HashMap::new();
        names.insert(
            PathBuf::from("/repo"),
            BTreeSet::from([OsString::from("AGENTS.md")]),
        );
        let dirs: WatchedDirs = Arc::new(Mutex::new(names));
        let ordinary =
            DebouncedEvent::new(Event::new(EventKind::Any).add_path(target), Instant::now());
        // The ordinary delivery and the overflow's Backend:
        dispatch(Ok(vec![rescan_event(), ordinary]), &dirs, &sender);
        // The probe's gone arm (the DirRemoved of a deleted watched
        // directory, D-641) and its alive arm (the ordinary Removed):
        dispatch_with_probe(
            Ok(vec![windows_child_removal(&PathBuf::from(
                "/repo/AGENTS.md",
            ))]),
            &dirs,
            &sender,
            |_| true,
        );
        dispatch_with_probe(
            Ok(vec![windows_child_removal(&PathBuf::from(
                "/repo/AGENTS.md",
            ))]),
            &dirs,
            &sender,
            |_| false,
        );
        // The stream-error batch's Backend:
        dispatch(Err(vec![stream_error()]), &dirs, &sender);
    }
}
