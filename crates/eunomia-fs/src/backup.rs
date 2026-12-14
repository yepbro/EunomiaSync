//! Backup copies of target files before sync writes: the per-file
//! operation of spec §7.6 (BKP-001, 002, 008, 010, 011) and §9.4
//! phase 2 step 1.
//!
//! One entry point, [`backup_target_file`]: it snapshots the source
//! file (size + SHA-256), compares the digest with the caller-supplied
//! digest of the file's last backup (BKP-010's dedup), and either
//! reports "no new copy — the record references the existing one" or
//! copies the file into the §5.5 layout and verifies the copy before
//! counting it as created. The §9.4 RUN semantics around it (the
//! backup-records row, the `discarded` sweep, the `aborted` /
//! `E_BACKUP_FAILED` mapping) belong to the store and pipeline tasks;
//! this module is the per-file operation they call — no database, no
//! clock, no configuration (the store lookup feeds
//! `last_backup_sha256_hex`, the pipeline resolves the wall clock into
//! [`BackupTime`] once per run and hands it down, D-061's posture).
//!
//! # The layout and the name (SEC-006)
//!
//! The copy lands at
//!
//! ```text
//! <data directory>/backups/<project_id>__<slug>/<file>.<UTC YYYYMMDDTHHMMSSmmmZ>.<hash8>.bak
//! ```
//!
//! and every name component comes from the pure builders of
//! `eunomia-core::backup_name` (spec §7.6, DECISIONS.md D-080): the
//! project folder from the typed [`ProjectId`] and the project name
//! (cleaned into the slug there — the raw name cannot reach a path
//! component), the file name from the typed [`Scheme`] + [`BaseName`]
//! pair, the stamp from the caller's [`BackupTime`] fields, and the
//! `hash8` from the truncation of the full digest this module
//! computed. No free-form string ever shapes a path (SEC-006); a
//! project ID the builders refuse surfaces as
//! [`BackupError::NameFailed`] — the path is not built at all.
//!
//! # The snapshot, the copy, the check (BKP-010)
//!
//! A copy counts as created only after the check passes, so the
//! operation runs three passes over the bytes:
//!
//! 1. **Snapshot** — open the source ONCE (the one `File::open` the
//!    operation performs, guarded by the entry-kind gate below),
//!    take its size from the open file's metadata, and stream its
//!    bytes through the incremental SHA-256 of
//!    `eunomia-core::digest`
//!    ([`Sha256Hex`](eunomia_core::digest::Sha256Hex); the
//!    file-system layer hashes through core and never names the
//!    `sha2` crate — §5.2's `fs` row lists `core`, D-017). The
//!    snapshot's (size, digest) pair is the expected value for the
//!    check. The OPEN HANDLE rides back with the facts
//!    (T-621/D-611, the audit part-2 P3-8): it is held across the
//!    dedup decision, the name/folder building and the copy pass —
//!    the read side's anchor, the twin of D-364's held write-side
//!    directory handle.
//! 2. **Copy** — stream the SOURCE HANDLE into a freshly created
//!    copy: the copy pass reads a `try_clone` of the snapshot's own
//!    handle — the same inode the digest describes, never a second
//!    pathname open (one fewer open, and an entry or parent
//!    substituted at the source's path between the passes can
//!    neither block nor redirect the copy). The clone shares the
//!    underlying handle's file offset (std's `try_clone` contract:
//!    reads and seeks affect both instances simultaneously), so
//!    each pass repositions to the start explicitly — the
//!    hash-then-copy sequence reads the same bytes twice
//!    deliberately, and the check judges exactly those bytes. The
//!    destination is created `create_new`: an existing file under
//!    the destination name is never overwritten — a backup is
//!    history, and a name collision means a retried run within the
//!    same millisecond, surfaced as [`BackupError::CopyFailed`]).
//!    The copy is `sync_all`-ed before the check so the
//!    verification judges settled bytes. Content
//!    only: the copy's permission bits are not pinned by the BKP
//!    specs, and §5.5 places the whole backups tree under the data
//!    directory, whose `backups` root is created `0700` on Unix
//!    (SEC-007) — traversal past it is impossible for anyone but the
//!    owner, so the leaf mode carries no reach beyond this user.
//!    (`std::fs::copy` is deliberately not used: it silently
//!    overwrites the destination and preserves the source's mode bits,
//!    neither of which the backup semantics want.)
//! 3. **Check** — re-open the copy, compare its size with the
//!    snapshot's size, then re-hash its bytes and compare the digest.
//!    Either mismatch fails the check. On any failure the corrupt
//!    bytes are REMOVED — a file under a verified-backup name that
//!    does not hold verified content must not linger (the card's
//!    acceptance: a substituted damaged copy is caught by the check);
//!    the removal failure itself is carried in
//!    [`VerifyFailed::cleanup`] for the run's `discarded` sweep to
//!    retry. `verify_backup_copy` is the check as its own function —
//!    the same removal-on-failure contract — so callers and tests can
//!    drive it directly. The check underneath it,
//!    [`check_copy_matches`], is PUBLIC and NON-DESTRUCTIVE (T-650,
//!    D-621): it only measures, for callers whose bytes must survive
//!    a failed comparison (the `backup_save` export verifies the
//!    stored copy against the record before the dialog and before
//!    the write; removing on mismatch there would delete the user's
//!    stored copy for somebody else's corrupt record).
//!
//! # Dedup (BKP-010)
//!
//! If the snapshot digest exactly equals `last_backup_sha256_hex` —
//! the full 64-character lowercase-hex digest of the file's LAST
//! backup, as the caller's store lookup recorded it — no copy is
//! made: not even the folders are created, and
//! [`BackupOutcome::Deduplicated`] tells the caller to point this
//! file's record at the existing copy. The comparison is exact
//! full-digest equality on the canonical lowercase spelling: both
//! sides hash with the same core primitive
//! (`Sha256Hex`, `eunomia_core::digest`), so equal
//! strings mean equal content; an uppercase, truncated or otherwise
//! non-canonical value simply compares unequal and produces a fresh
//! copy. Whether the existing copy is still on disk is the store's
//! record question, not this module's.
//!
//! # Folders
//!
//! The `backups` root and the project's folder are created as needed
//! (BKP-001/002: backups ARE in the data directory — a project's
//! first backup must not fail for a missing folder). The data
//! directory itself must exist (app startup owns it): its absence is
//! [`BackupError::FolderCreateFailed`], not silently repaired. The
//! root is born `0700` on Unix — created in one step with that mode
//! (SEC-007), so no window ever exists in which a permissive root is
//! on disk; an existing root keeps its rights — the module does not
//! fight the owner's choices after the first creation. The leaf copy's
//! own mode is the platform default and deliberately unpinned: the
//! BKP specs pin no leaf rights, and traversal past the `0700` root is
//! impossible for anyone but the owner regardless.
//!
//! # Crash debris and durability posture
//!
//! The copy is written straight to its final §5.5 name (`create_new`):
//! the module's cleanup runs while the process lives, so a kill or
//! power loss mid-copy can leave a partial file under a final backup
//! name. That debris is INERT — no record was inserted for it (the
//! record follows a verified copy), so nothing references it — and it
//! is never swept: the owner's D-190 ruling is report, never delete.
//! The read-only orphan report (`src-tauri/src/backup_orphans.rs`)
//! counts unreferenced `.bak` files once at the end of every
//! successful `Db::open`, and the user
//! removes them by hand — a no-row copy may be the only surviving
//! evidence of a file, exactly the abort window D-091 records.
//! Durability: the copy's bytes are `sync_all`-ed before
//! the check, but the project folder's directory entry is not fsynced
//! (§9.5 pins a directory fsync for the write phase's rename only, and
//! the platform APIs for opening a directory are not portable through
//! std). A crash in the window between copy and record insert can
//! therefore lose the entry — an unreferenced/missing-copy situation
//! the store's restore path already models (§10's `missing` status).
//! The risk is accepted here and recorded in DECISIONS.md D-091.
//!
//! # Races are honest (TOCTOU)
//!
//! The source is a live file; the operation pretends no snapshot
//! atomicity it does not have. Ordering: hash the source, then copy
//! from the SAME held handle, then re-hash the copy — so a source
//! whose CONTENT changes mid-flight (the underlying inode's bytes
//! growing or being rewritten while the passes read) surfaces as a
//! verification mismatch (the copy simply is not the snapshot's
//! bytes), and the corrupt copy is removed. A source changing size
//! mid-hash likewise fails the check against the metadata size taken
//! at open. The one window no post-hoc check can close is a
//! same-size mutation of the source DURING the hash read itself: the
//! snapshot is then internally consistent but may never have been
//! the file's content; the pipeline bounds this (phase 2 backs up
//! files phase 1 just read, and the written target is verified
//! separately in §9.5), and the check's threat model is silent copy
//! corruption, not adversarial concurrent mutation.
//! The source file is never modified by this module. The source is
//! opened ONCE and the handle is held across the whole operation
//! (T-621/D-611, the audit part-2 P3-8): the hashing pass reads the
//! open handle, the copy pass reads a `try_clone` of the same
//! handle — the hashed inode and the copied inode are the same inode
//! by construction. An entry or a parent component substituted at
//! the source's path BETWEEN the passes therefore lands the
//! snapshot's bytes in the copy (D-364's post-anchor precedent — "a
//! root swapped after staging lands in the moved verified
//! directory" — the read side's twin): the substitution can neither
//! block the copy nor redirect it, and the ok-record's copy holds
//! the bytes the digest describes. The entry-kind gate
//! (T-589/D-532, [`gate_regular_source`]) probes WITHOUT following
//! a final link before THE one open, so a special file sitting at
//! the source path is refused before any read can block. Two
//! windows stay open and are stated, not papered over (D-084's
//! honest-races posture): the gate's own [stat, open] window — the
//! same shape phase 1's read carries — and the pipeline's
//! phase-1→2 handoff, the [resolution, this open] window: a parent
//! swapped BEFORE the backup's open is followed by the one open
//! (both passes, one inode, read the substituted tree), which is
//! the D-611 residual — closing it wants the D-364 no-follow parent
//! walk shared with the write side, a follow-up card of its own.

use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use eunomia_core::backup_name::{
    BACKUPS_LAYOUT_ROOT, BackupNameError, BackupTime, backup_os_path, backup_relative_path,
};
use eunomia_core::project::{BaseName, ProjectId, Scheme};

#[cfg(any(test, feature = "fault-injection"))]
use crate::fault_injection;
#[cfg(unix)]
use crate::perms::OwnerOnlyMode;
use crate::{digest_reader, not_found_is_converged, os_code_of};

/// The read/write chunk of the streaming copy loop: 64 KiB, large
/// enough to keep syscall counts low for library-sized files, small
/// enough that the fixed stack buffer stays modest. No whole file is
/// ever loaded into memory: the copy moves exactly one chunk at a
/// time. (The digest loops stream through the crate's shared
/// [`crate::digest_reader`] and its own chunk constant — D-552
/// reading 2.)
const COPY_CHUNK_BYTES: usize = 64 * 1024;

/// What [`backup_target_file`] decided for one target file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BackupOutcome {
    /// The source's digest equals the caller-supplied digest of the
    /// file's last backup (BKP-010): no copy was created — not even
    /// the folders — and the caller's record references the existing
    /// copy it took the digest from.
    Deduplicated {
        /// The source file's size in bytes.
        size: u64,
        /// The source file's full SHA-256, 64 lowercase hex characters.
        sha256_hex: String,
    },
    /// A new copy exists under `backups/<project_id>__<slug>/` and
    /// passed the BKP-010 check (size + SHA-256 against the source
    /// snapshot): it counts as created.
    Created(BackupCopy),
}

/// The verified facts of one created backup copy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BackupCopy {
    /// The §5.5 layout path of the copy, relative to the data
    /// directory, spelled by the core builders
    /// (`backups/<project_id>__<slug>/<file>.<UTC>.<hash8>.bak`,
    /// `/` separators — the spec string, not an OS path).
    pub relative_path: String,
    /// The copy's path on disk — the §5.5 layout joined under the
    /// data directory that was handed in, component by component, so
    /// it is the OS's own spelling (native separators on every
    /// platform; never the layout string's `/` form on Windows). The
    /// sync journal's `Details::File` carries this path verbatim
    /// (D-119/D-223: "the copy's on-disk path").
    pub path: PathBuf,
    /// The copy's size in bytes — equal to the source's size at
    /// snapshot time (that equality is the check that passed).
    pub size: u64,
    /// The copy's SHA-256 as the full 64-character lowercase hex
    /// digest — equal to the source's digest at snapshot time. The
    /// `hash8` in the name is its first 8 characters (D-080: the
    /// callers get the full digest; the name only truncates).
    pub sha256_hex: String,
}

/// Verifies a backup copy against the expected snapshot facts
/// (BKP-010): the copy's size must equal `expected_size` and its
/// SHA-256 must equal `expected_sha256_hex` — the size and digest
/// [`backup_target_file`] took from the source before copying (and
/// which [`BackupCopy`] carries back).
///
/// **Destructive by contract**: on a mismatch — size, digest, or a
/// copy that cannot be read at all — the file at `copy_path` is
/// REMOVED (a file under a backup name must not linger unverified;
/// see the module docs) and [`BackupError::VerifyFailed`] is returned
/// carrying what was actually measured and whether the removal itself
/// failed. This function is for freshly written backup copies whose
/// removal on failure is wanted; never hand it a path whose bytes
/// must survive a failed comparison. On success the copy stays,
/// untouched.
///
/// # Errors
///
/// [`BackupError::VerifyFailed`] for every check outcome that is not
/// an exact match; it never returns another variant (I/O trouble on
/// the copy is part of the failure data, not a separate error).
///
/// Crate-private (T-609): the check's one production caller is
/// `backup_target_file`'s verification step; the export cannot use
/// this entry by contract (it removes the copy on mismatch) — it
/// uses the public non-destructive [`check_copy_matches`] instead
/// (T-650, D-621), and the in-crate suite drives this entry
/// directly.
pub(crate) fn verify_backup_copy(
    copy_path: &Path,
    expected_size: u64,
    expected_sha256_hex: &str,
) -> Result<(), BackupError> {
    let outcome = check_copy_matches(copy_path, expected_size, expected_sha256_hex);
    if outcome.is_ok() {
        return Ok(());
    }
    // The corrupt bytes must not linger under a name that asserts
    // verified content; a vanished copy (raced away) is already
    // converged. `remove_copy` reports a refused removal so the
    // caller's discarded-copies sweep can retry it (BKP-005).
    let cleanup = remove_copy(copy_path);
    Err(BackupError::VerifyFailed(VerifyFailed {
        path: copy_path.to_owned(),
        expected_size,
        expected_sha256_hex: expected_sha256_hex.to_owned(),
        mismatch: outcome.expect_err("the failure branch is taken only on an error"),
        cleanup,
    }))
}

/// The inputs of one backup operation: the resolved source file, the
/// data directory the §5.5 layout joins under, the project/target
/// identity the builders shape into the name (SEC-006), the injected
/// run time (D-061's posture), and the caller's store lookup of the
/// file's last backup digest (BKP-010's dedup input). Grouped in one
/// struct rather than an eight-argument call: the fields are one
/// operation's vocabulary, and no two of them are guessable from a
/// bare position.
pub struct BackupTarget<'a> {
    /// The resolved target file to copy (§9.4 phase 1 step 2 resolves
    /// symlinks before phase 2; this module opens what it is given
    /// and never modifies it).
    pub source: &'a Path,
    /// The app data directory — the layout's `backups/…` prefix is
    /// joined under it.
    pub data_dir: &'a Path,
    /// The project's typed id; the builders gate it against the
    /// path-safe charset.
    pub project_id: &'a ProjectId,
    /// The project's raw name; the builders clean it into the slug,
    /// so a hostile name cannot reach a path component.
    pub project_name: &'a str,
    /// The write scheme of the target (picks the enum file name).
    pub scheme: Scheme,
    /// The target's base name (the other half of the enum file name).
    pub base_name: BaseName,
    /// The run's instant as UTC civil fields (time is a parameter,
    /// never a clock).
    pub time: BackupTime,
    /// The full 64-character lowercase-hex SHA-256 of the file's LAST
    /// backup, exactly as the caller's store recorded it (`None` when
    /// the file has no backup yet).
    pub last_backup_sha256_hex: Option<&'a str>,
}

/// Creates a backup copy of [`BackupTarget::source`] for one project
/// target, per the module docs: snapshot the source (size + SHA-256),
/// return [`BackupOutcome::Deduplicated`] when the digest equals
/// `last_backup_sha256_hex` (the caller's store lookup of the file's
/// last backup — [`None`] when there is none yet), otherwise copy into
/// `<data_dir>/backups/<project_id>__<slug>/…` under the name the
/// core builders spell for the target's identity, time and digest,
/// and verify the copy before counting it as created.
///
/// A hostile project ID fails the call with
/// [`BackupError::NameFailed`] before any path exists (SEC-006); a
/// hostile project NAME is cleaned into the slug by the builders.
///
/// # Errors
///
/// - [`BackupError::NameFailed`]: the builders refused an input (the
///   project-ID gate or the digest shape), or the layout→OS join
///   refused the built layout's pieces (D-349's gate — unreachable
///   for a builder output, a belt under the builders) — nothing was
///   created.
/// - [`BackupError::FolderCreateFailed`]: the `backups` root or the
///   project folder could not be created (a missing data directory
///   included).
/// - [`BackupError::SourceFailed`]: the source could not be opened,
///   statted, cloned or repositioned, or read to the end for its
///   snapshot; no copy was created (a read failure INSIDE the copy
///   loop is [`BackupError::CopyFailed`], its own class).
/// - [`BackupError::SourceNotFile`]: the source entry is not a
///   regular file (a FIFO, device node, or a symlink — T-589/D-532's
///   gate, refused before the open so a blocking or endless read
///   cannot start); nothing was created.
/// - [`BackupError::CopyFailed`]: the copy could not be created
///   (an existing destination is never overwritten), written, or
///   synced; the partial bytes were removed unless even the removal
///   failed (the `cleanup` field of this variant carries the removal
///   error).
/// - [`BackupError::VerifyFailed`]: the copy was written but failed
///   the size/digest check and was removed.
pub fn backup_target_file(target: &BackupTarget<'_>) -> Result<BackupOutcome, BackupError> {
    let BackupTarget {
        source,
        data_dir,
        project_id,
        project_name,
        scheme,
        base_name,
        time,
        last_backup_sha256_hex,
    } = target;

    // Pass 1: the snapshot. The size comes from the open file's own
    // metadata; the digest streams through core's incremental
    // SHA-256. The OPEN HANDLE rides back with the facts
    // (T-621/D-611): it is the one handle the whole operation reads
    // — held across the dedup decision, the name/folder building and
    // the copy pass, which reads a `try_clone` of it (rule 7's
    // region: the anchor spans every phase it protects).
    let (source_file, size, sha256_hex) = hash_source(source)?;

    // The P3-8 window, parked for the fault-injection tests: the
    // snapshot is settled and the handle is held; the copy has not
    // started. A test's armed hook runs here and substitutes the
    // source entry under the same path — the copy pass must ride
    // the held handle, not the substituted path.
    #[cfg(any(test, feature = "fault-injection"))]
    fault_injection::run_backup_source_hook_if_armed();

    // Dedup (BKP-010): exact full-digest equality against the caller's
    // last-known copy digest. No folder, no copy, no name.
    if *last_backup_sha256_hex == Some(sha256_hex.as_str()) {
        return Ok(BackupOutcome::Deduplicated { size, sha256_hex });
    }

    // The name: only the builders (SEC-006). Nothing exists on disk
    // until they have accepted every input.
    let relative_path = backup_relative_path(
        project_id,
        project_name,
        *scheme,
        *base_name,
        *time,
        &sha256_hex,
    )
    .map_err(|source| BackupError::NameFailed { source })?;
    // The copy's on-disk path: the §5.5 layout joined under the data
    // directory through the shared helper — component by component,
    // the OS's own spelling on every platform (the helper's docs
    // carry the contract and the history: CI run 46046771869's
    // Windows leg failed on the one-shot string join this call
    // replaced; D-236 ruled the OS's spelling). This path is what
    // the journal's `Details::File` carries as "the copy's on-disk
    // path" (D-119/D-223), and the builders guarantee every
    // component of the layout is a single path-safe name (the ID
    // gate, the slug's `[a-z0-9-]`, the enum file name), so the
    // helper's own gate (D-349: the parent/root/prefix/separator
    // refusal) is a belt under the builders here — mapped to the
    // same `NameFailed` class the builders' own refusal takes, never
    // a path that could leave the data directory.
    let copy_path = backup_os_path(data_dir, &relative_path)
        .map_err(|source| BackupError::NameFailed { source })?;
    ensure_backup_folders(data_dir, &copy_path)?;

    // Pass 2: the copy — fresh file, settled bytes; a partial write
    // removes itself. The reader is the SAME handle the snapshot
    // hashed: `copy_file` takes the held handle (and the source
    // path, for the error facts), never the path for reading.
    copy_file(&source_file, source, &copy_path)?;

    // Pass 3: the check (BKP-010). A failed check removes the copy
    // inside `verify_backup_copy`.
    verify_backup_copy(&copy_path, size, &sha256_hex)?;

    Ok(BackupOutcome::Created(BackupCopy {
        relative_path,
        path: copy_path,
        size,
        sha256_hex,
    }))
}

/// The entry-kind gate before the source's ONE open (T-589/D-532;
/// since T-621/D-611 it is the only one — the copy pass reads a
/// clone of the opened handle and consults no path): the source is
/// probed WITHOUT following a final link first — a FIFO, socket,
/// device node or a symlink refuses as
/// [`BackupError::SourceNotFile`] BEFORE the open (an open-for-read
/// on an empty FIFO blocks, the D-131 host-verified fact; a device
/// node can stream without end). The gate is a belt under the
/// pipeline's own refusal — phase 1 refuses non-regular targets
/// before phase 2 opens them — in the D-349 posture: reachable only
/// through a mid-run swap, honest when it is.
fn gate_regular_source(source: &Path) -> Result<(), BackupError> {
    match fs::symlink_metadata(source) {
        // A regular file: the open is the truth (its own refusal
        // maps to SourceFailed).
        Ok(metadata) if metadata.is_file() => Ok(()),
        // Not a regular file, or a symlink (the resolved contract
        // says the source is the real file, never a link spelling):
        // refuse before any open can block.
        Ok(_) => Err(BackupError::SourceNotFile {
            path: source.to_owned(),
        }),
        // The probe itself failed: the open would fail the same way —
        // SourceFailed keeps the shape (and the missing-source pin).
        Err(err) => Err(BackupError::SourceFailed {
            path: source.to_owned(),
            source: err,
        }),
    }
}

/// Snapshots `source` for the backup: the size taken from the open
/// file's metadata, the full lowercase-hex digest of the bytes
/// actually read, and — the point of the return shape (T-621/D-611,
/// the audit part-2 P3-8) — the OPEN HANDLE itself. The source
/// passes the entry-kind gate (see [`gate_regular_source`]) before
/// the ONE open; the handle rides back so the copy pass reads the
/// same inode the digest describes (a `try_clone` of it, never a
/// second pathname open). The pass repositions to the start
/// explicitly before it reads: by std's `try_clone` contract the
/// clone shares the underlying handle's offset, and the
/// hash-then-copy sequence must read the same bytes twice
/// deliberately.
fn hash_source(source: &Path) -> Result<(File, u64, String), BackupError> {
    gate_regular_source(source)?;
    let mut file = File::open(source).map_err(|err| BackupError::SourceFailed {
        path: source.to_owned(),
        source: err,
    })?;
    // The deliberate reposition: a fresh open starts at 0, and the
    // seek pins that contract here — the pass reads from the start
    // whatever preceded it.
    file.seek(SeekFrom::Start(0))
        .map_err(|err| BackupError::SourceFailed {
            path: source.to_owned(),
            source: err,
        })?;
    let expected_size = file
        .metadata()
        .map_err(|err| BackupError::SourceFailed {
            path: source.to_owned(),
            source: err,
        })?
        .len();
    let sha256_hex = digest_reader(&mut file).map_err(|err| BackupError::SourceFailed {
        path: source.to_owned(),
        source: err,
    })?;
    Ok((file, expected_size, sha256_hex))
}

/// Copies the source into `copy_path` in one streaming pass and
/// syncs the copy to disk. The reader is a `try_clone` of the handle
/// the snapshot pass hashed (T-621/D-611, the audit part-2 P3-8):
/// the same inode, never a second pathname open — an entry or a
/// parent component substituted at the source's path between the
/// passes can neither block this pass nor redirect it. The clone
/// shares the underlying handle's file offset (std's `try_clone`
/// contract: reads and seeks affect both instances simultaneously),
/// so the pass repositions to the start before it reads — the
/// hash-then-copy sequence reads the same bytes twice deliberately.
/// The destination is created with `create_new`: an existing file is
/// never clobbered. On any write-path error the partial copy is
/// removed (a refused removal is reported in the error's `cleanup`).
fn copy_file(source_handle: &File, source: &Path, copy_path: &Path) -> Result<(), BackupError> {
    // A refused clone or reposition is a source-side failure before
    // anything exists on the destination side: nothing to clean up,
    // so the error carries no cleanup.
    let mut reader = source_handle
        .try_clone()
        .map_err(|err| BackupError::SourceFailed {
            path: source.to_owned(),
            source: err,
        })?;
    // The deliberate reposition: the hash pass left the shared
    // offset at EOF, and this pass reads the same bytes from the
    // start.
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|err| BackupError::SourceFailed {
            path: source.to_owned(),
            source: err,
        })?;
    // Open failure leaves nothing behind: cleanup is None. The most
    // realistic failure here is AlreadyExists — a same-millisecond
    // name collision — and the existing file is someone's real copy.
    let mut writer = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(copy_path)
        .map_err(|err| BackupError::CopyFailed {
            path: copy_path.to_owned(),
            source: err,
            cleanup: None,
        })?;

    let mut chunk = [0u8; COPY_CHUNK_BYTES];
    // The fault-injection point for spec 15.1's "failure of the
    // N-th backup" row (T-F1's fs-level half; the run-level sweep is
    // the pipeline's): an armed plan refuses the write path of the
    // N-th copy — once per copy, at the pass's start, after the
    // destination exists, so the partial-copy removal and the
    // `CopyFailed` classification below run for real.
    #[cfg(any(test, feature = "fault-injection"))]
    let injected = fault_injection::inject_backup_copy_failure();
    #[cfg(not(any(test, feature = "fault-injection")))]
    let injected: Option<io::Error> = None;
    let write_outcome = match injected {
        Some(source) => Err(source),
        None => loop {
            let read = match reader.read(&mut chunk) {
                Ok(read) => read,
                Err(source) => break Err(source),
            };
            if read == 0 {
                break match writer.sync_all() {
                    Ok(()) => Ok(()),
                    Err(source) => Err(source),
                };
            }
            if let Err(source) = writer.write_all(&chunk[..read]) {
                break Err(source);
            }
        },
    };
    // Close the writer BEFORE removing: on Windows an open handle to
    // the copy would make its removal fail with a sharing violation.
    // (The reader is the source's clone — a handle to a different
    // file — dropped here for hygiene, not necessity.)
    drop(writer);
    drop(reader);

    if let Err(source) = write_outcome {
        let cleanup = remove_copy(copy_path);
        return Err(BackupError::CopyFailed {
            path: copy_path.to_owned(),
            source,
            cleanup,
        });
    }
    Ok(())
}

/// The BKP-010 check over the copy, NON-DESTRUCTIVE (T-650, D-621):
/// size first, then the digest of the copy's bytes, each compared
/// with the expected snapshot. The digest is not computed for a
/// size mismatch — the size check alone has already failed.
///
/// **Non-destructive by contract**: this function only probes,
/// opens, measures and hashes — it never removes or modifies
/// anything, on success or on any mismatch, and its error carries
/// no cleanup outcome because no removal exists to report. The
/// destructive twin is [`verify_backup_copy`] (crate-private): the
/// same check plus removal-on-failure, for freshly written backup
/// copies. Hand paths whose bytes must survive a failed comparison
/// (the export's stored copy, a future restore's source) to THIS
/// entry.
///
/// The entry-kind gate runs before the open (`symlink_metadata`,
/// regular-file only — the `hash_source` gate's shape): a FIFO,
/// device node or symlink PRESENT AT THE PROBE is
/// [`VerifyMismatch::Unreadable`] with an `InvalidInput` source,
/// refused before any open can block (the D-131 host-verified
/// fact). The probe-then-open shape keeps the honest race every
/// gate in this crate carries (round-1 review P3-1): an entry
/// swapped between the probe and the open is followed by the
/// open — closing that window wants `O_NONBLOCK` + an `fstat`
/// re-check on the handle, which is not this seam's contract.
///
/// # Errors
///
/// [`VerifyMismatch::Size`] / [`VerifyMismatch::Digest`] for a
/// measured copy that is not the expected bytes;
/// [`VerifyMismatch::Unreadable`] when the copy cannot be probed,
/// is not a regular file, or cannot be read to the end.
pub fn check_copy_matches(
    copy_path: &Path,
    expected_size: u64,
    expected_sha256_hex: &str,
) -> Result<(), VerifyMismatch> {
    // The entry-kind gate (see the docs): a non-regular entry is
    // refused before the open can block on it. A failed probe (a
    // vanished copy) is Unreadable with the OS fact — the same
    // class the open's own failure took before the gate existed.
    match fs::symlink_metadata(copy_path) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => {
            return Err(VerifyMismatch::Unreadable {
                source: io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "the backup copy is not a regular file",
                ),
            });
        }
        Err(source) => return Err(VerifyMismatch::Unreadable { source }),
    }
    let mut copy = File::open(copy_path).map_err(|source| VerifyMismatch::Unreadable { source })?;
    let actual_size = copy
        .metadata()
        .map_err(|source| VerifyMismatch::Unreadable { source })?
        .len();
    if actual_size != expected_size {
        return Err(VerifyMismatch::Size { actual_size });
    }
    let actual_sha256_hex =
        digest_reader(&mut copy).map_err(|source| VerifyMismatch::Unreadable { source })?;
    if actual_sha256_hex != expected_sha256_hex {
        return Err(VerifyMismatch::Digest {
            actual_size,
            actual_sha256_hex,
        });
    }
    Ok(())
}

/// Creates the `backups` root (if missing) and the copy's project
/// folder (if missing). The root gets SEC-007's `0700` on Unix when
/// this call creates it; an existing root keeps its rights. The data
/// directory itself must exist — its absence is this typed failure,
/// not silently repaired: the app startup owns that folder, and a
/// backup silently landing somewhere new would hide the loss.
fn ensure_backup_folders(data_dir: &Path, copy_path: &Path) -> Result<(), BackupError> {
    let Some(project_folder) = copy_path.parent() else {
        // Unreachable: `copy_path` is the data directory joined with
        // the builders' `backups/<dir>/<file>` layout, which always
        // has a parent. Handled honestly rather than unwrapped.
        return Err(BackupError::FolderCreateFailed {
            path: copy_path.to_owned(),
            source: io::Error::new(
                io::ErrorKind::InvalidInput,
                "the backup path has no parent folder",
            ),
        });
    };
    create_backups_root(&data_dir.join(BACKUPS_LAYOUT_ROOT))?;
    fs::create_dir_all(project_folder).map_err(|source| BackupError::FolderCreateFailed {
        path: project_folder.to_owned(),
        source,
    })?;
    Ok(())
}

/// Creates the `backups` root in ONE step with SEC-007's `0700` (Unix,
/// the mode value taken from [`OwnerOnlyMode::Directory`] so the raw
/// bits live only in `perms` — DECISIONS.md D-540): the folder is born
/// private, so no window exists in which a permissive root is on disk,
/// and there is no chmod to fail after creation. The OS still applies
/// the umask to the requested mode, but a umask can only REMOVE bits,
/// and `0700` has no group/other bits to remove. An existing root keeps
/// its rights — the module does not fight the owner's choices after the
/// first creation.
#[cfg(unix)]
fn create_backups_root(backups_root: &Path) -> Result<(), BackupError> {
    use std::os::unix::fs::DirBuilderExt;

    fs::DirBuilder::new()
        .mode(OwnerOnlyMode::Directory.raw_mode())
        .create(backups_root)
        .or_else(|source| {
            if source.kind() == io::ErrorKind::AlreadyExists {
                Ok(())
            } else {
                Err(BackupError::FolderCreateFailed {
                    path: backups_root.to_owned(),
                    source,
                })
            }
        })
}

/// Windows variant: rights are inherited from the user profile
/// (SEC-007), so there is nothing to set; the root is created with the
/// platform default or accepted as existing.
#[cfg(not(unix))]
fn create_backups_root(backups_root: &Path) -> Result<(), BackupError> {
    match fs::create_dir(backups_root) {
        Ok(()) => Ok(()),
        Err(source) if source.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(source) => Err(BackupError::FolderCreateFailed {
            path: backups_root.to_owned(),
            source,
        }),
    }
}

/// Removes a failed copy. A copy that raced away (NotFound) is
/// converged, not a failure; a refused removal is returned so the
/// caller can retry (the run-level discarded sweep, BKP-005). The
/// classification is the crate's shared
/// [`not_found_is_converged`](crate::not_found_is_converged).
fn remove_copy(copy_path: &Path) -> Option<io::Error> {
    not_found_is_converged(fs::remove_file(copy_path))
}

/// What the BKP-010 check actually saw in the copy, when the copy did
/// not match the expected snapshot.
#[derive(Debug)]
pub enum VerifyMismatch {
    /// The copy's size differs from the snapshot's size (a truncated
    /// or grown copy); the digest was not computed.
    Size {
        /// The copy's size in bytes.
        actual_size: u64,
    },
    /// The copy's size matched but its bytes hash differently —
    /// substituted or corrupted content (the card's damaged-copy
    /// case).
    Digest {
        /// The copy's size in bytes.
        actual_size: u64,
        /// The digest of the copy's bytes, 64 lowercase hex characters.
        actual_sha256_hex: String,
    },
    /// The copy could not be opened, statted or read to the end for
    /// the check at all.
    Unreadable {
        /// The OS failure, carrying the raw error code.
        source: io::Error,
    },
}

impl VerifyMismatch {
    /// The I/O error behind the mismatch, when there is one.
    fn io_error(&self) -> Option<&io::Error> {
        match self {
            VerifyMismatch::Size { .. } | VerifyMismatch::Digest { .. } => None,
            VerifyMismatch::Unreadable { source } => Some(source),
        }
    }
}

/// The failure data of a verification that did not match (BKP-010):
/// the expected snapshot, what the copy actually showed, and whether
/// the corrupt copy was successfully removed.
#[derive(Debug)]
pub struct VerifyFailed {
    /// The copy's path (for the BKP-005 message's backups-folder and
    /// file facts).
    pub path: PathBuf,
    /// The expected size: the source's size at snapshot time.
    pub expected_size: u64,
    /// The expected digest: the source's SHA-256 at snapshot time, 64
    /// lowercase hex characters.
    pub expected_sha256_hex: String,
    /// What the copy actually showed.
    pub mismatch: VerifyMismatch,
    /// `None` when the corrupt copy was removed (or had already
    /// raced away); `Some` with the OS error when it could NOT be
    /// removed and the corrupt bytes are still on disk — the run's
    /// discarded-copies sweep (BKP-005) retries it.
    pub cleanup: Option<io::Error>,
}

/// Why a backup operation failed (typed, hand-rolled per the crate's
/// error posture, D-017/D-084: no error-crate dependency; the §10
/// `E_BACKUP_FAILED` mapping happens in the command layer from these
/// facts).
#[derive(Debug)]
pub enum BackupError {
    /// The core builders refused a backup-name input (the project-ID
    /// gate or the digest shape) — the path was never built (SEC-006:
    /// a path that would not be safe is not created).
    NameFailed {
        /// The builders' typed refusal — class-only (D-358): it
        /// carries no offending value, and neither does this arm's
        /// `Display`.
        source: BackupNameError,
    },
    /// The `backups` root or the copy's project folder could not be
    /// created (a missing data directory included — the app startup
    /// owns that folder).
    FolderCreateFailed {
        /// The folder that could not be created.
        path: PathBuf,
        /// The OS failure, carrying the raw error code.
        source: io::Error,
    },
    /// The source file could not be opened, statted, cloned,
    /// repositioned, or read to the end for its snapshot (the
    /// snapshot's open, metadata and digest; the copy pass's handle
    /// clone and reposition — T-621/D-611; a read failure inside the
    /// copy loop is `CopyFailed`, its own class). No copy was
    /// created.
    SourceFailed {
        /// The source file's path.
        path: PathBuf,
        /// The OS failure, carrying the raw error code.
        source: io::Error,
    },
    /// The backup source is not a regular file — a FIFO, socket or
    /// device node (or a symlink: the resolved contract says the
    /// source is the real file), refused BEFORE the open so a
    /// blocking or endless read cannot start (T-589/D-532). Nothing
    /// was created; no OS call failed, so no io error rides.
    SourceNotFile {
        /// The refused source path.
        path: PathBuf,
    },
    /// The copy could not be created (an existing destination is
    /// never overwritten — a same-millisecond name collision is this
    /// error, not a clobber), written, or synced to disk. The partial
    /// bytes were removed; `cleanup` carries the removal error when
    /// even that failed.
    CopyFailed {
        /// The copy's path.
        path: PathBuf,
        /// The OS failure, carrying the raw error code.
        source: io::Error,
        /// The partial-copy removal outcome: `None` = removed (or
        /// nothing existed yet), `Some` = still on disk.
        cleanup: Option<io::Error>,
    },
    /// The copy was written but failed the size/SHA-256 check against
    /// the source snapshot, and was removed.
    VerifyFailed(VerifyFailed),
}

impl BackupError {
    /// The I/O error behind the failure, for the caller's log line
    /// (`ErrorDetails::from_io_error` in the app layer consumes the
    /// same shape as `paths`/`temp_files` errors).
    pub fn io_error(&self) -> Option<&io::Error> {
        match self {
            BackupError::NameFailed { .. } | BackupError::SourceNotFile { .. } => None,
            BackupError::FolderCreateFailed { source, .. }
            | BackupError::SourceFailed { source, .. }
            | BackupError::CopyFailed { source, .. } => Some(source),
            BackupError::VerifyFailed(failed) => failed.mismatch.io_error(),
        }
    }

    /// The raw OS error code, the §10 log fact behind
    /// `E_BACKUP_FAILED`'s "OS code or error type" (see `os_code_of`).
    pub fn os_code(&self) -> Option<i32> {
        os_code_of(self.io_error())
    }
}

impl fmt::Display for BackupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BackupError::NameFailed { source } => {
                write!(f, "the backup name was refused: {source}")
            }
            BackupError::FolderCreateFailed { path, source } => {
                write!(
                    f,
                    "cannot create the backup folder {}: {source}",
                    path.display()
                )
            }
            BackupError::SourceFailed { path, source } => {
                write!(
                    f,
                    "cannot read the source file {}: {source}",
                    path.display()
                )
            }
            BackupError::SourceNotFile { path } => {
                write!(
                    f,
                    "the backup source {} is not a regular file",
                    path.display()
                )
            }
            BackupError::CopyFailed {
                path,
                source,
                cleanup,
            } => {
                write!(
                    f,
                    "cannot write the backup copy {}: {source}",
                    path.display()
                )?;
                if let Some(cleanup) = cleanup {
                    write!(f, "; the partial copy could not be removed: {cleanup}")?;
                }
                Ok(())
            }
            BackupError::VerifyFailed(failed) => {
                write!(
                    f,
                    "the backup copy {} failed the check",
                    failed.path.display()
                )?;
                match &failed.mismatch {
                    VerifyMismatch::Size { actual_size } => write!(
                        f,
                        ": {} bytes expected, {actual_size} found",
                        failed.expected_size
                    )?,
                    VerifyMismatch::Digest {
                        actual_sha256_hex, ..
                    } => write!(
                        f,
                        ": sha256 {} expected, {actual_sha256_hex} found",
                        failed.expected_sha256_hex
                    )?,
                    VerifyMismatch::Unreadable { source } => {
                        write!(f, ": the copy could not be read: {source}")?
                    }
                }
                if let Some(cleanup) = &failed.cleanup {
                    write!(f, "; the corrupt copy could not be removed: {cleanup}")?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for BackupError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            BackupError::NameFailed { source } => Some(source),
            BackupError::FolderCreateFailed { source, .. }
            | BackupError::SourceFailed { source, .. }
            | BackupError::CopyFailed { source, .. } => Some(source),
            BackupError::SourceNotFile { .. } => None,
            BackupError::VerifyFailed(failed) => failed
                .mismatch
                .io_error()
                .map(|source| source as &(dyn std::error::Error + 'static)),
        }
    }
}

#[cfg(test)]
mod tests {
    //! # Testing plan
    //!
    //! (Moved from the module-level docs by the T-620 split, so the
    //! plan sits next to the tests it describes.)
    //!
    //! Colocated tests over real temporary directories: the happy path
    //! against independently computed SHA-256 oracles (FIPS 180-2
    //! vectors), the exact builder spelling of the created name, the
    //! dedup acceptance (same digest → no copy, no folders; different →
    //! a copy), the substituted same-size corrupt copy and the truncated
    //! copy caught by the crate-private `verify_backup_copy` and removed, the
    //! public non-destructive `check_copy_matches` leaving mismatched bytes
    //! exactly as found (T-650/D-621), an untouched
    //! copy passing the check, the 8 MiB streaming case, the empty file,
    //! a missing source, folder creation including the SEC-007 mode, the
    //! never-overwrite collision, the hostile project id and hostile
    //! project name refused/contained, and the error contract (Display,
    //! source chain, OS codes). The N-th-copy failure point of spec 15.1
    //! (T-F1's fs-level half) is injected through the crate's
    //! `fault_injection` module (`cfg(test)` or the non-default
    //! `fault-injection` feature): the production removal and the
    //! `CopyFailed` classification run under it. The read-side
    //! anchor's substitution battery (T-621/D-611) plants its swaps
    //! through the one-shot `arm_backup_source_hook` fixture — the
    //! closure runs between the snapshot and the copy pass, on the
    //! operation's own thread — pinning that the copy lands the
    //! HASHED bytes and the substituted file is untouched (unix: the
    //! fixtures ride POSIX rename-while-open semantics; the healthy
    //! path, including the seek contract, is pinned on every
    //! platform by the battery above).

    #![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

    use std::error::Error as _;
    use std::path::Component;

    use tempfile::TempDir;

    use super::*;
    use eunomia_core::creation_marker::MarkerTime;

    /// A canonical UUIDv7-shaped project id (BKP-001's ids).
    fn fixture_id() -> ProjectId {
        ProjectId::new("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d".to_owned())
    }

    /// The injected run time (D-061: time is a parameter).
    fn fixture_time() -> BackupTime {
        BackupTime {
            time: MarkerTime {
                year: 2026,
                month: 11,
                day: 19,
                hour: 10,
                minute: 30,
                second: 0,
            },
            millisecond: 123,
        }
    }

    /// The FIPS 180-2 vector for "abc" — the independent oracle for
    /// the fixture content (re-checked with Python's hashlib).
    const ABC_DIGEST: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    /// The FIPS 180-2 vector for the empty input.
    const EMPTY_DIGEST: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    /// The source file name in the fixture project folder: arbitrary
    /// on purpose — the backup's name comes from the builders, not
    /// from the source's name (SEC-006).
    const SOURCE_NAME: &str = "AGENTS.md";

    /// Writes the fixture source file and returns its path.
    fn write_source(dir: &Path, content: &[u8]) -> PathBuf {
        let path = dir.join(SOURCE_NAME);
        fs::write(&path, content).expect("writing the fixture source must work");
        path
    }

    /// The one-call shape every test uses: scheme A, AGENTS.md, the
    /// fixture id/name/time.
    fn backup_call(
        source: &Path,
        data_dir: &Path,
        last_backup_sha256_hex: Option<&str>,
    ) -> Result<BackupOutcome, BackupError> {
        backup_target_file(&BackupTarget {
            source,
            data_dir,
            project_id: &fixture_id(),
            project_name: "My Project",
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            time: fixture_time(),
            last_backup_sha256_hex,
        })
    }

    /// The project's backup folder for the fixture id and name.
    fn fixture_backup_folder(data_dir: &Path) -> PathBuf {
        data_dir
            .join(BACKUPS_LAYOUT_ROOT)
            .join("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d__my-project")
    }

    /// The fixture's owner uid is this process's effective uid (the
    /// fixture was created by it): uid 0 means the tests run as root,
    /// where mode bits are not enforced — the precondition of a
    /// permission test cannot be set up. The caller skips loudly
    /// instead of passing vacuously (house precedent: `paths/test_util.rs`,
    /// `temp_files.rs`).
    #[cfg(unix)]
    fn running_as_root_is_untestable(path: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        fs::metadata(path)
            .expect("the fixture directory must be statable")
            .uid()
            == 0
    }

    /// The backup file name the builders must spell for the fixture
    /// inputs and the "abc" content (hash8 = the digest's first 8).
    fn expected_file_name(digest_prefix: &str) -> String {
        format!("AGENTS.md.20261119T103000123Z.{digest_prefix}.bak")
    }

    /// Every `.bak` entry in the fixture backup folder, sorted.
    fn backup_listing(data_dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(fixture_backup_folder(data_dir))
            .expect("the backup folder must exist")
            .map(|entry| {
                entry
                    .expect("reading a backup entry must work")
                    .file_name()
                    .to_str()
                    .expect("the backup names are ASCII")
                    .to_owned()
            })
            .collect();
        names.sort();
        names
    }

    // ---- the happy path ------------------------------------------------

    #[test]
    fn a_backup_copy_is_created_with_the_exact_builder_name_and_content() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, None).expect("the backup must be created");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };
        // The name: the builders' spelling with the injected time and
        // the digest's own hash8 — byte for byte.
        assert_eq!(
            copy.relative_path,
            format!(
                "backups/0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d__my-project/{}",
                expected_file_name(&ABC_DIGEST[..8])
            )
        );
        assert_eq!(
            copy.path,
            fixture_backup_folder(&data_dir).join(expected_file_name(&ABC_DIGEST[..8]))
        );
        // The facts: the source's size and its independently computed
        // digest (the FIPS "abc" vector — the module's own hashing
        // did not grade its own homework).
        assert_eq!(copy.size, 3);
        assert_eq!(copy.sha256_hex, ABC_DIGEST);
        // The copy's content is the source's content, byte for byte.
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            b"abc"
        );
        // The source is never modified.
        assert_eq!(
            fs::read(&source).expect("reading the source must work"),
            b"abc"
        );
        // Exactly one copy exists.
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])]
        );
    }

    // ---- the on-disk spelling (CI run 46046771869, Windows leg) ----

    /// The separator that is NOT this platform's native path
    /// separator: `/` on Windows, `\` elsewhere. A path the OS's
    /// own per-component joins spell never contains it.
    fn non_native_separator() -> char {
        if cfg!(windows) { '/' } else { '\\' }
    }

    #[test]
    fn a_created_copys_path_is_the_os_spelling_not_the_layout_string() {
        // `BackupCopy::path` is what the sync journal's `Details::File`
        // carries as "the copy's on-disk path" (D-119/D-223), and CI
        // run 46046771869 failed the Windows leg because it was built
        // by joining the §5.5 layout STRING (`backups/<dir>/<file>`,
        // `/` separators — the spec's spelling, "not an OS path" per
        // its own docs) under the data directory in ONE call: on
        // Windows `Path::join` pushes a `/`-separated string
        // verbatim, so the path came out `C:\…\backups/<dir>/<file>`
        // — it addresses the file (the e2e test read the copy back
        // through the natively-built expectation), but it is not the
        // OS's own spelling of it: the journal's STRING assert — the
        // one comparison spelling can hide from, since `Path`
        // equality compares components and accepts both separators
        // on Windows — failed on exactly the constructor's output.
        // The construction now pushes component
        // by component, so the path carries only the native
        // separator. Honest boundary: on Unix `/` IS the native
        // separator, so the old one-join form produced the same
        // bytes as the component pushes — this pin cannot go red
        // there for the old bug (the mixed spelling only exists
        // where the two separators differ); its teeth are the
        // Windows legs, and the calibration test below pins the
        // check itself against the CI failure's exact shape on
        // every platform.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, None).expect("the backup must be created");
        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };

        // The pin judges only what THIS module builds: the layout
        // under the data directory, `strip_prefix`-ed out of the
        // absolute path — the root's own spelling is the caller's
        // (a `TMP=C:/Temp`-style root on Windows or a `\`-bearing
        // `TMPDIR` on Unix is legitimate and must not red this pin).
        let built = copy
            .path
            .strip_prefix(&data_dir)
            .expect("the copy's path is the layout under the data dir");
        let text = built.to_str().expect("the fixture paths are UTF-8");
        assert!(
            !text.contains(non_native_separator()),
            "the copy's on-disk path must be the OS's own spelling (no \
             non-native separators): the journal's `Details::File` \
             carries it (D-119/D-223, CI run 46046771869); \
             got: {text}"
        );
    }

    #[test]
    fn the_native_separator_check_separates_the_two_spellings() {
        // The check the regression pin applies to `copy.path` must
        // REJECT the CI failure's mixed spelling and ACCEPT the
        // native spelling. The mixed literal is the exact shape CI
        // run 46046771869 reported on the Windows leg (a native
        // Windows data-directory prefix, then the §5.5 layout's
        // forward slashes); on Unix the real construction cannot
        // produce that form, so this pair of literals is what keeps
        // the check falsifiable on every platform.
        let mixed = "C:\\Users\\RUNNER~1\\Temp\\.tmpFFhqLl\\backups/\
                     01a21e38-0d6f-7cce-a3c0-3d1f2a4b5c6d__project-1/\
                     AGENTS.md.20261121T103000123Z.ba7816bf.bak";
        let native = if cfg!(windows) {
            "C:\\Users\\RUNNER~1\\Temp\\.tmpFFhqLl\\backups\\
             01a21e38-0d6f-7cce-a3c0-3d1f2a4b5c6d__project-1\\
             AGENTS.md.20261121T103000123Z.ba7816bf.bak"
        } else {
            "/home/user/.local/share/eunomiasync/backups/\
             01a21e38-0d6f-7cce-a3c0-3d1f2a4b5c6d__project-1/\
             AGENTS.md.20261121T103000123Z.ba7816bf.bak"
        };
        assert!(
            mixed.contains(non_native_separator()),
            "the CI failure's mixed spelling must trip the \
             non-native-separator check on this platform — the check \
             has lost its teeth"
        );
        assert!(
            !native.contains(non_native_separator()),
            "a natively-spelled path must pass the check — a \
             platform-correct path is being rejected"
        );
    }

    #[test]
    fn scheme_c_uses_the_project_md_target_name() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_target_file(&BackupTarget {
            source: &source,
            data_dir: &data_dir,
            project_id: &fixture_id(),
            project_name: "My Project",
            scheme: Scheme::C,
            base_name: BaseName::ClaudeMd,
            time: fixture_time(),
            last_backup_sha256_hex: None,
        })
        .expect("the backup must be created");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };
        assert!(
            copy.relative_path
                .ends_with("CLAUDE.project.md.20261119T103000123Z.ba7816bf.bak")
        );
    }

    #[test]
    fn an_empty_file_is_backed_up_with_the_empty_digest() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"");

        let outcome = backup_call(&source, &data_dir, None).expect("the backup must be created");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };
        assert_eq!(copy.size, 0);
        assert_eq!(copy.sha256_hex, EMPTY_DIGEST);
        assert!(copy.path.exists(), "the zero-byte copy must exist");
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            b""
        );
    }

    #[test]
    fn a_multimegabyte_file_streams_to_the_right_digest() {
        // 8 MiB of a deterministic 64-byte pattern: chunking is on the
        // duty here (the file spans many 64 KiB chunks), and the
        // expected digest is an independent Python-hashlib oracle
        // over the same pattern — an implementation that loaded the
        // file wrong, hashed the wrong range, or dropped chunks
        // cannot match it.
        let block: Vec<u8> = (0..64u8).collect();
        let repeats = 8 * 1024 * 1024 / 64;
        let content: Vec<u8> = block.repeat(repeats);
        let expected_digest = "bd24c5738c4417db37dd0c87ba50a2297835fde4f0a1bc35de38d9ef0064e9d4";

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, &content);

        let outcome = backup_call(&source, &data_dir, None).expect("the backup must be created");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };
        assert_eq!(copy.size, 8 * 1024 * 1024);
        assert_eq!(copy.sha256_hex, expected_digest);
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            content,
            "the copy must hold every byte of the 8 MiB"
        );
    }

    // ---- dedup (BKP-010) -------------------------------------------------

    #[test]
    fn an_identical_file_does_not_multiply_copies() {
        // The card's acceptance (b): the same content as the last
        // backup creates no second copy.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let first =
            backup_call(&source, &data_dir, None).expect("the first backup must be created");
        let BackupOutcome::Created(first_copy) = first else {
            panic!("the first backup must be Created, got: {first:?}");
        };
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])],
            "exactly one copy after the first backup"
        );

        let second = backup_call(&source, &data_dir, Some(&first_copy.sha256_hex))
            .expect("the dedup decision must not fail");

        assert_eq!(
            second,
            BackupOutcome::Deduplicated {
                size: 3,
                sha256_hex: ABC_DIGEST.to_owned(),
            },
            "the second call must dedup against the caller's last digest"
        );
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])],
            "the identical file must not create a second copy"
        );
    }

    #[test]
    fn a_dedup_decision_creates_no_folders() {
        // No copy, no layout: the dedup branch returns before any
        // path exists, so a project whose file is unchanged never
        // touches the backups tree at all.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, Some(ABC_DIGEST))
            .expect("the dedup decision must not fail");

        assert_eq!(
            outcome,
            BackupOutcome::Deduplicated {
                size: 3,
                sha256_hex: ABC_DIGEST.to_owned(),
            }
        );
        assert!(
            !data_dir.join(BACKUPS_LAYOUT_ROOT).exists(),
            "the backups tree must not be created for a dedup decision"
        );
    }

    #[test]
    fn a_different_last_hash_creates_a_fresh_copy() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        // A valid-shape digest that cannot equal the source's: the
        // comparison is exact full-digest equality.
        let other_digest = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

        let outcome = backup_call(&source, &data_dir, Some(other_digest))
            .expect("the backup must be created");

        assert!(
            matches!(outcome, BackupOutcome::Created(_)),
            "a different last digest must produce a fresh copy, got: {outcome:?}"
        );
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])],
            "exactly the new copy exists"
        );
    }

    #[test]
    fn a_last_hash_matching_only_the_hash8_prefix_still_creates_a_copy() {
        // The dedup comparison is FULL-digest equality (BKP-010: "the
        // SHA-256 of the source equals the SHA-256 of the last
        // backup"), not the name's 8-character short id: a last-hash
        // value sharing the hash8 PREFIX with the source's digest but
        // differing after it is a different digest and must produce a
        // fresh copy. An implementation comparing only the prefix —
        // the trap the name's hash8 invites — fails this test.
        let source_digest = ABC_DIGEST;
        let prefix_lookalike = format!("{}{}", &source_digest[..8], "0".repeat(56));
        assert_ne!(prefix_lookalike, source_digest);

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, Some(&prefix_lookalike))
            .expect("the backup must be created");

        assert!(
            matches!(outcome, BackupOutcome::Created(_)),
            "a prefix lookalike must not dedup, got: {outcome:?}"
        );
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])]
        );
    }

    #[test]
    fn an_uppercase_last_hash_is_not_equal_to_the_lowercase_digest() {
        // The comparison is exact byte equality on the canonical
        // LOWERCASE spelling (the docs' promise): the same digest
        // spelled in uppercase compares unequal and produces a fresh
        // copy rather than a silent dedup.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, Some(&ABC_DIGEST.to_uppercase()))
            .expect("the backup must be created");

        assert!(
            matches!(outcome, BackupOutcome::Created(_)),
            "an uppercase last hash must not dedup, got: {outcome:?}"
        );
        assert_eq!(
            backup_listing(&data_dir),
            vec![expected_file_name(&ABC_DIGEST[..8])]
        );
    }

    // ---- the check catches a damaged copy (BKP-010) ----------------------

    #[test]
    fn an_untouched_copy_passes_the_check() {
        // The control for the damaged-copy tests: the check accepts a
        // copy that was not tampered with.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        let BackupOutcome::Created(copy) =
            backup_call(&source, &data_dir, None).expect("the backup must be created")
        else {
            panic!("the first backup must be Created");
        };

        verify_backup_copy(&copy.path, copy.size, &copy.sha256_hex)
            .expect("an untouched copy must pass the check");
        assert!(
            copy.path.exists(),
            "a passing check leaves the copy in place"
        );
    }

    #[test]
    fn a_substituted_same_size_copy_is_caught_and_removed() {
        // The card's acceptance (a): a damaged copy substituted under
        // the right name — same length, different bytes — is caught
        // by the digest half of the check (the size half passes), and
        // the corrupt bytes are removed from disk.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        let BackupOutcome::Created(copy) =
            backup_call(&source, &data_dir, None).expect("the backup must be created")
        else {
            panic!("the first backup must be Created");
        };

        // Substitute: same 3-byte length, different content.
        fs::write(&copy.path, b"xyz").expect("substituting the copy bytes must work");

        let error = verify_backup_copy(&copy.path, copy.size, &copy.sha256_hex)
            .expect_err("a substituted copy must fail the check");

        let BackupError::VerifyFailed(failed) = &error else {
            panic!("the substitution must be VerifyFailed, got: {error:?}");
        };
        assert_eq!(failed.path, copy.path);
        assert_eq!(failed.expected_size, 3);
        assert_eq!(failed.expected_sha256_hex, ABC_DIGEST);
        let VerifyMismatch::Digest {
            actual_size,
            actual_sha256_hex,
        } = &failed.mismatch
        else {
            panic!(
                "the size matched, the digest did not: {:?}",
                failed.mismatch
            );
        };
        assert_eq!(*actual_size, 3, "the size half of the check passed");
        assert_eq!(
            actual_sha256_hex,
            // The real digest of b"xyz", computed with Python's
            // hashlib — an independent oracle.
            "3608bca1e44ea6c4d268eb6db02260269892c0b42b86bbf1e77a6fa16c3c9282"
        );
        assert!(
            failed.cleanup.is_none(),
            "the corrupt copy must be removable"
        );
        assert!(
            !copy.path.exists(),
            "the corrupt copy must be gone from disk"
        );
    }

    #[test]
    fn a_truncated_copy_is_caught_by_the_size_check() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        let BackupOutcome::Created(copy) =
            backup_call(&source, &data_dir, None).expect("the backup must be created")
        else {
            panic!("the first backup must be Created");
        };

        fs::write(&copy.path, b"a").expect("truncating the copy must work");

        let error = verify_backup_copy(&copy.path, copy.size, &copy.sha256_hex)
            .expect_err("a truncated copy must fail the check");

        let BackupError::VerifyFailed(failed) = &error else {
            panic!("the truncation must be VerifyFailed, got: {error:?}");
        };
        let VerifyMismatch::Size { actual_size } = failed.mismatch else {
            panic!("the size check fails first, got: {:?}", failed.mismatch);
        };
        assert_eq!(actual_size, 1, "the truncated copy reports its true size");
        assert!(
            failed.cleanup.is_none(),
            "the truncated copy must be removable"
        );
        assert!(!copy.path.exists(), "the truncated copy must be removed");
    }

    #[test]
    fn check_copy_matches_is_non_destructive_on_a_digest_mismatch() {
        // T-650/D-621 reading 3: the public check is the
        // non-destructive twin — a same-size substitution refuses
        // Digest and the file's bytes stay exactly as found (the
        // destructive `verify_backup_copy` removal contract above
        // must NOT leak into it; the export's stored copy survives
        // a failed comparison). Mutation arm: adding the removal
        // to `check_copy_matches` reds this test.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let copy_path = dir.path().join("copy.md");
        fs::write(&copy_path, b"xyz").expect("writing the fixture copy must work");

        let mismatch = check_copy_matches(&copy_path, 3, ABC_DIGEST)
            .expect_err("substituted bytes must fail the digest check");

        let VerifyMismatch::Digest {
            actual_size,
            actual_sha256_hex,
        } = &mismatch
        else {
            panic!("the size matched, the digest did not: {mismatch:?}");
        };
        assert_eq!(*actual_size, 3);
        assert_eq!(
            actual_sha256_hex,
            // The real digest of b"xyz" (hashlib oracle, as above).
            "3608bca1e44ea6c4d268eb6db02260269892c0b42b86bbf1e77a6fa16c3c9282"
        );
        assert_eq!(
            fs::read(&copy_path).expect("the copy must survive the check"),
            b"xyz",
            "a failed non-destructive check leaves the bytes untouched"
        );
    }

    #[test]
    fn check_copy_matches_is_non_destructive_on_a_size_mismatch_and_passes_intact() {
        // Both remaining arms of the non-destructive contract: the
        // size check fails first (no digest computed, file intact),
        // and a passing check leaves the copy byte-identical.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let copy_path = dir.path().join("copy.md");
        fs::write(&copy_path, b"a").expect("writing the fixture copy must work");

        let mismatch = check_copy_matches(&copy_path, 3, ABC_DIGEST)
            .expect_err("a truncated copy must fail the size check");
        assert!(
            matches!(mismatch, VerifyMismatch::Size { actual_size: 1 }),
            "the size arm reports the measured size first, got: {mismatch:?}"
        );
        assert_eq!(
            fs::read(&copy_path).expect("the copy must survive the check"),
            b"a",
            "a size-mismatched copy is left exactly as found"
        );

        fs::write(&copy_path, b"abc").expect("rewriting the fixture copy must work");
        check_copy_matches(&copy_path, 3, ABC_DIGEST).expect("the records bytes must pass");
        assert_eq!(
            fs::read(&copy_path).expect("the copy must survive the check"),
            b"abc",
            "a passing check leaves the copy untouched"
        );

        // A missing copy is Unreadable and creates nothing.
        let missing = dir.path().join("never-created.md");
        let mismatch = check_copy_matches(&missing, 3, ABC_DIGEST)
            .expect_err("a missing copy must be Unreadable");
        assert!(
            matches!(
                &mismatch,
                VerifyMismatch::Unreadable { source } if source.kind() == io::ErrorKind::NotFound
            ),
            "the probe's NotFound rides whole, got: {mismatch:?}"
        );
        assert!(!missing.exists(), "the check creates nothing");
    }

    #[cfg(unix)]
    #[test]
    fn check_copy_matches_refuses_a_fifo_before_the_open_instead_of_blocking() {
        // The public seam's entry-kind gate (the D-131 fact: an
        // open-for-read on an empty FIFO blocks): a FIFO at the
        // copy path is Unreadable(InvalidInput) BEFORE any open —
        // driven on a worker thread behind a bounded receive so a
        // gate regression fails loudly instead of hanging (the
        // FIFO-source test's own shape below).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let fifo = dir.path().join("pipe-copy.md");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");

        let worker_fifo = fifo.clone();
        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let result = check_copy_matches(&worker_fifo, 3, ABC_DIGEST);
            settled
                .send(result)
                .expect("the result channel must be alive");
        });
        let mismatch = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(result) => result.expect_err("a FIFO copy must be refused"),
            Err(_) => panic!(
                "the entry-kind gate regressed: the check did not settle \
                 within 60 s — the FIFO open is blocking the check"
            ),
        };
        worker.join().expect("the check worker must not panic");

        assert!(
            matches!(
                &mismatch,
                VerifyMismatch::Unreadable { source }
                    if source.kind() == io::ErrorKind::InvalidInput
            ),
            "a non-regular entry is refused as Unreadable(InvalidInput), got: {mismatch:?}"
        );
        assert!(
            fs::symlink_metadata(&fifo).is_ok(),
            "the FIFO fixture itself is untouched (non-destructive)"
        );
    }

    #[cfg(unix)]
    #[test]
    fn check_copy_matches_refuses_a_symlink_at_the_copy_path() {
        // The gate's symlink arm (the doc claim pinned): a symlink
        // at the copy path — even to a regular file holding the
        // expected bytes — is refused `Unreadable(InvalidInput)`
        // at the probe, never followed; the link target and the
        // link itself survive untouched (non-destructive).
        // Mutation arm: dropping the gate follows the link, the
        // digest matches, and the check passes — red.
        use std::os::unix::fs::symlink;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let real = dir.path().join("real.md");
        fs::write(&real, b"abc").expect("writing the fixture target must work");
        let link = dir.path().join("copy.md");
        symlink(&real, &link).expect("planting the symlink must work");

        let mismatch = check_copy_matches(&link, 3, ABC_DIGEST)
            .expect_err("a symlink at the copy path must be refused at the probe");

        assert!(
            matches!(
                &mismatch,
                VerifyMismatch::Unreadable { source }
                    if source.kind() == io::ErrorKind::InvalidInput
            ),
            "a symlinked entry is refused as Unreadable(InvalidInput), got: {mismatch:?}"
        );
        assert_eq!(
            fs::read(&real).expect("the link target must survive"),
            b"abc",
            "the target's bytes are untouched"
        );
        assert!(
            fs::symlink_metadata(&link)
                .expect("the link must stat")
                .file_type()
                .is_symlink(),
            "the symlink itself is untouched (non-destructive)"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_corrupt_copy_removal_is_reported_in_cleanup() {
        // The removal-on-failure contract's retry signal: when the
        // corrupt copy cannot be deleted (the folder refuses unlinks),
        // the error carries the OS failure in `cleanup`, the Display
        // says so (the BKP-005 message's "explanation of the cause"),
        // and the corrupt copy stays on disk for the run's
        // `discarded` sweep to retry — it is not silently dropped.
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        let BackupOutcome::Created(copy) =
            backup_call(&source, &data_dir, None).expect("the backup must be created")
        else {
            panic!("the first backup must be Created");
        };
        let project_folder = fixture_backup_folder(&data_dir);
        if running_as_root_is_untestable(&project_folder) {
            eprintln!(
                "skipping a_refused_corrupt_copy_removal_is_reported_in_cleanup: \
                 running as root — mode bits are not enforced, the \
                 unremovable-copy precondition cannot be set up"
            );
            return;
        }

        // Substitute corrupt bytes, then strip the folder's write bit
        // (r-x): every unlink inside is refused.
        fs::write(&copy.path, b"xyz").expect("substituting the copy bytes must work");
        fs::set_permissions(&project_folder, fs::Permissions::from_mode(0o500))
            .expect("removing the folder's write bit must work");
        let error = verify_backup_copy(&copy.path, copy.size, &copy.sha256_hex)
            .expect_err("the substituted copy must fail the check");
        // Restore before asserting, so TempDir's teardown can remove
        // the folder.
        fs::set_permissions(&project_folder, fs::Permissions::from_mode(0o700))
            .expect("restoring mode bits must work");

        let BackupError::VerifyFailed(failed) = &error else {
            panic!("the substitution must be VerifyFailed, got: {error:?}");
        };
        let Some(cleanup) = failed.cleanup.as_ref() else {
            panic!("a refused removal must be reported in cleanup, got None: {error:?}");
        };
        assert_eq!(
            cleanup.raw_os_error(),
            Some(13),
            "EACCES is the OS code the retry sweep will see"
        );
        assert!(
            copy.path.exists(),
            "the corrupt copy must stay on disk when its removal was refused"
        );
        assert!(
            error.to_string().contains("could not be removed"),
            "the Display must carry the removal failure: {error}"
        );
    }

    // ---- failure paths ----------------------------------------------------

    #[test]
    fn a_missing_source_is_a_typed_failure_with_the_os_code() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let missing = data_dir.join("never-created.md");

        let error = backup_call(&missing, &data_dir, None).expect_err("a missing source must fail");

        let BackupError::SourceFailed { path, source } = &error else {
            panic!("a missing source must be SourceFailed, got: {error:?}");
        };
        assert_eq!(path, &missing);
        // ENOENT on Unix and ERROR_FILE_NOT_FOUND on Windows share
        // the code 2.
        assert_eq!(error.os_code(), Some(2));
        assert!(source.raw_os_error().is_some());
        assert!(
            !data_dir.join(BACKUPS_LAYOUT_ROOT).exists(),
            "a failed snapshot must leave the backups tree uncreated"
        );
    }

    /// mkfifo(1) builds the fixture std cannot create — the
    /// environment owns the fixture (the D-131 posture), the
    /// production code carries no platform fact.
    #[cfg(unix)]
    #[test]
    fn a_fifo_source_is_refused_before_the_open_instead_of_blocking() {
        // T-589/D-532's hash_source gate: an open-for-read on an empty
        // FIFO BLOCKS (the D-131 host-verified fact), so the entry
        // kind is refused BEFORE the open. The watchdog (the
        // sync_phase1_tests precedent): the call runs on a worker
        // thread and the assertion waits behind a bounded receive — a
        // gate regression fails THIS test, loudly, instead of hanging
        // the harness.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let fifo = data_dir.join("pipe-source.md");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .expect("running mkfifo must work");
        assert!(status.success(), "mkfifo must create the fixture");

        let worker_fifo = fifo.clone();
        let worker_data = data_dir.clone();
        let (settled, watchdog) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let result = backup_call(&worker_fifo, &worker_data, None);
            settled.send(result).expect("the channel must be alive");
        });
        let error = match watchdog.recv_timeout(std::time::Duration::from_secs(60)) {
            Ok(result) => result.expect_err("a FIFO source must be refused"),
            Err(_) => panic!(
                "the entry-kind gate regressed: the snapshot did not settle \
                 within 60 s — the FIFO open is blocking the backup pass"
            ),
        };

        let BackupError::SourceNotFile { path } = &error else {
            panic!("the FIFO source must be SourceNotFile, got: {error:?}");
        };
        assert_eq!(path, &fifo);
        assert_eq!(
            error.os_code(),
            None,
            "no OS call failed: the entry was probed and answered"
        );
        assert!(error.source().is_none());
        assert!(
            !data_dir.join(BACKUPS_LAYOUT_ROOT).exists(),
            "a refused source leaves the backups tree uncreated"
        );
        assert!(
            error.to_string().contains("is not a regular file"),
            "the Display states the class fact: {error}"
        );
        // The worker finished its send; joining only reaps it.
        worker.join().expect("the backup worker must not panic");
    }

    // ---- the read-side anchor: substitution between the passes ----

    /// The card's acceptance, pinned at the content level (D-611
    /// reading 4): a same-size foreign file substituted under the
    /// source's path between the passes must not reach the copy —
    /// the operation completes on the inode it hashed, so the
    /// ok-record's copy holds the snapshot's bytes and the
    /// substituted entry stays as substituted.
    #[cfg(unix)]
    #[test]
    fn a_source_replaced_between_the_passes_lands_the_hashed_bytes_not_the_substituted_ones() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        // THE SUBSTITUTION runs AT the seam (the one-shot hook fires
        // between the snapshot and the copy, on the operation's own
        // thread — the audit's attack position): same size,
        // different bytes, so the size half of the check alone
        // cannot see the swap.
        let substituted = source.clone();
        let _guard = fault_injection::arm_backup_source_hook(move || {
            fs::remove_file(&substituted).expect("replacing the entry must work");
            fs::write(&substituted, b"xyz").expect("planting the substituted file must work");
        });

        let outcome =
            backup_call(&source, &data_dir, None).expect("the backup must land the hashed bytes");
        let BackupOutcome::Created(copy) = outcome else {
            panic!("the substituted source must not fail the backup, got: {outcome:?}");
        };
        assert_eq!(copy.size, 3);
        assert_eq!(copy.sha256_hex, ABC_DIGEST);
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            b"abc",
            "the copy holds the HASHED bytes, not the substituted ones"
        );
        assert_eq!(
            fs::read(&source).expect("reading the substituted entry must work"),
            b"xyz",
            "the substituted entry stays as substituted — the \
             operation never writes the source"
        );
    }

    /// The audit's exact shape (part-2 P3-8): the source's parent
    /// renamed away and replaced by a symlink to an external
    /// directory between the snapshot and the copy pass. The copy
    /// rides the held handle: it lands the hashed bytes, the
    /// external bait file is untouched, no debris in the external
    /// tree, the moved original untouched.
    #[cfg(unix)]
    #[test]
    fn a_parent_swapped_between_the_passes_cannot_redirect_the_copy() {
        use std::os::unix::fs::symlink;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let project = data_dir.join("project");
        fs::create_dir(&project).expect("creating the fixture project folder must work");
        let source = project.join(SOURCE_NAME);
        fs::write(&source, b"abc").expect("writing the fixture source must work");

        // The external bait, planted for real: a same-named file with
        // distinct bytes, so a copy that reads it through the swapped
        // link is exactly observable.
        let external = dir.path().join("external");
        fs::create_dir(&external).expect("the external fixture must be creatable");
        fs::write(external.join(SOURCE_NAME), b"EXTERNAL DATA")
            .expect("planting the external file must work");

        // THE SWAP runs AT the seam: the parent moves away, the
        // external symlink takes its pathname — the audit's card
        // attack, planted between the snapshot and the copy.
        let moved = dir.path().join("project-moved");
        let swap = {
            let project = project.clone();
            let external = external.clone();
            let moved = moved.clone();
            move || {
                fs::rename(&project, &moved).expect("the parent must move");
                symlink(&external, &project).expect("planting the replacement must work");
            }
        };
        let _guard = fault_injection::arm_backup_source_hook(swap);

        let outcome = backup_call(&source, &data_dir, None)
            .expect("the swapped parent must not fail the backup");
        let BackupOutcome::Created(copy) = outcome else {
            panic!("the swapped parent must not fail the backup, got: {outcome:?}");
        };
        assert_eq!(copy.size, 3);
        assert_eq!(copy.sha256_hex, ABC_DIGEST);
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            b"abc",
            "the copy holds the hashed bytes — the held inode, not the bait"
        );
        assert_eq!(
            fs::read(external.join(SOURCE_NAME)).expect("the external file must be readable"),
            b"EXTERNAL DATA",
            "the external bait was never touched"
        );
        let external_names: Vec<String> = fs::read_dir(&external)
            .expect("the external tree must be readable")
            .map(|entry| {
                entry
                    .expect("reading an external entry must work")
                    .file_name()
                    .to_str()
                    .expect("the fixture names are ASCII")
                    .to_owned()
            })
            .collect();
        assert_eq!(
            external_names,
            [SOURCE_NAME],
            "no debris in the external tree"
        );
        assert_eq!(
            fs::read(moved.join(SOURCE_NAME)).expect("the moved original must be readable"),
            b"abc",
            "the moved original is untouched"
        );
    }

    /// The T-589 P3-2 successor (D-611 reading 3): a FIFO
    /// substituted at the source's path between the passes can
    /// neither block nor redirect the copy — the copy pass consults
    /// no path at all, so the pre-fix shape's failure mode (an
    /// open-for-read parking forever on an empty FIFO, the D-131
    /// host-verified fact) cannot happen. Behind the same watchdog
    /// the retired gate test carried, with a content-level oracle.
    #[cfg(unix)]
    #[test]
    fn a_fifo_substituted_between_the_passes_cannot_block_or_redirect_the_copy() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        // The substitution hooks the seam and the call runs on a
        // worker BEHIND the watchdog (the thread-local fixture must
        // be armed on the operation's own thread): a copy pass that
        // regressed to a pathname open would park forever on the
        // empty FIFO the hook plants.
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        let worker = {
            let source = source.clone();
            let data_dir = data_dir.clone();
            std::thread::spawn(move || {
                let planted = source.clone();
                let _guard = fault_injection::arm_backup_source_hook(move || {
                    // THE SUBSTITUTION: a FIFO takes the source's
                    // path, between the passes.
                    fs::remove_file(&planted).expect("replacing the entry must work");
                    let status = std::process::Command::new("mkfifo")
                        .arg(&planted)
                        .status()
                        .expect("running mkfifo must work");
                    assert!(status.success(), "mkfifo must create the fixture");
                });
                let outcome = backup_call(&source, &data_dir, None);
                done_tx
                    .send(outcome)
                    .expect("reporting the outcome must work");
            })
        };

        let outcome = done_rx
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("the copy pass must not block on the substituted FIFO")
            .expect("the FIFO substitution must not fail the backup");
        let BackupOutcome::Created(copy) = outcome else {
            panic!("the FIFO substitution must not fail the backup, got: {outcome:?}");
        };
        assert_eq!(copy.size, 3);
        assert_eq!(copy.sha256_hex, ABC_DIGEST);
        assert_eq!(
            fs::read(&copy.path).expect("reading the copy must work"),
            b"abc",
            "the copy holds the hashed bytes, not the FIFO"
        );
        worker.join().expect("the backup worker must not panic");
    }

    #[test]
    fn missing_backups_folders_are_created_and_the_root_is_private() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        assert!(
            !data_dir.join(BACKUPS_LAYOUT_ROOT).exists(),
            "the fixture starts without the backups tree"
        );
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_call(&source, &data_dir, None).expect("the backup must be created");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the first backup must be Created, got: {outcome:?}");
        };
        assert!(copy.path.exists());
        assert!(fixture_backup_folder(&data_dir).is_dir());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(data_dir.join(BACKUPS_LAYOUT_ROOT))
                .expect("the backups root must exist")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o700, "SEC-007: the backups root is 0700");
        }
    }

    #[test]
    fn a_missing_data_directory_is_a_folder_failure() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("never-created-data");
        let source = write_source(dir.path(), b"abc");

        let error =
            backup_call(&source, &data_dir, None).expect_err("the missing data dir must fail");

        assert!(
            matches!(error, BackupError::FolderCreateFailed { .. }),
            "a missing data directory must be FolderCreateFailed, got: {error:?}"
        );
        assert!(error.os_code().is_some(), "the OS code rides in the error");
    }

    #[test]
    fn an_existing_destination_is_never_overwritten() {
        // A backup is history: the create_new copy refuses to clobber
        // a file that already holds the destination name (a retried
        // run within the same millisecond collides here).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");
        let destination =
            fixture_backup_folder(&data_dir).join(expected_file_name(&ABC_DIGEST[..8]));
        fs::create_dir_all(destination.parent().expect("the destination has a parent"))
            .expect("creating the fixture folder must work");
        fs::write(&destination, b"KEEP").expect("writing the existing copy must work");

        let error = backup_call(&source, &data_dir, None).expect_err("the collision must fail");

        let BackupError::CopyFailed {
            path,
            cleanup,
            source: io_source,
        } = &error
        else {
            panic!("the collision must be CopyFailed, got: {error:?}");
        };
        assert_eq!(path, &destination);
        assert_eq!(io_source.kind(), io::ErrorKind::AlreadyExists);
        assert!(cleanup.is_none(), "nothing partial existed to remove");
        assert_eq!(
            fs::read(&destination).expect("reading the existing copy must work"),
            b"KEEP",
            "the existing copy's bytes must be untouched"
        );
    }

    // ---- SEC-006: paths come only from the builders -----------------------

    #[test]
    fn a_hostile_project_id_is_refused_through_the_fs_layer() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let error = backup_target_file(&BackupTarget {
            source: &source,
            data_dir: &data_dir,
            project_id: &ProjectId::new("bad/id".to_owned()),
            project_name: "My Project",
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            time: fixture_time(),
            last_backup_sha256_hex: None,
        })
        .expect_err("a hostile project id must be refused");

        let BackupError::NameFailed { source } = &error else {
            panic!("a hostile id must be NameFailed, got: {error:?}");
        };
        assert!(
            matches!(source, BackupNameError::UnsafeProjectId),
            "the builders' typed refusal must surface: {source:?}"
        );
        assert!(
            !data_dir.join(BACKUPS_LAYOUT_ROOT).exists(),
            "a refused name must not create the backups tree"
        );
    }

    #[test]
    fn a_hostile_project_name_cannot_escape_the_layout() {
        // The raw name is cleaned into the slug by the builders: the
        // created path stays inside backups/<id>__<slug>/, every
        // component a single Normal piece.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let source = write_source(&data_dir, b"abc");

        let outcome = backup_target_file(&BackupTarget {
            source: &source,
            data_dir: &data_dir,
            project_id: &fixture_id(),
            project_name: "../../etc/passwd",
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            time: fixture_time(),
            last_backup_sha256_hex: None,
        })
        .expect("a hostile NAME is cleaned, not refused");

        let BackupOutcome::Created(copy) = outcome else {
            panic!("the backup must be Created, got: {outcome:?}");
        };
        assert_eq!(
            copy.path,
            data_dir
                .join(BACKUPS_LAYOUT_ROOT)
                .join("0193f1a0-6d6d-7cce-a3c0-3d1f2a4b5c6d__etc-passwd")
                .join(expected_file_name(&ABC_DIGEST[..8])),
            "the copy lands in the slug folder the builders cleaned"
        );
        let relative: Vec<Component<'_>> = copy
            .path
            .strip_prefix(&data_dir)
            .expect("the copy must sit under the data directory")
            .components()
            .collect();
        assert_eq!(
            relative.len(),
            3,
            "the §5.5 layout is three components deep"
        );
        for component in &relative {
            assert!(
                matches!(component, Component::Normal(_)),
                "no traversal component may survive: {component:?}"
            );
        }
    }

    // ---- the error contract ------------------------------------------------

    #[test]
    fn the_error_display_and_source_chain_follow_the_contract() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let data_dir = dir.path().join("data");
        fs::create_dir(&data_dir).expect("creating the fixture data dir must work");
        let missing = data_dir.join("never-created.md");

        let source_error =
            backup_call(&missing, &data_dir, None).expect_err("a missing source must fail");
        assert!(
            source_error
                .to_string()
                .starts_with("cannot read the source file "),
            "the Display names the source file first: {source_error}"
        );
        assert!(
            source_error.source().is_some(),
            "the io error stays reachable through the source chain"
        );

        let name_source = write_source(&data_dir, b"abc");
        let name_error = backup_target_file(&BackupTarget {
            source: &name_source,
            data_dir: &data_dir,
            project_id: &ProjectId::new("../escape".to_owned()),
            project_name: "My Project",
            scheme: Scheme::A,
            base_name: BaseName::AgentsMd,
            time: fixture_time(),
            last_backup_sha256_hex: None,
        })
        .expect_err("a hostile id must be refused");
        assert!(
            name_error
                .to_string()
                .starts_with("the backup name was refused: "),
            "the Display defers to the builders' refusal: {name_error}"
        );
        assert!(
            name_error
                .source()
                .is_some_and(|source| source.is::<BackupNameError>()),
            "the builders' typed error rides in the source chain"
        );
        assert_eq!(
            name_error.os_code(),
            None,
            "a name refusal carries no OS code — nothing touched the disk"
        );

        let verify_error = BackupError::VerifyFailed(VerifyFailed {
            path: PathBuf::from("/data/backups/p__s/AGENTS.md.bak"),
            expected_size: 3,
            expected_sha256_hex: ABC_DIGEST.to_owned(),
            mismatch: VerifyMismatch::Size { actual_size: 1 },
            cleanup: None,
        });
        assert_eq!(
            verify_error.to_string(),
            "the backup copy /data/backups/p__s/AGENTS.md.bak failed the check: \
             3 bytes expected, 1 found"
        );
        assert!(
            verify_error.source().is_none(),
            "a size mismatch has no underlying io error"
        );
    }
}
