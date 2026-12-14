//! Path normalization and validation.
//!
//! Responsibility (docs/spec.md 5.2): canonicalize and normalize
//! repository paths so that they compare equal across platforms and app
//! restarts — `dunce` keeps canonical Windows paths free of verbatim
//! (`\\?\`) prefixes — and supply the canonicalization and path-key
//! primitives the UI-path checks rest on (spec 5.6, SEC-003: every
//! UI-supplied path is checked in Rust). The SEC-003 check itself, and
//! the registered-project and session-picked allowlists that feed it,
//! live in the app and database layers (`session_paths` in src-tauri,
//! the store's `find_by_path_key`); this module supplies the
//! primitives, not the check or the allowlist policy — and the
//! allowlists' coverage is the app layer's, not this module's test
//! surface.
//!
//! The module implements, one concern per submodule (T-620): the
//! project-folder availability check (`availability`, spec 6.9's
//! project-path row, 9.4 preflight step 1), the project-path
//! canonicalization with the strict `path_text` / `repo_identity`
//! identity pair and the `path_key` (`identity`, DB-030, DB-031,
//! D-07), the Git repository root lookup (`git_root`,
//! PRJ-003's walk-up from a chosen subfolder, D-08), and the sync
//! target-path resolution with its symlink checks (`target`, 9.4
//! preflight step 2, 9.5 step 1, T-F6). Each concern keeps its own
//! error type and its own testing plan (the plan sits with the
//! concern's tests, in the concern's module). The submodules are
//! private and re-exported below, so the public surface
//! `eunomia_fs::paths::*` is exactly what the single-file module
//! exposed — no external import changed with the split. The raw
//! write-path canonicalization the target concern and `atomic`'s
//! anchor guard share (`canonicalize_raw`, D-092/D-364) moved to the
//! crate root with its second consumer.

mod availability;
mod git_root;
mod identity;
mod target;

pub use availability::{ProjectUnavailableError, check_project_available};
pub use git_root::{NotARepoError, find_git_root};
#[cfg(any(test, feature = "fixtures"))]
pub use identity::canonical_path_key;
pub use identity::{
    CanonicalizeError, PathKeyError, PathTextError, RepoIdentity, canonicalize, path_key,
    path_text, repo_identity,
};
pub use target::{TargetPath, TargetPathError, resolve_target_path};

// The key builder's rule machinery, crate-visible for the scan's
// classification half (its in-crate suite feeds the rules explicitly
// on every OS):
#[cfg(test)]
pub(crate) use identity::{PathKeyRule, path_key_with_rule};

#[cfg(test)]
mod test_util;
