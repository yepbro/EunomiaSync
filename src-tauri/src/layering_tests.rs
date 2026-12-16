//! Layering contract pins (task T-592, DECISIONS.md D-536): the crate
//! dependency graph of ARCHITECTURE.md's "Layering contract" section,
//! machine-checked the same way `config_tests.rs` pins the plugin set
//! and the lint-gate inheritance — `crate_layer_boundaries_hold`'s
//! two halves, plus the fixtures-enablement pin at the bottom.
//!
//! **The manifest half** parses the five workspace member manifests as
//! TOML (never a text scan: a dependency can hide in
//! `[dev-dependencies]`, `[build-dependencies]` or any
//! `[target.'cfg(…)'.dependencies]` table, and the parsed walk sees
//! all of them wherever a name can sit) and asserts each member's
//! tracked dependency set EQUALS the contract's — an extra edge is red
//! (a library crate gaining `rusqlite`, the fs crate gaining the
//! store) and a missing edge is red too (the shell dropping
//! `eunomia-fs` is a layering change, not a cleanup). The tracked
//! vocabulary is the five member names plus `rusqlite`,
//! `rusqlite_migration` and `tauri`, matched as exact keys — with a
//! `package = "…"` rename resolved to the real crate name, so an
//! aliased edge (`sq = { package = "rusqlite" }`) cannot slip past as
//! an untracked key. `tauri-build` and the `tauri-plugin-*` family are
//! not the `tauri` edge (the plugin set has its own pin in
//! `config_tests.rs`). A member's own name as a dev-dependency key is
//! skipped before the comparison: the fs crate's D-101 self
//! dev-dependency turns `fault-injection` on for its own test builds
//! and is not a layering edge.
//!
//! **The source half** scans the production sources of the three
//! library crates (every `.rs` under `crates/<member>/src/` — the
//! compiled library sources, cfg-gated modules included) with comments
//! stripped through the shared `config_tests::strip_comments` helper,
//! for the needles that would violate that member's edge set: core
//! forbids `eunomia_fs`/`eunomia_store`/`rusqlite`/
//! `rusqlite_migration`/`tauri`; fs forbids `eunomia_store`/
//! `rusqlite`/`rusqlite_migration`/`tauri`; the store forbids `tauri`
//! alone (`rusqlite` and `rusqlite_migration` are the store's own
//! stack, and `eunomia_fs` is its sanctioned §9.5-file-primitives edge
//! since the T-610 ruling — D-557; the reverse direction stays a
//! violation through the fs crate's own needles and the manifest
//! half). String and char literal contents are kept verbatim by the
//! stripper — a needle
//! inside a literal is a red pin and a conscious edit, the documented
//! over-detection direction. Upward imports (a library crate naming
//! the shell or the bench) need no needle: the shell depends on all
//! three library crates, so a library→shell import is a Cargo cycle
//! and cannot resolve, and the bench importing the shell, while not a
//! cycle, is forbidden by the manifest half's expected set.
//!
//! Honest boundaries of the pin:
//!
//! * The workspace-ROOT manifest is not parsed — a sixth workspace
//!   member appears with no tracked edges until it is added here (the
//!   `workspace_rust_sources` walker's own residual-gap class; the
//!   five members are the whole workspace today).
//! * Exact key match means `tauri-build`/`tauri-plugin-*` keys are
//!   invisible to the `tauri` needle. The shell's plugin family has
//!   its own exact-set pin (over `src-tauri`'s and the root's
//!   manifests); a `tauri-plugin-*` key in a LIBRARY member's manifest
//!   would pass both pins today — accepted gap, closed the day a
//!   plugin crate ever appears outside the shell.
//! * The source half reads files at TEST RUN time (like the logging
//!   pins' walker), while the manifests are `include_str!`-embedded at
//!   compile time — a manifest moved or renamed fails the build, a
//!   source dir emptied fails the floor checks below.
//! * The fixtures pin (below) scans only the `features` arrays of
//!   dependency-table edges: a member's `default = ["fixtures"]` or
//!   an alias feature composed from `fixtures` and enabled from a
//!   production edge (both defined in `[features]`, which the walk
//!   never scans) would resolve the tooling in production builds and
//!   stay green — the feature blocks' comments carry the "not in
//!   `default`" half, and the pin mechanizes only the "no
//!   `[dependencies]` edge" half (D-604's boundary).
//!
//! Falsifiability (rule 4, D-536's mutations M1–M5): adding
//! `rusqlite` to the fs manifest's `[dependencies]` reddens the
//! manifest half; planting a `eunomia_store` string in an fs source
//! and a `tauri` string in a store source redden the source half;
//! adding `rusqlite_migration` to the shell's manifest reddens the
//! SQL rule's migrations edge; aliasing `rusqlite` behind
//! `package = "rusqlite"` in the fs manifest reddens the rename
//! resolution. The T-610 edge's DIRECTION is falsifiable the same way
//! (verified red at D-557's landing, then reverted): a
//! `eunomia_store` string planted in an fs source reddens the source
//! half's reverse needle, and the fs manifest declaring
//! `eunomia-store` reddens the manifest half — the store's own new
//! `eunomia-fs` edge, by contrast, is REQUIRED (a missing edge is as
//! red as an extra one).
//!
//! A sibling pin, `the_sql_rule_holds_for_the_shell` (task T-698,
//! D-643; scope extended shell-wide by T-746), holds the SQL rule's
//! shell side after the `db_verify` sweeps moved into the store: the
//! whole production text of `src-tauri/src` carries no SQL statement
//! verb outside the explicit `db.rs` PRAGMA allow-list, and
//! `crates/eunomia-store/src/invariants.rs` carries the seven schema
//! reads (eight `SELECT` keywords with DB-015's nested subquery).
//!
//! The pin `the_db002_tick_wait_lives_in_exactly_two_homes`
//! (task T-741, D-668) holds the collapsed DB-002 tick wait: the
//! definition may appear only in the store's `fixtures`-gated
//! `test_clock` module and the app's `#[cfg(test)]` `test_clock`
//! module, never in one of the six consumer test roots again.
//!
//! A second pin, `no_non_dev_dependency_table_enables_fixtures`
//! (task T-699, D-604), mechanizes the fixtures guarantee the
//! feature blocks' manifest comments carry (D-588): the same five
//! embedded manifests are parsed and NO non-dev dependency table —
//! `[dependencies]` and every `[target.'cfg(…)'.dependencies]`, the
//! tables a production build resolves — may carry an edge whose
//! `features` array enables `fixtures`. `[build-dependencies]` and
//! the dev tables are out (D-604's readings): build scripts do not
//! link into the artifacts, and the dev tables are D-588's sanctioned
//! enablement path — moving an enablement edge into a production
//! table is what reddens. The match is deliberately over-detecting in
//! one direction (the source half's posture): the `fixtures` token is
//! reserved workspace-wide for the test tooling, so ANY non-dev edge
//! naming it reds — including a third-party crate that owns an
//! unrelated feature of the same name — and a conscious edit is the
//! exit path.
//!
//! A third pin, `the_shell_marker_literal_mapping_lives_only_in_core`
//! (task T-735), holds the D-19 marker literal mapping on the core
//! side of the boundary: no shipped `src-tauri/src` source (the
//! `*_tests.rs` suites exempt) carries a manual `MarkerLine` match
//! arm or `==` comparison form producing the literal after the
//! reverse mapping collapsed into `MarkerLine::as_str()` in
//! `block_markers`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use toml::Value;

use crate::config_tests::strip_comments;
use crate::config_tests::workspace_rust_sources;

/// The contract's tracked vocabulary, as exact manifest keys: the five
/// workspace member names plus the three cross-cutting crates whose
/// edges the contract places (`rusqlite` in the store, the shell and
/// the bench; `rusqlite_migration` in the store alone; `tauri` in the
/// shell alone).
const TRACKED_NAMES: [&str; 8] = [
    "eunomia-core",
    "eunomia-fs",
    "eunomia-store",
    "eunomia-sync",
    "eunomia-load",
    "rusqlite",
    "rusqlite_migration",
    "tauri",
];

/// The five workspace members, in workspace order, with the tracked
/// dependency set the Layering contract (ARCHITECTURE.md) allows each:
/// core → ∅; fs → core; store → core + fs (the storage artifacts' §9.5
/// file primitives — the owner's T-610 ruling, one-directional, D-557)
/// plus its own SQLite stack; the shell (`eunomia-sync`) →
/// core+fs+store plus its direct `rusqlite` edge (the `Db` executor,
/// D-037) and `tauri`; the bench (`eunomia-load`) → core+fs+store plus
/// `rusqlite` (the fixture's standalone connection, D-109).
const EXPECTED_EDGES: [(&str, &[&str]); 5] = [
    ("eunomia-core", &[]),
    ("eunomia-fs", &["eunomia-core"]),
    (
        "eunomia-store",
        &[
            "eunomia-core",
            "eunomia-fs",
            "rusqlite",
            "rusqlite_migration",
        ],
    ),
    (
        "eunomia-sync",
        &[
            "eunomia-core",
            "eunomia-fs",
            "eunomia-store",
            "rusqlite",
            "tauri",
        ],
    ),
    (
        "eunomia-load",
        &["eunomia-core", "eunomia-fs", "eunomia-store", "rusqlite"],
    ),
];

/// The source-scan needles per library member: exactly the tracked
/// names whose presence in that member's production sources violates
/// its edge set. `rusqlite` and `rusqlite_migration` in the store and
/// `eunomia_fs` in the fs crate itself are their own stack/crate —
/// not violations. The store's `eunomia_fs` references are sanctioned
/// by the T-610 ruling (D-557): the store→fs edge is open, so the
/// store's needles are `tauri` alone; the REVERSE edge stays
/// machine-checked — the fs crate's own needle set keeps
/// `eunomia_store`, and the manifest half still forbids fs depending
/// on the store.
const SOURCE_NEEDLES: [(&str, &[&str]); 3] = [
    (
        "eunomia-core",
        &[
            "eunomia_fs",
            "eunomia_store",
            "rusqlite",
            "rusqlite_migration",
            "tauri",
        ],
    ),
    (
        "eunomia-fs",
        &["eunomia_store", "rusqlite", "rusqlite_migration", "tauri"],
    ),
    ("eunomia-store", &["tauri"]),
];

/// The five member manifests, `include_str!`-embedded at compile time
/// (the `crate_manifest` policy: a moved or renamed manifest fails the
/// build, so the pin is consciously updated instead of silently
/// checking nothing).
fn member_manifests() -> [(&'static str, &'static str); 5] {
    [
        (
            "eunomia-core",
            include_str!("../../crates/eunomia-core/Cargo.toml"),
        ),
        (
            "eunomia-fs",
            include_str!("../../crates/eunomia-fs/Cargo.toml"),
        ),
        (
            "eunomia-store",
            include_str!("../../crates/eunomia-store/Cargo.toml"),
        ),
        ("eunomia-sync", include_str!("../Cargo.toml")),
        (
            "eunomia-load",
            include_str!("../../benches/eunomia-load/Cargo.toml"),
        ),
    ]
}

/// Collects dependency names from every table of a parsed manifest
/// whose key ends with `dependencies` — `[dependencies]`,
/// `[dev-dependencies]`, `[build-dependencies]` and their
/// `[target.'cfg(…)'.…]` nestings — wherever a dependency name can
/// hide. The walk recurses into every other table (a `[target]`
/// section, `[features]`, `[package]`) and never into a dependency
/// spec itself: its inner keys — `version`, `path`, `features` — are
/// not dependency names, and none of them ends with `dependencies`,
/// so skipping that recursion is hygiene, not correctness. One inner
/// key IS a dependency name: `package = "…"`, the rename a manifest
/// can give an edge (`sq = { package = "rusqlite" }`) — resolved to
/// the real crate name so an alias cannot hide a tracked edge behind
/// an untracked key (round-1 review's bypass finding).
fn collect_dependency_names(value: &Value, names: &mut BTreeSet<String>) {
    let Some(table) = value.as_table() else {
        return;
    };
    for (key, inner) in table {
        if key.ends_with("dependencies") {
            if let Some(dependencies) = inner.as_table() {
                for (name, spec) in dependencies {
                    names.insert(name.clone());
                    if let Some(package) = spec.get("package").and_then(Value::as_str) {
                        names.insert(package.to_string());
                    }
                }
            }
        } else {
            collect_dependency_names(inner, names);
        }
    }
}

/// The tracked dependency names one member's manifest declares: every
/// collected dependency name filtered to [`TRACKED_NAMES`], with the
/// member's own name removed (the D-101 self dev-dependency pattern —
/// a package dev-depending on itself to turn a feature on for its own
/// test builds — is not a layering edge).
fn tracked_edges(manifest: &str, member: &str) -> BTreeSet<String> {
    let parsed: Value = toml::from_str(manifest)
        .unwrap_or_else(|error| panic!("the {member} manifest must parse as TOML: {error}"));
    let mut declared = BTreeSet::new();
    collect_dependency_names(&parsed, &mut declared);
    TRACKED_NAMES
        .iter()
        .copied()
        .filter(|name| declared.contains(*name) && *name != member)
        .map(|name| name.to_string())
        .collect()
}

/// The production sources of one library member: every `.rs` file the
/// shared workspace walker lists under `crates/<member>/src/`
/// (subdirectories included — the members are flat today, but the
/// component-wise match does not promise that). Integration tests
/// under `tests/` are outside: fixture code, not a production half.
fn member_sources(member: &str) -> Vec<PathBuf> {
    workspace_rust_sources()
        .into_iter()
        .filter(|file| under_crate_src(file, member))
        .collect()
}

/// True when `file` sits under `crates/<member>/src/` — component-wise,
/// never a string contains: a component match cannot be fooled by a
/// longer sibling name or a nested directory.
fn under_crate_src(file: &Path, member: &str) -> bool {
    file.components()
        .collect::<Vec<_>>()
        .windows(3)
        .any(|window| {
            window[0].as_os_str() == "crates"
                && window[1].as_os_str() == member
                && window[2].as_os_str() == "src"
        })
}

#[test]
fn crate_layer_boundaries_hold() {
    // Half 1 — the manifests: each member's tracked dependency set
    // equals the contract's (ARCHITECTURE.md, "Layering contract").
    for (member, manifest) in member_manifests() {
        let found = tracked_edges(manifest, member);
        let expected: BTreeSet<String> = EXPECTED_EDGES
            .iter()
            .find(|(name, _)| *name == member)
            .unwrap_or_else(|| panic!("the {member} manifest must be one of the five members"))
            .1
            .iter()
            .map(|edge| (*edge).to_string())
            .collect();
        assert_eq!(
            found, expected,
            "the {member} manifest's tracked dependency set must equal \
             {expected:?} (ARCHITECTURE.md, Layering contract): an extra \
             name is a new layering edge (a DECISIONS.md decision first), \
             a missing one is a layering change"
        );
    }

    // Half 2 — the sources: the production halves of the library
    // members carry no needle outside comments (string literals
    // included, deliberately — see the module docs' over-detection
    // direction). First the two tables must agree on WHO gets scanned:
    // every member but the shell and the bench (the shell is above all
    // layers by contract, the bench is a local tool; neither has a
    // needle set) — a member added to the manifest tables but not to
    // SOURCE_NEEDLES would otherwise skip its source scan silently
    // (round-1 review's table-drift finding).
    let scanned: BTreeSet<&str> = SOURCE_NEEDLES.iter().map(|(m, _)| *m).collect();
    let libraries: BTreeSet<&str> = EXPECTED_EDGES
        .iter()
        .map(|(m, _)| *m)
        .filter(|m| *m != "eunomia-sync" && *m != "eunomia-load")
        .collect();
    assert_eq!(
        scanned, libraries,
        "SOURCE_NEEDLES must scan exactly the library members (everyone \
         but the shell and the bench): a member in the manifest tables \
         but not here gets no source scan"
    );
    for (member, needles) in SOURCE_NEEDLES {
        let files = member_sources(member);
        assert!(
            !files.is_empty(),
            "the {member} production sources must be found: an empty \
             scan would prove nothing (the crate moved, or the walker \
             lost it)"
        );
        for file in &files {
            let text =
                std::fs::read_to_string(file).expect("a listed source file must be readable");
            let stripped = strip_comments(&text);
            for needle in needles {
                assert!(
                    !stripped.contains(needle),
                    "`{}` must not reference `{needle}` outside comments: \
                     {member} imports none of that layer (ARCHITECTURE.md, \
                     Layering contract, D-536)",
                    file.display()
                );
            }
        }
    }
}

/// Walks one parsed manifest for the fixtures-enablement pin: every
/// table whose key is exactly `dependencies` is a NON-dev dependency
/// table — the plain `[dependencies]` and the
/// `[target.'cfg(…)'.dependencies]` nestings, the only dependency
/// tables a production build resolves — and each of its edges'
/// `features` arrays must not contain the literal `fixtures`.
/// `dev-dependencies` and `build-dependencies` (and their target
/// nestings) carry other key names and are never scanned: the dev
/// tables are D-588's sanctioned enablement path, and a
/// build-dependency edge compiles a build-script copy of the crate
/// that does not link into the artifacts (D-604's readings). The
/// recursion goes through every other table (`target`, `features`,
/// `package`, `lints`) the way [`collect_dependency_names`] walks,
/// and `scanned` counts the edges seen so the caller can refuse a
/// vacuous pass.
///
/// The scan is deliberately over-detecting in one direction (the
/// source needles' posture): the literal check does not ask whether
/// the dependency owns a `fixtures` feature, so a third-party crate
/// with an unrelated feature of that name reds too — the token is
/// reserved workspace-wide for the test tooling (D-588), and a
/// conscious edit is the exit path.
fn assert_non_dev_tables_exclude_fixtures(
    value: &Value,
    member: &str,
    path: &str,
    scanned: &mut usize,
) {
    let Some(table) = value.as_table() else {
        return;
    };
    for (key, inner) in table {
        let table_path = if path.is_empty() {
            key.to_string()
        } else {
            format!("{path}.{key}")
        };
        if key == "dependencies" {
            let Some(dependencies) = inner.as_table() else {
                continue;
            };
            for (name, spec) in dependencies {
                *scanned += 1;
                let Some(features) = spec.get("features").and_then(Value::as_array) else {
                    continue;
                };
                assert!(
                    !features
                        .iter()
                        .any(|feature| feature.as_str() == Some("fixtures")),
                    "the {member} manifest's [{table_path}] edge `{name}` must \
                     not enable the `fixtures` feature: production builds \
                     resolve every `dependencies` table, and the fixture \
                     tooling is dev-only by contract (DECISIONS.md D-588, \
                     D-604) — carry it on a dev-dependency edge or drop it \
                     here"
                );
            }
        } else {
            assert_non_dev_tables_exclude_fixtures(inner, member, &table_path, scanned);
        }
    }
}

/// The fixtures-feature enablement pin (task T-699, D-604): D-588's
/// "production does not resolve fixtures" mechanism is structural —
/// optional `tempfile` plus a feature carried by dev-edges — but the
/// guarantee lived only in the manifests' comments (the `fixtures`
/// feature blocks of eunomia-fs, eunomia-store and eunomia-load).
/// This pin parses the same five embedded manifests
/// ([`member_manifests`]) and asserts that no non-dev dependency
/// table carries an edge enabling `fixtures`: the whole D-588
/// enablement set (the fs and store self dev-edges, the shell's two
/// dev-edges, the bench's self dev-edge) is dev-only, and a future
/// production edge flipping `fixtures` on reddens here. What the pin
/// does NOT see: the `[features]`-side composition vectors — a
/// member's `default = ["fixtures"]` or an alias feature enabled from
/// a production edge — stay comment-carried (the "not in `default`"
/// half of the feature blocks' own guarantee; the module docs'
/// honest-boundaries list, D-604).
///
/// Falsifiability (rule 4, D-604; both mutations verified red at the
/// landing, then reverted): adding `features = ["fixtures"]` to a
/// member's `[dependencies]` edge reddens the pin (the store's
/// `eunomia-fs` edge was the probe); moving one of the D-588
/// enablement edges from `[dev-dependencies]` to `[dependencies]`
/// (the shell's `eunomia-store` edge was the probe) reddens it the
/// same way — in both cases with the neighbor pin green, the red is
/// this pin's alone. The target-nested branch of the walk is
/// falsified separately, on an inline manifest literal (see the
/// sibling test).
#[test]
fn no_non_dev_dependency_table_enables_fixtures() {
    for (member, manifest) in member_manifests() {
        let parsed: Value = toml::from_str(manifest)
            .unwrap_or_else(|error| panic!("the {member} manifest must parse as TOML: {error}"));
        let mut scanned = 0;
        assert_non_dev_tables_exclude_fixtures(&parsed, member, "", &mut scanned);
        assert!(
            scanned >= 1,
            "the {member} manifest must expose at least one non-dev \
             dependency edge for this pin to scan: an empty walk would \
             prove nothing (the table spelling changed, or the manifest \
             lost its production edges)"
        );
    }
}

/// The core `specta` feature's self-containment pin (T-684, D-655,
/// round-1 P1): the optional `specta` dependency does not enable the
/// `derive` feature by default, while `specta::Type` (the derive
/// macro re-export) exists only under `specta/derive` — without the
/// feature forwarding, `cargo check -p eunomia-core --features specta`
/// fails to compile and the workspace only survives through feature
/// unification from the shell's tauri-specta edge. This pin holds the
/// core manifest's `[features].specta` list to its exact two entries
/// so dropping `specta/derive` reddens here even though the workspace
/// build stays green.
#[test]
fn core_specta_feature_forwards_specta_derive() {
    let core = member_manifests()
        .into_iter()
        .find(|(member, _)| *member == "eunomia-core")
        .expect("the core manifest is embedded")
        .1;
    let parsed: Value = toml::from_str(core).expect("the core manifest must parse as TOML");
    let features = parsed
        .get("features")
        .and_then(Value::as_table)
        .expect("eunomia-core must carry a [features] table for the specta bridge");
    let members: Vec<&str> = features
        .get("specta")
        .and_then(Value::as_array)
        .expect("eunomia-core's specta feature must be an array")
        .iter()
        .map(|value| {
            value
                .as_str()
                .expect("the specta feature entries are strings")
        })
        .collect();
    assert_eq!(
        members,
        ["dep:specta", "specta/derive"],
        "eunomia-core's specta feature must stay self-contained: \
         `dep:specta` pulls the optional crate and `specta/derive` \
         exposes the `Type` derive macro, so a standalone core build \
         with --features specta compiles (T-684, D-655)"
    );
}

/// Whether `text` carries `keyword` as an identifier-bounded token:
/// `E_UPDATE_FAILED` in `errors.rs` is an error-code literal, not SQL,
/// while a keyword inside a statement string is delimited by
/// whitespace, punctuation or a quote.
fn contains_sql_keyword(text: &str, keyword: &str) -> bool {
    let is_identifier_char =
        |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    text.match_indices(keyword).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + keyword.len()..].chars().next();
        !is_identifier_char(before) && !is_identifier_char(after)
    })
}

/// The SQL rule's shell-side pin (T-698, D-643; shell-wide scope and
/// statement-verb set — T-746). The store owns every schema read and
/// statement; after T-698 moved the seven `db_verify` sweeps into
/// `eunomia_store::invariants` the shell's only raw SQL is the
/// executor's `PRAGMA` reads in `db.rs`. This pin scans the WHOLE
/// production text of `src-tauri/src`: every `.rs` under the shell
/// root from the shared walker, `*_tests.rs` files and `tests/` path
/// components out, each file read through the house `strip_comments`
/// and then `strip_cfg_test_items` (the missing-constructs pin's
/// production-text form). The needle set is the eight case-sensitive
/// statement verbs in `SQL_KEYWORDS`, matched as identifier-bounded
/// tokens (`E_UPDATE_FAILED` in `errors.rs` is an error-code literal,
/// not SQL, and the real run caught the substring form) and chosen at
/// T-746's landing after each was run against the stripped shell
/// production text: the only hits were the three `db.rs` sites below,
/// so the widened set needs no unrelated exemption.
///
/// The allow-list (`ALLOWED_SQL_SITES`) is explicit and asserted both
/// ways (D-423's over-exemption control): each `(file, statement,
/// occurrences)` triple must occur in its file's stripped production
/// text EXACTLY that many times — a site moved, renamed, commented
/// out, duplicated or added reddens — and after the allow-listed text
/// is masked, no remaining production text may carry any of the eight
/// keywords. The three sanctioned sites at T-746's HEAD are `db.rs`'s
/// `PRAGMA user_version` in `schema_version_of` (:1030) and
/// `classify_migration_failure` (:1213), plus `PRAGMA quick_check` in
/// `reject_corrupt` (:1160) — the card named :1030 and :1160 only; the
/// third was re-located by grep (rule 2).
///
/// Anti-vacuity: the store's `SELECT` floor stays — `invariants.rs`
/// must spell at least eight `SELECT` keywords (the seven reads with
/// DB-015's nested subquery) — and the scanned shell set must include
/// `db.rs` and `db_verify.rs`, so a walker regression cannot make the
/// pin vacuous. On top of the two anchors, the scanned shell set must
/// carry at least 40 production files (61 at T-775's landing, with
/// allowance for future module consolidation) — the same non-vacuity floor
/// shape as the workspace-member participant floor (T-755), so a
/// walker or filter regression must not silently shrink the shell
/// production scan while the anchors survive (T-775).
///
/// Falsifiability (rule 4, T-746 mutations): planting `SELECT` in any
/// shell production file reddens; planting `DELETE FROM` reddens (the
/// widened verb set); removing a site from the allow-list reddens (its
/// text stays outside the list); adding a non-existent site to the
/// allow-list reddens (occurrence mismatch, the over-exemption
/// control); lowering the store floor reddens. Honest boundaries: the
/// match is case-sensitive, so lowercase SQL or verbs outside the
/// eight could pass; and SQL assembled from pieces (`concat!`,
/// `format!`, split literals) never forms one bounded keyword token —
/// a conscious pin edit, not a silent exemption.
#[test]
fn the_sql_rule_holds_for_the_shell() {
    const SQL_KEYWORDS: [&str; 8] = [
        "SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "DROP", "ALTER", "PRAGMA",
    ];
    const ALLOWED_SQL_SITES: [(&str, &str, usize); 2] = [
        ("db.rs", "PRAGMA user_version", 2),
        ("db.rs", "PRAGMA quick_check", 1),
    ];
    let src_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut sources: BTreeMap<String, String> = BTreeMap::new();
    for file in workspace_rust_sources() {
        let Ok(relative) = file.strip_prefix(&src_root) else {
            continue;
        };
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("source file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        if relative
            .components()
            .any(|component| component.as_os_str() == "tests")
        {
            continue;
        }
        let text = std::fs::read_to_string(&file).expect("a listed source file must be readable");
        let production = crate::config_tests::strip_cfg_test_items(&strip_comments(&text));
        let key = crate::config_tests::relative_source_key(relative);
        sources.insert(key, production);
    }
    assert!(
        sources.len() >= 40,
        "the shell production scan must cover at least 40 source files \
         (61 at T-775's landing, with allowance for future module \
         consolidation), found {} — a walker or filter regression must \
         not silently shrink the shell production scan while the anchor \
         files survive (T-775; same non-vacuity floor shape as the \
         workspace-member participant floor, T-755)",
        sources.len()
    );
    for required in ["db.rs", "db_verify.rs"] {
        assert!(
            sources.contains_key(required),
            "the shell production scan must include src-tauri/src/{required} — \
             a walker or filter regression must not make this pin vacuous \
             (T-746, D-643)"
        );
    }
    for (file, statement, expected) in ALLOWED_SQL_SITES {
        let Some(text) = sources.get_mut(file) else {
            panic!(
                "the SQL allow-list names {file}, which the shell production \
                 scan does not cover — an allow-list entry outside the scan \
                 would be a silently widened exemption (T-746, D-423)"
            );
        };
        let found = text.matches(statement).count();
        assert_eq!(
            found, expected,
            "src-tauri/src/{file} must carry the sanctioned statement \
             `{statement}` exactly {expected} time(s): the allow-list is \
             asserted both ways — a missing or moved site makes it stale, \
             an extra one widens the SQL rule's exemption silently \
             (T-746, D-423)"
        );
        *text = text.replace(statement, "");
    }
    for (key, text) in &sources {
        for keyword in SQL_KEYWORDS {
            assert!(
                !contains_sql_keyword(text, keyword),
                "src-tauri/src/{key}: the shell's production text must carry \
                 no raw SQL (`{keyword}`) outside the explicit db.rs PRAGMA \
                 allow-list — the statement text lives in eunomia-store \
                 (ARCHITECTURE.md, Layering contract, SQL lives in the \
                 store; T-746, D-643)"
            );
        }
    }
    let store = strip_comments(include_str!("../../crates/eunomia-store/src/invariants.rs"));
    assert!(
        store.matches("SELECT").count() >= 8,
        "crates/eunomia-store/src/invariants.rs must carry the seven \
         schema-read sweeps (eight SELECT keywords, one query nesting a \
         subquery): an empty or shrunken read module would make the \
         shell-side prohibition vacuous (T-698, D-643)"
    );
}

/// The shell's marker-literal mapping lives only in core (T-735):
/// `MarkerLine::as_str()` is the single reverse mapping from a
/// classified marker to its D-19 literal, so the shell hands that
/// constant straight into the refusal / violation parameters. A
/// manual match arm on `MarkerLine::Begin` or `MarkerLine::End`
/// yielding a literal in any shipped `src-tauri/src` source — the
/// four consumer files or a new one — means a second spelling of the
/// literal mapping crept back beside the oracle. The same holds for
/// a hand comparison of the `==` form against `MarkerLine::Begin` or
/// `MarkerLine::End`: it bypasses the reverse mapping just as a match
/// arm does (T-760).
///
/// The scan reads every shipped source under `src-tauri/src` at run
/// time through the shared walker (the `*_tests.rs` suites are
/// `cfg(test)` code and sit out, like the logging pins' exemption)
/// with comments stripped; the needles are assembled through
/// `joined_needle` so this pin's own text never spells them. The
/// four consumer files are asserted present in the scanned set, so
/// a path-filter regression cannot make the pin vacuous. The `==`
/// needles carry the comparison prefix so they do not match the
/// `cfg(test)` literal-pair table in `instructions.rs` (`(MarkerLine::
/// Begin, BEGIN_MARKER)`, no `==` and followed by a comma).
///
/// Falsifiability (rule 4): restoring one inline match arm in any
/// shipped shell source reddens this pin; the card's grep oracle
/// (`git grep -n -E 'MarkerLine::(Begin|End) =>' -- src-tauri/src`)
/// then shows the arm in the production region. Planting a hand
/// comparison of the `==` form against `MarkerLine::Begin` or
/// `MarkerLine::End` in a production region reddens the matching `==`
/// needle with that file's name (T-760); other comparison spellings
/// such as `matches!` or `if let` are not covered by these substring
/// needles (honest boundary). The fixed substring needles also
/// over-detect in one direction: an expression that names the marker
/// on the right of a comparison with its `as_str()` value still
/// contains the needle and reddens, so a conscious edit is the exit
/// path.
#[test]
fn the_shell_marker_literal_mapping_lives_only_in_core() {
    let begin_arm = crate::config_tests::joined_needle(&["MarkerLine::", "Begin =>"]);
    let end_arm = crate::config_tests::joined_needle(&["MarkerLine::", "End =>"]);
    let begin_eq = crate::config_tests::joined_needle(&["== MarkerLine::", "Begin"]);
    let end_eq = crate::config_tests::joined_needle(&["== MarkerLine::", "End"]);
    let src_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut scanned: Vec<String> = Vec::new();
    for file in workspace_rust_sources() {
        let Ok(relative) = file.strip_prefix(&src_root) else {
            continue;
        };
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .expect("source file names must be UTF-8");
        if name.ends_with("_tests.rs") {
            continue;
        }
        let text = std::fs::read_to_string(&file).expect("a listed source file must be readable");
        let stripped = strip_comments(&text);
        let key = crate::config_tests::relative_source_key(relative);
        for (needle, marker) in [
            (&begin_arm, "Begin"),
            (&end_arm, "End"),
            (&begin_eq, "Begin"),
            (&end_eq, "End"),
        ] {
            assert!(
                !stripped.contains(needle),
                "{key}: the shell must not hand-map MarkerLine::{marker} to its D-19 \
                 literal — the reverse mapping lives only in core's MarkerLine::as_str() \
                 (T-735)"
            );
        }
        scanned.push(key);
    }
    for consumer in [
        "db_verify.rs",
        "instructions.rs",
        "assignments.rs",
        "variants.rs",
    ] {
        assert!(
            scanned.iter().any(|key| key == consumer),
            "the shipped-source scan must include src-tauri/src/{consumer}"
        );
    }
}

/// The DB-002 tick wait has one home per crate (T-741, D-668): the
/// store helper sits behind the `fixtures` feature in
/// `crates/eunomia-store/src/test_clock.rs` (D-588's gate) and the app
/// helper in the `#[cfg(test)]` module `src-tauri/src/test_clock.rs`.
/// The six test roots that used to spell their own copies call one of
/// those two homes; this pin mechanizes the card's grep oracle
/// (`git grep -n wait_for_db002_tick` → exactly two definitions).
///
/// The scan walks every workspace `.rs` source at run time with
/// comments stripped — a mention in prose is not a definition — and
/// assembles the needle through `joined_needle` so this pin's own
/// source cannot match. The non-vacuity floor: all six consumer files
/// must be present in the scanned set; a walker or path-filter
/// regression cannot make the pin pass without inspecting them.
///
/// Falsifiability (rule 4, mutation (б)): returning a local copy to
/// any one of the six consumer roots reddens this pin naming that
/// file; deleting either home reddens it too.
#[test]
fn the_db002_tick_wait_lives_in_exactly_two_homes() {
    let needle = crate::config_tests::joined_needle(&["fn ", "wait_for_db002_tick", "("]);
    const STORE_HOME: &str = "crates/eunomia-store/src/test_clock.rs";
    const APP_HOME: &str = "src-tauri/src/test_clock.rs";
    const CONSUMERS: [&str; 6] = [
        "crates/eunomia-store/tests/library.rs",
        "crates/eunomia-store/tests/projects.rs",
        "crates/eunomia-store/tests/settings.rs",
        "src-tauri/src/ipc_tests.rs",
        "src-tauri/src/library_tests.rs",
        "src-tauri/src/project_relink_tests.rs",
    ];
    let mut found: BTreeMap<String, usize> = BTreeMap::new();
    let mut seen_consumers: Vec<&str> = Vec::new();
    for file in workspace_rust_sources() {
        let text = std::fs::read_to_string(&file).expect("a listed source file must be readable");
        let stripped = strip_comments(&text);
        let count = stripped.matches(&needle).count();
        let key = if file.ends_with(STORE_HOME) {
            Some(STORE_HOME.to_owned())
        } else if file.ends_with(APP_HOME) {
            Some(APP_HOME.to_owned())
        } else if let Some(consumer) = CONSUMERS.iter().find(|consumer| file.ends_with(**consumer))
        {
            seen_consumers.push(consumer);
            Some((*consumer).to_owned())
        } else if count > 0 {
            Some(crate::config_tests::forward_slash_key(
                &file.display().to_string(),
            ))
        } else {
            None
        };
        if count > 0 {
            found.insert(key.expect("a non-zero count always maps to a key"), count);
        }
    }
    for consumer in CONSUMERS {
        assert!(
            seen_consumers.contains(&consumer),
            "the scan must include the consumer {consumer} — a walker or \
             path-filter regression must not make this pin vacuous"
        );
    }
    let expected: BTreeMap<String, usize> =
        BTreeMap::from([(STORE_HOME.to_owned(), 1), (APP_HOME.to_owned(), 1)]);
    assert_eq!(
        found, expected,
        "the DB-002 tick wait must be defined exactly once in each of the two \
         homes ({STORE_HOME}, {APP_HOME}) and in no test root — a per-root \
         copy is a drift surface (T-741, D-668)"
    );
}

/// The walk's TARGET-NESTED branch, falsified on an inline manifest
/// literal (rule 4, review round 1's P3-2): both D-604 mutations
/// exercise the root `[dependencies]` branch, and the only live
/// target-nested production table (fs's `windows-sys`, no `features`)
/// leaves the `>= 1` floor blind to a lost recursion — an fs manifest
/// would still scan 9 root edges and pass. The oracle is the spec
/// literal below: a `[target.'cfg(unix)'.dependencies]` edge carrying
/// `fixtures` must redden THROUGH the walk (a clean return fails the
/// `should_panic` expectation), with the panic naming the table path.
#[test]
#[should_panic(expected = "must not enable the `fixtures` feature")]
fn target_nested_dependency_tables_are_scanned() {
    let parsed: Value = toml::from_str(concat!(
        "[dependencies]\n",
        "serde = \"1\"\n",
        "\n",
        "[target.'cfg(unix)'.dependencies]\n",
        "ghost = { version = \"1\", features = [\"fixtures\"] }\n",
    ))
    .expect("the inline manifest must parse as TOML");
    let mut scanned = 0;
    assert_non_dev_tables_exclude_fixtures(&parsed, "ghost-crate", "", &mut scanned);
    panic!(
        "the target-nested table was not scanned: the walk completed \
         without reddening on a `[target.'cfg(unix)'.dependencies]` edge \
         carrying `fixtures`"
    );
}
