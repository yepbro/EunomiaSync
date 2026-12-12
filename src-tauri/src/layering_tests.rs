//! Layering contract pins (task T-592, DECISIONS.md D-536): the crate
//! dependency graph of ARCHITECTURE.md's "Layering contract" section,
//! machine-checked the same way `config_tests.rs` pins the plugin set
//! and the lint-gate inheritance — one test, `crate_layer_boundaries_hold`,
//! with two halves.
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

use std::collections::BTreeSet;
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
