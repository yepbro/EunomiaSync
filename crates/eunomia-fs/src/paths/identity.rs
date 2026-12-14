//! The project-path identity concern: canonicalization, the strict
//! path text and the `path_key`. One of the `paths` module's four
//! concerns since the T-620 split (see `paths`'s module docs); the
//! deep-dive below moved here from the single-file module's docs.

//! # Canonicalization and the path_key (DB-030, DB-031, D-07)
//!
//! A project path enters the app once and is identified from then on
//! by its KEY, so DB-030's two halves are pinned here separately.
//! [`canonicalize`] is `dunce::canonicalize`: the real path with
//! symlinks resolved, without the Windows verbatim (`\\?\`)
//! extended-length prefix WHERE DUNCE CAN SAFELY STRIP IT — plain
//! drive paths always strip; verbatim UNC shares, paths beyond the
//! 260-character limit and reserved DOS component names keep the
//! `\\?\` spelling, because stripping those would produce paths
//! Win32 cannot open (dunce 1.0.5's own safety rule; DB-032 network
//! drives and the long-path posture land there deliberately). Its
//! output is the STORED path, verbatim — NFC and folding apply to the
//! key only, never to the stored path (owner ruling, 2026-11-19).
//! [`path_key`] builds the identity key
//! of an already-canonicalized path — pure over the path TEXT:
//! separators become `/`, interior and trailing separator runs
//! collapse, and the per-OS Unicode rule applies. On Windows and macOS the key is
//! NFC-normalized and case-folded with SIMPLE folding — the 1:1
//! mappings (statuses C and S) of Unicode CaseFolding.txt, the
//! filesystem-faithful rule: ligatures have no simple fold and stay
//! distinct (`ﬁ` ≠ `fi`), while 1:1 mappings do fold (`ſ` → `s`,
//! ẞ → ß, KELVIN SIGN → k) — the filesystem-faithful rule under
//! which names NTFS `$UpCase` and APFS treat as distinct keep
//! distinct keys. The pipeline is NFC → simple fold →
//! NFC: case folding does not preserve normalization formats
//! (CaseFolding.txt's own header note), so the text is normalized
//! again after folding, and a decomposed spelling of one name folds
//! to the same key as its precomposed spelling. On Linux the key
//! keeps case and bytes (DB-030's last clause): two byte-different
//! names are two different folders there, and get different keys.
//! The rule itself lives in the crate-private `PathKeyRule`:
//! `path_key_with_rule` is the pure rule-parameterized builder
//! (unit-testable on every OS by feeding the rule explicitly),
//! [`path_key`] selects the running platform's rule.
//!
//! Backslash gets its own sentence: it is a separator on Windows and
//! a legal NAME byte on Unix, so the separator rewrite is
//! rule-scoped — the Windows rule splits on both `/` and `\`, the
//! Linux and macOS rules on `/` only, and a Unix folder named `a\b`
//! never collides with a sibling `a/b`.
//!
//! Unix paths are bytes; the key is TEXT (a SQLite TEXT column,
//! §6.2) and the stored path is TEXT too — and a TEXT identity over
//! byte paths has exactly two honest shapes: lossy (U+FFFD, the
//! pre-addendum D-086 rule) or refusal. The owner ruling of
//! 2026-11-20 (escalation variant 2, recorded as the D-086 addendum)
//! chose REFUSAL: [`canonicalize`] and [`path_key`] answer a typed
//! error for a path whose text is not valid UTF-8, so keys and
//! stored paths are always lossless. The lossy form survives only in
//! DIAGNOSTICS — the error and skip path fields the log and dialog
//! show — never in the database. Because the refusal changes the key
//! format's domain, the format contract below now reads: NFC and
//! simple folding over VALID UTF-8 only; the change landed before
//! the first release, so no stored key migration is needed (the
//! pre-release dev rows keyed lossily are insignificant and are
//! simply re-added). The scan meets the same boundary one level
//! down: a non-UTF-8 repository path is a SKIP with its own reason
//! ([`crate::scan::SkipReason::NotUtf8`]), never a keyed find.
//!
//! And the rule set above is a FORMAT CONTRACT otherwise too: keys are
//! stored in SQLite and compared across app versions, so changing
//! the fold flavor, the normalization, or the separator shape later
//! would silently split or merge project identities (the
//! DECISIONS.md D-082 posture for snapshot hashes). The spec's
//! skip-reason vocabulary now lists the reason: PRJ-002's
//! skipped-reason set and ALG-055 name the non-UTF-8 skip — a fact
//! about the text, no OS code.

use std::fmt;
use std::io;
use std::path::Path;
use unicode_case_mapping::case_folded;
use unicode_normalization::UnicodeNormalization;

use crate::os_code_of;

/// The per-OS Unicode rule DB-030 pins for `path_key` construction
/// (visible in the API so the spec's per-OS wording has a home and a
/// future divergence point).
///
/// Windows and macOS share the folding body — NFC plus SIMPLE case
/// folding, the filesystem-faithful 1:1 rule — but stay separate
/// variants: the spec names them per-OS (the Windows variant is the
/// stand-in for the NTFS `$UpCase` comparison), and a platform that
/// later diverges changes one variant instead of the shared body. The
/// variants are also the pure builder's test surface:
/// `path_key_with_rule` feeds any rule on any OS. Crate-private
/// (T-609): the rule is the key builder's own machinery — its one
/// production consumer is that builder — and the cross-OS behavior
/// is pinned by this module's in-crate suite, not by public API.
#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
pub(crate) enum PathKeyRule {
    /// Linux: separators only — case kept, no Unicode normalization
    /// (DB-030: "on Linux, case is kept and no normalization is
    /// applied").
    Linux,
    /// Windows: NFC + simple case folding, the faithful stand-in for
    /// the NTFS `$UpCase` comparison (DB-030).
    Windows,
    /// macOS: NFC + simple case folding (DB-030).
    MacOs,
}

/// Canonicalizes a project path into the form the app stores
/// (DB-030): the real path of `path` with symlinks resolved —
/// `dunce::canonicalize`, which strips the Windows verbatim
/// (`\\?\`) prefix wherever stripping is safe (plain drive paths)
/// and keeps it where Win32 could not open the stripped spelling
/// (verbatim UNC shares, paths beyond 260 characters, reserved DOS
/// component names).
///
/// The output is the stored `projects.path` verbatim. It is NOT
/// normalized: NFC and case folding belong to the KEY only
/// ([`path_key`]), by the owner ruling recorded in DB-030 — two
/// byte-different spellings of one name are two real folders on a
/// byte-preserving filesystem, and the stored path must carry the
/// bytes the filesystem answers with. DB-031's aliasing is resolved
/// HERE, by keying only canonicalized paths: a symlink resolves to
/// its target before any key is built.
///
/// # The UTF-8 gate (the D-086 addendum)
///
/// The canonical output is stored in a TEXT column and keyed into
/// TEXT, so the function REFUSES a canonical form whose text is not
/// valid UTF-8 ([`CanonicalizeError::NotUtf8`]) — keys and stored
/// paths are always lossless (owner ruling 2026-11-20, escalation
/// variant 2; the pre-addendum U+FFFD lossy keying is deleted). The
/// check runs on the OUTPUT, not the input: a non-UTF-8 input that
/// RESOLVES to a UTF-8 target (a UTF-8-named symlink pointing at a
/// non-UTF-8-named folder, the other way round) is accepted, because
/// the stored identity is the target's spelling — and the reverse is
/// refused. The refusal carries the canonical form's LOSSY text for
/// the log and dialog only.
///
/// # Errors
///
/// [`CanonicalizeError`] when the OS cannot resolve the path — it
/// does not exist (a moved, deleted or unmounted folder; D-09's
/// situation), access is denied, a link loop cannot be followed, or
/// a component is not a directory ([`CanonicalizeError::Io`]) — or
/// when the resolved form is not valid UTF-8
/// ([`CanonicalizeError::NotUtf8`]). The typed error carries the
/// input path text and the OS error with its raw code, for the §10
/// log line.
///
/// # Examples
///
/// ```
/// use std::path::Path;
/// use eunomia_fs::paths::canonicalize;
///
/// // A missing path is a typed error carrying the OS code, never a
/// // panic:
/// let error = canonicalize(Path::new("/definitely/not/here")).unwrap_err();
/// assert!(error.os_code().is_some());
/// ```
pub fn canonicalize(path: &Path) -> Result<std::path::PathBuf, CanonicalizeError> {
    let canonical = dunce::canonicalize(path).map_err(|source| CanonicalizeError::Io {
        path: path.to_string_lossy().into_owned(),
        source,
    })?;
    // The D-086 addendum gate: the canonical form becomes the stored
    // TEXT path and the key's input, so a form whose text is not
    // valid UTF-8 is refused, not keyable lossily. The lossy string
    // built here rides only in the error's diagnostic field.
    if canonical.to_str().is_some() {
        Ok(canonical)
    } else {
        Err(CanonicalizeError::NotUtf8 {
            path: canonical.to_string_lossy().into_owned(),
        })
    }
}

/// The identity key of a project path (DB-030, DB-031): canonicalizes
/// first, then keys — the module's two primitives in one call, and
/// the seam DB-031's symlink rule lives in. A folder and a symlink to
/// it resolve to the same canonical form, so they get ONE key.
///
/// The landed flows do not call this: they start from a canonical
/// form already in hand (`canonicalize` in the SEC-003 gate and the
/// scan commit, `find_git_root` in the add/relink flows) and read
/// the identity pair through [`repo_identity`] (T-648/D-642).
/// T-609 therefore retired the function from the production surface:
/// it compiles only for tests (this crate's own suites) and for the
/// non-default `fixtures` feature — the dev-dependency edges of this
/// crate, `eunomia-sync` and the bench crate turn that feature on
/// for their test builds, so the external suites (`ipc_tests`,
/// `project_relink_tests`) keep it while every production artifact
/// compiles this crate without it.
///
/// # Errors
///
/// [`CanonicalizeError`], as in [`canonicalize`] — including its
/// [`CanonicalizeError::NotUtf8`] refusal of a canonical form whose
/// text is not valid UTF-8 (the D-086 addendum). The key builder's
/// own [`PathKeyError`] cannot fire through this composition —
/// `canonicalize` already gated the same text — and is folded into
/// the same variant rather than assumed away.
///
/// # Examples
///
/// ```
/// use eunomia_fs::paths::{canonical_path_key, canonicalize, path_key};
///
/// let dir = tempfile::tempdir().unwrap();
/// let repo = dir.path().join("repo");
/// std::fs::create_dir(&repo).unwrap();
///
/// let canonical = canonicalize(&repo).unwrap();
/// let key = canonical_path_key(&repo).unwrap();
/// // The key is the key of the canonical form, ends at the folder,
/// // and carries no trailing separator (the leading spelling is
/// // platform-shaped: a drive letter on Windows, a `/` elsewhere):
/// assert_eq!(key, path_key(&canonical).unwrap());
/// assert!(key.ends_with("repo"));
/// assert!(!key.ends_with('/'));
/// ```
#[cfg(any(test, feature = "fixtures"))]
pub fn canonical_path_key(path: &Path) -> Result<String, CanonicalizeError> {
    let canonical = canonicalize(path)?;
    path_key(&canonical).map_err(|source| CanonicalizeError::NotUtf8 {
        path: source.into_path(),
    })
}

/// The strict UTF-8 text of `path` — the workspace's one lossless
/// `Path` → `String` conversion for stored and derived repository
/// paths (DB-030's stored path is TEXT; the D-086 addendum made
/// non-UTF-8 text a refusal, never a lossy conversion). The answer is
/// the path's text verbatim: no normalization, no separator rewrite
/// (those belong to [`path_key`]'s format contract).
///
/// # Errors
///
/// [`PathTextError`] when the path's text is not valid UTF-8 — a fact
/// about the text, not an OS failure (the D-090 split). The error
/// carries the LOSSY spelling for diagnostics and the boundary
/// refusal echo only, never a stored value.
///
/// # Examples
///
/// ```
/// use std::path::Path;
/// use eunomia_fs::paths::path_text;
///
/// assert_eq!(
///     path_text(Path::new("/repos/demo/AGENTS.md")).unwrap(),
///     "/repos/demo/AGENTS.md"
/// );
/// ```
pub fn path_text(path: &Path) -> Result<String, PathTextError> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| PathTextError {
            path: path.to_string_lossy().into_owned(),
        })
}

/// The DB-030 identity of a repository root: its verbatim UTF-8
/// `path` text (the stored `projects.path` spelling) and its
/// `path_key`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoIdentity {
    /// The root's verbatim UTF-8 text.
    path: String,
    /// The DB-030 key of that text.
    path_key: String,
}

impl RepoIdentity {
    /// The root's verbatim UTF-8 path text (the stored `projects.path`
    /// spelling).
    #[must_use]
    pub fn path(&self) -> &str {
        &self.path
    }

    /// The DB-030 identity key of that path.
    #[must_use]
    pub fn path_key(&self) -> &str {
        &self.path_key
    }

    /// Consumes the identity into its `(path, path_key)` pair.
    #[must_use]
    pub fn into_parts(self) -> (String, String) {
        (self.path, self.path_key)
    }
}

/// The DB-030 identity pair of an ALREADY-CANONICAL repository root:
/// its verbatim UTF-8 path text and its `path_key`, read from the
/// same strict text pass ([`path_text`]) — the one spelling of the
/// "root becomes stored path + key" composition the add and relink
/// flows, the SEC-003 gate, the scan commit and the fixture roots
/// share (T-648/D-642). Pure over the path text (no I/O): callers
/// start from a canonical form (`canonicalize` or `find_git_root`).
///
/// # Errors
///
/// [`PathTextError`] when the root's text is not valid UTF-8 — the
/// D-086 addendum's refusal; the error's path is the lossy spelling
/// for the log and dialog echo.
///
/// # Examples
///
/// ```
/// use std::path::Path;
/// use eunomia_fs::paths::repo_identity;
///
/// let identity = repo_identity(Path::new("/repo/MyProject")).unwrap();
/// assert_eq!(identity.path(), "/repo/MyProject");
/// // The stored path stays verbatim; the key is the platform rule's.
/// assert!(!identity.path_key().ends_with('/'));
/// ```
pub fn repo_identity(root: &Path) -> Result<RepoIdentity, PathTextError> {
    let path = path_text(root)?;
    let path_key = path_key_with_rule(&path, platform_rule());
    Ok(RepoIdentity { path, path_key })
}

/// The identity key of an ALREADY-CANONICALIZED path (DB-030): the
/// platform's key rule (`PathKeyRule`) applied to the path text — `/`
/// separators, interior and trailing separator runs collapsed, and on
/// Windows/macOS NFC plus simple case folding.
///
/// Total: any input produces a key or a typed refusal, never a panic.
/// But DB-030/DB-031's identity promises hold only for canonical
/// input: a non-canonical path gets the key of its TEXT (e.g. `/repo`
/// and a symlink spelled `/alias` key differently until
/// canonicalized), which is why `canonical_path_key` is the
/// ready-made one-call composition for test and fixture consumers
/// starting from a raw path; the production flows read the pair from
/// a canonical form through [`repo_identity`] instead (its doc names
/// the callers). The repository scan (ALG-053) keys the
/// paths it walked; that holds given the scan is rooted at a stored
/// canonical path and keeps D-07's no-follow rule — the scan task
/// owns both preconditions.
///
/// Unix paths are bytes and the key is TEXT, so the key is built over
/// the path TEXT only: a path whose text is not valid UTF-8 is
/// REFUSED with [`PathKeyError`] — the D-086 addendum (owner ruling
/// 2026-11-20, variant 2) deleted the pre-addendum U+FFFD lossy
/// keying, making keys and stored paths always lossless. The walk
/// refuses such paths before they reach classification
/// ([`crate::scan::SkipReason::NotUtf8`]); the error's path field is
/// the lossy spelling, for the log and dialog only.
///
/// # Examples
///
/// ```
/// use std::path::Path;
/// use eunomia_fs::paths::path_key;
///
/// // The running platform's rule; on Linux the case is kept, on
/// // Windows and macOS it folds. The shape holds everywhere:
/// let key = path_key(Path::new("/Repo/MyProject")).unwrap();
/// assert!(key.starts_with('/'));
/// assert!(!key.ends_with('/'));
/// ```
#[must_use = "the key is the value; building it and dropping it wastes the allocation"]
pub fn path_key(canonical: &Path) -> Result<String, PathKeyError> {
    match canonical.to_str() {
        Some(text) => Ok(path_key_with_rule(text, platform_rule())),
        None => Err(PathKeyError {
            path: canonical.to_string_lossy().into_owned(),
        }),
    }
}

/// [`path_key`] with the Unicode rule fed explicitly: the pure,
/// OS-independent core of the key builder, so every platform's
/// behavior is unit-testable everywhere (the Linux machine runs the
/// Windows and macOS rules by passing them in; the per-OS wrappers
/// get their literal pins on the CI matrix). Crate-private (T-609):
/// the pure core's one production caller is `path_key` itself; the
/// cross-OS pins live in this module's in-crate suite.
///
/// The pipeline, per the module docs: separators normalize per rule,
/// then — for `PathKeyRule::Windows` and `PathKeyRule::MacOs` —
/// NFC, simple case folding, NFC again. For `PathKeyRule::Linux`
/// the separator-normalized text IS the key.
#[must_use = "the key is the value; building it and dropping it wastes the allocation"]
pub(crate) fn path_key_with_rule(canonical: &str, rule: PathKeyRule) -> String {
    let keyed = normalize_separators(canonical, rule == PathKeyRule::Windows);
    match rule {
        // Linux: separators only — case kept, bytes kept (DB-030).
        PathKeyRule::Linux => keyed,
        // Windows/macOS: NFC → simple fold → NFC. Folding does not
        // preserve normalization (CaseFolding.txt's header note), so
        // the folded text is normalized again; the leading NFC makes
        // decomposed spellings fold like their precomposed twins.
        PathKeyRule::Windows | PathKeyRule::MacOs => {
            let nfc = |text: &str| text.nfc().collect::<String>();
            nfc(&simple_fold(&nfc(&keyed)))
        }
    }
}

/// The rule of the platform this binary runs on (`cfg!`-selected, so
/// every branch compiles everywhere).
pub(crate) fn platform_rule() -> PathKeyRule {
    if cfg!(target_os = "windows") {
        PathKeyRule::Windows
    } else if cfg!(target_os = "macos") {
        PathKeyRule::MacOs
    } else {
        PathKeyRule::Linux
    }
}

/// Rewrites separators per rule: the Windows rule splits on both `/`
/// and `\` and rejoins with `/` (backslash is never a name byte
/// there); the Linux and macOS rules split on `/` only, so a Unix
/// backslash rides inside its component untouched. Interior and
/// trailing separator runs collapse; a single leading separator (the
/// absolute marker) and a double one (a UNC share prefix) survive.
fn normalize_separators(text: &str, windows_separators: bool) -> String {
    let is_separator = |c: char| c == '/' || (windows_separators && c == '\\');
    let stripped = text.trim_start_matches(is_separator);
    let leading = text.chars().count() - stripped.chars().count();
    let prefix = match leading {
        0 => "",
        1 => "/",
        _ => "//",
    };
    let components: Vec<&str> = stripped
        .split(is_separator)
        .filter(|c| !c.is_empty())
        .collect();
    format!("{prefix}{}", components.join("/"))
}

/// Unicode SIMPLE case folding (DB-030's "1:1 mappings"): every
/// character with a simple fold (CaseFolding.txt statuses C and S)
/// maps to its folded form; characters whose fold is multi-character
/// (ligatures `ﬁ`, `ß`'s full fold to `ss`) have none and stay
/// themselves. `unicode-case-mapping::case_folded` is exactly that
/// function — `None` means "maps to itself".
fn simple_fold(text: &str) -> String {
    text.chars()
        .map(|c| {
            case_folded(c)
                .and_then(|folded| char::from_u32(folded.get()))
                // Unreachable with valid Unicode data (no fold target
                // is a surrogate); the fallback keeps the builder
                // total over any table.
                .unwrap_or(c)
        })
        .collect()
}

/// Why [`canonicalize`] said no: the OS refused to resolve the path,
/// or the resolved form's text is not valid UTF-8 (the D-086
/// addendum). Hand-rolled impls, not `thiserror`: the crate's §5.2
/// dependency list has no `thiserror` (the DECISIONS.md D-017 store
/// precedent).
///
/// The two facts the §10 log line needs — the path text and, when an
/// OS call failed, the raw error code — are exposed through
/// [`CanonicalizeError::path`], [`CanonicalizeError::io_error`] and
/// [`CanonicalizeError::os_code`] the way
/// [`ProjectUnavailableError`](crate::paths::ProjectUnavailableError)
/// exposes its verdicts. The `NotUtf8` refusal is a fact about the
/// TEXT, not an OS failure (the D-090 negative-lookup/refusal split):
/// its `io_error()`/`os_code()` answer `None`, and its `path` field
/// is the LOSSY spelling of the canonical form — the form the log
/// and dialog show, never the database.
#[derive(Debug)]
pub enum CanonicalizeError {
    /// The OS refused to resolve the path: it does not exist (moved,
    /// deleted, unmounted — D-09's situation), access is denied, a
    /// link loop cannot be followed, a component is not a directory.
    /// The input path text (lossy form, the same text the log line
    /// shows) and the OS failure with its raw code ride along.
    Io {
        /// The path text canonicalization was asked for — the log
        /// line's subject.
        path: String,
        /// The OS refusal, carrying the raw error code.
        source: io::Error,
    },
    /// The canonical form's text is not valid UTF-8: the stored TEXT
    /// path and the key would be lossy, so the identity seam refuses
    /// the path outright (the D-086 addendum, owner ruling
    /// 2026-11-20). The path is the canonical form's LOSSY spelling —
    /// a diagnostic, never a key or a stored value.
    NotUtf8 {
        /// The canonical form's lossy text (the form logs and dialogs
        /// show for such paths).
        path: String,
    },
}

impl CanonicalizeError {
    /// The path text this failure is about (lossy form, the same text
    /// the log line shows): the canonicalization input for `Io`, the
    /// canonical form's lossy spelling for `NotUtf8`.
    #[must_use]
    pub fn path(&self) -> &str {
        match self {
            CanonicalizeError::Io { path, .. } | CanonicalizeError::NotUtf8 { path } => path,
        }
    }

    /// The OS failure behind the refusal, when an OS call produced
    /// it; `None` for the UTF-8 refusal, which is a fact about the
    /// text rather than an OS failure. Its `raw_os_error` and
    /// `ErrorKind` are §10's first-class log facts.
    #[must_use]
    pub fn io_error(&self) -> Option<&io::Error> {
        match self {
            CanonicalizeError::Io { source, .. } => Some(source),
            CanonicalizeError::NotUtf8 { .. } => None,
        }
    }

    /// The raw OS error code, the §10 log fact (see `os_code_of`).
    #[must_use]
    pub fn os_code(&self) -> Option<i32> {
        os_code_of(self.io_error())
    }
}

impl fmt::Display for CanonicalizeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CanonicalizeError::Io { path, source } => {
                write!(f, "cannot canonicalize project path {}: {}", path, source)
            }
            CanonicalizeError::NotUtf8 { path } => {
                write!(
                    f,
                    "cannot canonicalize project path {}: the path text is not valid UTF-8",
                    path
                )
            }
        }
    }
}

impl std::error::Error for CanonicalizeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            CanonicalizeError::Io { source, .. } => {
                Some(source as &(dyn std::error::Error + 'static))
            }
            CanonicalizeError::NotUtf8 { .. } => None,
        }
    }
}

/// Why [`path_text`] said no: the path's text is not valid UTF-8 —
/// the D-086 addendum (owner ruling 2026-11-20, variant 2) made
/// stored paths and keys refuse such text instead of converting it
/// lossily. A fact about the text, not an OS failure (the D-090
/// split): no `io::Error` to carry, `os_code()` has no meaning here.
/// The `path` field is the LOSSY spelling — the form the log and
/// dialog show, never the database. Hand-rolled impls, not
/// `thiserror`: the crate's §5.2 dependency list has none (the
/// DECISIONS.md D-017 store precedent).
#[derive(Debug)]
pub struct PathTextError {
    /// The path's lossy text (the form logs and dialogs show for such
    /// paths).
    path: String,
}

impl PathTextError {
    /// The path's lossy text this failure is about — the log line's
    /// subject, never a stored value.
    #[must_use]
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Consumes the error into the lossy path text — for callers that
    /// re-wrap the refusal into their own envelope (`rejected_non_utf8_path`).
    #[must_use]
    pub fn into_path(self) -> String {
        self.path
    }
}

impl fmt::Display for PathTextError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "cannot read the path text of {}: the path text is not valid UTF-8",
            self.path
        )
    }
}

impl std::error::Error for PathTextError {}

/// Why [`path_key`] said no: the path's text is not valid UTF-8, and
/// the D-086 addendum (owner ruling 2026-11-20, variant 2) made the
/// key builder refuse such text instead of keying it lossily — keys
/// are always lossless. A fact about the text, not an OS failure (the
/// D-090 split): no `io::Error` to carry, `os_code()` has no meaning
/// here. The `path` field is the LOSSY spelling — the form the log
/// and dialog show, never the database. Hand-rolled impls, not
/// `thiserror`: the crate's §5.2 dependency list has none (the
/// DECISIONS.md D-017 store precedent).
#[derive(Debug)]
pub struct PathKeyError {
    /// The path's lossy text (the form logs and dialogs show for such
    /// paths).
    path: String,
}

impl PathKeyError {
    /// The path's lossy text this failure is about — the log line's
    /// subject, never a key or a stored value.
    #[must_use]
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Consumes the error into the lossy path text — for callers that
    /// re-wrap the refusal into their own envelope (the composition
    /// in `canonical_path_key`).
    #[must_use]
    pub fn into_path(self) -> String {
        self.path
    }
}

impl fmt::Display for PathKeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "cannot build the path key of {}: the path text is not valid UTF-8",
            self.path
        )
    }
}

impl std::error::Error for PathKeyError {}

#[cfg(test)]
mod tests {
    //! # Testing plan
    //!
    //! (Moved from the module-level docs by the T-620 split, so the
    //! plan sits next to the tests it describes.)
    //!
    //! Canonicalization is tested against real fixtures for the dotted
    //! and symlinked forms, the typed failure, and the verbatim stored
    //! bytes, and the key rules are tested purely — the Linux, Windows
    //! and macOS behaviors all run on every OS by feeding the
    //! crate-private `PathKeyRule` explicitly, with per-OS literal pins
    //! on the platform wrappers riding the CI matrix (including
    //! Windows-leg tests of the verbatim prefix and the DB-031 symlink
    //! collapse), the NFC-vs-NFD collapse, the simple-fold fidelity
    //! battery (ﬁ/ſ/ß/ẞ/İ/KELVIN SIGN), separator shapes including the
    //! Unix backslash and the verbatim-UNC key spelling, the DB-031
    //! one-folder-one-key symlink acceptance test, and the non-UTF-8
    //! refusal of both canonicalization and the key builder over a real
    //! Linux fixture (the D-086 addendum). The T-648/D-642 additions —
    //! `path_text` (verbatim valid text, empty path, a large input,
    //! the lossy-echo class-only refusal) and `repo_identity` (the
    //! verbatim path beside the platform-rule key, with the same
    //! refusal) — sit beside the DB-030 identity tests.

    #![allow(clippy::print_stderr)] // test skip-notices and benchmark timings print deliberately

    use super::*;
    use std::error::Error as _;
    use std::fs;
    use tempfile::TempDir;

    // The gate follows the consumer, not the helper: identity's only
    // use of repo_with_git_entry is the Linux-gated non-UTF-8 fixture
    // below, so a plain #[cfg(unix)] import would warn unused on
    // macOS (where that fixture does not exist).
    #[cfg(target_os = "linux")]
    use crate::paths::test_util::repo_with_git_entry;
    #[cfg(unix)]
    use crate::paths::test_util::symlink_or_report_untestable;

    #[test]
    fn canonicalize_resolves_dotted_paths_to_the_same_absolute_form() {
        // A path spelled with `.` and `..` components names the same
        // folder as the direct spelling: one canonical form.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).expect("creating the fixture repository must work");

        let direct = canonicalize(&repo).expect("an existing folder must canonicalize");
        let parent = direct.parent().expect("a canonical path has a parent");
        let dotted = parent.join(".").join("sub-dotted").join("..").join("repo");
        fs::create_dir(parent.join("sub-dotted")).expect("creating the .. anchor must work");

        assert_eq!(
            canonicalize(&dotted).expect("a dotted path to an existing folder must canonicalize"),
            direct,
            "`.`, `..` and re-joining must not change the canonical form"
        );
        assert!(
            direct.is_absolute(),
            "the canonical form is absolute: {direct:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn canonicalize_resolves_a_symlink_to_the_target_form() {
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).expect("creating the fixture repository must work");
        let alias = dir.path().join("alias");
        if !symlink_or_report_untestable(&repo, &alias) {
            return;
        }

        assert_eq!(
            canonicalize(&alias).expect("the symlink target exists, canonicalization must work"),
            canonicalize(&repo).expect("the target folder must canonicalize"),
            "the link resolves to its target's canonical form"
        );
        assert_ne!(
            canonicalize(&alias).expect("the symlink target exists, canonicalization must work"),
            alias,
            "the canonical form is the resolved path, not the link spelling"
        );
    }

    #[test]
    fn canonicalize_failure_is_typed_and_carries_path_and_os_code() {
        let missing = Path::new("/definitely/not/here");
        let error = canonicalize(missing)
            .expect_err("a path that does not exist must be a typed failure, not a panic");

        assert_eq!(
            error.path(),
            "/definitely/not/here",
            "the error names the path it was asked about (the §10 log line's subject)"
        );
        assert!(
            error.os_code().is_some(),
            "an OS refusal carries its raw code"
        );
        #[cfg(unix)]
        assert_eq!(
            error.os_code(),
            Some(2),
            "ENOENT is the code the §10 log line carries for a missing folder"
        );
        assert!(
            error
                .to_string()
                .starts_with("cannot canonicalize project path "),
            "the Display text states the fact, then the OS text: {error}"
        );
        assert!(
            error.source().is_some(),
            "the OS error rides in the source chain"
        );
    }

    #[cfg(unix)]
    #[test]
    fn canonicalizing_under_a_plain_file_reports_enotdir() {
        // The "# Errors" clause "a component is not a directory": the
        // OS answers ENOTDIR (20), classified as any other OS refusal.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let file = dir.path().join("plain.txt");
        fs::write(&file, b"not a folder").expect("writing the fixture file must work");

        let error = canonicalize(&file.join(".git"))
            .expect_err("a path under a plain file must fail canonicalization");
        assert_eq!(
            error.os_code(),
            Some(20),
            "ENOTDIR is the code for a non-directory component"
        );
    }

    // ---- DB-030: the stored path is verbatim (owner ruling) ----------

    #[cfg(unix)]
    #[test]
    fn the_stored_canonical_path_carries_the_filesystem_bytes_unchanged() {
        // Reading A (owner ruling, 2026-11-19): NFC and folding apply
        // to the KEY only. A byte-preserving filesystem hands out the
        // name as stored — a decomposed spelling stays decomposed in
        // the canonical path (the KEY would fold it; that is
        // path_key's concern, pinned separately).
        use std::os::unix::ffi::OsStrExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        // "cafe" + COMBINING ACUTE — the NFD spelling of café, never
        // composed by us:
        let decomposed = "caf\u{65}\u{301}";
        let repo = dir.path().join(decomposed);
        fs::create_dir(&repo).expect("creating the fixture repository must work");

        let canonical = canonicalize(&repo).expect("the fixture folder must canonicalize");
        let name = canonical
            .file_name()
            .expect("a canonical path to a folder has a file name");
        assert_eq!(
            name.as_bytes(),
            decomposed.as_bytes(),
            "the stored canonical path must be the verbatim filesystem name, not its NFC form"
        );
    }

    // ---- DB-030: the key shape, per rule (pure, runs everywhere) -----

    #[test]
    fn ascii_case_folds_only_where_the_rule_says() {
        assert_eq!(
            path_key_with_rule("/Repo/MyProject", PathKeyRule::Windows),
            "/repo/myproject"
        );
        assert_eq!(
            path_key_with_rule("/Repo/MyProject", PathKeyRule::MacOs),
            "/repo/myproject"
        );
        assert_eq!(
            path_key_with_rule("/Repo/MyProject", PathKeyRule::Linux),
            "/Repo/MyProject",
            "Linux keeps case (DB-030's last clause)"
        );
    }

    #[test]
    fn windows_keys_rewrite_both_separators_and_drop_the_trailing_one() {
        // `\` is a separator on Windows; `/` keys per DB-030:
        assert_eq!(
            path_key_with_rule("C:\\Repo\\Sub\\", PathKeyRule::Windows),
            "c:/repo/sub"
        );
        assert_eq!(
            path_key_with_rule("C:\\", PathKeyRule::Windows),
            "c:",
            "a trailing separator is not part of the key"
        );
    }

    #[test]
    fn unix_backslash_is_a_name_byte_not_a_separator() {
        // On Unix, `\` is a legal character INSIDE a folder name: the
        // Linux and macOS rules must not treat it as a separator, or
        // two distinct folders (`a\b` vs `a/b`) would collide on one
        // key. The identity the whole key exists for:
        assert_eq!(path_key_with_rule("/x/a\\b", PathKeyRule::Linux), "/x/a\\b");
        assert_ne!(
            path_key_with_rule("/x/a\\b", PathKeyRule::Linux),
            path_key_with_rule("/x/a/b", PathKeyRule::Linux),
        );
        assert_eq!(path_key_with_rule("/x/a\\b", PathKeyRule::MacOs), "/x/a\\b");
    }

    #[test]
    fn separator_runs_collapse_and_the_leading_markers_survive() {
        // Interior and trailing runs collapse; the absolute marker and
        // the UNC double marker stay (they distinguish paths):
        assert_eq!(
            path_key_with_rule("/repo//sub///", PathKeyRule::Linux),
            "/repo/sub"
        );
        assert_eq!(
            path_key_with_rule("/", PathKeyRule::Linux),
            "/",
            "the filesystem root's key is the root, not an empty string"
        );
        assert_eq!(
            path_key_with_rule("//server/share/Repo", PathKeyRule::Windows),
            "//server/share/repo",
            "a UNC share prefix keeps its double marker (the pure \
             builder's shape rule; the verbatim form dunce hands back \
             for real UNC shares is pinned separately below)"
        );
        // The spelling production actually reaches for a UNC share:
        // dunce cannot safely strip `\\?\UNC\`, so the canonical path
        // keeps the verbatim prefix and the key carries its components
        // (deterministic, and pinned here so the real shape cannot
        // drift silently):
        assert_eq!(
            path_key_with_rule("\\\\?\\UNC\\server\\share\\Repo", PathKeyRule::Windows),
            "//?/unc/server/share/repo",
        );
    }

    #[test]
    fn nfc_and_nfd_spellings_of_one_name_collapse_under_the_folding_rules() {
        // The macOS/APFS situation, built purely: one name spelled
        // precomposed and decomposed. The folding rules must produce
        // ONE key (and Linux must keep them distinct — there they are
        // two different folder names).
        let pairs = [
            ("caf\u{e9}", "caf\u{65}\u{301}"), // é composed vs e + COMBINING ACUTE
            ("\u{c9}cole", "E\u{301}cole"),    // É composed vs E + COMBINING ACUTE
        ];
        for (precomposed, decomposed) in pairs {
            assert_ne!(precomposed, decomposed);
            assert_eq!(
                path_key_with_rule(precomposed, PathKeyRule::MacOs),
                path_key_with_rule(decomposed, PathKeyRule::MacOs),
                "NFC and NFD spellings must share one folding key: {precomposed:?}"
            );
            assert_eq!(
                path_key_with_rule(precomposed, PathKeyRule::Windows),
                path_key_with_rule(decomposed, PathKeyRule::Windows),
                "NFC and NFD spellings must share one folding key: {precomposed:?}"
            );
            assert_ne!(
                path_key_with_rule(precomposed, PathKeyRule::Linux),
                path_key_with_rule(decomposed, PathKeyRule::Linux),
                "Linux normalizes nothing: the two byte-names stay distinct"
            );
        }
    }

    // ---- DB-030: simple-fold fidelity (the owner ruling, both sides) --

    #[test]
    fn ligatures_without_simple_folds_stay_distinct_from_their_expansions() {
        // The ruling's NO side: simple folding is 1:1 only. Full
        // folding would merge ﬁle with FIle and straße with STRASSE —
        // two folders the filesystems keep distinct — and must never
        // happen. Windows rule shown; macOS shares the body (pinned
        // in the rule tests above and on the CI matrix).
        let win = PathKeyRule::Windows;
        // ﬁ (U+FB01) has an F-only entry: it does not fold:
        assert_ne!(
            path_key_with_rule("\u{fb01}le", win),
            path_key_with_rule("FIle", win),
            "no ligature unfolding: ﬁle and FIle are distinct keys"
        );
        // ß (U+00DF) is F-only too: ß never becomes ss:
        assert_ne!(
            path_key_with_rule("stra\u{df}e", win),
            path_key_with_rule("STRASSE", win),
            "no ß→ss unfolding: straße and STRASSE are distinct keys"
        );
        // İ (U+0130) has only F/T entries: it stays itself, distinct
        // from a folded capital I:
        assert_ne!(
            path_key_with_rule("\u{130}stanbul", win),
            path_key_with_rule("Istanbul", win),
            "İ has no simple fold: İstanbul and Istanbul are distinct keys"
        );
    }

    #[test]
    fn one_to_one_mappings_do_fold_per_the_ruling() {
        // The ruling's YES side: 1:1 mappings fold, exactly where
        // NTFS $UpCase and APFS fold too.
        let win = PathKeyRule::Windows;
        // ſ (U+017F) — the C entry the ruling confirmed (ſ→s):
        assert_eq!(
            path_key_with_rule("\u{17f}ong", win),
            path_key_with_rule("song", win),
            "ſ folds to s (1:1 mapping)"
        );
        // ẞ (U+1E9E) — the S entry: ẞ→ß, while ß itself stays (its
        // fold is F-only) — the pair that separates simple from both
        // full folding and any naive lowercase:
        assert_eq!(
            path_key_with_rule("\u{1e9e}", win),
            path_key_with_rule("\u{df}", win),
            "ẞ folds to ß (the S entry)"
        );
        assert_ne!(
            path_key_with_rule("\u{df}", win),
            path_key_with_rule("SS", win),
            "and ß stays distinct from ss"
        );
        // KELVIN SIGN (U+212A) — the C entry that also shrinks length:
        assert_eq!(
            path_key_with_rule("\u{212a}elvin", win),
            path_key_with_rule("Kelvin", win),
            "KELVIN SIGN folds to k (1:1 mapping)"
        );
        // The same folds under the macOS rule (shared body, separate
        // variant — one fold each pins that the variant is wired):
        assert_eq!(path_key_with_rule("\u{17f}ong", PathKeyRule::MacOs), "song");
        assert_eq!(
            path_key_with_rule("\u{1e9e}", PathKeyRule::MacOs),
            path_key_with_rule("\u{df}", PathKeyRule::MacOs)
        );
    }

    #[test]
    fn the_key_pipeline_is_a_fixed_point_under_reapplication() {
        // The key of a key is the key: stored keys re-key identically
        // when a future flow feeds one back through the builder.
        let texts = [
            "/Repo/MyProject",
            "C:\\Repo\\Sub\\",
            "//server/share/Repo",
            "caf\u{65}\u{301}",  // decomposed spelling
            "\u{17f}tra\u{df}e", // ſtraße
            "\u{fb01}le",        // ﬁle
            "\u{212a}elvin",     // KELVIN SIGN
            "/",
            "//server",
            "",
        ];
        for text in texts {
            for rule in [PathKeyRule::Linux, PathKeyRule::Windows, PathKeyRule::MacOs] {
                let once = path_key_with_rule(text, rule);
                let twice = path_key_with_rule(&once, rule);
                assert_eq!(
                    once, twice,
                    "the key must be a fixed point: {text:?} under {rule:?}"
                );
            }
        }
    }

    #[test]
    fn the_key_builder_is_total_over_arbitrary_text() {
        // Total posture: no input panics, and the shape invariants
        // hold for every input (determinism is structural — a pure
        // function of its inputs — and covered by the fixed-point
        // test above).
        let texts = [
            "",
            "/",
            "//",
            "///",
            "a\u{0}b",
            "\u{301}", // a bare combining mark
            "İ\u{0}\\/",
            "🚀",
            &"x".repeat(10_000),
        ];
        for text in texts {
            for rule in [PathKeyRule::Linux, PathKeyRule::Windows, PathKeyRule::MacOs] {
                let key = path_key_with_rule(text, rule);
                assert!(
                    key == "/" || key == "//" || !key.ends_with('/'),
                    "no trailing separator survives: {text:?} → {key:?}"
                );
                if rule == PathKeyRule::Windows {
                    assert!(
                        !key.contains('\\'),
                        "the Windows rule rewrites every backslash: {text:?} → {key:?}"
                    );
                }
            }
        }
        assert_eq!(
            path_key_with_rule("", PathKeyRule::Linux),
            "",
            "the empty text keys to the empty string — the builder never panics"
        );
    }

    // ---- DB-030: the platform wrapper ---------------------------------

    #[test]
    #[cfg(target_os = "linux")]
    fn on_linux_the_platform_key_keeps_case() {
        assert_eq!(
            path_key(Path::new("/Repo/MyProject")).expect("valid UTF-8 text keys"),
            "/Repo/MyProject"
        );
    }

    #[test]
    #[cfg(windows)]
    fn on_windows_the_platform_key_folds_and_slashes() {
        assert_eq!(
            path_key(Path::new("C:\\Repo\\MyProject")).expect("valid UTF-8 text keys"),
            "c:/repo/myproject"
        );
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn on_macos_the_platform_key_folds() {
        assert_eq!(
            path_key(Path::new("/Repo/MyProject")).expect("valid UTF-8 text keys"),
            "/repo/myproject"
        );
    }

    // ---- DB-030/DB-031: the Windows-leg tests (CI matrix) -------------

    #[test]
    #[cfg(windows)]
    fn on_windows_canonicalization_strips_the_verbatim_prefix_from_plain_drives() {
        // DB-030's prefix clause, on the one OS where it means
        // something: a plain drive path (dunce's safe-to-strip case)
        // comes back without `\\?\`, absolute.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).expect("creating the fixture repository must work");

        let canonical = canonicalize(&repo).expect("the fixture folder must canonicalize");
        let text = canonical.to_string_lossy();
        assert!(
            !text.starts_with(r"\\?\"),
            "a plain drive path must not keep the verbatim prefix: {text:?}"
        );
        assert!(canonical.is_absolute());

        // The key shape of a stripped drive path: folded, `/`
        // separators, drive letter first:
        let key = canonical_path_key(&repo).expect("the fixture folder must canonicalize");
        assert_eq!(
            key,
            path_key(&canonical).expect("the canonical text is valid UTF-8")
        );
        assert!(
            key.len() >= 3 && key.as_bytes()[1] == b':' && key.as_bytes()[2] == b'/',
            "the key of a stripped drive path is <letter>:/…: {key:?}"
        );
    }

    #[test]
    #[cfg(windows)]
    fn on_windows_a_folder_and_its_directory_symlink_yield_one_path_key() {
        // The DB-031 acceptance on Windows: canonicalization goes
        // through GetFinalPathNameByHandle, the resolution path where
        // Windows can differ from Unix. Directory symlinks need
        // SeCreateSymbolicLinkPrivilege: only that capability absence
        // skips (ERROR_PRIVILEGE_NOT_HELD = 1314); anything else is a
        // real setup failure and panics.
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).expect("creating the fixture repository must work");
        let alias = dir.path().join("alias");
        if let Err(error) = std::os::windows::fs::symlink_dir(&repo, &alias) {
            if error.raw_os_error() == Some(1314) {
                eprintln!(
                    "skipping the Windows DB-031 test: the runner lacks \
                     SeCreateSymbolicLinkPrivilege ({error}), the symlink \
                     fixture cannot be created here"
                );
                return;
            }
            panic!("creating the directory-symlink fixture failed: {error}");
        }

        assert_ne!(
            path_key(&repo).expect("the real folder's text keys"),
            path_key(&alias).expect("the alias text keys"),
            "precondition: the two TEXT spellings key differently — only \
             canonicalization collapses the alias (DB-031)"
        );
        assert_eq!(
            canonical_path_key(&repo).expect("the real folder must canonicalize"),
            canonical_path_key(&alias).expect("the symlink resolves to the same folder"),
            "DB-031: a folder and a symlink to it count as ONE project"
        );
    }

    // ---- DB-030: TEXT keys over byte paths (the D-086 addendum) -------

    #[cfg(unix)]
    #[test]
    fn non_utf8_path_text_is_refused_by_the_key_builder() {
        // Unix paths are bytes, the key is TEXT, and the D-086
        // addendum (owner ruling 2026-11-20, variant 2) deleted the
        // pre-addendum U+FFFD lossy keying: the key builder REFUSES
        // text that is not valid UTF-8 with a typed error whose path
        // field is the lossy spelling — a diagnostic, never a key.
        // Pinned so a silent switch back to lossy (or to a panic)
        // cannot slip in.
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;

        let path = Path::new(OsStr::from_bytes(b"/tmp/\xff\xfe"));
        let error = path_key(path).expect_err("non-UTF-8 path text must be refused");
        assert_eq!(
            error.path(),
            "/tmp/\u{fffd}\u{fffd}",
            "the refusal carries the LOSSY spelling for the log line"
        );
        assert!(
            error.to_string().contains("not valid UTF-8"),
            "the Display text names the encoding fact: {error}"
        );
        assert!(
            std::error::Error::source(&error).is_none(),
            "the refusal is a fact about the text, not an OS failure"
        );

        // The mirror: valid UTF-8 text keys exactly as before — the
        // refusal narrows the domain, it does not change the rule.
        assert_eq!(
            path_key(Path::new("/tmp/repo")).expect("valid UTF-8 text keys"),
            "/tmp/repo"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn canonicalize_refuses_a_non_utf8_canonical_form() {
        // The identity seam's half of the addendum, against a REAL
        // Linux fixture (only Linux filesystems accept the
        // invalid-byte name — the `temp_files` platform posture):
        // a UTF-8-named symlink pointing at a non-UTF-8-named folder
        // resolves to a canonical form whose text is not valid UTF-8,
        // and that form is REFUSED — the stored TEXT path and the key
        // stay lossless. The refusal is a text fact: no io error, no
        // OS code, no source. Linux-only fixture, like the sweep
        // test's (EILSEQ on APFS/NTFS).
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;

        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let raw = OsStr::from_bytes(b"repo\xff");
        let non_utf8 = dir.path().join(raw);
        fs::create_dir_all(non_utf8.join(".git"))
            .expect("the non-UTF-8 repository fixture must be creatable");
        let alias = dir.path().join("alias");
        std::os::unix::fs::symlink(&non_utf8, &alias)
            .expect("creating the fixture symlink must work");
        let sibling = repo_with_git_entry(dir.path(), "sibling");

        // The UTF-8 spelling resolves THROUGH the link to the
        // non-UTF-8 target: the canonical FORM is what the gate
        // judges, and it is refused with the target's lossy text.
        let error = canonicalize(&alias)
            .expect_err("a canonical form that is not valid UTF-8 must be refused");
        assert!(
            matches!(&error, CanonicalizeError::NotUtf8 { .. }),
            "the refusal is the typed NotUtf8 variant, got: {error:?}"
        );
        assert!(
            error.path().ends_with("repo\u{fffd}"),
            "the refusal names the resolved target's lossy spelling: {}",
            error.path()
        );
        assert!(error.io_error().is_none(), "no OS call failed");
        assert_eq!(error.os_code(), None);
        assert!(std::error::Error::source(&error).is_none());

        // The raw non-UTF-8 spelling is refused the same way, and the
        // composition (`canonical_path_key`) inherits the refusal —
        // no lossy key is ever built:
        assert!(matches!(
            canonicalize(&non_utf8).expect_err("the raw spelling is refused too"),
            CanonicalizeError::NotUtf8 { .. }
        ));
        assert!(matches!(
            canonical_path_key(&alias).expect_err("the composition refuses lossless-ly"),
            CanonicalizeError::NotUtf8 { .. }
        ));
        assert!(
            path_key(&non_utf8).is_err(),
            "the key builder refuses the non-UTF-8 text directly"
        );

        // The output-side gate's accepted direction: a non-UTF-8
        // INPUT that resolves to a UTF-8 target canonicalizes fine —
        // the stored identity is the target's spelling.
        let raw_link = dir.path().join(OsStr::from_bytes(b"link\xff"));
        std::os::unix::fs::symlink(&sibling, &raw_link)
            .expect("creating the non-UTF-8-named symlink must work");
        let resolved = canonicalize(&raw_link)
            .expect("an input is judged by the canonical form it resolves to");
        assert_eq!(
            resolved,
            canonicalize(&sibling).expect("the valid target must canonicalize"),
            "the canonical form is the UTF-8 target — accepted, keys losslessly"
        );

        // Valid paths are untouched: the sibling canonicalizes and
        // keys exactly as before the addendum.
        let canonical = canonicalize(&sibling).expect("the valid folder must canonicalize");
        assert_eq!(
            canonical_path_key(&sibling).expect("the valid folder must key"),
            path_key(&canonical).expect("the canonical text keys")
        );
    }

    // ---- DB-031: the symlink acceptance test --------------------------

    #[cfg(unix)]
    #[test]
    fn a_folder_and_its_symlink_yield_one_path_key() {
        // THE card's acceptance case: one real folder, a symlink
        // pointing at it — both paths yield the SAME key, because
        // canonicalization resolves the link before keying (DB-031).
        let dir = TempDir::new().expect("a temporary directory must be creatable");
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).expect("creating the fixture repository must work");
        let alias = dir.path().join("alias");
        if !symlink_or_report_untestable(&repo, &alias) {
            return;
        }

        assert_ne!(
            path_key(&repo).expect("the real folder's text keys"),
            path_key(&alias).expect("the alias text keys"),
            "precondition: the two TEXT spellings key differently — only \
             canonicalization collapses the alias (DB-031)"
        );
        assert_eq!(
            canonical_path_key(&repo).expect("the real folder must canonicalize"),
            canonical_path_key(&alias).expect("the symlink resolves to the same folder"),
            "DB-031: a folder and a symlink to it count as ONE project"
        );
        // The same equality through the two halves separately — the
        // resolution is canonicalize's, the keying is total on it:
        assert_eq!(
            path_key(&canonicalize(&repo).expect("the real folder must canonicalize"))
                .expect("the canonical text keys"),
            path_key(&canonicalize(&alias).expect("the symlink resolves to the same folder"))
                .expect("the canonical text keys"),
        );
    }

    // ---- T-648/D-642: the strict path text and the identity pair ------

    #[test]
    fn path_text_returns_valid_utf8_verbatim_and_refuses_non_utf8() {
        // Verbatim: no normalization, no separator rewrite — the stored
        // path spelling is the filesystem's own text.
        assert_eq!(
            path_text(Path::new("/repos/demo/AGENTS.md")).expect("valid UTF-8 text reads"),
            "/repos/demo/AGENTS.md"
        );
        assert_eq!(
            path_text(Path::new("")).expect("the empty path is valid UTF-8 text"),
            ""
        );
        // A large valid input stays verbatim and linear (rule 6).
        let long = format!("/repos/{}", "x".repeat(100_000));
        assert_eq!(
            path_text(Path::new(&long)).expect("a long valid path reads"),
            long
        );
        #[cfg(unix)]
        {
            use std::ffi::OsStr;
            use std::os::unix::ffi::OsStrExt;
            let broken = Path::new(OsStr::from_bytes(b"/tmp/\xff\xfe"));
            let error = path_text(broken).expect_err("non-UTF-8 text must be refused");
            assert_eq!(
                error.path(),
                "/tmp/\u{fffd}\u{fffd}",
                "the refusal carries only the lossy echo for diagnostics"
            );
            assert!(
                error.to_string().contains("not valid UTF-8"),
                "the Display text names the encoding fact: {error}"
            );
            assert!(
                std::error::Error::source(&error).is_none(),
                "a text fact carries no OS source"
            );
            // The lossy echo of a large broken path stays linear in the
            // input (one replacement per invalid byte, no byte dump).
            let mut bytes = b"/tmp/".to_vec();
            bytes.extend(std::iter::repeat_n(0xff_u8, 100_000));
            let large = path_text(Path::new(OsStr::from_bytes(&bytes)))
                .expect_err("the large broken path is refused too");
            assert!(large.path().starts_with("/tmp/"));
            assert_eq!(
                large.path().chars().filter(|ch| *ch == '\u{fffd}').count(),
                100_000
            );
            assert!(large.into_path().len() >= 100_000);
        }
    }

    #[test]
    fn repo_identity_reads_the_text_and_key_from_one_canonical_root() {
        // The stored path stays verbatim; the key is DB-030's platform
        // rule (Linux keeps case, Windows/macOS fold and slash).
        let identity =
            repo_identity(Path::new("/Repo/MyProject")).expect("valid UTF-8 root identity");
        assert_eq!(identity.path(), "/Repo/MyProject");
        let expected_key = if cfg!(any(windows, target_os = "macos")) {
            "/repo/myproject"
        } else {
            "/Repo/MyProject"
        };
        assert_eq!(identity.path_key(), expected_key);
        let (path, key) = identity.into_parts();
        assert_eq!(
            (path.as_str(), key.as_str()),
            ("/Repo/MyProject", expected_key)
        );

        #[cfg(unix)]
        {
            use std::ffi::OsStr;
            use std::os::unix::ffi::OsStrExt;
            let error = repo_identity(Path::new(OsStr::from_bytes(b"/repo/\xff")))
                .expect_err("a non-UTF-8 root has no lossless identity");
            assert_eq!(error.path(), "/repo/\u{fffd}");
        }
    }
}
