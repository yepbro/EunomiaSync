# Release Verification Checklist

The owner's verification gate for a release, including 1.0.0. Spec §15.5
conditions a release on the checks below; spec §15.1 explains why the
scenario half stays manual — e2e drives a browser against a mocked IPC
backend, not the real shell. Run the §15.5 gate before the release tag;
the build, draft and installer items close on the staged tag runs (one
per platform phase, in the fixed order Linux → Windows → macOS) and on
the draft before it is published. The real-update item closes only AFTER
publishing — the stable feed serves `latest.json` from the latest
non-prerelease release (CONTRIBUTING.md, "Making a release").

## How to use this file

- This document is the release gate and the index of its evidence. It
  states what is checked, by whom and when; it does not repeat the
  executable procedures. `docs/manual-smoke.md` is the in-repo home of the
  manual smoke items (its numbered items) and of the full Prepare/Do/Pass-when
  scenario runs (its "Scenario runs S1–S7, S9, S10" section). A release run
  walks both files, exactly as §15.5 requires.
- Mark a box only with a recorded result: the OS and architecture leg, the
  build or run link, and the date. Leave it empty otherwise; "not run" and
  "failed" both block the gate. An unsupported-by-hardware leg must be
  recorded as such, never silently skipped (§15.5 says "on each OS").
- As of 2026-12-06 no release tag exists — the only tag is the script-owned
  `last` daily-report marker (D-513). The staged-tag and installed-side
  items below are therefore pending, not passes; they exist because the
  release machinery has never run with real secrets (D-514's stated
  limit, trued to the staged strategy by D-519; also stated in
  `.github/workflows/release.yml`).
- Source anchors used below: spec §8 (scenario acceptance), §15.1 (test
  levels and the manual/e2e split), §15.3 (platform checks), §15.5
  (release conditions), D-26 (OS floors), and the landed artifacts
  `CONTRIBUTING.md` (D-513's versioning contract), `CHANGELOG.md`,
  `docs/release-keys.md` (D-229's key procedure), and
  `.github/workflows/release.yml` (D-514).

## Before the tag — the §15.5 gate

- [ ] **Owner: signing secrets set** (docs/release-keys.md, "CI wiring").
      Expected: both `TAURI_SIGNING_PRIVATE_KEY` and
      `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` are set as repository secrets,
      key and password backed up together, and the public key id in the
      config still matches `docs/release-keys.md`. The first tag run needs
      the real secrets (D-514), so this is checked before pushing it.
- [ ] **All P0 tests pass on the three OSes** (§15.5, §15.1, REL-001 in
      §14). Expected: the CI matrix green on Windows, macOS (arm64 and
      x64) and Ubuntu 24.04+. Record the run links; a cancelled matrix leg
      is not a green one.
- [ ] **The §12.2 metrics are confirmed on set L** (§15.5, §12.2).
      Expected: all eight rows on the reference machine (4 cores, 16 GB
      RAM, SSD) — startup ≤ 2 s, assignment-toggle p95 ≤ 50 ms, one-project
      build ≤ 20 ms, dirty recalculation ≤ 500 ms, matrix scrolling ≥ 50
      fps with ≤ 3000 DOM nodes, 100-project sync ≤ 10 s, 100k-folder scan
      ≤ 30 s with UI response ≤ 100 ms, and memory (RSS) ≤ 400 MB.
      Evidence: `cargo bench -p eunomia-load` for the five bench targets
      (toggle, build, dirty, sync, scan — D-135 records that the
      automated CI never runs them), `e2e/matrix-scroll-perf.spec.ts` for
      the matrix row (D-487's
      concentration caveat stays on record), and `docs/manual-smoke.md`
      item 7 for the whole-app startup/memory verdict. Record each number;
      an unmeasured row is unconfirmed, not a pass. The `perf` workflow's
      manual dispatch (T-237/D-527) runs the same bench targets and the
      scroll spec on a GitHub runner and saves the report artifact —
      indicative runner-class evidence that catches regressions before
      this gate, not its confirmation: the runner is not the reference
      machine, and that report leaves the two manual rows
      unconfirmed-pending-manual-verdict by design.
- [ ] **No known data-loss or partial-write defect is open** (§15.5).
      Expected: the open-defect list checked on the release date, with no
      defect in either class; record the date of that check.
- [ ] **Manual smoke checks pass** (§15.5). Expected: every item of
      `docs/manual-smoke.md` applicable to the OS legs run and passing.
      This gate uses that file's checks; do not re-run them from this one.
- [ ] **Help is up to date** (§15.5, §7.8 HLP-001…005). Expected: the
      minimum article set is present in `src/components/help/articles/`,
      the FAQ articles are updated with the app (HLP-005), and the shipped
      build's Help window opens, searches and shows them.
- [ ] **`CHANGELOG.md` is current** (§15.5, D-513, CONTRIBUTING.md's
      "Maintaining `CHANGELOG.md`"). Expected: a released
      `## [X.Y.Z] - YYYY-MM-DD` section matching the version in the three
      manifests, a fresh empty `## [Unreleased]` above it, and one-line
      bullets in the six allowed change types. The workflow's notes
      extraction is the mechanical check of that grammar (D-514).
- [ ] **The dependency license list is current** (§15.5, REL-004 in §14).
      Expected: `src/components/about/dependency-licenses.json` byte-matches
      the CI regeneration (`generate.mjs --check`, T-235/D-481) and the
      npm license allow-list check is green; the shipped About window
      shows the collapsible list (manual-smoke item 8, step 8).
- [ ] **Toolchain currency** (D-615, T-645, spec §5.3). Expected: the current
      stable Rust release equals `channel` in `rust-toolchain.toml`. If a new
      release is out, land ONE bump commit that moves the channel, the
      `[workspace.package] rust-version` in the root `Cargo.toml` (all five
      members inherit it via `rust-version.workspace = true`), and every
      `dtolnay/rust-toolchain@` ref in `.github/workflows` — enumerate them
      with `grep -rn 'dtolnay/rust-toolchain@' .github/workflows` (seven at
      the last bump, T-645 / 29a7f3a; the count, not the drifting line
      numbers, is the oracle) — plus the places naming the pinned version in
      words, gathered with
      `grep -rn '1\.100' CONTRIBUTING.md CHANGELOG.md docs Cargo.toml rust-toolchain.toml`
      (the pin mentions get rewritten for the new version, while
      cargo-behavior facts — the `cargo 1.100+` build-layout note in
      CONTRIBUTING.md's Windows-test section — and landed CHANGELOG history
      must not be). Confirm the action's version branch exists before pinning
      it (rule 2, D-615), then run the usual check chain.
      Expected: the version is identical at every point (both greps are the
      oracle: the refs, the channel, the rust-version and the word-form
      mentions) and CI is green on the new version. The six-week cadence and
      the full bump recipe are recorded in D-615.

## Per-OS manual scenario runs (spec §8, §15.1, §15.5)

Each box is one scenario for the OS section: a checked box means every
leg listed for that OS passed, with each leg's result recorded in the
evidence; the separate "Legs" box records which legs were actually run.
Run the full procedure in `docs/manual-smoke.md` → "Scenario runs S1–S7,
S9, S10" (that section also carries S3's S3a/S3b refinements). The expected
result below is only §8's
acceptance essence — the spec is the source of the criteria, the smoke
file is the source of the steps. S8 and S11 are P1 and post-1.0 (§15.1's
e2e row, §16), so §15.5 does not gate on them.

### Windows — D-26: 10 22H2+, x64 and arm64

- [ ] **Legs.** Run the nine scenarios on each available supported leg
      (x64, arm64); record the Windows build and architecture per leg.
- [ ] **S1 — Adding a project by hand.** Expected: repo, duplicate and
      archived checks pass and the new project is visible as a matrix
      column (§8 S1).
- [ ] **S2 — Scan.** Expected: no duplicates; skipped items are marked
      with reasons (§8 S2).
- [ ] **S3 — Creating an instruction and assigning it.** Expected: the
      assignment is in the DB immediately, files are unchanged, and the
      project becomes dirty (§8 S3; the smoke file's S3a/S3b entries walk
      the heading and history refinements).
- [ ] **S4 — Choosing a variant.** Expected: other projects are not
      affected (§8 S4).
- [ ] **S5 — Global edit and edit for a project.** Expected: a project
      edit leaves the shared variant unchanged and the built file uses the
      custom text (§8 S5).
- [ ] **S6 — Bulk assignment.** Expected: one transaction; an already
      assigned row is not duplicated and a different variant is not
      replaced — with an "already assigned" warning (§8 S6).
- [ ] **S7 — Sync.** Expected: each project has one status and times are
      updated per OUT-020; a backup error stops all writes and a single
      write error marks only that project (§8 S7).
- [ ] **S9 — Unsynced-changes warning.** Expected: the panel appears
      150 ms after an edit with a count matching the dirty projects and
      disappears after a sync (§8 S9).
- [ ] **S10 — Backup failure.** Expected: writing does not start, the
      error is detailed, created copies are discarded, the log has a
      cancel entry, and no project file changes (§8 S10).

### macOS — D-26: 12.3+, arm64 and x64

- [ ] **Legs.** Run the nine scenarios on each available supported leg
      (arm64, x64); record the macOS version and architecture per leg. The
      12.3 floor is D-207's ruling (NFR-001's native `<dialog>` support).
- [ ] **S1 — Adding a project by hand.** Expected: the new project is
      visible as a matrix column after the checks (§8 S1).
- [ ] **S2 — Scan.** Expected: no duplicates; skipped items are marked
      with reasons (§8 S2).
- [ ] **S3 — Creating an instruction and assigning it.** Expected: the
      assignment is in the DB immediately, files are unchanged, the
      project becomes dirty (§8 S3; smoke S3a/S3b for the refinements).
- [ ] **S4 — Choosing a variant.** Expected: other projects are not
      affected (§8 S4).
- [ ] **S5 — Global edit and edit for a project.** Expected: the shared
      variant is unchanged by a project edit; the built file uses the
      custom text (§8 S5).
- [ ] **S6 — Bulk assignment.** Expected: one transaction, no duplicate
      assignment, no variant replacement and an "already assigned" warning
      (§8 S6).
- [ ] **S7 — Sync.** Expected: one status per project, times updated per
      OUT-020; a backup error stops all writes, a single write error marks
      only that project (§8 S7).
- [ ] **S9 — Unsynced-changes warning.** Expected: appears 150 ms after
      an edit, count matches the dirty projects, disappears after sync
      (§8 S9).
- [ ] **S10 — Backup failure.** Expected: no write, detailed error,
      created copies discarded, cancel entry in the log, no project file
      changed (§8 S10).

### Ubuntu — D-26: 24.04+, x64 (arm64 if possible)

- [ ] **Legs.** Run the nine scenarios on x64, and on arm64 if a machine
      is available; record the Ubuntu version and architecture per leg,
      and the reason for any unrun arm64 leg.
- [ ] **S1 — Adding a project by hand.** Expected: the new project is
      visible as a matrix column after the checks (§8 S1).
- [ ] **S2 — Scan.** Expected: no duplicates; skipped items are marked
      with reasons (§8 S2).
- [ ] **S3 — Creating an instruction and assigning it.** Expected: the
      assignment is in the DB immediately, files are unchanged, the
      project becomes dirty (§8 S3; smoke S3a/S3b for the refinements).
- [ ] **S4 — Choosing a variant.** Expected: other projects are not
      affected (§8 S4).
- [ ] **S5 — Global edit and edit for a project.** Expected: the shared
      variant is unchanged by a project edit; the built file uses the
      custom text (§8 S5).
- [ ] **S6 — Bulk assignment.** Expected: one transaction, no duplicate
      assignment, no variant replacement and an "already assigned" warning
      (§8 S6).
- [ ] **S7 — Sync.** Expected: one status per project, times updated per
      OUT-020; a backup error stops all writes, a single write error marks
      only that project (§8 S7).
- [ ] **S9 — Unsynced-changes warning.** Expected: appears 150 ms after
      an edit, count matches the dirty projects, disappears after sync
      (§8 S9).
- [ ] **S10 — Backup failure.** Expected: no write, detailed error,
      created copies discarded, cancel entry in the log, no project file
      changed (§8 S10).

## Platform-specific checks (spec §15.3)

Pass means the named platform condition is handled on that OS without a
data-loss or partial-write defect (§15.5); record the observation and the
OS/leg. Where `docs/manual-smoke.md` gives the detailed criteria, follow
that item instead of inventing a new one.

**Windows**

- [ ] Case-insensitive NTFS — projects and target files resolve by name
      regardless of case (§15.3; the smoke file's S1/S2 duplicate checks
      exercise the same shape).
- [ ] Long paths — follow the smoke file's S7 "Windows anchored write over
      a long project" check: a target path over 260 characters, sync
      twice, both runs written (§15.3; T-400/D-364).
- [ ] Junctions — a junction inside a scanned root is handled without a
      duplicate or a lost repository (§15.3).
- [ ] Locked files — a real held-open target inside a real run follows
      `docs/manual-smoke.md` item 6 (§15.3; §15.2 T-F8).
- [ ] CRLF in repositories — the scheme-B content outside the managed
      block keeps its line breaks (§15.3; D-22).
- [ ] Write rights in protected folders — an unwritable target is refused
      with `E_NO_WRITE_ACCESS` and only that project is marked (§15.3;
      §15.2 T-F5).

**macOS**

- [ ] Case-insensitive APFS — name resolution and duplicate detection
      behave as on a case-sensitive volume (§15.3).
- [ ] NFD names — a folder or project name in decomposed form is handled
      without a duplicate or a lost target (§15.3).
- [ ] Permission prompts for Desktop, Documents and external volumes
      during a scan — the prompt is answered or the denial is reported
      with a reason, and the scan continues (§15.3).
- [ ] Symlinks — a symlinked repository or target is handled without a
      duplicate or a lost write (§15.3).

**Linux**

- [ ] Rights and owners — the backups folder is `0700` and the DB file
      `0600`, and files made by an unprivileged run stay owned by that
      user; a root launch's warning is smoke item 11 (§15.3; SEC-007,
      NFR-023).
- [ ] Symlinks — a symlinked target or repository is handled without a
      duplicate or a lost write (§15.3).
- [ ] XDG folders — the data directory follows the spec §5.5 identifier
      under the XDG data home (§15.3).
- [ ] Wayland and X11 smoke — the app opens and the matrix responds under
      both session types available on the machine (§15.3).
- [ ] Running the AppImage — follow `docs/manual-smoke.md` item 17,
      including the extract-and-run escape where FUSE is absent (§15.3).

## Release pipeline — the staged tag runs and installed-side smoke (D-514, D-519)

These items are the T-234/T-581 handoff. The release ships per platform in
the fixed order Linux → Windows → macOS (D-519, the owner ruling of
2026-12-06): the tag push runs the linux phase and opens the draft, and the
owner dispatches each later phase on the tag after that platform's checks
pass. Locally, only `actionlint`, the release script unit tests and the
format/lint/typecheck/frontend suites were run: no release build, no signing
with the real secrets, no artifact rename, no draft population across
dispatches and no tag-ref dispatch have been exercised (D-514, D-519, the
workflow header). Every build, rename, draft, install and update item below
stays empty until the real runs prove them; the owner checks and the
optional rehearsal are pre-tag work.

- [ ] **Optional pre-tag dispatch rehearsal** (CONTRIBUTING.md,
      "Making a release"; release.yml). Run over a branch, with the phase
      input; the linux phase is the faithful rehearsal of the upcoming tag
      push. Expected: the phase's build, signing and its solo `latest.json`
      are available as workflow artifacts, with NO draft created. A
      rehearsal does not prove the draft step, the tag check, or the
      accumulation over the draft.
- [ ] **First real `vX.Y.Z` tag run — the linux phase** (release.yml,
      D-514, D-519). Expected: the tag push builds the pinned
      `ubuntu-24.04` leg only — deb and AppImage, with signed update
      artifacts and no missing signature — and opens the draft carrying
      them; the draft's `latest.json` holds exactly `linux-x86_64-deb` and
      `linux-x86_64-appimage`.
- [ ] **Windows phase dispatch** (release.yml, D-519). Expected:
      `gh workflow run release.yml --ref vX.Y.Z -f phase=windows` builds
      the Windows NSIS leg, the draft gains the setup `.exe` and `.sig`,
      and `latest.json` gains `windows-x86_64` beside the two Linux keys.
      The run refuses if no draft exists or the Linux artifacts are
      missing (the fixed order).
- [ ] **macOS phase dispatch** (release.yml, D-514, D-519). Expected:
      `gh workflow run release.yml --ref vX.Y.Z -f phase=macos` builds
      both macOS legs; each renames its `.app.tar.gz` and `.sig` to
      `<Product>_<version>_<aarch64|x64>.app.tar.gz` (+ `.sig`) — exactly
      one archive per leg — and the draft gains both dmgs and both renamed
      updater pairs; `latest.json` now carries all five platform keys.
- [ ] **`latest.json` validity at every step** (release.yml, D-519).
      Expected: after each phase, the manifest in the draft carries
      exactly the shipped platforms' keys (the sets in the three items
      above), each with the matching signed artifact, an RFC 3339
      `pub_date` and the CHANGELOG notes; the file is inspectable in the
      draft before publishing.
- [ ] **Install-side smoke per platform, at its phase** (D-514; detailed
      steps in `docs/manual-smoke.md` item 17; spec §14). Run each
      platform's install check when its phase ships, before dispatching
      the next phase: the AppImage runs and the deb installs through apt
      with the webkit2gtk-4.1 dependency resolved (linux phase); the
      Windows NSIS installer completes per-user without admin rights (a
      SmartScreen warning is possible — §14's Windows row, D-27's
      unsigned-installer fact) (windows phase); the unsigned dmg opens
      after the explicit context-menu confirm (macos phase). Record the
      OS versions and the artifacts used.
- [ ] **Publish the draft after the final phase** (CONTRIBUTING.md,
      D-519). While the release is a draft, a platform whose phase has
      not shipped keeps the previous version — the stable feed still
      serves the previous release, so its update checks find nothing new.
      Publishing before every phase has shipped is a one-way door: every
      older not-yet-shipped install's update check then FAILS with the
      updater's missing-platform error (verified from the
      tauri-plugin-updater 2.14.1 sources; the About window shows the
      failure in its error region), and the remaining phases cannot join
      the published release — the pipeline never touches one — so those
      installs keep failing until the next version. To finish such a
      release anyway: revert it to a draft
      (`gh release edit vX.Y.Z --draft`), dispatch the missing phases,
      publish again. If you publish early, record the decision, the
      observed behavior, and the recovery here.
- [ ] **An actual update from an older installed version** (D-514; spec
      §7.9 UPD-001/002/003, REL-002). Close this box AFTER the release is
      published: a draft is not served by the stable feed. Install the
      previous published version, or — for the first release, which has no
      older published version — a locally built pre-tag build carrying the
      previous (lower) version, then
      expect: the shipped stable feed offers the new version, the signed
      artifact verifies and installs only after confirmation, About shows
      "Installed — restart to apply", and after the restart the running
      version and the shown change list come from `latest.json`. The
      fixture-backed half is `docs/manual-smoke.md` item 8; this item uses
      the published release.

## Accepted updater residuals (T-628, D-622/D-623)

These three updater facts are accepted residuals, recorded here so a
release is never shipped on the assumption that they hold differently.
None of them blocks the gate; each states what is true instead.

- **The artifact is buffered whole before it is verified.** The
  updater plugin accumulates the entire downloaded artifact in memory
  and runs minisign verification only on the assembled buffer. The
  app's only bound is time — the 15-minute total request budget; there
  is no size cap, and none can be imposed app-side while the plugin
  owns the download. A tampered or hostile feed endpoint could
  therefore exhaust the app process's memory within that budget,
  before any signature check. The same whole-buffer read applies at
  check time: the plugin reads the manifest response whole inside its
  `check`, bounded only by the 30-second request budget, and that path
  needs no confirmation (the startup gate defaults on) — the notes
  clamp (D-622) bounds only the copy that leaves `check_release`.
  Accepted: the feed is the fixed HTTPS
  GitHub Releases URL; the artifact-install path needs a
  user-confirmed install (the check-time manifest read above does
  not); the impact is bounded to this process's memory and time, and
  nothing is installed before the signature verifies. Closing it means replacing
  the plugin's download path — a separate dependency decision.
- **Manifest notes and version are unsigned display text.** No
  signature verification happens at check time (the artifact signature
  is verified at download/install); the announced version and the
  release notes shown in About are network text the feed controls.
  Their size is bounded at the check boundary (D-622): notes are
  truncated at 16,384 code points with the trimmed count named, and
  the version at the 64-code-point echo cap. The content itself stays
  unauthenticated display text — the app never acts on it; the install
  decision rests on signature verification.
- **The deb update install may request elevation (SEC-012 exception,
  owner ruling 2026-12-13, D-623).** Installing a system `.deb`
  package needs root, so the plugin's deb path prompts through
  `pkexec` (or a graphical/terminal `sudo`) to run `dpkg -i` — only
  after the user confirms the update. The AppImage path rewrites the
  user's own executable file and never elevates. SEC-012/NFR-011 scope
  the no-elevation claim to the app process accordingly.

## Owner procedure and sign-off

The procedure itself is `CONTRIBUTING.md` → "Making a release"; this is
its checklist form, linked from there and from `docs/release-keys.md`.

- [ ] Bump the root `Cargo.toml` `[workspace.package]` version,
      `package.json` and `src-tauri/tauri.conf.json` together, in the
      change turning `## [Unreleased]` into the released section
      (CONTRIBUTING.md, D-513).
- [ ] Verify every "before the tag" box above (including the signing
      secrets; the dispatch rehearsal is optional), then push `vX.Y.Z` —
      the tag must equal the declared version exactly
      (CONTRIBUTING.md, D-514). The push runs the linux phase and opens
      the draft.
- [ ] Ship the platforms in the fixed order: after a platform's per-OS
      boxes and install-side smoke pass, dispatch the next phase on the
      tag (`gh workflow run release.yml --ref vX.Y.Z -f phase=windows`,
      then `-f phase=macos`); a re-dispatch of an earlier phase repairs
      it (CONTRIBUTING.md, D-519).
- [ ] Review the draft: artifacts, notes, `latest.json`, then publish it
      (CONTRIBUTING.md). Record the staged-run and install-side results
      on the draft; record the real-update result after publishing.
- [ ] Record the sign-off below with links to the evidence; an empty box
      is an open gate, not a pass.

| Field                        | Value |
| ---------------------------- | ----- |
| Version / tag                |       |
| Date of the §15.5 gate       |       |
| OS and architecture legs run |       |
| CI run links                 |       |
| Draft / release link         |       |
| Owner sign-off               |       |
