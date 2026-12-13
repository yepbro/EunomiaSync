//! The target-resolution concern's tests (`paths`'s §9.4 step-2
//! half, split from the single-file module's own suite by T-620).
//!
//! # Testing plan
//!
//! (Moved from the module-level docs by the T-620 split, so the plan
//! sits next to the tests it describes.)
//!
//! The target-path resolution is tested through the public function
//! against real fixtures: the absent-target creation case and the
//! regular-file pass-through, the `CLAUDE.md` → `AGENTS.md` acceptance
//! (the write target is the real file and the resolved name is its
//! name), a depth-2 link chain, the dangling link and the loop, the
//! outside-root containment (a link to a real file outside the fixture
//! root), the folder verdicts for a plain folder and for a link
//! resolving through to one, a relative link spelling, the structural
//! escape refusals (`..` and absolute spellings are refused — the
//! textual prefix would match, so the check demands ordinary names; an
//! interior `.` is inert and pinned accepted), the intermediate-link
//! refusals (a deeper name reached through — or created behind — a
//! link hiding in a middle component judges by the real location), the
//! containment posture (byte-exact on every platform, pinned by the
//! pure core and by the case-twin refusal fixtures: the Linux sibling
//! link and the Windows capability-probed twin pair — the case-folded
//! retry is gone, D-354), a denied target probe (loud root skip), the
//! observed-tree flip of the verdict, and the error-contract pin.

#![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

use super::*;
use std::error::Error as _;

use tempfile::TempDir;

use crate::paths::canonicalize;
#[cfg(unix)]
use crate::paths::test_util::{running_as_root_is_untestable, symlink_or_report_untestable};

#[test]
fn an_absent_target_is_the_plain_joined_path_the_creation_case() {
    // §9.4's implicit first case: a first sync CREATES the file, so
    // an absent target is `Ok` with the plain joined spelling —
    // and resolving changed nothing (preflight "changes nothing").
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");

    let target = resolve_target_path(&root, "AGENTS.md")
        .expect("an absent target is not an error: the write creates it");
    assert_eq!(
        target.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md"),
        "the write path is the plain joined spelling of the CANONICAL \
         root, verbatim — no target resolution is performed"
    );
    assert_eq!(target.file_name(), "AGENTS.md");
    assert!(
        !root.join("AGENTS.md").exists(),
        "resolution must not create anything: preflight changes nothing"
    );
}

#[test]
fn a_regular_file_target_keeps_the_plain_path() {
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::write(root.join("AGENTS.md"), b"real file").expect("writing the fixture file must work");

    let target =
        resolve_target_path(&root, "AGENTS.md").expect("a regular file needs no resolution");
    assert_eq!(
        target.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md"),
        "a regular file is written at the joined path, unchanged"
    );
    assert_eq!(target.file_name(), "AGENTS.md");
}

#[cfg(unix)]
#[test]
fn a_claude_md_link_resolves_the_write_to_the_real_agents_md() {
    // THE card's acceptance case (T-F6): `CLAUDE.md` is a symlink
    // to `AGENTS.md` — the write goes to the real file, the
    // resolved staging name is the real file's name, and the link
    // itself is untouched (resolution only reads).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::write(root.join("AGENTS.md"), b"real file").expect("writing the real file must work");
    if !symlink_or_report_untestable(Path::new("AGENTS.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let target = resolve_target_path(&root, "CLAUDE.md")
        .expect("the common case: a link to a real file inside the root");
    let real = canonicalize(&root)
        .expect("the fixture root must canonicalize")
        .join("AGENTS.md");
    assert_eq!(
        target.path(),
        real,
        "§9.4: the write goes to the real file, not the link spelling"
    );
    assert_eq!(
        target.file_name(),
        "AGENTS.md",
        "the resolved name is the real file's name (the D-088 staging rule)"
    );
    assert_ne!(
        target.path(),
        root.join("CLAUDE.md"),
        "the link spelling is resolved away"
    );
    let link = fs::symlink_metadata(root.join("CLAUDE.md")).expect("the link must still be there");
    assert!(
        link.file_type().is_symlink(),
        "resolution only reads: the link survives, got: {link:?}"
    );

    // The plain half of the pair resolves to itself at the same
    // real path — one write target for both spellings.
    let direct =
        resolve_target_path(&root, "AGENTS.md").expect("a regular file target needs no resolution");
    assert_eq!(direct.path(), real);
}

#[cfg(unix)]
#[test]
fn a_symlink_chain_of_depth_two_resolves_to_the_final_file() {
    // The whole chain resolves in one call — no per-level walk of
    // our own: CLAUDE.md → mid.md → AGENTS.md answers AGENTS.md.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::write(root.join("AGENTS.md"), b"real file").expect("writing the real file must work");
    if !symlink_or_report_untestable(Path::new("AGENTS.md"), &root.join("mid.md")) {
        return;
    }
    if !symlink_or_report_untestable(Path::new("mid.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let target =
        resolve_target_path(&root, "CLAUDE.md").expect("a chain of depth 2 ends at the real file");
    assert_eq!(
        target.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md"),
        "the chain resolves past the intermediate link"
    );
    assert_eq!(target.file_name(), "AGENTS.md");
}

#[cfg(unix)]
#[test]
fn a_dangling_symlink_is_a_typed_broken_link() {
    // The card's E_TARGET_BROKEN_LINK case: the link points at a
    // file that does not exist — skipped, typed, never a panic.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    if !symlink_or_report_untestable(Path::new("nowhere.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a dangling link must be refused, not written through");
    assert!(
        matches!(&err, TargetPathError::BrokenLink { .. }),
        "a dangling link must be BrokenLink, got: {err:?}"
    );
    assert_eq!(
        err.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("CLAUDE.md")
            .to_string_lossy(),
        "the error names the link spelling the probes were asked about"
    );
    assert_eq!(
        err.os_code(),
        Some(2),
        "ENOENT is the OS code the §10 log line carries for a dangling link"
    );
    assert!(err.io_error().is_some());
    assert!(err.source().is_some());
}

#[cfg(unix)]
#[test]
fn a_symlink_loop_is_broken_not_unreadable() {
    // A link that follows back to itself never ends at a real
    // file: broken, like a dangling link — not "cannot inspect"
    // (the OS's ELOOP answer is about the link structure, which is
    // exactly what E_TARGET_BROKEN_LINK describes).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    if !symlink_or_report_untestable(Path::new("loop.md"), &root.join("loop.md")) {
        return;
    }

    let err =
        resolve_target_path(&root, "loop.md").expect_err("a loop does not end at a real file");
    assert!(
        matches!(&err, TargetPathError::BrokenLink { .. }),
        "a loop must be BrokenLink, got: {err:?}"
    );
    assert_eq!(
        err.os_code(),
        Some(rustix::io::Errno::LOOP.raw_os_error()),
        "the OS code the §10 log line carries is the platform's own ELOOP \
         (rustix's constant, never a hand-copied number)"
    );
}

/// Whether an OS refusal is classified as the link chain's loop
/// refusal (the private classifier's contract, T-604): the
/// platform's own loop constant is the classification, and every
/// other refusal — a denied probe, a missing code — stays out of
/// it (the coarse not-readable bucket keeps them, the
/// D-084/D-090 posture).
#[cfg(unix)]
#[test]
fn the_loop_classifier_answers_only_the_platforms_loop_code() {
    // The positive: the platform's own ELOOP spelling (rustix's
    // constant — Linux 40, macOS 62 — never a hand-copied number).
    assert!(
        is_filesystem_loop(Some(rustix::io::Errno::LOOP.raw_os_error())),
        "the platform's loop refusal must classify as a loop"
    );
    // The negative that guards the coarse bucket: a denied probe
    // (EPERM) is an access refusal, never a broken link.
    assert!(
        !is_filesystem_loop(Some(rustix::io::Errno::PERM.raw_os_error())),
        "a denied probe must not classify as a loop"
    );
    assert!(
        !is_filesystem_loop(None),
        "no OS code — nothing to classify as a loop"
    );
}

/// The Windows arm's arithmetic, pinned where it compiles (run by
/// the CI Windows legs; compile-verified from Linux with
/// `cargo check --all-targets --target x86_64-pc-windows-msvc`).
/// The REAL Windows fact — that resolving a symlink loop surfaces
/// exactly this Win32 refusal — is the manual smoke item
/// (docs/manual-smoke.md, item 19).
#[cfg(windows)]
#[test]
fn the_windows_loop_code_classifies_as_a_filesystem_loop() {
    // The external vector, pinned once: windows-sys's constant is
    // the 1921 the classification fact was verified against
    // (windows-sys 0.61.2 `Win32/Foundation/mod.rs:1209`). A
    // windows-sys bump drifting the value reddens this pin instead
    // of silently re-pointing the classifier.
    assert_eq!(
        windows_sys::Win32::Foundation::ERROR_CANT_RESOLVE_FILENAME as i32,
        1921,
        "the dependency's loop constant must stay the verified 1921"
    );
    assert!(
        is_filesystem_loop(Some(ERROR_CANT_RESOLVE_FILENAME)),
        "the platform's loop refusal (ERROR_CANT_RESOLVE_FILENAME) \
         must classify as a loop"
    );
    // The denied-probe negative (the Windows twin of the Unix
    // PERM negative): an access refusal is never a broken link —
    // the over-broad-classifier direction the coarse bucket
    // depends on (the D-084/D-090 posture).
    assert!(
        !is_filesystem_loop(Some(
            windows_sys::Win32::Foundation::ERROR_ACCESS_DENIED as i32
        )),
        "a denied probe must not classify as a loop"
    );
    assert!(
        !is_filesystem_loop(None),
        "no OS code — nothing to classify as a loop"
    );
}

#[cfg(unix)]
#[test]
fn a_link_resolving_outside_the_root_is_typed_outside_root() {
    // The card's E_TARGET_OUTSIDE_ROOT case, with a REAL file
    // outside the fixture root — the containment check's true
    // test: the link would resolve, and only the prefix check
    // stops the write.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    let outside = dir.path().join("outside.md");
    fs::write(&outside, b"not ours").expect("writing the outside file must work");
    if !symlink_or_report_untestable(Path::new("../outside.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a real path outside the root must be refused");
    let (root_text, path_text) = match &err {
        TargetPathError::OutsideRoot { root, path } => (root.as_str(), path.as_str()),
        other => panic!("must be OutsideRoot, got: {other:?}"),
    };
    assert_eq!(
        path_text,
        canonicalize(&outside)
            .expect("the outside file must canonicalize")
            .to_string_lossy(),
        "the error names the RESOLVED real path, not the link spelling"
    );
    assert_eq!(
        root_text,
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .to_string_lossy(),
        "the error names the canonical root the containment was checked against"
    );
    assert_eq!(
        err.os_code(),
        None,
        "containment is a fact about the tree: no OS call failed"
    );
    assert!(err.io_error().is_none());
    assert!(err.source().is_none());
}

#[cfg(unix)]
#[test]
fn a_link_resolving_through_to_a_directory_is_the_dir_verdict() {
    // A symlink to a symlink to a folder: the chain resolves to a
    // directory, and the write cannot go into a folder — the same
    // E_TARGET_IS_DIR verdict as a plain folder target.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::create_dir(root.join("sub")).expect("creating the fixture folder must work");
    if !symlink_or_report_untestable(Path::new("sub"), &root.join("alias-sub")) {
        return;
    }
    if !symlink_or_report_untestable(Path::new("alias-sub"), &root.join("CLAUDE.md")) {
        return;
    }

    let err =
        resolve_target_path(&root, "CLAUDE.md").expect_err("§9.4: the target path is a folder");
    assert!(
        matches!(&err, TargetPathError::IsDir { .. }),
        "a link resolving to a folder must be IsDir, got: {err:?}"
    );
    assert_eq!(
        err.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("sub")
            .to_string_lossy(),
        "the folder verdict names the resolved path"
    );
}

#[test]
fn a_plain_directory_target_is_the_dir_verdict() {
    // E_TARGET_IS_DIR without any link involved: the target path
    // itself is a folder.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::create_dir(root.join("AGENTS.md")).expect("creating the fixture folder must work");

    let err =
        resolve_target_path(&root, "AGENTS.md").expect_err("§9.4: the target path is a folder");
    assert!(
        matches!(&err, TargetPathError::IsDir { .. }),
        "a plain folder target must be IsDir, got: {err:?}"
    );
    assert_eq!(
        err.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md")
            .to_string_lossy(),
        "the plain folder verdict names the joined spelling"
    );
    assert_eq!(
        err.os_code(),
        None,
        "the probes succeeded: a fact about the tree, no OS code"
    );
}

/// mkfifo(1) builds the FIFO fixture std cannot create — the same
/// environment-owned-fixture posture as the app-layer gate's test
/// (D-131); the production code carries no platform fact.
#[cfg(unix)]
fn fifo_or_panic(path: &Path) {
    let status = std::process::Command::new("mkfifo")
        .arg(path)
        .status()
        .expect("running mkfifo must work");
    assert!(status.success(), "mkfifo must create the fixture");
}

#[cfg(unix)]
#[test]
fn a_fifo_target_is_refused_as_not_a_regular_file() {
    // T-589/D-532: a FIFO named like a target classifies exactly
    // like a regular file under the old verdicts — and an
    // open-for-read on it BLOCKS (the D-131 host-verified fact), so
    // the entry kind is now this function's own refusal. The
    // refusal is a tree fact: no OS call failed, no io error
    // rides, and the command layer files it under
    // E_PROJECT_UNAVAILABLE (the D-131 ruling).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fifo_or_panic(&root.join("AGENTS.md"));

    let err = resolve_target_path(&root, "AGENTS.md")
        .expect_err("a FIFO named like a target must be refused");
    assert!(
        matches!(&err, TargetPathError::NotRegularFile { .. }),
        "the FIFO must be the entry-kind refusal, got: {err:?}"
    );
    assert_eq!(
        err.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("AGENTS.md")
            .to_string_lossy(),
        "the refusal names the joined spelling"
    );
    assert_eq!(
        err.os_code(),
        None,
        "the probe succeeded: a fact about the tree, no OS code"
    );
    assert!(err.io_error().is_none() && err.source().is_none());
    assert!(
        err.to_string().contains("is not a regular file"),
        "the Display states the class fact: {err}"
    );
}

#[cfg(unix)]
#[test]
fn a_link_chain_ending_at_a_fifo_is_refused_as_not_a_regular_file() {
    // The link-chained shape of the same verdict: a `CLAUDE.md`
    // link whose chain ends at a FIFO inside the root (the
    // audit's entry point) — the chain classifies its FINAL entry
    // exactly like the plain arm does.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fifo_or_panic(&root.join("pipe.md"));
    if !symlink_or_report_untestable(Path::new("pipe.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a link ending at a FIFO must be refused");
    assert!(
        matches!(&err, TargetPathError::NotRegularFile { .. }),
        "the chain's final entry must take the entry-kind refusal, got: {err:?}"
    );
    assert_eq!(
        err.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("pipe.md")
            .to_string_lossy(),
        "the refusal names the RESOLVED path the chain ended at"
    );
}

#[cfg(unix)]
#[test]
fn a_relative_link_spelling_resolves_through_the_link_s_folder() {
    // The link text has no leading separator: resolution is
    // relative to the LINK's folder, and a multi-component
    // relative spelling still lands inside the root.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::create_dir(root.join("sub")).expect("creating the fixture folder must work");
    fs::write(root.join("sub").join("AGENTS.md"), b"real file")
        .expect("writing the real file must work");
    if !symlink_or_report_untestable(Path::new("sub/AGENTS.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let target = resolve_target_path(&root, "CLAUDE.md")
        .expect("a relative spelling resolves through the link's folder");
    assert_eq!(
        target.path(),
        canonicalize(&root)
            .expect("the fixture root must canonicalize")
            .join("sub")
            .join("AGENTS.md"),
    );
    assert_eq!(target.file_name(), "AGENTS.md");
}

#[cfg(unix)]
#[test]
fn an_intermediate_symlink_cannot_smuggle_the_target_outside() {
    // The round-2 defense, both halves: a multi-component name is
    // out of contract (§5.7 names are one component), but the fs
    // layer does not lean on that — the regular-file branch
    // resolves its whole path and the absent branch resolves its
    // parent chain, so a link hiding in an INTERMEDIATE component
    // judges by the real location. The reviewer's probe, pinned:
    // `sub/AGENTS.md` with `sub → ../outside`.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    let outside = dir.path().join("outside");
    fs::create_dir(&outside).expect("creating the outside folder must work");
    fs::write(outside.join("AGENTS.md"), b"not ours").expect("writing the outside file must work");
    if !symlink_or_report_untestable(Path::new("../outside"), &root.join("sub")) {
        return;
    }

    // Half one: the final component EXISTS behind the intermediate
    // link — the probe follows it, the regular-file branch
    // canonicalizes, containment sees the real outside path.
    let existing = resolve_target_path(&root, "sub/AGENTS.md")
        .expect_err("a target physically outside the root must be refused");
    assert!(
        matches!(&existing, TargetPathError::OutsideRoot { .. }),
        "an intermediate link must not accept an outside target, got: {existing:?}"
    );
    assert_eq!(
        existing.path(),
        canonicalize(&outside)
            .expect("the outside folder must canonicalize")
            .join("AGENTS.md")
            .to_string_lossy(),
        "the error names the real outside path the write would have used"
    );

    // Half two: the final component is ABSENT behind the
    // intermediate link — the parent chain resolves, containment
    // sees the real outside folder the creation would land in.
    fs::remove_file(outside.join("AGENTS.md")).expect("removing must work");
    let absent = resolve_target_path(&root, "sub/AGENTS.md")
        .expect_err("a creation behind an outside intermediate link must be refused");
    assert!(
        matches!(&absent, TargetPathError::OutsideRoot { .. }),
        "the absent branch must judge the resolved parent, got: {absent:?}"
    );
}

#[cfg(target_os = "linux")]
#[test]
fn containment_is_byte_exact_a_case_differing_sibling_is_outside() {
    // This platform's posture, pinned so it cannot drift: on Linux
    // `repo` and `REPO` are different folders, and a link into the
    // case-differing sibling is OUTSIDE the root — the check must
    // not fold case where the filesystem does not.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    let sibling = dir.path().join("REPO");
    fs::create_dir(&sibling).expect("creating the case-differing sibling must work");
    fs::write(sibling.join("x.md"), b"other folder").expect("writing the sibling file must work");
    if !symlink_or_report_untestable(Path::new("../REPO/x.md"), &root.join("CLAUDE.md")) {
        return;
    }

    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a link into a case-differing sibling folder is outside the root on Linux");
    assert!(
        matches!(&err, TargetPathError::OutsideRoot { .. }),
        "the byte-exact containment must refuse, got: {err:?}"
    );
    // The refusal is the whole containment promise: nothing was
    // resolved onto the sibling's file, so its bytes are
    // untouched — an atomic write fed by this resolution would
    // have renamed over it (the D-354 false-inside direction).
    assert_eq!(
        fs::read(sibling.join("x.md")).expect("the sibling file must still be readable"),
        b"other folder".to_vec(),
        "the external file behind the refused link is untouched"
    );
}

#[test]
#[cfg(windows)]
fn on_windows_a_case_variant_root_spelling_stays_inside() {
    // The observable the platform owes: a root spelled with
    // non-canonical case must never read as outside the root.
    // ONE layer absorbs it — the root canonicalizes here (the
    // on-disk spelling comes back from GetFinalPathNameByHandle),
    // so the containment comparison sees two canonical forms of
    // the same directory and the byte-exact pass answers on a
    // case-insensitive volume. The old folded retry behind it is
    // gone (D-354: per-directory case sensitivity means a folded
    // comparison can only ever fire in the dangerous direction);
    // the twin-pair test below pins the case-sensitive parent.
    // Creating a file symlink needs
    // SeCreateSymbolicLinkPrivilege: only that capability
    // absence skips (ERROR_PRIVILEGE_NOT_HELD = 1314); anything
    // else panics.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::write(root.join("AGENTS.md"), b"real file").expect("writing the real file must work");
    if let Err(error) =
        std::os::windows::fs::symlink_file(root.join("AGENTS.md"), root.join("CLAUDE.md"))
    {
        if error.raw_os_error() == Some(1314) {
            eprintln!(
                "skipping the Windows containment test: the runner lacks \
                 SeCreateSymbolicLinkPrivilege ({error}), the symlink \
                 fixture cannot be created here"
            );
            return;
        }
        panic!("creating the file-symlink fixture failed: {error}");
    }

    // The same folder spelled with a case-flipped name: the
    // canonicalization at entry restores the on-disk spelling,
    // so the containment comparison agrees byte-exactly.
    let canonical = canonicalize(&root).expect("the fixture root must canonicalize");
    let variant_name = {
        let name = canonical
            .file_name()
            .expect("a canonical root has a file name")
            .to_string_lossy()
            .into_owned();
        let mut chars: Vec<char> = name.chars().collect();
        let first = chars[0].to_ascii_lowercase();
        chars[0] = if first == chars[0] {
            chars[0].to_ascii_uppercase()
        } else {
            first
        };
        chars.iter().collect::<String>()
    };
    let variant_root = canonical
        .parent()
        .expect("a canonical root has a parent")
        .join(variant_name);
    assert_ne!(
        variant_root, canonical,
        "precondition: the variant spelling must differ from the canonical one"
    );
    // The fixture's polarity is PROBED, never assumed (D-354's
    // own principle): this acceptance needs a case-insensitive
    // parent — the flipped spelling must resolve to the SAME
    // folder. On a case-sensitive parent (the per-directory
    // attribute, the twin test's environment) the flipped
    // spelling names a folder that does not exist — or a
    // genuinely different one — and the case-drift scenario
    // this test pins does not exist there: skip loudly, the
    // module's capability idiom. (A canonicalization that
    // stopped restoring on-disk case is caught here by the
    // probe itself and pinned red by the platform group's
    // `case_variant_spellings_resolve_to_the_stored_spelling…`
    // and `resolve_target_path_restores_the_on_disk_case…`.)
    match canonicalize(&variant_root) {
        Ok(form) if form == canonical => {}
        Ok(form) => {
            eprintln!(
                "skipping on_windows_a_case_variant_root_spelling_stays_inside: \
                 the flipped spelling resolves to a different folder \
                 ({form:?}) — the fixture parent keeps case, and the \
                 case-drift acceptance needs a folding one (D-354)"
            );
            return;
        }
        Err(error) => {
            eprintln!(
                "skipping on_windows_a_case_variant_root_spelling_stays_inside: \
                 the flipped spelling does not resolve ({error}) — the \
                 fixture parent keeps case, and the case-drift \
                 acceptance needs a folding one (D-354)"
            );
            return;
        }
    }

    let target = resolve_target_path(&variant_root, "CLAUDE.md")
        .expect("a case-only root spelling drift must not read as outside the root on Windows");
    assert_eq!(
        target.path(),
        canonical.join("AGENTS.md"),
        "the write path is the canonical real file"
    );
}

#[test]
#[cfg(windows)]
fn a_case_twin_link_is_refused_and_the_twin_file_untouched() {
    // The D-354 regression, on the platform whose old folded
    // retry accepted this shape: NTFS supports PER-DIRECTORY
    // case sensitivity (Microsoft,
    // learn.microsoft.com/en-us/windows/wsl/case-sensitivity),
    // so `repo` (the registered root) and `REPO` (the twin) can
    // be two DIFFERENT directories one parent apart. A link
    // inside the root resolving into the twin's file must be
    // OUTSIDE the root — never accepted by folding.
    //
    // The twin fixture needs a case-SENSITIVE parent; the test
    // never assumes the volume's polarity (the flag needs an
    // elevated fsutil, so a stock temp directory folds). The
    // probe is behavioral: `AlreadyExists` on the twin's
    // create_dir, or a twin canonicalizing to the root's own
    // form, both prove the parent folds case — the twin IS the
    // same directory there, the scenario does not exist, and
    // the test skips LOUDLY (the module's
    // symlink-capability idiom; the pure core and the Linux
    // sibling test keep the byte-exact pin covered on every
    // CI leg).
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    let twin = dir.path().join("REPO");
    match fs::create_dir(&twin) {
        Ok(()) => {
            let root_form = canonicalize(&root).expect("the fixture root must canonicalize");
            let twin_form = canonicalize(&twin).expect("a created directory must canonicalize");
            if root_form == twin_form {
                eprintln!(
                    "skipping a_case_twin_link_is_refused_and_the_twin_file_untouched: \
                     the fixture parent folds case (the twin is the same \
                     directory as the root, {root_form:?}); the case-twin \
                     scenario needs a case-sensitive parent, which the \
                     per-directory attribute provides (an elevated fsutil \
                     enables it — D-354)"
                );
                return;
            }
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            eprintln!(
                "skipping a_case_twin_link_is_refused_and_the_twin_file_untouched: \
                 the fixture parent folds case (the twin directory \
                 already exists as the root); the case-twin scenario \
                 needs a case-sensitive parent, which the per-directory \
                 attribute provides (an elevated fsutil enables it — \
                 D-354)"
            );
            return;
        }
        Err(error) => panic!("creating the case-twin fixture directory failed: {error}"),
    }
    fs::write(twin.join("x.md"), b"other folder").expect("writing the twin's file must work");
    // Creating a file symlink needs SeCreateSymbolicLinkPrivilege:
    // only that capability absence skips (1314), the established
    // Windows idiom; anything else panics.
    if let Err(error) =
        std::os::windows::fs::symlink_file(twin.join("x.md"), root.join("CLAUDE.md"))
    {
        if error.raw_os_error() == Some(1314) {
            eprintln!(
                "skipping a_case_twin_link_is_refused_and_the_twin_file_untouched: \
                 the runner lacks SeCreateSymbolicLinkPrivilege ({error}), \
                 the symlink fixture cannot be created here"
            );
            return;
        }
        panic!("creating the file-symlink fixture failed: {error}");
    }

    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a link resolving into a case-twin directory is outside the root");
    assert!(
        matches!(&err, TargetPathError::OutsideRoot { .. }),
        "the byte-exact containment must refuse the case twin, got: {err:?}"
    );
    // The external file behind the refused link is untouched —
    // an atomic write fed by this resolution would have renamed
    // over it (the false-inside direction the old folded retry
    // opened).
    assert_eq!(
        fs::read(twin.join("x.md")).expect("the twin's file must still be readable"),
        b"other folder".to_vec(),
        "the external file behind the refused link is untouched"
    );
}

#[test]
fn the_containment_core_is_byte_exact() {
    // The pure core, pinned on every OS: the comparison is
    // BYTE-EXACT canonical components, with no fold flavor to
    // select — the Windows cfg-gated legs pin the platform
    // postures through real fixtures (the variant-root
    // acceptance on a folding volume, the twin refusal on a
    // case-sensitive parent).
    let root = Path::new("/data/Repo");
    let inside = Path::new("/data/Repo/sub/x.md");
    let case_variant = Path::new("/data/repo/x.md");
    let sibling = Path::new("/data/Repo2/x.md");

    assert!(inside_root(root, inside), "a subpath is inside");
    assert!(inside_root(root, root), "the root itself is inside");
    assert!(
        !inside_root(root, sibling),
        "a name-sharing string prefix is not inside (component-wise)"
    );
    // The textual-prefix trap: `<root>/../x` strips-prefix to
    // a remainder that is NOT ordinary names — refused,
    // nothing is written on the strength of a textual prefix
    // alone. An absolute spelling replaces the root and is
    // refused too. A `.` is different: `components()`
    // normalizes interior CurDir components away (only a
    // leading one survives), and the OS resolves it to the
    // same inside file — inert, accepted.
    assert!(
        !inside_root(root, Path::new("/data/Repo/../evil.md")),
        "a ParentDir remainder climbs out: refused"
    );
    assert!(
        !inside_root(root, Path::new("/etc/evil.md")),
        "an absolute spelling replaces the root: refused"
    );
    assert!(
        inside_root(root, Path::new("/data/Repo/./x.md")),
        "an interior CurDir is inert — the same inside file: accepted"
    );
    // The re-true'd pin. The old test pinned the case-folded
    // retry ACCEPTING this spelling on Windows (the unsafe
    // behavior D-354 removed): a case-differing spelling of
    // the root names a DIFFERENT directory wherever the
    // filesystem keeps case — per-directory case sensitivity
    // exists on Windows NTFS too (Microsoft, D-354) — so the
    // exact comparison keeps it OUTSIDE, on every platform.
    assert!(
        !inside_root(root, case_variant),
        "a case-differing spelling of the root is outside: the \
         comparison is byte-exact on every platform"
    );
}

#[test]
fn an_escaping_name_is_refused_as_outside_root() {
    // The uniform-containment defense, pinned end to end: the name
    // parameter is contracted to be one ordinary component (§5.7,
    // SEC-006), but a structurally escaping spelling must not be
    // silently written even if a caller ever broke that contract —
    // `..` strips-prefix TEXTUALLY (verified: the remainder is
    // `../evil.md`), so the check demands ordinary names.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");

    let parent_escape = resolve_target_path(&root, "../evil.md")
        .expect_err("a `..` name climbs out of the root: refused");
    assert!(
        matches!(&parent_escape, TargetPathError::OutsideRoot { .. }),
        "the ParentDir escape must be OutsideRoot, got: {parent_escape:?}"
    );
    assert_eq!(
        parent_escape.os_code(),
        None,
        "a containment refusal is a fact about the path, no OS code"
    );

    let absolute = resolve_target_path(&root, "/definitely/not/here.md")
        .expect_err("an absolute name replaces the root: refused");
    assert!(
        matches!(&absolute, TargetPathError::OutsideRoot { .. }),
        "the absolute escape must be OutsideRoot, got: {absolute:?}"
    );
    // The write path the error names is the platform's own join of
    // the root with the absolute name — on Unix an absolute name
    // replaces the root entirely (`/definitely/…`); on Windows it
    // replaces down to the current drive's root (`C:/definitely/…`,
    // CI failure 44698181717). Deriving the expectation from the
    // same join pins the contract on both platforms. (The name is
    // bound to a variable on purpose: `clippy::join_absolute_paths`
    // fires on the literal form, yet the absolute join is exactly
    // the caller mistake this test pins — its `PathBuf::from`
    // suggestion would erase the drive-root replacement semantics.)
    let absolute_name = Path::new("/definitely/not/here.md");
    assert_eq!(
        absolute.path(),
        root.join(absolute_name).to_string_lossy(),
        "the error names the path the write would have used"
    );

    let curdir = resolve_target_path(&root, "./AGENTS.md").expect(
        "an interior `.` is inert — components() normalizes it \
                away and the OS resolves the same inside file",
    );
    assert_eq!(
        curdir.file_name(),
        "AGENTS.md",
        "the inert re-spelling resolves to the same file name"
    );
}

#[cfg(unix)]
#[test]
fn a_denied_probe_on_the_target_is_not_readable() {
    use std::os::unix::fs::PermissionsExt;

    // The probe `symlink_metadata(<root>/<name>)` needs search on
    // the root: without the search bit it answers EACCES, which is
    // a REFUSAL — not any of §9.4's three verdicts. Loud root
    // skip; mode restored before the assertions so a panic cannot
    // strand the fixture.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    if running_as_root_is_untestable(&root) {
        eprintln!(
            "skipping a_denied_probe_on_the_target_is_not_readable: \
             running as root — mode bits are not enforced, the \
             unsearchable-root precondition cannot be set up"
        );
        return;
    }

    fs::set_permissions(&root, fs::Permissions::from_mode(0o600))
        .expect("removing the search bits must work");
    let result = resolve_target_path(&root, "AGENTS.md");
    fs::set_permissions(&root, fs::Permissions::from_mode(0o755))
        .expect("restoring mode bits must work");

    let err = result.expect_err("a refused target probe must be an error");
    assert!(
        matches!(&err, TargetPathError::NotReadable { .. }),
        "a denied probe must be NotReadable, got: {err:?}"
    );
    assert_eq!(
        err.os_code(),
        Some(13),
        "EACCES is the OS code the §10 log line carries for denied access"
    );
}

#[cfg(unix)]
#[test]
fn the_verdict_is_what_the_probes_observed_not_a_snapshot() {
    // The D-084 vanished-`.git` posture, on the target: the link
    // resolves while the real file exists; remove the file and the
    // SAME link is broken. The verdict is recomputed from the
    // tree, never cached — and the resolution-to-write race is the
    // documented TOCTOU posture's observable edge.
    let dir = TempDir::new().expect("a temporary directory must be creatable");
    let root = dir.path().join("repo");
    fs::create_dir(&root).expect("creating the fixture repository must work");
    fs::write(root.join("AGENTS.md"), b"real file").expect("writing the real file must work");
    if !symlink_or_report_untestable(Path::new("AGENTS.md"), &root.join("CLAUDE.md")) {
        return;
    }
    resolve_target_path(&root, "CLAUDE.md").expect("the link resolves while the real file exists");

    fs::remove_file(root.join("AGENTS.md")).expect("removing the real file must work");
    let err = resolve_target_path(&root, "CLAUDE.md")
        .expect_err("a now-dangling link must be broken at this check");
    assert!(
        matches!(&err, TargetPathError::BrokenLink { .. }),
        "the recomputed verdict must be BrokenLink, got: {err:?}"
    );
}

#[test]
fn the_target_error_contract_follows_the_module_style() {
    // The sync preflight's refusal table (skip_target_refusal)
    // branches on the variants into the §10 codes; the skip
    // verdict's message is the Display text itself, and the
    // io_error() facts, when there are any, ride in the details.
    // These assertions pin the wording (lowercase, no trailing
    // punctuation — the house style), the path() accessor per
    // variant, the io-backed/fact split and the source() chain —
    // without pinning std's strerror table.
    let broken = TargetPathError::BrokenLink {
        path: "/repo/CLAUDE.md".into(),
        source: io::Error::from_raw_os_error(2),
    };
    assert!(
        broken
            .to_string()
            .starts_with("target path /repo/CLAUDE.md does not resolve to a real file: "),
        "the BrokenLink text must state the fact, then the OS text: {broken}"
    );
    assert_eq!(broken.path(), "/repo/CLAUDE.md");
    assert_eq!(broken.os_code(), Some(2));
    assert!(broken.io_error().is_some());
    assert!(broken.source().is_some());

    let outside = TargetPathError::OutsideRoot {
        root: "/repo".into(),
        path: "/etc/passwd".into(),
    };
    assert_eq!(
        outside.to_string(),
        "target path /etc/passwd resolves outside the project root /repo"
    );
    assert_eq!(
        outside.path(),
        "/etc/passwd",
        "the subject of the failure is the resolved path"
    );
    assert_eq!(outside.os_code(), None);
    assert!(outside.io_error().is_none());
    assert!(outside.source().is_none());

    let is_dir = TargetPathError::IsDir {
        path: "/repo/sub".into(),
    };
    assert_eq!(is_dir.to_string(), "target path /repo/sub is a directory");
    assert_eq!(is_dir.path(), "/repo/sub");
    assert_eq!(is_dir.os_code(), None);
    assert!(is_dir.source().is_none());

    let not_readable = TargetPathError::NotReadable {
        path: "/repo/locked".into(),
        source: io::Error::from_raw_os_error(13),
    };
    assert!(
        not_readable
            .to_string()
            .starts_with("target path /repo/locked cannot be inspected: "),
        "the NotReadable text must state the fact, then the OS text: {not_readable}"
    );
    assert_eq!(not_readable.path(), "/repo/locked");
    assert_eq!(not_readable.os_code(), Some(13));
    assert!(not_readable.source().is_some());
}
