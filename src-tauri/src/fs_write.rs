//! The §10 write-code table (`write_code`), moved from
//! `sync/phase3.rs` to this neutral home (T-593/D-565) — the sync
//! pipeline and a Backups-module caller (`backups.rs`) share the one
//! table without importing a sync module (the audit's part-4
//! shared-code note). The T-617 production-write pseudonyms that
//! shared this home are gone (T-670): production callers spell the
//! real `eunomia_fs::atomic` entries directly — the sync write's
//! `write_target_file_anchored`, the export's streaming
//! `write_target_file_streaming` (T-650/D-621); the caller-named
//! buffer entry `write_target_file` has no production caller
//! today.

use eunomia_fs::atomic::AtomicWriteError;

use crate::errors::ErrorCode;

/// The §10 code of one refused atomic write (the D-099 table):
/// `WriteFailed`/`NameFailed` fold into `E_WRITE_FAILED`, and the
/// three typed verdicts of their own rows — `E_DISK_FULL` (the
/// write-time half), `E_FILE_LOCKED`, `E_VERIFY_FAILED`. The sync
/// pipeline's failure rows and the export command's wire envelope
/// share this one table (the D-149 one-spelling law) — `pub(crate)`
/// for `backups::backup_save` (T-353), the export command's write
/// arm.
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
                    expected_size: 3,
                    expected_sha256_hex: "0".repeat(64),
                    mismatch: eunomia_fs::atomic::VerifyMismatch::Digest {
                        actual_sha256_hex: "f".repeat(64),
                    },
                    cleanup: None,
                }),
                ErrorCode::VerifyFailed,
            ),
        ] {
            assert_eq!(write_code(&error), expected, "error={error:?}");
        }
    }
}
