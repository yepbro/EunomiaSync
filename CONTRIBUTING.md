# Contributing to EunomiaSync

First off, thank you for considering contributing to EunomiaSync! It's people like you that make this project better for everyone.

## Code of Conduct

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md). Please read it before interacting with the project.

## How Can I Contribute?

### Reporting Bugs

Bugs are tracked as [GitHub issues](https://github.com/yepbro/EunomiaSync/issues). Before creating a bug report, please check that the issue has not already been reported. When creating a bug report, please include:

- A clear and descriptive title
- Steps to reproduce the problem
- Expected and actual behavior
- Your operating system, application version, and other relevant environment details
- Screenshots or logs, if applicable

### Suggesting Enhancements

Enhancement suggestions are also tracked as GitHub issues. Please provide:

- A clear and descriptive title
- A detailed description of the proposed feature
- Explain why this enhancement would be useful to most users

For significant changes, please open an issue for discussion before starting implementation. This helps avoid investing time in changes that may not align with the project's direction.

### Pull Requests

1. Fork the repository and create your branch from `main`.
2. If you've added code that should be tested, add tests.
3. Ensure the test suite passes and the code is properly formatted (see below).
4. Keep pull requests focused on a single change whenever possible.
5. Provide a clear description of the problem and the proposed solution.
6. Link related issues, if applicable.
7. Be prepared to address review feedback.

All contributions must comply with the project's [Contributor License Agreement](CLA.md). See the **Contributor License Agreement (CLA)** section below.

## Contributor License Agreement (CLA)

Before a contribution can be merged, its author must explicitly accept the project's [Contributor License Agreement](CLA.md).

The CLA is intended to:

- Allow the project to distribute contributions under its existing open-source licenses.
- Allow the project owner to offer the project, including contributions, under additional licenses, including commercial or proprietary licenses.
- Provide the necessary copyright and patent permissions while allowing contributors to retain ownership of their contributions.

**What this means for contributors:**

- You retain the copyright to your contributions.
- You grant the project owner the rights described in the CLA.
- You do not give up your right to use your own contributions elsewhere.
- You are not required to provide ongoing support or maintenance for your contributions.
- You must have the legal right to submit the contribution and agree to the CLA.

Please read [CLA.md](CLA.md) before submitting a pull request.

The CLA must be accepted explicitly through the project's designated acceptance process. Merely submitting a pull request does not constitute acceptance.

If you have previously contributed to the project, you may be asked to accept the CLA for your earlier contributions as well. Contributions not covered by an accepted CLA may remain subject to their original licensing terms.

## Development Setup

The project is a cross-platform desktop application built with Rust, Tauri 2, and Vue 3.

Prerequisites:

- [Rust](https://rustup.rs/) (the pinned 1.100.0 toolchain — rustup installs it from `rust-toolchain.toml`)
- [Node.js](https://nodejs.org/) (LTS) with [pnpm](https://pnpm.io/) (install via `corepack enable` or the [standalone script](https://pnpm.io/installation))
- Tauri 2 system dependencies (see the [Tauri prerequisites](https://tauri.app/start/prerequisites/))

```bash
git clone git@github.com:yepbro/EunomiaSync.git
cd EunomiaSync
pnpm install
pnpm run tauri dev    # run the app in development mode
```

## Code Style and Checks

Before submitting a pull request, please make sure all checks pass:

```bash
cargo fmt --all -- --check   # check Rust formatting
cargo clippy --workspace --all-targets -- -D warnings   # lint Rust code
cargo deny check             # lint dependencies (licenses, advisories, duplicates)
cargo test --workspace       # run Rust tests
pnpm run lint                # lint frontend code (ESLint)
pnpm run format:check        # check frontend formatting (Prettier)
pnpm run typecheck           # TypeScript type checking
pnpm run lint:workflows      # lint GitHub Actions workflows (actionlint; the release archive is fetched once and sha256-checked against the pinned checksums)
pnpm run test                # run frontend unit tests (Vitest)
pnpm run e2e                 # run browser end-to-end tests (Playwright)
pnpm run e2e e2e/smoke.spec.ts   # targeted run: pass files directly, never with a literal `--` (Playwright then runs the full suite); details in README.md
```

The e2e run includes a local-only webkit project (the T-587 hit-test pin,
scoped to `e2e/s5-edit-variants.spec.ts`); it needs the WebKit browser once:
`pnpm exec playwright install webkit`. CI installs chromium only and runs
the chromium project (see `playwright.config.ts` and DECISIONS.md D-528).

Beyond `ci.yml` and `release.yml`, two more workflows live in `.github/workflows/`: `.github/workflows/perf.yml` runs the spec's §12.2 bench rows (the five criterion targets plus the `matrix-scroll-perf` spec) on manual `workflow_dispatch` (see DECISIONS.md D-527), and `.github/workflows/ci-rerun.yml` re-runs CI legs cancelled by runner infrastructure (see DECISIONS.md D-078); `ARCHITECTURE.md`'s CI section is the full reference for all four workflows.

### Running Rust tests on Windows

`cargo test --workspace` on Windows currently dies at process start with
`STATUS_ENTRYPOINT_NOT_FOUND` (`0xc0000139`): the test executables link
without an application manifest — tauri-build embeds it into `[[bin]]`
targets only ([tauri-apps/tauri#13419](https://github.com/tauri-apps/tauri/issues/13419))
— so the loader binds Common-Controls v5 and the v6-only
`TaskDialogIndirect` import (via tao/tauri) cannot resolve. CI stages the
app manifest beside the test executables (see the staging step in
`.github/workflows/ci.yml` and DECISIONS.md D-074); locally, copy it the
same way before running the tests:

```powershell
Get-ChildItem target\debug\build\eunomia-sync -Recurse -Filter *.exe -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match '\\out\\' } |
  ForEach-Object { Copy-Item src-tauri\windows\app.manifest "$($_.FullName).manifest" -Force }
Get-ChildItem target\debug\deps -Filter 'eunomia_sync*.exe' -ErrorAction SilentlyContinue |
  ForEach-Object { Copy-Item src-tauri\windows\app.manifest "$($_.FullName).manifest" -Force }
```

The first glob covers cargo 1.100+ (its build-dir layout v2 places test
executables in `build\<pkg>\<hash>\out`), the second the older `deps\`
layout. Delete this section when a durable fix lands upstream.

### Pre-commit Hooks

Git pre-commit hooks are installed automatically: running `pnpm install` executes the `prepare` script, which sets `git config core.hooksPath .githooks`.

The hook runs `cargo fmt --check`, `pnpm run lint`, `pnpm run format:check`, and `pnpm run typecheck` before each commit, so most style issues are caught locally before they reach CI.

## Commit Messages

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <short summary>

<optional body>
```

Common types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`.

## Versioning and release notes

EunomiaSync uses [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html)
(spec REL-002). The version is `MAJOR.MINOR.PATCH` and is declared in three files
that must always agree: the `[workspace.package]` version in the root `Cargo.toml`,
inherited by every workspace member, `package.json`, and `src-tauri/tauri.conf.json`.
Bump all three in the change that adds the changelog release heading.

### When to bump

- **MAJOR** — an incompatible change: a user-visible behavior or data format that
  requires users to act, or the removal of a documented feature.
- **MINOR** — a new backward-compatible feature or a substantial enhancement.
- **PATCH** — a backward-compatible bug fix, or a documentation correction that
  ships with a build.

The stable update channel carries final `MAJOR.MINOR.PATCH` versions. While the major
version is `0`, MINOR is used for features and PATCH for fixes, as SemVer permits.

### Maintaining `CHANGELOG.md`

`CHANGELOG.md` is the single source of release notes. Contributors add entries under
`## [Unreleased]` as their changes land — every user-visible fix carries its entry
in the same merge, with the user-visibility trigger named in the task brief or the
review (DECISIONS.md D-572); a release replaces that heading with a version
section and starts a fresh, empty `Unreleased`. The format is
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) with these rules:

- `## [Unreleased]` is present immediately below the file's title and introduction
  at all times.
- A released section is `## [X.Y.Z] - YYYY-MM-DD`, with a zero-padded ISO date and
  a version label identical to the one in the three manifests. Sections are in
  descending version order, below `Unreleased`.
- Change types use exactly these headings, in this order; omit a type with no
  entries: `### Added`, `### Changed`, `### Deprecated`, `### Removed`, `### Fixed`,
  `### Security`.
- Each entry is one `- ` bullet on a single line of plain text, with no backticks,
  links or other inline markup. It describes a user-visible change; it does not
  carry a task number or a commit hash.
- HTML comments (`<!-- ... -->`, single- or multi-line, opened at a line's
  beginning) are editor notes, not content: the release workflow's notes
  extraction skips them, and a comment left open inside a section makes it fail
  loudly instead of silently swallowing the entries that follow.
- Link definitions at the bottom of the file connect each released heading to the
  GitHub comparison with the previous release
  (`https://github.com/yepbro/EunomiaSync/compare/<previous tag>...<tag>`). A
  `[Unreleased]` definition, when present, compares from the latest release tag to
  `HEAD`; the first release links to its tag instead of a comparison. Tags are
  `vX.Y.Z` (the release workflow's trigger and check); the script-owned `last` tag
  is a daily-report marker, not a release. A link label matches its heading label
  exactly.
- A released section is never rewritten. Corrections go into `Unreleased` and ride
  the next patch release.

### How release notes are consumed

The release workflow (`.github/workflows/release.yml`, T-234) takes the bullets
under the released version's section as the change list and publishes their
texts, with the leading `- ` removed and joined by single newlines, as the
`notes` field of `latest.json`. The app already reads that field and shows each
line as escaped plain text in the About window's update card (REL-002's update
dialog, UPD-002). The same text is the GitHub Release draft's body. A staged
release (below) serves the same notes at every phase: each phase's run rebuilds
`latest.json` over the accumulated platforms with the section's notes unchanged.
The workflow parses headings and bullets mechanically, so prose outside the
sections is not release notes, and it depends on this grammar staying stable.

### Making a release

Before any release, including 1.0.0, the owner walks
`docs/release-checklist.md` — the gate for the spec's §15.5 conditions,
the per-OS manual runs and the staged-tag/install evidence. Record results
there; the steps below are the procedure that checklist verifies.

A release ships per platform, in the fixed order **Linux → Windows → macOS**
(the owner's staged-release ruling of 2026-12-06, D-519): one `vX.Y.Z` tag, one
GitHub Release **draft** that gains a platform's artifacts when its phase ships,
and a `latest.json` that stays valid at every step with exactly the shipped
platforms' keys. The tag must match the version declared in the three manifests
exactly — the workflow checks before building. The owner's procedure:

1. Bump the version in the root `Cargo.toml` (`[workspace.package]`),
   `package.json`, and `src-tauri/tauri.conf.json` together, in the change that
   turns `## [Unreleased]` into the released section (see above).
2. Push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow runs
   the **linux phase**: it builds the deb and AppImage on the pinned
   `ubuntu-24.04` leg, signs the update artifacts, and opens the draft carrying
   them and a `latest.json` with only the two Linux keys
   (`linux-x86_64-deb`, `linux-x86_64-appimage`).
3. Ship the next platform after that platform's checks pass (the per-OS items
   of `docs/release-checklist.md`): dispatch the phase on the tag —
   `gh workflow run release.yml --ref vX.Y.Z -f phase=windows`, then
   `-f phase=macos` after the Windows checks. Each dispatch builds only its
   platform's legs, adds its artifacts to the same draft, and rewrites
   `latest.json` over the accumulated set (Linux keys, then
   `+ windows-x86_64`, then `+ darwin-aarch64`/`darwin-x86_64`). A re-dispatch
   of an earlier phase repairs it — the fresh artifacts replace the same-named
   ones and the manifest is rebuilt; a later phase cannot ship while an earlier
   one is missing (the run refuses).
4. Review the draft (artifacts, notes, `latest.json`) and publish it. The
   updater's stable endpoint serves `latest.json` from the latest
   non-prerelease release.

While the release is a draft, a platform whose phase has not shipped keeps the
previous version: the stable feed still serves the previous release, so that
platform's update checks find nothing new. Publishing before every phase has
shipped is a one-way door with a real cost: a not-yet-shipped platform on an
older version then gets a failed update check (the updater's manifest has no
entry for its target), and the remaining phases cannot join the published
release — the pipeline never touches one — so those installs keep failing until
the next version. The way to finish such a release anyway is to revert it to a
draft (`gh release edit vX.Y.Z --draft`), dispatch the missing phases, and
publish again. The default is to publish after the macOS phase; an early
publish is an owner decision, recorded on the checklist.

Two repository secrets must be set by the owner for the signing step (see
`docs/release-keys.md` — "CI wiring"): `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

A `workflow_dispatch` run over a branch (no tag) exercises one phase's build
without touching any release: it builds the chosen phase's legs, signs,
validates the phase's own artifact set alone, and leaves the artifacts and the
phase's `latest.json` as workflow artifacts for inspection — on a
release-ready tree (the released changelog section present; the gate step
reddens in seconds otherwise, exactly as a tag push would). A branch rehearsal
is most faithful for the linux phase — the later phases' accumulation half
(merging the draft's shipped artifacts under the phase's own) only runs over
the tag. What each run proves and what only a real staged tag run proves is
documented in the workflow file itself.

## Review Process

- Maintainers will review your pull request and may request changes or provide feedback.
- Small, focused pull requests are reviewed and merged faster than large ones.
- Maintainers may ask for additional tests, documentation, or clarification.
- A pull request can only be merged after it has passed the required checks, received maintainer approval, and the contributor has completed the CLA acceptance process.
- Once approved, a maintainer will merge the changes.

## License

EunomiaSync is distributed under the MIT and Apache-2.0 open-source licenses.

By contributing, you agree that your contributions may be distributed under these licenses and that the project owner may also distribute the project under additional license terms, as described in the [Contributor License Agreement](CLA.md).

The CLA does not revoke or restrict rights already granted to recipients under the MIT or Apache-2.0 licenses.
