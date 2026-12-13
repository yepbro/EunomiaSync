//! Shared fixtures for the `paths` concerns' test modules (T-620):
//! the helpers the single-file module's own suite owned before the
//! split, used by availability, git_root, identity and target alike.
//! `pub(super)`: the paths subtree's tests only — nothing outside
//! `paths` compiles against test code.

#![allow(clippy::print_stderr)] // fixture skip-notices print deliberately

use std::fs;
#[cfg(unix)]
use std::io;
use std::path::Path;

/// The fixture's owner uid is this process's effective uid (the
/// fixture was created by it): uid 0 means the tests run as root,
/// where mode bits are not enforced and a chmod-000 directory
/// stays listable — the precondition of a permission test cannot
/// be set up. The caller skips loudly instead of passing
/// vacuously (precedent: `running_as_root_is_untestable` in
/// eunomia-store).
#[cfg(unix)]
pub(super) fn running_as_root_is_untestable(temp: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(temp)
        .expect("the fixture directory must be statable")
        .uid()
        == 0
}

pub(super) fn repo_with_git_entry(dir: &Path, name: &str) -> std::path::PathBuf {
    let repo = dir.join(name);
    fs::create_dir_all(repo.join(".git")).expect("creating the fixture repository must work");
    repo
}

/// Creates a symlink fixture and reports "untestable" ONLY for the
/// errors that mean the FILESYSTEM cannot represent symlinks — a
/// capability absence (`Unsupported`; EPERM = 1 where mounts
/// disable symlinks, ENOSYS = 38, ENOTSUP/EOPNOTSUPP = 95).
/// Any other failure (ENOSPC, EIO, EACCES on a directory the test
/// itself created) is a real setup bug and panics, so DB-031
/// coverage cannot silently vanish from a CI leg.
#[cfg(unix)]
pub(super) fn symlink_or_report_untestable(target: &Path, link: &Path) -> bool {
    match std::os::unix::fs::symlink(target, link) {
        Ok(()) => true,
        Err(error)
            if error.kind() == io::ErrorKind::Unsupported
                || matches!(error.raw_os_error(), Some(1 | 38 | 95)) =>
        {
            eprintln!(
                "skipping a symlink test: the fixture filesystem cannot \
                 represent symlinks ({error}), the property cannot be \
                 set up here"
            );
            false
        }
        Err(error) => panic!("creating the symlink fixture failed: {error}"),
    }
}
