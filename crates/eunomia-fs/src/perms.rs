//! SEC-007's owner-only mode enforcement — the one place the raw
//! owner-only mode values live.
//!
//! Spec §13 SEC-007 requires the backups directories at `0700` and the
//! database file (and every copy of it) at `0600` on Unix; on Windows
//! the rights are inherited from the user profile and nothing is
//! chmod'ed (DECISIONS.md D-048 for the full mode contract: exact-mode
//! chmods, re-asserted on every run, so drifted paths converge). This
//! module is that enforcement as one primitive: [`set_owner_only`]
//! sets the exact mode of one path, and [`OwnerOnlyMode`] carries the
//! two values the spec names. No other module in this crate spells a
//! raw owner-only mode — the creation site in [`crate::backup`] feeds
//! its `DirBuilder` from [`OwnerOnlyMode::raw_mode`] — and the callers
//! own their error mapping (the helper returns the raw
//! [`io::Result`]).
//!
//! The store's own artifacts keep their enforcement policy in the
//! store (the database file through `open_db`, the retention deletes)
//! — which chmod runs, and which failure aborts — but the mode
//! primitive itself serves the store too since the T-610/D-557 edge
//! opened: `atomic::StagingFile::create_owner_only` creates the
//! backup copies' staging at [`OwnerOnlyMode::File`], and T-657 moved
//! the store's remaining chmods onto [`set_owner_only`] (the
//! open-time file mode, its sidecar repair, the post-copy
//! re-assertion before the no-clobber publish) — the one-directional
//! store→fs edge, the Layering contract (ARCHITECTURE.md).

use std::io;
use std::path::Path;

/// The two owner-only modes SEC-007 names, as a type: a caller asks
/// for "the directory mode" or "the file mode" and cannot spell an
/// arbitrary value — the raw bits exist only inside this module
/// (`raw_mode`), so no call site reintroduces a mode literal.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OwnerOnlyMode {
    /// SEC-007's backups-directory mode: no group or other access
    /// (`0700`).
    Directory,
    /// SEC-007's database-file mode — and every copy of it: owner
    /// read/write only (`0600`).
    File,
}

impl OwnerOnlyMode {
    /// The Unix mode bits of this owner-only mode. Crate-internal and
    /// Unix-gated — the raw POSIX bits are a platform fact (rule 3) —
    /// so the one create-time consumer ([`crate::backup`]'s `backups/`
    /// root, which must be born private in the same `mkdir` that
    /// creates it, not chmod'ed after) can feed `DirBuilder::mode`
    /// from the same single source; every chmod goes through
    /// [`set_owner_only`] instead, and no caller outside this crate
    /// can obtain or spell the raw bits.
    #[cfg(unix)]
    pub(crate) fn raw_mode(self) -> u32 {
        match self {
            OwnerOnlyMode::Directory => 0o700,
            OwnerOnlyMode::File => 0o600,
        }
    }
}

/// Sets the exact owner-only mode of `path` — a plain chmod, not a
/// creation mode, so neither a pre-existing path's wider bits nor the
/// process umask can survive the call. SEC-007's enforcement step for
/// the backups directories ([`OwnerOnlyMode::Directory`], re-asserted
/// at every startup by the shell's layout) and the preserve/staging
/// files ([`OwnerOnlyMode::File`], enforced before any rename
/// publishes the data). The mode is re-applied on every call: a path
/// that drifted — restored from a copy, moved in with wider bits —
/// converges back (D-048's "existing paths converge" ruling).
///
/// On non-Unix platforms (Windows) SEC-007 assigns the rights to the
/// user profile and this is deliberately a no-op: the arm returns
/// `Ok(())` without touching the path (compile-checked by CI's Windows
/// leg, not executable on the Linux test run).
///
/// Returns the raw [`io::Error`] so each call site maps it into its
/// own error shape — the failure policies differ by caller (a failed
/// directory chmod aborts the shell's startup, a failed file chmod
/// aborts the preserve before the rename, the best-effort sibling
/// swallows it) and stay that way.
///
/// # Errors
///
/// Fails when the OS refuses the chmod — the path does not exist, the
/// process does not own it, or the filesystem rejects the mode.
pub fn set_owner_only(path: &Path, mode: OwnerOnlyMode) -> io::Result<()> {
    // Test-builds fault point (T-663, D-639): a one-shot injected chmod
    // refusal lets the callers' error mappings be forced on every
    // platform; production builds compile it out with the feature.
    #[cfg(any(test, feature = "fault-injection"))]
    if let Some(source) = crate::fault_injection::inject_perms_failure() {
        return Err(source);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode.raw_mode()))
    }
    #[cfg(not(unix))]
    {
        let _ = (path, mode);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    //! # Testing plan
    //!
    //! (Moved from the module-level docs by the T-620 split, so the
    //! plan sits next to the tests it describes.)
    //!
    //! The Unix behavior is pinned directly: exact modes from explicit
    //! pre-call fixture modes, and the missing-path error the callers map.
    //! The non-Unix no-op arm is asserted by its own test on CI's Windows
    //! leg (REL-001) — the Linux test run cannot execute it (the same
    //! split as every other `#[cfg(unix)]` mode step, D-048).
    //!
    //! Tests of [`set_owner_only`] against real paths under `tempfile`
    //! roots — the primitive is plain `std::fs` work, so the observable
    //! behavior (the actual mode bits after the call, the error on a
    //! missing path) is asserted directly, with the expected modes as
    //! literals: a mutated [`OwnerOnlyMode::raw_mode`] must fail its
    //! own test, not satisfy it. The fixtures are put into explicit
    //! pre-call modes (`0755`/`0644`) rather than relying on freshly
    //! created paths: a fresh `create_dir`/`write` mode is
    //! umask-filtered, and under a restrictive umask it would coincide
    //! with the expected result and let a broken (no-op) helper pass.

    use super::*;

    #[cfg(unix)]
    use std::fs;

    #[cfg(unix)]
    fn file_mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path)
            .unwrap_or_else(|e| panic!("reading the mode of {} must work: {e}", path.display()))
            .permissions()
            .mode()
            & 0o7777
    }

    #[cfg(unix)]
    #[test]
    fn a_loosened_directory_converges_to_the_exact_directory_mode() {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let dir = temp.path().join("db-backups");
        fs::create_dir(&dir).expect("creating the fixture directory must work");
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o755))
                .expect("loosening the fixture directory must work");
        }

        set_owner_only(&dir, OwnerOnlyMode::Directory).expect("the chmod must work");

        assert_eq!(
            file_mode(&dir),
            0o700,
            "SEC-007: the directory is exactly 0700, whatever mode it carried before"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_loosened_file_converges_to_the_exact_file_mode() {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let file = temp.path().join("pre-migration.sqlite3");
        fs::write(&file, b"data").expect("creating the fixture file must work");
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o644))
                .expect("loosening the fixture file must work");
        }

        set_owner_only(&file, OwnerOnlyMode::File).expect("the chmod must work");

        assert_eq!(
            file_mode(&file),
            0o600,
            "SEC-007: the file is exactly 0600, whatever mode it carried before"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_path_is_an_error_the_callers_map() {
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let missing = temp.path().join("gone.sqlite3");

        let outcome = set_owner_only(&missing, OwnerOnlyMode::File);

        let error = outcome.expect_err("chmodding a missing path must fail");
        assert_eq!(
            error.kind(),
            std::io::ErrorKind::NotFound,
            "the callers' mapping input is the raw OS error: a missing path is NotFound"
        );
    }

    #[cfg(not(unix))]
    #[test]
    fn a_missing_path_reports_success_where_nothing_is_chmoded() {
        // The non-Unix arm is a deliberate no-op (SEC-007: Windows
        // inherits the user profile's rights), so even a missing path
        // answers `Ok` — the same call the Unix test above pins as
        // `Err`.
        let temp = tempfile::tempdir().expect("failed to create a temp directory");
        let missing = temp.path().join("gone.sqlite3");

        let outcome = set_owner_only(&missing, OwnerOnlyMode::File);

        assert!(
            outcome.is_ok(),
            "the non-Unix arm must stay a silent no-op that never fails the caller"
        );
    }
}
