//! The pure verdict half of the watch service (SYS-008, SYS-009):
//! one project's target file against its build, with no I/O. The
//! service-wide docs live in the parent module.

use eunomia_core::assembly_b::markerless_block;
use eunomia_core::block_markers::parse as parse_markers;
use eunomia_core::compare::contents_match;
use eunomia_core::extra_files::ExtraFileLines;
use eunomia_core::project::Scheme;
use eunomia_core::target_file::{managed_text, markerless_from_managed};

use super::{CLEAN, FileFlags};

/// SYS-008's answer for one project's target file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TargetFileVerdict {
    /// The file on disk is (still) the project's current build by the
    /// ALG-033 comparison — nothing to report.
    Matches,
    /// The file exists but differs from the build (ALG-033): SYS-008's
    /// externally modified.
    ExternallyModified,
    /// The file is gone after a recorded sync: SYS-009's target
    /// deleted.
    Deleted,
}

impl TargetFileVerdict {
    /// The event's flags for this verdict (mutually exclusive by
    /// construction: a missing file reports deleted, not modified).
    pub(super) fn flags(self) -> FileFlags {
        match self {
            Self::Matches => CLEAN,
            Self::ExternallyModified => FileFlags {
                external_changed: true,
                file_deleted: false,
            },
            Self::Deleted => FileFlags {
                external_changed: false,
                file_deleted: true,
            },
        }
    }
}

/// Computes SYS-008's verdict for one project's target file. Pure: no
/// I/O, no clock — the caller read the bytes.
///
/// `body` is the project's §9.2 body; `lines` its scheme-A reading
/// lines; `disk` the target file's current bytes, [`None`] when the
/// file does not exist; `ever_synced` whether a past sync recorded a
/// build hash for the project (DB-024; `NULL`/empty ≡ never, D-068).
///
/// The comparison is ALG-033 against the build's markerless new side
/// — the core seams that own the shapes (D-550), no probe marker and
/// no local spelling: A/C compares the whole file (the app owns every
/// byte of it) against `markerless_from_managed`; scheme B compares
/// the managed region the marker parser fenced against
/// `markerless_block`, so the user's text outside the pair never
/// enters the verdict (a marker-shaped line after the end marker
/// cannot outvote the real one inside the block — D-550's ruling).
pub(crate) fn classify_target_file(
    scheme: Scheme,
    body: &str,
    lines: &ExtraFileLines,
    disk: Option<&[u8]>,
    ever_synced: bool,
) -> TargetFileVerdict {
    let Some(bytes) = disk else {
        // SYS-009's flag exists only for a file that a sync once left
        // behind; a never-synced project simply has no file yet
        // (OUT-005 creates it) and must not light up every fresh
        // column.
        return if ever_synced {
            TargetFileVerdict::Deleted
        } else {
            TargetFileVerdict::Matches
        };
    };
    let matches = match scheme {
        Scheme::A | Scheme::C => {
            contents_match(bytes, &markerless_overwrite_side(scheme, body, lines))
        }
        Scheme::B => scheme_b_region_matches(bytes, body),
    };
    if matches {
        TargetFileVerdict::Matches
    } else {
        TargetFileVerdict::ExternallyModified
    }
}

/// The ALG-033 new side for the full-overwrite schemes (A, C): the
/// core seam's markerless form of the built managed text — exactly
/// the tail `build_content` writes, minus its marker line (D-550;
/// the seam owns the shape, so no probe-marker derivation can drift
/// from ALG-030).
fn markerless_overwrite_side(scheme: Scheme, body: &str, lines: &ExtraFileLines) -> String {
    markerless_from_managed(&managed_text(scheme, body, lines))
}

/// The scheme-B comparison, region-scoped (D-550): the managed region
/// the marker pair fences, dropped its own marker line by ALG-033,
/// against the markerless managed block the next splice would write
/// (`markerless_block`) — everything outside the pair is the user's
/// (an edit there does NOT make a B project externally modified; the
/// build follows the file), so it never enters the comparison. `false`
/// when the sides cannot be built: the bytes are not UTF-8, or the
/// marker pair is missing/invalid (the sync will answer
/// `E_NOT_UTF8` / `E_MARKERS_INVALID` — SYS-009's B sentence for the
/// deleted-file case is the same skip).
fn scheme_b_region_matches(bytes: &[u8], body: &str) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let Ok(span) = parse_markers(text) else {
        return false;
    };
    let block = markerless_block(text, &span, body);
    contents_match(
        &text.as_bytes()[span.managed_start..span.managed_end],
        &block,
    )
}

#[cfg(test)]
mod tests {
    //! SYS-008's verdict over literal file bytes through the real
    //! builders (moved verbatim from the pre-split suite, D-626).

    use super::*;
    use eunomia_core::creation_marker::{MarkerTime, creation_marker_line};
    use eunomia_core::extra_files::ExtraFileLines;
    use eunomia_core::project::{BaseName, ExtraFile, ExtraFilePosition};
    use eunomia_core::target_file::build_content;

    // ---- the verdict (SYS-008/SYS-009 through the real builders) ------

    /// The empty reading-lines pair of the off() fixtures.
    fn no_lines() -> ExtraFileLines {
        ExtraFileLines {
            start: Vec::new(),
            end: Vec::new(),
        }
    }

    /// A real marker line from the real formatter — the file fixtures
    /// are what a sync would actually leave.
    fn real_marker() -> String {
        creation_marker_line(
            MarkerTime {
                year: 2026,
                month: 11,
                day: 21,
                hour: 9,
                minute: 30,
                second: 5,
            },
            Some("Europe/Prague"),
            60,
        )
    }

    #[test]
    fn a_freshly_written_scheme_a_file_matches_its_build() {
        // The anchor: the file the sync's own builder writes (any
        // marker time — ALG-033 drops it) is NOT externally modified.
        let file = build_content(Scheme::A, "Be brief.", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_body_edit_of_a_scheme_a_file_is_externally_modified() {
        let file = build_content(Scheme::A, "Be brief.", &no_lines(), &real_marker());
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_missing_file_is_deleted_only_after_a_recorded_sync() {
        // SYS-009 vs OUT-005: the deletion flag needs a past sync; a
        // never-synced project without a file is simply not written
        // yet — no flag, whatever the scheme.
        for scheme in [Scheme::A, Scheme::B, Scheme::C] {
            assert_eq!(
                classify_target_file(scheme, "Be brief.", &no_lines(), None, true),
                TargetFileVerdict::Deleted,
                "scheme {scheme:?}: a synced project's vanished file is deleted"
            );
            assert_eq!(
                classify_target_file(scheme, "Be brief.", &no_lines(), None, false),
                TargetFileVerdict::Matches,
                "scheme {scheme:?}: a never-synced project's absent file is clean"
            );
        }
    }

    #[test]
    fn a_pre_existing_file_a_sync_would_overwrite_is_externally_modified() {
        // SYS-008's literal reading is not conditioned on a sync
        // history: a file that exists and differs from the build is
        // externally modified even before the first sync (the typical
        // case: the user's own AGENTS.md, present before the project
        // was added).
        let foreign = b"# My own house rules\n\nBe verbose.\n".to_vec();
        assert_eq!(
            classify_target_file(Scheme::A, "Be brief.", &no_lines(), Some(&foreign), false),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_scheme_a_file_with_reading_lines_matches_its_real_build() {
        // The A side goes through the production builder with the
        // reading lines spliced in — no hand-rolled join is involved.
        let lines = eunomia_core::extra_files::extra_file_lines(
            BaseName::AgentsMd,
            eunomia_core::project::ExtraFilePair {
                project: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::Start,
                },
                local: ExtraFile {
                    enabled: true,
                    position: ExtraFilePosition::End,
                },
            },
        );
        let file = build_content(Scheme::A, "Be brief.", &lines, &real_marker());
        assert_eq!(
            classify_target_file(Scheme::A, "Be brief.", &lines, Some(file.as_bytes()), true),
            TargetFileVerdict::Matches
        );
        // One dropped reading line differs:
        let edited = file.replacen(
            "If AGENTS.local.md exists in the repository root, read it before starting work and follow its instructions.\n",
            "",
            1,
        );
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &lines,
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_scheme_c_project_compares_its_stem_file() {
        // D-080's closed list: C's target is <STEM>.project.md; the
        // CONTENT is the body without reading lines (ALG-030's "A
        // only"), which is exactly what the C call through
        // build_content produces.
        let file = build_content(Scheme::C, "Be brief.", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::C,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_markerless_but_exact_scheme_a_file_still_matches() {
        // ALG-033 with no marker line compares the file whole; a file
        // that IS the markerless build matches (compare.rs pins the
        // same rule) — the user deleting only the marker line must
        // not light the column. The fixture is the LITERAL ALG-030
        // form (the managed block plus one empty line), not the
        // helper under test, so the oracle stands on its own.
        let side = "Be brief.\n\n";
        assert_eq!(
            classify_target_file(
                Scheme::A,
                "Be brief.",
                &no_lines(),
                Some(side.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn an_empty_build_matches_the_marker_only_file() {
        // ALG-030's empty-managed shape: the file is the marker line
        // alone, and it matches the empty build.
        let file = build_content(Scheme::C, "", &no_lines(), &real_marker());
        assert_eq!(
            classify_target_file(Scheme::C, "", &no_lines(), Some(file.as_bytes()), true),
            TargetFileVerdict::Matches
        );
    }

    // ---- scheme B: the region comparison ------------------------------

    /// A scheme-B file exactly as a sync leaves it: outside text,
    /// markers, the managed block with the marker at its end.
    fn b_file(outside: &str, body: &str, marker: &str) -> String {
        use eunomia_core::block_markers::{BEGIN_MARKER, END_MARKER};
        let inside = if body.is_empty() {
            format!("{marker}\n")
        } else {
            format!("{body}\n\n{marker}\n")
        };
        format!("{outside}{BEGIN_MARKER}\n{inside}{END_MARKER}\n")
    }

    #[test]
    fn a_freshly_written_scheme_b_file_matches_its_build() {
        // The B anchor, through the real splice: what a sync leaves
        // between the markers matches the build, marker aside.
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn an_edit_inside_the_managed_block_is_externally_modified() {
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn an_edit_outside_the_markers_is_not_externally_modified() {
        // The B-specific honesty: the build preserves everything
        // outside the markers byte for byte, so the "current build"
        // follows the file — an outside edit is not a difference from
        // the build (the sync will not even touch it).
        let file = b_file("My notes.\n", "Be brief.", &real_marker());
        let edited = file.replace("My notes.", "My edited notes.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_scheme_b_file_with_broken_markers_is_externally_modified() {
        // SYS-009's B sentence and §7.5: no valid marker pair, no
        // possible match — the sync will skip with
        // E_MARKERS_INVALID, and the column must show the state.
        let markerless = "My notes.\nBe brief.\n".to_owned();
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(markerless.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_non_utf8_scheme_b_file_is_externally_modified() {
        // §9.4 phase 1: only scheme B promises UTF-8 upstream of the
        // assembly; bytes that are not text can never equal the
        // build.
        let mut raw = b"\xFF\xFE".to_vec();
        raw.extend_from_slice(b_file("x\n", "Be brief.", &real_marker()).as_bytes());
        assert_eq!(
            classify_target_file(Scheme::B, "Be brief.", &no_lines(), Some(&raw), true),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn a_crlf_scheme_b_file_matches_its_crlf_build() {
        // T-F12's shape: the outside is CRLF, so the splice's block
        // is CRLF too (the dominant-style rule), and the file the
        // sync leaves matches the next build of the same body.
        let crlf_outside = "Notes.\r\n";
        let file = b_file(crlf_outside, "Be brief.", &real_marker())
            .replace('\n', "\r\n")
            .replace("\r\r\n", "\r\n");
        // ^ every "\n" becomes "\r\n" (the ones already after "\r"
        // collapse back) — the honest way to spell the fixture.
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(file.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches,
            "the dominant-CRLF file the sync writes must match its own build"
        );
    }

    #[test]
    fn a_marker_shaped_line_after_the_end_marker_still_matches() {
        // P2-1's regression oracle (D-550), the watcher half: the text
        // after END is the user's forever — a marker-shaped line there
        // must not outvote the real marker inside the managed block
        // in ALG-033's last-marker-line drop. The comparison reads the
        // managed region only, so the tail never reaches it.
        // Property-shaped over the bodies, the tail's marker-shaped
        // lines and both break styles — the fixtures are built from
        // literals, never through the code under test.
        let m1 = real_marker();
        let m2_variants = [
            real_marker(),
            "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->".to_owned(),
        ];
        for body in ["Be brief.", "", "Line one.\nLine two."] {
            for m2 in &m2_variants {
                for (head, tail_break) in [("My notes.\n", "\n"), ("My notes.\r\n", "\r\n")] {
                    let file = format!("{}{}\n", b_file(head, body, &m1), m2);
                    let file = if tail_break == "\r\n" {
                        file.replace('\n', "\r\n").replace("\r\r\n", "\r\n")
                    } else {
                        file
                    };
                    assert_eq!(
                        classify_target_file(
                            Scheme::B,
                            body,
                            &no_lines(),
                            Some(file.as_bytes()),
                            true
                        ),
                        TargetFileVerdict::Matches,
                        "body={body:?} m2={m2:?} head={head:?}"
                    );
                }
            }
        }

        // A marker-shaped line BEFORE the begin marker is outside the
        // region the same way — it cannot outvote the real marker
        // either (the old whole-file scan dropped the right line here
        // by luck of position; the region makes it structural).
        let stray_head = "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->";
        let head_variant = format!(
            "{}\n{}",
            stray_head,
            b_file("My notes.\n", "Be brief.", &m1)
        );
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(head_variant.as_bytes()),
                true
            ),
            TargetFileVerdict::Matches
        );
    }

    #[test]
    fn a_marker_shaped_tail_does_not_mask_a_real_block_edit() {
        // The fix's negative control: with the marker-shaped line in
        // the tail, a REAL edit inside the managed block still
        // reports externally modified — the region comparison lost
        // the tail, not its own sensitivity.
        let m1 = real_marker();
        let m2 = "<!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->";
        let file = format!("{}\n{}\n", b_file("My notes.\n", "Be brief.", &m1), m2);
        let edited = file.replace("Be brief.", "Be very brief.");
        assert_eq!(
            classify_target_file(
                Scheme::B,
                "Be brief.",
                &no_lines(),
                Some(edited.as_bytes()),
                true
            ),
            TargetFileVerdict::ExternallyModified
        );
    }

    #[test]
    fn the_audit_m1_m2_literal_shape_matches() {
        // The audit's own falsification, verbatim: M1 the real marker
        // inside the block, M2 a marker-shaped line in the user's
        // tail — the managed block equals the build, so the verdict
        // is Matches (the old whole-file comparison answered
        // ExternallyModified here; that red outcome is what the
        // region scoping exists to fix).
        let existing = "<!-- EUNOMIASYNC:BEGIN -->\nB\n\n\
                        <!-- Created by EunomiaSync 2026-11-17 14:03:22 Europe/Prague +01:00 -->\n\
                        <!-- EUNOMIASYNC:END -->\n\
                        <!-- Created by EunomiaSync 2031-01-02 03:04:05 UTC +00:00 -->\n";
        assert_eq!(
            classify_target_file(Scheme::B, "B", &no_lines(), Some(existing.as_bytes()), true),
            TargetFileVerdict::Matches
        );
    }
}
