//! Atomic file writes: the seven-step pipeline of spec 9.5.
//!
//! Public entries over the one pipeline: [`write_target_file`]
//! (the caller's path is the authority itself — the D-233 dialog
//! export's original entry) and [`write_target_file_anchored`] (the
//! preflight-verified entry — the sync write's, D-364; see "The
//! anchor" below), plus [`write_target_file_streaming`] (the
//! caller-named entry over a `Read` source — T-650/D-621, the
//! export's streaming shape; the anchored form stays with the
//! buffer entries). Each entry replaces a target file's content so
//! that a reader (or a crash, OUT-007) only ever sees the whole old
//! file or the whole new one, never a partial mix. Beside them, the
//! streaming primitives of D-557 ([`StagingFile`] and its two
//! publish arms — see "The streaming primitive" below) serve the
//! pathname sites a whole-buffer entry cannot: a streamed or
//! externally written staging file, and a clobber-refusing
//! publication. The pipeline is
//! spec 9.5 verbatim:
//!
//! 1. **Resolve the target path** — the CALLER's step (§9.5 step 1,
//!    `paths::resolve_target_path`, DECISIONS.md D-092): this module
//!    receives the resolved write path and never resolves anything
//!    itself. A `CLAUDE.md` link has therefore already become the real
//!    `AGENTS.md` path — renaming over the resolved path keeps the
//!    link (T-F6), and the staging file is spelled with the resolved
//!    name (D-088's coordination rule), which this module re-derives
//!    from the path's own file name (lossy text, the D-092 form; for a
//!    resolved target that is `TargetPath::file_name()` by
//!    construction).
//! 2. **Stage** — a temporary file in the SAME folder as the target
//!    (same folder = same volume = the final swap is a rename, never a
//!    cross-device copy), named `.<name>.eunomia-<token>.tmp` by
//!    `temp_files::tmp_file_name` (the one grammar the stale-file
//!    sweep matches, D-088) and created with `create_new` — a name
//!    collision is a typed error under a fresh token, never a
//!    clobber. On Unix the create is `openat` under the anchored
//!    parent handle with `O_NOFOLLOW` (see "The anchor"); on Windows
//!    it is the plain pathname `create_new`. The rights of the
//!    existing target are copied onto the staging file (Unix mode,
//!    §9.5 step 2).
//! 3. **Write and settle** — all bytes, then `sync_all`, so the
//!    verification judges bytes the disk has accepted.
//! 4. **Replace** — Unix `renameat(2)` under the anchored parent
//!    handle (both operands single-component names — the call contains
//!    no path traversal at all); Windows `MoveFileExW` with
//!    `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH` (§9.5
//!    step 4). A locked Windows target (sharing violation or access
//!    denied) is retried after 100, 300 and 900 ms — three retries
//!    after the initial attempt, then
//!    [`AtomicWriteError::FileLocked`] (`E_FILE_LOCKED`); any other
//!    refusal fails immediately.
//! 5. **Sync the folder entry** — `fsync` on the parent handle, Unix
//!    only (§9.5 step 5 pins the platform; std cannot open a directory
//!    on Windows, and `MOVEFILE_WRITE_THROUGH` already flushes the
//!    rename there).
//! 6. **Verify** — re-open the target and compare its SHA-256 with the
//!    expected digest (§9.5 step 6: the handed-in bytes' digest on
//!    the buffer arm; the caller's expected digest on the
//!    streaming arm, which its pre-publish gate has already proven
//!    equal to the staged bytes). On Unix
//!    the re-open is `openat` under the anchored parent handle with
//!    `O_NOFOLLOW`. The check reads what is ON DISK, not the input
//!    buffer: content that changed or corrupted after the swap is
//!    caught as [`AtomicWriteError::VerifyFailed`].
//! 7. **Clean up** — on an error at any step the staging file is
//!    deleted (§9.5 step 7). After a successful replace there is no
//!    staging file left to delete; for the two post-replace steps
//!    (folder sync, verify) the file therefore stays WHOLLY the new
//!    content — old-or-new, never partial — and is never deleted by
//!    this module: it is the user's data, and §10's remedy for a
//!    failed verification is the backup, not an empty path.
//!
//! # Errors (§10)
//!
//! The typed variants map onto the §10 codes the command layer logs
//! (four codes, five variants — [`AtomicWriteError::NameFailed`]
//! folds into `E_WRITE_FAILED`; the D-062 posture: the code mapping
//! itself belongs to the app layer):
//!
//! - [`AtomicWriteError::DiskFull`] — `E_DISK_FULL`, "no space … on
//!   the project volume during the write". Two sources feed it: the
//!   pre-write check (below) and the OS refusing a write-path step
//!   with no space (`ENOSPC` / `io::ErrorKind::StorageFull`, or its
//!   quota twin `EDQUOT` / `io::ErrorKind::QuotaExceeded` — D-554).
//! - [`AtomicWriteError::WriteFailed`] — `E_WRITE_FAILED` for every
//!   other refusal of a pipeline step (staging create, mode copy,
//!   write/sync, replace, folder sync), each carrying which step
//!   failed and the raw OS error.
//! - [`AtomicWriteError::VerifyFailed`] — `E_VERIFY_FAILED`: the
//!   re-read digest mismatch or an unreadable target (step 6, the
//!   file holds the new unverified content), or — the streaming
//!   entry's pre-publish gate (T-650/D-621) — the streamed bytes'
//!   size/digest disagreeing with the caller's expected pair
//!   before the replace (staging removed, target untouched).
//! - [`AtomicWriteError::NameFailed`] — also `E_WRITE_FAILED`: a
//!   contract violation (the caller handed a path whose file name
//!   cannot shape a staging name — the resolved targets of D-092
//!   never can), kept as its own variant so the refusal is a typed
//!   fact, not an invented OS error. The command layer logs it with
//!   the write-failed code; no §10 row of its own exists.
//!
//! - [`AtomicWriteError::FileLocked`] — `E_FILE_LOCKED`, Windows
//!   only: §9.5 step 4's locked-replace endgame. The Windows replace
//!   arm retries a sharing violation (`ERROR_SHARING_VIOLATION`, 32)
//!   or access denial (`ERROR_ACCESS_DENIED`, 5) after 100, 300 and
//!   900 ms — one initial attempt plus three retries; a target still
//!   locked after the third retry fails typed here. The Unix arm
//!   never produces the variant: §10 pins the row to Windows, and
//!   rename(2) has no sharing violations to retry.
//!
//! The retry loop lives in the one seam D-095 established: every
//! platform funnels the replace through [`replace_target`], and the
//! Windows arm wraps the raw `MoveFileExW` attempt in the §9.5
//! schedule. Its refusal type ([`ReplaceRefusal`]) distinguishes the
//! exhausted lock from every other OS error, and the pipeline's
//! step-4 failure path classifies it — no new plumbing beyond that
//! one call site.
//!
//! The same schedule also serves the crates that REMOVE files
//! outside this pipeline: [`retry_transient_holds`] is the public
//! run-once-then-retry-the-Windows-holds entry the store's
//! backup-copy plumbing and the app's discarded-copy sweep call —
//! the ladder's one spelling, the store's and phase 2's mirror
//! matches retired by D-562/T-596. Its loop arm is Windows-only (a
//! cross-crate entry must answer per platform exactly what the
//! shipped binary answers), so the Unix arm is the single attempt
//! every other platform's production runs.
//!
//! # The pre-write space check
//!
//! §10's `E_DISK_FULL` row names the project volume during the write,
//! so before anything is created the pipeline probes the free bytes
//! of the target's folder itself — `free_space::free_bytes(folder)`,
//! consulted once (D-533: the caller-supplied closure of D-089 is
//! gone — every production caller derived the same closure, and tests
//! substitute the observation through
//! `fault_injection::arm_free_space_override`; the unit tests keep
//! the probe as this module's private parameter for what the override
//! cannot express, a failing probe). The demand is exactly the
//! content's byte count — for the streaming entry, the caller's
//! expected size (T-650/D-621): §9.4's
//! "plus a 20% margin" arithmetic belongs to the BACKUP volume check,
//! and no margin is pinned for the write. Only the definitive
//! shortage verdict aborts: a FAILED probe does not block the write
//! (a dropped drive then reports its own honest failure from the
//! write itself, ERR-003's posture) — the write, not the probe, is
//! the authority on whether the bytes can be written. The exact
//! boundary passes (`free == required`), inheriting
//! `free_space::check_space`'s strict-less-than ruling.
//!
//! # The staging token
//!
//! The spec asks for "8 random characters"; the alphabet is pinned by
//! D-088 (lowercase hex, `TMP_TOKEN_ALPHABET`). The entropy source is
//! `temp_files::fresh_token` — the grammar's single generator (D-530),
//! shared with `write_access`'s probe: the wall clock's nanoseconds,
//! the process id and one process-wide counter, digested through
//! `eunomia-core::hash` — no `rand`
//! dependency (D-017's allow-list; the token needs uniqueness, not
//! unpredictability: `create_new` makes a collision an error under
//! the next token, never corruption, and the sweep recognizes any
//! grammar-conforming name). A collision retries with a fresh token,
//! at most [`TMP_TOKEN_ATTEMPTS`] times, then fails typed.
//!
//! # The streaming primitive (the audit's P2-6, D-557)
//!
//! The pipeline above is the whole-buffer entry: the bytes arrive as
//! one `&[u8]` and every step rides the anchored parent handle. Three
//! production writers cannot use it: the shell's config write and
//! recovery restore publish by plain pathname, and the store's backup
//! copies stage a file SQLite itself writes (`VACUUM INTO`) and
//! publish by a clobber-refusing link — until D-557 they re-typed the
//! §9.5 skeleton with three different durability sets (the audit's
//! finding), and now they draw it from this module instead:
//! [`StagingFile`] (a staging file in the target's OWN folder under
//! the sweep's grammar, a fresh token per run so a crashed run's
//! debris cannot collide, the open write handle, and RAII cleanup —
//! §9.5 step 7 without the caller spelling it) plus the two publish
//! arms: [`StagingFile::publish_by_rename`] (§9.5 steps 4 and 5: a
//! Unix rename with the parent fsync as a REPORTED step, Windows the
//! module's own write-through replace with the §9.5 lock schedule)
//! and [`StagingFile::publish_no_clobber`] (the hard-link publication
//! that refuses an occupied name — the store's no-clobber contract).
//! `write_target_file` stays the whole-buffer front: the anchored
//! pipeline and the primitives share what is genuinely shared (the
//! token budget, the step-5 helper and its fault point, the Windows
//! replace arm, the converged-removal classification), and the
//! pathname sites keep pathname mechanics — the D-364 binding serves
//! preflight-verified project trees, while these sites write
//! app-owned directories, so a publish's parent fsync rides a
//! pathname open of the folder (the honest race of a pathname site,
//! "Races are honest" above). Durability fixes made to the shared
//! steps now reach all four publishers at once — the divergence the
//! audit row exists for.
//!
//! Since T-650 (D-621) the pipeline itself also takes a streamed
//! source: [`write_target_file_streaming`] runs the SAME anchored
//! steps over a `Read` (chunked staging with a tee hash/count, the
//! expected-size probe demand, the pre-publish expected compare,
//! the fd-relative replace and step-6 re-read) instead of routing
//! the dialog export through the pathname primitive — the export
//! keeps the caller-named binding and §9.5 step 2's mode copy, and
//! holds O(chunk) memory. The anchored (verified-tree) form stays
//! with the buffer entries; a streaming anchored wrapper is added
//! when a verified-tree streaming consumer (the future restore)
//! lands (D-621 reading 1).
//!
//! # The anchor (D-364)
//!
//! The TOCTOU window the sync path used to carry: preflight
//! (§9.4 phase 1) resolves the target and checks containment, phase 2
//! runs, and phase 3's write then re-resolves the very same path
//! through PATHNAME calls — a component renamed away and replaced by
//! a symlink to an external directory between preflight and the
//! replace redirected every step into the external tree, and the
//! rename replaced the external file. The fix binds the pipeline to
//! an OPEN handle of the target's parent directory:
//!
//! - **Unix (the anchored entry):** every component of the canonical
//!   parent chain is re-opened relative to the previous handle with
//!   the no-follow directory flags (Linux opens intermediate
//!   components `O_PATH`, the search-only handle — the chain needs no
//!   more permission than pathname resolution always did; macOS opens
//!   them read-only, its documented posture), starting at the
//!   filesystem root `/` (un-renamable — the one pathname open the
//!   anchor makes). A canonical path (D-092) walked this way answers
//!   "the path still names a chain of real directories": a component
//!   swapped to a symlink refuses ELOOP/ENOTDIR, a moved one
//!   ENOENT — typed as [`WriteStep::Anchor`] (→ `E_WRITE_FAILED`, the
//!   OS code riding). The walk is a path-shape check, not an
//!   inode-identity one (preflight records no inode — a same-pathname
//!   replacement by a real directory passes; the D-364 residual,
//!   unreachable by the symlink attack the card names). Once the
//!   handle is open, every step rides it (`openat` staging,
//!   `statat`+`fchmod` mode copy, `renameat` replace with
//!   single-component operands, handle `fsync`, `openat` verify,
//!   `unlinkat` cleanup): a later swap can MOVE the verified
//!   directory inode — the write lands in the moved directory — but
//!   cannot redirect the write anywhere else.
//! - **Unix (the caller-named entry):** the parent opens by one
//!   pathname `File::open` (today's follow semantics, bound once),
//!   and the same fd-relative steps run under it. The dialog export
//!   (D-233) keeps its contract — the dialog's spelling is the
//!   authority — while gaining the mid-write binding: a swap after
//!   the entry can no longer redirect later steps through a fresh
//!   pathname resolution.
//! - **Windows:** Win32 (the `windows-sys` feature set the crate
//!   carries, D-095) has no dir-handle-relative operations — the
//!   NT-native family (`NtOpenFile` with a root handle) lives outside
//!   the enabled features, and reaching for it is an owner ruling
//!   this task does not carry. The anchored entry is therefore
//!   HONEST NARROWING there, not an emulation: the parent chain's
//!   canonical form is re-verified at the entry and immediately
//!   before the replace (`dunce::canonicalize(folder)` compared
//!   through [`dunce::simplified`] — both sides normalized, so the
//!   MAX_PATH verbatim/stripped spelling duality cannot false-refuse
//!   long projects), a divergence refuses typed, and the residual
//!   window [guard, `MoveFileExW`] is the documented platform fact —
//!   including its debris consequence: a swap between the guards
//!   leaves the staging file in the moved verified directory, where
//!   the pathname cleanup cannot reach it (the sweep keys on the
//!   registered folder). The caller-named entry carries no guard —
//!   a dialog path is the dialog's verbatim spelling, not a canonical
//!   form, and the guard would refuse legitimate spellings (D-233's
//!   ruling 4).
//!
//! rustix (already a dependency, D-089's lineage) supplies the `*at`
//! family; std offers no dir-handle-relative operation on any
//! platform (D-364's fact checks).
//!
//! # Crash safety and idempotence (OUT-007, ERR-002)
//!
//! The invariant is old-or-new: before the rename the target is the
//! untouched old file and the staging file is private debris; the
//! rename is the single atomic transition; after it the target is
//! wholly the new content. A kill at any instant leaves at most a
//! staging file under the sweep's grammar (`temp_files`, T-F2) — never
//! a half-written target. Re-running the write converges: same
//! content, fresh token, same end state (a sync is idempotent, §10).
//!
//! # Races are honest (TOCTOU)
//!
//! The pipeline is a sequence of OS calls over a live filesystem; no
//! snapshot, no pretended atomicity between the steps. The space
//! verdict is a fact about the moment it was taken; the mode copy
//! reads the target's entry at its own instant; the verification
//! re-reads whatever the target holds after the swap — an external
//! editor writing between the rename and the verification surfaces as
//! a digest mismatch (`E_VERIFY_FAILED`), which is the honest report
//! of "the file does not hold what this run wrote". What the D-364
//! anchor adds is not a snapshot but a BINDING: the anchored entry
//! re-verifies every component of the parent chain at its own moment
//! (no-follow, typed refusal on divergence — see "The anchor"), and
//! every step after that operates through the open handle, so a
//! pathname swap between the anchor and the replace moves the
//! verified inode (the write lands in the moved directory) instead of
//! redirecting the write. The preflight-to-anchor window is closed by
//! the walk itself; the post-anchor window cannot redirect a write
//! anywhere but the verified inode. The caller-named entry keeps the
//! pathname binding at its head (the dialog's spelling is the
//! authority) and the handle binding after it — its mid-write swaps
//! land in the entry-open directory, never a later pathname
//! resolution.

use std::fmt;
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use eunomia_core::digest::Sha256Hex;

#[cfg(any(test, feature = "fault-injection"))]
use crate::fault_injection;
use crate::free_space::{FreeSpaceError, check_space, free_bytes};
use crate::temp_files::{TMP_TOKEN_ATTEMPTS, TmpNameError, tmp_file_name};
use crate::{DIGEST_CHUNK_BYTES, digest_reader, not_found_is_converged, os_code_of};

/// What a successful atomic write proved about the file on disk:
/// the target now holds exactly `size` bytes whose SHA-256 is
/// `sha256_hex` — the digest was measured by re-reading the settled
/// file (§9.5 step 6), not by trusting the write.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WrittenFile {
    /// The target path that was replaced (the resolved write path the
    /// caller handed in).
    pub path: PathBuf,
    /// The content's size in bytes.
    pub size: u64,
    /// The content's SHA-256, 64 lowercase hex characters — the
    /// expected digest the re-read check confirmed against the disk.
    pub sha256_hex: String,
}

/// Atomically replaces `target`'s content with `contents` following
/// the §9.5 pipeline (see the module docs): stage in the same folder
/// under the D-088 grammar with `create_new`, copy the existing
/// target's Unix mode onto the staging file, write and `sync_all`,
/// replace the target in one rename, `fsync` the parent folder (Unix),
/// then re-read the target and verify its SHA-256.
///
/// The CALLER-NAMED entry (D-364): `target`'s path is the authority
/// itself — the D-233 dialog export's shape, where the OS save dialog
/// IS the resolution and its verbatim spelling need not be canonical.
/// The parent directory opens by one pathname `File::open` on Unix
/// (today's follow semantics, bound once — the §9.5 steps after it
/// ride the handle), and Windows keeps the plain pathname steps. A
/// tree the caller VERIFIED earlier (the sync path's preflight) wants
/// [`write_target_file_anchored`] instead: the re-verification of
/// every component between preflight and this call.
///
/// No production caller uses this buffer entry today (round-1
/// review P3-4): the dialog export streams through
/// [`write_target_file_streaming`] and the sync write uses the
/// anchored buffer entry — this entry remains the caller-named
/// buffer form of the pipeline.
///
/// `target` is the RESOLVED write path (§9.5 step 1 is the caller's —
/// `paths::resolve_target_path`, D-092); this module renames over
/// exactly the path it is given. Before anything is created the
/// pipeline probes the free bytes of `target`'s folder itself
/// (`free_space::free_bytes`, D-533 — the caller-supplied closure is
/// gone); only a definitive shortage aborts the write as
/// [`AtomicWriteError::DiskFull`] — a failed probe does not block it
/// (tests substitute the observation through
/// `fault_injection::arm_free_space_override`).
///
/// The operation is idempotent: re-running it with the same content
/// converges to the same file (a fresh staging token each time), so a
/// retried sync after an interrupted run is safe (§10).
///
/// # Errors
///
/// - [`AtomicWriteError::NameFailed`]: `target`'s file name cannot
///   shape a staging name (not a single plain file name) — nothing
///   was created.
/// - [`AtomicWriteError::DiskFull`]: the volume of `target` cannot
///   hold the content (the pre-write check's shortage verdict), or a
///   write-path step was refused with no space (`ENOSPC` /
///   `StorageFull`, or the quota twin `EDQUOT` /
///   `QuotaExceeded` — D-554). Before the staging file exists nothing
///   was touched; after it, the staging file was removed unless even
///   the removal failed (`cleanup`).
/// - [`AtomicWriteError::WriteFailed`]: any other refusal of a
///   pipeline step — staging create (including a missing folder, the
///   T-F7 shape, and exhausted token collisions), mode copy,
///   write/sync, replace, folder sync. The staging file was removed
///   unless the removal was refused (`cleanup`); the target is
///   untouched for every step up to and including the replace, and
///   wholly the new content for the folder sync (the rename already
///   happened — old-or-new, never partial).
/// - [`AtomicWriteError::FileLocked`]: Windows only — the replace
///   was refused with a sharing violation or access denied through
///   all of §9.5 step 4's retries (100/300/900 ms). The staging file
///   was removed unless the removal was refused (`cleanup`); the
///   target keeps its old content whole.
/// - [`AtomicWriteError::VerifyFailed`]: the re-read digest did not
///   match, or the target could not be read back. The file holds the
///   new content (unverified); it is deliberately NOT deleted — §10's
///   remedy is the backup copy.
pub fn write_target_file(target: &Path, contents: &[u8]) -> Result<WrittenFile, AtomicWriteError> {
    write_with_anchor(target, contents, AnchorPolicy::CallerNamed, free_bytes)
}

/// Atomically replaces `target`'s content through the SAME §9.5
/// pipeline as [`write_target_file`], bound to the tree the caller
/// verified — the ANCHORED entry (D-364, the sync write's).
///
/// `target` is the path `paths::resolve_target_path` answered at
/// preflight (§9.4 phase 1): canonical, containment-checked, and —
/// because phases 2 and 3 take time — possibly stale. This entry
/// re-verifies it before anything is created:
///
/// - Unix: the parent chain is re-opened component by component from
///   the filesystem root with the no-follow directory flags (see
///   "The anchor" in the module docs). A component swapped to a
///   symlink after preflight (the root-renamed-and-replaced attack)
///   refuses ELOOP/ENOTDIR here —
///   [`AtomicWriteError::WriteFailed`] with [`WriteStep::Anchor`] and
///   the OS code riding, nothing touched; a moved or removed
///   component refuses ENOENT the same way. Every production step
///   after the walk operates through the open handle
///   (`openat`/`statat`/`renameat`/`unlinkat` — no pathname
///   traversal in any of them; the test-only fault hooks stay
///   pathname-based, `cfg(test)`), so a swap AFTER the anchor can
///   move the verified directory but never redirect the write: the
///   file lands in the moved directory, and an external replacement
///   at the old pathname is never touched.
/// - Windows: no dir-handle-relative operations exist in the crate's
///   Win32 surface (the module docs' platform fact), so this entry is
///   honest narrowing — the parent chain's canonical form is
///   re-verified at the entry and immediately before the replace
///   (compared through `dunce::simplified`, so the MAX_PATH
///   verbatim/stripped spelling duality cannot false-refuse long
///   projects), a divergence refusing typed. The residual window
///   between the pre-replace guard and the `MoveFileExW` is the
///   documented platform limit, not an emulated guarantee.
///
/// `target` must be ABSOLUTE (the resolved paths of D-092 are): the
/// walk starts at the filesystem root, so a relative target is
/// refused typed before anything is touched.
///
/// The probe and the error contract are [`write_target_file`]'s
/// exactly (the anchor adds the `Anchor` step to the `WriteFailed`
/// family; §10 folds it into `E_WRITE_FAILED` like every other
/// step).
pub fn write_target_file_anchored(
    target: &Path,
    contents: &[u8],
) -> Result<WrittenFile, AtomicWriteError> {
    write_with_anchor(target, contents, AnchorPolicy::Verified, free_bytes)
}

/// Atomically replaces `target`'s content with the bytes `reader`
/// yields, following the SAME §9.5 pipeline as
/// [`write_target_file`] — the STREAMING caller-named entry
/// (T-650, D-621; the `backup_save` export's write shape). Memory
/// is O(chunk) for a source of any size: the staging file is
/// filled in [`DIGEST_CHUNK_BYTES`] chunks (the crate's one digest
/// chunk, D-552) while the bytes are counted and hashed (the tee),
/// then settled with `sync_all` exactly like the buffer arm.
///
/// `expected_size` / `expected_sha256_hex` are the caller's
/// BKP-010 oracle for the bytes that must land (the export's
/// record columns): `expected_size` is the pre-write probe's
/// demand, and after the staging bytes settle — BEFORE the
/// replace — the tee's count and digest are compared with the
/// pair (size first): a mismatch removes the staging file and
/// refuses [`AtomicWriteError::VerifyFailed`] with the target
/// untouched (staging is §9.5 steps 2–3 private debris, never the
/// destination). A source swapped between the caller's measure
/// passes is therefore caught here, over the very bytes that
/// would have been written. After a pass, §9.5 step 6 re-reads
/// the settled target and compares its digest with the expected
/// one, as on the buffer arm.
///
/// The CALLER-NAMED entry, like [`write_target_file`]: `target`'s
/// path is the authority (the D-233 dialog export), the parent
/// opens by one pathname `File::open` on Unix and every step after
/// rides the handle; §9.5 step 2's mode copy, the token budget,
/// the replace schedules and the step-7 cleanup carriage are the
/// pipeline's own. There is deliberately NO anchored streaming
/// twin yet (D-621 reading 1): no streaming consumer is bound to
/// a preflight-verified tree today (the sync write stays the
/// anchored buffer entry), and the future restore adds its
/// wrapper over the same internal anchor policy when it lands.
///
/// The operation is idempotent in the pipeline's sense: re-running
/// it over the same source bytes converges to the same file.
///
/// # Errors
///
/// The pipeline's vocabulary, as on [`write_target_file`], with
/// the streaming arm's own readings:
///
/// - [`AtomicWriteError::NameFailed`]: as there — nothing created.
/// - [`AtomicWriteError::DiskFull`]: the probe's shortage verdict
///   against `expected_size`, or a write-path/os refusal with no
///   space (a `StorageFull`/`QuotaExceeded` READ failure from the
///   reader classifies here too — `abort` reads the error kind,
///   not which side produced it).
/// - [`AtomicWriteError::WriteFailed`] with
///   [`WriteStep::WriteSync`]: the reader failed mid-stream, or a
///   staging write/sync refused; the staging file was removed
///   unless the removal was refused (`cleanup`), and the target
///   keeps its old content whole.
/// - [`AtomicWriteError::VerifyFailed`]: the tee's size/digest
///   disagreed with the expected pair before the publish
///   ([`VerifyMismatch::Size`] / [`VerifyMismatch::Digest`];
///   staging removed unless refused — `cleanup` — target
///   untouched), or the step-6 re-read after the rename disagreed
///   or was unreadable (the file then holds the new unverified
///   content, deliberately not deleted).
/// - [`AtomicWriteError::FileLocked`]: Windows only, as there.
pub fn write_target_file_streaming<R: Read>(
    target: &Path,
    reader: &mut R,
    expected_size: u64,
    expected_sha256_hex: &str,
) -> Result<WrittenFile, AtomicWriteError> {
    let source = WriteSource::Streaming {
        reader,
        expected_size,
        expected_sha256_hex,
    };
    write_pipeline(target, source, AnchorPolicy::CallerNamed, free_bytes)
}

/// How the write obtains the parent-directory handle its §9.5 steps
/// operate through — the D-364 anchor policy, the ONE axis the two
/// public entries differ on.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AnchorPolicy {
    /// The caller's path names a tree the caller verified (§9.4
    /// preflight, the sync write): every component of the parent
    /// chain is re-opened no-follow from the filesystem root, and any
    /// divergence refuses the write typed. On Windows this is the
    /// canonical-form guard pair (see the module docs).
    Verified,
    /// The caller's path is the authority itself (the D-233 dialog
    /// export): one pathname open of the parent — today's follow
    /// semantics, bound once — and the same fd-relative steps under
    /// it. Windows keeps the plain pathname pipeline.
    CallerNamed,
}

/// What the pipeline writes: the buffer arm's handed-in bytes, or
/// a streamed source gated by the caller's expected pair (T-650,
/// D-621 reading 1 — the ONE axis, with the anchor policy, the
/// public entries differ on). The streaming arm's reader is
/// dyn-erased at this private seam; the public entry is generic.
enum WriteSource<'a> {
    /// The whole-buffer source: `required` is its length, its
    /// digest is the step-6 expected value.
    Bytes(&'a [u8]),
    /// The streamed source: `required` is `expected_size` (the
    /// probe demand), the tee's count+digest must equal the
    /// expected pair before the publish, and the pair's digest is
    /// the step-6 expected value.
    Streaming {
        /// The byte source, read in `DIGEST_CHUNK_BYTES` chunks.
        reader: &'a mut (dyn Read + 'a),
        /// The content's byte count the caller expects to land.
        expected_size: u64,
        /// The content's SHA-256 the caller expects to land, 64
        /// lowercase hex characters (the caller's BKP-010 oracle).
        expected_sha256_hex: &'a str,
    },
}

/// The buffer entries' front over the one pipeline: the private
/// `write_with_anchor` seam the unit tests drive with a substituted
/// probe (D-533), delegating with a `Bytes` source so both arms
/// share one pipeline body (T-650, D-621).
fn write_with_anchor<P>(
    target: &Path,
    contents: &[u8],
    anchor: AnchorPolicy,
    probe: P,
) -> Result<WrittenFile, AtomicWriteError>
where
    P: FnOnce(&Path) -> Result<u64, FreeSpaceError>,
{
    write_pipeline(target, WriteSource::Bytes(contents), anchor, probe)
}

/// The one §9.5 pipeline behind every public entry (the anchor
/// policy is how the parent handle is obtained, the source is
/// where the bytes come from — nothing else differs). The
/// `probe` is the pre-write free-space source, a private test seam
/// (D-533): production passes `free_space::free_bytes`; the unit
/// tests substitute fakes for what the override cannot express — a
/// failing probe. It receives the folder the pipeline derived, so no
/// caller derives the target's parent a second time.
fn write_pipeline<P>(
    target: &Path,
    mut source: WriteSource<'_>,
    anchor: AnchorPolicy,
    probe: P,
) -> Result<WrittenFile, AtomicWriteError>
where
    P: FnOnce(&Path) -> Result<u64, FreeSpaceError>,
{
    // A bare relative name ("AGENTS.md") has no folder to stage in —
    // the resolved targets of D-092 are absolute; refuse the shape
    // instead of staging into the process's working directory.
    let Some(folder) = target.parent().filter(|p| !p.as_os_str().is_empty()) else {
        return Err(AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::TempCreate,
            path: target.to_owned(),
            source: io::Error::new(
                io::ErrorKind::InvalidInput,
                "the target path has no parent folder to stage in",
            ),
            cleanup: None,
        }));
    };
    // The staged target name (the label the §9.5 steps report and the
    // abort paths carry): the target's file name as lossy text, the
    // D-092 form (`TargetPath::file_name()` for a resolved target).
    let file_name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());

    // The staging-name grammar validates BEFORE anything touches the
    // filesystem (the anchor and the caller-named parent open
    // included): a name the sweep could never clean is a fact about
    // the INPUT, and the module's error contract keeps that refusal
    // (`NameFailed`: "nothing was created") ahead of every tree
    // fact. The probe token is grammar-valid and the name checks are
    // token-independent — the real tokens are the same 8-hex shape,
    // so the verdict cannot differ.
    if let Some(name) = file_name.as_deref() {
        tmp_file_name(name, "00000000")
            .map_err(|source| AtomicWriteError::NameFailed { source })?;
    }

    // The anchored entry's shape contract: the walk starts at the
    // filesystem root, so the target must be absolute (the resolved
    // targets of D-092 are). Refused before any probe or syscall.
    if anchor == AnchorPolicy::Verified && !target.is_absolute() {
        return Err(AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::Anchor,
            path: target.to_owned(),
            source: io::Error::new(
                io::ErrorKind::InvalidInput,
                "the anchored write requires an absolute target path",
            ),
            cleanup: None,
        }));
    }

    // The seam between the backup phase (§9.4 phase 2) and the write
    // (§9.5), under the fault-injection cfg: the caller's backups
    // are made and nothing of this write has touched the disk yet —
    // an armed pause parks here for the between-phases kill tests
    // (T-F3's shape at single-file granularity, spec 15.1's
    // "force-killing the process between phases"). The anchor runs
    // AFTER the pause: a swap parked here is caught by the walk.
    #[cfg(any(test, feature = "fault-injection"))]
    fault_injection::pause_if_armed(fault_injection::PausePoint::WriteEntry);

    // The D-364 anchor: the parent handle every step operates
    // through. Verified (Unix): the no-follow walk — typed refusal on
    // any component that diverged from the preflight-verified tree.
    // Caller-named (Unix): one pathname open, classified on the
    // staging step (nothing is being verified — the T-F7 missing
    // folder keeps today's TempCreate shape). Windows has no
    // fd-relative steps: the verified policy's entry guard runs
    // here, and the caller-named arm opens nothing at all.
    #[cfg(unix)]
    let parent = match anchor {
        AnchorPolicy::Verified => match open_verified_parent(folder) {
            Ok(handle) => handle,
            Err(source) => {
                return Err(AtomicWriteError::WriteFailed(WriteFailed {
                    step: WriteStep::Anchor,
                    path: folder.to_owned(),
                    source,
                    cleanup: None,
                }));
            }
        },
        AnchorPolicy::CallerNamed => match File::open(folder) {
            Ok(handle) => handle,
            Err(source) => {
                return Err(AtomicWriteError::WriteFailed(WriteFailed {
                    step: WriteStep::TempCreate,
                    path: folder.to_owned(),
                    source,
                    cleanup: None,
                }));
            }
        },
    };
    #[cfg(windows)]
    if anchor == AnchorPolicy::Verified
        && let Err(source) = canonical_parent_chain_matches(folder)
    {
        return Err(AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::Anchor,
            path: folder.to_owned(),
            source,
            cleanup: None,
        }));
    }

    // §10's write-time E_DISK_FULL: only the definitive shortage
    // aborts. A failed probe falls through — the write itself reports
    // a dropped drive far more precisely (ERR-003). An armed
    // fault-injection override replaces what a SUCCESSFUL probe
    // observed (never the decision, which stays `check_space`'s, and
    // never a failed probe): 15.1's "out of space" row, drivable by
    // integration tests that cannot substitute the probe's answer any
    // other way (D-533).
    // The probe demand: the buffer arm's byte count, the
    // streaming arm's caller-expected size (D-621 reading 1) — a
    // streamed source's true length is known only at its EOF, and
    // the expected pair is the contract the pre-publish gate
    // enforces below.
    let required = match &source {
        WriteSource::Bytes(contents) => u64::try_from(contents.len()).unwrap_or(u64::MAX),
        WriteSource::Streaming { expected_size, .. } => *expected_size,
    };
    #[cfg(any(test, feature = "fault-injection"))]
    let probe_outcome = fault_injection::override_free_space(probe(folder));
    #[cfg(not(any(test, feature = "fault-injection")))]
    let probe_outcome = probe(folder);
    if let Ok(reported_free) = probe_outcome
        && let Err(FreeSpaceError::NotEnoughSpace {
            free,
            required: needed,
        }) = check_space(reported_free, required)
    {
        return Err(AtomicWriteError::DiskFull(DiskFullFailure {
            path: target.to_owned(),
            step: None,
            free: Some(free),
            required: needed,
            source: None,
            cleanup: None,
        }));
    }

    // The expected digest of the §9.5 step-6 check: computed from the
    // handed-in bytes on the buffer arm (so the check can only pass
    // when the disk holds exactly what this run meant to write), the
    // caller's expected digest on the streaming arm (the pre-publish
    // tee gate below has already proven the written bytes ARE those
    // bytes when the replace is reached).
    let expected_sha256_hex = match &source {
        WriteSource::Bytes(contents) => sha256_hex_of(contents),
        WriteSource::Streaming {
            expected_sha256_hex,
            ..
        } => (*expected_sha256_hex).to_owned(),
    };

    // Step 2: stage. `create_new` under the sweep's grammar; a name
    // collision retries under a fresh token, at most TMP_TOKEN_ATTEMPTS
    // times in total. Unix opens under the anchored parent handle
    // (the name is the only path the call carries); Windows keeps the
    // pathname create.
    #[cfg(unix)]
    let (staging_file, staging_name, staging_path) =
        create_staging_file(&parent, folder, file_name.as_deref(), target)?;
    #[cfg(windows)]
    let (staging_file, staging_path) = create_staging_file(folder, file_name.as_deref(), target)?;

    // The final component the anchored replace and verify address,
    // as the OS spells it. The staging create's own refusal ("the
    // target path does not end in a file name") proved the component
    // exists by succeeding — the reasoned-panic posture over that
    // proof (D-061).
    #[cfg(unix)]
    let target_name = target
        .file_name()
        .expect("the staging create refused a nameless target");

    // The §9.5 step-7 removal access for every abort path: handle +
    // in-directory name on Unix, the joined path on Windows.
    #[cfg(unix)]
    let staging_removal = StagingRemoval {
        parent: &parent,
        name: &staging_name,
    };
    #[cfg(windows)]
    let staging_removal = StagingRemoval {
        path: &staging_path,
    };

    // Step 2 (Unix): the existing target's mode rides along — the
    // replaced file keeps the rights its owner gave it. The stat is
    // `AT_SYMLINK_NOFOLLOW` under the handle: the entry the rename
    // will replace is judged as itself.
    #[cfg(unix)]
    if let Err(failure) = copy_existing_mode(&parent, target_name, &staging_file, &staging_path) {
        // The stated handle discipline: close before the error-path
        // removal (the removal runs inside `abort`).
        drop(staging_file);
        return Err(abort(failure, target, staging_removal, required));
    }

    // Step 3: write every byte, then settle them. The outcome
    // carries what the staging file now holds by the tee's
    // measurement — (byte count, digest): the buffer arm derives
    // both from the handed-in slice, the streaming arm counted and
    // hashed as it wrote (T-650, D-621).
    #[cfg(any(test, feature = "fault-injection"))]
    let write_outcome =
        match fault_injection::inject_atomic(fault_injection::AtomicStep::WriteSync, target) {
            Some(source) => Err(source),
            None => stage_write(&staging_file, &mut source),
        };
    #[cfg(not(any(test, feature = "fault-injection")))]
    let write_outcome = stage_write(&staging_file, &mut source);
    // Close the handle BEFORE the rename and the error-path removal:
    // an open handle is a Windows sharing violation waiting to happen
    // (the backup module's precedent).
    drop(staging_file);
    let (written_size, written_sha256_hex) = match write_outcome {
        Ok(measured) => measured,
        Err(source) => {
            return Err(abort(
                WriteFailed {
                    step: WriteStep::WriteSync,
                    path: staging_path.clone(),
                    source,
                    cleanup: None,
                },
                target,
                staging_removal,
                required,
            ));
        }
    };

    // The streaming arm's pre-publish gate (between §9.5 steps 3
    // and 4, T-650/D-621 reading 2): the staged bytes settle, the
    // tee's facts are judged against the caller's expected pair —
    // size first, then digest (BKP-010's order) — BEFORE the
    // replace. A mismatch removes the staging file (its removal
    // outcome rides `cleanup`, like every sibling failure struct)
    // and refuses `E_VERIFY_FAILED` with the target untouched:
    // nothing the destination holds has moved. On a pass the tee
    // facts equal the expected pair by construction, and step 6
    // below re-reads the disk against the same digest.
    // The tee's digest exists only on the streaming arm
    // (`stage_write` returns `None` for the buffer arm — no
    // discarded second hash, round-1 P2-1); the tuple pattern
    // keeps the gate streaming-only by construction.
    if let (WriteSource::Streaming { expected_size, .. }, Some(written_sha256_hex)) =
        (&source, &written_sha256_hex)
    {
        let mismatch = if written_size != *expected_size {
            Some(VerifyMismatch::Size {
                actual_size: written_size,
            })
        } else if written_sha256_hex.as_str() != expected_sha256_hex.as_str() {
            Some(VerifyMismatch::Digest {
                actual_sha256_hex: written_sha256_hex.clone(),
            })
        } else {
            None
        };
        if let Some(mismatch) = mismatch {
            let cleanup = remove_staging(staging_removal);
            return Err(AtomicWriteError::VerifyFailed(VerifyFailed {
                path: target.to_owned(),
                expected_size: *expected_size,
                expected_sha256_hex,
                mismatch,
                cleanup,
            }));
        }
    }

    // T-F2's kill window (spec 15.2), under the fault-injection cfg:
    // the staging file is written and settled, the rename has not
    // happened — an armed pause parks here (spec 15.1's
    // "force-killing the process inside a write"), so a kill test
    // can take the process down inside the window and check what is
    // on disk: the untouched original plus exactly one sweepable
    // staging file.
    #[cfg(any(test, feature = "fault-injection"))]
    fault_injection::pause_if_armed(fault_injection::PausePoint::StagingSettled);

    // Step 4: the single atomic transition. Failures here leave the
    // old file intact and the staging file removable; on Windows the
    // arm has already ridden §9.5's lock-retry schedule, so an
    // exhausted lock classifies as E_FILE_LOCKED (abort_replace).
    // The Windows verified policy re-checks the parent chain here
    // first — the narrowing guard pair's second half.
    #[cfg(windows)]
    if anchor == AnchorPolicy::Verified
        && let Err(source) = canonical_parent_chain_matches(folder)
    {
        return Err(abort(
            WriteFailed {
                step: WriteStep::Anchor,
                path: folder.to_owned(),
                source,
                cleanup: None,
            },
            target,
            staging_removal,
            required,
        ));
    }
    #[cfg(unix)]
    if let Err(refusal) = replace_target(&parent, &staging_name, target_name, &staging_path, target)
    {
        return Err(abort_replace(refusal, target, staging_removal, required));
    }
    #[cfg(windows)]
    if let Err(refusal) = replace_target(&staging_path, target) {
        return Err(abort_replace(refusal, target, staging_removal, required));
    }

    // Step 5 (Unix): make the folder entry itself durable — the
    // ANCHORED handle's own entry, not a fresh pathname open of the
    // folder. The rename already happened, so a failure reports the
    // step with the file wholly new — and the staging path no longer
    // exists, which the removal treats as converged.
    #[cfg(unix)]
    if let Err(source) = sync_parent_folder(&parent, target) {
        return Err(abort(
            WriteFailed {
                step: WriteStep::DirSync,
                path: folder.to_owned(),
                source,
                cleanup: None,
            },
            target,
            staging_removal,
            required,
        ));
    }

    // The rename→verify window (the D-364 follow-up, T-466): the
    // replace has landed and the folder entry is durable — the verify
    // re-read has not. An armed pause parks here, so a test can swap
    // the target's ENTRY inside the documented window and drive the
    // anchored verify read's no-follow refusal (typed
    // `E_VERIFY_FAILED`) deterministically.
    #[cfg(any(test, feature = "fault-injection"))]
    fault_injection::pause_if_armed(fault_injection::PausePoint::Replaced);

    // Step 6: verify what the disk holds, not what the buffer held.
    #[cfg(any(test, feature = "fault-injection"))]
    fault_injection::corrupt_target_if_armed(target);
    #[cfg(unix)]
    let read_back = read_back_digest(&parent, target_name, target);
    #[cfg(windows)]
    let read_back = read_back_digest(target);
    match read_back {
        Ok(actual_sha256_hex) if actual_sha256_hex == expected_sha256_hex => {}
        Ok(actual_sha256_hex) => {
            return Err(AtomicWriteError::VerifyFailed(VerifyFailed {
                path: target.to_owned(),
                expected_size: required,
                expected_sha256_hex,
                mismatch: VerifyMismatch::Digest { actual_sha256_hex },
                // Post-publish (step 6): the rename consumed the
                // staging path — no staging file exists to remove.
                cleanup: None,
            }));
        }
        Err(source) => {
            return Err(AtomicWriteError::VerifyFailed(VerifyFailed {
                path: target.to_owned(),
                expected_size: required,
                expected_sha256_hex,
                mismatch: VerifyMismatch::Unreadable { source },
                cleanup: None,
            }));
        }
    }

    Ok(WrittenFile {
        path: target.to_owned(),
        size: required,
        sha256_hex: expected_sha256_hex,
    })
}

/// The D-364 anchor, `AnchorPolicy::Verified`'s parent acquisition
/// (Unix): opens the target's parent directory with every component
/// of the canonical chain re-verified, no-follow, starting at the
/// filesystem root `/` — un-renamable and un-replaceable, the one
/// pathname open the anchor makes. Each component opens relative to
/// the previous handle with the no-follow directory flags (see the
/// body for the per-platform descent flags — Linux's intermediate
/// components open `O_PATH`, the search-only handle, so the chain
/// needs no more permission than pathname resolution always did),
/// so a component swapped to a symlink after the preflight
/// resolution refuses ELOOP/ENOTDIR here, a moved or removed one
/// refuses ENOENT, and the returned handle is the one every §9.5
/// step then operates through — the path still names a chain of real
/// directories, which is exactly what the walk proves (an
/// inode-identity check it is NOT: preflight records no inode, and a
/// same-pathname replacement by a real directory passes the walk —
/// the D-364 residual, unreachable by the card's symlink attack).
/// A canonical path (D-092) walked this way answers "the tree still
/// matches what resolution saw"; canonicalize-then-walk was
/// refused (D-364 reading 1) precisely because the canonicalization
/// would follow the new symlink first.
#[cfg(unix)]
fn open_verified_parent(folder: &Path) -> Result<File, io::Error> {
    use rustix::fs::{Mode, OFlags, openat};

    // The descent flags for INTERMEDIATE components (everything but
    // the final one, which the loop's last iteration opens with the
    // parent flags below — it must stay fsync-able): Linux opens them
    // `O_PATH`, the search-only handle — the walk descends through
    // execute-only ancestors exactly as the pathname resolution
    // always did (no NEW read requirement on the chain; `O_PATH`
    // honors exactly O_DIRECTORY and O_NOFOLLOW). macOS has no
    // `O_PATH`: the intermediate opens are read-only directory opens,
    // and the read-permission requirement that brings is the
    // documented platform posture (D-364's round-1 addendum).
    #[cfg(target_os = "linux")]
    let descent_flags = OFlags::PATH | OFlags::DIRECTORY | OFlags::NOFOLLOW;
    #[cfg(not(target_os = "linux"))]
    let descent_flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW;
    // The final component — the target's own parent, whose handle the
    // §9.5 steps and the step-5 fsync ride: a readable directory
    // handle on every Unix (fsync refuses an O_PATH handle).
    let parent_flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW;

    let mut dir = File::open("/")?;
    let components: Vec<std::path::Component<'_>> = folder.components().collect();
    for (index, component) in components.iter().enumerate() {
        match *component {
            // The walk starts at the root it just opened.
            std::path::Component::RootDir => {}
            std::path::Component::Normal(name) => {
                let is_final = index + 1 == components.len();
                let flags = if is_final {
                    parent_flags
                } else {
                    descent_flags
                };
                let handle = openat(&dir, name, flags, Mode::empty()).map_err(io::Error::from)?;
                dir = File::from(handle);
            }
            // A canonical path carries no CurDir/ParentDir/Prefix
            // components; the shape is refused, never resolved.
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "the anchored write requires a canonical absolute path",
                ));
            }
        }
    }
    Ok(dir)
}

/// The D-364 anchor, `AnchorPolicy::Verified`'s Windows guard: the
/// parent chain's canonical form must still equal the handed form —
/// a divergence can only mean the tree changed between preflight and
/// now. Run at the entry and immediately before the replace: the
/// narrowing pair, with the [guard, `MoveFileExW`] residual window
/// the module docs state. `#[cfg(any(windows, test))]` so the pure
/// comparison runs on the Linux legs' tests (the D-099 variant
/// precedent) while production compiles it for its caller only.
///
/// Both sides go through [`dunce::simplified`] before the comparison
/// (a pure string transform, no I/O): dunce keeps the `\\?\` verbatim
/// spelling for paths beyond the 260-character MAX_PATH bound, so a
/// LONG project's resolved target is verbatim while its parent —
/// under the bound — canonicalizes to the stripped spelling; the
/// un-normalized comparison would false-refuse exactly those
/// projects (the round-1 review's P1). Normalized, the guard's
/// question stays what it always was: does the pathname still
/// resolve to the same tree.
///
/// The comparison's input contract is the anchored entry's own (D-364
/// reading 4: "both sides canonical by construction — the resolved
/// form is the canonicalizer's own output"): the handed form is what
/// `resolve_target_path` ANSWERED, so spellings the canonicalizer
/// never emits are divergences, not inputs to tolerate. The class CI
/// 46588833821 exposed: an 8.3-short component — the hosted Windows
/// runner's TEMP itself is spelled `RUNNER~1` — canonicalizes to the
/// long form (std's canonicalize rides `GetFinalPathNameByHandleW`
/// with `VOLUME_NAME_DOS`, whose default name mode is
/// `FILE_NAME_NORMALIZED`), and `dunce::simplified`, a pure prefix
/// transform, cannot absorb that difference: only the canonicalizer
/// itself can, and it runs on the caller's side of the contract. The
/// refusal carries both spellings, so a divergence of this class
/// explains itself in the error alone.
#[cfg(any(windows, test))]
fn canonical_parent_chain_matches(folder: &Path) -> Result<(), io::Error> {
    match crate::canonicalize_raw(folder) {
        Ok(canonical) if dunce::simplified(&canonical) == dunce::simplified(folder) => Ok(()),
        // A chain that no longer resolves at all is the same verdict:
        // the tree the preflight verified is not there.
        Ok(canonical) => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!(
                "the target's folder diverged from the verified path: {} \
                 canonicalizes to {}",
                folder.display(),
                canonical.display()
            ),
        )),
        Err(source) => Err(source),
    }
}

/// Step 2's staging create, the shared token-collision loop (the
/// audit's P3-4, D-552 reading 4): tries up to [`TMP_TOKEN_ATTEMPTS`]
/// distinct tokens under the D-088 grammar, each created by the
/// handed-in `create` call — an `AlreadyExists` refusal is a
/// collision (a retried run racing that run's debris), answered with
/// the next token, never a clobber; any other refusal, or an
/// exhausted budget, fails typed with nothing left behind. The
/// spec-15.1 temp-create fault-injection point fires per attempt,
/// before the create call. The platform facts — which call creates,
/// and what it is anchored to — live in the `#[cfg]`-gated wrappers
/// that hand in the closure (rule 3: this loop names no platform).
fn stage_with_token_budget<C>(
    folder: &Path,
    file_name: Option<&str>,
    target: &Path,
    mut create: C,
) -> Result<(File, std::ffi::OsString, PathBuf), AtomicWriteError>
where
    C: FnMut(&str, &Path) -> io::Result<File>,
{
    let Some(file_name) = file_name else {
        return Err(AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::TempCreate,
            path: target.to_owned(),
            source: io::Error::new(
                io::ErrorKind::InvalidInput,
                "the target path does not end in a file name",
            ),
            cleanup: None,
        }));
    };
    let mut last_collision: Option<(PathBuf, io::Error)> = None;
    for _ in 0..TMP_TOKEN_ATTEMPTS {
        let token = next_token();
        // The name is the sweep's grammar or nothing: the builder
        // refuses anything a one-level sweep could not clean (and a
        // refused name does not depend on the token, so the first
        // attempt settles it).
        let name = tmp_file_name(file_name, &token)
            .map_err(|source| AtomicWriteError::NameFailed { source })?;
        let path = folder.join(&name);
        #[cfg(any(test, feature = "fault-injection"))]
        if let Some(source) =
            fault_injection::inject_atomic(fault_injection::AtomicStep::TempCreate, target)
        {
            return Err(AtomicWriteError::WriteFailed(WriteFailed {
                step: WriteStep::TempCreate,
                path,
                source,
                cleanup: None,
            }));
        }
        match create(name.as_str(), &path) {
            Ok(file) => return Ok((file, name.into(), path)),
            // Somebody holds this token's name — a collision, not a
            // conflict with the target: try the next token.
            Err(source) if source.kind() == io::ErrorKind::AlreadyExists => {
                last_collision = Some((path, source));
            }
            Err(source) => {
                return Err(AtomicWriteError::WriteFailed(WriteFailed {
                    step: WriteStep::TempCreate,
                    path,
                    source,
                    cleanup: None,
                }));
            }
        }
    }
    // The budget ran out over collisions: the last attempted name and
    // its OS refusal are the facts. (The expect is an invariant, not
    // an input check: the loop ran at least once, and only collisions
    // reach this point.)
    let (path, source) = last_collision.expect("an exhausted token budget has seen a collision");
    Err(AtomicWriteError::WriteFailed(WriteFailed {
        step: WriteStep::TempCreate,
        path,
        source,
        cleanup: None,
    }))
}

/// Step 2's staging create (the Unix fd-relative arm): each token's
/// name is opened with `openat` `O_CREAT|O_EXCL|O_NOFOLLOW|O_WRONLY`
/// under the anchored parent handle — the name is the only path the
/// call carries, so a swap of the parent's pathname cannot redirect
/// the create, and a symlink planted at the token's exact name is
/// refused by the no-follow open rather than followed. The joined
/// path rides along as the LABEL (diagnostics and the error
/// contract); the access mechanism is handle + name. The budget, the
/// collision classification and the exhaustion are
/// [`stage_with_token_budget`]'s, shared with the Windows arm.
#[cfg(unix)]
fn create_staging_file(
    parent: &File,
    folder: &Path,
    file_name: Option<&str>,
    target: &Path,
) -> Result<(File, std::ffi::OsString, PathBuf), AtomicWriteError> {
    use rustix::fs::{Mode, OFlags, openat};

    stage_with_token_budget(folder, file_name, target, |name, _path| {
        // The create mode is std's own create-default (0o666 before
        // the umask), so the fd-relative create lands the same rights
        // the pathname create always did.
        openat(
            parent,
            name,
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW,
            Mode::from(0o666),
        )
        .map(File::from)
        .map_err(io::Error::from)
    })
}

/// Step 2's staging create (the Windows arm): the plain pathname
/// `create_new` — Win32 offers no dir-handle-relative open in the
/// crate's feature set (the module docs' platform fact), so the
/// anchored entry's Windows discipline is the guard pair around the
/// pathname steps, not different steps. The budget, the collision
/// classification and the exhaustion are
/// [`stage_with_token_budget`]'s, shared with the Unix arm; this
/// arm keeps its two-tuple signature (the Windows `StagingRemoval`
/// carries only the path).
#[cfg(windows)]
fn create_staging_file(
    folder: &Path,
    file_name: Option<&str>,
    target: &Path,
) -> Result<(File, PathBuf), AtomicWriteError> {
    stage_with_token_budget(folder, file_name, target, |_name, path| {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
    })
    .map(|(file, _name, path)| (file, path))
}

// ---- the streaming primitive (the audit's P2-6, D-557) ---------------------
//
// StagingFile + the two publish arms: the §9.5 skeleton the three
// pathname sites (the shell's config write, the recovery restore, the
// store's backup copies) draw from this module instead of re-typing
// it — see the module docs' "The streaming primitive" section.

/// What [`StagingFile::publish_no_clobber`] found at the target: the
/// staged file is the target's content now, or the name was already
/// occupied and nothing was overwritten.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PublishOutcome {
    /// The staged file is published under the target's name and the
    /// staging name is gone (or its removal is the site sweep's to
    /// retry).
    Published,
    /// The target name was already occupied: the publication refused
    /// to overwrite it — each site decides what an occupied name
    /// means for its scheme (the store's copies take the next name).
    NameTaken,
}

/// A §9.5 staging file for a pathname site (D-557; see the module
/// docs' "The streaming primitive" section): created in the TARGET's
/// own folder under the sweep's grammar with a fresh token (a crashed
/// run's debris cannot collide with it), holding the open write
/// handle, and removing itself on every failure path — §9.5 step 7 as
/// a guard, so a site that errors between stage and publish leaves no
/// debris behind without spelling the cleanup itself.
///
/// The two supported write flows pick their arm and stay in it:
///
/// - **The handle arm** (the shell's config write, the recovery
///   restore): [`write_all`](Self::write_all) /
///   [`sync_all`](Self::sync_all) through this file's own open write
///   handle — D-074's discipline (Windows' `FlushFileBuffers` needs
///   GENERIC_WRITE) — then a publish, which closes the handle itself.
/// - **The external-writer arm** (the store's `VACUUM INTO`):
///   [`close_handle`](Self::close_handle) releases the handle, the
///   external writer owns the path's content, then a publish.
///
/// Writing after [`close_handle`](Self::close_handle) is a caller bug
/// and panics (see the method docs) — no supported flow mixes the
/// arms.
///
/// # Errors
///
/// [`StagingFile::create`] and [`StagingFile::create_owner_only`]
/// answer with the pipeline's own vocabulary: [`AtomicWriteError::NameFailed`]
/// for a target whose file name cannot shape a staging name (nothing
/// was created), [`AtomicWriteError::WriteFailed`] with
/// [`WriteStep::TempCreate`] for the create's OS refusal (including
/// a missing parent folder and an exhausted token budget).
#[derive(Debug)]
#[must_use = "dropping an unpublished staging file aborts the write and removes the staged file"]
pub struct StagingFile {
    /// The open write handle until `close_handle` or a publish
    /// releases it.
    file: Option<File>,
    /// The staged file's path: the label diagnostics carry and the
    /// arm an external writer (`VACUUM INTO ?1`) addresses.
    path: PathBuf,
    /// Whether a publish succeeded — the `Drop` cleanup is armed
    /// until then.
    published: bool,
}

impl StagingFile {
    /// Creates the staging file beside `target` (§9.5 step 2's
    /// placement and grammar, the pipeline's own default create
    /// posture: std's create-default mode on Unix, the platform
    /// default elsewhere) — the D-557 primitive the whole-buffer
    /// pipeline's pathname sites stage through.
    ///
    /// `target` is the path the site will publish onto; the staging
    /// file is `<folder>/.<name>.eunomia-<token>.tmp` — its name is
    /// unique per run (the token budget retries a collision under a
    /// fresh token), so a crashed run's debris never blocks the next
    /// attempt and the site's sweep owns the debris instead of a
    /// remove-first step.
    pub fn create(target: &Path) -> Result<StagingFile, AtomicWriteError> {
        stage_staging_file(target, create_default)
    }

    /// The owner-only creation arm — D-545's mechanism, moved from the
    /// store's deleted helper: on Unix the staging file is CREATED at
    /// `0600` (a creation mode the umask can only narrow, never widen)
    /// and immediately converged by [`crate::perms::set_owner_only`],
    /// so it is owner-only from the moment it exists — the guarantee
    /// an external writer (SQLite's `VACUUM INTO`, which never changes
    /// an existing file's mode) writes its bytes into. On other
    /// platforms the arm is the plain create: SEC-007 inherits the
    /// user profile's rights there, and there is no mode to enforce
    /// (the platform fact stays behind the `cfg` — rule 3).
    pub fn create_owner_only(target: &Path) -> Result<StagingFile, AtomicWriteError> {
        #[cfg(unix)]
        let create = create_owner_only_mode;
        #[cfg(not(unix))]
        let create = create_default;
        stage_staging_file(target, create)
    }

    /// The staged file's path — the label the site's diagnostics
    /// carry and the address an external writer writes.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Writes `contents` through the staging file's open handle — the
    /// handle arm's whole-buffer convenience (a streamed site writes
    /// through the same handle with its own reader loop).
    ///
    /// # Panics
    ///
    /// If [`close_handle`](Self::close_handle) already released the
    /// handle. The handle arm writes before any publish, the
    /// external-writer arm never writes: mixing them is a caller bug,
    /// and the panic is the loud failure (D-061's posture).
    pub fn write_all(&mut self, contents: &[u8]) -> io::Result<()> {
        self.open_handle().write_all(contents)
    }

    /// `sync_all` through the staging file's open write handle — §9.5
    /// step 3's settle for the handle arm: the write handle is the
    /// D-074 arm (a read-only handle fails the flush on Windows).
    ///
    /// # Panics
    ///
    /// Same invariant as [`write_all`](Self::write_all).
    pub fn sync_all(&mut self) -> io::Result<()> {
        self.open_handle().sync_all()
    }

    /// The open-handle invariant of the write arm (see the method
    /// docs' `# Panics` sections).
    fn open_handle(&mut self) -> &mut File {
        self.file
            .as_mut()
            .expect("the staging handle is open until close_handle() or a publish releases it")
    }

    /// Releases the write handle while keeping the staged file and its
    /// cleanup guard — the external-writer arm: the writer (SQLite's
    /// `VACUUM INTO` opens the path itself) owns the file's content
    /// from here on. Nothing is written or removed; the handle simply
    /// closes, because an open handle is a Windows sharing violation
    /// waiting to happen at the later rename or link (the module's
    /// standing discipline). Idempotent.
    pub fn close_handle(&mut self) {
        self.file = None;
    }

    /// Publishes the staged file by renaming it onto `target` — §9.5
    /// steps 4 and 5 for a pathname site. Unix: one `rename(2)` by
    /// pathname, then the parent-folder fsync as a REPORTED step (the
    /// pipeline's own DirSync refusal — the rename has already landed
    /// when it fires, and the error says so). Windows: the module's
    /// own `replace_target` — `MoveFileExW` with
    /// `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH` and the
    /// §9.5 lock-retry schedule around it (a locked target is retried
    /// after 100, 300 and 900 ms, then fails typed).
    ///
    /// Consumes the staging file: on success the cleanup guard is
    /// disarmed (the staging path is the target's now); on failure the
    /// staged file is removed — explicitly, with the outcome riding in
    /// the error's `cleanup` field — and the target keeps its old
    /// content whole for every refusal up to and including the rename.
    /// The one step after the atomic transition is the Unix parent
    /// fsync: its failure reports [`WriteStep::DirSync`] with the
    /// target already holding the new content — the honest durability
    /// verdict, never a silent best-effort swallow (the divergence the
    /// audit's P2-6 row names).
    ///
    /// # Errors
    ///
    /// [`AtomicWriteError::WriteFailed`] with [`WriteStep::Replace`]
    /// (the rename refused) or [`WriteStep::DirSync`] (Unix only: the
    /// parent fsync refused, after the rename landed);
    /// [`AtomicWriteError::FileLocked`] on Windows when the target
    /// stayed locked through the whole §9.5 schedule. The vocabulary
    /// is the pipeline's own — each site maps it into its error shape.
    pub fn publish_by_rename(mut self, target: &Path) -> Result<(), AtomicWriteError> {
        // The handle closes before the rename: an open handle is a
        // Windows sharing violation waiting to happen.
        self.file = None;
        match replace_staged_by_rename(&self.path, target) {
            Ok(()) => {
                self.published = true;
                // §9.5 step 5 (Unix): the rename's directory entry must
                // survive a crash with the file — a reported step, not a
                // best-effort one. The fsync rides the module's step-5
                // helper (the DirSync fault point included) through a
                // pathname open of the target's parent: the honest
                // pathname-site arm of the anchored pipeline's handle
                // step (the module docs' platform note).
                #[cfg(unix)]
                if let Err(source) = sync_parent_of(target) {
                    return Err(AtomicWriteError::WriteFailed(WriteFailed {
                        step: WriteStep::DirSync,
                        path: parent_folder_label(target),
                        source,
                        // The rename landed and consumed the staging
                        // path: nothing is left to clean (the converged
                        // verdict).
                        cleanup: None,
                    }));
                }
                Ok(())
            }
            Err(refusal) => Err(self.failed(refusal, target)),
        }
    }

    /// Publishes the staged file under `target`'s name WITHOUT
    /// clobbering: a hard link, which refuses an occupied name on
    /// every supported platform (unlike a rename, which silently
    /// replaces) — the store's no-clobber contract preserved (D-557).
    /// After a successful link the staged name is a second link to
    /// the published inode — pure debris — and is removed
    /// best-effort (a scanner-held survivor is the site sweep's to
    /// collect; the copy is complete). Unix then runs §9.5 step 5 —
    /// the parent-folder fsync, reported like the rename arm's, so a
    /// durability fix to the shared step reaches this publisher too
    /// (a post-transition refusal: the copy is already published);
    /// Windows has no write-through flag for a hard link — the honest
    /// platform fact. The link attempt itself rides the §9.5
    /// lock-retry schedule on Windows (a fresh file a scanner briefly
    /// holds); Unix links bare — §10 pins the lock row to Windows, and
    /// a Unix link has no sharing violations to retry.
    ///
    /// # Errors
    ///
    /// [`AtomicWriteError::WriteFailed`] with [`WriteStep::Replace`]
    /// when the link refused for any other reason (the staged file
    /// was removed unless the removal was refused, `cleanup`), or with
    /// [`WriteStep::DirSync`] on Unix when the parent fsync refused
    /// after the link landed; on Windows an exhausted lock schedule is
    /// [`AtomicWriteError::FileLocked`]. An occupied target name is
    /// NOT an error: it answers [`PublishOutcome::NameTaken`] with
    /// nothing overwritten and the staged file removed.
    pub fn publish_no_clobber(mut self, target: &Path) -> Result<PublishOutcome, AtomicWriteError> {
        self.file = None;
        // The link attempt: the platform's retry discipline, the
        // module's own seam (rule 3 — the platform fact lives in the
        // cfg arms). The refusal type stays whole through the match so
        // the Windows lock-exhaustion classifies as `FileLocked`, not
        // as a collapsed plain OS error.
        #[cfg(windows)]
        let link =
            replace_with_lock_retries(|| std::fs::hard_link(&self.path, target), lock_retry_pause);
        #[cfg(unix)]
        let link: Result<(), ReplaceRefusal> =
            std::fs::hard_link(&self.path, target).map_err(ReplaceRefusal::Os);
        match link {
            Ok(()) => {
                self.published = true;
                // The staged name is the published inode's second link:
                // debris. Best-effort removal — a held link must not
                // fail a completed copy (the site's sweep collects the
                // leftover, the store's own posture).
                let _ = self.remove_staged();
                // §9.5 step 5 (Unix): the link's directory entry must
                // survive a crash with the file — the same reported
                // step the rename arm carries, so a durability fix to
                // it reaches THIS publisher too (the fourth publisher
                // joins, D-557 round 1). A failure here is
                // post-transition: the copy is published, the refusal
                // is the honest report, and a leftover staged name is
                // the sweep's. Windows has no write-through flag for a
                // hard link (`CreateHardLinkW` offers nothing a
                // rename's `MOVEFILE_WRITE_THROUGH` gives) — the honest
                // platform fact, behind the gate.
                #[cfg(unix)]
                if let Err(source) = sync_parent_of(target) {
                    let cleanup = self.remove_staged();
                    return Err(AtomicWriteError::WriteFailed(WriteFailed {
                        step: WriteStep::DirSync,
                        path: parent_folder_label(target),
                        source,
                        cleanup,
                    }));
                }
                Ok(PublishOutcome::Published)
            }
            Err(refusal) => {
                // The name was taken in the window between the caller's
                // check and the link: the verdict is the site's to
                // answer (the next name, the same-day answer); the
                // staged file's removal is the guard's (converged if it
                // raced away). Anything else — a Windows lock that
                // outlasted the §9.5 schedule included — classifies
                // through `failed` with the refusal type whole.
                if matches!(
                    &refusal,
                    ReplaceRefusal::Os(source) if source.kind() == io::ErrorKind::AlreadyExists
                ) {
                    return Ok(PublishOutcome::NameTaken);
                }
                Err(self.failed(refusal, target))
            }
        }
    }

    /// The failure path shared by both publishes: removes the staged
    /// file explicitly so the outcome rides in the error's `cleanup`
    /// field (the `Drop` after this is a converged no-op), then
    /// classifies the refusal into the pipeline's own vocabulary.
    fn failed(self, refusal: ReplaceRefusal, target: &Path) -> AtomicWriteError {
        let cleanup = self.remove_staged();
        match refusal {
            ReplaceRefusal::Os(source) => AtomicWriteError::WriteFailed(WriteFailed {
                step: WriteStep::Replace,
                path: target.to_owned(),
                source,
                cleanup,
            }),
            #[cfg(any(windows, test, feature = "fault-injection"))]
            ReplaceRefusal::Locked { source } => AtomicWriteError::FileLocked(FileLockedFailure {
                path: target.to_owned(),
                source,
                cleanup,
            }),
        }
    }

    /// §9.5 step 7's removal for the guard and the failure paths: a
    /// file that raced away is converged; a refused removal is
    /// returned so the error's `cleanup` field carries it.
    fn remove_staged(&self) -> Option<io::Error> {
        not_found_is_converged(std::fs::remove_file(&self.path))
    }
}

impl Drop for StagingFile {
    /// §9.5 step 7 as a guard: an unpublished staging file is a failed
    /// write's debris and removes itself — best-effort, because a
    /// `Drop` cannot report (a refused removal is the site sweep's to
    /// retry; a raced-away file is converged). The handle closes
    /// first: an open handle is a Windows sharing violation waiting to
    /// happen at the removal.
    fn drop(&mut self) {
        if self.published {
            return;
        }
        self.file = None;
        let _ = self.remove_staged();
    }
}

/// The default create closure of [`StagingFile::create`]: std's own
/// create-default posture (mode `0o666` before the umask on Unix),
/// `create_new` so a name collision is a typed error under the next
/// token, never a clobber.
fn create_default(path: &Path) -> io::Result<File> {
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
}

/// The owner-only create closure of
/// [`StagingFile::create_owner_only`] (Unix only; see that method's
/// docs for the mechanism and D-545): the creation mode is
/// [`crate::perms::OwnerOnlyMode::File`]'s own raw value — the one
/// owner of the literal — and the convergence chmod's failure cleans
/// up the created file rather than leaving a half-armed staging name.
#[cfg(unix)]
fn create_owner_only_mode(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;

    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(crate::perms::OwnerOnlyMode::File.raw_mode())
        .open(path)?;
    if let Err(source) = crate::perms::set_owner_only(path, crate::perms::OwnerOnlyMode::File) {
        drop(file);
        let _ = not_found_is_converged(std::fs::remove_file(path));
        return Err(source);
    }
    Ok(file)
}

/// [`StagingFile`]'s creation body: the same shape refusals
/// `write_with_anchor` makes ahead of any syscall (a bare relative
/// name has no folder to stage in; a nameless target cannot shape a
/// staging name), then the pipeline's shared token-collision loop
/// with a pathname `create_new` closure — the budget, the collision
/// classification, the exhaustion and the `TempCreate` fault point
/// are the loop's, shared with the whole-buffer pipeline.
fn stage_staging_file(
    target: &Path,
    create: fn(&Path) -> io::Result<File>,
) -> Result<StagingFile, AtomicWriteError> {
    let Some(folder) = target.parent().filter(|p| !p.as_os_str().is_empty()) else {
        return Err(AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::TempCreate,
            path: target.to_owned(),
            source: io::Error::new(
                io::ErrorKind::InvalidInput,
                "the target path has no parent folder to stage in",
            ),
            cleanup: None,
        }));
    };
    let file_name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());
    // The grammar validates before anything touches the filesystem
    // (the module's standing rule): the probe token is grammar-valid
    // and the name checks are token-independent.
    if let Some(name) = file_name.as_deref() {
        tmp_file_name(name, "00000000")
            .map_err(|source| AtomicWriteError::NameFailed { source })?;
    }
    let (file, _staging_name, path) =
        stage_with_token_budget(folder, file_name.as_deref(), target, |_name, path| {
            create(path)
        })?;
    Ok(StagingFile {
        file: Some(file),
        path,
        published: false,
    })
}

/// §9.5 step 4 for the rename publish: Unix one `rename(2)` by
/// pathname (with the module's `Replace` fault point — the same seam
/// the whole-buffer pipeline's arms use); Windows the module's own
/// [`replace_target`] — the full `MoveFileExW` write-through arm with
/// the §9.5 lock schedule. The refusal vocabulary is
/// [`replace_target`]'s.
fn replace_staged_by_rename(staging_path: &Path, target: &Path) -> Result<(), ReplaceRefusal> {
    #[cfg(unix)]
    {
        #[cfg(any(test, feature = "fault-injection"))]
        if let Some(source) =
            fault_injection::inject_atomic(fault_injection::AtomicStep::Replace, target)
        {
            return Err(ReplaceRefusal::Os(source));
        }
        std::fs::rename(staging_path, target).map_err(ReplaceRefusal::Os)
    }
    #[cfg(windows)]
    {
        replace_target(staging_path, target)
    }
}

/// §9.5 step 5 through a pathname open of the target's parent — the
/// streaming primitive's arm of the anchored pipeline's handle step
/// (see the module docs): the fsync itself rides the shared
/// [`sync_parent_folder`], DirSync fault point included. The open
/// follows today's pathname semantics, so the honest race of a
/// pathname site applies — a parent swapped between the rename and
/// this open syncs the entry at the new pathname ("Races are
/// honest"); the D-364 binding serves preflight-verified project
/// trees, which these sites' app-owned directories are not.
#[cfg(unix)]
fn sync_parent_of(target: &Path) -> io::Result<()> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "the target path has no parent folder to sync",
            )
        })?;
    let directory = File::open(parent)?;
    sync_parent_folder(&directory, target)
}

/// The parent-folder label of a DirSync refusal — the folder the
/// step was syncing (the target itself for the bare-name shape the
/// create already refuses; the label is for the error text only).
#[cfg(unix)]
fn parent_folder_label(target: &Path) -> PathBuf {
    target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_owned)
        .unwrap_or_else(|| target.to_owned())
}

/// The §9.5 retry loop's pause arm, shared by the Windows replace
/// schedule and the no-clobber link schedule: production sleeps the
/// calling thread; a test build's armed recorder consumes the pause
/// instead (the mock clock — the seam `replace_target` used to spell
/// inline). Windows-only, like every production caller of the
/// schedule's real loop (the Unix test channel records directly).
#[cfg(windows)]
fn lock_retry_pause(pause: std::time::Duration) {
    #[cfg(any(test, feature = "fault-injection"))]
    if fault_injection::record_lock_pause_if_armed(pause) {
        return;
    }
    std::thread::sleep(pause);
}

/// Step 3: write every byte and `sync_all` — the bytes the later
/// verification judges must be bytes the disk has accepted, not page
/// cache promises.
fn write_and_sync(mut staging_file: &File, contents: &[u8]) -> io::Result<()> {
    staging_file.write_all(contents)?;
    staging_file.sync_all()
}

/// Step 3 over the pipeline's source (T-650, D-621): stage the
/// bytes and report what landed — the `(byte count, digest)` the
/// streaming arm's pre-publish gate judges. The digest is `Some`
/// ONLY on the streaming arm, where the tee computes it while
/// writing: the buffer arm's step-6 digest is computed once, from
/// the handed-in slice, at the `expected_sha256_hex` site — a
/// second full hash here would be computed and discarded on
/// every buffer-arm write (round-1 review P2-1, pinned by
/// `stage_write_on_the_buffer_arm_reports_no_second_digest`).
/// Read failures surface as this step's `Err` on both arms.
fn stage_write(
    staging_file: &File,
    source: &mut WriteSource<'_>,
) -> io::Result<(u64, Option<String>)> {
    match source {
        WriteSource::Bytes(contents) => write_and_sync(staging_file, contents)
            .map(|()| (u64::try_from(contents.len()).unwrap_or(u64::MAX), None)),
        WriteSource::Streaming { reader, .. } => stream_write_and_sync(staging_file, &mut **reader)
            .map(|(total, digest)| (total, Some(digest))),
    }
}

/// Step 3's streaming arm: read `reader` to EOF in
/// [`DIGEST_CHUNK_BYTES`] chunks into the staging file, counting
/// bytes and feeding the incremental SHA-256 as they pass (memory
/// O(chunk) for a source of any size — no buffer ever grows to the
/// content), then `sync_all`. A read failure aborts the loop with
/// the OS error riding — the pipeline classifies it at the
/// `WriteSync` step like a staging write refusal.
fn stream_write_and_sync(
    mut staging_file: &File,
    reader: &mut dyn Read,
) -> io::Result<(u64, String)> {
    let mut hasher = Sha256Hex::new();
    let mut chunk = [0u8; DIGEST_CHUNK_BYTES];
    let mut total: u64 = 0;
    loop {
        let read = reader.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        staging_file.write_all(&chunk[..read])?;
        hasher.update(&chunk[..read]);
        total = total
            .checked_add(u64::try_from(read).unwrap_or(u64::MAX))
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    "the streamed content size overflowed u64",
                )
            })?;
    }
    staging_file.sync_all()?;
    Ok((total, hasher.finalize_hex()))
}

/// The next staging token: 8 lowercase hex characters. Production
/// draws through `temp_files::fresh_token` — the grammar's single
/// generator and counter, shared with the write-access probe (D-530;
/// see that module for the entropy story); tests may fix the sequence
/// to pin exact names.
fn next_token() -> String {
    #[cfg(any(test, feature = "fault-injection"))]
    {
        if let Some(token) = fault_injection::next_fixed_token() {
            return token;
        }
    }
    crate::temp_files::fresh_token(crate::temp_files::clock_nanos())
}

/// Step 2's Unix mode copy: the replaced file keeps the rights of the
/// file it replaces (`fchmod` on the staging handle, which no umask
/// applies to — the copied mode lands exactly). The entry is read
/// with `statat` `AT_SYMLINK_NOFOLLOW` under the anchored parent, and
/// the copy is the full permission mask, faithfully — with the
/// kernel's own limits, not the module's: the Linux killpriv policy
/// strips setuid/setgid from any file at write time (a security
/// guarantee no writer can bypass — the staging file is written after
/// the chmod), while the sticky bit and the plain rwx bits ride
/// along.
#[cfg(unix)]
fn copy_existing_mode(
    parent: &File,
    target_name: &std::ffi::OsStr,
    staging_file: &File,
    staging_path: &Path,
) -> Result<(), WriteFailed> {
    use rustix::fs::{AtFlags, FileType, Mode, fchmod, statat};

    // The no-follow stat: the entry the rename will replace is judged
    // AS ITSELF. A NotFound is the creation posture (D-242's
    // vanished-target note — rename(2) recreates a missing
    // destination); a SYMLINK entry is the same posture (D-364
    // reading 6: the rename replaces the link entry, and the followed
    // file's mode — or the link's own 0o777 — would widen the
    // replacement's rights past anything the old entry granted); any
    // other refusal is the mode copy's own failure.
    let mode = match statat(parent, target_name, AtFlags::SYMLINK_NOFOLLOW) {
        Ok(stat) => {
            if FileType::from_raw_mode(stat.st_mode).is_symlink() {
                return Ok(());
            }
            Mode::from_raw_mode(stat.st_mode)
        }
        Err(source) if io::Error::from(source).kind() == io::ErrorKind::NotFound => {
            return Ok(());
        }
        Err(source) => {
            return Err(WriteFailed {
                step: WriteStep::ModeCopy,
                path: staging_path.to_owned(),
                source: io::Error::from(source),
                cleanup: None,
            });
        }
    };
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::ModeCopy, staging_path)
    {
        return Err(WriteFailed {
            step: WriteStep::ModeCopy,
            path: staging_path.to_owned(),
            source,
            cleanup: None,
        });
    }
    fchmod(staging_file, mode).map_err(|source| WriteFailed {
        step: WriteStep::ModeCopy,
        path: staging_path.to_owned(),
        source: io::Error::from(source),
        cleanup: None,
    })
}

/// How §9.5 step 4 refused: the plain OS error of a non-lock failure
/// — and of EVERY failure the Unix arm produces (the retry discipline
/// is Windows-only) — or the lock that outlasted the whole §9.5
/// schedule. The distinction is §10's: `E_WRITE_FAILED` vs
/// `E_FILE_LOCKED`.
#[derive(Debug)]
enum ReplaceRefusal {
    /// One OS refusal, unretried: any non-lock error, and every Unix
    /// replace error whatever its raw code.
    Os(io::Error),
    /// Windows: the target stayed locked (sharing violation or access
    /// denied) through all of §9.5 step 4's retries. `source` is the
    /// last OS refusal; the retry count is the schedule's own length
    /// and is not carried (D-541 — a constant member would repeat
    /// the type cannot vary). Test builds compile the variant on
    /// Unix too — the simulated locked replace drives the real loop
    /// there (see `faults`).
    #[cfg(any(windows, test, feature = "fault-injection"))]
    Locked { source: io::Error },
}

/// Step 4, the Unix arm: one `renameat(2)` under the anchored parent
/// — both operands are single-component names, so the call contains
/// no path traversal at all and cannot be redirected by a swap of any
/// pathname — no retries (§10's `E_FILE_LOCKED` row is pinned to
/// Windows, and rename(2) has no sharing violations to retry).
/// Whatever the raw code, the refusal is the plain OS fact.
#[cfg(unix)]
fn replace_target(
    parent: &File,
    staging_name: &std::ffi::OsStr,
    target_name: &std::ffi::OsStr,
    _staging_path: &Path,
    _target: &Path,
) -> Result<(), ReplaceRefusal> {
    use rustix::fs::renameat;

    #[cfg(any(test, feature = "fault-injection"))]
    if fault_injection::locked_replace_is_armed() {
        // The retry-mechanics test channel: the SAME §9.5 loop the
        // Windows arm runs, driven by a simulated locked replace and
        // the recording clock, so the pipeline-level `E_FILE_LOCKED`
        // path (typed refusal, staging cleanup, original intact) runs
        // on the Linux legs — a real sharing violation needs a
        // Windows handle, and T-F8's test owns that on the CI leg.
        // The channel's eventual success is the pathname twin
        // `perform_replace` (the fixtures it runs on are stable
        // trees, where the two spellings answer the same file).
        return replace_with_lock_retries(
            || fault_injection::simulated_lock_attempt(_staging_path, _target),
            fault_injection::record_lock_pause,
        );
    }
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::Replace, _target)
    {
        return Err(ReplaceRefusal::Os(source));
    }
    renameat(parent, staging_name, parent, target_name)
        .map_err(|source| ReplaceRefusal::Os(io::Error::from(source)))
}

/// Step 4, the Windows arm: §9.5's retry discipline around one raw
/// `MoveFileExW` attempt — a sharing violation
/// (`ERROR_SHARING_VIOLATION`) or access denial
/// (`ERROR_ACCESS_DENIED`) is retried after the pauses of
/// [`LOCK_RETRY_PAUSES_MS`] (100, 300, 900 ms; three retries after
/// the initial attempt), a target still locked after the third retry
/// is [`ReplaceRefusal::Locked`] (§10 `E_FILE_LOCKED`), and any other
/// refusal surfaces immediately.
#[cfg(windows)]
fn replace_target(staging_path: &Path, target: &Path) -> Result<(), ReplaceRefusal> {
    #[cfg(any(test, feature = "fault-injection"))]
    if fault_injection::locked_replace_is_armed() {
        // The simulated-lock channel (see the Unix arm): the schedule
        // and its classification run against injected refusals with
        // the recording clock, no real sleeping.
        return replace_with_lock_retries(
            || fault_injection::simulated_lock_attempt(staging_path, target),
            fault_injection::record_lock_pause,
        );
    }
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::Replace, target)
    {
        return Err(ReplaceRefusal::Os(source));
    }
    replace_with_lock_retries(|| perform_replace(staging_path, target), lock_retry_pause)
}

/// §9.5 step 4's retry schedule: the pause before each of the three
/// retries of a locked Windows replace, in milliseconds. Compiled on
/// every platform (D-548, CI 48872798520): the loop that walks it
/// still runs only where §9.5 step 4 retries — Windows production,
/// and the test/fault-injection channel that drives the loop on Unix
/// — but [`FileLockedFailure`]'s `Display` reads the schedule's
/// length, and that variant is public API compiled everywhere
/// (D-541). The const is plain data with no behavior to gate; the
/// cfg gates stay on the code that sleeps and classifies.
const LOCK_RETRY_PAUSES_MS: [u64; 3] = [100, 300, 900];

/// `ERROR_SHARING_VIOLATION`: another process holds the target open
/// without `FILE_SHARE_DELETE` — the editor/antivirus shape of §10's
/// `E_FILE_LOCKED` row. On Windows the value is windows-sys's own
/// named constant, not a hand-copied number: the crate's
/// `Win32_Storage_FileSystem` feature transitively enables
/// `Win32_Foundation` (the windows-sys 0.61.2 feature closure —
/// FileSystem → Storage → Win32 → Foundation, the windows-sys
/// manifest's own features table; verified by `cargo tree -e features
/// --target x86_64-pc-windows-msvc`, T-604/D-538 — which disproved
/// the D-099-era "Foundation is not enabled" premise an earlier
/// spelling of this comment carried).
/// The Unix test/fault-injection channel drives the same loop with
/// refusals injected by raw number — no target but Windows names a
/// Win32 code, and windows-sys itself is target-gated — so the
/// non-Windows spelling stays the literal the tests' external-vector
/// pins use (32; [`ERROR_ACCESS_DENIED`] is 5).
#[cfg(windows)]
const ERROR_SHARING_VIOLATION: i32 = windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION as i32;
#[cfg(all(not(windows), any(test, feature = "fault-injection")))]
const ERROR_SHARING_VIOLATION: i32 = 32;

/// `ERROR_ACCESS_DENIED`: the target's ACL or attributes refuse the
/// delete-on-replace; §9.5 step 4 retries it alongside the sharing
/// violation. Same spelling note as [`ERROR_SHARING_VIOLATION`].
#[cfg(windows)]
const ERROR_ACCESS_DENIED: i32 = windows_sys::Win32::Foundation::ERROR_ACCESS_DENIED as i32;
#[cfg(all(not(windows), any(test, feature = "fault-injection")))]
const ERROR_ACCESS_DENIED: i32 = 5;

/// Whether `source` is one of §9.5 step 4's two retried lock
/// refusals, by raw Win32 code. Deliberately exactly the spec's two:
/// `ERROR_LOCK_VIOLATION` (33, byte-range locks) is not in the set
/// the spec names.
#[cfg(any(windows, test, feature = "fault-injection"))]
fn is_lock_refusal(source: &io::Error) -> bool {
    matches!(
        source.raw_os_error(),
        Some(ERROR_SHARING_VIOLATION) | Some(ERROR_ACCESS_DENIED)
    )
}

/// §9.5 step 4's retry discipline, written platform-neutral so the
/// Linux legs can drive it: `attempt` runs once, and while it refuses
/// with a lock code, again after each pause of
/// [`LOCK_RETRY_PAUSES_MS`] — one initial attempt plus at most three
/// retries. `pause` is the sleep seam: production sleeps the calling
/// thread, tests record the duration (the mock clock). The attempt's
/// success value rides the loop unchanged (the write pipeline's `T`
/// is `()`; the shared removal helper's is the operation's own —
/// T-596/D-562 generalized it).
///
/// A refusal that is not a lock code ends the loop immediately as
/// [`ReplaceRefusal::Os`] — including one that arrives after lock
/// refusals: the honest latest fact, never masked as exhausted locks.
/// A lock that outlasts the whole schedule is
/// [`ReplaceRefusal::Locked`] with the last OS refusal; a success at
/// any attempt returns at once and waits no further.
#[cfg(any(windows, test, feature = "fault-injection"))]
fn replace_with_lock_retries<T>(
    mut attempt: impl FnMut() -> io::Result<T>,
    mut pause: impl FnMut(std::time::Duration),
) -> Result<T, ReplaceRefusal> {
    let mut outcome = attempt();
    for pause_ms in LOCK_RETRY_PAUSES_MS {
        match outcome {
            Ok(value) => return Ok(value),
            Err(source) if is_lock_refusal(&source) => {}
            Err(source) => return Err(ReplaceRefusal::Os(source)),
        }
        pause(std::time::Duration::from_millis(pause_ms));
        outcome = attempt();
    }
    match outcome {
        Ok(value) => Ok(value),
        Err(source) if is_lock_refusal(&source) => Err(ReplaceRefusal::Locked { source }),
        Err(source) => Err(ReplaceRefusal::Os(source)),
    }
}

/// The §9.5 transient-hold ladder as a shared primitive for the
/// crates that touch files outside this crate's own pipeline: the
/// store's backup-copy plumbing (the debris sweep, the daily-copy
/// removal, the retention prunes) and the app's sync pipeline (the
/// discarded-copy sweep) — the removals §9.5's backoff exists for,
/// spelled once instead of mirrored (the 2026-12-10 audit's P2-5;
/// the store→fs edge of the T-610/D-557 ruling carries it, D-562).
///
/// `op` runs once; on Windows a refusal that `is_lock_refusal`
/// names (a sharing violation or an access denial — the scanner or
/// editor hold of a freshly touched file) is retried after each
/// pause of [`LOCK_RETRY_PAUSES_MS`], the last error returned when
/// the schedule is spent or the refusal was never a hold. On every
/// other platform `op` runs exactly once, whatever its raw code:
/// there is no Win32 sharing violation to retry, and raw 32 and 5
/// are EPIPE and EIO there — I/O facts, never holds (rule 3; the
/// audit's finding was this match spelled un-gated in two crates).
///
/// The loop arm is Windows-only DELIBERATELY — unlike the
/// fault-injection channel above, which lets the Linux legs drive
/// the write pipeline's Unix-unreachable loop, this helper is
/// production-reachable from platform-neutral code, so its test
/// builds must answer exactly what the shipped binary answers on
/// each platform (D-562's reading 2: a workspace test invocation
/// unifies the `fault-injection` feature on, which would otherwise
/// make every test build retry raw codes production never retries).
///
/// The exhaustion-vs-Os distinction the write pipeline keeps
/// (`ReplaceRefusal`, §10's `E_FILE_LOCKED` vs `E_WRITE_FAILED`)
/// is not these callers' vocabulary: every removal site's documented
/// contract is "the last error is returned", so both refusal arms
/// map onto it. Policy the CALLER owns — such as phase 2's
/// "a raced-away copy is converged" D-091 arm — belongs in `op`
/// itself, where it runs per attempt.
pub fn retry_transient_holds<T>(op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    #[cfg(windows)]
    {
        match replace_with_lock_retries(op, lock_retry_pause) {
            Ok(value) => Ok(value),
            Err(ReplaceRefusal::Os(source)) => Err(source),
            Err(ReplaceRefusal::Locked { source }) => Err(source),
        }
    }
    #[cfg(not(windows))]
    {
        let mut op = op;
        op()
    }
}

/// The pathname rename twin of the production replace (the Unix
/// arm): the simulated-lock test channel's eventual success
/// (`fault_injection::simulated_lock_attempt`), never production —
/// the pipeline's real §9.5 step-4 call is the fd-bound
/// [`replace_target`] `renameat` under the anchored parent. The
/// fixtures the channel runs on are stable trees, so the pathname and
/// fd-bound spellings answer the same file there. Compiled only
/// where its caller is (the fault-injection cfg); on Windows
/// [`perform_replace`] below IS the production replace.
#[cfg(all(unix, any(test, feature = "fault-injection")))]
pub(crate) fn perform_replace(staging_path: &Path, target: &Path) -> io::Result<()> {
    std::fs::rename(staging_path, target)
}

/// One raw §9.5 step-4 attempt, no retries — the direct
/// `MoveFileExW(REPLACE_EXISTING | WRITE_THROUGH)` call. std's own
/// `fs::rename` is `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`
/// only (verified in the toolchain's std source,
/// `sys/fs/windows.rs`), so the spec-pinned write-through needs the
/// direct call — the crate's second owner-sanctioned FFI call after
/// D-089's free-space probe, same discipline (D-095). The retry loop
/// around it is [`replace_target`]'s Windows arm; this function is
/// the single unsynchronized syscall. `pub(crate)` for the same
/// reason as the Unix arm (the simulated locked replace).
#[cfg(windows)]
pub(crate) fn perform_replace(staging_path: &Path, target: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{
        MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
    };

    // The wide buffers must outlive the call (see the SAFETY
    // comment): named locals, never temporaries in the call. The
    // buffer builder is the crate's one `wide_path`
    // (`free_space`'s, D-552 reading 6).
    let old_w = crate::free_space::wide_path(staging_path);
    let new_w = crate::free_space::wide_path(target);
    // SAFETY: `MoveFileExW(lpExistingFileName: LPCWSTR,
    // lpNewFileName: LPCWSTR, dwFlags: DWORD) -> BOOL` — one call, no
    // retained state, no callbacks (`extern "system"` ABI,
    // Kernel32). The Microsoft contract (fileapi.h) and how each
    // invariant is met:
    // 1. Both name parameters must be valid NUL-terminated wide
    //    strings for the duration of the call — `old_w`/`new_w` are
    //    exactly that (`wide_path` appends the terminator), their
    //    buffers stay alive and unmutated across the call (borrowed
    //    `as_ptr()` only), and `PCWSTR` is `*const u16`, the element
    //    type.
    // 2. `dwFlags` is a plain value: the two §9.5-pinned constants,
    //    nothing to validate.
    // 3. The function writes no caller memory and retains no
    //    handles; the staging file's own handle was dropped before
    //    this step, so no self-inflicted sharing violation exists.
    // 4. On failure the reason is in `GetLastError` — read in the
    //    very next statement (`io::Error::last_os_error()`) before
    //    anything can overwrite it, and returned whole for the retry
    //    loop's lock classification.
    let ok = unsafe {
        MoveFileExW(
            old_w.as_ptr(),
            new_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

/// Step 5 (Unix): `fsync` the anchored parent HANDLE so the rename's
/// directory entry survives a crash in the window after the replace —
/// the durability §9.5 step 5 pins for Unix. The same handle the
/// write operated through, not a fresh pathname open of the folder: a
/// folder renamed away mid-write is still synced (the handle follows
/// the inode), and no pathname re-resolution happens here. On
/// Windows std cannot open a directory at all, and the spec pins the
/// step to Unix (`MOVEFILE_WRITE_THROUGH` carries the intent there).
#[cfg(unix)]
fn sync_parent_folder(parent: &File, _target: &Path) -> io::Result<()> {
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::DirSync, _target)
    {
        return Err(source);
    }
    parent.sync_all()
}

/// Step 6's read side (the Unix fd-relative arm): the settled target
/// is re-opened `openat` `O_NOFOLLOW` under the anchored parent — the
/// entry the rename just created; an entry swapped to a symlink in
/// the rename→verify window is refused (ELOOP) rather than read
/// through — and streamed back in fixed chunks. An injected refusal of
/// the read surfaces as [`VerifyMismatch::Unreadable`] at the call
/// site, which owns the §9.5 step it failed.
#[cfg(unix)]
fn read_back_digest(
    parent: &File,
    target_name: &std::ffi::OsStr,
    _target: &Path,
) -> io::Result<String> {
    use rustix::fs::{Mode, OFlags, openat};

    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::VerifyRead, _target)
    {
        return Err(source);
    }
    let mut file = File::from(
        openat(
            parent,
            target_name,
            OFlags::RDONLY | OFlags::NOFOLLOW,
            Mode::empty(),
        )
        .map_err(io::Error::from)?,
    );
    digest_reader(&mut file)
}

/// Step 6's read side (the Windows arm): the plain pathname re-open —
/// no dir-handle-relative open exists in the crate's Win32 surface
/// (the module docs' platform fact).
#[cfg(windows)]
fn read_back_digest(target: &Path) -> io::Result<String> {
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) =
        fault_injection::inject_atomic(fault_injection::AtomicStep::VerifyRead, target)
    {
        return Err(source);
    }
    let mut file = File::open(target)?;
    digest_reader(&mut file)
}

/// The SHA-256 of the bytes handed in — the §9.5 step-6 expected
/// value. Pure: no I/O, so it can only describe the input.
fn sha256_hex_of(contents: &[u8]) -> String {
    let mut hasher = Sha256Hex::new();
    hasher.update(contents);
    hasher.finalize_hex()
}

/// The staging file's removal access (§9.5 step 7): the anchored
/// parent handle and the in-directory name on Unix, the joined path
/// on Windows — the platform's own pipeline shape (see the module
/// docs).
#[cfg(unix)]
struct StagingRemoval<'a> {
    /// The handle the staging file was created under.
    parent: &'a File,
    /// The staging file's name inside that directory.
    name: &'a std::ffi::OsStr,
}

/// The staging file's removal access, the Windows arm: the joined
/// path (no dir-handle-relative unlink exists in the crate's Win32
/// surface).
#[cfg(windows)]
struct StagingRemoval<'a> {
    /// The staging file's path.
    path: &'a Path,
}

/// Removes a failed run's staging file (§9.5 step 7): a staging file
/// that raced away is converged, not a failure; a refused removal is
/// returned so the caller carries it (the sweep will retry the
/// leftover under the same grammar, T-F2). The Unix arm unlinks
/// through the anchored handle — the cleanup cannot be redirected
/// anywhere the write itself could not go — and both arms share the
/// crate's [`not_found_is_converged`] classification.
#[cfg(unix)]
fn remove_staging(staging: StagingRemoval<'_>) -> Option<io::Error> {
    use rustix::fs::{AtFlags, unlinkat};

    not_found_is_converged(
        unlinkat(staging.parent, staging.name, AtFlags::empty()).map_err(io::Error::from),
    )
}

/// Removes a failed run's staging file, the Windows arm (§9.5 step
/// 7): the plain pathname removal, through the shared
/// [`not_found_is_converged`] classification.
#[cfg(windows)]
fn remove_staging(staging: StagingRemoval<'_>) -> Option<io::Error> {
    not_found_is_converged(std::fs::remove_file(staging.path))
}

/// Fails the pipeline after a write-path step refused: removes the
/// staging file, then classifies — a no-space refusal
/// (`io::ErrorKind::StorageFull` or `io::ErrorKind::QuotaExceeded`)
/// is the §10 write-time `E_DISK_FULL` even though it came from the
/// OS mid-write, everything else is `E_WRITE_FAILED` with the step
/// named. The mid-write `DiskFull`
/// verdict reports the TARGET (§10's "path" is the project fact, and
/// the staging file it just deleted must not be the logged path);
/// `WriteFailed` keeps the path the failed step operated on.
fn abort(
    failure: WriteFailed,
    target: &Path,
    staging: StagingRemoval<'_>,
    required: u64,
) -> AtomicWriteError {
    let cleanup = remove_staging(staging);
    let WriteFailed {
        step,
        path,
        source,
        cleanup: _,
    } = failure;
    if is_no_space(source.kind()) {
        return AtomicWriteError::DiskFull(DiskFullFailure {
            path: target.to_owned(),
            step: Some(step),
            free: None,
            required,
            source: Some(source),
            cleanup,
        });
    }
    AtomicWriteError::WriteFailed(WriteFailed {
        step,
        path,
        source,
        cleanup,
    })
}

/// The §10 no-space conditions of an `io::ErrorKind` — the kinds the
/// write pipeline answers `E_DISK_FULL` with (D-554): std maps
/// `ENOSPC` to [`io::ErrorKind::StorageFull`] on every Unix and
/// `EDQUOT` to [`io::ErrorKind::QuotaExceeded`]
/// (`sys/io/error/unix.rs:149,159`), Windows spells the same pair
/// `ERROR_DISK_FULL | ERROR_HANDLE_DISK_FULL` and
/// `ERROR_DISK_QUOTA_EXCEEDED` (`sys/io/error/windows.rs:56-58`) —
/// an exhausted quota is §10's "No space … on the project volume
/// during the write" exactly as much as an exhausted volume, so the
/// kind-level check is portable and needs no cfg gate. Recovery's
/// wire classification delegates to this predicate (D-554 reading
/// 2's follow-up, T-652) — the set is spelled here, once.
pub fn is_no_space(kind: io::ErrorKind) -> bool {
    matches!(
        kind,
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded
    )
}

/// Step 4's failure path: removes the staging file, then classifies —
/// an exhausted Windows lock schedule is §10's `E_FILE_LOCKED`
/// ([`AtomicWriteError::FileLocked`]); any other refusal goes through
/// [`abort`] (a no-space refusal is the write-time `E_DISK_FULL`,
/// everything else `E_WRITE_FAILED` with the step named).
fn abort_replace(
    refusal: ReplaceRefusal,
    target: &Path,
    staging: StagingRemoval<'_>,
    required: u64,
) -> AtomicWriteError {
    match refusal {
        ReplaceRefusal::Os(source) => abort(
            WriteFailed {
                step: WriteStep::Replace,
                path: target.to_owned(),
                source,
                cleanup: None,
            },
            target,
            staging,
            required,
        ),
        #[cfg(any(windows, test, feature = "fault-injection"))]
        ReplaceRefusal::Locked { source } => {
            let cleanup = remove_staging(staging);
            AtomicWriteError::FileLocked(FileLockedFailure {
                path: target.to_owned(),
                source,
                cleanup,
            })
        }
    }
}

/// Which §9.5 pipeline step refused — the fact §10's log line carries
/// next to the OS error ("every error is written to the log with its
/// code, project, path, and OS code").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteStep {
    /// Binding the write to the verified parent directory (D-364's
    /// anchor, before §9.5 step 2 begins): the no-follow walk of the
    /// canonical parent chain (Unix), or the chain's canonical-form
    /// re-verification (Windows). A component swapped to a symlink
    /// (ELOOP), a moved or missing one (ENOENT/ENOTDIR), or a
    /// canonical divergence answers here — nothing was touched.
    /// Caller-named parent opens ride [`WriteStep::TempCreate`]
    /// instead: nothing is being verified on that policy.
    Anchor,
    /// Creating the staging file (§9.5 step 2): a missing folder (the
    /// T-F7 shape), an unwritable one, or an exhausted token budget.
    TempCreate,
    /// Copying the existing target's Unix mode onto the staging file
    /// (§9.5 step 2; Unix only — the variant is never produced on
    /// Windows).
    ModeCopy,
    /// Writing the bytes and `sync_all`-ing them (§9.5 step 3).
    WriteSync,
    /// The replace rename itself (§9.5 step 4).
    Replace,
    /// The parent-folder `fsync` (§9.5 step 5; Unix only).
    DirSync,
}

impl fmt::Display for WriteStep {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = match self {
            WriteStep::Anchor => "anchoring the write to the target's folder",
            WriteStep::TempCreate => "creating the staging file",
            WriteStep::ModeCopy => "copying the file mode",
            WriteStep::WriteSync => "writing the staging file",
            WriteStep::Replace => "replacing the target",
            WriteStep::DirSync => "syncing the folder",
        };
        f.write_str(text)
    }
}

/// The failure data of a write-path step that refused (§10
/// `E_WRITE_FAILED`): the step, the path it was operating on (the
/// staging path for the staging steps, the target for the replace,
/// the folder for the folder sync — one meaning per step, both
/// mode-copy failures name the staging path), the OS error, and
/// whether the §9.5 step-7 cleanup succeeded.
#[derive(Debug)]
pub struct WriteFailed {
    /// Which pipeline step refused.
    pub step: WriteStep,
    /// The path the failed step was operating on.
    pub path: PathBuf,
    /// The OS failure, carrying the raw error code.
    pub source: io::Error,
    /// The staging-file removal outcome: `None` = removed (or nothing
    /// existed yet — the staging create's own failures), `Some` = the
    /// staging file is still on disk and the sweep's retry owns it.
    pub cleanup: Option<io::Error>,
}

/// The failure data of §10's `E_FILE_LOCKED`: a Windows target that
/// stayed locked through all of §9.5 step 4's retries.
///
/// The refusal's step and retry count are the module's own
/// constants, not fields (D-541): the lock is a REPLACE-step fact —
/// the field was always [`WriteStep::Replace`] — and the schedule's
/// three retries ([`LOCK_RETRY_PAUSES_MS`]) always ran before this
/// failure exists, so carrying them as fields repeated constants the
/// type cannot vary. The `Display` spells both from the same facts.
#[derive(Debug)]
pub struct FileLockedFailure {
    /// The locked target path the replace was retried on.
    pub path: PathBuf,
    /// The last OS refusal (`ERROR_SHARING_VIOLATION` or
    /// `ERROR_ACCESS_DENIED`), carrying the raw code for the §10 log
    /// line.
    pub source: io::Error,
    /// The staging-file removal outcome, identical in meaning to
    /// [`WriteFailed::cleanup`].
    pub cleanup: Option<io::Error>,
}

/// The failure data of the §10 write-time `E_DISK_FULL`: what was
/// demanded, what was available (when the pre-write check could
/// answer), and the OS refusal when the verdict came from the write
/// path instead.
#[derive(Debug)]
pub struct DiskFullFailure {
    /// The target file the write demanded space for (§10's log fact —
    /// never the staging file, even when the OS refusal came from a
    /// step that was operating on it).
    pub path: PathBuf,
    /// The step the OS refusal came from, when the verdict came from
    /// the write path; `None` for the pre-write check's shortage
    /// verdict (no step had run yet).
    pub step: Option<WriteStep>,
    /// The free bytes the pre-write source reported, when it could
    /// answer; `None` when the verdict came from the OS refusing a
    /// write-path step (`source`) and no probe number exists.
    pub free: Option<u64>,
    /// The byte count the verdict demanded when it fired: exactly
    /// the content's length on the buffer arm, the caller's
    /// expected size on the streaming arm (§9.4's 20% margin
    /// belongs to the backup-volume check; no margin is pinned
    /// for the write). On a MID-WRITE verdict this is the demand,
    /// not the bytes actually attempted — a streaming source that
    /// overruns its expectation and exhausts the disk mid-write
    /// reports the expectation here (round-1 review P3-2).
    pub required: u64,
    /// The OS no-space refusal (`ENOSPC` / `StorageFull`, or the
    /// quota twin `EDQUOT` / `QuotaExceeded` — D-554) when the
    /// verdict came from the write path; `None` for the pre-write
    /// check's shortage verdict.
    pub source: Option<io::Error>,
    /// The staging-file removal outcome, identical in meaning to
    /// [`WriteFailed::cleanup`] (`None` for the pre-write check —
    /// nothing existed yet).
    pub cleanup: Option<io::Error>,
}

/// The failure data of a verification that did not match: what was
/// expected, and what was actually measured — at §9.5 step 6 (the
/// re-read of the settled target) or at the streaming entry's
/// pre-publish gate (the tee's facts over the staged bytes,
/// T-650/D-621). The shape mirrors `backup::VerifyFailed` — one
/// expectation pair, one measured mismatch, one cleanup outcome.
#[derive(Debug)]
pub struct VerifyFailed {
    /// The target path that was (to be) written.
    pub path: PathBuf,
    /// The expected size in bytes: the handed-in content's length,
    /// or the streaming caller's expected size.
    pub expected_size: u64,
    /// The expected digest: the SHA-256 of the bytes handed in, or
    /// the streaming caller's expected digest, 64 lowercase hex
    /// characters.
    pub expected_sha256_hex: String,
    /// What the check actually measured.
    pub mismatch: VerifyMismatch,
    /// The staging-file removal outcome on the pre-publish arm
    /// (`None` = removed, or already raced away; `Some` = still on
    /// disk for the sweep). Always `None` on the post-publish
    /// step-6 arm: the rename consumed the staging path, so no
    /// staging file exists to remove there.
    pub cleanup: Option<io::Error>,
}

/// What a verification measured, when it did not match.
#[derive(Debug)]
pub enum VerifyMismatch {
    /// The measured byte count differs from the expected size —
    /// the streaming pre-publish gate's size arm (T-650/D-621;
    /// the buffer arm's step-6 check compares digests only, its
    /// size being known a priori). The digest was still fed
    /// during the tee; the size verdict is reported first,
    /// BKP-010's order.
    Size {
        /// The measured size in bytes.
        actual_size: u64,
    },
    /// The bytes hash differently — on the step-6 arm the settled
    /// content is not what this run wrote (corruption, or an
    /// external editor inside the rename→verify window); on the
    /// pre-publish arm the staged (tee'd) bytes are not the
    /// expected content.
    Digest {
        /// The digest of the bytes measured, 64 lowercase hex
        /// characters.
        actual_sha256_hex: String,
    },
    /// The subject could not be opened or read to the end for the
    /// check at all.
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

/// Why an atomic write failed (typed, hand-rolled per the crate's
/// error posture, D-017/D-084: no error-crate dependency; the §10
/// code mapping happens in the command layer from these facts).
#[derive(Debug)]
pub enum AtomicWriteError {
    /// The target's file name cannot shape a staging name (not a
    /// single plain file name — separators, NUL, `.`/`..`): nothing
    /// was created, and no spelling the sweep matches could ever
    /// have been produced.
    NameFailed {
        /// The staging-name builder's typed refusal.
        source: TmpNameError,
    },
    /// No space on the project volume (§10's write-time
    /// `E_DISK_FULL`): the pre-write check's shortage verdict, or the
    /// OS refusing a write-path step with no space.
    DiskFull(DiskFullFailure),
    /// A pipeline step refused (§10 `E_WRITE_FAILED`); the staging
    /// file was removed unless the removal itself was refused.
    WriteFailed(WriteFailed),
    /// The target is locked by another process (§10 `E_FILE_LOCKED`;
    /// Windows only): the §9.5 step-4 replace was refused with a
    /// sharing violation or access denied through all three retries
    /// (100/300/900 ms). The staging file was removed unless the
    /// removal itself was refused (`cleanup`); the target keeps its
    /// old content whole. Unix never produces this variant — §10
    /// pins the row to Windows.
    FileLocked(FileLockedFailure),
    /// A verification failed (§10 `E_VERIFY_FAILED`): the §9.5
    /// step-6 re-read check (the file holds the new, unverified
    /// content and is deliberately not deleted — the remedy is
    /// the backup copy), or the streaming entry's pre-publish
    /// gate (the staged bytes were not the expected content; the
    /// staging file was removed unless refused, and the target
    /// keeps its old content whole).
    VerifyFailed(VerifyFailed),
}

impl AtomicWriteError {
    /// The I/O error behind the failure, for the caller's log line
    /// (`ErrorDetails::from_io_error` in the app layer consumes the
    /// same shape as the sibling modules' errors). `None` where no
    /// OS call failed (the name refusal; the pre-write shortage
    /// verdict; the digest mismatch).
    pub fn io_error(&self) -> Option<&io::Error> {
        match self {
            AtomicWriteError::NameFailed { .. } => None,
            AtomicWriteError::DiskFull(failed) => failed.source.as_ref(),
            AtomicWriteError::WriteFailed(failed) => Some(&failed.source),
            AtomicWriteError::FileLocked(failed) => Some(&failed.source),
            AtomicWriteError::VerifyFailed(failed) => failed.mismatch.io_error(),
        }
    }

    /// The raw OS error code, the §10 log fact (see `os_code_of`);
    /// `None` where no OS call failed.
    pub fn os_code(&self) -> Option<i32> {
        os_code_of(self.io_error())
    }
}

impl fmt::Display for AtomicWriteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AtomicWriteError::NameFailed { source } => {
                write!(f, "the staging name was refused: {source}")
            }
            AtomicWriteError::DiskFull(failed) => {
                match (failed.free, &failed.source) {
                    // The pre-write verdict: both numbers are facts.
                    (Some(free), None) => write!(
                        f,
                        "not enough space on the volume of {}: {free} bytes available, {} required",
                        failed.path.display(),
                        failed.required
                    ),
                    // The mid-write verdict has no probe numbers: the
                    // OS error is the fact.
                    (_, Some(source)) => write!(
                        f,
                        "no space left while writing {}: {source}",
                        failed.path.display()
                    ),
                    // Both absent is not a shape the pipeline produces
                    // (one of the two is always set); the arm keeps
                    // the Display total without panicking on a
                    // hand-built value.
                    (None, None) => write!(
                        f,
                        "no space left for {}: {} bytes required",
                        failed.path.display(),
                        failed.required
                    ),
                }?;
                if let Some(cleanup) = &failed.cleanup {
                    write!(f, "; the staging file could not be removed: {cleanup}")?;
                }
                Ok(())
            }
            AtomicWriteError::WriteFailed(failed) => {
                write!(
                    f,
                    "the atomic write failed while {} {}: {}",
                    failed.step,
                    failed.path.display(),
                    failed.source
                )?;
                if let Some(cleanup) = &failed.cleanup {
                    write!(f, "; the staging file could not be removed: {cleanup}")?;
                }
                Ok(())
            }
            AtomicWriteError::FileLocked(failed) => {
                // The step and the retry count are the module's own
                // constants (D-541 — the struct carries no such
                // fields): the lock is a replace-step fact, and the
                // schedule's length is the retries that always ran.
                write!(
                    f,
                    "the atomic write failed while replacing the target {}: the file is \
                     locked by another process, {} retries failed: {}",
                    failed.path.display(),
                    LOCK_RETRY_PAUSES_MS.len(),
                    failed.source
                )?;
                if let Some(cleanup) = &failed.cleanup {
                    write!(f, "; the staging file could not be removed: {cleanup}")?;
                }
                Ok(())
            }
            AtomicWriteError::VerifyFailed(failed) => {
                write!(
                    f,
                    "the written file {} failed the check",
                    failed.path.display()
                )?;
                match &failed.mismatch {
                    VerifyMismatch::Size { actual_size } => write!(
                        f,
                        ": {} bytes expected, {actual_size} found",
                        failed.expected_size
                    )?,
                    VerifyMismatch::Digest { actual_sha256_hex } => write!(
                        f,
                        ": sha256 {} expected, {actual_sha256_hex} found",
                        failed.expected_sha256_hex
                    )?,
                    VerifyMismatch::Unreadable { source } => {
                        write!(f, ": the file could not be read back: {source}")?
                    }
                }
                if let Some(cleanup) = &failed.cleanup {
                    write!(f, "; the staging file could not be removed: {cleanup}")?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for AtomicWriteError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            AtomicWriteError::NameFailed { source } => Some(source),
            AtomicWriteError::DiskFull(failed) => failed
                .source
                .as_ref()
                .map(|source| source as &(dyn std::error::Error + 'static)),
            AtomicWriteError::WriteFailed(failed) => Some(&failed.source),
            AtomicWriteError::FileLocked(failed) => Some(&failed.source),
            AtomicWriteError::VerifyFailed(failed) => failed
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
    //! Colocated tests over real temporary directories drive the public
    //! entries; the one exception is the failing-probe seam (D-533): the
    //! override cannot express a FAILED probe, so the ERR-003 pins call
    //! the private `write_with_anchor` with a failing closure. Failures
    //! at each pipeline step are injected through
    //! the crate's fault-injection module (spec 15.1's "failure points
    //! in `fs`": `fault_injection`, compiled for `cfg(test)` and for the
    //! non-default `fault-injection` feature — the pause and override
    //! points of T-069 live there too), so the cleanup paths run in the
    //! production code under test. The
    //! battery: the new-file and overwrite happy paths against the FIPS
    //! "abc" oracle, the empty write, the mode copy (Unix), the streaming
    //! entry's battery (T-650/D-621 — the bounded-buffer recording-reader
    //! pin, the pre-publish size/digest refusals with the target whole
    //! and no staging left, the reader-failure `WriteSync`
    //! classification, the expected-size probe demand), the
    //! disk-full shortage/exact-boundary/probe-failure decisions with a
    //! substituted source, no-space kinds (`ENOSPC` and the quota twin
    //! `EDQUOT`, D-554) mapped to `E_DISK_FULL`, a failure at
    //! EVERY step leaving the original intact and the staging file
    //! removed (or the refusal carried), the refused cleanup, the digest
    //! check catching a corrupted settled file (it reads the disk, not
    //! the buffer), token collision retry and exhaustion, the missing
    //! folder and degenerate target shapes, the caller-side symlink
    //! resolution keeping the link (T-F6's shape), and the error contract
    //! (Display, source chain, OS codes). The anchored entry's battery
    //! (D-364): the swap regression through both pause points — the root
    //! swapped for an external symlink between preflight and the write
    //! refuses typed at the anchor with the external file untouched, and
    //! the same swap AFTER staging lands the write in the moved verified
    //! directory (the external file untouched, the success shape of the
    //! binding) — plus the relative-target contract refusal, the anchored
    //! happy path, the Windows guard's pure comparison (Linux-run), and
    //! the no-follow mode copy's default-mode pin. The Windows lock retries
    //! (§9.5 step 4) run at three levels: mechanics tests against the
    //! retry loop itself (injected `ERROR_SHARING_VIOLATION` /
    //! `ERROR_ACCESS_DENIED` refusals and a recording clock pin the
    //! 100/300/900 ms schedule, the attempt count and the
    //! non-lock-refusal exits — no real sleeping anywhere), pipeline
    //! tests through a simulated locked replace driving the SAME loop
    //! (the typed `E_FILE_LOCKED` refusal, the staging cleanup and the
    //! intact original run on the Linux legs), and one real Windows test
    //! holding the target open without `FILE_SHARE_DELETE` (T-F8's
    //! editor shape, on the CI Windows leg). The streaming primitive's
    //! battery (D-557): the stage→drop window (an unpublished
    //! `StagingFile` removes its file and leaves the target untouched),
    //! the injected `TempCreate`/`Replace`/`DirSync` refusals through
    //! the SAME fault points the pipeline uses, the no-clobber arm's
    //! `NameTaken`/`Published`/failure verdicts, the owner-only
    //! creation arm's mode pin, and the token-uniqueness pin.

    #![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

    use std::cell::RefCell;
    use std::error::Error as _;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::rc::Rc;
    use std::time::Duration;

    use tempfile::TempDir;

    use super::*;

    /// The FIPS 180-2 vector for "abc" (re-checked with Python's
    /// hashlib) — the independent oracle for the fixture content.
    const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    /// The FIPS 180-2 vector for the empty input.
    const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    /// A failing pre-write probe: the ERR-003 fixture's dropped drive.
    fn failing_probe() -> impl FnOnce(&Path) -> Result<u64, FreeSpaceError> {
        |_| {
            Err(FreeSpaceError::ProbeFailed {
                source: io::Error::from_raw_os_error(2),
            })
        }
    }

    /// The sorted entry names of `folder` — the "no debris" oracle:
    /// what the write left behind is exactly observable.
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

    /// The fixture's owner uid is this process's effective uid (the
    /// fixture was created by it): uid 0 means the tests run as root,
    /// where mode bits are not enforced and an unwritable directory
    /// stays writable — the precondition of a permission test cannot
    /// be set up. The caller skips loudly instead of passing
    /// vacuously (house precedent: `temp_files`).
    #[cfg(unix)]
    fn running_as_root_is_untestable(folder: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;

        fs::metadata(folder)
            .expect("the fixture directory must be statable")
            .uid()
            == 0
    }

    #[cfg(unix)]
    fn mode_of(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;

        fs::metadata(path)
            .expect("stating the fixture must work")
            .permissions()
            .mode()
            & 0o7777
    }

    /// A target file with `contents`, for the overwrite fixtures.
    fn existing(dir: &Path, name: &str, contents: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, contents).expect("writing the fixture file must work");
        path
    }

    // ---- the happy paths -----------------------------------------------

    #[test]
    fn a_new_file_is_written_settled_and_verified() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");

        let written = write_target_file(&target, b"abc").expect("creating a new file must succeed");

        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
        assert_eq!(written.path, target);
        assert_eq!(written.size, 3);
        // The reported digest is the FIPS oracle of the content, not
        // a self-derived value.
        assert_eq!(written.sha256_hex, ABC_SHA256);
        // Nothing else is in the folder: no staging debris.
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn an_existing_file_is_replaced_whole_with_no_debris() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"the old content");

        write_target_file(&target, b"the new content")
            .expect("replacing an existing file must succeed");

        assert_eq!(
            fs::read(&target).expect("the file must still exist"),
            b"the new content",
            "the target holds exactly the new bytes, never a mix"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn an_empty_write_creates_an_empty_verified_file() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");

        let written = write_target_file(&target, b"").expect("an empty write is legal");

        assert_eq!(fs::read(&target).expect("the file must exist"), b"");
        assert_eq!(written.size, 0);
        assert_eq!(written.sha256_hex, EMPTY_SHA256);
    }

    #[test]
    fn a_multichunk_write_streams_to_the_right_digest() {
        // The §9.5 step-6 re-read streams in 64 KiB chunks; a full
        // chunk plus a tail forces the verifier through a real chunk
        // boundary (a single `write_all` of this size to a regular
        // file is normally one syscall, so the writer's partial path
        // is NOT what is pinned here — the read side is). The
        // expected digest is a Python-hashlib oracle over the exact
        // byte pattern (the house precedent: backup's multimegabyte
        // test), not a value derived from the code under test — a
        // chunk-accumulation bug in the re-read hasher mismatches the
        // check and fails this write.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let contents: Vec<u8> = (0..crate::DIGEST_CHUNK_BYTES + 7)
            .map(|index| (index % 251) as u8)
            .collect();

        let written = write_target_file(&target, &contents)
            .expect("a multichunk write must verify like a small one");

        assert_eq!(written.size, contents.len() as u64);
        assert_eq!(
            written.sha256_hex,
            "48e84525bcb5c9dcd67fa7a692ed20f31909ba8f0dd24c3ada9bd54b057468b0"
        );
        assert_eq!(fs::read(&target).expect("the file must exist"), contents);
    }

    // ---- the streaming entry (T-650, D-621) ------------------------------

    /// A reader that records the largest buffer any `read` asked
    /// for — the streaming write's bounded-buffer instrument (the
    /// migrated `stream_sha256` pin's shape, D-551 reading 1): a
    /// `read_to_end` mutation hands a content-sized buffer on its
    /// first read; the chunk loop asks for the chunk, always.
    struct BufLenRecorder<R> {
        inner: R,
        max_buf: usize,
    }

    impl<R: Read> Read for BufLenRecorder<R> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.max_buf = self.max_buf.max(buf.len());
            self.inner.read(buf)
        }
    }

    /// A reader that yields `remaining` bytes and then fails with
    /// OS code 5 — the mid-stream read failure fixture.
    struct FailAfter<R> {
        inner: R,
        remaining: usize,
    }

    impl<R: Read> Read for FailAfter<R> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if self.remaining == 0 {
                return Err(io::Error::from_raw_os_error(5));
            }
            let take = self.remaining.min(buf.len());
            let read = self.inner.read(&mut buf[..take])?;
            self.remaining -= read;
            Ok(read)
        }
    }

    /// The deterministic multi-chunk fixture (a seeded xorshift
    /// spanning three full 64 KiB chunks and a partial tail — the
    /// boundary shapes a skipped or duplicated chunk corrupts).
    fn streaming_fixture() -> Vec<u8> {
        let mut fixture = Vec::with_capacity(3 * 64 * 1024 + 17);
        let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
        for _ in 0..(3 * 64 * 1024 + 17) {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            fixture.push((state >> 24) as u8);
        }
        fixture
    }

    #[test]
    fn a_streamed_multichunk_source_lands_whole_reading_in_bounded_buffers() {
        // T-650/D-621: the streaming write holds O(chunk) memory —
        // the recording reader fails if the pass ever asks for a
        // buffer past the 64 KiB digest chunk (the read_to_end
        // mutation), and the landed bytes/digest match the one-shot
        // oracle over the same fixture.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let fixture = streaming_fixture();
        let mut one_shot = Sha256Hex::new();
        one_shot.update(&fixture);
        let expected_sha256 = one_shot.finalize_hex();

        let mut recorder = BufLenRecorder {
            inner: &fixture[..],
            max_buf: 0,
        };
        let written = write_target_file_streaming(
            &target,
            &mut recorder,
            fixture.len() as u64,
            &expected_sha256,
        )
        .expect("a streamed source matching its expected pair must land");

        assert_eq!(written.size, fixture.len() as u64);
        assert_eq!(written.sha256_hex, expected_sha256);
        assert_eq!(
            fs::read(&target).expect("the file must exist"),
            fixture,
            "the target holds the streamed bytes whole"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
        assert!(
            recorder.max_buf <= 64 * 1024,
            "the staging pass must read in chunk-sized buffers, got {}",
            recorder.max_buf
        );
        assert!(recorder.max_buf > 0, "the pass must read");
    }

    #[test]
    fn a_streamed_abc_and_an_empty_stream_match_the_fips_vectors() {
        // The absolute-literal oracles through the streaming seam:
        // "abc" and the empty stream, both against FIPS 180-2.
        let dir = TempDir::new().expect("a temporary directory must be creatable");

        let target = dir.path().join("ABC.md");
        let mut abc = io::Cursor::new(b"abc".to_vec());
        let written = write_target_file_streaming(&target, &mut abc, 3, ABC_SHA256)
            .expect("the abc stream must land");
        assert_eq!(written.size, 3);
        assert_eq!(written.sha256_hex, ABC_SHA256);
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");

        let empty_target = dir.path().join("EMPTY.md");
        let mut empty = io::Cursor::new(Vec::new());
        let written = write_target_file_streaming(&empty_target, &mut empty, 0, EMPTY_SHA256)
            .expect("an empty stream is a legal write");
        assert_eq!(written.size, 0);
        assert_eq!(written.sha256_hex, EMPTY_SHA256);
        assert_eq!(
            fs::read(&empty_target).expect("the file must exist"),
            b"",
            "the empty stream creates an empty file"
        );
    }

    #[test]
    fn a_streamed_digest_mismatch_refuses_before_the_publish() {
        // The pre-publish gate's digest arm (BKP-010 over the
        // written bytes): same size, wrong bytes — the staging
        // file is removed, the refusal is VerifyFailed(Digest),
        // and the target's old content is whole. Mutation arm:
        // dropping the gate lets the bytes land and reds this.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let mut swapped = io::Cursor::new(b"xyz".to_vec());

        let err = write_target_file_streaming(&target, &mut swapped, 3, ABC_SHA256)
            .expect_err("bytes that are not the expected digest must refuse pre-publish");

        let AtomicWriteError::VerifyFailed(failed) = &err else {
            panic!("a pre-publish mismatch must be VerifyFailed, got: {err:?}");
        };
        assert_eq!(failed.path, target);
        assert_eq!(failed.expected_size, 3);
        assert_eq!(failed.expected_sha256_hex, ABC_SHA256);
        assert!(
            matches!(
                &failed.mismatch,
                VerifyMismatch::Digest { actual_sha256_hex }
                    if actual_sha256_hex == "3608bca1e44ea6c4d268eb6db02260269892c0b42b86bbf1e77a6fa16c3c9282"
            ),
            "the digest arm carries the tee'd digest of b\"xyz\", got: {:?}",
            failed.mismatch
        );
        assert!(failed.cleanup.is_none(), "the staging removal succeeded");
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched",
            "nothing was published"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "no staging debris is left"
        );
    }

    #[test]
    fn a_streamed_size_mismatch_refuses_before_the_publish() {
        // The gate's size arm fires first (BKP-010's order): a
        // short stream against the expected pair is
        // VerifyFailed(Size) with the target whole.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let mut short = io::Cursor::new(b"ab".to_vec());

        let err = write_target_file_streaming(&target, &mut short, 3, ABC_SHA256)
            .expect_err("a short stream must refuse pre-publish");

        let AtomicWriteError::VerifyFailed(failed) = &err else {
            panic!("a pre-publish size mismatch must be VerifyFailed, got: {err:?}");
        };
        assert_eq!(failed.expected_size, 3);
        assert!(
            matches!(failed.mismatch, VerifyMismatch::Size { actual_size: 2 }),
            "the size arm reports the tee'd count, got: {:?}",
            failed.mismatch
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_failing_reader_is_a_writesync_failure_with_the_target_whole() {
        // A read failure inside the tee loop classifies at the
        // WriteSync step (the staging write's own class), the OS
        // code rides, and the staging file is removed.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let mut failing = FailAfter {
            inner: io::Cursor::new(b"abc".to_vec()),
            remaining: 2,
        };

        let err = write_target_file_streaming(&target, &mut failing, 3, ABC_SHA256)
            .expect_err("a reader failure must refuse the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a reader failure must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::WriteSync);
        assert_eq!(err.os_code(), Some(5), "the reader's OS code rides");
        assert!(failed.cleanup.is_none(), "the staging removal succeeded");
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn the_streaming_probe_demands_the_expected_size_before_touching() {
        // The pre-write demand on the streaming arm is the
        // caller's expected size (D-621 reading 1): one byte
        // short of it refuses DiskFull before anything is staged.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _guard = fault_injection::arm_free_space_override(2);
        let mut abc = io::Cursor::new(b"abc".to_vec());

        let err = write_target_file_streaming(&target, &mut abc, 3, ABC_SHA256)
            .expect_err("one byte short of the expected size must refuse");

        let AtomicWriteError::DiskFull(failed) = &err else {
            panic!("a shortage must be DiskFull, got: {err:?}");
        };
        assert_eq!(failed.free, Some(2));
        assert_eq!(failed.required, 3, "the demand is the expected size");
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn stage_write_on_the_buffer_arm_reports_no_second_digest() {
        // Round-1 review P2-1: the buffer arm's step-6 digest is
        // computed once at the pipeline's `expected_sha256_hex`
        // site; `stage_write` must NOT hash again for a value the
        // pre-publish gate (streaming-only) would discard. The
        // pin: the Bytes arm reports `(len, None)` — restoring
        // the discarded `Some(sha256_hex_of(contents))` reds it.
        // (The staging file is a plain fixture file here; the
        // settled write + sync are step 3's own behavior.)
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let staging_path = dir.path().join("staging.tmp");
        let staging_file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging_path)
            .expect("the fixture staging file must create");

        let (size, digest) = stage_write(&staging_file, &mut WriteSource::Bytes(b"abc"))
            .expect("the buffer arm's stage must succeed");

        assert_eq!(size, 3);
        assert_eq!(
            digest, None,
            "the buffer arm reports no digest — step 6 hashes the slice once"
        );
        drop(staging_file);
        assert_eq!(
            fs::read(&staging_path).expect("the staged bytes must be there"),
            b"abc",
            "step 3 still writes every byte"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_streamed_overwrite_keeps_the_existing_targets_mode() {
        // §9.5 step 2 on the streaming arm (round-1 coverage nit):
        // the replaced file keeps the rights of the file it
        // replaces — the shared pipeline's mode copy, driven
        // through the streaming entry for once.
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"the old content");
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640))
            .expect("setting the fixture mode must work");
        let mut abc = io::Cursor::new(b"abc".to_vec());

        let written = write_target_file_streaming(&target, &mut abc, 3, ABC_SHA256)
            .expect("the streamed overwrite must succeed");

        assert_eq!(written.sha256_hex, ABC_SHA256);
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
        assert_eq!(
            mode_of(&target),
            0o640,
            "the replacement carries the old entry's mode, not the create default"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    // ---- the space check (§10 E_DISK_FULL, pre-write) -------------------

    #[test]
    fn a_short_volume_fails_disk_full_before_anything_is_touched() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let contents = b"thirteen bytes";
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // The pipeline probes free_bytes(folder) itself (D-533); the
        // override stands in for the observed volume: one byte short
        // of the demand.
        let _guard = fault_injection::arm_free_space_override(contents.len() as u64 - 1);

        let err = write_target_file(&target, contents)
            .expect_err("one byte short of the content must refuse the write");

        let AtomicWriteError::DiskFull(failed) = &err else {
            panic!("a shortage must be DiskFull, got: {err:?}");
        };
        assert_eq!(failed.free, Some(contents.len() as u64 - 1));
        assert_eq!(failed.required, contents.len() as u64);
        assert_eq!(failed.step, None, "no step had run yet");
        assert!(failed.source.is_none(), "no OS call failed");
        assert!(
            failed.cleanup.is_none(),
            "nothing existed to clean up — the check runs first"
        );
        assert_eq!(err.os_code(), None, "a decision, not an OS failure");
        // The card's invariant: the original is intact, nothing was
        // staged.
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_volume_with_exactly_the_needed_space_passes() {
        // `check_space`'s strict-less-than ruling, inherited: the
        // spec aborts only when there is LESS space than needed. The
        // override pins the observed number against the real probe's
        // whatever-the-volume-has (D-533).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let _guard = fault_injection::arm_free_space_override(3);

        write_target_file(&target, b"abc").expect("the exact boundary passes");
    }

    #[test]
    fn a_failing_space_probe_does_not_block_the_write() {
        // ERR-003's posture: the write, not the probe, is the
        // authority. A dropped drive fails the probe here and the
        // actual write call later; a flaky probe must not refuse a
        // write that would succeed. The failing probe rides the
        // private seam (D-533): the override only masks successful
        // probes, so a failure is inexpressible through it.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");

        write_with_anchor(&target, b"abc", AnchorPolicy::CallerNamed, failing_probe())
            .expect("a failed probe must not abort the write");
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
    }

    #[test]
    fn the_override_never_fabricates_a_shortage_from_a_failed_probe() {
        // ERR-003's posture under injection (moved from the
        // integration suite, D-533: the failing closure it needs no
        // longer exists at the public boundary). An override armed on
        // zero must NOT turn a failed probe into a shortage — the
        // override replaces what a SUCCESSFUL probe observed, and the
        // write stays the authority.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let _guard = fault_injection::arm_free_space_override(0);

        write_with_anchor(&target, b"abc", AnchorPolicy::CallerNamed, failing_probe())
            .expect("a failed probe must not be overridden into a shortage");
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
    }

    #[test]
    fn the_pre_write_probe_receives_the_targets_folder() {
        // D-533's new shape: the pipeline derives folder =
        // target.parent() and hands it to the probe — the §9.4 volume
        // decision answers for the TARGET's volume, never the
        // process's working directory or any other path. A wrong-path
        // regression (probing `.` or the file itself) flips this pin.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let folder = dir.path().to_owned();
        let received = Rc::new(RefCell::new(None::<PathBuf>));
        let seen = Rc::clone(&received);

        write_with_anchor(&target, b"abc", AnchorPolicy::CallerNamed, move |probed| {
            *seen.borrow_mut() = Some(probed.to_owned());
            Ok(1 << 40)
        })
        .expect("a plentiful probe must not refuse the write");

        assert_eq!(
            received.borrow().as_deref(),
            Some(folder.as_path()),
            "the probe must answer for the target's own folder"
        );
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
    }

    // ---- no space on the write path (§10 E_DISK_FULL, mid-write) -------
    // The two no-space kinds std answers with: ENOSPC (StorageFull)
    // and the quota twin EDQUOT / ERROR_DISK_QUOTA_EXCEEDED
    // (QuotaExceeded) — D-554.

    #[cfg(unix)]
    #[test]
    fn enospc_from_the_write_step_is_disk_full_and_cleans_the_staging_file() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // ENOSPC = 28: std maps it to ErrorKind::StorageFull, the
        // mid-write verdict the module classifies by.
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::WriteSync,
            io::Error::from_raw_os_error(28),
        ));

        let err =
            write_target_file(&target, b"abc").expect_err("a no-space refusal must fail the write");

        let AtomicWriteError::DiskFull(failed) = &err else {
            panic!("ENOSPC must be classified DiskFull, got: {err:?}");
        };
        assert_eq!(
            failed.path, target,
            "§10's path fact is the target, never the deleted staging file"
        );
        assert_eq!(failed.step, Some(WriteStep::WriteSync));
        assert_eq!(failed.free, None, "no probe number exists mid-write");
        assert_eq!(failed.required, 3);
        assert_eq!(
            err.os_code(),
            Some(28),
            "the OS code rides for the §10 log line"
        );
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn quota_exceeded_from_the_write_step_is_disk_full_and_cleans_the_staging_file() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // The quota twin of the ENOSPC verdict (D-554): std maps the
        // per-target `libc::EDQUOT` (sys/io/error/unix.rs:149) and
        // Windows' ERROR_DISK_QUOTA_EXCEEDED = 1295
        // (sys/io/error/windows.rs:58) to ErrorKind::QuotaExceeded —
        // the same no-space condition §10's E_DISK_FULL row names, so
        // a quota refusal must answer DiskFull, never the plain
        // write failure. EDQUOT's NUMBER is a libc fact, not a std
        // one, and differs per Unix target (libc 0.2.183: 122 on
        // Linux, 69 on macOS/BSD; the twin lesson — Windows' no-space
        // 112 vs Unix's 28 — is the recorded CI incident in
        // tests/fault_injection.rs), hence the per-OS gates.
        #[cfg(all(unix, any(target_os = "macos", target_os = "ios")))]
        let quota = 69;
        #[cfg(all(unix, not(any(target_os = "macos", target_os = "ios"))))]
        let quota = 122;
        #[cfg(windows)]
        let quota = 1295;
        // The constant's own fact, pinned where a wrong one fails
        // with its own message instead of the misread
        // "not classified DiskFull" panic (review round 1).
        assert_eq!(
            io::Error::from_raw_os_error(quota).kind(),
            io::ErrorKind::QuotaExceeded,
            "the test constant must be this target's quota errno"
        );
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::WriteSync,
            io::Error::from_raw_os_error(quota),
        ));

        let err =
            write_target_file(&target, b"abc").expect_err("a no-space refusal must fail the write");

        let AtomicWriteError::DiskFull(failed) = &err else {
            panic!("an exhausted quota must be classified DiskFull, got: {err:?}");
        };
        assert_eq!(
            failed.path, target,
            "§10's path fact is the target, never the deleted staging file"
        );
        assert_eq!(failed.step, Some(WriteStep::WriteSync));
        assert_eq!(failed.free, None, "no probe number exists mid-write");
        assert_eq!(failed.required, 3);
        assert_eq!(
            err.os_code(),
            Some(quota),
            "the OS code rides for the §10 log line"
        );
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    // ---- the Windows lock-retry schedule (§9.5 step 4, T-F8) ---------

    #[test]
    fn a_sharing_violation_rides_the_full_schedule_then_refuses_locked() {
        // ERROR_SHARING_VIOLATION = 32: the editor/antivirus shape.
        // The loop runs against injected refusals with a recording
        // clock — the schedule and attempt count are pinned without
        // any real sleeping.
        let mut attempts = 0;
        let mut pauses = Vec::new();
        let refusal = replace_with_lock_retries(
            || {
                attempts += 1;
                Err::<(), _>(io::Error::from_raw_os_error(32))
            },
            |pause| pauses.push(pause),
        )
        .expect_err("a permanently locked target must refuse the write");

        assert_eq!(attempts, 4, "one initial attempt plus three retries");
        assert_eq!(
            pauses,
            [
                Duration::from_millis(100),
                Duration::from_millis(300),
                Duration::from_millis(900),
            ],
            "the §9.5 pauses, in order and no more"
        );
        let ReplaceRefusal::Locked { source } = refusal else {
            panic!("exhausted locks are the typed refusal, got: {refusal:?}");
        };
        assert_eq!(
            source.raw_os_error(),
            Some(32),
            "the last OS refusal rides for the log line"
        );
    }

    #[test]
    fn an_access_denied_refusal_rides_the_same_schedule() {
        // ERROR_ACCESS_DENIED = 5: §9.5 step 4 retries it alongside
        // the sharing violation — the same discipline, the same end.
        let mut attempts = 0;
        let mut pauses = Vec::new();
        let refusal = replace_with_lock_retries(
            || {
                attempts += 1;
                Err::<(), _>(io::Error::from_raw_os_error(5))
            },
            |pause| pauses.push(pause),
        )
        .expect_err("a permanently denied target must refuse the write");

        assert_eq!(attempts, 4);
        assert_eq!(
            pauses,
            [
                Duration::from_millis(100),
                Duration::from_millis(300),
                Duration::from_millis(900),
            ]
        );
        let ReplaceRefusal::Locked { source, .. } = refusal else {
            panic!("access denied exhausts into the same typed refusal: {refusal:?}");
        };
        assert_eq!(source.raw_os_error(), Some(5));
    }

    /// The named constants' external-vector pins, spelled where they
    /// compile (run by the CI Windows legs; compile-verified from
    /// Linux with `cargo check --all-targets --target
    /// x86_64-pc-windows-msvc`). The literals are the verified
    /// windows-sys 0.61.2 facts (`Win32/Foundation/mod.rs:3853`
    /// ERROR_SHARING_VIOLATION = 32u32, `:1008` ERROR_ACCESS_DENIED =
    /// 5u32), so a mutation of either named alias — or a windows-sys
    /// bump drifting a value — reddens this pin instead of silently
    /// re-pointing the §9.5 step-4 classification.
    #[test]
    #[cfg(windows)]
    fn the_named_lock_codes_carry_the_platforms_own_values() {
        assert_eq!(
            super::ERROR_SHARING_VIOLATION,
            32,
            "windows-sys's sharing violation must stay the verified 32"
        );
        assert_eq!(
            super::ERROR_ACCESS_DENIED,
            5,
            "windows-sys's access denied must stay the verified 5"
        );
    }

    #[test]
    fn a_lock_that_lifts_mid_schedule_succeeds_after_the_pauses_so_far() {
        // The holder closes the file between retries: the write must
        // land, having waited exactly the pauses before the winning
        // attempt.
        let mut attempts = 0;
        let mut pauses = Vec::new();
        replace_with_lock_retries(
            || {
                attempts += 1;
                if attempts <= 2 {
                    Err(io::Error::from_raw_os_error(32))
                } else {
                    Ok(())
                }
            },
            |pause| pauses.push(pause),
        )
        .expect("a lock that lifts must let the write through");

        assert_eq!(attempts, 3, "the initial attempt and two retries");
        assert_eq!(
            pauses,
            [Duration::from_millis(100), Duration::from_millis(300),],
            "no pause after the successful attempt"
        );
    }

    #[test]
    fn a_non_lock_refusal_is_not_retried() {
        // Only the two §9.5 lock codes wait: any other refusal fails
        // at once, exactly as before the retry loop existed. 33 is
        // ERROR_LOCK_VIOLATION — byte-range locks, the one code
        // MoveFileExW retry advice habitually adds — and D-099 rules
        // it OUT: the spec names two conditions, and 33 is neither
        // (a mutant widening the set dies here).
        for code in [13, 33] {
            let mut attempts = 0;
            let mut pauses = Vec::new();
            let refusal = replace_with_lock_retries(
                || {
                    attempts += 1;
                    Err::<(), _>(io::Error::from_raw_os_error(code))
                },
                |pause| pauses.push(pause),
            )
            .expect_err("a non-lock refusal must fail immediately");

            assert_eq!(attempts, 1, "code {code}: exactly one attempt");
            assert!(pauses.is_empty(), "code {code}: no pause was taken");
            let ReplaceRefusal::Os(source) = refusal else {
                panic!("code {code}: a plain OS refusal stays the plain shape");
            };
            assert_eq!(source.raw_os_error(), Some(code));
        }
    }

    #[test]
    fn a_different_refusal_after_locks_is_reported_as_itself() {
        // The lock lifts into a DIFFERENT failure (say the folder
        // vanished mid-schedule): the honest latest fact is reported,
        // never masked as "still locked".
        let mut attempts = 0;
        let mut pauses = Vec::new();
        let refusal = replace_with_lock_retries(
            || {
                attempts += 1;
                if attempts == 1 {
                    Err::<(), _>(io::Error::from_raw_os_error(32))
                } else {
                    Err(io::Error::from_raw_os_error(13))
                }
            },
            |pause| pauses.push(pause),
        )
        .expect_err("the second refusal must fail the replace");

        assert_eq!(attempts, 2);
        assert_eq!(pauses, [Duration::from_millis(100)]);
        let ReplaceRefusal::Os(source) = refusal else {
            panic!("the latest refusal is the fact, got: {refusal:?}");
        };
        assert_eq!(source.raw_os_error(), Some(13));
    }

    #[test]
    fn a_different_refusal_at_the_last_scheduled_attempt_is_reported_as_itself() {
        // The same honesty at the schedule's END: three lock refusals
        // ride all three pauses, the fourth attempt refuses with a
        // different code — and that fact, not "locked", is the
        // verdict (a mutant classifying the final refusal as Locked
        // dies here).
        let mut attempts = 0;
        let mut pauses = Vec::new();
        let refusal = replace_with_lock_retries(
            || {
                attempts += 1;
                if attempts <= 3 {
                    Err::<(), _>(io::Error::from_raw_os_error(32))
                } else {
                    Err(io::Error::from_raw_os_error(13))
                }
            },
            |pause| pauses.push(pause),
        )
        .expect_err("the fourth refusal must fail the replace");

        assert_eq!(attempts, 4, "the whole schedule ran first");
        assert_eq!(
            pauses,
            [
                Duration::from_millis(100),
                Duration::from_millis(300),
                Duration::from_millis(900),
            ]
        );
        let ReplaceRefusal::Os(source) = refusal else {
            panic!("the latest refusal is the fact, got: {refusal:?}");
        };
        assert_eq!(source.raw_os_error(), Some(13));
    }

    #[test]
    fn an_exhausted_locked_replace_fails_file_locked_and_cleans_the_staging_file() {
        // The pipeline-level endgame on the Linux legs: the simulated
        // locked replace drives the REAL loop, so the typed refusal,
        // the staging cleanup and the intact original all run.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault =
            fault_injection::arm_locked_replace(fault_injection::LockedReplacePlan::Exhaust {
                code: 32,
            });

        let err = write_target_file(&target, b"abc")
            .expect_err("a permanently locked target must fail the write");

        let AtomicWriteError::FileLocked(failed) = &err else {
            panic!("exhausted lock retries are E_FILE_LOCKED, got: {err:?}");
        };
        assert_eq!(failed.path, target);
        assert!(
            err.to_string().contains("replacing the target")
                && err.to_string().contains("3 retries failed"),
            "the §10 text pins the replace step and the whole schedule (D-541's \
             doc-sentence shape): {err}"
        );
        assert_eq!(
            err.os_code(),
            Some(32),
            "the last OS refusal rides for the §10 log line"
        );
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fault_injection::recorded_lock_pauses(),
            [
                Duration::from_millis(100),
                Duration::from_millis(300),
                Duration::from_millis(900),
            ],
            "the real schedule ran, in order"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn an_exhausted_access_denied_replace_carries_code_five() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault =
            fault_injection::arm_locked_replace(fault_injection::LockedReplacePlan::Exhaust {
                code: 5,
            });

        let err = write_target_file(&target, b"abc")
            .expect_err("a permanently denied target must fail the write");

        let AtomicWriteError::FileLocked(_) = &err else {
            panic!("access denied exhausts into E_FILE_LOCKED too, got: {err:?}");
        };
        assert_eq!(err.os_code(), Some(5));
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_locked_replace_that_unlocks_mid_schedule_lands_the_write() {
        // T-F8's happy neighbor: the editor closes the file while the
        // schedule is still running — the retry succeeds, the write
        // lands whole.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old");
        let _fault =
            fault_injection::arm_locked_replace(fault_injection::LockedReplacePlan::UnlockAfter {
                refusals: 2,
                code: 32,
            });

        write_target_file(&target, b"new").expect("a lock that lifts must let the write land");

        assert_eq!(fs::read(&target).expect("the write must land"), b"new");
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
        assert_eq!(
            fault_injection::recorded_lock_pauses(),
            [Duration::from_millis(100), Duration::from_millis(300),],
            "two refusals, two pauses — nothing after the success"
        );
    }

    #[test]
    fn an_unlocked_replace_waits_not_at_all() {
        // §9.5's schedule spends time only on refusals: a target free
        // from the first attempt must not wait a single millisecond.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old");
        let _fault =
            fault_injection::arm_locked_replace(fault_injection::LockedReplacePlan::UnlockAfter {
                refusals: 0,
                code: 32,
            });

        write_target_file(&target, b"new").expect("a free target must replace immediately");

        assert_eq!(fs::read(&target).expect("the write must land"), b"new");
        assert!(
            fault_injection::recorded_lock_pauses().is_empty(),
            "a first-attempt success never pauses"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_cleanup_after_an_exhausted_lock_is_carried_and_the_debris_stays_sweepable() {
        // The FileLocked twin of the WriteFailed refused-removal
        // fixture: the lock exhausts AND the folder refuses the
        // §9.5 step-7 removal — the refusal must ride in `cleanup`
        // (the sweep owns the leftover), and the Display must say the
        // leftover exists.
        use std::os::unix::fs::PermissionsExt;

        use crate::temp_files::is_app_tmp_file;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        if running_as_root_is_untestable(dir.path()) {
            eprintln!(
                "skipping a_refused_cleanup_after_an_exhausted_lock_is_carried_and_the_debris_stays_sweepable: \
                 running as root — mode bits are not enforced, the refused-removal \
                 precondition cannot be set up"
            );
            return;
        }
        let _fault = fault_injection::arm_locked_replace(
            fault_injection::LockedReplacePlan::ExhaustWithRefusedCleanup { code: 32 },
        );

        let result = write_target_file(&target, b"abc");
        // Restore even when the assertions below panic, so TempDir's
        // teardown can remove the directory.
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755))
            .expect("restoring mode bits must work");

        let err = result.expect_err("the exhausted lock must fail the write");
        let AtomicWriteError::FileLocked(failed) = &err else {
            panic!("the exhausted lock is still E_FILE_LOCKED, got: {err:?}");
        };
        let cleanup = failed
            .cleanup
            .as_ref()
            .expect("the refused removal must be carried, not dropped");
        assert_eq!(
            cleanup.raw_os_error(),
            Some(13),
            "the removal refusal is EACCES"
        );
        assert!(
            err.to_string().contains("could not be removed"),
            "the Display must say the leftover exists: {err}"
        );
        assert!(
            err.to_string().contains("3 retries failed"),
            "the §10 text pins the whole schedule ran before the verdict: {err}"
        );
        // The leftover is exactly one staging file under the sweep's
        // grammar — T-F2's debris contract, unchanged by the retries.
        let leftover: Vec<String> = entry_names(dir.path())
            .into_iter()
            .filter(|name| name != "AGENTS.md")
            .collect();
        assert_eq!(
            leftover.len(),
            1,
            "exactly one staging file stays: {leftover:?}"
        );
        assert!(
            is_app_tmp_file(&leftover[0], "AGENTS.md"),
            "the leftover must be sweepable debris: {}",
            leftover[0]
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
    }

    #[test]
    fn an_injected_replace_refusal_bypasses_the_retry_schedule() {
        // The one-shot hook refuses the STEP, not a syscall attempt,
        // so no retries ride it — pinning both the seam's semantics
        // and the platform boundary: on Unix the arm never classifies
        // a lock at all (raw 32 is just a number there — EPIPE), and
        // even on Windows the injection precedes the loop.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::Replace,
            io::Error::from_raw_os_error(32),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("the injected refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a one-shot refusal stays E_WRITE_FAILED, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::Replace);
        assert_eq!(err.os_code(), Some(32));
        assert!(
            fault_injection::recorded_lock_pauses().is_empty(),
            "the schedule never ran"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    // ---- the shared transient-hold ladder (D-562/T-596) ------------------

    /// The helper's everywhere-compiled contract: the operation runs
    /// once, its value rides unchanged and a NON-hold refusal
    /// surfaces after that one attempt — true on Windows (28 is
    /// neither of the spec's two codes) and the whole answer on Unix.
    #[test]
    fn the_transient_hold_helper_passes_value_and_refusal_through() {
        let mut calls = 0;
        let value = retry_transient_holds(|| {
            calls += 1;
            Ok::<_, io::Error>(calls)
        })
        .expect("the success value rides unchanged");
        assert_eq!(value, 1);
        assert_eq!(calls, 1);

        let mut calls = 0;
        let refusal = retry_transient_holds(|| {
            calls += 1;
            Err::<(), _>(io::Error::from_raw_os_error(28))
        })
        .expect_err("a non-hold refusal surfaces after one attempt");
        assert_eq!(calls, 1, "no retries for a non-hold code");
        assert_eq!(refusal.raw_os_error(), Some(28));
    }

    /// Rule 3 at the ladder's owner: on Unix the raw codes 32 and 5
    /// are EPIPE and EIO, so the helper runs the operation exactly
    /// once and surfaces the refusal at once — the platform-blind
    /// match the audit found in two consumer crates, pinned absent
    /// here.
    #[test]
    #[cfg(not(windows))]
    fn the_transient_hold_helper_does_not_retry_unix_io_errors() {
        for code in [32, 5] {
            let mut calls = 0;
            let refusal = retry_transient_holds(|| {
                calls += 1;
                Err::<(), _>(io::Error::from_raw_os_error(code))
            })
            .expect_err("an I/O refusal surfaces at once on Unix");
            assert_eq!(calls, 1, "EPIPE/EIO are not holds on Unix (rule 3)");
            assert_eq!(refusal.raw_os_error(), Some(code));
        }
    }

    /// The Windows arm through the real helper: the schedule retries
    /// the hold and returns the LAST error when it is spent. CI's
    /// Windows leg runs this; the loop's own mechanics (the pause
    /// order, the exhaustion shape) are otherwise pinned by the
    /// simulated-lock channel above, which drives the very same
    /// `replace_with_lock_retries`.
    #[test]
    #[cfg(windows)]
    fn the_transient_hold_helper_retries_then_returns_the_last_error() {
        let mut calls = 0;
        let refusal = retry_transient_holds(|| {
            calls += 1;
            Err::<(), _>(io::Error::from_raw_os_error(32))
        })
        .expect_err("an eternal hold surfaces after the schedule");
        assert_eq!(calls, 4, "one initial attempt plus the three §9.5 retries");
        assert_eq!(
            refusal.raw_os_error(),
            Some(32),
            "the last error is returned"
        );
    }

    // ---- a failure at every step: original intact, staging removed ------

    #[test]
    fn a_staging_create_failure_keeps_the_original_intact() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::TempCreate,
            io::Error::from_raw_os_error(13),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected create refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("an EACCES create refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert_eq!(err.os_code(), Some(13));
        assert!(
            failed.cleanup.is_none(),
            "the create itself failed: nothing existed to remove"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_missing_folder_fails_at_the_staging_create_with_the_os_error() {
        // T-F7's shape: the folder vanished between preflight and the
        // write.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("never-created").join("AGENTS.md");

        let err = write_target_file(&target, b"abc")
            .expect_err("a missing folder must fail the staging create");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a missing folder must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert!(
            err.os_code().is_some(),
            "the OS refusal (ENOENT on Unix) must ride along: {err:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_mode_copy_failure_cleans_the_staging_file() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::ModeCopy,
            io::Error::from_raw_os_error(13),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected chmod refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a mode-copy refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::ModeCopy);
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_write_step_failure_cleans_the_staging_file_and_keeps_the_original() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // EACCES, not ENOSPC: the plain write-failure classification.
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::WriteSync,
            io::Error::from_raw_os_error(13),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected write refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("an EACCES write refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::WriteSync);
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_replace_failure_cleans_the_staging_file_and_keeps_the_original() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::Replace,
            io::Error::from_raw_os_error(13),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected rename refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a replace refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::Replace);
        assert!(
            failed.cleanup.is_none(),
            "the staging file must be removed, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_sync_failure_reports_the_step_with_the_new_content_whole() {
        // Post-replace, old-or-new is the invariant: the rename
        // already happened, so the file is WHOLLY the new content and
        // the staging path no longer exists (converged cleanup).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::DirSync,
            io::Error::from_raw_os_error(5),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected fsync refusal must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a folder-sync refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::DirSync);
        assert_eq!(err.os_code(), Some(5), "EIO = 5 rides for the log line");
        assert!(
            failed.cleanup.is_none(),
            "the rename consumed the staging path: converged, not carried"
        );
        assert_eq!(
            fs::read(&target).expect("the target must hold the new bytes"),
            b"abc",
            "the file is wholly the new content, never a mix"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_verify_read_failure_is_verify_failed_with_the_new_content_whole() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::VerifyRead,
            io::Error::from_raw_os_error(13),
        ));

        let err = write_target_file(&target, b"abc")
            .expect_err("an injected read-back refusal must fail the write");

        let AtomicWriteError::VerifyFailed(failed) = &err else {
            panic!("an unreadable target must be VerifyFailed, got: {err:?}");
        };
        assert_eq!(failed.expected_sha256_hex, ABC_SHA256);
        assert!(
            matches!(&failed.mismatch, VerifyMismatch::Unreadable { .. }),
            "the refusal is the unreadable shape: {:?}",
            failed.mismatch
        );
        assert_eq!(err.os_code(), Some(13));
        // The file is NOT deleted (it is the user's data now); it is
        // wholly the new content.
        assert_eq!(fs::read(&target).expect("the file must stay"), b"abc");
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[test]
    fn a_corrupted_settled_file_is_caught_by_the_digest_check() {
        // The check reads what is ON DISK: appending one byte to the
        // settled target before the re-read must be caught, with the
        // actual digest of the corrupted bytes — proving the verdict
        // comes from the file, not the input buffer.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::CorruptTarget);

        let err = write_target_file(&target, b"abc")
            .expect_err("a corrupted settled file must fail the check");

        let AtomicWriteError::VerifyFailed(failed) = &err else {
            panic!("a digest mismatch must be VerifyFailed, got: {err:?}");
        };
        let VerifyMismatch::Digest { actual_sha256_hex } = &failed.mismatch else {
            panic!(
                "the mismatch must carry the actual digest: {:?}",
                failed.mismatch
            );
        };
        // Independent oracle: the test hashes the file's bytes with
        // its own read; the module streamed the same file.
        let mut hasher = Sha256Hex::new();
        hasher.update(&fs::read(&target).expect("the corrupted file must be readable"));
        assert_eq!(actual_sha256_hex, &hasher.finalize_hex());
        assert_eq!(failed.expected_sha256_hex, ABC_SHA256);
        // The corrupted file is kept, not deleted — §10's remedy is
        // the backup.
        assert_eq!(
            fs::read(&target).expect("the file must stay"),
            b"abcX",
            "the corrupted bytes must not be removed by the module"
        );
        assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_staging_removal_is_carried_and_the_file_stays_sweepable() {
        use std::os::unix::fs::PermissionsExt;

        use crate::temp_files::is_app_tmp_file;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        if running_as_root_is_untestable(dir.path()) {
            eprintln!(
                "skipping a_refused_staging_removal_is_carried_and_the_file_stays_sweepable: \
                 running as root — mode bits are not enforced, the refused-removal \
                 precondition cannot be set up"
            );
            return;
        }
        let _fault = fault_injection::arm_atomic_fault(
            fault_injection::AtomicFault::FailAndLockFolder(fault_injection::AtomicStep::WriteSync),
        );

        let result = write_target_file(&target, b"abc");
        // Restore even when the assertions below panic, so TempDir's
        // teardown can remove the directory.
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755))
            .expect("restoring mode bits must work");

        let err = result.expect_err("the injected failure must fail the write");
        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("the refusal must be WriteFailed, got: {err:?}");
        };
        let cleanup = failed
            .cleanup
            .as_ref()
            .expect("the refused removal must be carried, not dropped");
        assert_eq!(
            cleanup.raw_os_error(),
            Some(13),
            "the removal refusal is EACCES"
        );
        assert!(
            err.to_string().contains("could not be removed"),
            "the Display must say the leftover exists: {err}"
        );
        // The leftover is exactly one staging file under the sweep's
        // grammar — T-F2's debris contract.
        let leftover: Vec<String> = entry_names(dir.path())
            .into_iter()
            .filter(|name| name != "AGENTS.md")
            .collect();
        assert_eq!(
            leftover.len(),
            1,
            "exactly one staging file stays: {leftover:?}"
        );
        assert!(
            is_app_tmp_file(&leftover[0], "AGENTS.md"),
            "the leftover must be sweepable debris: {}",
            leftover[0]
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
    }

    // ---- the staging token and its collisions ---------------------------

    #[test]
    fn a_token_collision_retries_with_a_fresh_name_and_keeps_the_foreign_file() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // The exact name the first token will spell — pinned by
        // pre-creating it: the writer must hit the collision and move
        // on to the second token.
        let colliding = dir.path().join(".AGENTS.md.eunomia-abcd1234.tmp");
        fs::write(&colliding, b"foreign debris").expect("writing the fixture must work");
        let _tokens = fault_injection::fix_staging_tokens(&["abcd1234", "0f1e2d6c"]);

        write_target_file(&target, b"abc").expect("a single collision must be retried, not fatal");

        assert_eq!(fs::read(&target).expect("the write must land"), b"abc");
        assert_eq!(
            fs::read(&colliding).expect("the foreign file must never be touched"),
            b"foreign debris",
            "a collision is an error under the next token, never a clobber"
        );
        let mut names = entry_names(dir.path());
        names.retain(|name| name != "AGENTS.md");
        assert_eq!(
            names,
            [".AGENTS.md.eunomia-abcd1234.tmp"],
            "the foreign file stays, no second staging file remains"
        );
    }

    #[test]
    fn exhausted_token_attempts_fail_the_write_with_the_last_attempted_name() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let colliding = dir.path().join(".AGENTS.md.eunomia-abcd1234.tmp");
        fs::write(&colliding, b"foreign debris").expect("writing the fixture must work");
        // Every attempt collides on the same token.
        let _tokens = fault_injection::fix_staging_tokens(&["abcd1234", "abcd1234", "abcd1234"]);

        let err = write_target_file(&target, b"abc")
            .expect_err("an exhausted token budget must fail the write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("an exhausted budget must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert_eq!(
            failed.path, colliding,
            "the last attempted name is the fact"
        );
        assert_eq!(
            failed.source.kind(),
            io::ErrorKind::AlreadyExists,
            "the carried refusal is the collision itself"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(
            fs::read(&colliding).expect("the foreign file must never be touched"),
            b"foreign debris"
        );
    }

    #[test]
    fn two_collided_attempts_still_leave_the_third_token_a_landing() {
        // The budget's width pin (the ≥3 oracle, D-573): two collisions
        // are retried, and the THIRD token stages and lands. Shrinking
        // the shared bound to 2 exhausts the loop on the second
        // collision — the write fails typed and this test reddens (the
        // mutation check, rule 4); growing it to 5 reddens the
        // exhaustion test below instead (live entropy rescues the
        // fourth draw).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        // Both colliding tokens spell the SAME name — one fixture file
        // refuses them both; the third token is fresh.
        let colliding = dir.path().join(".AGENTS.md.eunomia-abcd1234.tmp");
        fs::write(&colliding, b"foreign debris").expect("writing the fixture must work");
        let _tokens = fault_injection::fix_staging_tokens(&["abcd1234", "abcd1234", "0f1e2d6c"]);

        write_target_file(&target, b"abc")
            .expect("two collisions must both be retried; the third token must land");

        assert_eq!(fs::read(&target).expect("the write must land"), b"abc");
        assert_eq!(
            fs::read(&colliding).expect("the foreign file must never be touched"),
            b"foreign debris",
            "a collision is an error under the next token, never a clobber"
        );
        let mut names = entry_names(dir.path());
        names.retain(|name| name != "AGENTS.md");
        assert_eq!(
            names,
            [".AGENTS.md.eunomia-abcd1234.tmp"],
            "the foreign file stays, no second staging file remains"
        );
    }

    // ---- the streaming primitive (D-557) ---------------------------------

    #[test]
    fn a_dropped_staging_file_cleans_up_and_leaves_the_target_untouched() {
        // The stage→publish window's error path, as the guard the
        // sites get for free: a staging file that never reaches a
        // publish (a failure anywhere in the site's own steps — the
        // kill-between-stage-and-publish shape at unit granularity)
        // removes itself and touches nothing else. The Drop-cleanup
        // mutation (neutering the guard's removal) redden exactly this
        // test.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");

        {
            let mut staging = StagingFile::create(&target).expect("the stage must succeed");
            staging
                .write_all(b"half-written")
                .expect("writing through the handle must work");
            staging
                .sync_all()
                .expect("settling through the handle must work");
        }

        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "an unpublished staging file must leave no debris and touch \
             nothing else"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
    }

    #[test]
    fn a_staged_publish_lands_the_bytes_and_removes_the_staging_name() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old content");

        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"the new content")
            .expect("writing through the handle must work");
        staging
            .sync_all()
            .expect("settling through the handle must work");
        staging
            .publish_by_rename(&target)
            .expect("the publish must succeed");

        assert_eq!(
            fs::read(&target).expect("the target must hold the new bytes"),
            b"the new content"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "a successful publish leaves no staging name behind"
        );
    }

    #[test]
    fn two_stagings_for_one_target_coexist_under_distinct_tokens() {
        // The unique-name half of the primitive: a crashed run's debris
        // cannot collide with the next attempt's staging file, because
        // two live stagings for the same target already coexist.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");

        let first = StagingFile::create(&target).expect("the first stage must succeed");
        let second = StagingFile::create(&target).expect("the second stage must succeed");

        assert_ne!(
            first.path(),
            second.path(),
            "each staging draw gets its own token"
        );
        assert!(first.path().is_file() && second.path().is_file());
        drop(first);
        drop(second);
        assert_eq!(
            entry_names(dir.path()),
            Vec::<String>::new(),
            "dropping both stagings removes both files"
        );
    }

    #[test]
    fn an_injected_temp_create_refusal_leaves_nothing_behind() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::TempCreate,
            io::Error::from_raw_os_error(13),
        ));

        let err = StagingFile::create(&target)
            .expect_err("an injected create refusal must fail the stage");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("an EACCES create refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert_eq!(err.os_code(), Some(13));
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "a refused create leaves nothing behind"
        );
    }

    #[test]
    fn an_injected_replace_refusal_cleans_the_staging_file_and_keeps_the_target() {
        // The atomicity pin of the publish arm: a refusal at the
        // rename step leaves the target byte-identical and removes the
        // staged file — the old-or-new invariant, driven through the
        // same fault point the whole-buffer pipeline uses.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"abc")
            .expect("writing through the handle must work");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::Replace,
            io::Error::from_raw_os_error(13),
        ));

        let err = staging
            .publish_by_rename(&target)
            .expect_err("an injected replace refusal must fail the publish");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("an EACCES replace refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::Replace);
        assert_eq!(err.os_code(), Some(13));
        assert!(
            failed.cleanup.is_none(),
            "the staged file was removed before the error was built"
        );
        assert_eq!(
            fs::read(&target).expect("the target must survive"),
            b"untouched"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "a failed publish removes the staging file"
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_injected_dir_sync_refusal_reports_after_the_rename_landed() {
        // The durability verdict's honest shape: the parent fsync is a
        // REPORTED step (the audit's finding was the best-effort arm
        // recovery had) — and it is the one step AFTER the atomic
        // transition, so its failure leaves the target wholly the new
        // content while still answering Err.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old content");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"abc")
            .expect("writing through the handle must work");
        staging
            .sync_all()
            .expect("settling through the handle must work");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::DirSync,
            io::Error::from_raw_os_error(5),
        ));

        let err = staging
            .publish_by_rename(&target)
            .expect_err("an injected parent-fsync refusal must fail the publish");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a parent-fsync refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::DirSync);
        assert_eq!(
            failed.path,
            dir.path(),
            "the DirSync refusal names the folder it was syncing"
        );
        assert_eq!(
            fs::read(&target).expect("the target holds the new content"),
            b"abc",
            "the rename already landed — the failure is the honest \
             post-transition report"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "the consumed staging name is gone (converged cleanup)"
        );
    }

    #[test]
    fn a_no_clobber_publish_refuses_to_overwrite_an_occupied_target() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"the incumbent");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"the challenger")
            .expect("writing through the handle must work");

        let outcome = staging
            .publish_no_clobber(&target)
            .expect("an occupied name is a verdict, not an error");

        assert_eq!(outcome, PublishOutcome::NameTaken);
        assert_eq!(
            fs::read(&target).expect("the incumbent must be untouched"),
            b"the incumbent",
            "the link refuses to replace an existing name"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "the refused staging file was removed by its guard"
        );
    }

    #[test]
    fn a_no_clobber_publish_links_the_staged_bytes_when_the_name_is_free() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"abc")
            .expect("writing through the handle must work");

        let outcome = staging
            .publish_no_clobber(&target)
            .expect("a free name must publish");

        assert_eq!(outcome, PublishOutcome::Published);
        assert_eq!(
            fs::read(&target).expect("the published bytes must be there"),
            b"abc"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["AGENTS.md"],
            "the staging name is removed after the link (debris)"
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_injected_dir_sync_refusal_reports_after_the_link_landed() {
        // The no-clobber arm carries §9.5 step 5 too (D-557 round 1:
        // the fourth publisher joins, so a durability fix to the
        // shared step reaches it): the refusal is post-transition —
        // the copy is published, the error is the honest report.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("copy.sqlite3");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"abc")
            .expect("writing through the handle must work");
        let _fault = fault_injection::arm_atomic_fault(fault_injection::AtomicFault::Fail(
            fault_injection::AtomicStep::DirSync,
            io::Error::from_raw_os_error(5),
        ));

        let err = staging
            .publish_no_clobber(&target)
            .expect_err("an injected parent-fsync refusal must fail the publish");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a parent-fsync refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::DirSync);
        assert_eq!(
            failed.path,
            dir.path(),
            "the DirSync refusal names the folder it was syncing"
        );
        assert_eq!(
            fs::read(&target).expect("the copy is published"),
            b"abc",
            "the link already landed — the failure is the honest \
             post-transition report"
        );
        assert_eq!(
            entry_names(dir.path()),
            ["copy.sqlite3"],
            "the staged name was removed (debris, best-effort)"
        );
    }

    #[test]
    fn a_target_without_a_parent_folder_is_refused_before_anything_exists() {
        // The same shape refusal `write_with_anchor` makes: a bare
        // relative name has no folder to stage in.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let _guard = dir; // keep the fixture alive; the target names no folder
        let target = Path::new("AGENTS.md");

        let err = StagingFile::create(target).expect_err("a bare relative target must be refused");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("the no-parent refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert_eq!(failed.source.kind(), io::ErrorKind::InvalidInput);
    }

    #[test]
    #[should_panic(expected = "the staging handle is open until close_handle")]
    fn writing_after_close_handle_is_a_loud_caller_bug() {
        // The documented `# Panics` invariant: the handle arm and the
        // external-writer arm are mutually exclusive; mixing them
        // fails loudly instead of silently writing nowhere.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging.close_handle();
        let _ = staging.write_all(b"abc");
    }

    #[test]
    fn a_no_clobber_failure_classifies_the_refused_link_with_a_converged_cleanup() {
        // The error arm of the no-clobber publish: a link that refuses
        // for any reason other than an occupied name answers
        // WriteFailed{Replace}, and the staged file's removal is
        // reported through the cleanup field (here converged — the
        // fixture removed the staged file itself, the raced-away
        // shape).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("AGENTS.md");
        let mut staging = StagingFile::create(&target).expect("the stage must succeed");
        staging
            .write_all(b"abc")
            .expect("writing through the handle must work");
        staging.close_handle();
        // The staged file vanishes before the publish — the link then
        // refuses NotFound, the non-lock non-clobber error class.
        fs::remove_file(staging.path()).expect("the fixture must remove the staged file");

        let err = staging
            .publish_no_clobber(&target)
            .expect_err("a vanished staged file must fail the link");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("a refused link must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::Replace);
        assert_eq!(failed.source.kind(), io::ErrorKind::NotFound);
        assert!(
            failed.cleanup.is_none(),
            "the raced-away staging file is converged, not a failure"
        );
        assert!(!target.exists(), "nothing landed at the target");
    }

    #[cfg(unix)]
    #[test]
    fn the_owner_only_creation_arm_creates_the_staged_file_at_0600() {
        // D-545's mechanism, moved house: the staged file is owner-only
        // from the moment it exists (the mutation — creating at the
        // default mode instead — reddens the watcher-level store test
        // through VACUUM INTO, and this pin directly).
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = dir.path().join("copy.sqlite3");

        let staging =
            StagingFile::create_owner_only(&target).expect("the owner-only stage must succeed");

        let mode = fs::metadata(staging.path())
            .expect("the staged file must be statable")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600, "the staged file is owner-only at creation");
    }

    // ---- the Unix mode copy (§9.5 step 2) --------------------------------

    #[cfg(unix)]
    #[test]
    fn the_replaced_file_inherits_the_targets_unix_mode() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old");
        // A mode no platform default produces, with no write bit for
        // group and a stray read bit for other.
        fs::set_permissions(&target, fs::Permissions::from_mode(0o604))
            .expect("chmod on the fixture must work");

        write_target_file(&target, b"new").expect("the write must succeed");

        assert_eq!(
            mode_of(&target),
            0o604,
            "the replaced file keeps the owner's mode, exactly"
        );

        // The full-mask ruling, pinned through the sticky bit: the
        // copy is chmod `& 0o7777`, and a `0o777` mask mutant loses
        // sticky — the one special bit the kernel's killpriv policy
        // lets survive a write (setuid/setgid are stripped from ANY
        // file at write time by the kernel itself, whatever the
        // module does; sticky rides along).
        fs::set_permissions(&target, fs::Permissions::from_mode(0o1604))
            .expect("chmod on the fixture must work");
        write_target_file(&target, b"newer").expect("the second write must succeed");
        assert_eq!(mode_of(&target), 0o1604);
    }

    // ---- the caller seam: resolution happened before (§9.5 step 1) -------

    #[cfg(unix)]
    #[test]
    fn a_resolved_symlink_target_writes_the_real_file_and_keeps_the_link() {
        // T-F6's shape, driven from the caller side: the pipeline
        // resolves (T-062), this module renames over the resolved
        // path — the link itself is never the write target.
        use std::os::unix::fs::symlink;

        use crate::paths::resolve_target_path;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        existing(dir.path(), "AGENTS.md", b"old");
        symlink("AGENTS.md", dir.path().join("CLAUDE.md")).expect("creating the symlink must work");

        let resolved = resolve_target_path(dir.path(), "CLAUDE.md").expect("the link must resolve");
        assert_eq!(resolved.file_name(), "AGENTS.md");

        write_target_file(resolved.path(), b"new").expect("the write must land on the real file");

        assert_eq!(
            fs::read(dir.path().join("AGENTS.md")).expect("the real file"),
            b"new"
        );
        assert!(
            fs::symlink_metadata(dir.path().join("CLAUDE.md"))
                .expect("the link must still exist")
                .file_type()
                .is_symlink(),
            "the link survives the write"
        );
    }

    // ---- degenerate target shapes ----------------------------------------

    #[test]
    fn a_bare_relative_target_is_refused_without_staging_anything() {
        // The resolved targets of D-092 are absolute; a bare name has
        // no folder to stage in and must be refused, not staged into
        // the process's working directory.
        let err = write_target_file(Path::new("AGENTS.md"), b"abc")
            .expect_err("a bare relative target must be refused");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("the refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::TempCreate);
        assert_eq!(failed.source.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(err.os_code(), None, "no OS call was made");
    }

    #[test]
    fn a_degenerate_file_name_is_refused_by_the_staging_grammar() {
        // A name the grammar (and the sweep) refuse: NUL can never be
        // a real file name, but it can be constructed — the builder
        // must refuse it before anything exists on disk. (`.`/`..`
        // never reach the builder: std's `file_name` normalizes them
        // away into the no-file-name refusal above.)
        let target = PathBuf::from("/repo/AGENTS\0.md");

        let err =
            write_target_file(&target, b"abc").expect_err("a degenerate name must be refused");

        assert!(
            matches!(err, AtomicWriteError::NameFailed { .. }),
            "the staging-name builder must refuse it, got: {err:?}"
        );
        assert!(
            matches!(
                err.source(),
                Some(source) if source.to_string() == TmpNameError::InvalidTargetName.to_string()
            ),
            "the refusal is the builder's own typed error: {err:?}"
        );
    }

    // ---- the Windows replace arm -----------------------------------------

    #[cfg(windows)]
    #[test]
    fn the_windows_replace_swaps_an_existing_file() {
        // Runs on the CI Windows leg: the MoveFileExW arm replaces an
        // existing target with the staging file's bytes, in one call,
        // no retries.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"old");
        let staging = existing(dir.path(), "staging.tmp", b"new");

        replace_target(&staging, &target).expect("the replace must succeed");

        assert_eq!(
            fs::read(&target).expect("the target must hold the new bytes"),
            b"new"
        );
        assert!(!staging.exists(), "the staging file is gone");
    }

    #[cfg(windows)]
    #[test]
    fn a_target_open_without_share_delete_is_retried_then_file_locked() {
        // T-F8, the acceptance criterion: an editor holds the target
        // open without FILE_SHARE_DELETE — the REAL MoveFileExW
        // refuses (32 for this share-mode shape; 5 if the OS twists
        // through an ACL check — either of the two §9.5 codes), the
        // schedule runs between the real refusals, and the write ends
        // E_FILE_LOCKED with the original intact and the staging file
        // removed. The recording clock keeps the CI leg from really
        // sleeping 1.3 s; the refusals themselves are the OS's own.
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let target = existing(dir.path(), "AGENTS.md", b"untouched");
        {
            // FILE_SHARE_READ | FILE_SHARE_WRITE, deliberately NO
            // FILE_SHARE_DELETE: the replace must delete the target,
            // and the holder does not allow it.
            let _holder = fs::OpenOptions::new()
                .read(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .open(&target)
                .expect("the fixture must be able to hold the target open");
            let _clock = fault_injection::arm_pause_recording();

            let err = write_target_file(&target, b"abc")
                .expect_err("a held-open target must fail the write");

            let AtomicWriteError::FileLocked(failed) = &err else {
                panic!("the exhausted retries must be E_FILE_LOCKED, got: {err:?}");
            };
            assert_eq!(failed.path, target);
            assert!(
                err.to_string().contains("3 retries failed"),
                "the §10 text pins the whole schedule ran: {err}"
            );
            assert!(
                matches!(err.os_code(), Some(32) | Some(5)),
                "a real §9.5 lock refusal rides for the log line: {:?}",
                err.os_code()
            );
            assert!(failed.cleanup.is_none(), "the staging file was removed");
            assert_eq!(
                fault_injection::recorded_lock_pauses(),
                [
                    Duration::from_millis(100),
                    Duration::from_millis(300),
                    Duration::from_millis(900),
                ],
                "the real schedule ran between the real refusals"
            );
            assert_eq!(
                fs::read(&target).expect("the target must survive"),
                b"untouched"
            );
            assert_eq!(entry_names(dir.path()), ["AGENTS.md"]);
        }
        // The holder is gone — §10's remedy is the idempotent retry:
        // the same write must now land.
        write_target_file(&target, b"abc").expect("the write must land once the holder closed");
        assert_eq!(fs::read(&target).expect("the file must exist"), b"abc");
    }

    // ---- the error contract ----------------------------------------------

    #[test]
    fn display_source_chain_and_os_codes_follow_the_contract() {
        // WriteFailed: the step, the path and the OS error in the
        // text; the io error in the source chain.
        let write_failed = AtomicWriteError::WriteFailed(WriteFailed {
            step: WriteStep::Replace,
            path: PathBuf::from("/repo/AGENTS.md"),
            source: io::Error::from_raw_os_error(13),
            cleanup: None,
        });
        assert!(
            write_failed.to_string().starts_with(
                "the atomic write failed while replacing the target /repo/AGENTS.md: "
            ),
            "the Display must name the step and the path: {write_failed}"
        );
        assert_eq!(write_failed.os_code(), Some(13));
        assert_eq!(
            write_failed.source().map(|source| source.to_string()),
            Some(io::Error::from_raw_os_error(13).to_string())
        );

        // The exhausted Windows lock: the step, the path, the retry
        // count and the OS error in the text; the io error in the
        // source chain. The step and the retry count are the
        // Display's own constants now (D-541 — the struct carries no
        // such fields), so the text pins them.
        let file_locked = AtomicWriteError::FileLocked(FileLockedFailure {
            path: PathBuf::from("/repo/AGENTS.md"),
            source: io::Error::from_raw_os_error(32),
            cleanup: None,
        });
        assert!(
            file_locked.to_string().starts_with(
                "the atomic write failed while replacing the target /repo/AGENTS.md: \
                 the file is locked by another process, 3 retries failed: "
            ),
            "the Display must name the step, the path and the retries: {file_locked}"
        );
        assert_eq!(file_locked.os_code(), Some(32));
        assert_eq!(
            file_locked.source().map(|source| source.to_string()),
            Some(io::Error::from_raw_os_error(32).to_string())
        );

        // The pre-write disk-full verdict: both numbers, no OS code.
        let pre_check = AtomicWriteError::DiskFull(DiskFullFailure {
            path: PathBuf::from("/repo/AGENTS.md"),
            step: None,
            free: Some(10),
            required: 12,
            source: None,
            cleanup: None,
        });
        assert_eq!(
            pre_check.to_string(),
            "not enough space on the volume of /repo/AGENTS.md: 10 bytes available, 12 required"
        );
        assert_eq!(pre_check.os_code(), None);
        assert!(pre_check.source().is_none());

        // The mid-write verdict: the OS error is the fact, the step
        // rides along.
        let mid_write = AtomicWriteError::DiskFull(DiskFullFailure {
            path: PathBuf::from("/repo/AGENTS.md"),
            step: Some(WriteStep::WriteSync),
            free: None,
            required: 12,
            source: Some(io::Error::from_raw_os_error(28)),
            cleanup: None,
        });
        assert!(
            mid_write
                .to_string()
                .starts_with("no space left while writing /repo/AGENTS.md: "),
            "the Display must lead with the OS fact: {mid_write}"
        );
        assert_eq!(mid_write.os_code(), Some(28));

        // The verify failures: digest and unreadable shapes.
        let digest = AtomicWriteError::VerifyFailed(VerifyFailed {
            path: PathBuf::from("/repo/AGENTS.md"),
            expected_size: 3,
            expected_sha256_hex: ABC_SHA256.to_owned(),
            mismatch: VerifyMismatch::Digest {
                actual_sha256_hex: EMPTY_SHA256.to_owned(),
            },
            cleanup: None,
        });
        assert_eq!(
            digest.to_string(),
            format!(
                "the written file /repo/AGENTS.md failed the check: sha256 {ABC_SHA256} expected, {EMPTY_SHA256} found"
            )
        );
        assert_eq!(digest.os_code(), None);

        let unreadable = AtomicWriteError::VerifyFailed(VerifyFailed {
            path: PathBuf::from("/repo/AGENTS.md"),
            expected_size: 3,
            expected_sha256_hex: ABC_SHA256.to_owned(),
            mismatch: VerifyMismatch::Unreadable {
                source: io::Error::from_raw_os_error(13),
            },
            cleanup: None,
        });
        assert!(
            unreadable.to_string().contains("could not be read back"),
            "the Display must state the refusal: {unreadable}"
        );
        assert_eq!(unreadable.os_code(), Some(13));

        // The pre-publish size shape (T-650/D-621): the Display
        // carries both sizes and the refused staging removal.
        let sized = AtomicWriteError::VerifyFailed(VerifyFailed {
            path: PathBuf::from("/repo/AGENTS.md"),
            expected_size: 3,
            expected_sha256_hex: ABC_SHA256.to_owned(),
            mismatch: VerifyMismatch::Size { actual_size: 2 },
            cleanup: Some(io::Error::from_raw_os_error(13)),
        });
        let sized_text = sized.to_string();
        assert!(
            sized_text.contains("3 bytes expected, 2 found"),
            "the Display must carry both sizes: {sized_text}"
        );
        assert!(
            sized_text.contains("the staging file could not be removed"),
            "the Display must carry the cleanup refusal: {sized_text}"
        );
        assert_eq!(sized.os_code(), None);

        // The name refusal chains to the builder's typed error.
        let name_failed = AtomicWriteError::NameFailed {
            source: TmpNameError::InvalidTargetName,
        };
        assert_eq!(
            name_failed.to_string(),
            format!(
                "the staging name was refused: {}",
                TmpNameError::InvalidTargetName
            )
        );
        assert!(name_failed.source().is_some());
    }

    // ---- the anchored entry (D-364) --------------------------------------

    /// The pause-machinery wait the anchored swap tests park on (the
    /// kill-suite integration discipline: long enough for a loaded
    /// CI leg, short enough to fail loudly on a deadlock).
    #[cfg(unix)]
    const ANCHOR_WAIT: Duration = Duration::from_secs(30);

    /// The card's T-400 regression, preflight half: the write parks
    /// at its entry (the §9.4 phase-2 → §9.5 seam, before the
    /// anchor), the project root is renamed away and replaced by a
    /// symlink to an EXTERNAL directory holding a same-named file,
    /// and the pause releases. The anchored write must refuse TYPED
    /// at the anchor — the no-follow walk meets the swapped
    /// component — with the OS code riding for §10's log line, and
    /// both the external file and the moved original stay exactly as
    /// they were. The preflight resolution is the REAL one
    /// (`resolve_target_path`), the exact answer phase 3 carries.
    #[cfg(unix)]
    #[test]
    fn a_root_swapped_before_the_anchored_write_is_refused_and_the_external_file_untouched() {
        use std::os::unix::fs::symlink;
        use std::sync::mpsc;
        use std::thread;

        use crate::fault_injection::{PausePlan, PausePoint, arm_pause};
        use crate::paths::resolve_target_path;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let root = temp.path().join("repo");
        fs::create_dir(&root).expect("the fixture root must be creatable");
        existing(&root, "AGENTS.md", b"the original");
        let resolved = resolve_target_path(&root, "AGENTS.md").expect("the target must resolve");

        // The external bait, planted for real: a same-named file with
        // distinct bytes, so any write that lands in it through the
        // swapped link is exactly observable.
        let moved = temp.path().join("repo-moved");
        let external = temp.path().join("external");
        fs::create_dir(&external).expect("the external fixture must be creatable");
        fs::write(external.join("AGENTS.md"), b"EXTERNAL DATA")
            .expect("planting the external file must work");

        // The worker arms the write-entry pause on ITS thread (the
        // pause is thread-local — the kill-suite discipline) and
        // hands the control end over.
        let (control_tx, control_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = {
            let target = resolved.path().to_owned();
            thread::spawn(move || {
                let (_guard, control) = arm_pause(PausePlan {
                    point: PausePoint::WriteEntry,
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
            .recv_timeout(ANCHOR_WAIT)
            .expect("the worker must arm the pause");
        assert_eq!(
            control.wait_for_arrival(ANCHOR_WAIT),
            Some(PausePoint::WriteEntry),
            "the write must park before the anchor"
        );

        // THE SWAP: the root moves away, the external symlink takes
        // its pathname — the card's exact attack.
        fs::rename(&root, &moved).expect("the root must move");
        symlink(&external, &root).expect("planting the replacement must work");
        control.release();
        worker.join().expect("the worker must not panic");
        let err = done_rx
            .recv_timeout(ANCHOR_WAIT)
            .expect("the released write must report")
            .expect_err("the swapped root must refuse the anchored write");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("the anchor refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(
            failed.step,
            WriteStep::Anchor,
            "the refusal is the anchor's own typed step"
        );
        // The walk's refusal code is the OS's own spelling of "the
        // component is not the directory the chain verified": Linux
        // answers ENOTDIR (20) for a symlink under
        // `O_DIRECTORY|O_NOFOLLOW`, an ELOOP spelling (40/62) where
        // the platform has one — the raw code rides for §10's log
        // line either way, and it is always an OS fact (never None).
        let os_code = err.os_code();
        assert!(
            matches!(os_code, Some(20) | Some(40) | Some(62)),
            "the no-follow walk met the swapped component: {os_code:?}"
        );
        // The external file is untouched — the P0's whole point.
        assert_eq!(
            fs::read(external.join("AGENTS.md")).expect("the external file must be readable"),
            b"EXTERNAL DATA",
            "the external file was never touched"
        );
        assert_eq!(
            entry_names(&external),
            ["AGENTS.md"],
            "no staging debris in the external tree"
        );
        // The moved original is untouched too: the write refused
        // before anything was created.
        assert_eq!(
            fs::read(moved.join("AGENTS.md")).expect("the moved original must be readable"),
            b"the original"
        );
        assert_eq!(entry_names(&moved), ["AGENTS.md"]);
    }

    /// The binding half of the card's regression: the SAME swap after
    /// the staging file is written (the write parked at T-F2's
    /// window) cannot redirect the write — the replace is a
    /// `renameat` under the anchor's open handle, so the write lands
    /// in the MOVED verified directory (the inode preflight
    /// verified, wherever it now lives) and the external replacement
    /// is never touched. The success shape of the fd binding.
    #[cfg(unix)]
    #[test]
    fn a_root_swapped_after_staging_lands_in_the_moved_verified_directory() {
        use std::os::unix::fs::symlink;
        use std::sync::mpsc;
        use std::thread;

        use crate::fault_injection::{PausePlan, PausePoint, arm_pause};
        use crate::paths::resolve_target_path;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let root = temp.path().join("repo");
        fs::create_dir(&root).expect("the fixture root must be creatable");
        existing(&root, "AGENTS.md", b"the original");
        let resolved = resolve_target_path(&root, "AGENTS.md").expect("the target must resolve");

        let moved = temp.path().join("repo-moved");
        let external = temp.path().join("external");
        fs::create_dir(&external).expect("the external fixture must be creatable");
        fs::write(external.join("AGENTS.md"), b"EXTERNAL DATA")
            .expect("planting the external file must work");

        // The worker parks AFTER the staging file is written and
        // settled, BEFORE the rename (T-F2's window) — the anchor is
        // already open at that point, which is exactly what this
        // test pins.
        let (control_tx, control_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = {
            let target = resolved.path().to_owned();
            thread::spawn(move || {
                let (_guard, control) = arm_pause(PausePlan {
                    point: PausePoint::StagingSettled,
                    skip: 0,
                });
                control_tx
                    .send(control)
                    .expect("handing the control over must work");
                let outcome = write_target_file_anchored(&target, b"abc");
                done_tx
                    .send(outcome.expect("the released write must land"))
                    .expect("reporting the outcome must work");
            })
        };
        let control = control_rx
            .recv_timeout(ANCHOR_WAIT)
            .expect("the worker must arm the pause");
        assert_eq!(
            control.wait_for_arrival(ANCHOR_WAIT),
            Some(PausePoint::StagingSettled),
            "the write must park between the staging and the rename"
        );

        // THE SWAP, in the parked window.
        fs::rename(&root, &moved).expect("the root must move");
        symlink(&external, &root).expect("planting the replacement must work");
        control.release();
        worker.join().expect("the worker must not panic");
        let written = done_rx
            .recv_timeout(ANCHOR_WAIT)
            .expect("the released write must report");

        // The write landed in the MOVED verified directory, whole and
        // verified (the FIPS oracle, not a self-derived digest).
        assert_eq!(
            fs::read(moved.join("AGENTS.md")).expect("the moved target must be readable"),
            b"abc",
            "the write followed the verified inode, not the pathname"
        );
        assert_eq!(
            entry_names(&moved),
            ["AGENTS.md"],
            "no debris in the moved tree"
        );
        assert_eq!(written.sha256_hex, ABC_SHA256);
        assert_eq!(written.size, 3);
        // The external replacement was never touched.
        assert_eq!(
            fs::read(external.join("AGENTS.md")).expect("the external file must be readable"),
            b"EXTERNAL DATA",
            "the external file was never touched"
        );
        assert_eq!(entry_names(&external), ["AGENTS.md"]);
    }

    /// The anchored entry's shape contract: the walk starts at the
    /// filesystem root, so a RELATIVE target (which the caller-named
    /// entry would happily stage into the working directory's tree)
    /// is refused typed before any probe or syscall — nothing on
    /// disk, no OS code.
    #[test]
    fn an_anchored_relative_target_is_refused_before_anything_is_touched() {
        let err = write_target_file_anchored(Path::new("repo/AGENTS.md"), b"abc")
            .expect_err("a relative target must be refused");

        let AtomicWriteError::WriteFailed(failed) = &err else {
            panic!("the shape refusal must be WriteFailed, got: {err:?}");
        };
        assert_eq!(failed.step, WriteStep::Anchor);
        assert_eq!(
            failed.source.kind(),
            io::ErrorKind::InvalidInput,
            "the refusal names the shape, not an OS fact"
        );
        assert_eq!(err.os_code(), None, "no OS call was made");
    }

    /// The anchored entry's happy path: the same bytes, the same
    /// digest (the FIPS oracle), no debris — over the REAL resolution
    /// (`resolve_target_path`'s canonical answer, the production
    /// input shape).
    #[cfg(unix)]
    #[test]
    fn an_anchored_write_lands_the_same_bytes_digest_and_no_debris() {
        use crate::paths::resolve_target_path;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let root = temp.path().join("repo");
        fs::create_dir(&root).expect("the fixture root must be creatable");
        existing(&root, "AGENTS.md", b"old");

        let resolved = resolve_target_path(&root, "AGENTS.md").expect("the target must resolve");
        let written = write_target_file_anchored(resolved.path(), b"abc")
            .expect("the anchored write must land");

        assert_eq!(
            fs::read(resolved.path()).expect("the target must be readable"),
            b"abc"
        );
        assert_eq!(written.sha256_hex, ABC_SHA256);
        assert_eq!(written.size, 3);
        assert_eq!(entry_names(&root), ["AGENTS.md"]);
    }

    /// The Windows verified entry's guard comparison, driven on the
    /// Linux legs (the `#[cfg(any(windows, test))]` precedent of
    /// D-099's FileLocked variant): an intact chain matches its own
    /// canonical form; the REAL swap — the folder renamed away and
    /// its pathname taken by a symlink — makes the canonicalization
    /// resolve elsewhere and answers the typed divergence; a chain
    /// that no longer resolves at all carries the OS refusal. The
    /// comparison itself has no platform branch; the Windows wiring
    /// of its two call sites is compile-checked for the target
    /// (the D-099 ladder: mechanics tested platform-neutrally, the
    /// platform arm cross-checked).
    #[cfg(unix)]
    #[test]
    fn the_windows_anchor_guard_compares_the_canonical_chain() {
        use std::os::unix::fs::symlink;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let verified = temp.path().join("repo");
        fs::create_dir(&verified).expect("the fixture folder must be creatable");
        // The handed form: preflight's canonical answer (what the
        // production guard receives) — built with the project's own
        // canonicalizer, not std's twin (rule 3).
        let canonical =
            crate::canonicalize_raw(&verified).expect("the fixture folder must canonicalize");

        canonical_parent_chain_matches(&canonical)
            .expect("an intact chain matches its own canonical form");

        // THE SWAP: the folder moves, an external symlink takes its
        // pathname — the handed form now canonicalizes elsewhere.
        let external = temp.path().join("external");
        fs::create_dir(&external).expect("the external fixture must be creatable");
        fs::rename(&verified, temp.path().join("repo-moved"))
            .expect("the fixture folder must move");
        symlink(&external, &verified).expect("planting the replacement must work");
        let refusal = canonical_parent_chain_matches(&canonical)
            .expect_err("a swapped chain must be refused");
        assert_eq!(
            refusal.kind(),
            io::ErrorKind::InvalidInput,
            "the divergence is a comparison fact, not an OS failure"
        );

        // The vanished-chain shape (no replacement at all): the OS
        // refusal rides — the tree the preflight verified is not
        // there.
        let missing = canonical.with_file_name("never-there");
        let refusal =
            canonical_parent_chain_matches(&missing).expect_err("a missing chain must be refused");
        assert_eq!(
            refusal.kind(),
            io::ErrorKind::NotFound,
            "the missing chain carries the OS fact"
        );
    }

    /// The guard's SPELLING half, pinned on the Windows leg only
    /// (`dunce::simplified` is a no-op on the other targets — its
    /// `is_safe_to_strip_unc` answers `false` there — so no Unix leg
    /// can drive the duality): a folder under the 260-character strip
    /// bound answers its canonical form in the STRIPPED spelling,
    /// while a target whose spelling crosses the bound hands the
    /// guard the folder's VERBATIM twin (an existing beyond-bound
    /// file canonicalizes to the verbatim form, so its parent — the
    /// folder the write hands the guard — rides the verbatim
    /// spelling). The two spellings name the same tree: a byte
    /// comparison refuses exactly this pair (the D-364 round-1 P1,
    /// the false refusal of long projects), and
    /// `dunce::simplified` absorbs the duality — the guard's
    /// question stays the tree, not the spelling. The asserted
    /// preconditions carry the falsifiability (rule 4): the two
    /// forms are distinct by construction, so deleting `simplified`
    /// from the comparison reddens this test — the end-to-end
    /// beyond-MAX_PATH platform test cannot pin it (its fixture's
    /// parent is itself past the bound, where the canonicalizer
    /// keeps the verbatim spelling and a byte comparison passes).
    #[cfg(windows)]
    #[test]
    fn the_windows_anchor_guard_absorbs_the_verbatim_stripped_duality() {
        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let folder = temp.path().join("repo");
        fs::create_dir(&folder).expect("the fixture folder must be creatable");
        // The canonicalizer's own answer (rule 3): the stripped
        // spelling of an under-the-bound folder.
        let stripped =
            crate::canonicalize_raw(&folder).expect("the fixture folder must canonicalize");
        // The verbatim twin: the spelling the resolver hands the
        // guard when the TARGET crosses the strip bound (dunce's own
        // duality — strip under the bound, keep verbatim past it).
        let verbatim = PathBuf::from(format!("\\\\?\\{}", stripped.display()));
        assert!(
            !stripped
                .as_os_str()
                .as_encoded_bytes()
                .starts_with(b"\\\\?\\"),
            "precondition: the canonical answer must be the stripped spelling, got {stripped:?}"
        );
        assert!(
            verbatim.as_os_str().as_encoded_bytes().len() <= 260,
            "precondition: the verbatim handed form must sit under the strip bound, got \
             {verbatim:?}"
        );

        canonical_parent_chain_matches(&verbatim)
            .expect("the spelling duality is not a divergence — the tree is the same");
    }

    /// D-364 reading 6, pinned: the mode copy stats the entry
    /// NO-FOLLOW, so a final entry that became a symlink is the
    /// creation posture — the replacement (which replaces the LINK
    /// entry, never the pointed-to file) carries the same rights a
    /// fresh std create would, compared against a same-folder
    /// reference created with std's own defaults (the umask-honest
    /// oracle, never a hard-coded mode), NOT the followed file's
    /// 0o604.
    #[cfg(unix)]
    #[test]
    fn a_target_entry_that_became_a_symlink_takes_the_platform_default_mode() {
        use std::os::unix::fs::{PermissionsExt, symlink};

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        // The pointed-to file, with a mode the platform default is not.
        existing(dir.path(), "real-target", b"old");
        fs::set_permissions(
            dir.path().join("real-target"),
            fs::Permissions::from_mode(0o604),
        )
        .expect("chmod on the fixture must work");
        symlink("real-target", dir.path().join("AGENTS.md"))
            .expect("planting the link entry must work");
        let target = dir.path().join("AGENTS.md");

        write_target_file(&target, b"new").expect("replacing a link entry must succeed");

        // The link entry was replaced by a regular file; the
        // pointed-to file keeps its own bytes and mode.
        assert!(
            fs::symlink_metadata(&target)
                .expect("the entry must be statable")
                .file_type()
                .is_file(),
            "the rename replaced the link entry itself"
        );
        assert_eq!(
            fs::read(dir.path().join("real-target")).expect("the pointed-to file must be readable"),
            b"old",
            "the pointed-to file was never the write target"
        );
        // The replacement's rights are the create default, not the
        // followed file's 0o604: the same-folder reference built with
        // std's own `create_new` defaults is the oracle (whatever the
        // running umask is).
        let reference = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.path().join("reference"))
            .expect("creating the reference must work");
        drop(reference);
        assert_eq!(
            mode_of(&target),
            mode_of(&dir.path().join("reference")),
            "the replacement carries the create default, not the followed mode"
        );
    }

    /// The policy split's own pin (the D-233 export contract): the
    /// CALLER-NAMED entry's parent opens by pathname — a folder
    /// reached through a symlink is writable there, exactly as
    /// before D-364. Only the ANCHORED entry refuses such a chain
    /// (the swap tests above); a mutant that walks caller-named paths
    /// dies here.
    #[cfg(unix)]
    #[test]
    fn a_caller_named_write_through_a_symlinked_folder_still_lands() {
        use std::os::unix::fs::symlink;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let real = temp.path().join("real");
        fs::create_dir(&real).expect("the real fixture must be creatable");
        symlink("real", temp.path().join("aliased")).expect("planting the alias must work");

        let target = temp.path().join("aliased").join("AGENTS.md");
        write_target_file(&target, b"abc")
            .expect("the caller-named write through the alias must land");

        assert_eq!(
            fs::read(real.join("AGENTS.md")).expect("the write must land in the real folder"),
            b"abc"
        );
    }

    /// D-364 reading 2's claimed IMPROVEMENT, pinned (the round-1
    /// P2-4): the caller-named entry's operations bind to the parent
    /// handle opened at entry — a swap between the staging and the
    /// rename (T-F2's window) cannot redirect the later steps through
    /// a fresh pathname resolution: the write lands in the MOVED
    /// directory and the external replacement is never touched. The
    /// caller-named twin of
    /// `a_root_swapped_after_staging_lands_in_the_moved_verified_directory`;
    /// a mutant reverting the caller-named arm's replace to pathname
    /// operations dies here.
    #[cfg(unix)]
    #[test]
    fn a_caller_named_write_swapped_after_staging_lands_in_the_moved_folder() {
        use std::os::unix::fs::symlink;
        use std::sync::mpsc;
        use std::thread;

        use crate::fault_injection::{PausePlan, PausePoint, arm_pause};

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        let root = temp.path().join("repo");
        fs::create_dir(&root).expect("the fixture root must be creatable");
        existing(&root, "AGENTS.md", b"the original");

        let external = temp.path().join("external");
        fs::create_dir(&external).expect("the external fixture must be creatable");
        fs::write(external.join("AGENTS.md"), b"EXTERNAL DATA")
            .expect("planting the external file must work");

        let (control_tx, control_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = {
            let target = root.join("AGENTS.md");
            thread::spawn(move || {
                let (_guard, control) = arm_pause(PausePlan {
                    point: PausePoint::StagingSettled,
                    skip: 0,
                });
                control_tx
                    .send(control)
                    .expect("handing the control over must work");
                let outcome = write_target_file(&target, b"abc");
                done_tx
                    .send(outcome.expect("the released write must land"))
                    .expect("reporting the outcome must work");
            })
        };
        let control = control_rx
            .recv_timeout(ANCHOR_WAIT)
            .expect("the worker must arm the pause");
        assert_eq!(
            control.wait_for_arrival(ANCHOR_WAIT),
            Some(PausePoint::StagingSettled),
            "the write must park between the staging and the rename"
        );

        // THE SWAP, in the parked window.
        let moved = temp.path().join("repo-moved");
        fs::rename(&root, &moved).expect("the root must move");
        symlink(&external, &root).expect("planting the replacement must work");
        control.release();
        worker.join().expect("the worker must not panic");
        done_rx
            .recv_timeout(ANCHOR_WAIT)
            .expect("the released write must report");

        // The write landed in the MOVED folder (the handle the entry
        // opened), and the external replacement was never touched.
        assert_eq!(
            fs::read(moved.join("AGENTS.md")).expect("the moved target must be readable"),
            b"abc",
            "the caller-named write followed its entry-open handle"
        );
        assert_eq!(
            fs::read(external.join("AGENTS.md")).expect("the external file must be readable"),
            b"EXTERNAL DATA",
            "the external file was never touched"
        );
        assert_eq!(entry_names(&external), ["AGENTS.md"]);
    }

    /// The walk's permission posture on Linux (the round-1 P2-5 fix,
    /// pinned): intermediate components open `O_PATH` — the
    /// search-only handle — so a chain of EXECUTE-ONLY ancestors (a
    /// hardened shared layout, 0o711) still reaches the target
    /// exactly as the pathname resolution always did; no new read
    /// requirement rides the chain. The final folder keeps its own
    /// read requirement (the handle is fsync-able). A mutant opening
    /// the intermediate components read-only dies here (EACCES at
    /// the anchor).
    #[cfg(target_os = "linux")]
    #[test]
    fn an_anchored_write_descends_through_execute_only_ancestors() {
        use std::os::unix::fs::PermissionsExt;

        use crate::paths::resolve_target_path;

        let temp = TempDir::new().expect("a temporary directory must be creatable");
        // The chain: <temp>/shared (0111) / repo (0755) / AGENTS.md —
        // the walk must pass THROUGH the execute-only ancestor. 0111,
        // not 0711: the fixture's owner IS this process, and 0711
        // would leave the owner's read bit on — the mode that makes
        // the chain execute-only FOR THE RUNNING USER is 0111.
        let shared = temp.path().join("shared");
        let root = shared.join("repo");
        fs::create_dir_all(&root).expect("the fixture chain must be creatable");
        existing(&root, "AGENTS.md", b"old");
        if running_as_root_is_untestable(&root) {
            eprintln!(
                "skipping an_anchored_write_descends_through_execute_only_ancestors: \
                 running as root — mode bits are not enforced, the execute-only \
                 precondition cannot be set up"
            );
            return;
        }
        fs::set_permissions(&shared, fs::Permissions::from_mode(0o111))
            .expect("chmod on the ancestor must work");
        let restored = guard_restore(&shared);

        let resolved = resolve_target_path(&root, "AGENTS.md").expect("the target must resolve");
        let written = write_target_file_anchored(resolved.path(), b"abc")
            .expect("the anchored write must descend through the execute-only ancestor");

        assert_eq!(
            fs::read(resolved.path()).expect("the target must be readable"),
            b"abc"
        );
        assert_eq!(written.sha256_hex, ABC_SHA256);
        drop(restored);
    }

    /// Restores the ancestor's mode however the guarded test exits,
    /// so the TempDir teardown can remove the chain (the
    /// refused-cleanup fixtures' restore discipline).
    #[cfg(target_os = "linux")]
    struct ModeRestore(std::path::PathBuf);

    #[cfg(target_os = "linux")]
    impl Drop for ModeRestore {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt;

            let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
        }
    }

    #[cfg(target_os = "linux")]
    fn guard_restore(path: &Path) -> ModeRestore {
        ModeRestore(path.to_owned())
    }
}
