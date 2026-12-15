//! Acceptance pins for the `AppError` export (spec §7.10, §10; T-013).
//!
//! `AppError` reaches `src/bindings.ts` through the tauri-specta
//! builder's `typ` registration in `lib.rs` — not through a command
//! signature (no registered command exists yet; see the `errors.rs`
//! module docs).
//! These pins hold that export to the task's acceptance criteria:
//!
//! - the committed `src/bindings.ts` (embedded at compile time, like
//!   every file pin in `config_tests.rs`) exports the `AppError` type
//!   with its four §7.10 fields and **all twenty-two** registry code
//!   literals — and no other `E_*` literal, so the one remaining P1
//!   code of the §10 table (`E_IMPORT_INVALID`) stays out of the
//!   registry until its own task adds it;
//! - `lib.rs` keeps the `typ` registration wired (without it, the export
//!   test would silently *rewrite* the committed bindings to a version
//!   without the type — this pin is what turns that rewrite red).
//!
//! The literals below are spelled from the spec §10 table, never derived
//! from the enum — the same mutation-honesty as the `errors.rs` and
//! `logging.rs` suites.

/// The twenty-two registry error-code literals (spec §10: the T-013
/// card's twenty plus `E_RESTORE_SOURCE_MISSING`, whose row the P0
/// export `backup_save` turned on — BKP-012, T-353 — and `E_INTERNAL`,
/// the join-panic refusal class — T-658/D-645), in table order.
/// Test-side registry: the enum↔literal mapping is behavior-tested
/// in `errors.rs`; this list pins the *exported* form.
const MVP_CODE_LITERALS: [&str; 22] = [
    "E_SYNC_RUNNING",
    "E_NOT_A_REPO",
    "E_PROJECT_UNAVAILABLE",
    "E_NO_WRITE_ACCESS",
    "E_TARGET_IS_DIR",
    "E_TARGET_BROKEN_LINK",
    "E_TARGET_OUTSIDE_ROOT",
    "E_MARKERS_INVALID",
    "E_NOT_UTF8",
    "E_BACKUP_FAILED",
    "E_DISK_FULL",
    "E_FILE_LOCKED",
    "E_WRITE_FAILED",
    "E_VERIFY_FAILED",
    "E_CONTENT_RESERVED",
    "E_VALIDATION",
    "E_DB_LOCKED",
    "E_DB_CORRUPT",
    "E_DB_TOO_NEW",
    "E_RESTORE_SOURCE_MISSING",
    "E_UPDATE_FAILED",
    "E_INTERNAL",
];

/// The one §10 code that is still a P1 feature and therefore outside
/// the registry (module docs of `errors.rs`): library import. It
/// appears here as a literal precisely so its accidental addition
/// fails loudly instead of sliding in with an unrelated change.
/// (`E_RESTORE_SOURCE_MISSING` left this list with BKP-012/T-353 —
/// the export is its §10 row's P0 user.)
const P1_CODE_LITERALS: [&str; 1] = ["E_IMPORT_INVALID"];

/// Strips `/** ... */` doc comments from generated TypeScript. specta
/// exports the Rust doc comments, and they may contain `;`, `|` or even
/// quoted literals — prose that must not leak into the structural pins
/// below (the union block, for instance, is delimited by `;`, which the
/// `E_DB_CORRUPT` variant doc legitimately contains).
fn strip_ts_doc_comments(bindings: &str) -> String {
    let mut stripped = String::with_capacity(bindings.len());
    let mut rest = bindings;
    while let Some(start) = rest.find("/**") {
        stripped.push_str(&rest[..start]);
        match rest[start..].find("*/") {
            Some(end) => rest = &rest[start + end + 2..],
            // Unterminated doc comment: drop the rest (generated output
            // never has one; this keeps the helper total anyway).
            None => return stripped,
        }
    }
    stripped.push_str(rest);
    stripped
}

#[test]
fn bindings_export_the_app_error_type_with_all_twenty_two_codes() {
    // Arrange: the committed bindings file, embedded at compile time.
    let bindings = include_str!("../../src/bindings.ts");

    // Assert: the type itself is exported with its §7.10 field set
    // under the spec spellings (snake_case, exactly as §7.10 names
    // them), together with its nested types. specta-typescript emits
    // each struct as a `_Serialize | _Deserialize` pair (the two sides
    // differ on optional fields), so the pins use the emitted forms.
    for marker in [
        "export type AppError = ",
        "export type ErrorCode = ",
        "export type ErrorDetails = ",
        "code: ErrorCode",
        "message_key: string",
        "params: { [key in string]: string }",
        "details: ErrorDetails_Serialize | null",
        "details?: ErrorDetails_Deserialize | null",
    ] {
        assert!(
            bindings.contains(marker),
            "src/bindings.ts must contain `{marker}`: AppError is exported \
             through the specta builder's `typ` registration (spec §7.10)"
        );
    }

    // Assert: every registry code literal is present in the exported
    // `ErrorCode` union — the frontend sees the full registry — and the
    // union holds exactly those twenty-two literals, pinning the set in
    // both directions (a removed or added code fails the count). The
    // union block is read from the doc-stripped text and delimited by
    // the union's own `;`, so prose in exported doc comments cannot
    // shift the boundary or the count.
    let stripped = strip_ts_doc_comments(bindings);
    let union_start = stripped
        .find("export type ErrorCode = ")
        .expect("the marker check above guarantees the ErrorCode union");
    let union = stripped[union_start..]
        .split(';')
        .next()
        .expect("the ErrorCode union is terminated by `;`");
    for literal in MVP_CODE_LITERALS {
        assert!(
            union.contains(&format!("\"{literal}\"")),
            "src/bindings.ts must contain the error code `{literal}` in \
             the ErrorCode union (spec §10 registry)"
        );
    }
    let count = union.match_indices("\"E_").count();
    assert_eq!(
        count, 22,
        "the ErrorCode union must carry exactly the twenty-two registry \
         error-code literals, found {count}"
    );
}

#[test]
fn the_p1_codes_stay_out_of_the_registry() {
    // Arrange & Act: the committed bindings file, embedded at compile
    // time, with the exported doc comments stripped — the same honesty
    // as the union pin: a doc comment that merely *mentions* a P1 code
    // must not trip this check for the wrong reason.
    let bindings = strip_ts_doc_comments(include_str!("../../src/bindings.ts"));

    // Assert: the one remaining P1 code of the §10 table (library
    // import) is not in the registry — the enum and the export must
    // both stay without it until its own task lands. (The count half
    // of the presence pin above already makes it impossible; this pin
    // names it so the failure explains itself.)
    for literal in P1_CODE_LITERALS {
        assert!(
            !bindings.contains(literal),
            "src/bindings.ts must not contain `{literal}` yet: it is a P1 \
             code (spec §10) and joins the registry with its own task — \
             see the `errors.rs` module docs"
        );
    }
}

#[test]
fn lib_registers_app_error_with_the_specta_builder() {
    // Arrange & Act: `lib.rs`, compile-time constant, with comments
    // stripped so prose about the registration cannot satisfy the pin
    // (the shared `config_tests.rs` helper).
    let lib = crate::config_tests::strip_comments(include_str!("lib.rs"));

    // Assert: the `typ` registration must appear exactly once, live.
    // Without it, `AppError` is unreachable from the export: the
    // `export_bindings_are_up_to_date` test would regenerate the
    // committed bindings *without* the type and stay green while doing
    // it — this pin is the tripwire that keeps the mechanism wired.
    assert_eq!(
        lib.matches(".typ::<errors::AppError>()").count(),
        1,
        "lib.rs must register AppError with the specta builder exactly \
         once via `.typ::<errors::AppError>()`: §7.10's error half of the \
         IPC contract reaches src/bindings.ts through it (D-003)"
    );
}

#[test]
fn the_d037_fallback_builder_has_one_spelling_in_the_workspace() {
    // The structural unity pin (D-274, the D-149 one-spelling law for
    // the D-037 fallback): the recorded fallback envelope is built by
    // ONE function, `errors::d037_fallback` — the six per-module
    // `(kind, message)` builders it replaced (`projects_fallback`,
    // four `library_fallback`s, `dirty_fallback`) were byte-identical
    // and drifted only by naming, which is how the family grew from
    // ~3 copies to 6 between audits; the `storage_fallback` mapper
    // folded beside them (the same envelope with the label
    // pre-bound). Arrange & Act: every workspace `.rs` source
    // (comments stripped — the shared reader, D-263's CRLF-safe
    // fold), with the `*_tests.rs` files exempt (cfg(test) code never
    // ships, and this pin's own needle text lives here). Two needles:
    // the family's exact SIGNATURE and the helper's exact kind line.
    // Both match parameter types, not names — a copy that renamed its
    // parameters would slip a signature needle, and that residual is
    // D-274's recorded boundary (round-1 P2-3); the kind-line needle
    // narrows it to copies that also kept the helper's exact body
    // spelling. Type or arity drift is a different shape entirely:
    // D-388 folded the fixed-label inline constructions of this
    // envelope into the helper, and D-423 folded that sweep's
    // residuals — what remains outside it is kept by RULING, not by
    // shape: the variable-code classifier is shape-different, not a
    // copy of this one (`retention.rs`'s single instance is the SAME
    // shape, kept by D-274's single-instance ruling, outside the
    // folding tasks' zones). The other recorded non-copy — the
    // no-message `SyncRunsJournalWrite` arm — went with T-609/
    // D-588's removal of the never-produced `SyncRunsError::Journal`
    // envelope; the home table below already records the closure.
    // The CONSTRUCTOR spelling (inline envelope bodies) has its own
    // pin below.
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let needles = [
        "kind: &str, message: &str) -> AppError",
        "os_kind: Some(kind.to_owned())",
    ];
    let mut home = Vec::new();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        let hits = needles
            .iter()
            .filter(|needle| stripped.contains(*needle))
            .count();
        if hits > 0 {
            home.push((file.clone(), hits));
        }
    }

    // Assert: exactly one builder spelling, and it lives in
    // `errors.rs` — the house for the error contract. A second hit is
    // a re-diverged local copy: put the change through the shared
    // builder instead (its doc comment names the lineage). Compared
    // as `PathBuf`s, never as separator-joined strings — a Windows
    // checkout builds both sides with `\` and a hardcoded `/` would
    // redden this pin on the windows-latest leg alone (the
    // round-1 P1-1 class; `config_tests.rs`'s capability walk
    // normalizes separators for the same reason).
    let expected = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("errors.rs");
    assert_eq!(
        home,
        vec![(expected, needles.len())],
        "the D-037 fallback builder must have exactly one spelling, in \
         errors.rs — a second copy of its signature or its exact kind \
         line is the drift class D-274 closed; route the arm through \
         `d037_fallback` instead"
    );
}

#[test]
fn no_inline_d037_envelope_construction_outside_the_recorded_homes() {
    // The structural constructor pin (D-423, the pin D-388's
    // follow-up card asked for): with the frozen-window and
    // out-of-zone residuals folded, an inline construction of the
    // D-037 envelope — `AppError::new(<…ErrorCode::DbLocked>)` —
    // exists in exactly one recorded home, `errors.rs` (the shared
    // builder itself). The second home T-591 closed:
    // `retention.rs`'s `unclassified_storage_shape` (the D-274
    // single-instance ruling) folded into `d037_fallback` with the
    // store seam; the third — `db.rs`'s no-message
    // `SyncRunsJournalWrite` arm — went with T-609/D-588's removal
    // of the never-produced `SyncRunsError::Journal` envelope (its
    // non-SQL fallback was the arm's unreachable tail; the fold
    // now routes a failing journal statement through `Sql` and the
    // shared classifier). Any OTHER production
    // spelling is the drift class the consolidation closed: route
    // the arm through `d037_fallback`. Arrange & Act: every
    // workspace `.rs` source (comments stripped — the shared
    // reader, D-263's CRLF-safe fold; DOC TEXT NEVER MATCHES, the
    // pin sees only code). The `*_tests.rs` files are exempt (the
    // house FILE-NAME rule — cfg(test) code never ships; it also
    // covers `sync_phase2_tests.rs`'s ad-hoc seed mappers, the
    // D-388 follow-up record). `logging.rs` is exempt only BELOW
    // its cfg(test) anchor (the `test_support` module's opening
    // line): the facade's fixtures build the envelope inline at
    // two dozen sites (the `test_support`/`tests` modules), but its
    // PRODUCTION region stays scanned — an envelope grown there
    // reddens this pin, and a moved anchor fails the pin loudly
    // (the panic below) instead of silently over-exempting.
    // Test code inside any OTHER scanned file is not exempt:
    // a future oracle there must route through `d037_fallback`,
    // never spell the constructor literally (the i32-unity pin's
    // same discipline). The needles are the two constructor
    // spellings the audits found (unqualified and
    // `crate::errors::`-qualified); a re-worded or re-bound
    // construction (`let code = ErrorCode::DbLocked; …`) slips —
    // the recorded blind spot the unity pin shares, though the
    // qualified needle catches the fully-qualified spelling inside
    // it too. The pin lives HERE (an exempt file) because its own
    // needle text must not live in a scanned file (D-274's round
    // against itself).
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let needles = [
        "AppError::new(ErrorCode::DbLocked)",
        "AppError::new(crate::errors::ErrorCode::DbLocked)",
    ];
    // `logging.rs`'s exemption anchor: the first of the file's two
    // cfg(test) modules (`test_support`, then `tests`). A LITERAL
    // anchor, not the first generic `#[cfg(test)]` (round-1 P3-2):
    // a generic cut fails SILENT — a future column-0 cfg(test)
    // module placed mid-file would exempt everything below it
    // without any assertion noticing — while a missing literal
    // anchor fails LOUD here, forcing the re-point as a conscious
    // edit. The anchor lives in this exempt suite, not in a scanned
    // file (the unity pin's rule).
    const LOGGING_TEST_ANCHOR: &str = "\n#[cfg(test)]\npub(crate) mod test_support";
    let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let expected = [(src.join("errors.rs"), 1)];
    let mut homes = Vec::new();
    for file in &files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(file).expect("a listed source file must be readable");
        let stripped = crate::config_tests::strip_comments(&text);
        // `logging.rs`: the production region is everything above
        // the anchor — the fixture modules below (test_support and
        // `mod tests`) are the recorded exemption, the region above
        // stays scanned. An indented `#[cfg(test)]` (a statement
        // inside a production function) is not the anchor and never
        // moves the cut.
        let region: &str = if file.ends_with("src-tauri/src/logging.rs") {
            match stripped.find(LOGGING_TEST_ANCHOR) {
                Some(at) => &stripped[..at],
                None => panic!(
                    "logging.rs's cfg(test) anchor moved — re-point the \
                     pin's cut (LOGGING_TEST_ANCHOR), do not widen it \
                     silently"
                ),
            }
        } else {
            &stripped
        };
        let hits: usize = needles
            .iter()
            .map(|needle| region.matches(*needle).count())
            .sum();
        if hits > 0 {
            homes.push((file.clone(), hits));
        }
    }

    // Assert: exactly the two recorded homes, one construction
    // each, in the walker's sorted order (compared as `PathBuf`s —
    // the Windows-separator rule the unity pin records). A third
    // entry, or a second construction in a home, is an inline
    // envelope that must route through `d037_fallback` instead
    // (T-591 folded the last recorded third home, retention.rs's
    // `unclassified_storage_shape`, into the helper with the store
    // seam).
    assert_eq!(
        homes, expected,
        "the D-037 envelope's inline constructor is allowed only in \
         its recorded homes (errors.rs's builder, db.rs's no-message \
         Journal arm) — anywhere else it is the drift class \
         D-274/D-388/D-423 closed; route the arm through \
         `d037_fallback` instead"
    );
}

/// The two D-628 unity pins' shared arrangement (T-633): every
/// workspace `.rs` source with its PRODUCTION text — `*_tests.rs`
/// files skipped (the house FILE rule: cfg(test) code never ships,
/// and the pins' own needles live there), files under a `tests/`
/// path component skipped (integration suites never ship either —
/// the FILE rule's directory twin; `crates/eunomia-fs/tests/`
/// carries lock-expects that are test-side by location), and each
/// remaining file read through the D-263 comment strip and the
/// cfg(test) item cutter (`strip_cfg_test_items`) — so a needle hit
/// in the result is production text by construction.
fn production_sources() -> Vec<(std::path::PathBuf, String)> {
    let files = crate::config_tests::workspace_rust_sources();
    assert!(
        !files.is_empty(),
        "the source walker must find the workspace sources"
    );
    let mut sources = Vec::new();
    for file in files {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        if file
            .components()
            .any(|component| component.as_os_str() == "tests")
        {
            continue;
        }
        let text = std::fs::read_to_string(&file).expect("a listed source file must be readable");
        let scanned =
            crate::config_tests::strip_cfg_test_items(&crate::config_tests::strip_comments(&text));
        sources.push((file, scanned));
    }
    sources
}

/// The `d037_fallback(` constructions whose label literal ends in
/// `Missing` — the state-missing diagnostic family. The accessor
/// home itself is invisible on purpose: `SessionState::missing`
/// passes its label as a parameter (`d037_fallback(label, message)`),
/// so the one sanctioned spelling never matches the needle, while
/// any INLINE state-missing construction does.
fn missing_labels_in(text: &str) -> Vec<String> {
    const CALL: &str = "d037_fallback(";
    let mut labels = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find(CALL) {
        let after = rest[at + CALL.len()..].trim_start();
        if let Some(quoted) = after.strip_prefix('"')
            && let Some(close) = quoted.find('"')
            && quoted[..close].ends_with("Missing")
        {
            labels.push(quoted[..close].to_owned());
        }
        rest = &rest[at + 1..];
    }
    labels
}

/// The panicking lock-spelling count — `.lock()` followed by
/// `.expect(…)` OR `.unwrap(` (round-1 P3-5: both panic on poison),
/// multiline-tolerant: the house spelling chains across lines
/// (`.lock()` then `.expect(…)` beneath), so the counter bridges
/// whitespace between them (the stripper already removed comments,
/// which would otherwise hide the chain behind an intervening
/// comment line). Fully-qualified lock spellings
/// (`Mutex::lock(&m)`) are the message needle's half of the pin,
/// stated below as its recorded blind spot.
fn count_lock_expects(text: &str) -> usize {
    const CALL: &str = ".lock()";
    let mut count = 0;
    let mut rest = text;
    while let Some(at) = rest.find(CALL) {
        let after = rest[at + CALL.len()..].trim_start();
        if after.starts_with(".expect(") || after.starts_with(".unwrap(") {
            count += 1;
        }
        rest = &rest[at + 1..];
    }
    count
}

#[test]
fn the_missing_state_construction_has_one_home() {
    // The structural unity pin (T-633, D-628 reading B1; T-737
    // removed its last exemption): with the nine-site family folded
    // into `SessionState::missing`, an inline missing-state
    // construction — `d037_fallback(` opening on a `*Missing` label —
    // exists only where D-628 keeps it by RULING, not by drift: the
    // three DB-row invariant refusals (`SyncRunRowMissing`,
    // `Phase3FingerprintMissing`, `Phase4FingerprintMissing`) — not
    // managed-state lookups (the run row's FK keeps it alive; a miss
    // is a broken invariant of the pipeline chain), so they keep
    // their wrappers. The parallel-owned `app_support.rs` residual
    // (`DataRootMissing`, `SyncRunningMissing`) was migrated to
    // `SessionState::missing` by T-737, and the exemption is gone:
    // the pin holds ZERO inline constructions in `app_support.rs`
    // (its `managed_db` final branch answers `NoDatabase`, outside
    // this needle), so reintroducing one there reddens it exactly
    // like anywhere else.
    //
    // Everything else that answers "the state was not managed" must
    // route through the accessor (its label literal travels
    // verbatim, so the landed label/message pins stay the oracle).
    // Reintroducing a second spelling — a fresh
    // `d037_fallback("…Missing", …)` anywhere — reddens this pin:
    // that is the drift class the audit's "spelled ×9" named.
    //
    // The needle text lives HERE (an exempt `*_tests.rs` file),
    // never in a scanned one (the D-274 rule).
    let sources = production_sources();
    let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let expected: Vec<(std::path::PathBuf, Vec<String>)> = [
        (
            src.join("sync").join("phase3.rs"),
            vec!["Phase3FingerprintMissing".to_owned()],
        ),
        (
            src.join("sync").join("phase4.rs"),
            vec!["Phase4FingerprintMissing".to_owned()],
        ),
        (
            src.join("sync").join("run.rs"),
            vec!["SyncRunRowMissing".to_owned()],
        ),
    ]
    .into();
    let mut homes = Vec::new();
    for (file, scanned) in &sources {
        let labels = missing_labels_in(scanned);
        if labels.is_empty() {
            continue;
        }
        homes.push((file.clone(), labels));
    }

    // Assert: exactly the three recorded homes, one label each, in
    // the walker's sorted order (compared as `PathBuf`s — the
    // Windows-separator rule the D-274 pin records).
    assert_eq!(
        homes, expected,
        "an inline missing-state construction (`d037_fallback` on a \
         `*Missing` label) lives only in the three recorded DB-row \
         invariant refusals — a state-missing answer anywhere else \
         routes through `SessionState::missing` (T-633, D-628 B1)"
    );
}

#[test]
fn the_path_text_refusal_os_kind_has_one_spelling_in_the_workspace() {
    // The structural unity pin for the single path-text refusal label
    // (T-648/D-642): after the two phase helpers folded into
    // `eunomia_fs::paths::path_text` + `app_support::path_text_or_fallback`,
    // the surviving `os_kind` label exists ONCE in production
    // (app_support.rs), and the retired `ResolvedPathNotUtf8` label has
    // no production spelling at all. Needle text lives in this exempt
    // `*_tests.rs` file and the scan cuts cfg(test) items, so the tests'
    // own assertions are not counted.
    let sources = production_sources();
    let mut target_homes: Vec<(std::path::PathBuf, usize)> = Vec::new();
    let mut retired_hits: Vec<(std::path::PathBuf, usize)> = Vec::new();
    for (file, scanned) in &sources {
        let target = scanned.matches("\"TargetPathNotUtf8\"").count();
        if target > 0 {
            target_homes.push((file.clone(), target));
        }
        let retired = scanned.matches("\"ResolvedPathNotUtf8\"").count();
        if retired > 0 {
            retired_hits.push((file.clone(), retired));
        }
    }
    let expected = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("app_support.rs");
    assert_eq!(
        target_homes,
        vec![(expected, 1)],
        "the path-text refusal os_kind label must have exactly one \
         production spelling, in app_support.rs's path_text_or_fallback"
    );
    assert!(
        retired_hits.is_empty(),
        "ResolvedPathNotUtf8 is retired — no production spelling may remain: \
         {retired_hits:?}"
    );
}

#[test]
fn the_std_mutex_poison_policy_has_one_home() {
    // The structural unity pin (T-633, D-628 reading B2): with the
    // two-and-a-dozen spellings folded into
    // `SessionState::lock_recovering`, production code holds NO
    // `.lock().expect(…)` and NO `must not be poisoned` message —
    // the expect-lock family the audit counted (28 sites at this
    // base) is gone, and a reintroduced spelling reddens here.
    // `clear_poison` exists exactly once (`session_state.rs`, the
    // policy's home) and the pre-T-633 ad-hoc recover spelling
    // (`unwrap_or_else(|poisoned| …)`) is zero: one policy, one
    // form, recover + clear + log.
    //
    // T-738 migrated the former `file_watch` exemption
    // (`src-tauri/src/file_watch/{mod,pass}.rs`, six production sites
    // left parallel-owned by T-633): its `FileWatchCache`,
    // `FileWatchUnwatched` and `FileWatchWatcher` locks now route
    // through `SessionState::lock_recovering`, and the exemption is
    // gone — the pins' assertions hold ZERO expect-locks there, so a
    // reintroduced spelling reddens like anywhere else in `src-tauri`.
    // The test-only lock in `file_watch/pass.rs`'s `RefusingBackend`
    // is inside `#[cfg(test)]` and cut by the shared reader; its
    // expect stays per D-628 (B2)'s test-code posture.
    //
    // One exempted path remains, asserted loudly (the exemption counts
    // what it exempts, so a migration or a new site forces a
    // conscious pin edit, and a MISSING exempt file — a rename, a
    // split into a directory — fails the seen-assertion below
    // instead of silently narrowing the scan):
    //
    // - `crates/eunomia-fs/src/watcher.rs` — the fs crate's own
    //   watcher, a module outside T-633's file ownership (and
    //   outside the audit's src-tauri scope): four production
    //   `.lock().expect(LOCK_BROKEN)` sites over its local constant.
    //   D-628's reading did not record it; the completion addendum
    //   does — the correction this pin's first run surfaced. Its
    //   migration is the separate task T-739.
    //
    // Recorded blind spots (stated, not hidden): the lock needle is
    // the METHOD spelling — a fully-qualified `Mutex::lock(&m)`
    // slips it (the `must not be poisoned` message needle narrows
    // that to spellings that also change their message), and the
    // condvar `wait` family is covered only through its message (a
    // wait-expect with a different message slips both needles).
    // The panicking family itself is covered whole: `.expect(` and
    // `.unwrap(` both count (round-1 P3-5). The needles live HERE
    // (an exempt `*_tests.rs` file), never in a scanned one (the
    // D-274 rule).
    let sources = production_sources();
    let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let exemptions: [(std::path::PathBuf, (usize, usize)); 1] = [(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../crates")
            .join("eunomia-fs")
            .join("src")
            .join("watcher.rs"),
        (4, 0), // the fs crate's own module (D-628 addendum)
    )];
    let mut seen_exemptions = [false; 1];
    let mut clear_poison_homes = Vec::new();
    for (file, scanned) in &sources {
        let counts = (
            count_lock_expects(scanned),
            scanned.matches("must not be poisoned").count(),
        );
        if let Some(index) = exemptions.iter().position(|(path, _)| path == file) {
            seen_exemptions[index] = true;
            assert_eq!(
                counts, exemptions[index].1,
                "{:?}'s exempted poison sites are the recorded count — \
                 a change there (a migration, a new expect-lock) must \
                 re-point or migrate this pin consciously",
                file
            );
        } else {
            assert_eq!(
                counts,
                (0, 0),
                "a production `.lock().expect(…)` or `must not be \
                 poisoned` spelling outside the exempted watcher.rs is \
                 the drift class T-633 closed — route the lock through \
                 `SessionState::lock_recovering` (D-628 B2): {file:?}"
            );
        }
        let clear_poison = scanned.matches("clear_poison").count();
        if clear_poison > 0 {
            clear_poison_homes.push((file.clone(), clear_poison));
        }
        assert_eq!(
            scanned.matches("unwrap_or_else(|poisoned|").count(),
            0,
            "the ad-hoc poison-recover spelling is gone — the one \
             policy is `SessionState::lock_recovering` \
             (recover + clear + log): {file:?}"
        );
    }

    // Assert: every exemption actually saw its file (a renamed or
    // split-away exempt path reddens instead of silently narrowing
    // the scan), and `clear_poison` lives exactly once — in the
    // policy's own home.
    assert!(
        seen_exemptions.iter().all(|seen| *seen),
        "the exempted file (crates/eunomia-fs/src/watcher.rs) is not in the \
         walked sources — a rename or split moved it; re-point the \
         pin's exemption consciously"
    );
    assert_eq!(
        clear_poison_homes,
        vec![(src.join("session_state.rs"), 1)],
        "`clear_poison` exists exactly once, in the one poison \
         policy's home (session_state.rs) — a second spelling of the \
         recover is the drift class T-633 closed"
    );
}

#[test]
fn the_file_watch_production_region_has_no_panicking_state_lookup() {
    // The structural pin for Reading A (T-738, D-662): the file_watch
    // service's production managed-state lookups route through
    // `SessionState::missing` once at their entry point and carry the
    // handle onward, so the production regions of all five modules
    // hold no `.state::<` (Tauri's panicking lookup). The eight
    // test-fixture `app.state::<FileWatchState>()` lookups in
    // `service.rs`'s `#[cfg(test)] mod tests` are test code (the
    // D-628 B2 test-code posture) and are cut by the shared cfg(test)
    // reader; the comments are stripped through the house helper, so
    // prose about the lookup cannot satisfy or trip the pin. Each
    // module's production region is asserted non-empty with an anchor
    // from its own text (a broken `include_str!` path or an over-wide
    // cfg(test) cut reddens the anchor half instead of passing
    // vacuously). Falsifiable by the card's mutation (б): returning
    // one `.state::<FileWatchState>()` to any production module above
    // its `#[cfg(test)]` boundary reddens the needle half.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("file_watch");
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .expect("the file_watch directory must be readable")
        .map(|entry| {
            entry
                .expect("a file_watch entry must be readable")
                .file_name()
                .into_string()
                .expect("file names must be UTF-8")
        })
        .collect();
    names.sort();
    assert_eq!(
        names,
        ["mod.rs", "pass.rs", "seam.rs", "service.rs", "verdict.rs"]
            .map(str::to_owned)
            .to_vec(),
        "the file_watch directory holds exactly the five modules this pin \
         scans — a new sibling module must join the scan and its anchor \
         consciously"
    );
    let modules = [
        (
            "file_watch/mod.rs",
            include_str!("file_watch/mod.rs"),
            "pub(crate) struct FileWatchState",
        ),
        (
            "file_watch/pass.rs",
            include_str!("file_watch/pass.rs"),
            "async fn refresh_pass",
        ),
        (
            "file_watch/seam.rs",
            include_str!("file_watch/seam.rs"),
            "fn refresh_after_mutation",
        ),
        (
            "file_watch/service.rs",
            include_str!("file_watch/service.rs"),
            "fn spawn_service",
        ),
        (
            "file_watch/verdict.rs",
            include_str!("file_watch/verdict.rs"),
            "fn classify_target_file",
        ),
    ];
    for (name, source, anchor) in modules {
        let prod =
            crate::config_tests::strip_cfg_test_items(&crate::config_tests::strip_comments(source));
        assert!(
            prod.contains(anchor),
            "{name}'s production region must carry its own anchor `{anchor}` \
             — the scan is not allowed to pass over an emptied or over-cut region"
        );
        let needle = crate::config_tests::joined_needle(&[".state", "::<"]);
        assert!(
            !prod.contains(needle.as_str()),
            "{name}'s production region must hold no panicking `.state::<` \
             lookup — resolve the managed state through `SessionState::missing` \
             once at the entry point and carry the handle onward (T-738, D-662)"
        );
    }
}
