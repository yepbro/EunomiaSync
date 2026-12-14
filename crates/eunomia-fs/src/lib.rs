//! File-system layer for EunomiaSync.
//!
//! This crate owns the file-system vocabulary of the project-target
//! side: repository scanning, path normalization and validation,
//! target-file backup copies before writes, atomic (write-then-rename)
//! file updates, and watching. It does NOT own every file-system
//! interaction in the app: the store keeps its own I/O over its own
//! artifacts (the database file and its retention deletes through
//! `backup_retention.rs` — D-048/D-122/D-129), and the shell owns its
//! own config/log/data-directory files and its services' target reads
//! — but BOTH layers route their shared §9.5 write mechanics through
//! this crate now (D-557): the shell's config first-run write and
//! recovery restore stage and publish through [`atomic`]'s streaming
//! primitive, its SEC-007 mode step through [`perms::set_owner_only`]
//! (D-540), and the store's backup copies stage and publish through
//! the same primitive — and both layers' copy REMOVALS (the store's
//! debris sweep, daily removal and retention prunes; the shell's
//! discarded-copy sweep) ride [`atomic::retry_transient_holds`],
//! the §9.5 transient-hold ladder's one spelling (T-596/D-562) —
//! the store→fs edge the owner's T-610 ruling
//! opened for exactly that (one-directional: this crate never imports
//! `eunomia-store` — the Layering contract, ARCHITECTURE.md, pinned by
//! `crate_layer_boundaries_hold` in `src-tauri/src/layering_tests.rs`).
//! The crate has no dependency on Tauri
//! so that file-system logic can be developed and tested independently
//! of the UI layer, and it keeps the "touch real files" side effects
//! out of the pure-logic `eunomia-core` (see DECISIONS.md D-010).
//!
//! ## Modules (docs/spec.md 5.1, 5.2)
//!
//! - [`scan`] — repository tree traversal (spec 9.6, with
//!   [`scan_classify`] as its ALG-052/053 classification half)
//! - [`paths`] — path normalization, validation and target-path
//!   resolution: four concern modules (availability, identity,
//!   git-root lookup, target resolution) behind the one `paths`
//!   public surface since T-620
//! - [`perms`] — SEC-007's owner-only mode enforcement (the one home
//!   of the raw `0700`/`0600` mode values, DECISIONS.md D-540)
//! - [`backup`] — backup copies before writes (§7.6)
//! - [`atomic`] — atomic writes with retries (§9.5)
//! - [`free_space`], [`temp_files`], [`write_access`] — the §9.4
//!   preflight seams (volume space, the staging-name grammar and its
//!   sweep, write rights)
//! - [`watcher`] — target-file watching with the spec's 300 ms
//!   debounce (§5.7, SYS-007…009): the debounced watch over exactly
//!   the caller's file set, Tauri-free and project-free
//! - `fault_injection` — spec 15.1's failure points for tests,
//!   behind the non-default `fault-injection` feature (absent from
//!   release builds by construction; see its docs)
//! - `temp_repos` — self-cleaning temporary `.git` repository roots
//!   for the §12.2 benchmark data sets (fixture tooling, not product
//!   flow; task T-136), behind the non-default `fixtures` feature
//!   (T-609, DECISIONS.md D-588 — the same dev-edge-only posture as
//!   `fault-injection`: absent from every production build, present
//!   for this crate's own suites and the external test consumers
//!   through their dev-dependency edges)
//!
//! The module boundaries above are the crate's public contract
//! (DECISIONS.md D-019): implementing tasks fit their code into the
//! declared modules. Every module listed is implemented —
//! [`paths`] since the availability/canonicalization/root-lookup
//! tasks, [`scan`]/[`scan_classify`] since T-061/T-068,
//! [`free_space`]/[`temp_files`]/[`write_access`] since the §9.4
//! preflight tasks, [`backup`] since T-064/D-091, [`atomic`] since
//! T-066/T-067 (D-095/D-099), [`watcher`] since T-102 (spec 5.7,
//! together with the `notify-debouncer-full` dependency the §5.2 fs
//! row pins) and [`perms`] since T-598 (D-540).

pub mod atomic;
pub mod backup;
#[cfg(any(test, feature = "fault-injection"))]
pub mod fault_injection;
pub mod free_space;
pub mod paths;
pub mod perms;
pub mod scan;
pub mod scan_classify;
pub mod temp_files;
#[cfg(any(test, feature = "fixtures"))]
pub mod temp_repos;
pub mod watcher;
pub mod write_access;

use std::io::{self, Read};
use std::path::Path;

use eunomia_core::digest::Sha256Hex;

/// The read chunk of the crate's streaming digest loop: 64 KiB, the
/// size every digest site used before the loop consolidated
/// (D-552 reading 2).
pub(crate) const DIGEST_CHUNK_BYTES: usize = 64 * 1024;

/// Streams `reader` through the incremental SHA-256 in
/// [`DIGEST_CHUNK_BYTES`] chunks and returns the full lowercase-hex
/// digest of the bytes actually read — the crate's one "read to EOF
/// in fixed chunks → update → finalize" spelling (D-552 reading 1),
/// so a chunk-handling bug breaks every digest site at once. I/O
/// errors ride through unchanged, for the caller to classify.
pub(crate) fn digest_reader(reader: &mut impl Read) -> io::Result<String> {
    let mut hasher = Sha256Hex::new();
    let mut chunk = [0u8; DIGEST_CHUNK_BYTES];
    loop {
        let read = reader.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        hasher.update(&chunk[..read]);
    }
    Ok(hasher.finalize_hex())
}

/// The §10 OS-code fact behind the crate's error types: the raw OS
/// error code of the carried I/O error, `None` where the failure is
/// a plain fact. The one body the error types' inherent `os_code`
/// methods delegate to (D-552 reading 3: the methods stay inherent —
/// the app layer and the integration tests consume them without
/// importing a trait).
pub(crate) fn os_code_of(io_error: Option<&io::Error>) -> Option<i32> {
    io_error.and_then(io::Error::raw_os_error)
}

/// The NotFound-tolerant removal verdict: a file that raced away
/// (NotFound) is converged, not a failure; a refused removal is
/// returned so the caller can carry or retry it. The one
/// classification the removal sites delegate to (D-552 reading 5).
pub(crate) fn not_found_is_converged(result: io::Result<()>) -> Option<io::Error> {
    match result {
        Ok(()) => None,
        Err(source) if source.kind() == io::ErrorKind::NotFound => None,
        Err(source) => Some(source),
    }
}

/// The raw resolution the WRITE-path machinery runs (D-092): the same
/// `dunce::canonicalize` the identity seam wraps
/// ([`crate::paths::canonicalize`]), WITHOUT the UTF-8 gate — the
/// write path carries the real bytes by that decision's own contract,
/// and only the staging NAME is lossy text (D-088). The identity
/// seam's refusal (the D-086 addendum) governs what may become a
/// STORED project path; a resolved write target under an
/// already-registered UTF-8 root is not a stored identity, so it keeps
/// its byte-faithful resolution here. The io error is returned raw:
/// every consumer classifies the refusal by `ErrorKind`/raw code
/// (dangling vs loop vs plain refusal). `pub(crate)` with TWO
/// production consumers (T-620 moved it here from `paths`, keeping
/// the seam ONE spelling): the target resolution
/// (`paths::target::resolve_target_path`) and `atomic`'s Windows
/// anchor guard — the D-364 comparison, one seam, not a second
/// spelling.
pub(crate) fn canonicalize_raw(path: &Path) -> Result<std::path::PathBuf, io::Error> {
    dunce::canonicalize(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shared removal verdict's three outcomes (D-552 reading 5;
    /// the round-1 review's P3-3: the NotFound tolerance was unpinned
    /// through the whole consolidation). The pinned codes are
    /// construction-stable facts: 2 is ENOENT / ERROR_FILE_NOT_FOUND
    /// — NotFound on both platforms — and 13 rides through as the
    /// refusal it was constructed with.
    #[test]
    fn not_found_is_converged_maps_each_removal_outcome() {
        assert!(
            not_found_is_converged(Ok(())).is_none(),
            "a completed removal converges"
        );
        assert!(
            not_found_is_converged(Err(io::Error::from_raw_os_error(2))).is_none(),
            "a file that raced away is converged, not a failure"
        );
        let refused = not_found_is_converged(Err(io::Error::from_raw_os_error(13)));
        assert_eq!(
            refused.as_ref().and_then(io::Error::raw_os_error),
            Some(13),
            "a refused removal rides to the caller whole"
        );
    }

    /// A reader that records the largest buffer any `read` asked
    /// for — the digest loop's bounded-buffer instrument.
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

    #[test]
    fn digest_reader_consumes_bounded_buffers_and_matches_the_one_shot_digest() {
        // T-650 round-1 review P2-2: `digest_reader` is the chunk
        // loop behind every streaming digest site (the BKP-010
        // verify pass, §9.5 step 6's re-read) — the bounded-buffer
        // pin the deleted export-side `stream_sha256` test carried
        // for the verify pass, restored at the one body (D-552).
        // The bound is the literal 64 KiB chunk; a `read_to_end`
        // simplification hands a content-sized buffer on its first
        // read and reds this pin. Digest correctness is the
        // one-shot oracle over the same multi-chunk fixture plus
        // the FIPS "abc" vector.
        let mut fixture = Vec::with_capacity(3 * 64 * 1024 + 17);
        let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
        for _ in 0..(3 * 64 * 1024 + 17) {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            fixture.push((state >> 24) as u8);
        }

        let mut recorder = BufLenRecorder {
            inner: &fixture[..],
            max_buf: 0,
        };
        let streamed = digest_reader(&mut recorder).expect("the streaming digest computes");
        let mut hasher = Sha256Hex::new();
        hasher.update(&fixture);
        assert_eq!(
            streamed,
            hasher.finalize_hex(),
            "the chunked digest must equal the one-shot digest of the same bytes"
        );
        assert!(
            recorder.max_buf <= 64 * 1024,
            "the digest pass must read in chunk-sized buffers, got {}",
            recorder.max_buf
        );
        assert!(recorder.max_buf > 0, "the pass must read");

        let mut vector_recorder = BufLenRecorder {
            inner: b"abc".as_slice(),
            max_buf: 0,
        };
        assert_eq!(
            digest_reader(&mut vector_recorder).expect("the vector digest computes"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "the FIPS 180-2 'abc' vector through the digest_reader seam"
        );
    }
}
