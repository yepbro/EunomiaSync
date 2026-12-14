//! SQLite's sibling-file spellings (T-638, the audit's part-5 P3):
//! the one home for the sidecar suffixes a database file owns —
//! `-journal`, `-wal`, `-shm` — and the arithmetic that appends a
//! suffix to a whole file name. Before this module the pair was
//! spelled twice, `recovery.rs` (the preserve that moves the
//! siblings alongside the damaged file, D-049) and `retention.rs`
//! (the sweep that deletes a copy's siblings with it), each
//! restating the other on purpose; the restatement is retired and
//! the spellings live here once (the source-scan pins in this
//! module's suite hold them to exactly one `const` and one `fn`).
//!
//! The suffix table is SQLite's own vocabulary (spec §5.5 names
//! `-wal`/`-shm`; `-journal` is the rollback-journal sibling of a
//! database not in WAL mode) — a fact about the engine, not about
//! this app, which is why the module carries no policy: who moves,
//! checks or sweeps a sibling stays the caller's decision, and only
//! the spelling and the arithmetic are shared.

use std::path::{Path, PathBuf};

/// The sibling spellings SQLite creates next to a database file
/// (spec §5.5 names `-wal`/`-shm`; `-journal` is the rollback
/// journal's sibling of a database not in WAL mode): the preserve
/// renames them alongside the damaged file (D-049), the retention
/// sweep removes them alongside the copy, and the preserve's
/// free-name probe checks them so a half-completed earlier attempt
/// cannot make a rename collide. Pinned against the literals by
/// this module's suite.
pub(crate) const SIDECAR_SUFFIXES: [&str; 3] = ["-journal", "-wal", "-shm"];

/// `<path><suffix>` — the suffix goes after the WHOLE file name
/// (`db.sqlite3-wal`, never `db-wal.sqlite3`): the exact arithmetic
/// SQLite itself uses for the sibling spellings. Total in the
/// suffix's length over the path's bytes (rule 6).
pub(crate) fn append_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    //! The spelling literals and the arithmetic, plus the cluster's
    //! structural pins — the acceptance's "grep the duplicates"
    //! half: the const and the function each spelled exactly once
    //! in production sources, here.

    use super::*;

    #[test]
    fn the_sidecar_spellings_are_sqlites_own() {
        // The three siblings SQLite itself creates, pinned against
        // the literals (the spec names `-wal`/`-shm`; `-journal` is
        // the rollback journal's). A renamed or added spelling
        // reddens here — and the consumers' suites (the preserve's
        // collision probe, the sweep's sibling removal) redden with
        // it.
        assert_eq!(SIDECAR_SUFFIXES, ["-journal", "-wal", "-shm"]);
    }

    #[test]
    fn the_suffix_goes_after_the_whole_file_name() {
        // SQLite's own arithmetic: `db.sqlite3-wal`, never
        // `db-wal.sqlite3` — for a plain name, a dotted name and a
        // directory-qualified one alike.
        assert_eq!(
            append_suffix(Path::new("db.sqlite3"), "-wal"),
            PathBuf::from("db.sqlite3-wal")
        );
        assert_eq!(
            append_suffix(Path::new("db"), "-journal"),
            PathBuf::from("db-journal")
        );
        assert_eq!(
            append_suffix(Path::new("/data/db/eunomia.sqlite3"), "-shm"),
            PathBuf::from("/data/db/eunomia.sqlite3-shm")
        );
    }

    #[test]
    fn the_sidecar_vocabulary_is_spelled_once_in_production_sources() {
        // The cluster's pin: `const SIDECAR_SUFFIXES` and
        // `fn append_suffix` each appear exactly once in production
        // sources — this module, counted per file so a same-file
        // duplicate reddens too. A reintroduced duplicate (the drift
        // class the audit found: recovery and retention each
        // restating the other) reddens the map. The needles are
        // built from parts (the shared helper) so this pin's own
        // literals do not count this module — the count the map
        // asserts is the production spelling's alone, so a RENAME or
        // a deletion here reddens it as well. Scanned with comments
        // stripped over every workspace source; the `*_tests.rs`
        // files are the house exemption (their fixture comments and
        // helpers are not production spellings).
        let files = crate::config_tests::workspace_rust_sources();
        assert!(
            !files.is_empty(),
            "the source walker must find the workspace sources"
        );
        let const_needle = crate::config_tests::joined_needle(&["const SIDECAR", "_SUFFIXES"]);
        let fn_needle = crate::config_tests::joined_needle(&["fn append", "_suffix"]);
        let mut const_hits = std::collections::BTreeMap::new();
        let mut fn_hits = std::collections::BTreeMap::new();
        for file in &files {
            let name = file
                .file_name()
                .and_then(|name| name.to_str())
                .expect("file names must be UTF-8");
            if name.ends_with("_tests.rs") {
                continue;
            }
            let text =
                std::fs::read_to_string(file).expect("a listed source file must be readable");
            let stripped = crate::config_tests::strip_comments(&text);
            let consts = stripped.matches(const_needle.as_str()).count();
            if consts > 0 {
                const_hits.insert(name.to_owned(), consts);
            }
            let fns = stripped.matches(fn_needle.as_str()).count();
            if fns > 0 {
                fn_hits.insert(name.to_owned(), fns);
            }
        }
        assert_eq!(
            const_hits,
            std::collections::BTreeMap::from([("sidecar.rs".to_owned(), 1)]),
            "the sidecar suffix table is spelled exactly once, in sidecar.rs"
        );
        assert_eq!(
            fn_hits,
            std::collections::BTreeMap::from([("sidecar.rs".to_owned(), 1)]),
            "the append-suffix arithmetic is spelled exactly once, in sidecar.rs"
        );
    }
}
