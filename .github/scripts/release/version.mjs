#!/usr/bin/env node
// Release version agreement gate (T-234, spec REL-002/D-513): the three
// version declaration sites must agree — `[workspace.package]` version in
// the root `Cargo.toml` (inherited by every workspace member), `package.json`,
// and `src-tauri/tauri.conf.json` — and, when a release tag is supplied, the
// tag must be exactly `v` + that version. The grammar is X.Y.Z only
// (CONTRIBUTING.md "Versioning and release notes"; pre-release suffixes are
// deliberately outside the rules — D-513 — because the CHANGELOG.md released
// heading admits only X.Y.Z, so a suffixed manifest version could never match
// a released section).
//
// On success the agreed version is printed on stdout (one line, no extras)
// and the exit code is 0 — the release workflow pipes nothing else through
// this channel.
//
// Exit codes: 0 — the sites agree (and the tag, if given, matches);
// 1 — a judgment failure: the sites disagree, a version is not X.Y.Z,
// or the tag does not match (the message names both sides);
// 2 — a usage error or an input the script refuses to judge (a manifest it
// cannot read or parse, a missing `[workspace.package]` version).
//
// Usage, from the repo root:
//   node .github/scripts/release/version.mjs            # check agreement only
//   node .github/scripts/release/version.mjs v0.1.0     # also match the tag
//   RELEASE_TAG=v0.1.0 node .github/scripts/release/version.mjs ''
// An empty-string argument means "no tag" (the workflow passes the tag this
// way: empty on workflow_dispatch runs, where github.ref is a branch).
// Tests: node --test .github/scripts/release/version.test.mjs
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The script cannot judge this input: exit 2, never a silent pass. */
export class InputError extends Error {}
/** The check ran and found a disagreement: exit 1. */
export class MismatchError extends Error {}

/** SemVer core without pre-release/build suffixes — the D-513 grammar. */
export const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

/** The release tag for a version (CONTRIBUTING.md: the workflow's choice). */
export function tagForVersion(version) {
  return `v${version}`
}

/**
 * The `[workspace.package]` version of the root `Cargo.toml`.
 *
 * A line-scan over the table, not a TOML parser: the repo has no toml
 * dependency for scripts, and the manifest's own shape is narrow. Anything
 * unexpected is refused loudly (InputError) rather than guessed: a missing
 * `[workspace.package]` table, no `version` key inside it, two `version`
 * keys, or a version not in quotes. A `version` line under any other table
 * (e.g. `[workspace.dependencies]`) is correctly ignored.
 */
export function parseCargoWorkspaceVersion(text) {
  const lines = text.split(/\r?\n/)
  let inTable = false
  let version
  for (const [index, raw] of lines.entries()) {
    const line = raw.split('#')[0].trim()
    if (line === '') continue
    const table = /^\[([^\]]+)\]$/.exec(line)
    if (table) {
      inTable = table[1] === 'workspace.package'
      continue
    }
    if (!inTable) continue
    const match = /^version\s*=\s*"([^"]*)"\s*$/.exec(line)
    if (match) {
      if (version !== undefined) {
        throw new InputError('Cargo.toml: [workspace.package] declares version twice')
      }
      version = { value: match[1], line: index + 1 }
    } else if (/^version\s*=/.test(line)) {
      throw new InputError(
        `Cargo.toml line ${index + 1}: version must be a quoted string, got ${JSON.stringify(raw.trim())}`,
      )
    }
  }
  if (version === undefined) {
    throw new InputError('Cargo.toml: no version key inside [workspace.package]')
  }
  return version
}

/**
 * The `version` field of a JSON manifest (`package.json`, tauri.conf.json).
 * Refuses a missing or non-string field instead of coercing one.
 */
export function parseJsonVersion(text, source) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InputError(`${source}: not parsable JSON: ${error.message}`)
  }
  const version = parsed?.version
  if (typeof version !== 'string' || version === '') {
    throw new InputError(`${source}: no string "version" field`)
  }
  return version
}

/**
 * The three declaration sites, judged. Returns the agreed X.Y.Z version;
 * throws MismatchError naming every disagreeing site (exit 1) or
 * InputError for a site it cannot read (exit 2).
 *
 * `sources` maps each site's label to its text; `readManifests` (below) is
 * the repo-root convenience wrapper the CLI uses — tests inject their own.
 */
export function assertConsistentVersions(sources) {
  const labels = Object.keys(sources)
  if (labels.length === 0) throw new InputError('no version sources given')
  const versions = new Map()
  for (const label of labels) {
    const value =
      label === 'Cargo.toml [workspace.package]'
        ? parseCargoWorkspaceVersion(sources[label]).value
        : parseJsonVersion(sources[label], label)
    if (!VERSION_PATTERN.test(value)) {
      throw new MismatchError(
        `${label}: ${JSON.stringify(value)} is not X.Y.Z — the changelog grammar ` +
          '(CONTRIBUTING.md, D-513) has no pre-release or build suffixes',
      )
    }
    versions.set(label, value)
  }
  const distinct = [...new Set(versions.values())]
  if (distinct.length !== 1) {
    const report = [...versions].map(([label, value]) => `  ${label}: ${value}`).join('\n')
    throw new MismatchError(
      'the version declaration sites disagree:\n' +
        report +
        '\nbump all three in the change that adds the changelog release heading',
    )
  }
  return distinct[0]
}

/** The tag must be exactly `v` + the agreed version. */
export function checkTag(tag, version) {
  if (tag === undefined || tag === '') return
  if (tag !== tagForVersion(version)) {
    throw new MismatchError(
      `tag ${JSON.stringify(tag)} does not match the declared version ${JSON.stringify(version)} ` +
        `(expected ${JSON.stringify(tagForVersion(version))})`,
    )
  }
}

/** Reads the three real manifests from the repository root. */
export function readManifests(repoRoot) {
  const read = (relative) => readFileSync(new URL(relative, repoRoot), 'utf8')
  return {
    'Cargo.toml [workspace.package]': read('../../../Cargo.toml'),
    'package.json': read('../../../package.json'),
    'src-tauri/tauri.conf.json': read('../../../src-tauri/tauri.conf.json'),
  }
}

function main(argv) {
  const [tag, ...extra] = argv
  if (extra.length > 0) {
    console.error('usage: version.mjs [tag]   (an empty tag argument checks agreement only)')
    return 2
  }
  let version
  try {
    version = assertConsistentVersions(readManifests(import.meta.url))
    checkTag(tag, version)
  } catch (error) {
    if (!(error instanceof InputError || error instanceof MismatchError)) throw error
    console.error(`release: ${error.message}`)
    return error instanceof MismatchError ? 1 : 2
  }
  console.log(version)
  return 0
}

const isEntryPoint = (() => {
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
  } catch {
    return false
  }
})()

if (isEntryPoint) {
  process.exitCode = main(process.argv.slice(2))
}
