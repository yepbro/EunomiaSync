//! The pass half of the watch service: the build facts, the
//! blocking classification half, the gated watch read, and the
//! post-pass bookkeeping every trigger shares. The service-wide
//! docs live in the parent module.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Runtime};
use tauri_specta::Event;

use eunomia_core::assignment::Assignment;
use eunomia_core::extra_files::extra_file_lines;
use eunomia_core::project::{Scheme, target_file_name};
use eunomia_core::snapshot::{BuildSnapshot, SnapshotProject};
use eunomia_fs::paths::{TargetPathError, resolve_target_path};
use eunomia_fs::watcher::{TargetWatcher, WatchBackend, WatchRefusalKind};
use eunomia_store::build_snapshot::read as read_build_snapshot;
use eunomia_store::projects::{ListScope, Project};

use crate::app_support::{managed_db, projects_store_to_app_error};
use crate::availability::Verdict;
use crate::db::join_failure_to_app_error;
use crate::errors::AppError;
use crate::logging;
use crate::session_state::SessionState;
use crate::store_errors::build_snapshot_to_app_error;

use super::verdict::classify_target_file;
use super::{FileChangedEvent, FileFlags, FileWatchState, ProjectFileChange};

/// The watch read's size cap (T-589/D-532): a target file larger than
/// this is treated as unreadable — the project keeps its last known
/// flags (the unreadable posture) and the next pass retries, so the
/// flags unfreeze when the file shrinks — instead of being read whole
/// into memory. The over-cap freeze is not silent (T-674): every pass
/// that freezes a target for this cap warns one class-only line
/// ([`logging::file_watch_target_over_cap`]) with the size it
/// observed and this cap; the posture's other causes (a non-regular
/// entry, a failed read) stay unnamed — they are not this constant's
/// facts. The value is a heuristic ceiling, not a spec bound: the
/// store caps one instruction's CONTENT at 262 144 characters (up to
/// ~1 MiB of UTF-8 bytes), and no spec rule names a target file's
/// size, so the ceiling sits well above any plausible managed file
/// while keeping a pass's memory bounded. The read itself is
/// hard-bounded ([`read_bounded`]): a file growing between the gate's
/// stat and EOF is still read at most one byte past the cap. A named
/// constant, not a setting — the `MUTATION_REFRESH_BUDGET` precedent
/// (§5.8's constants-not-config ruling for this class).
const TARGET_READ_CAP_BYTES: u64 = 16 * 1024 * 1024;

/// The per-project facts a pass needs from the database side.
struct ProjectFact {
    id: String,
    /// The project's repository root (DB-030's canonical stored
    /// path); the target path is `root` + [`target_file_name`].
    root: PathBuf,
    scheme: Scheme,
    base_name: eunomia_core::project::BaseName,
    extra_local: eunomia_core::project::ExtraFile,
    extra_project: eunomia_core::project::ExtraFile,
    /// A sync recorded a build hash (DB-024; `NULL`/empty ≡ never).
    ever_synced: bool,
}

/// Joins the snapshot's projects (settings, root — ALG-001 order)
/// with the stored hashes (`rows`, keyed by id). Pure.
fn facts_of(snapshot: &BuildSnapshot, rows: &[Project]) -> Vec<ProjectFact> {
    let stored: HashMap<&str, Option<&str>> = rows
        .iter()
        .map(|row| (row.id.as_str(), row.last_synced_hash.as_deref()))
        .collect();
    snapshot
        .projects()
        .iter()
        .map(|project| {
            let settings = &project.settings;
            ProjectFact {
                id: project.id.as_str().to_owned(),
                root: project.root.clone(),
                scheme: settings.scheme,
                base_name: settings.base_name,
                extra_local: settings.extra_local,
                extra_project: settings.extra_project,
                // D-068: an empty hash cell means the same as NULL.
                ever_synced: stored
                    .get(project.id.as_str())
                    .copied()
                    .flatten()
                    .is_some_and(|hash| !hash.is_empty()),
            }
        })
        .collect()
}

/// Builds the §9.2 bodies of the wanted projects over the snapshot,
/// in snapshot order — the shared chunked pass
/// (`AssignmentGroups::build_bodies`, the grouping owning its
/// snapshot since D-603) over a snapshot scoped to the wanted subset:
/// the same items, only those projects and their assignments (D-121's
/// §12.2 set-L reasoning, owned by core since T-265/D-145). The
/// scoping is body-equivalent to the full snapshot: filtering
/// projects and assignments by project id preserves each project's
/// assignment sequence, which is all `build_body` reads. The ids come
/// back as core's `ProjectId` values (D-603) and convert to this
/// module's string-keyed routing facts at the boundary. Pure;
/// CPU-heavy, so the pass runs it on the blocking pool.
fn bodies_of(
    snapshot: &BuildSnapshot,
    wanted: &HashSet<&str>,
) -> Vec<(eunomia_core::project::ProjectId, String)> {
    let scoped_projects: Vec<SnapshotProject> = snapshot
        .projects()
        .iter()
        .filter(|project| wanted.contains(project.id.as_str()))
        .cloned()
        .collect();
    if scoped_projects.is_empty() {
        return Vec::new();
    }
    let scoped_assignments: Vec<Assignment> = snapshot
        .assignments()
        .iter()
        .filter(|assignment| wanted.contains(assignment.project_id.as_str()))
        .cloned()
        .collect();
    let scoped = BuildSnapshot::new(
        scoped_projects,
        snapshot.items().to_vec(),
        scoped_assignments,
    )
    .expect("the full snapshot passed the same validation: a subset cannot fail it");
    std::sync::Arc::new(scoped)
        .group_assignments()
        .build_bodies()
}

/// The answer of one pass to its caller (the service loop): the
/// diff the pass delivered, plus the skip signal a partial pass
/// computed — the affected ids whose roots were unavailable at pass
/// time, the re-arm follow-up's trigger (D-581: `set_files` runs
/// only on full passes, so the partial pass cannot heal the dead
/// watch itself; the loop schedules one delayed full pass on this
/// signal instead). The ack channel carries only `changes` (the
/// awaited seam's contract is the diff, never the loop's scheduling
/// internals), so the two facts travel together only as far as the
/// loop.
pub(super) struct PassReport {
    /// The diff the pass delivered (empty when the pass was silent
    /// — the diff contract; the ack's payload).
    pub(super) changes: Vec<ProjectFileChange>,
    /// The affected ids skipped (partial passes only; a full pass
    /// answers empty — see [`PassOutcome::skipped_affected`]).
    pub(super) skipped_affected: Vec<String>,
}

/// The outcome of the blocking half of a pass.
struct PassOutcome {
    /// The new path → project id routing table (full passes only;
    /// partial passes keep the caller's table untouched).
    by_path: Option<HashMap<PathBuf, String>>,
    /// Every project the pass covered — the intended classification
    /// set, verdict or not (an unreadable file contributed no verdict
    /// but IS covered; its last known flags must survive the prune).
    covered: Vec<String>,
    /// The verdicts computed, in snapshot order.
    verdicts: Vec<(String, FileFlags)>,
    /// The wanted-but-unwatched files of this full pass's
    /// `set_files`, keyed by their PROJECT id with the refusal class
    /// that explains each (SYS-010's observable, composed here where
    /// both the watcher's path-keyed answer and the routing table
    /// live; partial passes run no `set_files` and change nothing).
    unwatched: Option<BTreeMap<String, WatchRefusalKind>>,
    /// The affected ids this PARTIAL pass skipped — their roots were
    /// unavailable at pass time (an affected id that is not in
    /// `covered`: an unprobing root, or an id the routing table
    /// still names whose row left the world between full passes —
    /// the latter's follow-up is one redundant converging pass that
    /// rebuilds the table and forgets the id, the accepted cost of
    /// computing the signal where the covered set already lives),
    /// the trigger for the delayed re-arm follow-up (D-581):
    /// `set_files` runs only on full passes, so a partial pass
    /// cannot heal the watch itself, and a follow-up fired at
    /// pass time would probe the same dead world — the service loop
    /// schedules one delayed full pass instead (coalesced: at most
    /// one outstanding between full passes). Empty on every full
    /// pass by construction (no affected set exists there); sorted
    /// so the observable is deterministic.
    skipped_affected: Vec<String>,
}

/// The blocking half of every pass: probe availability (the same
/// D-084 probes the availability service runs — the pass's own truth,
/// never a stale cache), converge the watch set (full passes), read
/// the target files, and classify. Runs on the blocking pool
/// (SYS-001); the watcher mutex is taken only by this half and only
/// here — never across an `.await` — and the watcher's own watch map
/// follows its inner discipline (short critical sections, syscalls
/// outside them). Generic over [`WatchBackend`] (the `TargetWatcher`
/// default-parameter shape) so the composite unit proof drives this
/// same half over the fake backend — the limit seam no kernel
/// fixture can produce (D-139's premise) at the layer that consumes
/// it; production instantiates the real `NotifyBackend` through
/// [`super::service::spawn_service`].
fn blocking_half<B: WatchBackend>(
    watcher: &Arc<Mutex<TargetWatcher<B>>>,
    snapshot: &BuildSnapshot,
    facts: &[ProjectFact],
    affected: Option<&HashSet<String>>,
) -> PassOutcome {
    let full = affected.is_none();
    // The relevant projects: all of them on a full pass, exactly the
    // affected ids on a debounced partial (whose siblings are not
    // classified there anyway — probing them would spend four
    // metadata probes per project per event for nothing).
    let relevant: Vec<&ProjectFact> = facts
        .iter()
        .filter(|fact| {
            affected
                .map(|ids| ids.contains(fact.id.as_str()))
                .unwrap_or(true)
        })
        .collect();
    // The routing table (and, on full passes, the watch set) is built
    // from the AVAILABLE projects only — SYS-007's removal rule; the
    // probe is this pass's own, so a folder that died a moment ago
    // cannot leave a watch or a verdict behind.
    let available: Vec<&ProjectFact> = relevant
        .iter()
        .copied()
        .filter(|fact| Verdict::probe(&fact.root).available)
        .collect();
    // §9.4 preflight step 2's resolution, once per project: the
    // watched and read path is the REAL file behind a symlinked
    // target (`CLAUDE.md` → `AGENTS.md`, the spec's "common case") —
    // the name an external editor actually changes. A resolution
    // refusal is the WatchOnly half of [`PassTarget`] (its docs): the
    // plain joined path is watched, never read.
    let targets: HashMap<String, PassTarget> = available
        .iter()
        .map(|fact| (fact.id.clone(), target_of(fact)))
        .collect();
    let by_path: Option<HashMap<PathBuf, String>> = full.then(|| {
        available
            .iter()
            .map(|fact| {
                (
                    targets
                        .get(fact.id.as_str())
                        .expect("every available fact has a resolved target")
                        .path()
                        .to_owned(),
                    fact.id.clone(),
                )
            })
            .collect::<HashMap<PathBuf, String>>()
    });
    let mut unwatched: Option<BTreeMap<String, WatchRefusalKind>> = None;
    if let Some(table) = &by_path {
        let files: Vec<PathBuf> = table.keys().cloned().collect();
        let mut watcher = SessionState::lock_recovering(watcher, "FileWatchWatcher");
        // SYS-010's observable: the wanted files the backend refused
        // (an unwatchable root, the inotify limit), WITH the refusal
        // class that explains each — re-keyed by project id here, the
        // one seam where both the watcher's path-keyed answer and the
        // path→id routing table live (a total mapping: every
        // unwatched file came from the wanted table `set_files` was
        // handed). The answer is `set_files`'s own return value since
        // T-619/D-541 — the pass asks its one question once.
        unwatched = Some(
            watcher
                .set_files(&files)
                .into_iter()
                .map(|(path, kind)| {
                    (
                        table
                            .get(&path)
                            .expect("every unwatched file came from the wanted table")
                            .clone(),
                        kind,
                    )
                })
                .collect(),
        );
    }
    let classified = available;
    let wanted: HashSet<&str> = classified.iter().map(|fact| fact.id.as_str()).collect();
    let bodies: HashMap<String, String> = bodies_of(snapshot, &wanted)
        .into_iter()
        .map(|(id, body)| (id.as_str().to_owned(), body))
        .collect();
    let mut verdicts = Vec::with_capacity(classified.len());
    for fact in &classified {
        let Some(body) = bodies.get(fact.id.as_str()) else {
            continue;
        };
        // §7.5's tie order rides the pair's field names (D-603): the
        // two options share a type, so the pair — one value, named
        // fields — is what keeps `.project.md` before `.local.md`
        // here without a positional contract to keep straight.
        let lines = extra_file_lines(
            fact.base_name,
            eunomia_core::project::ExtraFilePair {
                project: fact.extra_project,
                local: fact.extra_local,
            },
        );
        let target = targets
            .get(fact.id.as_str())
            .expect("every classified fact has a resolved target");
        // The watch read's split (T-589/D-532): a REFUSED resolution
        // is never read — reading the fallback path would read
        // through the very link or entry the sync's own preflight
        // refuses (the audit's `AGENTS.md -> /dev/zero` shape). The
        // project keeps its last known flags, exactly like the
        // unreadable file below: staying OUT of the verdicts is what
        // keeps the promise (the prune set is the covered ids, not
        // the classified-successful ones — record's docs). The one
        // exception is the DANGLING chain: the refusal itself proves
        // the target is gone, so it answers the absence fact with no
        // read at all (SYS-009's hint — the round-1 review's P2-1).
        let disk = match target {
            PassTarget::WatchOnly(_) => continue,
            PassTarget::Gone(_) => None,
            PassTarget::Readable(path) => match read_watch_target(path) {
                ReadOutcome::Bytes(bytes) => Some(bytes),
                ReadOutcome::Absent => None,
                ReadOutcome::KeepLast { over_cap } => {
                    // An unreadable file (permissions, a dying drive,
                    // a non-regular entry, a file over the cap) is
                    // not a verdict: keep the last known state and
                    // let the next pass try again — claiming "deleted"
                    // or "matches" here would be a guess. The over-cap
                    // freeze is not silent (T-674): ONE class-only
                    // line per freeze episode — per pass, per file,
                    // the D-541 sweep-warn discipline — with the two
                    // measured facts (the observed size, the cap);
                    // rule 8/SEC-008 — no file content, no arbitrary
                    // text, the path rides the facade's field.
                    if let Some(observed) = over_cap {
                        logging::file_watch_target_over_cap(
                            &fact.id,
                            target.path(),
                            observed,
                            TARGET_READ_CAP_BYTES,
                        );
                    }
                    continue;
                }
            },
        };
        let verdict =
            classify_target_file(fact.scheme, body, &lines, disk.as_deref(), fact.ever_synced);
        verdicts.push((fact.id.clone(), verdict.flags()));
    }
    // The covered ids: every project the pass intended to classify,
    // verdict or not — the prune set of a full record.
    let covered: Vec<String> = classified
        .iter()
        .map(|fact| fact.id.clone())
        .collect::<Vec<String>>();
    // D-581's skip signal: the affected ids the pass could not even
    // probe (their roots were unavailable at pass time) — the exact
    // complement of `covered` inside the affected set, computed where
    // the outcome already knows the covered set. A full pass answers
    // empty by construction (`affected` is `None` there: its
    // unavailable roots are the normal SYS-007 removal flow, the
    // availability anchors own the return).
    let skipped_affected = affected
        .map(|ids| {
            let covered: HashSet<&str> = covered.iter().map(String::as_str).collect();
            let mut skipped: Vec<String> = ids
                .iter()
                .filter(|id| !covered.contains(id.as_str()))
                .cloned()
                .collect();
            skipped.sort();
            skipped
        })
        .unwrap_or_default();
    PassOutcome {
        by_path,
        covered,
        verdicts,
        unwatched,
        skipped_affected,
    }
}

/// The pass's target for one project (T-589/D-532): §9.4 preflight
/// step 2's resolution split into its verdict halves. A resolution
/// that ANSWERED (`Ok`) means a regular file or an absent creation
/// case — the path is read (through the watch read's own gate and
/// cap) and watched. A resolution that proved the chain DANGLING
/// (a `CLAUDE.md` → `AGENTS.md` link whose real file was deleted
/// outside the app — `BrokenLink` with a `NotFound` cause) is the
/// deleted-verdict's own evidence: the pass answers "absent" from the
/// refusal itself, with no read — the pre-T-589 fallback read of the
/// link answered `ENOENT` immediately, and this variant preserves
/// that SYS-009 hint without the read. Every OTHER refusal (a loop
/// the OS refuses to follow, a target escaping the root, a failed
/// probe, a non-regular entry) keeps only the watch half: the plain
/// joined path is watched (the honest "gone" shape for the WATCH —
/// events still route) but NEVER read, because reading it means
/// reading THROUGH the link or entry the resolution refused — the
/// audit's `/dev/zero` shape (a loop's old fallback read answered
/// `ELOOP` immediately and kept the flags; the flags-keeping is
/// preserved the same way).
enum PassTarget {
    /// The resolution answered: read (gated) and watch this path.
    Readable(PathBuf),
    /// The resolution proved the chain dangling: the deleted
    /// verdict's input, answered without any read; the path is
    /// watched.
    Gone(PathBuf),
    /// The resolution refused: watch the plain joined path, never
    /// read it — the project keeps its last known flags until a
    /// later pass resolves again.
    WatchOnly(PathBuf),
}

impl PassTarget {
    /// The path all halves carry: the routing table's key and the
    /// watch set's member.
    fn path(&self) -> &Path {
        match self {
            PassTarget::Readable(path) | PassTarget::Gone(path) | PassTarget::WatchOnly(path) => {
                path
            }
        }
    }
}

/// The watched and read path of one project's target: §9.4 preflight
/// step 2's resolution — a symlinked target (`CLAUDE.md` points at
/// `AGENTS.md`, the spec's "common case") resolves to the REAL file,
/// so the watch sits on the name external editors actually change and
/// the read sees the bytes a sync would compare (an event delivered
/// for the link spelling would never fire: §9.5 writes and atomic
/// saves rename over the real file). A dangling chain is
/// [`PassTarget::Gone`] (the refusal IS the absence fact — the
/// SYS-009 hint, answered with no read); every other refusal
/// (a loop, a target escaping the root, a non-regular entry, a failed
/// probe) is [`PassTarget::WatchOnly`] — the plain joined path,
/// watched but never read (the pre-T-589 fallback read through the
/// link the sync refuses; D-532's reading).
fn target_of(fact: &ProjectFact) -> PassTarget {
    let name = target_file_name(fact.scheme, fact.base_name);
    match resolve_target_path(&fact.root, name) {
        Ok(resolved) => PassTarget::Readable(resolved.path().to_owned()),
        // A dangling chain (the kernel answered NotFound somewhere on
        // it): the resolution itself is the "the target is gone"
        // evidence — the pre-T-589 fallback read answered ENOENT
        // immediately, and this arm answers the same fact without the
        // read (the round-1 review's P2-1: the blanket keep-flags
        // would have frozen the SYS-009 hint).
        Err(TargetPathError::BrokenLink { source, .. })
            if source.kind() == std::io::ErrorKind::NotFound =>
        {
            PassTarget::Gone(fact.root.join(name))
        }
        Err(_) => PassTarget::WatchOnly(fact.root.join(name)),
    }
}

/// One watched target's read outcome (T-589/D-532): the watch read is
/// GATED — a non-regular entry refuses before the open (an
/// open-for-read on an empty FIFO blocks, the D-131 host-verified
/// fact), and a regular file above [`TARGET_READ_CAP_BYTES`] refuses
/// with the same posture — the classification cannot honestly
/// compute a verdict it cannot read, so the project keeps its last
/// known flags and the next pass retries. The over-cap refusal
/// carries the size it observed (T-674): the freeze warn's numeric
/// fact, measured at the refusing seam.
enum ReadOutcome {
    /// The file was read.
    Bytes(Vec<u8>),
    /// The target is absent — the deleted/missing verdict's input.
    Absent,
    /// Not a regular file, over the cap, or unreadable: keep the last
    /// known flags (the `blocking_half` unreadable posture).
    /// `over_cap` is `Some(observed)` exactly when the freeze's cause
    /// is the cap — the size the gate stat measured, or the length
    /// the bounded read stopped at one byte past the cap (the growth
    /// race) — the freeze warn's fact (T-674); every other cause (a
    /// non-regular entry, a failed read) carries `None` — those
    /// freezes are not the cap's facts, and stay unnamed (the
    /// card's scope: the cap freeze only).
    KeepLast { over_cap: Option<u64> },
}

/// The gated watch read: one no-follow stat answers the entry kind
/// and the size (the cap's input — a regular file's length is the
/// truth the read would allocate), then the bounded read itself. The
/// gate's own window (a swap between the stat and the open) is the
/// honest TOCTOU posture the module's probes already carry (D-084):
/// the verdict is what the probes observed at their moment.
fn read_watch_target(path: &Path) -> ReadOutcome {
    match std::fs::symlink_metadata(path) {
        // A regular file under the cap: read it, hard-bounded.
        Ok(metadata) if metadata.is_file() && metadata.len() <= TARGET_READ_CAP_BYTES => {
            match read_bounded(path) {
                Ok(Some(bytes)) => within_cap(bytes),
                Ok(None) => ReadOutcome::Absent,
                Err(_unseen) => ReadOutcome::KeepLast { over_cap: None },
            }
        }
        // A regular file above the cap: the freeze-until-shrinks
        // posture, and the stat's length rides as the observed size —
        // the freeze warn's numeric fact (T-674), the truth the read
        // would have allocated.
        Ok(metadata) if metadata.is_file() => ReadOutcome::KeepLast {
            over_cap: Some(metadata.len()),
        },
        // Not a regular file (a FIFO, socket, device node — or a
        // symlink the resolution already refused): no verdict, keep
        // the last known flags. No size fact exists for a non-regular
        // entry — this freeze is not the cap's.
        Ok(_) => ReadOutcome::KeepLast { over_cap: None },
        // Absent at the gate: the creation case — the read loop's
        // `None` (the deleted/missing verdict).
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => ReadOutcome::Absent,
        Err(_unseen) => ReadOutcome::KeepLast { over_cap: None },
    }
}

/// The bounded read's verdict: bytes that stayed within the cap are
/// the answer; a read that crossed it (a file growing between the
/// gate's stat and EOF — [`read_bounded`] stops one byte past the
/// cap) takes the keep-the-flags posture, with the stopped length
/// riding as the observed size (the same over-cap fact the gate
/// carries — T-674's freeze warn). Pure so the cap's edge is
/// unit-testable without a growth race (the round-2 review's P3-3).
fn within_cap(bytes: Vec<u8>) -> ReadOutcome {
    if (bytes.len() as u64) <= TARGET_READ_CAP_BYTES {
        ReadOutcome::Bytes(bytes)
    } else {
        ReadOutcome::KeepLast {
            over_cap: Some(bytes.len() as u64),
        }
    }
}

/// The bounded read behind the gate: opens the path and reads at most
/// `TARGET_READ_CAP_BYTES + 1` bytes — the hard bound that holds even
/// for a file GROWING between the gate's stat and EOF (a plain
/// `fs::read` would follow the growth). Answers `None` for a file
/// that vanished between the probes (the creation/deletion race the
/// read itself resolves); every other refusal is the caller's
/// keep-the-flags posture.
fn read_bounded(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    let mut capped = file.take(TARGET_READ_CAP_BYTES + 1);
    capped.read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

/// The pass every trigger shares (the service task's own body):
/// read the snapshot and the stored hashes in one transaction
/// (SYS-005/D-105 — both halves must describe one committed
/// moment), run the blocking half on the pool, then diff, emit and
/// record. `affected: None` is the full pass (subscriptions + every
/// available project); `Some(ids)` re-checks only those projects and
/// leaves the routing table and the pruning alone. `state` is the
/// handle the service task resolved once at its start and carries
/// through every command arm (T-738 reading A1 — no managed-state
/// lookup inside the loop or this function). Generic over
/// [`WatchBackend`] only so the composite unit proof drives this
/// half's pieces over the fake backend; production runs the real
/// backend.
///
/// Failures propagate in the §7.10 `AppError` shape and emit
/// nothing; nothing is recorded either, so the next trigger re-runs
/// the pass (at-least-once). A failed emit is a missed update, not
/// lost state: the cache deliberately stays unrecorded and the
/// [`logging::file_watch_emit_failed`] warn marks it. A full pass's
/// refused-watch set is recorded here and, when a non-empty answer
/// differs from the previously recorded one, the one-line
/// [`logging::file_watch_refused`] warn opens the degradation
/// episode ([`refused_warn_counts`] — the gate).
pub(super) async fn refresh_pass<B: WatchBackend + Send + 'static, R: Runtime>(
    app: &AppHandle<R>,
    state: &FileWatchState,
    watcher: &Arc<Mutex<TargetWatcher<B>>>,
    by_path: &mut HashMap<PathBuf, String>,
    affected: Option<&HashSet<String>>,
) -> Result<PassReport, AppError> {
    let database = managed_db(app)?;
    let (snapshot, rows) = database
        .run(move |transaction| {
            let snapshot = read_build_snapshot(transaction).map_err(build_snapshot_to_app_error)?;
            let rows = eunomia_store::projects::list(transaction, ListScope::Active)
                .map_err(projects_store_to_app_error)?;
            Ok((snapshot, rows))
        })
        .await?;
    let facts = facts_of(&snapshot, &rows);
    let snapshot = Arc::new(snapshot);
    let pool_watcher = Arc::clone(watcher);
    let affected = affected.cloned();
    // Captured before the move: the recording pass below needs to
    // know whether this was a full pass (pruning) after the closure
    // consumed the set.
    let full_pass = affected.is_none();
    let mut outcome = tauri::async_runtime::spawn_blocking(move || {
        blocking_half(&pool_watcher, &snapshot, &facts, affected.as_ref())
    })
    .await
    .map_err(join_failure_to_app_error)?;

    if let Some(ref new_table) = outcome.by_path {
        *by_path = new_table.clone();
    }
    // The skip signal leaves the outcome before `finish_pass`
    // consumes it: the loop reads it after the bookkeeping, so the
    // extraction cannot borrow what the recording is about to take.
    let skipped_affected = std::mem::take(&mut outcome.skipped_affected);
    let changes = finish_pass(state, outcome, full_pass, |event| event.emit(app));
    Ok(PassReport {
        changes,
        skipped_affected,
    })
}

/// The post-pass bookkeeping every pass shares — diff, deliver,
/// record — factored around an injectable emitter (the round-2 F-1
/// fix) so the unit suite can drive the production sequence,
/// failing emitter included:
///
/// - The refused-watch fact is recorded and its episode gated BEFORE
///   the delivery, deliberately outside the at-least-once verdict
///   discipline: a refused watch is a fact about the WATCH, not about
///   any file's content, so a failed diff emit must neither drop the
///   episode's warn nor leave the notice one pass stale (the round-1
///   P2-1 ordering — pinned by the failing-emitter test, which is the
///   reason this function exists).
/// - The diff is delivered through `emit`; a failure logs the
///   missed-update warn and deliberately records NOTHING — the cache
///   stays stale so the next trigger re-detects and re-emits
///   (at-least-once).
/// - A delivered diff (or an empty one) records the verdicts, a full
///   pass pruning to its covered set.
fn finish_pass<F>(
    state: &FileWatchState,
    outcome: PassOutcome,
    full_pass: bool,
    emit: F,
) -> Vec<ProjectFileChange>
where
    F: FnOnce(&FileChangedEvent) -> Result<(), tauri::Error>,
{
    if let Some(unwatched) = outcome.unwatched
        && let Some((gone, limit, other)) = record_refusals(state, unwatched)
    {
        logging::file_watch_refused(gone, limit, other);
    }
    let changes = state.diff_against_last(&outcome.verdicts);
    if !changes.is_empty() {
        let event = FileChangedEvent {
            changes: changes.clone(),
        };
        if let Err(error) = emit(&event) {
            logging::file_watch_emit_failed(&error);
            return changes;
        }
    }
    state.record(
        &outcome.verdicts,
        if full_pass {
            Some(&outcome.covered)
        } else {
            None
        },
    );
    changes
}

/// Records a full pass's refused-watch set into the session state and
/// answers whether the pass opened (or reshaped) a degradation
/// episode — the transition [`logging::file_watch_refused`] warns on
/// ([`refused_warn_counts`] is the pure decision). Extracted as one
/// step so the composite proof drives the production sequence
/// (record, then gate on the swap's previous) instead of mirroring it
/// (the round-1 P3-3 fix): a dropped or reordered half fails the
/// unit suite, not just the code reader.
fn record_refusals(
    state: &FileWatchState,
    unwatched: BTreeMap<String, WatchRefusalKind>,
) -> Option<(usize, usize, usize)> {
    let previous = state.note_unwatched(unwatched.clone());
    refused_warn_counts(&unwatched, &previous)
}

/// The refused-watch warn's decision and payload (D-155): a full pass
/// warns through [`logging::file_watch_refused`] only when its
/// refused map is NON-EMPTY and differs from the previously recorded
/// one — the transition opens (or reshapes) a degradation episode,
/// the `log_rotation_failed` gate — and the payload is the per-class
/// counts. A standing refusal (`new == previous`, both non-empty)
/// repeats nothing; a recovered pass (`new` empty) logs nothing at
/// all: the no-line policy for converged passes, the healed
/// convergence speaks for itself. Pure over the two maps so the gate
/// is unit-testable apart from the service task the warn fires from
/// (the thread-local subscriber cannot capture the runtime's
/// threads — the D-032/D-143 boundary; the line itself is tested in
/// `logging.rs`, the call site is a one-line forward).
fn refused_warn_counts(
    new: &BTreeMap<String, WatchRefusalKind>,
    previous: &BTreeMap<String, WatchRefusalKind>,
) -> Option<(usize, usize, usize)> {
    if new.is_empty() || new == previous {
        return None;
    }
    let count = |kind: WatchRefusalKind| new.values().filter(|k| **k == kind).count();
    Some((
        count(WatchRefusalKind::Gone),
        count(WatchRefusalKind::Limit),
        count(WatchRefusalKind::Other),
    ))
}

/// The wire spelling of a refusal class — the closed vocabulary the
/// SYS-010 non-blocking notice serves per row (`"gone" | "limit" |
/// "other"`, the `unavailable_reason` precedent for a closed
/// vocabulary on the `projects_list` wire). Single-sourced here so
/// the notice carrier and any later consumer cannot drift.
pub(crate) fn refusal_wire_class(kind: WatchRefusalKind) -> &'static str {
    match kind {
        WatchRefusalKind::Gone => "gone",
        WatchRefusalKind::Limit => "limit",
        WatchRefusalKind::Other => "other",
    }
}

#[cfg(test)]
mod tests {
    //! The pass halves: the refused-watch gate and wire vocabulary,
    //! the composite SYS-010 proof over the fake backend, the gated
    //! watch read, the failing-emitter bookkeeping, and the
    //! `facts_of` / `bodies_of` joins (moved verbatim, D-626).

    use std::path::Path;

    use super::super::tests::{change, modified, off, state_only, verdict};
    use super::*;
    use eunomia_core::assignment::AssignmentTarget;
    use eunomia_core::library::{
        Instruction, InstructionState, ItemId, LibraryItem, Variant, VariantId,
    };
    use eunomia_core::project::{BaseName, ProjectId, ProjectWriteSettings};
    use eunomia_core::snapshot::SnapshotProject;

    #[test]
    fn the_warn_gate_opens_only_on_a_changed_non_empty_refused_set() {
        // The refused-watch warn's decision, pure over the two maps
        // (D-155, the `log_rotation_failed` episode precedent): a
        // NON-EMPTY answer that DIFFERS from the previous recording
        // warns with the per-class counts; a standing refusal repeats
        // nothing; a converged or recovered pass (empty) logs nothing
        // at all — the no-line policy for converged passes.
        let empty = BTreeMap::new();
        let one_limit = BTreeMap::from([("p1".to_owned(), WatchRefusalKind::Limit)]);
        let one_gone = BTreeMap::from([("p1".to_owned(), WatchRefusalKind::Gone)]);
        let two = BTreeMap::from([
            ("p1".to_owned(), WatchRefusalKind::Limit),
            ("p2".to_owned(), WatchRefusalKind::Gone),
            ("p3".to_owned(), WatchRefusalKind::Other),
        ]);
        // The episode transitions that DO warn, with their counts.
        assert_eq!(
            refused_warn_counts(&one_limit, &empty),
            Some((0, 1, 0)),
            "the first refusal opens the episode with its class count"
        );
        assert_eq!(
            refused_warn_counts(&two, &one_limit),
            Some((1, 1, 1)),
            "a reshaped refusal is a new episode — gone/limit/other counted"
        );
        assert_eq!(
            refused_warn_counts(&one_gone, &one_limit),
            Some((1, 0, 0)),
            "a changed class on the same project is a new episode too"
        );
        // The transitions that stay silent.
        assert_eq!(
            refused_warn_counts(&empty, &empty),
            None,
            "a converged world logs nothing"
        );
        assert_eq!(
            refused_warn_counts(&one_limit, &one_limit),
            None,
            "a standing refusal repeats nothing — the episode is already open"
        );
        assert_eq!(
            refused_warn_counts(&two, &two),
            None,
            "an unchanged multi-file refusal repeats nothing"
        );
        assert_eq!(
            refused_warn_counts(&empty, &one_limit),
            None,
            "a recovered pass logs nothing — the healed convergence speaks \
             for itself"
        );
    }

    #[test]
    fn the_wire_refusal_vocabulary_is_the_closed_snake_case_set() {
        // The notice's closed vocabulary (the `unavailable_reason`
        // precedent): exactly the three snake_case spellings of the
        // refusal classes, single-sourced in `refusal_wire_class` so
        // the column and any later consumer cannot drift.
        assert_eq!(refusal_wire_class(WatchRefusalKind::Gone), "gone");
        assert_eq!(refusal_wire_class(WatchRefusalKind::Limit), "limit");
        assert_eq!(refusal_wire_class(WatchRefusalKind::Other), "other");
    }

    // ---- the composite SYS-010 proof over the fake backend ---------------

    /// The composite proof's backend (the D-139 `WatchBackend` seam):
    /// refuses exactly the directories the shared plan names, with
    /// the chosen class — everything else arms. The plan is shared
    /// with the test so the refusal can be lifted with the watcher
    /// already built, exactly the LimitBackend battery's shape.
    struct RefusingBackend {
        plan: std::sync::Arc<std::sync::Mutex<std::collections::BTreeSet<PathBuf>>>,
        kind: WatchRefusalKind,
    }

    impl WatchBackend for RefusingBackend {
        fn watch(
            &mut self,
            dir: &std::path::Path,
        ) -> Result<(), eunomia_fs::watcher::WatchRefused> {
            if self
                .plan
                .lock()
                .expect("only the watcher calls this backend")
                .contains(dir)
            {
                Err(eunomia_fs::watcher::WatchRefused::new(self.kind))
            } else {
                Ok(())
            }
        }

        fn unwatch(&mut self, _dir: &std::path::Path) {}
    }

    /// A repository root that passes the D-084 availability probe —
    /// the pass probes before it watches, so the fixture must be a
    /// real available root (the ipc suite's `repo_dir` shape).
    fn repo_root(temp: &tempfile::TempDir, name: &str) -> PathBuf {
        let root = temp.path().join(name);
        std::fs::create_dir_all(root.join(".git"))
            .expect("creating the repository root and its .git entry must work");
        root
    }

    #[test]
    fn a_limit_refused_target_flows_through_the_real_pass_to_the_gate_and_notice() {
        // The card's composite proof: the REAL `blocking_half` probes,
        // converges and composes over the fake backend's limit seam —
        // the refusal shape no kernel fixture can produce on demand
        // (D-139's premise) and, at the app layer, no real backend
        // can produce at all (D-148's boundary: the availability
        // probe gates the watch set first). A limit-refused target
        // flows to the recording WITH its class, opens exactly one
        // warn episode, is served by the notice seam, and the healed
        // pass clears everything with no second warn.
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        let healthy_root = repo_root(&temp, "healthy");
        let limited_root = repo_root(&temp, "limited");
        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("limited", &limited_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The pass names watch dirs through the §9.4 resolution's
        // CANONICAL spelling (`resolve_target_path` canonicalizes the
        // root before the join), so the plan must name the refused
        // dir the same way: the raw tempdir spelling diverges from
        // the resolved form on macOS (`/var` → `/private/var`; on
        // Windows the resolved form need not equal the env spelling
        // either), and the refusal would never fire off ubuntu
        // (the a19fe45 class — fixtures spell paths the way the
        // production pass resolves them, whatever the platform
        // does to spellings).
        let refused_dir = eunomia_fs::paths::canonicalize(&limited_root)
            .expect("the fresh fixture canonicalizes");
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::from([
            refused_dir,
        ])));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan: std::sync::Arc::clone(&plan),
            kind: WatchRefusalKind::Limit,
        })));

        // The refused pass: the healthy sibling stays clean, the
        // refused target lands in the seam id-keyed with its class.
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let refused = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert_eq!(
            refused,
            BTreeMap::from([("limited".to_owned(), WatchRefusalKind::Limit)]),
            "exactly the limit-refused target, keyed by its project, class \
             included — the healthy sibling is watched"
        );

        // The recording and the gate, through the production step
        // (record_refusals — the same call refresh_pass makes, the
        // round-1 P3-3 fix): one episode opens, a repeated pass under
        // the standing refusal adds no second warn.
        let state = state_only();
        assert_eq!(
            record_refusals(&state, refused.clone()),
            Some((0, 1, 0)),
            "the first refused pass opens the warn episode with the class \
             count — the facade line the service task fires"
        );
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let refused_again = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert_eq!(
            record_refusals(&state, refused_again),
            None,
            "the standing refusal repeats nothing"
        );

        // The notice seam: the poll-able read serves the loss with
        // its class — the data the `projects_list` carrier maps onto
        // the row.
        assert_eq!(
            state.unwatched_projects(),
            refused,
            "the notice reads exactly what the pass recorded"
        );

        // The healed pass: the plan lifts, everything arms, the
        // recording clears and the gate stays silent — the converged
        // no-line policy.
        plan.lock()
            .expect("the plan handle is the test's own")
            .clear();
        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        let healed = outcome
            .unwatched
            .expect("a full pass composes the SYS-010 seam");
        assert!(healed.is_empty(), "the lifted refusal converges everything");
        assert_eq!(
            record_refusals(&state, healed),
            None,
            "the healed pass logs nothing"
        );
        assert!(
            state.unwatched_projects().is_empty(),
            "the notice reports no lost files after the heal"
        );
    }

    #[test]
    fn a_partial_pass_names_exactly_the_affected_roots_unavailable_at_pass_time() {
        // D-581's trigger, computed where the outcome already knows
        // the covered set (the blocking half — the same harness shape
        // as the composite proof above): a partial pass over one
        // healthy and one never-created root answers the missing id
        // in `skipped_affected` — the audit's "affected root
        // unavailable at pass time" — while the healthy sibling is
        // covered and classified, the routing table is the caller's
        // (a partial pass runs no `set_files`), and no refusal
        // answer exists. The full-pass control answers empty: a root
        // gone at a FULL pass is the normal SYS-007 removal flow
        // (the availability anchors own the return), never a
        // follow-up trigger. The reverse subtraction
        // (covered − affected), a dropped computation, a full pass
        // that reports a skip, or a ghost filter (the round-1
        // review's P3-4 branch) each redden exactly one assert.
        let temp = tempfile::tempdir().expect("creating a temp directory must work");
        let healthy_root = repo_root(&temp, "healthy");
        let missing_root = temp.path().join("never-created");
        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("missing", &missing_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The watcher is never consulted by a partial pass (no
        // `set_files`); the empty plan keeps the full-pass control
        // arming everything it is asked.
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan: std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new())),
            kind: WatchRefusalKind::Limit,
        })));

        // The partial pass: the healthy root probes available and is
        // classified (never-synced, no file — the clean verdict);
        // the never-created root probes unavailable and is skipped —
        // exactly it, and nothing else. The GHOST id (the round-1
        // review's P3-4) is named by the affected set but holds no
        // row in the world: a stale routing entry whose row left
        // between full passes. It is reported as skipped too — the
        // documented reading: its follow-up is one redundant
        // converging pass that rebuilds the routing table and
        // forgets the id (the accepted cost of computing the signal
        // where the covered set already lives), and filtering it
        // here would need a facts-membership pass the trigger does
        // not otherwise require.
        let affected: HashSet<String> = [
            "healthy".to_owned(),
            "missing".to_owned(),
            "ghost".to_owned(),
        ]
        .into();
        let outcome = blocking_half(&watcher, &snapshot, &facts, Some(&affected));
        assert_eq!(
            outcome.skipped_affected,
            vec!["ghost".to_owned(), "missing".to_owned()],
            "exactly the affected ids whose roots were unavailable at \
             pass time, the stale ghost entry included (sorted)"
        );
        assert_eq!(
            outcome.covered,
            vec!["healthy".to_owned()],
            "the healthy sibling was covered and classified"
        );
        assert!(
            outcome.by_path.is_none(),
            "a partial pass keeps the caller's routing table (no set_files)"
        );
        assert!(
            outcome.unwatched.is_none(),
            "a partial pass runs no set_files, so no refusal answer exists"
        );

        // The full-pass control: no affected set, no skip signal —
        // the unavailable root simply leaves the wanted world.
        let full = blocking_half(&watcher, &snapshot, &facts, None);
        assert!(
            full.skipped_affected.is_empty(),
            "a full pass never reports a skip: its unavailable roots are the \
             SYS-007 removal flow, not a follow-up trigger"
        );
        assert_eq!(
            full.covered,
            vec!["healthy".to_owned()],
            "the full pass covered the available world only"
        );
    }

    // ---- the gated watch read (T-589/D-532) -------------------------------

    #[test]
    fn the_watch_read_cap_is_the_recorded_sixteen_mebibytes() {
        // The literal pin (the MUTATION_REFRESH_BUDGET precedent): the
        // cap is a recorded decision, not a tunable — a heuristic
        // ceiling above any plausible managed file (the store caps an
        // instruction's content at 262 144 characters; no spec rule
        // names a target file's size).
        assert_eq!(TARGET_READ_CAP_BYTES, 16 * 1024 * 1024);
    }

    #[test]
    fn the_gated_read_answers_bytes_absent_and_keep_last() {
        // The pure gate's three honest arms over a regular file, an
        // absent path and a file ABOVE the cap (a sparse file: the
        // length is the truth the read would allocate, no bytes are
        // written to get it).
        let dir = tempfile::tempdir().expect("a temp directory must be creatable");
        let regular = dir.path().join("regular.md");
        std::fs::write(&regular, b"a healthy target\n")
            .expect("writing the fixture file must work");
        match read_watch_target(&regular) {
            ReadOutcome::Bytes(bytes) => assert_eq!(bytes, b"a healthy target\n"),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a regular file under the cap must be read")
            }
        }

        match read_watch_target(&dir.path().join("absent.md")) {
            ReadOutcome::Absent => {}
            ReadOutcome::Bytes(_) | ReadOutcome::KeepLast { .. } => {
                panic!("an absent target must answer Absent (the deleted verdict's input)")
            }
        }

        let huge = dir.path().join("huge.md");
        std::fs::File::create(&huge)
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES + 1))
            .expect("extending the sparse fixture must work");
        match read_watch_target(&huge) {
            ReadOutcome::KeepLast {
                over_cap: Some(observed),
            } => assert_eq!(
                observed,
                TARGET_READ_CAP_BYTES + 1,
                "the freeze carries the gate stat's observed size (the \
                 freeze warn's numeric fact, T-674)"
            ),
            ReadOutcome::KeepLast { over_cap: None } => {
                panic!("an over-cap freeze must carry the observed size")
            }
            ReadOutcome::Bytes(_) | ReadOutcome::Absent => {
                panic!("a file above the cap must keep the last known flags")
            }
        }

        // The boundary itself (the round-1 review's P3-1): a file at
        // EXACTLY the cap is read — the comparison is `<=`, and an
        // off-by-one to `<` must redden here.
        let at_cap = dir.path().join("at-cap.md");
        std::fs::File::create(&at_cap)
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES))
            .expect("extending the sparse boundary fixture must work");
        match read_watch_target(&at_cap) {
            ReadOutcome::Bytes(bytes) => assert_eq!(
                bytes.len() as u64,
                TARGET_READ_CAP_BYTES,
                "the boundary file is read whole"
            ),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a file at exactly the cap must be read")
            }
        }
    }

    #[test]
    fn a_read_that_crossed_the_cap_keeps_the_flags() {
        // The grew-past-cap arm's pure pin (the round-2 review's
        // P3-3): a read that crossed the cap — a file growing between
        // the gate's stat and EOF, `read_bounded` stopping one byte
        // past it — takes the keep-the-flags posture. The pure
        // decision is pinned at both edges without a growth race.
        let at_cap = vec![0u8; TARGET_READ_CAP_BYTES as usize];
        match within_cap(at_cap) {
            ReadOutcome::Bytes(bytes) => assert_eq!(
                bytes.len() as u64,
                TARGET_READ_CAP_BYTES,
                "a read at exactly the cap is the answer"
            ),
            ReadOutcome::Absent | ReadOutcome::KeepLast { .. } => {
                panic!("a read at exactly the cap must be the bytes")
            }
        }
        match within_cap(vec![0u8; TARGET_READ_CAP_BYTES as usize + 1]) {
            ReadOutcome::KeepLast {
                over_cap: Some(observed),
            } => assert_eq!(
                observed,
                TARGET_READ_CAP_BYTES + 1,
                "the crossed read carries its stopped length (the freeze \
                 warn's numeric fact, T-674)"
            ),
            ReadOutcome::KeepLast { over_cap: None } => {
                panic!("a crossed read's freeze must carry the observed size")
            }
            ReadOutcome::Bytes(_) | ReadOutcome::Absent => {
                panic!("a read that crossed the cap must keep the flags")
            }
        }
    }

    #[test]
    fn an_over_cap_freeze_warns_the_class_and_both_sizes_once() {
        // T-674's wiring: the freeze that `KeepLast` kept silent now
        // leaves ONE class-only warn line per freeze episode — per
        // pass, per file (the D-541 sweep-warn discipline). The
        // fixture is real, over the REAL `blocking_half` under a warn
        // capture: TWO sparse files one byte over the cap (the
        // per-file half: one pass over two frozen files warns twice),
        // a file at EXACTLY the cap (read whole, no freeze — the
        // boundary file must not warn: warn iff frozen) and a healthy
        // sibling; the pass is driven TWICE over the same snapshot
        // (the per-pass half: the second pass warns again — a standing
        // over-cap file repeats per pass, no once-per-process gate).
        // An implementation that drops the freeze warn reddens this on
        // the empty capture (the mutation check); one that dedupes per
        // pass or per process, or warns for the in-cap siblings too,
        // reddens the counts. The frozen target's path VALUE is pinned
        // (canonical, the spelling the pass composes — the a19fe45
        // class), the verdict ids pin the warn's frame (the huge
        // projects contribute no verdict, the in-cap siblings
        // classified), and the full message sentence is pinned
        // contiguous so a broken literal junction cannot slip. The
        // gate's own edges are the tests above; the numeric literals
        // are the pin, independent of the constant (its value has its
        // own literal pin above).
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let huge_root = repo_root(&temp, "huge");
        let huge_two_root = repo_root(&temp, "huge-two");
        let atcap_root = repo_root(&temp, "atcap");
        let healthy_root = repo_root(&temp, "healthy");
        for root in [&huge_root, &huge_two_root] {
            std::fs::File::create(root.join("AGENTS.md"))
                .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES + 1))
                .expect("extending the sparse fixture must work");
        }
        std::fs::File::create(atcap_root.join("AGENTS.md"))
            .and_then(|file| file.set_len(TARGET_READ_CAP_BYTES))
            .expect("extending the sparse boundary fixture must work");
        std::fs::write(healthy_root.join("AGENTS.md"), b"a healthy target\n")
            .expect("writing the healthy fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("huge", &huge_root),
                project("huge2", &huge_two_root),
                project("atcap", &atcap_root),
                project("healthy", &healthy_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The empty plan: the fake backend refuses nothing, so the
        // watch set arms for every wanted path and the pass's only
        // possible warns are the freezes'.
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let capture = crate::ipc_tests::WarnCapture::new();
        let subscriber = crate::ipc_tests::warn_capture_subscriber(&capture);
        let outcome = tracing::subscriber::with_default(subscriber, || {
            blocking_half(&watcher, &snapshot, &facts, None)
        });

        // The full message sentence, contiguous — the junction of the
        // literal's two halves is part of the format; the boundary is
        // "within the cap (or gone)": a file at EXACTLY the cap is
        // read again (`<=`), and deletion unfreezes into the deleted
        // verdict (the review round 1's P3-2).
        const FROZEN_LINE: &str = "the target file is over the read cap; its flags \
             keep their last known state until the file is back within \
             the cap (or gone)";
        let log = capture.text();
        assert_eq!(
            log.matches(" WARN ").count(),
            2,
            "exactly one warn per frozen file in the pass — the \
             over-cap freeze's line; the at-cap file is read (no \
             freeze, no warn) and the healthy sibling's classification \
             stays silent, got: {log}"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains("project=\"huge\"")
                && log.contains("project=\"huge2\"")
                && log.matches("observed=16777217").count() == 2
                && log.matches("cap=16777216").count() == 2
                && log.matches(FROZEN_LINE).count() == 2,
            "each freeze warn must carry the project, the file path and \
             both sizes, got: {log}"
        );
        // The frozen target's path VALUE: the resolved (canonical)
        // spelling the pass composes, not just a field label.
        let huge_canonical = eunomia_fs::paths::canonicalize(&huge_root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md");
        assert!(
            log.contains(&format!("file={:?}", huge_canonical.display().to_string())),
            "the freeze warn must carry the frozen target's resolved \
             path, got: {log}"
        );
        // The warn's frame: the frozen projects contributed NO verdict
        // (flags kept — the freeze posture, unchanged); the at-cap
        // file was read whole and the healthy sibling classified; all
        // four stay covered. The ids are pinned, not the count — a
        // swap (a frozen project classified, a sibling lost) must
        // redden.
        let verdict_ids: Vec<&str> = outcome
            .verdicts
            .iter()
            .map(|(id, _flags)| id.as_str())
            .collect();
        assert_eq!(
            verdict_ids,
            ["atcap", "healthy"],
            "the frozen projects contribute no verdict (flags kept); \
             the in-cap siblings are classified, in snapshot order"
        );
        assert_eq!(
            outcome.covered.len(),
            4,
            "all four projects stay covered (the prune set keeps the \
             frozen projects' last known flags)"
        );

        // The per-pass half: the same standing freeze warns again on
        // the next pass — no once-per-process or once-per-episode
        // gate (a pass is the episode; the D-541 sweep-warn shape).
        let capture_two = crate::ipc_tests::WarnCapture::new();
        let subscriber_two = crate::ipc_tests::warn_capture_subscriber(&capture_two);
        tracing::subscriber::with_default(subscriber_two, || {
            blocking_half(&watcher, &snapshot, &facts, None)
        });
        let log_two = capture_two.text();
        assert_eq!(
            log_two.matches(" WARN ").count(),
            2,
            "the second pass warns once per frozen file again — the \
             episode is the pass, got: {log_two}"
        );
        assert!(
            log_two.contains("project=\"huge\"") && log_two.contains("project=\"huge2\""),
            "the second pass's warns name the same frozen projects, got: {log_two}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_fifo_is_refused_by_the_read_gate_before_the_open() {
        // The gate's own unit pin (independent of the resolution
        // verdict — the belt behind it): a FIFO handed to the read
        // gate answers KeepLast without opening it. The watchdog (the
        // sync_phase1_tests precedent): a gate regression — a read
        // attempted on the FIFO — blocks, and THIS test fails loudly
        // instead of hanging the harness.
        let dir = tempfile::tempdir().expect("a temp directory must be creatable");
        let fifo = dir.path().join("pipe.md");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");

        let probe_fifo = fifo.clone();
        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let outcome = read_watch_target(&probe_fifo);
            settled.send(outcome).expect("the channel must be alive");
        });
        let outcome = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(outcome) => outcome,
            Err(_) => panic!(
                "the read gate regressed: the FIFO read did not settle \
                 within 60 s — the open is blocking the pass"
            ),
        };
        assert!(
            matches!(outcome, ReadOutcome::KeepLast { over_cap: None }),
            "a FIFO must answer KeepLast, never a read, and its freeze \
             is not the cap's — no size fact rides (T-674: only the \
             over-cap freeze warns)"
        );
        worker.join().expect("the probe worker must not panic");
    }

    #[cfg(unix)]
    #[test]
    fn refused_resolutions_are_watched_but_never_read() {
        // T-589/D-532's composite pin over the REAL `blocking_half`
        // (the fake backend never refuses): the audit's two entry
        // shapes — a plain FIFO named like a target, and a target
        // SYMLINK whose chain leaves the root for a special file (the
        // `/dev/zero` class, built as an outside-root FIFO so a
        // read-through regression BLOCKS instead of streaming without
        // end) — contribute NO verdict (flags kept), stay covered and
        // watched (the routing table names their paths), and the
        // healthy sibling is classified normally. The watchdog turns
        // a read-through regression into THIS test failing by name.
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let healthy_root = repo_root(&temp, "healthy");
        let fifo_root = repo_root(&temp, "fifo");
        let linked_root = repo_root(&temp, "linked");
        std::fs::write(healthy_root.join("AGENTS.md"), b"An editor left this.\n")
            .expect("writing the healthy fixture must work");
        let status = std::process::Command::new("mkfifo")
            .arg(fifo_root.join("AGENTS.md"))
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");
        // The second shape: a target symlink whose chain leaves the
        // root — the resolution refuses (the entry-kind verdict is
        // the nearer cause, the IsDir-before-containment precedent),
        // and reading the LINK (the pre-T-589 fallback) would follow
        // it to the special file.
        let outside_fifo = temp.path().join("outside-pipe");
        let status = std::process::Command::new("mkfifo")
            .arg(&outside_fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");
        std::os::unix::fs::symlink(&outside_fifo, linked_root.join("AGENTS.md"))
            .expect("creating the link fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("healthy", &healthy_root),
                project("fifo", &fifo_root),
                project("linked", &linked_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        let facts = facts_of(&snapshot, &[]);
        // The empty plan: the fake backend refuses nothing, so the
        // watch set arms for every wanted path.
        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let outcome = blocking_half(&watcher, &snapshot, &facts, None);
            settled.send(outcome).expect("the channel must be alive");
        });
        let outcome = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(outcome) => outcome,
            Err(_) => panic!(
                "the pass regressed: it did not settle within 60 s — a \
                 refused resolution is being read through (the blocking \
                 FIFO open, or the endless device stream)"
            ),
        };
        // The verdicts: ONLY the healthy sibling — the FIFO and the
        // outside-root link kept their (clean baseline) flags.
        assert_eq!(
            outcome.verdicts,
            vec![(
                "healthy".to_owned(),
                FileFlags {
                    external_changed: true,
                    file_deleted: false,
                }
            )],
            "the pre-existing differing file is reported; the refused \
             resolutions contributed no verdict"
        );
        // Covered: all three (the prune set is the covered ids, not
        // the classified-successful ones — the record's own rule).
        assert_eq!(outcome.covered.len(), 3);
        // The routing table: every target is WATCHED. The refused
        // halves ride as the SNAPSHOT root's plain joined spelling
        // (WatchOnly never resolves — target_of's fallback), the
        // healthy half as the CANONICAL resolved path (the
        // a19fe45 class: fixtures spell paths the way the pass
        // composes them, whatever the platform does to spellings).
        let by_path = outcome.by_path.expect("a full pass builds the table");
        assert!(
            by_path.contains_key(
                &eunomia_fs::paths::canonicalize(&healthy_root)
                    .expect("the fixture root must canonicalize")
                    .join("AGENTS.md")
            ),
            "the resolved half is keyed by its canonical spelling"
        );
        assert!(
            by_path.contains_key(&fifo_root.join("AGENTS.md"))
                && by_path.contains_key(&linked_root.join("AGENTS.md")),
            "the watch-only halves are keyed by the plain joined spelling"
        );
        worker.join().expect("the pass worker must not panic");
    }

    #[cfg(unix)]
    #[test]
    fn a_dangling_target_link_reports_the_deleted_hint_a_loop_keeps_the_flags() {
        // The round-1 review's P2-1: the blanket keep-flags froze the
        // SYS-009 "target deleted" hint for a SYMLINKED target whose
        // real file was deleted outside the app — the pre-T-589
        // fallback read of the dangling link answered ENOENT
        // immediately and the hint showed. The `Gone` half restores
        // exactly that fact with NO read at all (the resolution's own
        // NotFound refusal is the evidence); a LOOP the OS refuses to
        // follow keeps the flags (the old fallback read answered
        // ELOOP → the unreadable posture). Both projects here are
        // ever-synced (a hand-built row carries a stored build hash,
        // DB-024), which is what makes "absent" mean the deleted hint.
        let temp = tempfile::tempdir().expect("a temp directory must be creatable");
        let dangling_root = repo_root(&temp, "dangling");
        let loop_root = repo_root(&temp, "loop");
        // `CLAUDE.md -> gone.md`: the chain dangles immediately.
        std::os::unix::fs::symlink("gone.md", dangling_root.join("CLAUDE.md"))
            .expect("creating the dangling link fixture must work");
        // `CLAUDE.md -> loop-a`, `loop-a -> CLAUDE.md`: a cycle.
        std::os::unix::fs::symlink("loop-a", loop_root.join("CLAUDE.md"))
            .expect("creating the loop link fixture must work");
        std::os::unix::fs::symlink("CLAUDE.md", loop_root.join("loop-a"))
            .expect("creating the loop cycle fixture must work");

        let project = |id: &str, root: &std::path::Path| SnapshotProject {
            id: ProjectId::new(id.to_owned()),
            name: format!("project {id}"),
            root: root.to_owned(),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::ClaudeMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        let snapshot = BuildSnapshot::new(
            vec![
                project("dangling", &dangling_root),
                project("loop", &loop_root),
            ],
            Vec::new(),
            Vec::new(),
        )
        .expect("the fixture is a valid snapshot");
        // A store row carrying a stored build hash for the DANGLING
        // project only: `facts_of` joins the row to make it
        // ever-synced (DB-024/D-068), the difference between the
        // deleted hint and a never-synced project's clean absence.
        let rows = [eunomia_store::projects::Project {
            id: "dangling".to_owned(),
            path: format!("{}", dangling_root.display()),
            path_key: format!("{}", dangling_root.display()),
            name: "project dangling".to_owned(),
            label: "d".to_owned(),
            color: "blue".to_owned(),
            description: String::new(),
            state: eunomia_store::projects::ProjectState::Active,
            added_via: eunomia_store::projects::AddedVia::Manual,
            sort_order: 1,
            scheme: eunomia_store::settings::Scheme::A,
            base_name: eunomia_store::settings::BaseName::ClaudeMd,
            extra_local: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            extra_project: eunomia_store::settings::ExtraFile {
                enabled: false,
                position: eunomia_store::settings::Position::End,
            },
            last_synced_at: Some("2026-12-11T00:00:00.000Z".to_owned()),
            last_synced_hash: Some("a-stored-build-hash".to_owned()),
            created_at: "2026-12-11T00:00:00.000Z".to_owned(),
            updated_at: "2026-12-11T00:00:00.000Z".to_owned(),
            archived_at: None,
        }];
        let facts = facts_of(&snapshot, &rows);
        assert!(
            facts
                .iter()
                .find(|fact| fact.id == "dangling")
                .expect("the dangling project is in the facts")
                .ever_synced,
            "the row's hash makes the dangling project ever-synced"
        );

        let plan = std::sync::Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let watcher = Arc::new(Mutex::new(TargetWatcher::with_backend(RefusingBackend {
            plan,
            kind: WatchRefusalKind::Limit,
        })));

        let outcome = blocking_half(&watcher, &snapshot, &facts, None);
        // The dangling link answers the DELETED hint (SYS-009) from
        // the refusal itself; the loop keeps its flags (no verdict).
        assert_eq!(
            outcome.verdicts,
            vec![(
                "dangling".to_owned(),
                FileFlags {
                    external_changed: false,
                    file_deleted: true,
                }
            )],
            "the dangling chain is the absence fact; the loop is not a \
             verdict (flags kept, the unreadable posture)"
        );
        assert_eq!(outcome.covered.len(), 2);
        // Both are still WATCHED at their plain spellings.
        let by_path = outcome.by_path.expect("a full pass builds the table");
        assert!(
            by_path.contains_key(&dangling_root.join("CLAUDE.md"))
                && by_path.contains_key(&loop_root.join("CLAUDE.md")),
            "both halves are keyed by the plain joined spelling"
        );
    }

    #[test]
    fn a_failed_emit_still_records_the_refused_watch_and_opens_the_episode() {
        // The round-2 F-1 pin, the reason `finish_pass` exists: the
        // round-1 P2-1 property — the refused-watch fact is recorded
        // and its episode opened even when the diff emit FAILS — was
        // correct in code but nothing drove its call site (the
        // round's isolated-copy mutations proved the whole suite
        // green with the recording moved after the emit branch, or
        // deleted). Driving the production bookkeeping with a failing
        // emitter makes both regressions red: the recording is the
        // watch's own fact, owed by the pass that observed it,
        // while the VERDICT cache deliberately stays stale
        // (at-least-once).
        let state = state_only();
        let refusal = BTreeMap::from([("p2".to_owned(), WatchRefusalKind::Limit)]);
        let outcome = PassOutcome {
            by_path: None,
            covered: vec!["p1".to_owned()],
            verdicts: vec![verdict("p1", modified())],
            unwatched: Some(refusal.clone()),
            skipped_affected: Vec::new(),
        };
        let changes = finish_pass(&state, outcome, true, |_event| {
            Err(tauri::Error::WindowLabelAlreadyExists("main".to_owned()))
        });
        assert_eq!(
            changes,
            vec![change("p1", modified())],
            "the undelivered diff is still the pass's answer"
        );
        assert_eq!(
            state.unwatched_projects(),
            refusal,
            "the refused-watch fact is recorded DESPITE the failed emit — \
             the notice is not left a pass stale"
        );
        assert_eq!(
            record_refusals(&state, refusal),
            None,
            "the failed-emit pass opened the episode: an identical repeated \
             recording would not re-warn"
        );
        assert!(
            state.snapshot().is_empty(),
            "the verdict cache stays stale on the failed emit (at-least-once)"
        );

        // The delivered control: the same world through a healthy
        // emitter records the verdicts and prunes to the covered set.
        let state = state_only();
        let outcome = PassOutcome {
            by_path: None,
            covered: vec!["p1".to_owned(), "p2".to_owned()],
            verdicts: vec![verdict("p1", modified())],
            unwatched: Some(BTreeMap::from([("p2".to_owned(), WatchRefusalKind::Limit)])),
            skipped_affected: Vec::new(),
        };
        let _ = finish_pass(&state, outcome, true, |_event| Ok(()));
        assert_eq!(
            state.snapshot(),
            vec![change("p1", modified())],
            "a delivered diff records its verdicts"
        );
    }

    // ---- facts_of: the ever_synced join ---------------------------------

    /// The store row's minimal shape for the join test — spelled as
    /// the repository returns it, only the fields `facts_of` reads.
    fn store_project(id: &str, hash: Option<&str>) -> Project {
        Project {
            id: id.to_owned(),
            path: format!("/repos/{id}"),
            path_key: format!("/{id}"),
            name: format!("project {id}"),
            label: "PRJ".to_owned(),
            color: "red".to_owned(),
            description: String::new(),
            state: eunomia_store::projects::ProjectState::Active,
            added_via: eunomia_store::projects::AddedVia::Manual,
            sort_order: 1,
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
            last_synced_at: None,
            last_synced_hash: hash.map(str::to_owned),
            created_at: String::new(),
            updated_at: String::new(),
            archived_at: None,
        }
    }

    /// A one-project snapshot fixture (the dirty suite's shape).
    fn one_project_snapshot() -> BuildSnapshot {
        let project = SnapshotProject {
            id: ProjectId::new("p1".to_owned()),
            name: "project p1".to_owned(),
            root: Path::new("/repos").join("p1"),
            settings: ProjectWriteSettings {
                scheme: Scheme::A,
                base_name: BaseName::AgentsMd,
                extra_local: off(),
                extra_project: off(),
            },
        };
        BuildSnapshot::new(vec![project], Vec::new(), Vec::new())
            .expect("the test fixture is a valid snapshot")
    }

    #[test]
    fn ever_synced_reads_null_and_empty_as_never() {
        // D-068: the empty hash cell means the same as NULL — no
        // recorded sync, so no deletion flag for a missing file.
        let snapshot = one_project_snapshot();
        let facts = facts_of(&snapshot, &[store_project("p1", None)]);
        assert!(!facts[0].ever_synced, "NULL is never-synced");
        let facts = facts_of(&snapshot, &[store_project("p1", Some(""))]);
        assert!(!facts[0].ever_synced, "the empty cell is never-synced");
        let facts = facts_of(
            &snapshot,
            &[store_project(
                "p1",
                Some("d2a2446b2437df4c64a4db2b3a49a45e519fddf98e8718ac0fb9f682f9b83d27"),
            )],
        );
        assert!(facts[0].ever_synced, "a recorded hash is a past sync");
    }

    // ---- bodies_of: the chunked build over a real snapshot --------------

    #[test]
    fn bodies_of_builds_each_wanted_project_once() {
        // Two projects, one assigned instruction each: the bodies come
        // out in snapshot order, only for the wanted ids, with the
        // assignment's variant text (§9.2 through the real builder).
        let instruction = LibraryItem::Instruction(Instruction {
            id: ItemId::new("i1".to_owned()),
            title: "Style".to_owned(),
            state: InstructionState::Active,
            variants: vec![Variant {
                id: VariantId::new("v1".to_owned()),
                name: "Main".to_owned(),
                content: "Be brief.".to_owned(),
            }],
        });
        let mut p1 = one_project_snapshot().projects()[0].clone();
        p1.id = ProjectId::new("p1".to_owned());
        let mut p2 = p1.clone();
        p2.id = ProjectId::new("p2".to_owned());
        let assigned = |project: &str| Assignment {
            project_id: ProjectId::new(project.to_owned()),
            instruction_id: ItemId::new("i1".to_owned()),
            target: AssignmentTarget::Variant(VariantId::new("v1".to_owned())),
        };
        let snapshot = BuildSnapshot::new(
            vec![p1, p2],
            vec![instruction],
            vec![assigned("p1"), assigned("p2")],
        )
        .expect("the fixture is a valid snapshot");
        let wanted: HashSet<&str> = ["p2"].into_iter().collect();
        let bodies = bodies_of(&snapshot, &wanted);
        assert_eq!(
            bodies,
            vec![(ProjectId::new("p2".to_owned()), "Be brief.".to_owned())],
            "only the wanted project is built, in snapshot order — the \
             bare instruction's body is its variant text (§9.2: the \
             heading line belongs to assigned headings, and this \
             fixture has none)"
        );
        let empty: HashSet<&str> = HashSet::new();
        assert!(bodies_of(&snapshot, &empty).is_empty());
    }
}
