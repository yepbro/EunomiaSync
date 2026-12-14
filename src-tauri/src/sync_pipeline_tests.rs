//! Integration tests of the sync pipeline on temporary Git repositories
//! in all three schemes (task T-126; spec §15.1's Integration row —
//! "the sync pipeline on temporary Git repositories in all schemes";
//! the §15.4 mapping of DoD 7, 13–15 and 17; OUT-005, OUT-011, OUT-012,
//! OUT-014, OUT-015 — widened by task T-127 with §15.2's failure rows
//! T-F1 and T-F10: DoD 11/12's backup refusal and DoD 16's copy limit,
//! OUT-006/OUT-019 and BKP-003/005/006/009 — and by task T-128 with
//! §15.2's write-path rows T-F5…T-F8: the read-only skip (OUT-007/008,
//! D-094), the symlinked target (D-092), the vanished project folder
//! and the locked file (§9.4 phase 3 step 3, §10's
//! `E_WRITE_FAILED`/`E_FILE_LOCKED`).
//!
//! Every test drives the REAL pipeline — [`crate::commands::sync_run`]
//! over the production seams through the five §9.4 phases, a real
//! SQLite database in a temporary data root, real `.git` repositories
//! from [`TempRepos`], and the real `state://file-changed` watch
//! service live — and judges what the spec makes observable: the
//! target files on disk, the `backups/` tree, the run summary and the
//! projects' `last_synced_*` cells. The exceptions are the tests whose
//! subject is exactly a seam's own half: the abort characterization
//! test drives [`crate::sync::run::sync_run_with`] directly because its
//! subject (the abort clock's answer, D-197) is exactly the half the
//! production seams spell as the real clock, and the T-F1 failure row
//! injects its refusing copy through the command's own `backup` seam
//! (the app layer's honest injector — sync_phase2's docs) while
//! everything else stays production. T-128's two refusals follow the
//! same injector: T-F7's write seam deletes the project folder and
//! then calls the production write — the refusal the run answers with
//! is the OS's own ENOENT, not a synthetic error — and T-F8's answers
//! the typed `E_FILE_LOCKED` endgame the exhausted §9.5 ladder
//! produces, the ladder itself staying eunomia-fs's pin (D-099).
//!
//! # The oracles are the spec's literals
//!
//! No expectation here is rebuilt through the builders under test
//! (`eunomia_core::target_file`, `assembly_b`, `marker_clock`, `hash`):
//! the expected bytes are spelled out in this file from ALG-020…022,
//! ALG-030…032 and decisions D-19, D-21, D-22 and D-23, so a builder
//! that drifts from the spec turns a test red instead of carrying its
//! own oracle along (Project Rule 4).
//!
//! # What pins what
//!
//! | test | spec clauses |
//! | ---- | ------------- |
//! | `a_first_sync_creates_the_missing_target_in_schemes_a_and_c_and_never_in_scheme_b` | OUT-005, §7.5 "Scheme B", D-20, T-F4, §9.4 phase 4 step 3, OUT-020 |
//! | `a_sync_fully_replaces_an_existing_a_or_c_file_and_keeps_a_copy_of_the_old_bytes` | OUT-005/015 acceptance, ALG-030 "(A only)", §7.5 "Scheme A" |
//! | `a_scheme_b_file_without_exactly_one_marker_pair_is_left_untouched_and_the_run_continues` | §7.5 "Scheme B", T-F4, OUT-006 |
//! | `a_scheme_b_file_with_bom_and_crlf_keeps_everything_outside_the_markers_byte_for_byte` | T-F12, D-22, ALG-031, D-24 |
//! | `the_file_order_is_the_library_order_not_the_creation_order_in_every_scheme` | DoD 5, OUT-001…004, ALG-020…022, LIB-035 |
//! | `the_creation_marker_matches_the_spec_template_and_closes_every_managed_block_with_one_run_timestamp` | DoD 13, DoD 14, ALG-030…032, D-23, OUT-016…018 |
//! | `scheme_a_builds_the_full_file_with_the_extra_file_lines_in_their_positions` | DoD 13, ALG-030, §7.5 "Scheme A", D-01, D-065 |
//! | `an_external_edit_is_overwritten_by_the_next_sync_and_backed_up_in_every_scheme` | OUT-015, T-F13, OUT-014 |
//! | `a_watch_event_flips_the_externally_modified_state_and_never_writes_a_file_in_any_scheme` | OUT-014, §5.7, SYS-008, T-F13 |
//! | `a_target_deleted_outside_the_app_is_recreated_in_schemes_a_and_c_while_scheme_b_skips` | SYS-009, OUT-005, §7.5 "Scheme B", OUT-020 |
//! | `library_operations_change_no_file_until_the_next_sync` | OUT-011, OUT-012, DoD 7, MAIN-011, OUT-010, ALG-020, D-11 |
//! | `a_second_sync_with_no_changes_leaves_every_file_untouched_and_makes_no_backup` | T-F9, D-24, §9.4 phase 4 step 1, OUT-020 |
//! | `last_sync_times_follow_only_the_written_and_unchanged_statuses` | DoD 17, OUT-020, DB-024, MAIN-024, MAIN-027 |
//! | `an_aborted_run_stamps_the_abort_clock_and_never_moves_the_last_success` | §9.4 phase 4 step 4 (MAIN-027), OUT-020, D-131, D-185, D-197 |
//! | `a_backup_failure_of_the_second_of_three_files_changes_no_file_sweeps_the_created_copies_and_aborts_the_run` | T-F1, §15.4 DoD 11/12, OUT-006, OUT-019, BKP-005/009, §9.4 phase 2 step 2, §10 `E_BACKUP_FAILED`, OUT-020, MAIN-027 |
//! | `a_backup_limit_of_three_keeps_exactly_the_last_three_copies_after_five_syncs_with_changes` | T-F10, §15.4 DoD 16, BKP-003/006, §6.4, §6.5 `backup.retention`, §9.4 phase 4 step 2 |
//! | `a_read_only_target_is_skipped_with_e_no_write_access_while_the_run_continues` | T-F5, OUT-007/008, D-094, §10 `E_NO_WRITE_ACCESS`, §9.4 phase 2, OUT-020, MAIN-027 |
//! | `a_symlinked_claude_md_target_writes_the_real_file_and_the_link_survives` | T-F6, §9.4 phase 1 step 2 (D-092), ALG-020…022, BKP-001, OUT-020 |
//! | `a_project_folder_deleted_between_preflight_and_the_write_fails_only_that_project` | T-F7, §9.4 phase 3 step 3, §10 `E_WRITE_FAILED` (the D-099 fold), OUT-020 |
//! | `a_locked_target_fails_its_project_with_e_file_locked_and_the_backup_stays` | T-F8, §9.4 phase 3 step 3, §10 `E_FILE_LOCKED`, §9.5 step 4 (D-099's ladder, pinned in `eunomia-fs`), OUT-020 |
//! | `a_typical_sync_fires_the_commit_hook_only_for_hash_stamp_commits` | DB-022 scoped trigger (T-637/D-625): of a sync's commits only the hash-stamp commits touch a build input; the explicit after-sync pass still records the clean verdicts |
//!
//! # The "no file observer" clause
//!
//! The card lists "no file observer in the code" among the things to
//! pin. That is spec v1.0's OUT-014 ("no file watcher … There is no
//! watcher code and no conflict dialogs"); spec v1.1 (commit `16a0597`)
//! replaced it with the display-only watcher of §5.7, and the landed
//! service (`file_watch.rs`, T-102) is that watcher. So the pin here is
//! the clause the spec assigns today — "a watch event never writes a
//! file", per scheme, with the real service live — not the absence of
//! the service (DECISIONS.md D-183). The clause's other half — the
//! state is DISPLAYED, with no merge and no dialog (MAIN-028) — is UI
//! and belongs to the manual smoke checklist, not to this suite.
//!
//! # Boundaries
//!
//! The library commands of §7.10 are not landed yet, so the library
//! operations of one test go through the store writers those commands
//! will call over the same `Db::run` executor — the posture of the
//! phase-0 suite's mid-run-edit test. The run itself is always the real
//! command (the write seam is substituted by three tests — the
//! E_WRITE_FAILED example of OUT-020, T-F7's vanishing-folder fixture,
//! T-F8's typed lock refusal — the backup copy seam by T-F1's, and the
//! abort clock by the abort characterization's, all §15.1
//! fault-injection rows). The harness owns its copies of the mock-app
//! shape because every sibling suite's helpers are private to it; the
//! error mappers are the consolidated seams (D-162, D-171), never a
//! new spelling.
//!
//! Watch waits are condition polls and the event assertion is a set —
//! never an absolute pass-count slot, and never a count DELTA either:
//! the pipeline writes each target as a temp file plus rename, the
//! debouncer keeps per-target queues, and no bound over pass
//! completions proves every write window has closed. The deletion
//! test's create-batch flush is therefore observed as QUIESCENCE — a
//! full [`crate::ipc_tests::converge_startup_watch`] drain (the D-181
//! round) after the run, whose quiet window means no pass ran at all.
//! A fixture file written before the service spawns can still be
//! delivered after the stream starts (FSEvents on macOS) as one extra,
//! silent partial pass; such a pass is verdict-neutral here, so no
//! assertion can observe it (DECISIONS.md D-183), and the drain rounds
//! absorb it. The settled verdict-quiets observe a pass completion (an
//! awaited probe's ack, the T-326 method, D-227), not a clock.
//!
//! Two more boundaries are stated rather than implied. The creation
//! marker's zone NAME is checked for shape only (an IANA-looking token,
//! or D-23's `UTC±HH:MM` fallback); that it names the system zone is
//! `marker_clock`'s own suite's pin. And a world's teardown is
//! best-effort: the watch service task owns an `AppHandle`, so the
//! managed `Db` outlives the world, and a temp root with a file still
//! open can survive the drop (`TempDir` ignores a failed removal) — the
//! sibling suites share this shape.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::Receiver;
use std::time::{Duration, Instant, SystemTime};

use jiff::Timestamp;
use tauri::Manager;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
use tauri_specta::Event;

use eunomia_fs::atomic::{
    AtomicWriteError, FileLockedFailure, WriteFailed, WriteStep, WrittenFile,
};
use eunomia_fs::backup::{BackupError, BackupOutcome, BackupTarget};
use eunomia_fs::temp_repos::{RepoRoot, TempRepos};
use eunomia_store::backup_records::{BackupRecord, BackupRecordStatus, list_for_project};
use eunomia_store::library::{
    ItemScope, ItemUpdate, NewAssignment, NewLibraryItem, NewVariant, VariantUpdate, assign,
    create_item, create_variant, hide_item, list_items, move_item, unassign, update_item,
    update_variant,
};
use eunomia_store::projects::{AddedVia, NewProject, Project};
use eunomia_store::settings::{BaseName, ExtraFile, Position, Scheme, SettingKey, SettingValue};
use eunomia_store::sync_runs::{SyncRun, last_attempt, last_success_finished_at, list_projects};

use crate::app_support::projects_store_to_app_error;
use crate::data_dirs;
use crate::db::{
    Db, backup_records_to_app_error, sqlite_error_to_app_error, sync_runs_app_error_for_tests,
};
use crate::dirty_recalc::library_seed_error_for_tests;
use crate::errors::{AppError, ErrorCode};
use crate::file_watch::{self, FileChangedEvent, FileWatchState, ProjectFileChange};
use crate::ipc_tests::converge_startup_watch;
use crate::sync::run::{SyncRunOutcome, SyncRunSeams, SyncRunSummary};
use crate::sync::state::CancelToken;

// ---- the spec's literals ---------------------------------------------------

/// The scheme-B marker lines, byte for byte as D-19 fixes them. Spelled
/// here rather than imported: the fixtures are files a USER pasted, so
/// a drifted production constant must fail these tests, not follow
/// them.
const BEGIN_MARKER: &str = "<!-- EUNOMIASYNC:BEGIN -->";
const END_MARKER: &str = "<!-- EUNOMIASYNC:END -->";

/// ALG-032's fixed frame: `<!-- Created by EunomiaSync … -->`.
const MARKER_PREFIX: &str = "<!-- Created by EunomiaSync ";
const MARKER_SUFFIX: &str = " -->";

/// How far the creation marker's instant may sit outside the window a
/// test observed around its run. The marker is second-granular and
/// names its offset in whole minutes — the clock truncates the zone
/// offset toward zero (`marker_clock.rs`), so an offset that carries
/// seconds (a historical LMT rule) can move the reconstructed instant
/// by less than a minute, never more. One minute covers that and
/// nothing else: a frozen stamp, a wrong field unit, or a clock shifted
/// by more than a minute lands outside.
const MARKER_SLACK_SECONDS: i64 = 60;

/// The test debounce: the production 300 ms of SYS-007 is pinned by the
/// watch service's own suite; a short window keeps this suite quick.
const DEBOUNCE: Duration = Duration::from_millis(40);

/// The label of the repository group inside the `TempRepos` base.
const REPOS_LABEL: &str = "eunomia-t126";

/// The §9.2 body the standard library builds for a project assigned to
/// every one of its assigned instructions — ALG-020…022 spelled by
/// hand:
///
/// ```text
/// Preamble text.   <- the instruction before the first heading (ALG-021)
///
/// ## Wild          <- its section holds an assigned instruction (ALG-020)
///
/// Zebra text.
///
/// ### Tame
///
/// Yak text.
/// ```
///
/// `## Silent` is absent — nothing assigned to the project lives in its
/// section (ALG-020) — and no instruction NAME is in the file
/// (ALG-022).
const BODY: &str = "Preamble text.\n\n## Wild\n\nZebra text.\n\n### Tame\n\nYak text.";

/// The old managed block of a fenced scheme-B fixture.
const B_OLD_BLOCK: &str = "Old block line.\n";

/// A scheme-B target's bytes up to the begin marker: a line of the
/// user's own, then the D-19 begin marker on its line.
fn b_head() -> String {
    format!("# Notes for the team\n{BEGIN_MARKER}\n")
}

/// A scheme-B target's bytes from the end marker on: the D-19 end
/// marker, then a line of the user's own.
fn b_tail() -> String {
    format!("{END_MARKER}\n\nThanks for reading.\n")
}

/// A scheme-B target a user fenced by hand: the D-19 markers around
/// `block`, with text of their own before and after.
fn b_file(block: &str) -> String {
    format!("{}{block}{}", b_head(), b_tail())
}

/// The D-21 reading line with `<file>` bound.
fn reading_line(stem: &str, suffix: &str) -> String {
    format!(
        "If {stem}{suffix} exists in the repository root, read it before starting work and follow its instructions."
    )
}

/// §9.4 phase 1 step 2's target name: `<root>/<base_name>` for schemes
/// A and B, `<root>/<STEM>.project.md` for scheme C.
fn target_name(scheme: Scheme, base_name: BaseName) -> &'static str {
    match (scheme, base_name) {
        (Scheme::A | Scheme::B, _) => base_name.as_str(),
        (Scheme::C, BaseName::AgentsMd) => "AGENTS.project.md",
        (Scheme::C, BaseName::ClaudeMd) => "CLAUDE.project.md",
    }
}

// ---- oracles over what a run left on disk ----------------------------------

/// Splits ALG-030's form into `(managed, marker)` — the managed block
/// and the marker line that closes it — asserting the layout's own
/// facts: exactly one line break at the end, the marker on the last
/// line, exactly one empty line between. `line_break` is the text's
/// terminator: LF (D-22) or the CRLF a scheme-B file converts its block
/// to (ALG-031).
fn split_closing_marker(text: &str, line_break: &str, what: &str) -> (String, String) {
    let body = text
        .strip_suffix(line_break)
        .unwrap_or_else(|| panic!("{what}: must end with one line break, got {text:?}"));
    assert!(
        !body.ends_with(line_break),
        "{what}: exactly one line break at the end, got {text:?}"
    );
    let (before, marker) = body.rsplit_once(line_break).unwrap_or_else(|| {
        panic!("{what}: the marker line must follow the managed block, got {text:?}")
    });
    let managed = before.strip_suffix(line_break).unwrap_or_else(|| {
        panic!(
            "{what}: exactly one empty line between the managed block and the marker, got {text:?}"
        )
    });
    (managed.to_owned(), marker.to_owned())
}

/// The lengths of `text`'s digit-only groups; empty when any group is
/// empty or holds a non-digit (a malformed field never matches).
fn digit_groups(text: &str, separator: char) -> Vec<usize> {
    let groups: Vec<&str> = text.split(separator).collect();
    if groups
        .iter()
        .any(|group| group.is_empty() || !group.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return Vec::new();
    }
    groups.iter().map(|group| group.len()).collect()
}

/// The instant named by one creation-marker line, after checking the
/// line against the ALG-032 template field by field:
/// `<!-- Created by EunomiaSync YYYY-MM-DD HH:MM:SS <IANA name> <offset> -->`.
///
/// The zone field must be either an IANA-looking token or D-23's
/// `UTC±HH:MM` fallback ("Without an IANA name: `UTC+01:00`") — its
/// SHAPE: that the name is the system zone's is `marker_clock`'s own
/// suite's pin, not this validator's. The instant is rebuilt from the
/// line's own date, time and offset, so the result is the moment the
/// line claims — whatever the machine's zone is.
fn marker_instant(marker: &str) -> Timestamp {
    let between = marker
        .strip_prefix(MARKER_PREFIX)
        .and_then(|rest| rest.strip_suffix(MARKER_SUFFIX))
        .unwrap_or_else(|| {
            panic!("ALG-032's frame, expected `<!-- Created by EunomiaSync … -->`, got {marker:?}")
        });
    let fields: Vec<&str> = between.split(' ').collect();
    assert_eq!(
        fields.len(),
        4,
        "ALG-032's four fields — date, time, zone, offset — got {marker:?}"
    );
    let [date, time, zone, offset] = [fields[0], fields[1], fields[2], fields[3]];
    assert_eq!(
        digit_groups(date, '-'),
        [4, 2, 2],
        "ALG-032's `YYYY-MM-DD`, got {marker:?}"
    );
    assert_eq!(
        digit_groups(time, ':'),
        [2, 2, 2],
        "ALG-032's `HH:MM:SS`, got {marker:?}"
    );
    let offset_body = offset
        .strip_prefix(['+', '-'])
        .unwrap_or_else(|| panic!("ALG-032's signed offset, got {marker:?}"));
    assert_eq!(
        digit_groups(offset_body, ':'),
        [2, 2],
        "ALG-032's `±HH:MM`, got {marker:?}"
    );
    let is_iana_name = !zone.is_empty()
        && zone.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '/' | '+')
        });
    assert!(
        is_iana_name || zone == format!("UTC{offset}"),
        "ALG-032's zone — an IANA name, or D-23's `UTC±HH:MM` fallback — got {marker:?}"
    );
    Timestamp::from_str(&format!("{date}T{time}{offset}")).unwrap_or_else(|error| {
        panic!("ALG-032's fields must name a real instant, got {marker:?}: {error}")
    })
}

/// A whole scheme-A/C target as the run left it, split into its managed
/// block and the marker line closing it.
fn split_whole_file(bytes: &[u8], what: &str) -> (String, String) {
    split_closing_marker(&text_of(bytes, what), "\n", what)
}

/// A scheme-B target as the run left it: everything outside the marker
/// pair must still be `head` and `tail` byte for byte (§7.5, D-22), and
/// the block between them must be ALG-031's form of `block` — the
/// marker line closing that block is the answer.
fn assert_b_splice(
    actual: &[u8],
    head: &str,
    tail: &str,
    block: &str,
    line_break: &str,
    what: &str,
) -> String {
    let rest = actual
        .strip_prefix(head.as_bytes())
        .unwrap_or_else(|| panic!("{what}: the bytes before the begin marker changed"));
    let middle = rest
        .strip_suffix(tail.as_bytes())
        .unwrap_or_else(|| panic!("{what}: the bytes from the end marker on changed"));
    let (managed, marker) = split_closing_marker(&text_of(middle, what), line_break, what);
    assert_eq!(
        managed, block,
        "{what}: the managed block between the marker lines"
    );
    marker
}

/// ALG-032: the marker's time is the run's own — the instant it names
/// lies inside the window observed around the run.
fn assert_marker_within_run(marker: &str, before: Timestamp, after: Timestamp) {
    let instant = marker_instant(marker);
    assert!(
        (before.as_second() - MARKER_SLACK_SECONDS..=after.as_second() + MARKER_SLACK_SECONDS)
            .contains(&instant.as_second()),
        "ALG-032: the marker names the run's own time, got {marker:?} for a run between {before} and {after}"
    );
}

/// OUT-020: a `written` project's stamp is this run's — a DB-002 UTC
/// instant (24 characters, millisecond precision) inside the run's own
/// window. Phase 3 stamps the write instant and phase 4's
/// `finished_at` is a later one, so equality is not the contract.
fn assert_stamped_in_run(stamp: Option<&str>, summary: &SyncRunSummary, what: &str) {
    let Some(stamp) = stamp else {
        panic!("{what}: the project was never stamped");
    };
    assert_eq!(
        stamp.len(),
        24,
        "{what}: DB-002's `YYYY-MM-DDTHH:MM:SS.sssZ`, got {stamp:?}"
    );
    Timestamp::from_str(stamp)
        .unwrap_or_else(|error| panic!("{what}: DB-002's shape, got {stamp:?}: {error}"));
    let finished = summary
        .finished_at
        .as_deref()
        .expect("phase 4 stamped the run's end");
    assert!(
        summary.started_at.as_str() <= stamp && stamp <= finished,
        "{what}: stamped inside its own run, got {stamp} for a run between {} and {finished}",
        summary.started_at
    );
}

// ---- the harness -----------------------------------------------------------

/// One project's write settings as §6.5 stores them for a project.
#[derive(Debug, Clone, Copy)]
struct WriteSettings {
    scheme: Scheme,
    base_name: BaseName,
    extra_local: ExtraFile,
    extra_project: ExtraFile,
}

impl WriteSettings {
    /// Both extra-file options off.
    fn plain(scheme: Scheme, base_name: BaseName) -> Self {
        Self {
            scheme,
            base_name,
            extra_local: ExtraFile {
                enabled: false,
                position: Position::End,
            },
            extra_project: ExtraFile {
                enabled: false,
                position: Position::End,
            },
        }
    }

    /// Both extra-file options on, each at its own position. The
    /// arguments follow the production signature's order —
    /// project-then-local — so a call site reads like the spec's
    /// bullets (D-152's swapped-arguments trap).
    fn with_reading_lines(
        scheme: Scheme,
        base_name: BaseName,
        extra_project: Position,
        extra_local: Position,
    ) -> Self {
        Self {
            scheme,
            base_name,
            extra_local: ExtraFile {
                enabled: true,
                position: extra_local,
            },
            extra_project: ExtraFile {
                enabled: true,
                position: extra_project,
            },
        }
    }
}

/// A project row seeded over a real repository.
struct SeededProject {
    id: String,
    root: PathBuf,
    target: PathBuf,
}

/// The ids of the standard library's items the operation tests address.
struct Library {
    xray_variant: String,
    zebra: String,
    yak: String,
    silent: String,
    mute: String,
    mute_variant: String,
}

/// One world: a mock app in the state `setup` produces (the
/// `sync_watch_app` shape of `ipc_tests.rs`), a temp data root, real
/// repositories, and the projects seeded over them in `sort_order`.
struct World {
    /// The mock app. Declared first so it drops before the temp roots;
    /// the live watch service task owns an `AppHandle` and the managed
    /// `Db`, so [`World`]'s `Drop` stops the service first (T-342's
    /// teardown seam) — without it the task outlives the world, and on
    /// Windows a temp root with a file still open survives its own drop
    /// (there the open handle blocks the removal; on Unix unlinking an
    /// open file succeeds, so only the Windows legs would notice).
    app: tauri::App<MockRuntime>,
    /// The watch command bus, held until [`go_live`] hands it to the
    /// service — a receiver nobody consumes is the D-137 hang shape.
    bus: Option<tauri::async_runtime::Receiver<file_watch::Command>>,
    /// How often the managed `Db`'s commit hook fired since the
    /// world was built (T-637/D-625): `build` installs a counting
    /// hook before managing the `Db` — the seam `lib.rs`'s session
    /// tail arms with the dirty service's trigger in production —
    /// so a test can pin exactly which of a sync's commits
    /// schedule a dirty recalculation. The dirty service itself is
    /// never spawned here (its bus receiver is dropped in
    /// `build`), so the count is the deterministic oracle the
    /// debounced pass counter cannot be under the pipeline's
    /// timing.
    hook_fires: Arc<AtomicUsize>,
    data_root: tempfile::TempDir,
    /// Underscore-named: holding the fixture IS the effect — it removes
    /// the repositories with the world — nothing reads it back.
    _repos: TempRepos,
    projects: Vec<SeededProject>,
}

impl Drop for World {
    fn drop(&mut self) {
        // T-342: a live service task holds an `AppHandle` and the `Db`,
        // so stopping it (and awaiting its return) is what lets the
        // temp roots go with the world. A world that never went live
        // still owns the bus's receiver (`bus` is `Some`), where a
        // stop would wait for a consumer that does not exist — hence
        // the guard.
        if self.bus.is_none() {
            tauri::async_runtime::block_on(self.app.state::<FileWatchState>().shutdown());
        }
    }
}

impl World {
    fn project(&self, index: usize) -> &SeededProject {
        &self.projects[index]
    }

    fn data_root(&self) -> &Path {
        self.data_root.path()
    }
}

/// A project's `last_synced_*` cells, OUT-020's observable.
type Stamps = (Option<String>, Option<String>);

/// The watch service's verdicts by project id: `(external_changed,
/// file_deleted)`; an unobserved project is the clean baseline.
type Verdicts = BTreeMap<String, (bool, bool)>;

fn database_of(world: &World) -> Db {
    world.app.state::<Db>().inner().clone()
}

/// Builds the world and seeds one project per entry of `specs`, in
/// order (`sort_order` follows it). Not live yet: the caller seeds its
/// fixture files, then calls [`go_live`].
fn build(specs: &[WriteSettings]) -> World {
    let data_root = tempfile::tempdir().expect("failed to create a temp directory");
    data_dirs::ensure_data_layout(data_root.path())
        .expect("creating the data-directory layout in a temp directory must work");
    let mut database =
        Db::open(data_root.path()).expect("opening a fresh database in a temp directory must work");
    // The counting commit hook (T-637/D-625): installed here, before
    // `manage`, exactly where production's session tail installs the
    // dirty service's trigger — the field is per-`Db`-value, so a
    // later clone could not retrofit it onto the managed state.
    let hook_fires = Arc::new(AtomicUsize::new(0));
    {
        let counter = Arc::clone(&hook_fires);
        database.set_commit_hook(Arc::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
        }));
    }
    let app = mock_builder()
        .build(mock_context(noop_assets()))
        .expect("failed to build mock app");
    app.manage(database);
    app.manage(data_dirs::DataRoot(data_root.path().to_path_buf()));
    app.manage(crate::sync::running::SyncRunning::new());
    app.manage(crate::sync::state::SyncCancelSlot::new());
    // The write-in-flight gate phase 3's per-project guard reads
    // (T-123/D-219 — the state `setup` manages beside the slot).
    app.manage(crate::sync::state::SyncWriteGate::new());
    app.manage(crate::availability::AvailabilityState::new());
    app.manage(crate::dirty_recalc::DirtyState::new().0);
    let (watch_state, bus) = FileWatchState::new();
    app.manage(watch_state);
    tauri_specta::Builder::<MockRuntime>::new()
        .events(tauri_specta::collect_events![
            crate::availability::ProjectAvailabilityEvent,
            crate::sync::progress::SyncProgressEvent,
            crate::dirty_recalc::DirtyEvent,
            FileChangedEvent,
        ])
        .mount_events(&app);
    let repos =
        TempRepos::create(specs.len(), REPOS_LABEL).expect("the repository fixture must create");
    let projects = specs
        .iter()
        .zip(repos.roots())
        .enumerate()
        .map(|(index, (spec, root))| seed_project(&app, index, *spec, root))
        .collect();
    World {
        app,
        bus: Some(bus),
        hook_fires,
        data_root,
        _repos: repos,
        projects,
    }
}

/// Registers the project over its repository with the canonical path —
/// the DB-030 spelling the target resolution contracts on (and, on
/// macOS, the `/private/var` one: the fixture canonicalizes, never the
/// raw temp spelling — D-160).
fn seed_project(
    app: &tauri::App<MockRuntime>,
    index: usize,
    spec: WriteSettings,
    root: &RepoRoot,
) -> SeededProject {
    let database = app.state::<Db>().inner().clone();
    let path = root.path.to_string_lossy().into_owned();
    let path_key = root.path_key.clone();
    let name = format!("Project {}", index + 1);
    let label = format!("P{}", index + 1);
    let id = tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::create(
            tx,
            &NewProject {
                path: &path,
                path_key: &path_key,
                name: &name,
                label: &label,
                color: "blue",
                description: "",
                added_via: AddedVia::Manual,
                scheme: spec.scheme,
                base_name: spec.base_name,
                extra_local: spec.extra_local,
                extra_project: spec.extra_project,
            },
        )
        .map(|project| project.id)
        .map_err(projects_store_to_app_error)
    }))
    .expect("seeding a project through the repository must work");
    SeededProject {
        id,
        root: root.path.clone(),
        target: root.path.join(target_name(spec.scheme, spec.base_name)),
    }
}

/// Seeds the standard library in one transaction and assigns Xray,
/// Zebra and Yak to every project: each project's built body is then
/// [`BODY`]. Creation order is the library order:
/// Xray, `## Wild`, Zebra, `### Tame`, Yak, `## Silent`, Mute — Mute
/// (inside `## Silent`) is left unassigned for the operation tests.
fn seed_standard_library(world: &World) -> Library {
    let database = database_of(world);
    let project_ids: Vec<String> = world
        .projects
        .iter()
        .map(|project| project.id.clone())
        .collect();
    tauri::async_runtime::block_on(database.run(move |tx| {
        let (xray, xray_variant) = instruction(tx, "Xray preamble", "Preamble text.")?;
        heading(tx, "Wild", 2)?;
        let (zebra, zebra_variant) = instruction(tx, "Zebra", "Zebra text.")?;
        heading(tx, "Tame", 3)?;
        let (yak, yak_variant) = instruction(tx, "Yak", "Yak text.")?;
        let silent = heading(tx, "Silent", 2)?;
        let (mute, mute_variant) = instruction(tx, "Mute", "Mute text.")?;
        for project_id in &project_ids {
            for (instruction_id, variant_id) in [
                (&xray, &xray_variant),
                (&zebra, &zebra_variant),
                (&yak, &yak_variant),
            ] {
                assign(
                    tx,
                    &NewAssignment {
                        project_id,
                        instruction_id,
                        variant_id,
                    },
                )
                .map_err(library_seed_error_for_tests)?;
            }
        }
        Ok(Library {
            xray_variant,
            zebra,
            yak,
            silent,
            mute,
            mute_variant,
        })
    }))
    .expect("seeding the standard library must work")
}

/// One active instruction with its main variant, created at the end of
/// the library: `(item id, variant id)`.
fn instruction(
    tx: &rusqlite::Transaction<'_>,
    title: &str,
    content: &str,
) -> Result<(String, String), AppError> {
    let item = create_item(tx, &NewLibraryItem::Instruction { title })
        .map_err(library_seed_error_for_tests)?;
    let variant = create_variant(
        tx,
        &NewVariant {
            instruction_id: &item.id,
            name: "Main",
            content,
            is_main: true,
        },
    )
    .map_err(library_seed_error_for_tests)?;
    Ok((item.id, variant.id))
}

/// One section heading created at the end of the library.
fn heading(tx: &rusqlite::Transaction<'_>, title: &str, level: u8) -> Result<String, AppError> {
    create_item(tx, &NewLibraryItem::Heading { title, level })
        .map(|item| item.id)
        .map_err(library_seed_error_for_tests)
}

/// Starts the real watch service behind the world and waits for its
/// startup pass. The service must be live BEFORE the first sync: a run
/// awaits the after-sync refresh's ack, and that await carries no
/// budget (the D-137 hang note). Returns the `state://file-changed`
/// wire every emitted payload lands on.
fn go_live(world: &mut World) -> Receiver<FileChangedEvent> {
    let bus = world.bus.take().expect("a world goes live exactly once");
    file_watch::spawn_service(world.app.handle().clone(), bus, DEBOUNCE)
        .expect("the watcher must start");
    let (sender, events) = std::sync::mpsc::channel();
    FileChangedEvent::listen(&world.app, move |event| {
        let _ = sender.send(event.payload);
    });
    let passes = world.app.state::<FileWatchState>();
    wait_until("the watch service's startup pass", || {
        passes.pass_count() >= 1
    });
    events
}

/// The standard world, live: one project per scheme in `sort_order`
/// (`a`, `b`, `c` are their base names, so both stems run through the
/// suite), the standard library assigned to all three, and — when
/// `b_block` is `Some` — a scheme-B target the user fenced by hand
/// around that old block; `None` leaves the scheme-B target missing.
fn three_scheme_world(
    a: BaseName,
    b: BaseName,
    c: BaseName,
    b_block: Option<&str>,
) -> (World, Library, Receiver<FileChangedEvent>) {
    let mut world = build(&[
        WriteSettings::plain(Scheme::A, a),
        WriteSettings::plain(Scheme::B, b),
        WriteSettings::plain(Scheme::C, c),
    ]);
    if let Some(block) = b_block {
        write(&world.project(1).target, b_file(block));
    }
    let library = seed_standard_library(&world);
    let events = go_live(&mut world);
    (world, library, events)
}

/// Runs the real `sync_run` command — the production seams, the whole
/// §9.4 pipeline — and answers the finished run's summary. A
/// confirmation request is a panic: with the standard library the
/// builds are never empty, so the only interactive gate (D-25) must not
/// open — the run answers "without any dialog".
fn run_sync(world: &World, confirm_empty: Option<bool>) -> SyncRunSummary {
    completed(
        tauri::async_runtime::block_on(crate::commands::sync_run(
            world.app.handle().clone(),
            confirm_empty,
        ))
        .expect("the run must answer Ok"),
    )
}

fn completed(outcome: SyncRunOutcome) -> SyncRunSummary {
    let SyncRunOutcome::Completed { summary } = outcome else {
        panic!("the run must complete, not ask for the empty-build confirmation");
    };
    summary
}

/// One library operation, committed on its own through the `Db::run`
/// executor — the way the library commands will write.
fn library_write<T: Send + 'static>(
    world: &World,
    operation: impl FnMut(&rusqlite::Transaction<'_>) -> Result<T, AppError> + Send + 'static,
) -> T {
    let database = database_of(world);
    tauri::async_runtime::block_on(database.run(operation))
        .expect("the library operation must commit")
}

fn read(path: &Path) -> Vec<u8> {
    fs::read(path).expect("the file must be readable")
}

fn text_of(bytes: &[u8], what: &str) -> String {
    String::from_utf8(bytes.to_owned())
        .unwrap_or_else(|_| panic!("{what}: the app writes UTF-8 (D-22)"))
}

fn write(path: &Path, contents: impl AsRef<[u8]>) {
    fs::write(path, contents).expect("writing the file must work");
}

/// Marks a file read-only for a scope and restores the original
/// permissions when the scope ends — std's `set_readonly`, the D-094
/// definition of the "marked read-only" state, honored by the
/// write-access probe on every platform, root included (the probe
/// reads the flag, it does not predict the OS). The phase-1 suite's
/// own fixture, owned here per the harness posture, plus the restore
/// half: `set_readonly(false)` would re-add EVERY write bit on Unix
/// (clippy's `permissions_set_readonly_false`), and on Windows a
/// read-only file refuses its own removal — the fixture folders go
/// with the world only if the original mode returns, panic included.
struct ReadOnlyMark {
    path: PathBuf,
    permissions: fs::Permissions,
}

impl ReadOnlyMark {
    fn new(path: &Path) -> Self {
        let permissions = fs::metadata(path)
            .expect("stating the fixture file must work")
            .permissions();
        let mut marked = permissions.clone();
        marked.set_readonly(true);
        fs::set_permissions(path, marked).expect("marking the fixture read-only must work");
        Self {
            path: path.to_owned(),
            permissions,
        }
    }
}

impl Drop for ReadOnlyMark {
    fn drop(&mut self) {
        fs::set_permissions(&self.path, self.permissions.clone())
            .expect("restoring the fixture's permissions must work");
    }
}

/// The sorted entry names of a folder.
fn entries_of(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .expect("the folder must be listable")
        .map(|entry| {
            entry
                .expect("every entry must be readable")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    names.sort();
    names
}

fn modified_of(path: &Path) -> SystemTime {
    fs::metadata(path)
        .expect("stating the file must work")
        .modified()
        .expect("the platform reports a modification time")
}

/// Every backup copy kept for one project — the files under
/// `backups/<project_id>__<slug>/` (§5.5), their bytes, oldest first
/// (the copies are named by their UTC time).
fn backup_bytes(world: &World, index: usize) -> Vec<Vec<u8>> {
    fn collect(folder: &Path, found: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(folder).expect("the backups tree must be listable") {
            let path = entry.expect("every entry must be readable").path();
            if path.is_dir() {
                collect(&path, found);
            } else {
                found.push(path);
            }
        }
    }
    let root = world.data_root().join("backups");
    let prefix = format!("{}__", world.project(index).id);
    let mut paths = Vec::new();
    if root.is_dir() {
        for entry in fs::read_dir(&root).expect("the backups tree must be listable") {
            let entry = entry.expect("every entry must be readable");
            if entry.file_name().to_string_lossy().starts_with(&prefix) && entry.path().is_dir() {
                collect(&entry.path(), &mut paths);
            }
        }
    }
    paths.sort();
    paths.iter().map(|path| read(path)).collect()
}

/// One project row, read straight back. The row's presence is checked
/// OUTSIDE the executor closure on purpose: a panic inside `Db::run` is
/// remapped to an `E_DB_LOCKED` envelope with the payload in its
/// details, and the named premise would surface as the wrong layer's
/// failure.
fn project_row(world: &World, index: usize) -> Project {
    let database = database_of(world);
    let project_id = world.project(index).id.clone();
    let row = tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::projects::get(tx, &project_id).map_err(projects_store_to_app_error)
    }))
    .expect("reading the project must work");
    row.expect("the seeded project must persist")
}

fn stamps(world: &World, index: usize) -> Stamps {
    let project = project_row(world, index);
    (project.last_synced_at, project.last_synced_hash)
}

fn run_count(world: &World) -> i64 {
    let database = database_of(world);
    tauri::async_runtime::block_on(database.run(move |tx| {
        tx.query_row("SELECT COUNT(*) FROM sync_runs", [], |row| row.get(0))
            .map_err(sqlite_error_to_app_error)
    }))
    .expect("counting the runs must work")
}

/// MAIN-027's overall time: the `finished_at` of the last `success` run.
fn last_success(world: &World) -> Option<String> {
    let database = database_of(world);
    tauri::async_runtime::block_on(
        database.run(move |tx| last_success_finished_at(tx).map_err(sync_runs_app_error_for_tests)),
    )
    .expect("reading the last successful sync must work")
}

/// The newest terminal run row — MAIN-024's "last attempt", the same
/// read `sync_last_result` serves the panel after a run that refused
/// to answer a summary.
fn last_attempt_of(world: &World) -> SyncRun {
    let database = database_of(world);
    tauri::async_runtime::block_on(
        database.run(move |tx| last_attempt(tx).map_err(sync_runs_app_error_for_tests)),
    )
    .expect("reading the last attempt must work")
    .expect("the run under test left a terminal row")
}

/// One run's per-project status literals, in `sort_order` — the rows
/// the panel reads back for a run whose command answer was an `Err`.
fn run_project_statuses(world: &World, run_id: &str) -> Vec<&'static str> {
    let database = database_of(world);
    let run_id = run_id.to_owned();
    let rows = tauri::async_runtime::block_on(
        database.run(move |tx| list_projects(tx, &run_id).map_err(sync_runs_app_error_for_tests)),
    )
    .expect("reading the run's project rows must work");
    rows.iter().map(|row| row.status.as_str()).collect()
}

/// Stores one §6.5 setting through the store's own writer — the same
/// cell the production path reads back (phase 4's transaction reads
/// `backup.retention` with `settings::get_int`).
fn set_setting(world: &World, key: SettingKey, value: SettingValue) {
    let database = database_of(world);
    tauri::async_runtime::block_on(database.run(move |tx| {
        eunomia_store::settings::set(tx, key, value.clone()).map_err(|error| {
            crate::store_errors::storage_to_app_error(
                error,
                crate::store_errors::StorageFamily::SettingsWrites,
            )
        })
    }))
    .expect("storing the setting must work");
}

/// One project's whole `backup_records` history, newest first — the
/// §6.4 lifecycle rows (BKP-004's Backups tab read). The bound-large
/// page windows everything: the store bounds nothing (the IPC layer
/// does — the T-380 paging contract).
fn backup_records_of(world: &World, index: usize) -> Vec<BackupRecord> {
    let database = database_of(world);
    let project_id = world.project(index).id.clone();
    tauri::async_runtime::block_on(database.run(move |tx| {
        list_for_project(tx, &project_id, u32::MAX, 0)
            .map(|page| page.records)
            .map_err(backup_records_to_app_error)
    }))
    .expect("reading the backup records must work")
}

/// The library's `(position, title)` rows — the order the build reads.
fn library_rows(world: &World) -> Vec<(i64, String)> {
    let database = database_of(world);
    let mut rows = tauri::async_runtime::block_on(database.run(move |tx| {
        list_items(tx, ItemScope::All)
            .map_err(library_seed_error_for_tests)
            .map(|items| {
                items
                    .into_iter()
                    .map(|item| (item.position, item.title))
                    .collect::<Vec<_>>()
            })
    }))
    .expect("reading the library must work");
    rows.sort();
    rows
}

/// The per-project statuses of a summary, in `sort_order`.
fn statuses(summary: &SyncRunSummary) -> Vec<&str> {
    summary
        .projects
        .iter()
        .map(|entry| entry.status.as_str())
        .collect()
}

fn assert_counters(
    summary: &SyncRunSummary,
    total: i32,
    written: i32,
    unchanged: i32,
    skipped: i32,
    failed: i32,
) {
    assert_eq!(
        (
            summary.projects_total,
            summary.projects_written,
            summary.projects_unchanged,
            summary.projects_skipped,
            summary.projects_failed,
        ),
        (total, written, unchanged, skipped, failed),
        "MAIN-024's counter chips"
    );
    assert_eq!(
        summary.projects.len(),
        usize::try_from(total).expect("a project count fits usize"),
        "one summary row per project"
    );
}

/// The bytes of every target of the world, in `sort_order`.
fn all_targets(world: &World) -> Vec<Vec<u8>> {
    world
        .projects
        .iter()
        .map(|project| read(&project.target))
        .collect()
}

/// Polls `condition` until it holds; panics after 30 s. The bound is a
/// failure ceiling — a healthy watch pass answers in milliseconds, and
/// a loaded runner only stretches the wait (D-140).
fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(30);
    while !condition() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn file_verdicts(world: &World) -> Verdicts {
    world
        .app
        .state::<FileWatchState>()
        .snapshot()
        .into_iter()
        .map(|change| {
            (
                change.project_id,
                (change.external_changed, change.file_deleted),
            )
        })
        .collect()
}

/// Whether the watch service's recorded verdict for each `(project
/// index, external_changed, file_deleted)` triple is already the
/// expected one; an unobserved project is the clean baseline.
fn verdicts_hold(world: &World, expected: &[(usize, bool, bool)]) -> bool {
    let verdicts = file_verdicts(world);
    expected
        .iter()
        .all(|&(index, external_changed, file_deleted)| {
            verdicts
                .get(&world.project(index).id)
                .copied()
                .unwrap_or((false, false))
                == (external_changed, file_deleted)
        })
}

/// Waits until the watch service recorded the expected verdicts.
fn wait_for_verdicts(world: &World, expected: &[(usize, bool, bool)]) {
    wait_until("the watch service to record the expected verdicts", || {
        verdicts_hold(world, expected)
    });
}

/// Asserts the watch service's verdicts are ALREADY the expected ones —
/// for a service whose quieting has been OBSERVED (the run's
/// fire-and-forget after-sync permit having converged, or an awaited
/// probe pass over the settled
/// world — the T-326 method, D-227), never on a debounce window that
/// has merely elapsed.
fn assert_verdicts(world: &World, expected: &[(usize, bool, bool)], what: &str) {
    assert!(
        verdicts_hold(world, expected),
        "{what}: expected {expected:?}, the service holds {:?}",
        file_verdicts(world)
    );
}

/// Everything the `state://file-changed` wire holds so far.
fn drain(events: &Receiver<FileChangedEvent>) -> Vec<ProjectFileChange> {
    let mut changes = Vec::new();
    while let Ok(event) = events.try_recv() {
        changes.extend(event.changes);
    }
    changes
}

// ---- creation and overwrite ------------------------------------------------

#[test]
fn a_first_sync_creates_the_missing_target_in_schemes_a_and_c_and_never_in_scheme_b() {
    // OUT-005: "A missing file is created (schemes A and C)". §7.5
    // "Scheme B": "The app does not create the file and does not insert
    // the markers by itself … No markers …: the project gets the
    // `skipped` status with the `E_MARKERS_INVALID` error"; T-F4: "the
    // other projects are written" — which makes the run §9.4 phase 4
    // step 3's `partial`. (The file a sync once wrote and somebody
    // then deleted is the deletion test's subject, below.)
    let mut world = build(&[
        WriteSettings::plain(Scheme::A, BaseName::AgentsMd),
        WriteSettings::plain(Scheme::B, BaseName::ClaudeMd),
        WriteSettings::plain(Scheme::C, BaseName::ClaudeMd),
    ]);
    // The scheme-C project has a main file of its own before the app
    // ever runs: D-20 — "The app does not edit the main file" — is a
    // promise about a file that exists.
    const C_MAIN_FILE: &str = "# Written by the team, never by the app.\n";
    let c_main = world.project(2).root.join("CLAUDE.md");
    write(&c_main, C_MAIN_FILE);
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let before = Timestamp::now();
    let summary = run_sync(&world, None);
    let after = Timestamp::now();

    assert_eq!(
        summary.verdict, "partial",
        "§9.4 phase 4 step 3: a skipped project beside written ones"
    );
    assert_counters(&summary, 3, 2, 0, 1, 0);
    assert_eq!(statuses(&summary), ["written", "skipped", "written"]);
    assert_eq!(
        summary.projects[1].error_code.as_deref(),
        Some("E_MARKERS_INVALID"),
        "the skip carries its §10 code"
    );

    // Scheme A: `AGENTS.md` is created as ALG-030's whole file.
    let (managed, marker) = split_whole_file(&read(&world.project(0).target), "scheme A");
    assert_eq!(managed, BODY, "ALG-020…022 over the standard library");
    assert_marker_within_run(&marker, before, after);

    // Scheme C: `<STEM>.project.md` is created, and the main file the
    // team wrote is not touched (D-20: "The app does not edit the main
    // file").
    let (managed_c, marker_c) = split_whole_file(&read(&world.project(2).target), "scheme C");
    assert_eq!(managed_c, BODY);
    assert_eq!(
        marker_c, marker,
        "ALG-032: one marker for every project of the run"
    );
    assert_eq!(
        read(&c_main),
        C_MAIN_FILE.as_bytes(),
        "scheme C leaves the existing main file byte for byte"
    );
    assert_eq!(
        entries_of(&world.project(2).root),
        [".git", "CLAUDE.md", "CLAUDE.project.md"],
        "scheme C writes its own file and creates nothing else"
    );

    // Scheme B: nothing is created — no file, no markers.
    assert_eq!(
        entries_of(&world.project(1).root),
        [".git"],
        "§7.5: the app does not create a scheme-B file"
    );
    assert!(
        fs::metadata(&world.project(1).target)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound),
        "the scheme-B target must still be missing"
    );

    // Creation has nothing to back up.
    for index in 0..3 {
        assert!(
            backup_bytes(&world, index).is_empty(),
            "project {index}: a created or skipped file makes no backup"
        );
    }

    // OUT-020 / DoD 17: the stamp follows the status.
    assert_stamped_in_run(
        stamps(&world, 0).0.as_deref(),
        &summary,
        "the written scheme-A project",
    );
    assert_stamped_in_run(
        stamps(&world, 2).0.as_deref(),
        &summary,
        "the written scheme-C project",
    );
    assert_eq!(
        stamps(&world, 1),
        (None, None),
        "a skipped project is never stamped"
    );
}

#[test]
fn a_typical_sync_fires_the_commit_hook_only_for_hash_stamp_commits() {
    // T-637/D-625 (DB-022 scope): a sync commits many times — the
    // run row, the backup records, the per-project verdicts, the
    // journal entries, the finish — but only the hash-stamp
    // commits touch a build-input table (`projects`): phase 3
    // stamps each WRITTEN project in its own short transaction
    // (DB-024's "updated right away"), and phase 4 stamps the
    // UNCHANGED ones in its finish transaction (none here — both
    // written projects stamped in phase 3, the skipped one never
    // stamped). So exactly two of the sync's commits fire the
    // hook that schedules a debounced dirty pass, and the
    // explicit after-sync pass still runs and records the clean
    // verdicts. Un-scoping the executor predicate reddens the
    // count (every row-changing commit fires); dropping
    // `projects` from the scope reddens it to zero. The count is
    // read after `run_sync` returns — fires are synchronous at
    // commit, so no timing is involved.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        None,
    );
    world.hook_fires.store(0, Ordering::SeqCst);

    let summary = run_sync(&world, None);

    assert_eq!(
        summary.verdict, "partial",
        "the standard three-scheme outcome (B skipped, A/C written)"
    );
    assert_eq!(
        world.hook_fires.load(Ordering::SeqCst),
        2,
        "only the two phase-3 hash-stamp commits may schedule a dirty pass"
    );

    // Verdict identity after the scoped sync: the written
    // projects are stamped with the hash the pass compares
    // against (clean), the skipped one is not (dirty) — the same
    // post-sync world the unscoped trigger produced.
    assert!(stamps(&world, 0).1.is_some(), "scheme A stored its hash");
    assert!(stamps(&world, 2).1.is_some(), "scheme C stored its hash");
    assert_eq!(
        stamps(&world, 1),
        (None, None),
        "the skipped scheme-B project stored no hash"
    );
}

#[test]
fn a_sync_fully_replaces_an_existing_a_or_c_file_and_keeps_a_copy_of_the_old_bytes() {
    // OUT-005, 015: "An existing target file is fully replaced (except
    // the area outside the markers in scheme B)" — and the acceptance:
    // "Content added to the file by hand disappears after a sync
    // (scheme A), and a copy stays in the backup". ALG-030's "(A
    // only)": the reading lines exist in scheme A alone, so B and C
    // carry the body alone with every option enabled.
    let specs = [
        WriteSettings::with_reading_lines(
            Scheme::A,
            BaseName::ClaudeMd,
            Position::Start,
            Position::End,
        ),
        WriteSettings::with_reading_lines(
            Scheme::B,
            BaseName::AgentsMd,
            Position::Start,
            Position::Start,
        ),
        WriteSettings::with_reading_lines(
            Scheme::C,
            BaseName::AgentsMd,
            Position::End,
            Position::End,
        ),
    ];
    let old = [
        b"Hand-written notes.\nPlease keep me.\n".to_vec(),
        b_file(B_OLD_BLOCK).into_bytes(),
        b"Old project file.\n".to_vec(),
    ];
    let mut world = build(&specs);
    for (project, bytes) in world.projects.iter().zip(&old) {
        write(&project.target, bytes);
    }
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let summary = run_sync(&world, None);
    assert_eq!(summary.verdict, "success");
    assert_eq!(statuses(&summary), ["written", "written", "written"]);

    // Scheme A — the full ALG-030 composition on disk: the start lines,
    // the body, the end lines, the marker. The hand-written text is
    // gone.
    let (managed_a, marker) =
        split_whole_file(&read(&world.project(0).target), "the scheme-A target");
    assert_eq!(
        managed_a,
        format!(
            "{}\n\n{BODY}\n\n{}",
            reading_line("CLAUDE", ".project.md"),
            reading_line("CLAUDE", ".local.md")
        ),
        "ALG-030: the start lines, the body, the end lines, one empty line between"
    );
    marker_instant(&marker);
    let (managed_c, _) = split_whole_file(&read(&world.project(2).target), "the scheme-C target");
    assert_eq!(
        managed_c, BODY,
        "ALG-030's reading lines are scheme A's alone"
    );
    assert_b_splice(
        &read(&world.project(1).target),
        &b_head(),
        &b_tail(),
        BODY,
        "\n",
        "the scheme-B target",
    );

    // The overwritten bytes survive as exactly one backup copy each.
    for (index, bytes) in old.iter().enumerate() {
        assert_eq!(
            backup_bytes(&world, index),
            [bytes.as_slice()],
            "project {index}: one copy of the overwritten bytes"
        );
    }
}

#[test]
fn a_scheme_b_file_without_exactly_one_marker_pair_is_left_untouched_and_the_run_continues() {
    // §7.5 "Scheme B": "The target file must exist and contain exactly
    // one pair of markers from D-19 … No markers, several of them,
    // reversed order, or one of them missing: the project gets the
    // `skipped` status with the `E_MARKERS_INVALID` error, nothing is
    // written, and the other projects continue" — T-F4's three shapes
    // plus the two missing halves. "Nothing is written" is a promise
    // about the user's file: the app never inserts the markers by
    // itself (G5), so every refused file must stay byte for byte.
    let refused = [
        "Just notes.\nNo markers in this file.\n".to_owned(),
        format!("{BEGIN_MARKER}\nfirst\n{END_MARKER}\n{BEGIN_MARKER}\nsecond\n{END_MARKER}\n"),
        format!("{END_MARKER}\nold block\n{BEGIN_MARKER}\n"),
        format!("{BEGIN_MARKER}\nold block\n"),
        format!("old block\n{END_MARKER}\n"),
    ];
    let mut specs = vec![WriteSettings::plain(Scheme::A, BaseName::AgentsMd)];
    specs.extend(std::iter::repeat_n(
        WriteSettings::plain(Scheme::B, BaseName::ClaudeMd),
        refused.len(),
    ));
    let mut world = build(&specs);
    for (project, bytes) in world.projects.iter().skip(1).zip(&refused) {
        write(&project.target, bytes);
    }
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let summary = run_sync(&world, None);

    // The promise about the user's file comes first: every refused
    // file is byte for byte what the user left — no markers inserted,
    // no block spliced in — and nothing was copied or stamped for it.
    for index in 1..=refused.len() {
        assert_eq!(
            read(&world.project(index).target),
            refused[index - 1].as_bytes(),
            "project {index}: nothing is written into a refused scheme-B file"
        );
        assert!(
            backup_bytes(&world, index).is_empty(),
            "project {index}: a refused file makes no backup"
        );
        assert_eq!(
            stamps(&world, index),
            (None, None),
            "project {index}: a skipped project is never stamped"
        );
    }
    // Each refusal is the `skipped` row with its §10 code, the run is
    // `partial`, and the other project is written (T-F4).
    assert_eq!(
        summary.verdict, "partial",
        "§9.4 phase 4 step 3: five skipped projects beside a written one"
    );
    assert_counters(&summary, 6, 1, 0, 5, 0);
    assert_eq!(
        statuses(&summary),
        [
            "written", "skipped", "skipped", "skipped", "skipped", "skipped"
        ]
    );
    for entry in &summary.projects[1..] {
        assert_eq!(
            entry.error_code.as_deref(),
            Some("E_MARKERS_INVALID"),
            "the skip carries its §10 code"
        );
    }
    let (managed, _) = split_whole_file(&read(&world.project(0).target), "scheme A");
    assert_eq!(managed, BODY, "T-F4: the other projects are written");
}

#[test]
fn a_scheme_b_file_with_bom_and_crlf_keeps_everything_outside_the_markers_byte_for_byte() {
    // T-F12: "A scheme B file with BOM and CRLF — the area outside the
    // markers is kept byte for byte." D-22: "In scheme B, the file's
    // BOM and line breaks are kept for the content outside the block";
    // ALG-031: "The block's line breaks are converted to the ones most
    // used in the file". And D-24: the file this run writes must read
    // back as matching, or the next sync would rewrite an unchanged
    // file.
    let head = format!(
        "\u{feff}# Team notes\r\n\r\nText before the block, with trailing spaces.   \r\n{BEGIN_MARKER}\r\n"
    );
    let tail = format!("{END_MARKER}\r\n\r\nText after the block.\r\n");
    let old_block = "Old managed line.\r\n\r\n<!-- Created by EunomiaSync 2026-11-17 14:03:22 Europe/Prague +01:00 -->\r\n";
    let mut world = build(&[WriteSettings::plain(Scheme::B, BaseName::AgentsMd)]);
    let original = format!("{head}{old_block}{tail}");
    write(&world.project(0).target, &original);
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let before = Timestamp::now();
    let summary = run_sync(&world, None);
    let after = Timestamp::now();
    assert_eq!(statuses(&summary), ["written"]);

    let written = read(&world.project(0).target);
    let marker = assert_b_splice(
        &written,
        &head,
        &tail,
        &BODY.replace('\n', "\r\n"),
        "\r\n",
        "the T-F12 target after the sync",
    );
    assert_marker_within_run(&marker, before, after);
    assert_eq!(
        backup_bytes(&world, 0),
        [original.into_bytes()],
        "the copy holds the file as it was, BOM and CRLF included"
    );

    // The second sync finds the file matching by ALG-033: not
    // overwritten, not backed up again.
    let again = run_sync(&world, None);
    assert_eq!(again.verdict, "success");
    assert_counters(&again, 1, 0, 1, 0, 0);
    assert_eq!(
        read(&world.project(0).target),
        written,
        "D-24: the unchanged CRLF file is not overwritten"
    );
    assert_eq!(backup_bytes(&world, 0).len(), 1, "no second copy");
}

// ---- order, marker, the full scheme-A build --------------------------------

#[test]
fn the_file_order_is_the_library_order_not_the_creation_order_in_every_scheme() {
    // DoD 5 / OUT-001…004: "The order in the file equals the order in
    // the library". Xray is created first and Zebra third; a library
    // reorder (LIB-004) moves Zebra to position 1, and the next sync
    // must follow the position — not the creation order, not the
    // alphabetical one.
    const ZEBRA_FIRST: &str = "Zebra text.\n\nPreamble text.\n\n## Wild\n\n### Tame\n\nYak text.";
    let (world, library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );

    let first = run_sync(&world, None);
    assert_eq!(statuses(&first), ["written", "written", "written"]);
    let (managed, _) = split_whole_file(&read(&world.project(0).target), "scheme A");
    assert_eq!(managed, BODY, "the baseline: the creation order");

    let zebra = library.zebra.clone();
    library_write(&world, move |tx| {
        move_item(tx, &zebra, 1)
            .map(|_| ())
            .map_err(library_seed_error_for_tests)
    });
    assert_eq!(
        library_rows(&world)[0].1,
        "Zebra",
        "the reorder was saved right away"
    );

    let second = run_sync(&world, None);
    assert_eq!(statuses(&second), ["written", "written", "written"]);
    let (managed, _) = split_whole_file(
        &read(&world.project(0).target),
        "scheme A after the reorder",
    );
    assert_eq!(
        managed, ZEBRA_FIRST,
        "the file follows the library position"
    );
    assert_b_splice(
        &read(&world.project(1).target),
        &b_head(),
        &b_tail(),
        ZEBRA_FIRST,
        "\n",
        "scheme B after the reorder",
    );
    let (managed, _) = split_whole_file(
        &read(&world.project(2).target),
        "scheme C after the reorder",
    );
    assert_eq!(managed, ZEBRA_FIRST);
}

#[test]
fn the_creation_marker_matches_the_spec_template_and_closes_every_managed_block_with_one_run_timestamp()
 {
    // DoD 13 ("Full build with marker") and DoD 14 ("marker at the end
    // of the block in scheme B"); ALG-030…032; D-23; OUT-016…018 ("A
    // creation marker at the end of each built content, local time
    // with time zone").
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::AgentsMd,
        Some(B_OLD_BLOCK),
    );

    let before = Timestamp::now();
    let summary = run_sync(&world, None);
    let after = Timestamp::now();
    assert_eq!(statuses(&summary), ["written", "written", "written"]);

    // Schemes A and C (ALG-030): the marker is the file's last line.
    let a_text = text_of(&read(&world.project(0).target), "scheme A");
    let c_text = text_of(&read(&world.project(2).target), "scheme C");
    let (_, marker_a) = split_closing_marker(&a_text, "\n", "scheme A");
    let (_, marker_c) = split_closing_marker(&c_text, "\n", "scheme C");

    // Scheme B (ALG-031, DoD 14): the marker closes the managed block,
    // on the line right before the end marker.
    let b_text = text_of(&read(&world.project(1).target), "scheme B");
    let lines: Vec<&str> = b_text.lines().collect();
    let end_at = lines
        .iter()
        .position(|line| *line == END_MARKER)
        .expect("the end marker is still there");
    let marker_b = lines[end_at - 1];

    for text in [&a_text, &b_text, &c_text] {
        assert_eq!(
            text.lines()
                .filter(|line| line.starts_with(MARKER_PREFIX))
                .count(),
            1,
            "exactly one creation marker per file, got {text:?}"
        );
    }
    assert_marker_within_run(marker_b, before, after);
    assert_eq!(
        marker_a, marker_b,
        "ALG-032: one time per run, the same for all projects"
    );
    assert_eq!(marker_c, marker_b);
}

#[test]
fn scheme_a_builds_the_full_file_with_the_extra_file_lines_in_their_positions() {
    // DoD 13 — scheme A's full build (ALG-030: "the extra-file reading
    // lines with position `start` (A only), the body (if not empty),
    // and the reading lines with position `end` (A only)"). §7.5
    // "Scheme A": "If both lines are in the same position, the line for
    // `.project.md` goes first, then the one for `.local.md`" — one
    // block of adjacent lines (D-065). D-01: "The app does not create,
    // read, or change these files."
    let specs = [
        WriteSettings::with_reading_lines(
            Scheme::A,
            BaseName::AgentsMd,
            Position::End,
            Position::End,
        ),
        WriteSettings::with_reading_lines(
            Scheme::A,
            BaseName::ClaudeMd,
            Position::Start,
            Position::Start,
        ),
        WriteSettings::with_reading_lines(
            Scheme::A,
            BaseName::AgentsMd,
            Position::End,
            Position::Start,
        ),
    ];
    let mut world = build(&specs);
    // Project 0 already has both extra files of its stem before the app
    // runs: D-01 — "The app does not create, read, or change these
    // files" — is a promise about files that exist.
    const TEAM_OWNED: &str = "# The team's own file; the app never writes here.\n";
    let extra_files = [
        world.project(0).root.join("AGENTS.project.md"),
        world.project(0).root.join("AGENTS.local.md"),
    ];
    for path in &extra_files {
        write(path, TEAM_OWNED);
    }
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let summary = run_sync(&world, None);
    assert_eq!(summary.verdict, "success");
    assert_eq!(statuses(&summary), ["written", "written", "written"]);
    for path in &extra_files {
        assert_eq!(
            read(path),
            TEAM_OWNED.as_bytes(),
            "D-01: the app does not change an extra file that already exists"
        );
    }

    let expected_managed = [
        format!(
            "{BODY}\n\n{}\n{}",
            reading_line("AGENTS", ".project.md"),
            reading_line("AGENTS", ".local.md")
        ),
        format!(
            "{}\n{}\n\n{BODY}",
            reading_line("CLAUDE", ".project.md"),
            reading_line("CLAUDE", ".local.md")
        ),
        format!(
            "{}\n\n{BODY}\n\n{}",
            reading_line("AGENTS", ".local.md"),
            reading_line("AGENTS", ".project.md")
        ),
    ];
    let expected_names = ["AGENTS.md", "CLAUDE.md", "AGENTS.md"];
    for index in 0..3 {
        let what = format!("scheme-A project {index}");
        let (managed, marker) = split_whole_file(&read(&world.project(index).target), &what);
        assert_eq!(
            managed, expected_managed[index],
            "{what}: ALG-030's composition"
        );
        marker_instant(&marker);
        let mut expected_entries = vec![".git"];
        if index == 0 {
            expected_entries.extend(["AGENTS.local.md", "AGENTS.md", "AGENTS.project.md"]);
        } else {
            expected_entries.push(expected_names[index]);
        }
        assert_eq!(
            entries_of(&world.project(index).root),
            expected_entries,
            "{what}: only the target is written — the reading lines name files the app never creates (D-01)"
        );
    }
}

// ---- external edits and the watcher ----------------------------------------

#[test]
fn an_external_edit_is_overwritten_by_the_next_sync_and_backed_up_in_every_scheme() {
    // T-F13, second sentence — "the next sync overwrites the file and
    // makes a backup" — and OUT-015: "The next sync overwrites them as
    // before". OUT-014's acceptance ends "a sync still overwrites the
    // file and makes a backup" — without any dialog: the run answers
    // its summary directly. In scheme B only the marked block is the
    // app's: a hand-added line after the end marker survives the sync.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    let first = run_sync(&world, None);
    assert_eq!(statuses(&first), ["written", "written", "written"]);

    // The external edits, completely outside the app.
    let a_external = b"Edited by hand in an editor.\n".to_vec();
    let b_external = format!(
        "{}Hand-added footer.\n",
        text_of(&read(&world.project(1).target), "scheme B")
            .replace("Zebra text.", "Zebra text, edited by hand.")
    )
    .into_bytes();
    let c_external = b"Changed outside the app.\n\nBye.\n".to_vec();
    write(&world.project(0).target, &a_external);
    write(&world.project(1).target, &b_external);
    write(&world.project(2).target, &c_external);

    // T-F13's first sentence — "the project shows the externally
    // modified state" — through the service's own verdicts.
    wait_for_verdicts(
        &world,
        &[(0, true, false), (1, true, false), (2, true, false)],
    );

    let second = run_sync(&world, None);
    assert_eq!(second.verdict, "success");
    assert_eq!(statuses(&second), ["written", "written", "written"]);

    // A and C: the hand-written content is gone, the build is back.
    let (managed, _) = split_whole_file(
        &read(&world.project(0).target),
        "scheme A after the overwrite",
    );
    assert_eq!(managed, BODY);
    let (managed, _) = split_whole_file(
        &read(&world.project(2).target),
        "scheme C after the overwrite",
    );
    assert_eq!(managed, BODY);
    // B: the edited block is rebuilt; the footer outside the markers
    // survives (OUT-005's "except the area outside the markers").
    assert_b_splice(
        &read(&world.project(1).target),
        &b_head(),
        &format!("{}Hand-added footer.\n", b_tail()),
        BODY,
        "\n",
        "scheme B after the overwrite",
    );

    // … and makes a backup — of the externally edited bytes. A and C
    // had no file before their first sync, so this is their only copy;
    // B's fenced file was already copied by the first run, so the new
    // copy lands beside that one.
    assert_eq!(backup_bytes(&world, 0), [a_external]);
    assert_eq!(backup_bytes(&world, 2), [c_external]);
    let mut b_copies = backup_bytes(&world, 1);
    assert_eq!(
        b_copies.pop(),
        Some(b_external),
        "scheme B: the newest copy holds the externally edited bytes"
    );
    assert_eq!(
        b_copies,
        [b_file(B_OLD_BLOCK).into_bytes()],
        "scheme B: the first run's copy of the fenced file stays"
    );

    // The run's after-sync trigger converged the world — the permit is
    // fire-and-forget since T-589/D-532 (its PUSH is pinned at the ipc
    // level, by the parked-bus test), so the clearing is OBSERVED here
    // rather than assumed to have happened inside the run: one awaited
    // full probe (the mutation seam) queues behind the run's own
    // permit and any debounced batch, and its ack proves a pass that
    // re-read the rewritten files has completed.
    let settle =
        tauri::async_runtime::block_on(file_watch::refresh_after_mutation(world.app.handle()))
            .expect("the settle probe must answer Ok");
    assert!(
        settle.is_empty(),
        "the settled world re-diffs to nothing: {settle:?}"
    );
    assert_verdicts(
        &world,
        &[(0, false, false), (1, false, false), (2, false, false)],
        "the world reads clean after the run",
    );
}

#[test]
fn a_watch_event_flips_the_externally_modified_state_and_never_writes_a_file_in_any_scheme() {
    // OUT-014 / §5.7: "Watching is display-only: a watch event never
    // writes a file, and there is no merge and no conflict dialog";
    // SYS-008: "A project is externally modified when its target file
    // on disk does not match the project's current build"; the
    // acceptance: "An external edit flips the state without any
    // dialog". Pinned per scheme with the real service live.
    let (world, _library, events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    run_sync(&world, None);
    let synced = all_targets(&world);
    // The run's own writes raised watch events too. Their settling is
    // OBSERVED, not slept for (the T-326 method, D-227): one awaited
    // full probe pass (the mutation seam driven directly — the one
    // awaited seam since T-589; the run's own after-sync trigger is
    // the same pass requested fire-and-forget). The
    // Refresh joins the service loop's queue behind any pending
    // debounced batch, and the pass re-reads every watched target from
    // the disk the run left, so the ack proves a pass has already
    // derived the settled verdicts — a settled service reads every
    // project clean — and the probe's own diff, asserted empty, is the
    // re-diff oracle beside them. The probe's await is budgeted (the
    // mutation seam's 10 s default — an order of magnitude above any
    // healthy pass), so a verdict is never read mid-flight.
    let settle_diff =
        tauri::async_runtime::block_on(file_watch::refresh_after_mutation(world.app.handle()))
            .expect("the settle probe must answer Ok");
    assert!(
        settle_diff.is_empty(),
        "the settle probe re-diffed the run's own world: expected no \
         further changes, got {settle_diff:?}"
    );
    assert_verdicts(
        &world,
        &[(0, false, false), (1, false, false), (2, false, false)],
        "the watch events of the run's own writes changed no verdict",
    );
    assert_eq!(
        all_targets(&world),
        synced,
        "the watch events of the run's own writes wrote nothing back"
    );
    // Clear the wire of everything the first run reported.
    drain(&events);
    let backups: Vec<Vec<Vec<u8>>> = (0..3).map(|index| backup_bytes(&world, index)).collect();
    let stamps_before: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();
    let runs_before = run_count(&world);

    // The external edits, completely outside the app: whole files for A
    // and C; inside the block for B.
    let external = [
        b"Edited by hand in an editor.\n".to_vec(),
        text_of(&read(&world.project(1).target), "scheme B")
            .replace("Yak text.", "Yak text, tweaked outside.")
            .into_bytes(),
        b"Changed outside the app.\n\nBye.\n".to_vec(),
    ];
    for (index, bytes) in external.iter().enumerate() {
        write(&world.project(index).target, bytes);
    }

    wait_for_verdicts(
        &world,
        &[(0, true, false), (1, true, false), (2, true, false)],
    );
    let seen: BTreeSet<(String, bool, bool)> = drain(&events)
        .into_iter()
        .map(|change| {
            (
                change.project_id,
                change.external_changed,
                change.file_deleted,
            )
        })
        .collect();
    assert_eq!(
        seen,
        BTreeSet::from([
            (world.project(0).id.clone(), true, false),
            (world.project(1).id.clone(), true, false),
            (world.project(2).id.clone(), true, false),
        ]),
        "SYS-008: the `state://file-changed` wire carries exactly the three flips"
    );

    // Display-only: the files still hold the external bytes — nothing
    // merged in, nothing written back — also after every debounced
    // batch the edits raised has been consumed. The same awaited probe
    // is the happens-before edge (D-227): its Refresh queues behind
    // any straggler batch, so the ack proves the pass that re-read the
    // edited bytes has completed — a stale route's re-emission, had a
    // regression produced one, landed inside it and is on the wire
    // below — and the probe's empty diff is the settled re-diff: no
    // pass over the current disk has anything further to report.
    let settle_diff =
        tauri::async_runtime::block_on(file_watch::refresh_after_mutation(world.app.handle()))
            .expect("the settle probe must answer Ok");
    assert!(
        settle_diff.is_empty(),
        "the settle probe re-diffed the settled verdicts: expected no \
         further changes, got {settle_diff:?}"
    );
    assert_eq!(
        all_targets(&world),
        external,
        "a watch event never writes a file"
    );
    assert!(
        drain(&events).is_empty(),
        "the settled verdicts emit nothing more"
    );
    // … and the service starts no sync: no run, no copy, no stamp.
    assert_eq!(
        run_count(&world),
        runs_before,
        "a watch event never runs a sync"
    );
    for index in 0..3 {
        assert_eq!(
            backup_bytes(&world, index),
            backups[index],
            "project {index}: no new copy"
        );
        assert_eq!(
            stamps(&world, index),
            stamps_before[index],
            "project {index}: the sync stamp is untouched"
        );
    }
}

#[test]
fn a_target_deleted_outside_the_app_is_recreated_in_schemes_a_and_c_while_scheme_b_skips() {
    // SYS-009: "If the target file is deleted externally, the project
    // shows a 'target deleted' hint. The next sync recreates the file
    // in schemes A and C; scheme B skips it with `E_MARKERS_INVALID`
    // as usual" — over files a sync once wrote, which is a different
    // state from the creation test's never-written target. OUT-005
    // covers it — a missing A/C target is written, not skipped — and a
    // deleted file has nothing to back up. OUT-020: the skipped scheme-B
    // project keeps the sync state the run that wrote it left.
    let (world, _library, events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    // The quiescent pass baseline (the D-181 drain): the world's
    // fixture writes precede the service spawn, but FSEvents can still
    // deliver them as one extra, verdict-neutral pass AFTER the stream
    // started — this first drain absorbs any such straggler before the
    // run. Project 1's target is the probe's file: it exists before
    // the first run (the fenced scheme-B fixture).
    converge_startup_watch(&world.app, &world.project(1).target);
    let first = run_sync(&world, None);
    assert_eq!(statuses(&first), ["written", "written", "written"]);
    let b_stamps = stamps(&world, 1);
    assert!(
        b_stamps.0.is_some(),
        "the premise: scheme B was stamped by the run that wrote it"
    );
    // The run's writes raised debounced watch events, and the deletions
    // below must open a FRESH debounce window: notify-debouncer-full
    // 0.7.0 drops a file's whole pending queue when the file was
    // created inside the window it is removed in (the D-227 fact — a
    // deletion that cancels its own create batch is never delivered at
    // all). A pass COUNT cannot prove that separation: the pipeline
    // writes each target as a temp file plus rename, the debouncer
    // keeps per-target queues, and one observed reaction pass proves
    // ONE batch flushed — a later target's create window can still be
    // open when any count bound is met. So the quieting is observed as
    // QUIESCENCE, not counted: a second drain holds a full QUIESCENCE
    // window in which NO pass may run — every per-target write window
    // (one test debounce) has closed when it returns — and the rounds
    // restart on any straggler, pre-spawn deliveries included. The
    // deletions below then open fresh windows deterministically.
    converge_startup_watch(&world.app, &world.project(1).target);
    drain(&events);

    // The deletions, completely outside the app.
    for project in &world.projects {
        fs::remove_file(&project.target).expect("the external deletion must work");
    }
    // SYS-009's first sentence — the hint — through the service's own
    // verdicts; the watcher recreates nothing itself.
    wait_for_verdicts(
        &world,
        &[(0, false, true), (1, false, true), (2, false, true)],
    );
    for project in &world.projects {
        assert!(
            fs::metadata(&project.target)
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound),
            "a watch event never writes a file — not a deleted one back"
        );
    }

    let before = Timestamp::now();
    let second = run_sync(&world, None);
    let after = Timestamp::now();
    assert_eq!(
        second.verdict, "partial",
        "§9.4 phase 4 step 3: the skipped scheme-B project beside two written ones"
    );
    assert_eq!(statuses(&second), ["written", "skipped", "written"]);
    assert_eq!(
        second.projects[1].error_code.as_deref(),
        Some("E_MARKERS_INVALID"),
        "scheme B skips it as usual: the app does not create the file"
    );
    for index in [0, 2] {
        let what = format!("the recreated target of project {index}");
        let (managed, marker) = split_whole_file(&read(&world.project(index).target), &what);
        assert_eq!(managed, BODY, "{what}: the build again");
        assert_marker_within_run(&marker, before, after);
        assert_stamped_in_run(stamps(&world, index).0.as_deref(), &second, &what);
        assert!(
            backup_bytes(&world, index).is_empty(),
            "{what}: a deleted file has nothing to back up"
        );
    }
    assert!(
        fs::metadata(&world.project(1).target)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound),
        "the scheme-B target stays missing"
    );
    assert_eq!(
        stamps(&world, 1),
        b_stamps,
        "OUT-020: a skipped project keeps the sync state of the run that wrote it"
    );
    // The recreated targets' hint cleared; scheme B keeps its hint —
    // the permit is fire-and-forget since T-589/D-532, so the
    // clearing is OBSERVED, not assumed (the T-326 method, D-227):
    // the awaited probe queues behind the run's own permit, and its
    // ack proves the pass that re-read the recreated targets has
    // completed.
    let _ = tauri::async_runtime::block_on(file_watch::refresh_after_mutation(world.app.handle()))
        .expect("the settle probe must answer Ok");
    assert_verdicts(
        &world,
        &[(0, false, false), (1, false, true), (2, false, false)],
        "the recreated targets read clean again, scheme B keeps its hint",
    );
}

// ---- library operations, unchanged runs, the sync times --------------------

#[test]
fn library_operations_change_no_file_until_the_next_sync() {
    // DoD 7 — "Saved right away, files not changed" — over OUT-011,
    // 012 ("Files change only with the 'Run sync' command"), MAIN-011
    // / OUT-010 ("Any change is saved to the DB right away; project
    // files are not touched") and G5. Seven library operations change
    // the builds — six of all three schemes, one of scheme C alone;
    // the files must not move before the next sync, and that sync must
    // apply every one of them — which is what proves the operations
    // really changed something.
    let (world, library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::AgentsMd,
        Some(B_OLD_BLOCK),
    );
    run_sync(&world, None);
    let targets_before = all_targets(&world);
    let modified_before: Vec<SystemTime> = world
        .projects
        .iter()
        .map(|project| modified_of(&project.target))
        .collect();
    let backups_before: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    let runs_before = run_count(&world);

    // 1. The text of Xray's main variant is edited.
    let xray_variant = library.xray_variant.clone();
    library_write(&world, move |tx| {
        update_variant(
            tx,
            &xray_variant,
            &VariantUpdate {
                name: None,
                content: Some("Preamble text, revised."),
            },
        )
        .map(|_| ())
        .map_err(library_seed_error_for_tests)
    });
    // 2. Mute — the unassigned instruction inside `## Silent` — is
    //    assigned to all three projects; 3. Zebra is unassigned from
    //    all three (one transaction each, the bulk-operation rule).
    let ids: Vec<String> = world
        .projects
        .iter()
        .map(|project| project.id.clone())
        .collect();
    let mute = library.mute.clone();
    let mute_variant = library.mute_variant.clone();
    library_write(&world, move |tx| {
        for project_id in &ids {
            assign(
                tx,
                &NewAssignment {
                    project_id,
                    instruction_id: &mute,
                    variant_id: &mute_variant,
                },
            )
            .map_err(library_seed_error_for_tests)?;
        }
        Ok(())
    });
    let ids: Vec<String> = world
        .projects
        .iter()
        .map(|project| project.id.clone())
        .collect();
    let zebra = library.zebra.clone();
    library_write(&world, move |tx| {
        for project_id in &ids {
            unassign(tx, project_id, &zebra).map_err(library_seed_error_for_tests)?;
        }
        Ok(())
    });
    // 4. Yak is hidden (D-11: out of the build, assignments kept);
    //    5. Mute moves up into the Tame section; 6. the `## Silent`
    //    heading is renamed.
    let yak = library.yak.clone();
    library_write(&world, move |tx| {
        hide_item(tx, &yak)
            .map(|_| ())
            .map_err(library_seed_error_for_tests)
    });
    let mute = library.mute.clone();
    library_write(&world, move |tx| {
        move_item(tx, &mute, 5)
            .map(|_| ())
            .map_err(library_seed_error_for_tests)
    });
    let silent = library.silent.clone();
    library_write(&world, move |tx| {
        update_item(
            tx,
            &silent,
            &ItemUpdate {
                title: Some("Release"),
                heading_level: None,
            },
        )
        .map(|_| ())
        .map_err(library_seed_error_for_tests)
    });
    // 7. A new instruction is created at the end — inside `## Release`
    //    now — and assigned to the scheme-C project alone.
    let c_id = world.project(2).id.clone();
    library_write(&world, move |tx| {
        let (novel, novel_variant) = instruction(tx, "Novel", "Novel text.")?;
        assign(
            tx,
            &NewAssignment {
                project_id: &c_id,
                instruction_id: &novel,
                variant_id: &novel_variant,
            },
        )
        .map_err(library_seed_error_for_tests)?;
        Ok(())
    });

    // Saved right away: the library reads back in its new order …
    let rows = library_rows(&world);
    let titles: Vec<&str> = rows.iter().map(|(_, title)| title.as_str()).collect();
    assert_eq!(
        titles,
        [
            "Xray preamble",
            "Wild",
            "Zebra",
            "Tame",
            "Mute",
            "Yak",
            "Release",
            "Novel"
        ],
        "MAIN-011: every change is in the database"
    );
    // … and no project file moved: same bytes, same modification time,
    // no run, no copy.
    assert_eq!(
        all_targets(&world),
        targets_before,
        "OUT-011: files change only with a sync"
    );
    for index in 0..3 {
        assert_eq!(
            modified_of(&world.project(index).target),
            modified_before[index],
            "project {index}: not even rewritten with the same bytes"
        );
        assert_eq!(backup_bytes(&world, index), backups_before[index]);
    }
    assert_eq!(run_count(&world), runs_before, "no run happened");

    // The next sync applies every operation. ALG-020 over the new
    // library: `## Wild` keeps its nested `### Tame`, which now holds
    // the assigned Mute; the hidden Yak and the unassigned Zebra are
    // out (D-11, ALG-020); `## Release` has an assigned instruction in
    // the scheme-C project alone.
    const REVISED: &str = "Preamble text, revised.\n\n## Wild\n\n### Tame\n\nMute text.";
    let second = run_sync(&world, None);
    assert_eq!(statuses(&second), ["written", "written", "written"]);
    let (managed, _) = split_whole_file(
        &read(&world.project(0).target),
        "scheme A after the library changes",
    );
    assert_eq!(managed, REVISED);
    assert_b_splice(
        &read(&world.project(1).target),
        &b_head(),
        &b_tail(),
        REVISED,
        "\n",
        "scheme B after the library changes",
    );
    let (managed, _) = split_whole_file(
        &read(&world.project(2).target),
        "scheme C after the library changes",
    );
    assert_eq!(managed, format!("{REVISED}\n\n## Release\n\nNovel text."));
}

#[test]
fn a_second_sync_with_no_changes_leaves_every_file_untouched_and_makes_no_backup() {
    // T-F9 — "A second sync with no changes: All projects `unchanged`;
    // no backups created" — and D-24: "A file that did not change
    // compared to the new build (ignoring the marker line) is not
    // overwritten and not backed up". §9.4 phase 4 step 1: the
    // `unchanged` projects' stamps are updated all the same.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    let first = run_sync(&world, None);
    assert_eq!(statuses(&first), ["written", "written", "written"]);
    let targets_before = all_targets(&world);
    let modified_before: Vec<SystemTime> = world
        .projects
        .iter()
        .map(|project| modified_of(&project.target))
        .collect();
    let backups_before: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    let stamps_before: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();
    assert_eq!(
        backups_before[1].len(),
        1,
        "the first run backed up the one file it overwrote"
    );

    let second = run_sync(&world, None);
    assert_eq!(second.verdict, "success");
    assert_counters(&second, 3, 0, 3, 0, 0);
    // The row's own literal, spelled (T-127): the counters above and
    // the per-row statuses are the same fact read two ways, and the
    // literal is what the spec's Expected cell says verbatim — "All
    // projects `unchanged`".
    assert_eq!(
        statuses(&second),
        ["unchanged"; 3],
        "T-F9: every project's row reads `unchanged`"
    );
    for index in 0..3 {
        assert_eq!(
            read(&world.project(index).target),
            targets_before[index],
            "project {index}: not overwritten — not even the marker's timestamp"
        );
        assert_eq!(
            modified_of(&world.project(index).target),
            modified_before[index],
            "project {index}: the file was not rewritten"
        );
        assert_eq!(
            backup_bytes(&world, index),
            backups_before[index],
            "project {index}: no backup created"
        );
        let (stamped_at, stamped_hash) = stamps(&world, index);
        assert_eq!(
            stamped_at.as_deref(),
            second.finished_at.as_deref(),
            "project {index}: §9.4 phase 4 step 1 stamps the unchanged project"
        );
        assert_eq!(
            stamped_hash, stamps_before[index].1,
            "project {index}: the build never changed"
        );
    }
}

#[test]
fn last_sync_times_follow_only_the_written_and_unchanged_statuses() {
    // DoD 17 ("Last sync times") over OUT-020: `last_synced_at` and
    // `last_synced_hash` "are updated only for the `written` and
    // `unchanged` statuses — A skipped or failed project keeps its
    // previous sync state (MAIN-024, S7)". MAIN-027: the overall time
    // is the `finished_at` of the last `success` run — "For `partial`,
    // the overall time is not updated".
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::AgentsMd,
        None,
    );

    // Run 1: the scheme-B target is missing, so B is skipped while A
    // and C are written.
    let first = run_sync(&world, None);
    assert_eq!(statuses(&first), ["written", "skipped", "written"]);
    let a1 = stamps(&world, 0);
    let c1 = stamps(&world, 2);
    assert_stamped_in_run(a1.0.as_deref(), &first, "the written scheme-A project");
    assert_stamped_in_run(c1.0.as_deref(), &first, "the written scheme-C project");
    assert_eq!(
        stamps(&world, 1),
        (None, None),
        "the skipped project is never stamped"
    );
    assert_eq!(
        last_success(&world),
        None,
        "MAIN-027: a `partial` run is nobody's last successful sync"
    );

    // Between the runs, outside the app: B gets a valid marked file,
    // and C's file is edited.
    write(&world.project(1).target, b_file(B_OLD_BLOCK));
    let c_external = b"Changed outside the app.\n".to_vec();
    write(&world.project(2).target, &c_external);

    // Run 2 through the command's own seam: C's write refuses (the
    // §15.1 fault-injection row — a refusing write), everything else
    // is the production pipeline.
    let refusing_c = Arc::new(
        |target: &Path, contents: &[u8]| -> Result<WrittenFile, AtomicWriteError> {
            if target
                .file_name()
                .is_some_and(|name| name == "AGENTS.project.md")
            {
                Err(AtomicWriteError::WriteFailed(WriteFailed {
                    step: WriteStep::Replace,
                    path: target.to_path_buf(),
                    source: std::io::Error::other("injected by the test"),
                    cleanup: None,
                }))
            } else {
                eunomia_fs::atomic::write_target_file_anchored(target, contents)
            }
        },
    );
    let seams = SyncRunSeams {
        backup: Arc::new(eunomia_fs::backup::backup_target_file),
        write: refusing_c,
        abort_clock: SyncRunSeams::production().abort_clock,
        progress_clock: SyncRunSeams::production().progress_clock,
    };
    let second = completed(
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            world.app.handle().clone(),
            None,
            CancelToken::new(),
            seams,
        ))
        .expect("the run must answer Ok"),
    );
    assert_eq!(second.verdict, "partial");
    assert_eq!(statuses(&second), ["unchanged", "written", "failed"]);
    assert_eq!(
        second.projects[2].error_code.as_deref(),
        Some("E_WRITE_FAILED"),
        "§10: a refused write is `E_WRITE_FAILED`"
    );
    let a2 = stamps(&world, 0);
    let b2 = stamps(&world, 1);
    let c2 = stamps(&world, 2);
    assert_eq!(
        a2.0.as_deref(),
        second.finished_at.as_deref(),
        "§9.4 phase 4 step 1: an unchanged project is stamped with the run's time"
    );
    assert_eq!(a2.1, a1.1, "the build never changed");
    assert_stamped_in_run(b2.0.as_deref(), &second, "the written scheme-B project");
    assert_eq!(
        c2, c1,
        "OUT-020: a failed project keeps its previous sync state"
    );
    assert_eq!(
        read(&world.project(2).target),
        c_external,
        "§9.5 step 7: the original stays unchanged"
    );
    assert_eq!(
        backup_bytes(&world, 2),
        [c_external],
        "§9.4 phase 3 step 3: the backup stays"
    );
    assert_eq!(last_success(&world), None, "MAIN-027: still `partial`");

    // Run 3 — the production seams: everything converges, and the
    // overall time follows the first `success`.
    let third = run_sync(&world, None);
    assert_eq!(third.verdict, "success");
    assert_eq!(statuses(&third), ["unchanged", "unchanged", "written"]);
    assert_eq!(
        stamps(&world, 0).0.as_deref(),
        third.finished_at.as_deref(),
        "the unchanged scheme-A project"
    );
    assert_eq!(
        stamps(&world, 1).0.as_deref(),
        third.finished_at.as_deref(),
        "the unchanged scheme-B project"
    );
    assert_stamped_in_run(
        stamps(&world, 2).0.as_deref(),
        &third,
        "the written scheme-C project",
    );
    assert_eq!(last_success(&world), third.finished_at);

    // Run 4 — a project that WAS stamped skips: scheme B's target is
    // replaced, outside the app, by a file without a marker pair. The
    // skipped half of OUT-020 is only a promise while the previous
    // state is not empty — an unstamped project has nothing to keep.
    let b_stamped = stamps(&world, 1);
    assert!(b_stamped.0.is_some(), "the premise: scheme B is stamped");
    const B_MARKERLESS: &[u8] = b"No markers any more.\n";
    write(&world.project(1).target, B_MARKERLESS);
    let fourth = run_sync(&world, None);
    assert_eq!(fourth.verdict, "partial");
    assert_eq!(
        statuses(&fourth),
        ["unchanged", "skipped", "unchanged"],
        "the refused scheme-B file beside two unchanged ones"
    );
    assert_eq!(
        stamps(&world, 1),
        b_stamped,
        "OUT-020: a skipped project keeps its previous sync state"
    );
    assert_eq!(
        read(&world.project(1).target),
        B_MARKERLESS,
        "nothing is written into the refused file"
    );
    assert_eq!(
        stamps(&world, 0).0.as_deref(),
        fourth.finished_at.as_deref(),
        "the unchanged scheme-A project is stamped with the fourth run"
    );
    assert_eq!(
        last_success(&world),
        third.finished_at,
        "MAIN-027: the `partial` run does not move the overall time"
    );
}

#[test]
fn an_aborted_run_stamps_the_abort_clock_and_never_moves_the_last_success() {
    // T-346's characterization pin, executable for the first time
    // (D-197): an interrupted run — the cancel checkpoint's stop, the
    // D-131 tail shape — stamps its row with the ABORT's OWN instant
    // (D-185's semantics, now observable through the command), and
    // MAIN-027's derived read (§9.4 phase 4 step 4: the last `success`
    // run's `finished_at`) is UNMOVED, as is the project's OUT-020
    // stamp: nothing about an aborted run claims a sync.
    //
    // The seam makes the pause MEASURABLE without a sleep: the abort
    // clock answers a fixed instant far from the first run's, so a
    // stamp derived from the run's own clock, from the real clock, or
    // absent entirely all fail the equality.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::AgentsMd,
        Some(B_OLD_BLOCK),
    );

    // Run 1 — success: MAIN-027's baseline is this run's own stamp.
    // (The scheme-B target is fenced in by hand — `Some(B_OLD_BLOCK)` —
    // so nothing skips and the first run IS a success.)
    let first = run_sync(&world, None);
    assert_eq!(first.verdict, "success");
    let baseline = last_success(&world);
    assert_eq!(
        baseline, first.finished_at,
        "the success run IS the overall time (§9.4 phase 4 step 4)"
    );
    // A WRITTEN project is stamped by phase 3 with its own instant —
    // the run stamp is phase 4's — so the house window helper, not an
    // equality. Every project's pair is captured per index: the build
    // hashes differ per project, so no single snapshot can stand for
    // all three.
    let stamped: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();
    assert_stamped_in_run(
        stamped[0].0.as_deref(),
        &first,
        "the written scheme-A project",
    );

    // Run 2 — the PRE-LATCHED token: steps 1–3 consult nothing, step 4
    // is the one check point, so the stop lands deterministically
    // before the backups; no timing, no sleep. The injected instant is
    // run 1's stamp plus one second: distinct from everything the run
    // could otherwise produce, and AFTER its own started_at, a state
    // production could hold.
    let cancel = CancelToken::new();
    cancel.cancel();
    let abort_instant = Timestamp::from_str(first.finished_at.as_deref().expect("run 1 finished"))
        .expect("run 1's stamp parses")
        + std::time::Duration::from_secs(1);
    let expected_stamp = abort_instant.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let seams = SyncRunSeams {
        backup: Arc::new(eunomia_fs::backup::backup_target_file),
        write: Arc::new(eunomia_fs::atomic::write_target_file_anchored),
        abort_clock: Arc::new(move || abort_instant),
        progress_clock: SyncRunSeams::production().progress_clock,
    };
    let second = completed(
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            world.app.handle().clone(),
            None,
            cancel,
            seams,
        ))
        .expect("the aborted run answers Ok: the user asked for this"),
    );

    assert_eq!(
        second.verdict, "aborted",
        "the cancel checkpoint's stop is the row's own verdict"
    );
    assert_eq!(
        second.finished_at.as_deref(),
        Some(expected_stamp.as_str()),
        "the aborted row is stamped with the SEAM's instant, verbatim"
    );
    assert_eq!(
        statuses(&second),
        ["unchanged"; 3],
        "the D-131 tail: phase 1's verdict rows stay as phase 1 wrote them — nothing \
         was backed up or written (the backups never started)"
    );
    assert_eq!(
        last_success(&world),
        baseline,
        "MAIN-027: an aborted run does not move the overall time"
    );
    for (index, before_run) in stamped.iter().enumerate() {
        assert_eq!(
            stamps(&world, index),
            *before_run,
            "OUT-020: an aborted run leaves project {index}'s sync state alone"
        );
    }
}

// ---- the §15.2 failure rows: a refusing backup, the copy limit (T-127) ----

#[test]
fn a_backup_failure_of_the_second_of_three_files_changes_no_file_sweeps_the_created_copies_and_aborts_the_run()
 {
    // T-F1 — "The backup of the second of three files is not created"
    // → "None of the three files is changed, created copies are
    // deleted, run status `aborted`" (§15.2; §15.4's DoD 11/12 row →
    // "Integration, T-F1"; OUT-006/OUT-019: "An error in even one
    // backup cancels writing in all projects of the run"; BKP-005/
    // BKP-009). The N-th-copy failure itself — the partial bytes, the
    // retrier's cleanup handshake — is the fs crate's own
    // fault-injection suite's pin (`eunomia-fs/tests/
    // fault_injection.rs`), and the abort's envelope fields and
    // journal entry are the phase-2 suite's and the ipc census's;
    // this test is the RUN-level sweep: three real projects, one
    // aborted run through the real command, judged by the files and
    // rows the spec makes observable.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    // All three targets hold the user's old bytes, so every project
    // is eligible for a copy — the premise of "the second of three
    // files".
    let a_old = b"Hand-written AGENTS.md of the team.\n".to_vec();
    let c_old = b"Hand-written project file of the team.\n".to_vec();
    write(&world.project(0).target, &a_old);
    write(&world.project(2).target, &c_old);

    // The prepare run: one success, one copy per project — the copies
    // that PREDATE the failing run (BKP-005: "Copies created in this
    // run are deleted" — the sweep's selectivity gets its own
    // assertion below).
    let prepared = run_sync(&world, None);
    assert_eq!(prepared.verdict, "success");
    assert_eq!(statuses(&prepared), ["written", "written", "written"]);
    let pre_run_copies: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    for (index, copies) in pre_run_copies.iter().enumerate() {
        assert_eq!(
            copies.len(),
            1,
            "project {index}: the prepare run copied the old bytes"
        );
    }

    // The external edits: every target now differs from BOTH the
    // build and its last copy — no dedup claim, three fresh copies
    // to make — and the files carry bytes an unguarded phase 3 would
    // overwrite, which is what "none of the three files is changed"
    // has teeth against.
    let a_external = b"Edited by hand before the failing sync.\n".to_vec();
    let b_external = text_of(&read(&world.project(1).target), "scheme B")
        .replace("Yak text.", "Yak text, edited by hand.")
        .into_bytes();
    let c_external = b"Changed outside before the failing sync.\n".to_vec();
    write(&world.project(0).target, &a_external);
    write(&world.project(1).target, &b_external);
    write(&world.project(2).target, &c_external);
    let files_before = all_targets(&world);
    let modified_before: Vec<SystemTime> = world
        .projects
        .iter()
        .map(|project| modified_of(&project.target))
        .collect();
    let stamps_before: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();
    let overall_before = last_success(&world);
    assert_eq!(
        overall_before, prepared.finished_at,
        "the premise: the prepare run is the last success"
    );

    // The seam: the copy operation delegates to the production one
    // and refuses the SECOND of the three calls — the second
    // project's copy, `ENOSPC` (the out-of-space member of §15.1's
    // fault-injection family, the phase-2 suite's own shape). The
    // first copy lands on disk for real — its path is recorded so
    // the sweep's subject is observed directly, not inferred from
    // what is absent; the third call never happens (§9.4 phase 2's
    // loop stops at the first error).
    let calls = AtomicUsize::new(0);
    let created = Arc::new(std::sync::Mutex::new(None::<PathBuf>));
    let created_slot = Arc::clone(&created);
    let failing_second = Arc::new(
        move |target: &BackupTarget<'_>| -> Result<BackupOutcome, BackupError> {
            if calls.fetch_add(1, Ordering::Relaxed) + 1 == 2 {
                return Err(BackupError::CopyFailed {
                    path: PathBuf::from("/data/backups/second/x.bak"),
                    source: std::io::Error::from_raw_os_error(28),
                    cleanup: None,
                });
            }
            let outcome = eunomia_fs::backup::backup_target_file(target)?;
            if let BackupOutcome::Created(copy) = &outcome {
                *created_slot
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(copy.path.clone());
            }
            Ok(outcome)
        },
    );
    let seams = SyncRunSeams {
        backup: failing_second,
        write: Arc::new(eunomia_fs::atomic::write_target_file_anchored),
        abort_clock: SyncRunSeams::production().abort_clock,
        progress_clock: SyncRunSeams::production().progress_clock,
    };
    let refusal = tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
        world.app.handle().clone(),
        None,
        CancelToken::new(),
        seams,
    ))
    .expect_err("§9.4 phase 2 step 2: the copy error aborts the run");

    // The refusal is the typed envelope — DoD 12's "backup failure
    // blocks writing" is the command answering `Err`, never a
    // summary — and the ORIGINAL error's facts survive the command's
    // best-effort wrapper (P3-4: the row was already terminal, so
    // the wrapper hands the error back unchanged).
    assert_eq!(refusal.code, ErrorCode::BackupFailed);
    assert_eq!(
        refusal.details.as_ref().and_then(|facts| facts.os_code),
        Some(28),
        "the envelope's OS fact came through the command unchanged"
    );
    // WHICH file failed — the envelope's own params (BKP-005's
    // "project" and "path"): the SECOND project in `sort_order`, the
    // one whose copy call the seam refused. A copy loop that visited
    // the projects in any other order fails here.
    assert_eq!(
        refusal.params.get("project").map(String::as_str),
        Some("Project 2"),
        "the failing copy is the second project's — the copy loop's own order"
    );
    let second_target = eunomia_fs::paths::canonicalize(&world.project(1).target)
        .expect("the target canonicalizes");
    assert_eq!(
        refusal.params.get("path").map(String::as_str),
        Some(second_target.to_str().expect("the canonical path is UTF-8")),
        "the failing copy's source is the second project's target"
    );

    // None of the three files is changed: the external bytes — and
    // their modification times — are exactly what the user left.
    assert_eq!(
        all_targets(&world),
        files_before,
        "T-F1: none of the three files is changed"
    );
    for (index, before) in modified_before.iter().enumerate() {
        assert_eq!(
            modified_of(&world.project(index).target),
            *before,
            "project {index}: not even rewritten with the same bytes"
        );
    }

    // Created copies are deleted; the copies predating the run are
    // never touched. Project 0's copy of THIS run was made and then
    // swept — observed directly: the seam recorded the copy the
    // first call created (a real creation, not a dedup), and that
    // exact file is gone. Project 1's copy failed before any full
    // copy existed; project 2's never started.
    let created_path = created
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
    let created_path =
        created_path.expect("the first call CREATED a copy — the sweep had a subject");
    assert!(
        !created_path.is_file(),
        "the copy this run created is deleted (was at {})",
        created_path.display()
    );
    for (index, before) in pre_run_copies.iter().enumerate() {
        assert_eq!(
            backup_bytes(&world, index),
            *before,
            "project {index}: this run's copy is swept, the pre-run copy stays"
        );
    }

    // The run row: `aborted` with the §10 literal — the newest
    // terminal attempt, exactly the row the panel would read back.
    let attempt = last_attempt_of(&world);
    assert_eq!(
        attempt.status.as_str(),
        "aborted",
        "T-F1: run status `aborted`"
    );
    assert_eq!(
        attempt.error_code.as_deref(),
        Some("E_BACKUP_FAILED"),
        "the aborted row carries the §10 code"
    );
    assert!(
        attempt.finished_at.is_some(),
        "the abort stamped the run's end"
    );

    // No project claims anything happened: every row reads
    // `not_started` — no `written`, no `unchanged`, nothing a later
    // `sync_last_result` could read as a sync. (In this fixture
    // phase 1 left the three `ready` projects' rows `not_started`
    // already, so the §9.4 phase 2 step 2 reset rewrites nothing
    // here — its own rewrite is the phase-2 suite's pin; what THIS
    // row set proves is the panel-visible outcome of the aborted
    // run.)
    assert_eq!(
        run_project_statuses(&world, &attempt.id),
        ["not_started"; 3],
        "no project row claims an outcome"
    );

    // OUT-020 / MAIN-027: the failure path touches no sync state —
    // the prepare run's stamps and overall time are exactly where it
    // left them.
    for (index, before) in stamps_before.iter().enumerate() {
        assert_eq!(
            stamps(&world, index),
            *before,
            "project {index}: the aborted run moved no last-sync state"
        );
    }
    assert_eq!(
        last_success(&world),
        overall_before,
        "MAIN-027: the aborted run is nobody's last successful sync"
    );
}

#[test]
fn a_backup_limit_of_three_keeps_exactly_the_last_three_copies_after_five_syncs_with_changes() {
    // T-F10 — "Backup limit 3 and five syncs with changes: The last
    // 3 copies remain" (§15.2; §15.4's DoD 16 row → "T-F10";
    // BKP-003/BKP-006: "Up to N copies are kept per `project and
    // file` pair (10 by default). The oldest extra ones are deleted
    // after the run finishes … With N=3, three copies remain after
    // five syncs"; §6.4: a copy deleted by the limit gets the
    // `pruned` record). The store's own retention suite pins the
    // sweep's semantics over seeded records; this test is the
    // RUN-level flow: the limit is stored through the §6.5 settings
    // writer — the same `backup.retention` cell phase 4's transaction
    // reads — and five real runs make real copies and prune for
    // real.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    let a_initial = b"Hand-written AGENTS.md, round zero.\n".to_vec();
    let c_initial = b"Hand-written project file, round zero.\n".to_vec();
    write(&world.project(0).target, &a_initial);
    write(&world.project(2).target, &c_initial);
    set_setting(&world, SettingKey::BackupRetention, SettingValue::Int(3));

    // Five syncs with changes. The first sync's change is the
    // initial bytes themselves (every target differs from the
    // build); each later round's change is an external edit,
    // distinct from every copy before it, so no dedup claim blurs
    // the count (BKP-010 — a source equal to its last checked copy
    // would create nothing).
    let first = run_sync(&world, None);
    assert_eq!(first.verdict, "success");
    assert_eq!(statuses(&first), ["written", "written", "written"]);

    let mut edits: Vec<[Vec<u8>; 3]> = Vec::new();
    for round in 1..=4 {
        let a_edit = format!("External edit of AGENTS.md, round {round}.\n").into_bytes();
        let b_edit = text_of(&read(&world.project(1).target), "scheme B")
            .replace("Yak text.", &format!("Yak text, round {round}."))
            .into_bytes();
        let c_edit = format!("External edit of the project file, round {round}.\n").into_bytes();
        write(&world.project(0).target, &a_edit);
        write(&world.project(1).target, &b_edit);
        write(&world.project(2).target, &c_edit);
        edits.push([a_edit, b_edit, c_edit]);
        let summary = run_sync(&world, None);
        assert_eq!(
            summary.verdict, "success",
            "round {round}: a run with changes"
        );
        assert_eq!(
            statuses(&summary),
            ["written", "written", "written"],
            "round {round}: the edit is a change, the sync writes all three"
        );
        if round == 3 {
            // BKP-003's "after the run finishes" is every run's
            // finish, not the last one's: after the fourth sync each
            // pair already holds exactly the newest three copies,
            // and the oldest record is already `pruned`.
            for index in 0..3 {
                assert_eq!(
                    backup_records_of(&world, index)
                        .iter()
                        .map(|record| record.status.as_str())
                        .collect::<Vec<_>>(),
                    ["ok", "ok", "ok", "pruned"],
                    "project {index}: after four syncs the sweep has already pruned the oldest"
                );
                assert_eq!(
                    backup_bytes(&world, index).len(),
                    3,
                    "project {index}: three copies on disk after four syncs"
                );
            }
        }
    }

    // The last 3 copies remain — the NEWEST three: the copies the
    // third, fourth and fifth syncs made of the edits rounds 2, 3
    // and 4 (the first sync's copy of the initial bytes and the
    // second sync's copy of round 1's edit were pruned), oldest
    // first — and the pairs' records agree: five rows, the two
    // oldest `pruned`, the three newest `ok`, and an `ok` row names
    // a file that is on disk while a `pruned` row's is gone (§6.4's
    // history, D-122's never-lying mark).
    let survivors: Vec<[&[u8]; 3]> = (0..3)
        .map(|index| {
            [
                edits[1][index].as_slice(),
                edits[2][index].as_slice(),
                edits[3][index].as_slice(),
            ]
        })
        .collect();
    for (index, expected) in survivors.iter().enumerate() {
        let what = format!("project {index}");
        assert_eq!(
            backup_bytes(&world, index),
            *expected,
            "{what}: T-F10 — the last 3 copies remain"
        );
        let records = backup_records_of(&world, index);
        assert_eq!(
            records.len(),
            5,
            "{what}: one record per copy the five syncs made"
        );
        assert_eq!(
            records
                .iter()
                .map(|record| record.status.as_str())
                .collect::<Vec<_>>(),
            ["ok", "ok", "ok", "pruned", "pruned"],
            "{what}: the two oldest records are `pruned`, the three newest `ok`"
        );
        for record in &records {
            let on_disk = world.data_root().join(&record.backup_path).is_file();
            assert_eq!(
                on_disk,
                record.status == BackupRecordStatus::Ok,
                "{what}: an `ok` record's copy is on disk, a `pruned` record's is gone ({})",
                record.backup_path
            );
        }
    }
}

// ---- the §15.2 write-path rows: read-only, symlink, vanished folder,
// locked file (T-128) -------------------------------------------------------

#[test]
fn a_read_only_target_is_skipped_with_e_no_write_access_while_the_run_continues() {
    // T-F5 — "The target file is read-only" → "`skipped`,
    // `E_NO_WRITE_ACCESS`" (§15.2; §9.4 phase 1 step 3, OUT-007/008,
    // D-094; §10's row). The preflight half is the phase-1 suite's pin
    // (`a_read_only_target_is_skipped_and_the_run_continues` — the
    // probe's verdict, the healthy project readied), and the add-time
    // warning over the same flag is the ipc/scan suites' fact; what
    // no suite pinned is the RUN-level row the Expected cell spells:
    // the statuses and the §10 literal through the real command, the
    // untouched file, the backupless skip (phase 2 copies `ready`
    // projects' files — a skipped project gains nothing), and OUT-020's
    // kept-previous-state half, which only means something over a
    // non-empty previous state — hence the prepare run.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    // Old bytes on the two whole-file targets, so the prepare run
    // OVERWRITES rather than creates and every project holds exactly
    // one pre-run copy — the state the skip has to keep untouched.
    let a_old = b"Hand-written AGENTS.md of the team.\n".to_vec();
    let c_old = b"Hand-written project file of the team.\n".to_vec();
    write(&world.project(0).target, &a_old);
    write(&world.project(2).target, &c_old);
    // The prepare run: one success, one copy per project, every
    // project stamped — the state the skip has to keep.
    let prepared = run_sync(&world, None);
    assert_eq!(prepared.verdict, "success");
    assert_eq!(statuses(&prepared), ["written", "written", "written"]);
    let kept: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();
    let pre_run_copies: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    for (index, copies) in pre_run_copies.iter().enumerate() {
        assert_eq!(
            copies.len(),
            1,
            "project {index}: the prepare run copied the old bytes"
        );
    }

    // The external edits give every project something to write and
    // copy; then the middle target's read-only mark (std's portable
    // flag, the D-094 state the probe answers to).
    let a_external = b"Edited by hand before the read-only sync.\n".to_vec();
    let b_external = text_of(&read(&world.project(1).target), "scheme B")
        .replace("Yak text.", "Yak text, edited by hand.")
        .into_bytes();
    let c_external = b"Changed outside before the read-only sync.\n".to_vec();
    write(&world.project(0).target, &a_external);
    write(&world.project(1).target, &b_external);
    write(&world.project(2).target, &c_external);
    let modified_before = modified_of(&world.project(1).target);
    let _read_only = ReadOnlyMark::new(&world.project(1).target);

    let second = run_sync(&world, None);

    // The run's rows: a skipped project beside written ones is §9.4
    // phase 4 step 3's `partial`, and the skip carries its §10 code —
    // the literal the panel renders on the row.
    assert_eq!(second.verdict, "partial");
    assert_counters(&second, 3, 2, 0, 1, 0);
    assert_eq!(
        statuses(&second),
        ["written", "skipped", "written"],
        "T-F5: the read-only target's row reads `skipped`, the run continues"
    );
    assert_eq!(
        second.projects[1].error_code.as_deref(),
        Some("E_NO_WRITE_ACCESS"),
        "§10: the skip's code surfaces where the row contract spells it"
    );

    // The read-only file is untouched — the external bytes and their
    // modification time.
    assert_eq!(
        read(&world.project(1).target),
        b_external,
        "the read-only target keeps the user's bytes"
    );
    assert_eq!(
        modified_of(&world.project(1).target),
        modified_before,
        "the read-only target was not even rewritten"
    );

    // The skip backed nothing up: the skipped project's set is
    // exactly the prepare run's copy, the written two gained theirs.
    for index in 0..3 {
        let mut expected = pre_run_copies[index].clone();
        if index != 1 {
            expected.push([&a_external, &b_external, &c_external][index].clone());
        }
        assert_eq!(
            backup_bytes(&world, index),
            expected,
            "project {index}: the skipped project gains no copy, the written two gain theirs"
        );
    }

    // OUT-020: a skipped project keeps its previous sync state; the
    // written two are stamped with this run. MAIN-027: a `partial`
    // run is nobody's last successful sync.
    assert_eq!(
        stamps(&world, 1),
        kept[1],
        "OUT-020: the skipped project keeps its previous sync state"
    );
    assert_stamped_in_run(
        stamps(&world, 0).0.as_deref(),
        &second,
        "the written scheme-A project",
    );
    assert_stamped_in_run(
        stamps(&world, 2).0.as_deref(),
        &second,
        "the written scheme-C project",
    );
    assert_eq!(
        last_success(&world),
        prepared.finished_at,
        "MAIN-027: the overall time stays the prepare run's"
    );
}

#[cfg(unix)]
#[test]
fn a_symlinked_claude_md_target_writes_the_real_file_and_the_link_survives() {
    // T-F6 — "`CLAUDE.md` is a symlink to `AGENTS.md`" → "The write
    // goes to the real file; the link is kept" (§15.2; §9.4 phase 1
    // step 2, D-092: the resolved write path is the real file behind
    // the link). The phase-1 suite pins the preflight half — the
    // resolution itself and the ALG-033 comparison reading the real
    // file through the link
    // (`a_symlinked_target_resolves_to_the_real_file`, also
    // cfg(unix)); this test is the run-level half: a REAL sync writes
    // the real file, and when the run is done the link is still a
    // link pointing at it. cfg(unix) like the phase-1 twin — creating
    // a Windows FILE symlink needs SeCreateSymbolicLinkPrivilege or
    // Developer Mode, and no Windows twin of this row exists: a
    // junction cannot alias a file, so the Windows shape is an open
    // gap (D-225's follow-up), not this suite's.
    let mut world = build(&[WriteSettings::plain(Scheme::A, BaseName::ClaudeMd)]);
    let real = world.project(0).root.join("AGENTS.md");
    let real_old = b"The team's hand-written AGENTS.md, behind the link.\n".to_vec();
    write(&real, &real_old);
    // The row's own fixture: `CLAUDE.md` — this project's target — is
    // a symlink to `AGENTS.md`.
    std::os::unix::fs::symlink("AGENTS.md", &world.project(0).target)
        .expect("creating the CLAUDE.md link must work");
    seed_standard_library(&world);
    let _events = go_live(&mut world);

    let before = Timestamp::now();
    let summary = run_sync(&world, None);
    let after = Timestamp::now();

    assert_eq!(summary.verdict, "success");
    assert_eq!(statuses(&summary), ["written"]);

    // The write went to the REAL file: `AGENTS.md` holds the build,
    // closed by the run's marker…
    let (managed, marker) = split_whole_file(&read(&real), "the real file behind the link");
    assert_eq!(managed, BODY, "ALG-020…022 built into the real file");
    assert_marker_within_run(&marker, before, after);
    // …and reading through the link sees the same bytes — the user's
    // editor, following `CLAUDE.md`, reads what the run wrote.
    assert_eq!(
        read(&world.project(0).target),
        read(&real),
        "the link resolves to the file the run wrote"
    );

    // The link is kept — still a symlink, still pointing at
    // `AGENTS.md`: the §9.5 replace hit the resolved path, never the
    // link's own directory entry.
    let link = fs::symlink_metadata(&world.project(0).target).expect("the link must be statable");
    assert!(
        link.file_type().is_symlink(),
        "T-F6: CLAUDE.md is still a symlink after the sync"
    );
    assert_eq!(
        fs::read_link(&world.project(0).target)
            .expect("the link's target must be readable")
            .to_string_lossy(),
        "AGENTS.md",
        "the link still points at the real file"
    );
    // And the run created nothing else: the repo holds its `.git`,
    // the real file, and the link.
    assert_eq!(
        entries_of(&world.project(0).root),
        [".git", "AGENTS.md", "CLAUDE.md"],
        "no file was created beside the real one and the link"
    );

    // The backup holds the pre-sync bytes — the old hand-written
    // `AGENTS.md`. (Which SPELLING phase 2 copied — the resolved path
    // or the link — is not observable here: through the link the
    // bytes read the same; the resolved-source contract is phase 2's
    // own docs' pin.) OUT-020 stamps the project — the real file was
    // written.
    assert_eq!(
        backup_bytes(&world, 0),
        [real_old],
        "one copy of the pre-sync bytes was made"
    );
    assert_stamped_in_run(
        stamps(&world, 0).0.as_deref(),
        &summary,
        "the project behind the symlinked target",
    );
}

#[test]
fn a_project_folder_deleted_between_preflight_and_the_write_fails_only_that_project() {
    // T-F7 — "The project folder is deleted between preflight and the
    // write" → "Project `failed`; the others continue" (§15.2; §9.4
    // phase 3 step 3: a failed write stops one project, never the
    // run). No synthetic error: preflight read the target and readied
    // it (phase 1), phase 2 copied it, and the write then discovers
    // the folder gone — a real ENOENT from the real §9.5 pipeline,
    // classified by the real table. The §10 row that classification
    // lands on is `E_WRITE_FAILED` (D-364: the anchored entry's walk
    // discovers the vanished chain and reports the anchor step's own
    // typed refusal; the Expected cell names no code, so the observed
    // one is the contract pinned here). The write seam is the
    // deterministic clock hand: its closure removes the folder at the
    // write call itself — after phase 2's copy has committed, before
    // any byte of this project's write moves — and then calls the
    // production write, which reports the truth.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    // The prepare run and the external edits — the T-F1 shape: every
    // target differs from both the build and its last copy, so the
    // failing run has a real copy to keep and real bytes it would
    // have replaced.
    let a_old = b"Hand-written AGENTS.md of the team.\n".to_vec();
    let c_old = b"Hand-written project file of the team.\n".to_vec();
    write(&world.project(0).target, &a_old);
    write(&world.project(2).target, &c_old);
    let prepared = run_sync(&world, None);
    assert_eq!(prepared.verdict, "success");
    let pre_run_copies: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    for (index, copies) in pre_run_copies.iter().enumerate() {
        assert_eq!(
            copies.len(),
            1,
            "project {index}: the prepare run copied the old bytes"
        );
    }
    let a_external = b"Edited by hand before the vanishing sync.\n".to_vec();
    let b_external = text_of(&read(&world.project(1).target), "scheme B")
        .replace("Yak text.", "Yak text, edited by hand.")
        .into_bytes();
    let c_external = b"Changed outside before the vanishing sync.\n".to_vec();
    write(&world.project(0).target, &a_external);
    write(&world.project(1).target, &b_external);
    write(&world.project(2).target, &c_external);
    let kept: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();

    // The seam: the second project's write call deletes its folder
    // first — the resolved path identifies the project, so the loop's
    // order cannot fake the fixture.
    let vanished_root = world.project(1).root.clone();
    let vanished_target = eunomia_fs::paths::canonicalize(&world.project(1).target)
        .expect("the target canonicalizes");
    let deleting_write = Arc::new(
        move |target: &Path, contents: &[u8]| -> Result<WrittenFile, AtomicWriteError> {
            if target == vanished_target {
                fs::remove_dir_all(&vanished_root)
                    .expect("the fixture folder must delete at the seam");
            }
            eunomia_fs::atomic::write_target_file_anchored(target, contents)
        },
    );
    let seams = SyncRunSeams {
        backup: Arc::new(eunomia_fs::backup::backup_target_file),
        write: deleting_write,
        abort_clock: SyncRunSeams::production().abort_clock,
        progress_clock: SyncRunSeams::production().progress_clock,
    };
    let second = completed(
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            world.app.handle().clone(),
            None,
            CancelToken::new(),
            seams,
        ))
        .expect("§9.4 phase 3 step 3: a failed write stops one project, never the run"),
    );

    // The row: the vanished project `failed`, the run continued —
    // written projects on BOTH sides of the failure — and the verdict
    // is §9.4 phase 4 step 3's `partial`.
    assert_eq!(second.verdict, "partial");
    assert_counters(&second, 3, 2, 0, 0, 1);
    assert_eq!(
        statuses(&second),
        ["written", "failed", "written"],
        "T-F7: the vanished project fails, the others continue"
    );
    assert_eq!(
        second.projects[1].error_code.as_deref(),
        Some("E_WRITE_FAILED"),
        "§10: a vanished folder is the anchor walk's own refusal (ENOENT, the D-364 fold)"
    );

    // The others really were written: their files hold the build.
    for index in [0, 2] {
        let (managed, _) =
            split_whole_file(&read(&world.project(index).target), "a continuing project");
        assert_eq!(managed, BODY, "project {index}: the build was laid down");
    }

    // This run's copy of the vanished project's file SURVIVES the
    // failed write — phase 2's committed history is not phase 3's to
    // touch (§9.4 phase 3 step 3) — and every written project's set
    // gained its copy.
    for index in 0..3 {
        let mut expected = pre_run_copies[index].clone();
        expected.push([&a_external, &b_external, &c_external][index].clone());
        assert_eq!(
            backup_bytes(&world, index),
            expected,
            "project {index}: this run's copy stays — the failed write deletes nothing"
        );
    }

    // OUT-020: the failed project keeps its previous sync state; the
    // written two are stamped with this run.
    assert_eq!(
        stamps(&world, 1),
        kept[1],
        "OUT-020: the failed project keeps its previous sync state"
    );
    assert_stamped_in_run(
        stamps(&world, 0).0.as_deref(),
        &second,
        "the written scheme-A project",
    );
    assert_stamped_in_run(
        stamps(&world, 2).0.as_deref(),
        &second,
        "the written scheme-C project",
    );
}

#[test]
fn a_locked_target_fails_its_project_with_e_file_locked_and_the_backup_stays() {
    // T-F8 — "The file is locked by an editor (Windows)" → "3
    // retries, then `E_FILE_LOCKED`; backup kept" (§15.2; §10's
    // `E_FILE_LOCKED` row; §9.5 step 4's 100/300/900 ms schedule;
    // §9.4 phase 3 step 3). The LADDER is eunomia-fs's three-level
    // pin (D-099): the loop's mechanics against injected refusals,
    // the simulated exhaustion driving the REAL schedule on every
    // platform (atomic.rs's own suite and
    // `eunomia-fs/tests/fault_injection.rs`), and the REAL Windows
    // criterion — an editor's handle without FILE_SHARE_DELETE — on
    // the CI Windows leg
    // (`a_target_open_without_share_delete_is_retried_then_file_locked`).
    // What no suite pinned is the RUN-level half: what the app does
    // when the exhausted ladder's typed refusal comes back — the row,
    // the code, the retry count riding the row's message, the kept
    // backup, the continued run. The write seam answers that typed
    // refusal directly (the app layer's honest injector, the
    // E_WRITE_FAILED precedent): the exact endgame the real ladder
    // produces — `retries: 3`, the last refusal carrying the lock
    // code (32 — ERROR_SHARING_VIOLATION on Windows, the number
    // atomic.rs spells the simulated channel with; on the Unix legs
    // the literal is only the carried marker) — with everything else
    // production. The real editor lock inside a real run stays the
    // Windows manual smoke item.
    let (world, _library, _events) = three_scheme_world(
        BaseName::AgentsMd,
        BaseName::ClaudeMd,
        BaseName::ClaudeMd,
        Some(B_OLD_BLOCK),
    );
    // The prepare run and the external edits, the same shape as T-F7.
    let a_old = b"Hand-written AGENTS.md of the team.\n".to_vec();
    let c_old = b"Hand-written project file of the team.\n".to_vec();
    write(&world.project(0).target, &a_old);
    write(&world.project(2).target, &c_old);
    let prepared = run_sync(&world, None);
    assert_eq!(prepared.verdict, "success");
    let pre_run_copies: Vec<Vec<Vec<u8>>> =
        (0..3).map(|index| backup_bytes(&world, index)).collect();
    let a_external = b"Edited by hand before the locked sync.\n".to_vec();
    let b_external = text_of(&read(&world.project(1).target), "scheme B")
        .replace("Yak text.", "Yak text, edited by hand.")
        .into_bytes();
    let c_external = b"Changed outside before the locked sync.\n".to_vec();
    write(&world.project(0).target, &a_external);
    write(&world.project(1).target, &b_external);
    write(&world.project(2).target, &c_external);
    let modified_before = modified_of(&world.project(1).target);
    let kept: Vec<Stamps> = (0..3).map(|index| stamps(&world, index)).collect();

    // The seam: the second project's write answers the exhausted
    // ladder's typed refusal — identified by the resolved path, so
    // the loop's order cannot fake the fixture.
    let locked_target = eunomia_fs::paths::canonicalize(&world.project(1).target)
        .expect("the target canonicalizes");
    let locked_refusal = Arc::new(
        move |target: &Path, contents: &[u8]| -> Result<WrittenFile, AtomicWriteError> {
            if target == locked_target {
                Err(AtomicWriteError::FileLocked(FileLockedFailure {
                    path: target.to_path_buf(),
                    // Code 32 is ERROR_SHARING_VIOLATION on Windows —
                    // the number atomic.rs spells the simulated lock
                    // channel with. On the Unix legs the same literal
                    // is only the carried marker: nothing interprets
                    // the raw code here, the typed variant and its
                    // Display are platform-neutral.
                    source: std::io::Error::from_raw_os_error(32),
                    cleanup: None,
                }))
            } else {
                eunomia_fs::atomic::write_target_file_anchored(target, contents)
            }
        },
    );
    let seams = SyncRunSeams {
        backup: Arc::new(eunomia_fs::backup::backup_target_file),
        write: locked_refusal,
        abort_clock: SyncRunSeams::production().abort_clock,
        progress_clock: SyncRunSeams::production().progress_clock,
    };
    let second = completed(
        tauri::async_runtime::block_on(crate::sync::run::sync_run_with(
            world.app.handle().clone(),
            None,
            CancelToken::new(),
            seams,
        ))
        .expect("§9.4 phase 3 step 3: a failed write stops one project, never the run"),
    );

    // The row: the locked project `failed` with `E_FILE_LOCKED`, the
    // run continued past it, and the verdict is `partial`.
    assert_eq!(second.verdict, "partial");
    assert_counters(&second, 3, 2, 0, 0, 1);
    assert_eq!(
        statuses(&second),
        ["written", "failed", "written"],
        "§9.4 phase 3 step 3: the locked file fails its project, the others continue"
    );
    assert_eq!(
        second.projects[1].error_code.as_deref(),
        Some("E_FILE_LOCKED"),
        "T-F8: the exhausted ladder's refusal is the row's §10 code"
    );
    // The retry count rides the row's message — the observable the
    // panel renders; the schedule itself is eunomia-fs's pin.
    assert!(
        second.projects[1]
            .error_message
            .as_deref()
            .is_some_and(|message| message.contains("3 retries failed")),
        "the row's message carries the ladder's own count, got {:?}",
        second.projects[1].error_message
    );

    // The editor's file is intact — the bytes and their modification
    // time (§9.5: a refused replace leaves the original alone).
    assert_eq!(
        read(&world.project(1).target),
        b_external,
        "the locked target keeps its bytes"
    );
    assert_eq!(
        modified_of(&world.project(1).target),
        modified_before,
        "the locked target was not even rewritten"
    );

    // Backup kept: this run's copy of the locked file SURVIVES the
    // failed write — phase 2's committed history — and every written
    // project's set gained its copy.
    for index in 0..3 {
        let mut expected = pre_run_copies[index].clone();
        expected.push([&a_external, &b_external, &c_external][index].clone());
        assert_eq!(
            backup_bytes(&world, index),
            expected,
            "project {index}: this run's copy stays — the failed write deletes nothing"
        );
    }

    // OUT-020: the failed project keeps its previous sync state; the
    // written two are stamped with this run.
    assert_eq!(
        stamps(&world, 1),
        kept[1],
        "OUT-020: the failed project keeps its previous sync state"
    );
    assert_stamped_in_run(
        stamps(&world, 0).0.as_deref(),
        &second,
        "the written scheme-A project",
    );
    assert_stamped_in_run(
        stamps(&world, 2).0.as_deref(),
        &second,
        "the written scheme-C project",
    );
}
