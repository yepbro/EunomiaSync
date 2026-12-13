//! The sync target-path resolution (§9.4 preflight step 2 / §9.5
//! step 1, T-F6): the resolved write target with its symlink checks,
//! and its own `TargetPathError`. One of the `paths` module's four
//! concerns since the T-620 split (see `paths`'s module docs); the
//! raw write-path canonicalization the resolution and `atomic`'s
//! anchor guard share moved to the crate root (`canonicalize_raw`).

use std::fmt;
use std::fs;
use std::io;
use std::path::Path;

use crate::canonicalize_raw;
use crate::os_code_of;

/// The resolved write target of one project's sync (§9.4 preflight
/// step 2, §9.5 step 1): the path the atomic write renames over, and
/// the resolved target's file NAME the staging grammar takes.
///
/// A struct rather than a bare `PathBuf` because the name crosses a
/// second seam: the staging file is spelled `.<name>.eunomia-<token>.tmp`
/// (9.5 step 2, D-088) and `<name>` is the RESOLVED target's — a
/// `CLAUDE.md` link pointing at `AGENTS.md` stages (and is swept,
/// D-088's coordination rule to T-066) as `AGENTS.md`. Both fields
/// come from the same resolution, so the write path and the staging
/// name can never drift apart. The name is lossy text
/// (`to_string_lossy`) — the D-092 write-path posture, a diagnostic
/// and grammar surface only (the identity seam refuses non-UTF-8 text
/// instead of keying it lossily, the D-086 addendum); the write path
/// itself carries the real bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TargetPath {
    /// The path the atomic write renames over (9.5 step 4): the plain
    /// `<root>/<name>` for an absent (creation case) or regular-file
    /// target, the symlink-resolved real path otherwise. Canonical:
    /// the root precondition (below) plus
    /// [`canonicalize`](crate::paths::canonicalize) on a link.
    path: std::path::PathBuf,
    /// The resolved target's file name, lossy text — the staging
    /// grammar's input (9.5 step 2, D-088).
    file_name: String,
}

impl TargetPath {
    /// The path the atomic write targets (9.5 steps 1 and 4). For a
    /// symlinked target this is the REAL file's path, never the link
    /// spelling — renaming over the link spelling would replace the
    /// link with a regular file, while renaming over the resolved path
    /// keeps the link intact (T-F6).
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The resolved target's file name (lossy text): the name the
    /// staging file is built from and the sweep keys on (9.5 step 2,
    /// D-088's coordination rule — a `CLAUDE.md` link stages as the
    /// real file's name).
    #[must_use]
    pub fn file_name(&self) -> &str {
        &self.file_name
    }
}

/// Resolves the target path of one project's sync and checks it
/// (§9.4 preflight step 2): given the project's canonical root and the
/// target file's NAME (`target_file_name`, §5.7 — SEC-006: only a
/// value from the enum), produces the path the write will use and the
/// resolved name the staging grammar takes.
///
/// # The verdicts, in §9.4's own words
///
/// - The target is not there: `Ok` with the plain joined path — a
///   first sync CREATES the file, so absence is not an error (pinned
///   deliberately; every other probe below is about entries that
///   exist). The parent chain still resolves when it is deeper than
///   the root, so an intermediate link cannot smuggle the creation
///   path outside (see the containment bullet).
/// - The target is a regular file: that path, resolved — the root is
///   canonical and a one-component name joins canonically, so for the
///   contract shape the resolution answers the same path (one extra
///   realpath is the price of not trusting the name: a multi-component
///   name reached through an intermediate link judges by its REAL
///   location, and the write lands on the real file).
/// - The target is a symbolic link: the path is resolved and the
///   write goes to the real file — the common case `CLAUDE.md` points
///   to `AGENTS.md` (T-F6). The whole chain resolves in one OS call
///   through the crate root's raw canonicalization
///   (the `crate::canonicalize_raw` seam, the D-092 write-path form): the
///   kernel follows links of any depth, and the answer is the
///   absolute, verbatim-spelled canonical form the containment check
///   and the write both want. A `read_link` composition would
///   re-implement the walk with a depth bound for no gain.
/// - The link does not end at a real file — a dangling link, or a
///   loop the OS refuses to follow (ELOOP on Unix,
///   `ERROR_CANT_RESOLVE_FILENAME` on Windows):
///   [`TargetPathError::BrokenLink`], the `E_TARGET_BROKEN_LINK`
///   variant.
/// - The resolved real path lies outside the project root:
///   [`TargetPathError::OutsideRoot`], the `E_TARGET_OUTSIDE_ROOT`
///   variant. The check is component-wise (`Path::strip_prefix`)
///   between canonical forms — never a string prefix (`/repo2` does
///   not start with `/repo`), and the remainder must be ordinary
///   names (a `..` component is refused, not climbed; an interior
///   `.` is inert — `components()` normalizes it away and the OS
///   resolves the same inside file).
/// - The target path is a folder — as itself, or as the real file a
///   link resolves to: [`TargetPathError::IsDir`], the
///   `E_TARGET_IS_DIR` variant. The folder verdict answers BEFORE
///   containment: a link resolving to a folder outside the root
///   reports IsDir, not OutsideRoot — both are §9.4 skips, and the
///   folder fact is the nearer cause.
/// - The target entry is not a regular file — a FIFO, socket or
///   device node, as itself or as the real file a link resolves to
///   (T-589/D-532): [`TargetPathError::NotRegularFile`]. The write
///   never reads the target, but every reader down the pipeline does,
///   and an open-for-read on an empty FIFO blocks (the D-131
///   host-verified fact) — so the entry kind is this function's
///   verdict, not a second probe each consumer re-derives. No §10
///   code names "wrong entry kind"; the command layer files the skip
///   under `E_PROJECT_UNAVAILABLE` (the D-131 ruling, kept).
/// - An OS probe was REFUSED (denied access on the way to the entry,
///   a dropped drive): [`TargetPathError::NotReadable`] with the exact
///   [`io::Error`] — "could not check" is not any of §9.4's verdicts
///   (the D-090 ruling's negative-lookup/refusal split).
///
/// One limit of the loop classification is accepted BY RULING (the
/// T-604 follow-up, T-672; DECISIONS.md D-574): the loop probe is a
/// single-component one — `is_filesystem_loop` runs only where the
/// FINAL component's link chain resolves (`resolve_link`), so an
/// ELOOP raised by an intermediate component of a multi-component
/// name lands in the plain-probe refusal arms as
/// [`TargetPathError::NotReadable`], not BrokenLink (a swap racing
/// the probes is the honest-race case the "Races are honest" section
/// covers). The case is unreachable through the pipeline — the
/// target file's name is an enum-sourced single component (§5.7), so
/// the only link chain a contract name can carry is the final one —
/// and the limitation is deliberate: widening the refusal arms to
/// re-classify intermediate ELOOP was rejected (the ruling is to
/// document the limit, not extend the arms).
///
/// # The containment check's platform posture
///
/// Both sides of the check are canonical (the root by the caller's
/// canonical-root posture, the link's resolution by
/// the `crate::canonicalize_raw` seam), so their
/// shared prefix carries the filesystem's own spelling and the
/// byte-exact component comparison answers on every platform. There
/// is NO case-folded retry on any platform. Windows is not an
/// unconditional folder: NTFS supports PER-DIRECTORY case
/// sensitivity (an attribute flag; Microsoft documents it at
/// learn.microsoft.com/en-us/windows/wsl/case-sensitivity), so a
/// case-differing component can name a genuinely DIFFERENT directory
/// there, and a folded comparison could accept that directory as
/// inside the root — the false-inside direction, the dangerous one
/// (a write outside the registered root; the D-354 P0). The retry's
/// benign reading — a root that arrived with non-canonical case
/// spelling — cannot reach the comparison: both sides are
/// canonical, and the canonicalizer restores the on-disk spelling
/// wherever the volume folds case (pinned by the
/// case-insensitive-volume platform tests), so canonical spellings
/// of ONE directory do not differ by case. Linux always kept bytes
/// (DB-030); the D-092 posture's macOS exclusion (case-sensitive
/// APFS is a supported configuration) now covers Windows for the
/// same reason.
///
/// # Contracts the caller holds
///
/// `root` is the project root, spelled however the caller holds it —
/// it is CANONICALIZED HERE (the canonical-root posture enforced, not
/// assumed:
/// both containment sides and every returned path live under the
/// canonical form, so a root behind a symlinked ancestor — on macOS
/// every temp fixture, `/var/…` = `/private/var/…` — cannot turn a
/// legitimate target into a false OutsideRoot). `file_name` is a
/// single ordinary file-name component from
/// [`target_file_name`](eunomia_core::project::target_file_name)
/// (§5.7; SEC-006: names never come from free-form strings). The
/// containment check nevertheless runs on the FINAL write path
/// whatever produced it — PHYSICALLY, not lexically: every branch
/// resolves its path through the raw canonicalization (a regular file
/// reached
/// through an intermediate link judges by its real location; an
/// absent final component resolves its parent chain; a parent chain
/// that does not exist has nothing to link through), and the check
/// demands ordinary names in the
/// remainder: a structurally escaping name — `..` (whose textual
/// prefix would still match) or an absolute path — is refused as
/// [`TargetPathError::OutsideRoot`] rather than silently written,
/// while an interior `.` is inert (components normalize it away; the
/// OS resolves the same inside file). The real defense is §5.7's
/// enum, this makes the fs layer
/// not silently trust it.
///
/// The D-086 verbatim-stored-path ruling is about the PROJECT path's
/// identity; the resolved target is a WRITE path, not a stored
/// identity — its canonical (verbatim-spelled) form is simply what the
/// writer opens and renames over, and what keeps the containment
/// comparison honest. That is also why the resolution here is the RAW
/// form (the `crate::canonicalize_raw` seam) rather than the identity
/// seam's [`canonicalize`](crate::paths::canonicalize): the D-086 addendum's UTF-8 gate governs stored
/// identities, while the write path carries the real bytes and only
/// the staging NAME is lossy text (D-088/D-092).
///
/// # Races are honest (TOCTOU)
///
/// The probes are separate OS calls over a live filesystem; the
/// verdict is what they observed at their moment — no snapshot, no
/// pretended atomicity (the D-084 posture). The guarantee that matters
/// is structural: the write target is the RESOLVED path, so the atomic
/// write renames over the real file and never over the link spelling
/// — the link survives (T-F6). What this function does NOT guarantee:
/// the tree can change between resolution and write. The link can be
/// re-pointed (the write lands on the previously resolved file; the
/// next sync re-resolves and converges — a sync is idempotent, §10);
/// an absent target can appear as a link (the rename then replaces
/// that link with a regular file — §9.4's skip semantics tolerate the
/// flip, and the next sync re-resolves); a resolved file can vanish
/// (the write reports its own failure, 9.5 step 7).
///
/// The one change that used to escape those honest answers was the
/// INTERMEDIATE component: a component re-pointed after the parent
/// chain resolved redirected the whole pathname-resolved write
/// wherever the tree held it at write time — outside the verified
/// tree, with the next-sync convergence unable to un-write the
/// external file. The write phase closes that window itself now
/// (T-400/D-364): `atomic::write_target_file_anchored` re-walks this
/// function's answer component by component, no-follow, bound to
/// open handles — a re-pointed component refuses the write typed
/// (`E_WRITE_FAILED`, the anchor step), and everything after the
/// walk rides the handles, so a later swap moves the verified
/// directory rather than redirecting the write. The convergence
/// story above stays the honest answer for every OTHER shape of
/// mid-run change.
///
/// The window the anchor still leaves open, BY RULING (T-467,
/// D-412): a component swapped for a REAL directory — not a link —
/// between this resolution and the anchored write passes every
/// no-follow probe (a directory is exactly what the walk demands),
/// and the write lands in that directory: the walk verifies the
/// chain's shape, not the identity of its inodes across time. The
/// accepted threat model is unprivileged symlink races; a
/// real-directory swap requires WRITE ACCESS to the parent tree —
/// an adversary holding that owns the tree outright, and carrying
/// the target's `(dev, ino)` across the phase boundaries to close
/// the window would defend the write against the tree's owner. The
/// ruling lives in DECISIONS.md (D-412); no test closes what the
/// ruling accepts.
///
/// # Errors
///
/// [`TargetPathError`], one variant per §10 `E_TARGET_*` code plus the
/// refused-probe bucket; the variant doc comments name their codes.
/// What the command layer maps the io-backed variants to is its call
/// (D-062's posture keeps `AppError` out of this crate).
///
/// # Examples
///
/// ```
/// use eunomia_fs::paths::{canonicalize, resolve_target_path};
/// use std::fs;
///
/// let dir = tempfile::tempdir().unwrap();
/// let root = dir.path().join("repo");
/// fs::create_dir(&root).unwrap();
/// fs::write(root.join("AGENTS.md"), b"real file").unwrap();
///
/// // An absent target is the plain joined path (of the canonical root):
/// // a first sync creates it.
/// let created = resolve_target_path(&root, "CLAUDE.md").unwrap();
/// assert_eq!(created.path(), canonicalize(&root).unwrap().join("CLAUDE.md"));
/// assert_eq!(created.file_name(), "CLAUDE.md");
///
/// // The common case (T-F6): the link resolves, the write goes to the
/// // real file, and the resolved name is the real file's name.
/// #[cfg(unix)]
/// {
///     std::os::unix::fs::symlink("AGENTS.md", root.join("CLAUDE.md")).unwrap();
///     let target = resolve_target_path(&root, "CLAUDE.md").unwrap();
///     assert_eq!(
///         target.path(),
///         canonicalize(&root).unwrap().join("AGENTS.md")
///     );
///     assert_eq!(target.file_name(), "AGENTS.md");
/// }
/// ```
pub fn resolve_target_path(root: &Path, file_name: &str) -> Result<TargetPath, TargetPathError> {
    // The containment comparison must be canonical on BOTH sides, and
    // the returned paths must live under one spelling: the root
    // resolves through the crate root's raw canonicalization — the
    // canonical posture ENFORCED here rather than assumed of the
    // caller. A root behind
    // a symlinked ancestor (on macOS every temp fixture: `/var/…` is
    // the same folder as `/private/var/…`) must not turn a legitimate
    // target into a false OutsideRoot. A vanished or unresolvable root
    // is a refusal, not a verdict: the availability check (§9.4 step
    // 1) owns that situation in the pipeline, and this is the honest
    // answer if the tree moved mid-run.
    let root = canonicalize_raw(root).map_err(|source| TargetPathError::NotReadable {
        path: root.to_string_lossy().into_owned(),
        source,
    })?;
    let candidate = root.join(file_name);
    // Probe WITHOUT following a final symlink: the verdict "is the
    // target a link" is §9.4's fork, and a plain folder must answer
    // IsDir before any resolution is attempted.
    let write_path = match fs::symlink_metadata(&candidate) {
        // Not there: a first sync creates it — but INTERMEDIATE
        // components may exist and may be links, so the parent chain
        // resolves through canonicalize and containment judges the
        // real location (see [`resolve_absent`]).
        Err(source) if source.kind() == io::ErrorKind::NotFound => {
            resolve_absent(&root, &candidate)?
        }
        // The probe was refused, not answered: ride out typed.
        Err(source) => {
            return Err(TargetPathError::NotReadable {
                path: candidate.to_string_lossy().into_owned(),
                source,
            });
        }
        Ok(metadata) => {
            let file_type = metadata.file_type();
            if file_type.is_symlink() {
                resolve_link(&candidate)?
            } else if file_type.is_dir() {
                return Err(TargetPathError::IsDir {
                    path: candidate.to_string_lossy().into_owned(),
                });
            } else if !metadata.is_file() {
                // A FIFO, socket or device node named like a target:
                // not a verdict §9.4 can use. The write never reads
                // the target, but every consumer that does — phase 1's
                // read, the watch pass, the backup snapshot — would
                // open it, and an open-for-read on an empty FIFO
                // BLOCKS (the D-131 host-verified fact). The entry
                // kind is therefore this function's own verdict
                // (T-589/D-532), not a second probe each consumer is
                // trusted to remember: the refusal files under
                // `E_PROJECT_UNAVAILABLE` at the command layer, the
                // D-131 ruling that no §10 code names "wrong entry
                // kind".
                return Err(TargetPathError::NotRegularFile {
                    path: candidate.to_string_lossy().into_owned(),
                });
            } else {
                // A regular file — possibly reached THROUGH
                // intermediate links (the probe followed them):
                // resolve the whole path so containment judges the
                // real location and the write lands on the real file.
                // For a contract name (one component under the
                // canonical root) this is the same path spelled by the
                // join — one extra realpath is the price of not
                // trusting the name. The atomic rename replaces it in
                // place.
                canonicalize_raw(&candidate).map_err(|source| TargetPathError::NotReadable {
                    path: candidate.to_string_lossy().into_owned(),
                    source,
                })?
            }
        }
    };
    // Containment on the FINAL write path, whatever produced it (see
    // "Contracts the caller holds" for why the plain cases run it too).
    if !inside_root(&root, &write_path) {
        return Err(TargetPathError::OutsideRoot {
            root: root.to_string_lossy().into_owned(),
            path: write_path.to_string_lossy().into_owned(),
        });
    }
    let resolved_name = match write_path.file_name() {
        Some(name) => name.to_string_lossy().into_owned(),
        // A canonical path with no final component is a filesystem
        // root — a folder, so §9.4's verdict is IsDir, not a panic.
        // Unreachable for contract inputs (the folder verdicts above
        // already refused every directory); kept so the function
        // stays total.
        None => {
            return Err(TargetPathError::IsDir {
                path: write_path.to_string_lossy().into_owned(),
            });
        }
    };
    Ok(TargetPath {
        path: write_path,
        file_name: resolved_name,
    })
}

/// Resolves the write path for an ABSENT final component (the
/// creation case): the parent chain resolves through the raw
/// canonicalization so containment judges the real location an
/// intermediate link would lead to, and the final component is
/// carried verbatim — it is the name the write creates.
///
/// The root itself is already canonical, so a one-component name (the
/// contract shape, §5.7) takes the lexical join with no extra syscall.
/// A parent chain that does not exist has nothing to link through —
/// the lexical join is the truth there (a future creation is plain,
/// or the write fails on the missing folder); any other refusal to
/// resolve the parent is [`TargetPathError::NotReadable`].
fn resolve_absent(root: &Path, candidate: &Path) -> Result<std::path::PathBuf, TargetPathError> {
    // A parentless candidate is a bare relative name or a filesystem
    // root — both impossible here (the join runs under a canonical
    // absolute root, and an absent root-like path cannot be probed
    // absent); the lexical candidate keeps the function total.
    let Some(parent) = candidate.parent() else {
        return Ok(candidate.to_path_buf());
    };
    if parent == root {
        // One component under the canonical root: the lexical join IS
        // the real path.
        return Ok(candidate.to_path_buf());
    }
    match canonicalize_raw(parent) {
        Ok(real_parent) => match candidate.file_name() {
            Some(final_component) => Ok(real_parent.join(final_component)),
            // No final component: nothing to rejoin (unreachable for
            // a join under a canonical root); the lexical candidate
            // keeps the function total.
            None => Ok(candidate.to_path_buf()),
        },
        Err(source) => {
            if source.kind() == io::ErrorKind::NotFound {
                // The parent chain does not exist either: no link can
                // hide there, the lexical join is the truth.
                Ok(candidate.to_path_buf())
            } else {
                Err(TargetPathError::NotReadable {
                    path: candidate.to_string_lossy().into_owned(),
                    source,
                })
            }
        }
    }
}

/// Resolves a symlinked target through its whole chain to the real
/// file (§9.4 step 2). The whole-chain resolution is the raw
/// canonicalization above; a chain that does not end at a real file
/// is [`TargetPathError::BrokenLink`] (dangling, or a loop the OS
/// refuses to follow), any other refusal is
/// [`TargetPathError::NotReadable`], and a chain ending at a
/// directory is [`TargetPathError::IsDir`] — the write cannot go
/// into a folder.
fn resolve_link(candidate: &Path) -> Result<std::path::PathBuf, TargetPathError> {
    let real = match canonicalize_raw(candidate) {
        Ok(real) => real,
        Err(source) => {
            if source.kind() == io::ErrorKind::NotFound || is_filesystem_loop(source.raw_os_error())
            {
                return Err(TargetPathError::BrokenLink {
                    path: candidate.to_string_lossy().into_owned(),
                    source,
                });
            }
            return Err(TargetPathError::NotReadable {
                path: candidate.to_string_lossy().into_owned(),
                source,
            });
        }
    };
    // The chain ended at something: classify the FINAL file (a link
    // resolving to a directory is the folder verdict, §9.4; a link
    // resolving to a FIFO or device node is the non-regular refusal,
    // the same verdict the plain arm takes — T-589/D-532).
    match fs::metadata(&real) {
        Ok(metadata) if metadata.is_dir() => Err(TargetPathError::IsDir {
            path: real.to_string_lossy().into_owned(),
        }),
        // A FIFO, socket or device node at the end of the chain: the
        // entry-kind verdict (see the plain arm) — reading it would
        // block or stream without end, so it is refused here too.
        Ok(metadata) if !metadata.is_file() => Err(TargetPathError::NotRegularFile {
            path: real.to_string_lossy().into_owned(),
        }),
        // The file vanished between the resolution and this stat: the
        // link does not (any longer) resolve to a real file — broken.
        Err(source) if source.kind() == io::ErrorKind::NotFound => {
            Err(TargetPathError::BrokenLink {
                path: candidate.to_string_lossy().into_owned(),
                source,
            })
        }
        Err(source) => Err(TargetPathError::NotReadable {
            path: real.to_string_lossy().into_owned(),
            source,
        }),
        Ok(_) => Ok(real),
    }
}

/// Whether an OS refusal means the link chain cannot be followed
/// (ELOOP — a loop, or a chain past the OS's depth cap): the
/// resolution can never end at a real file, so the verdict is broken,
/// like a dangling link. The constant is the platform's own spelling,
/// not a hand-copied number (T-604/D-538): rustix's
/// `Errno::LOOP` carries the errno value on every Unix target (Linux
/// 40, macOS 62 — 32 there is EPIPE), and on Windows the Win32
/// `ERROR_CANT_RESOLVE_FILENAME` is what std itself classifies as
/// `ErrorKind::FilesystemLoop` — the unstable std kind
/// (std 1.99.1 `library/std/src/sys/io/error/windows.rs:66`), so the
/// raw-code comparison stays. A refusal carrying any other code —
/// or no code at all — classifies as the coarse
/// [`TargetPathError::NotReadable`] bucket: the exact OS code still
/// rides in the source for the §10 log line.
fn is_filesystem_loop(raw_os_error: Option<i32>) -> bool {
    match raw_os_error {
        #[cfg(unix)]
        Some(code) => code == rustix::io::Errno::LOOP.raw_os_error(),
        #[cfg(windows)]
        Some(code) => code == ERROR_CANT_RESOLVE_FILENAME,
        _ => false,
    }
}

/// `ERROR_CANT_RESOLVE_FILENAME`: the Win32 refusal resolving a
/// symlink loop surfaces — std classifies it as
/// `ErrorKind::FilesystemLoop` (the unstable kind; std 1.99.1
/// `library/std/src/sys/io/error/windows.rs:66`), so it is this
/// module's Windows loop constant. The named constant comes from
/// windows-sys itself: the crate's `Win32_Storage_FileSystem` feature
/// transitively enables `Win32_Foundation` (the windows-sys 0.61.2
/// feature closure: FileSystem → Storage → Win32 → Foundation, its
/// `Cargo.toml` features table; verified by `cargo tree -e features`),
/// so the platform's own spelling is used, not a hand-copied number
/// (T-604/D-538 — the review round corrected the D-095-era
/// "Foundation is not enabled" premise that atomic.rs's
/// `ERROR_SHARING_VIOLATION` comment carried until T-671/D-584
/// rewrote it in the same named-constant shape).
#[cfg(windows)]
const ERROR_CANT_RESOLVE_FILENAME: i32 =
    windows_sys::Win32::Foundation::ERROR_CANT_RESOLVE_FILENAME as i32;

/// Whether `candidate` lies inside `root`, compared component-wise
/// between the two canonical forms — BYTE-EXACT on every platform;
/// see [`resolve_target_path`] for the platform posture (no
/// case-folded retry anywhere: the D-354 ruling).
fn inside_root(root: &Path, candidate: &Path) -> bool {
    // The remainder after the root prefix must be ordinary NAMES: a
    // ParentDir left over (`<root>/../x`) climbs out textually while
    // the textual prefix still matches — refused, because the name
    // parameter is contracted to be a plain component (§5.7) and
    // nothing is written on the strength of a textual prefix alone.
    // An interior CurDir never reaches this test: components()
    // normalizes it away, and it names the same inside file.
    candidate
        .strip_prefix(root)
        .map(|remainder| {
            remainder
                .components()
                .all(|component| matches!(component, std::path::Component::Normal(_)))
        })
        .unwrap_or(false)
}

/// Why [`resolve_target_path`] refused the target: one variant per
/// §10 code of the row "The target is a folder, a dangling link, or
/// outside the project root", named for its `E_TARGET_*` code, plus
/// the refused-probe bucket and the entry-kind refusal
/// (`NotRegularFile`, T-589/D-532 — a tree fact the command layer
/// files under `E_PROJECT_UNAVAILABLE`, no §10 code of its own).
/// `BrokenLink` and `NotReadable` carry the
/// OS failure (its `raw_os_error` and `ErrorKind` are §10's log
/// facts); `OutsideRoot`, `IsDir` and `NotRegularFile` are facts about
/// the tree no OS call failed for — their `os_code()` is `None`, the
/// D-090 negative-lookup/refusal split. Hand-rolled impls, not
/// `thiserror`: the crate's §5.2 dependency list has none (the
/// DECISIONS.md D-017 store precedent).
#[derive(Debug)]
pub enum TargetPathError {
    /// The target is a symlink whose chain does not end at a real
    /// file: dangling (`NotFound`), or a loop the OS refuses to
    /// follow (ELOOP on Unix, `ERROR_CANT_RESOLVE_FILENAME` on
    /// Windows — the platform's own constants, T-604/D-538) — the
    /// `E_TARGET_BROKEN_LINK` variant. The
    /// path is the link spelling the probes were asked about; the OS
    /// error distinguishes the two shapes.
    BrokenLink {
        /// The link spelling whose chain does not resolve (lossy
        /// form, the same text the log line shows).
        path: String,
        /// The OS failure, carrying the raw error code.
        source: io::Error,
    },
    /// The resolved real path lies outside the project root — the
    /// `E_TARGET_OUTSIDE_ROOT` variant. No OS call failed, so there is
    /// no io error to carry; both paths are the §10 log facts.
    OutsideRoot {
        /// The project root the containment was checked against
        /// (lossy form).
        root: String,
        /// The resolved real path that fell outside it (lossy form).
        path: String,
    },
    /// The target path is a folder — as itself, or as the real file a
    /// link resolves to — the `E_TARGET_IS_DIR` variant. No OS call
    /// failed, so there is no io error to carry.
    IsDir {
        /// The folder path (lossy form): the joined spelling for a
        /// plain folder, the resolved path for a link resolving to
        /// one.
        path: String,
    },
    /// The target entry is not a regular file — a FIFO, socket or
    /// device node, as the plain entry or as the real file a link
    /// chain resolves to (T-589/D-532). No OS call failed (the entry
    /// was probed and answered), so there is no io error to carry;
    /// the command layer files the skip under `E_PROJECT_UNAVAILABLE`
    /// (the D-131 ruling: no §10 code names "wrong entry kind").
    NotRegularFile {
        /// The entry's path (lossy form): the joined spelling for a
        /// plain entry, the resolved path for a link chain ending at
        /// one.
        path: String,
    },
    /// An OS probe on the way to a verdict was refused: denied access
    /// on the target or an ancestor, a drive dropped mid-check, a
    /// resolution failure that is neither dangling nor a loop. The
    /// module's established coarse access bucket (D-084, D-090) with
    /// the exact [`io::Error`] riding along; what the command layer
    /// maps it to is its call.
    NotReadable {
        /// The probed path whose inspection was refused (lossy form).
        path: String,
        /// The OS failure, carrying the raw error code.
        source: io::Error,
    },
}

impl TargetPathError {
    /// The path text this failure is about: the link spelling or
    /// joined target for the probe-backed variants, the resolved real
    /// path for `OutsideRoot` and `IsDir` (lossy form, the same text
    /// the §10 log line shows). A test-only accessor (T-609: zero
    /// production readers — the app layer maps the variants and
    /// carries its own path text; this crate's in-crate suite asserts
    /// the path through it, so it compiles only under `cfg(test)`).
    #[cfg(test)]
    #[must_use]
    pub fn path(&self) -> &str {
        match self {
            TargetPathError::BrokenLink { path, .. }
            | TargetPathError::OutsideRoot { path, .. }
            | TargetPathError::IsDir { path }
            | TargetPathError::NotRegularFile { path }
            | TargetPathError::NotReadable { path, .. } => path,
        }
    }

    /// The I/O error behind this failure, when an OS call produced it;
    /// `None` for the tree-fact verdicts (`OutsideRoot`, `IsDir`).
    #[must_use]
    pub fn io_error(&self) -> Option<&io::Error> {
        match self {
            TargetPathError::BrokenLink { source, .. }
            | TargetPathError::NotReadable { source, .. } => Some(source),
            TargetPathError::OutsideRoot { .. }
            | TargetPathError::IsDir { .. }
            | TargetPathError::NotRegularFile { .. } => None,
        }
    }

    /// The raw OS error code, the §10 log fact (see `os_code_of`).
    #[must_use]
    pub fn os_code(&self) -> Option<i32> {
        os_code_of(self.io_error())
    }
}

impl fmt::Display for TargetPathError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TargetPathError::BrokenLink { path, source } => {
                write!(
                    f,
                    "target path {path} does not resolve to a real file: {source}"
                )
            }
            TargetPathError::OutsideRoot { root, path } => {
                write!(
                    f,
                    "target path {path} resolves outside the project root {root}"
                )
            }
            TargetPathError::IsDir { path } => {
                write!(f, "target path {path} is a directory")
            }
            TargetPathError::NotRegularFile { path } => {
                write!(f, "target path {path} is not a regular file")
            }
            TargetPathError::NotReadable { path, source } => {
                write!(f, "target path {path} cannot be inspected: {source}")
            }
        }
    }
}

impl std::error::Error for TargetPathError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            TargetPathError::BrokenLink { source, .. }
            | TargetPathError::NotReadable { source, .. } => {
                Some(source as &(dyn std::error::Error + 'static))
            }
            TargetPathError::OutsideRoot { .. }
            | TargetPathError::IsDir { .. }
            | TargetPathError::NotRegularFile { .. } => None,
        }
    }
}

// This concern's tests (≈1 000 lines, the concern's test half) live in
// their own file — the module was over the file bound the T-620 card
// set (< 1 700 lines) with them inlined — where the concern's testing
// plan sits with them. `#[path]` keeps the file a CHILD of `target`
// (the tests reach this module's private helpers) while spelling it
// `target_tests.rs`: a plain `mod tests;` would resolve to
// `paths/target/tests.rs`, and the root .gitignore's `target/` rule
// (the Rust build directory) would silently keep that file OUT of the
// repository.
#[cfg(test)]
#[path = "target_tests.rs"]
mod tests;
