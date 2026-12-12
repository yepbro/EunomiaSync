//! The neutral §9.5 write seam (T-593/D-565): the production write
//! aliases and the §10 write-code table, moved from
//! `sync/phase3.rs` — a Backups-module caller (`backups.rs`) and the
//! sync run's `SyncRunSeams` wiring import the same entries without
//! importing a sync module (the audit's part-4 shared-code note).
//! The alias NAMES are the T-617 pseudonyms; the queued follow-up
//! T-670 rewrites the call sites to the real `eunomia_fs` names and
//! drops the aliases — this move only gives them their neutral home.

use eunomia_fs::atomic::AtomicWriteError;

use crate::errors::ErrorCode;

/// The production §9.5 operations, aliased under the seam names the
/// app layer wires: the CALLER-NAMED entry for `backups::backup_save`
/// (T-353/D-233 — the dialog's verbatim spelling IS the resolution,
/// so the path is the authority — no anchor), and the ANCHORED entry
/// for the sync run's `write` seam (T-400/D-364). D-533: plain path
/// aliases of the fs entries, NOT wrappers — the old wrappers existed
/// only to derive the D-089 free-space closure the entries no longer
/// take (the pipeline probes the target's folder itself). The aliases
/// moved to this neutral home from `sync/phase3.rs` by T-593/D-565
/// (they kept `commands.rs`'s seam wiring stable while that file was
/// T-589's frozen zone); the queued follow-up T-670 rewrites the call
/// sites to the real fs names and drops the aliases.
pub(crate) use eunomia_fs::atomic::write_target_file as production_write;
pub(crate) use eunomia_fs::atomic::write_target_file_anchored as production_write_anchored;

/// The §10 code of one refused atomic write (the D-099 table):
/// `WriteFailed`/`NameFailed` fold into `E_WRITE_FAILED`, and the
/// three typed verdicts of their own rows — `E_DISK_FULL` (the
/// write-time half), `E_FILE_LOCKED`, `E_VERIFY_FAILED`. The sync
/// pipeline's failure rows and the export command's wire envelope
/// share this one table (the D-149 one-spelling law) — `pub(crate)`
/// for `backups::backup_save` (T-353), the `production_write`
/// pattern.
pub(crate) fn write_code(error: &AtomicWriteError) -> ErrorCode {
    match error {
        AtomicWriteError::NameFailed { .. } | AtomicWriteError::WriteFailed(_) => {
            ErrorCode::WriteFailed
        }
        AtomicWriteError::DiskFull(_) => ErrorCode::DiskFull,
        AtomicWriteError::FileLocked(_) => ErrorCode::FileLocked,
        AtomicWriteError::VerifyFailed(_) => ErrorCode::VerifyFailed,
    }
}

#[cfg(test)]
mod tests {
    //! The §10 write-code table's own battery — moved from
    //! `sync/phase3.rs`'s test module with the table (T-593/D-565).

    use super::*;

    /// The §10 table, arm by arm, with synthetic errors: each typed
    /// atomic verdict must reach its §10 code — the oracle is §10's
    /// own table, spelled here as literals.
    #[test]
    fn every_atomic_error_maps_to_its_code() {
        let io = || std::io::Error::from_raw_os_error(28);
        let write_failed = |step| {
            AtomicWriteError::WriteFailed(eunomia_fs::atomic::WriteFailed {
                step,
                path: std::path::PathBuf::from("/r/AGENTS.md"),
                source: io(),
                cleanup: None,
            })
        };
        for (error, expected) in [
            (
                write_failed(eunomia_fs::atomic::WriteStep::TempCreate),
                ErrorCode::WriteFailed,
            ),
            (
                write_failed(eunomia_fs::atomic::WriteStep::Replace),
                ErrorCode::WriteFailed,
            ),
            (
                AtomicWriteError::NameFailed {
                    source: eunomia_fs::temp_files::TmpNameError::InvalidTargetName,
                },
                // The D-099 fold: a staging-name refusal is a contract
                // violation without a §10 row of its own.
                ErrorCode::WriteFailed,
            ),
            (
                AtomicWriteError::DiskFull(eunomia_fs::atomic::DiskFullFailure {
                    path: std::path::PathBuf::from("/r/AGENTS.md"),
                    step: None,
                    free: Some(2),
                    required: 3,
                    source: None,
                    cleanup: None,
                }),
                ErrorCode::DiskFull,
            ),
            (
                AtomicWriteError::FileLocked(eunomia_fs::atomic::FileLockedFailure {
                    path: std::path::PathBuf::from("/r/AGENTS.md"),
                    source: io(),
                    cleanup: None,
                }),
                ErrorCode::FileLocked,
            ),
            (
                AtomicWriteError::VerifyFailed(eunomia_fs::atomic::VerifyFailed {
                    path: std::path::PathBuf::from("/r/AGENTS.md"),
                    expected_sha256_hex: "0".repeat(64),
                    mismatch: eunomia_fs::atomic::VerifyMismatch::Digest {
                        actual_sha256_hex: "f".repeat(64),
                    },
                }),
                ErrorCode::VerifyFailed,
            ),
        ] {
            assert_eq!(write_code(&error), expected, "error={error:?}");
        }
    }
}
