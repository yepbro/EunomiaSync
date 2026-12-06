// Unit tests for the release version agreement gate (T-234). Zero
// dependencies on purpose — the script has none either: `node --test` runs
// them, in CI (lint job) and locally.
//
// The oracles are the documented contract, not the implementation:
// CONTRIBUTING.md "Versioning and release notes" (three agreeing sites,
// X.Y.Z only, tag = v + version, D-513) and the root `Cargo.toml`'s actual
// `[workspace.package]` table. The expected values below are written by hand
// from those documents.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  InputError,
  MismatchError,
  VERSION_PATTERN,
  assertConsistentVersions,
  checkTag,
  parseCargoWorkspaceVersion,
  parseJsonVersion,
  tagForVersion,
} from './version.mjs'

const script = fileURLToPath(new URL('./version.mjs', import.meta.url))
// The real manifests are the integration oracle: the repo's current state
// must pass the gate (the workflow runs this exact check on every leg).
// The expected version is DERIVED from the real package.json, not typed as
// a literal — a literal would pin today's snapshot and redden the release
// commit that legitimately bumps it (the round-1 review P1-1).
const realRoot = fileURLToPath(new URL('../../../', import.meta.url))
const realCargoToml = readFileSync(new URL('../../../Cargo.toml', import.meta.url), 'utf8')
const realPackageJson = readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
const realTauriConf = readFileSync(
  new URL('../../../src-tauri/tauri.conf.json', import.meta.url),
  'utf8',
)
const realVersion = JSON.parse(realPackageJson).version

function sources({ cargo, pkg = realPackageJson, conf = realTauriConf } = {}) {
  return {
    'Cargo.toml [workspace.package]': cargo ?? realCargoToml,
    'package.json': pkg,
    'src-tauri/tauri.conf.json': conf,
  }
}

function run(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the script did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('parseCargoWorkspaceVersion: the real root Cargo.toml yields its version', () => {
  const { value } = parseCargoWorkspaceVersion(realCargoToml)
  // The independent oracle is the other declaration site: the
  // [workspace.package] version must equal package.json's (CONTRIBUTING's
  // three-sites invariant). No line-number pin — a header edit above the
  // table is not a behavior change.
  assert.equal(value, realVersion)
})

test('parseCargoWorkspaceVersion: other tables, comments and CRLF do not leak in', () => {
  const text = [
    '[workspace]',
    'members = ["crates/*"]',
    '',
    '[workspace.package]',
    'edition = "2024"',
    'version = "1.2.3" # released',
    '',
    '[workspace.dependencies]',
    'serde = { version = "9.9.9" }',
    '',
  ].join('\r\n')
  assert.equal(parseCargoWorkspaceVersion(text).value, '1.2.3')
})

test('parseCargoWorkspaceVersion: refuses the shapes it must not guess', () => {
  // A version under another table is invisible to [workspace.package].
  assert.throws(() => parseCargoWorkspaceVersion('[package]\nversion = "1.0.0"\n'), InputError)
  // No table, no key, a duplicated key, an unquoted value.
  assert.throws(() => parseCargoWorkspaceVersion('edition = "2024"\n'), InputError)
  assert.throws(
    () => parseCargoWorkspaceVersion('[workspace.package]\nversion = "1.0.0"\nversion = "2.0.0"'),
    InputError,
  )
  assert.throws(
    () => parseCargoWorkspaceVersion('[workspace.package]\nversion = 1.0.0\n'),
    InputError,
  )
})

test('parseJsonVersion: the string field, or a loud refusal', () => {
  assert.equal(parseJsonVersion('{"version": "4.5.6"}', 'x.json'), '4.5.6')
  for (const bad of ['{"name": "x"}', '{"version": 12}', '{"version": ""}', 'not json', '[]']) {
    assert.throws(() => parseJsonVersion(bad, 'x.json'), InputError, bad)
  }
})

test('VERSION_PATTERN: SemVer core only, per the D-513 grammar', () => {
  for (const good of ['0.0.1', '0.1.0', '10.20.30', '1.0.0']) {
    assert.equal(VERSION_PATTERN.test(good), true, good)
  }
  for (const bad of [
    '1.0.0-rc1', // pre-release: outside the grammar on purpose
    '1.0.0+build', // build metadata: same ruling
    '1.0',
    '1',
    'v1.0.0',
    '1.0.0.0',
    '01.0.0', // SemVer forbids leading zeroes; the updater's semver crate rejects them
    '1.0.0 ',
    '',
  ]) {
    assert.equal(VERSION_PATTERN.test(bad), false, bad)
  }
})

test('assertConsistentVersions: the real repo state agrees', () => {
  assert.equal(assertConsistentVersions(sources()), realVersion)
})

test('assertConsistentVersions: each disagreeing site is named with its value', () => {
  // The drift value is derived from the real version (never equal to it,
  // whatever the repo currently declares — a fixed literal would silently
  // stop disagreeing on some future bump).
  const [major, minor, patch] = realVersion.split('.').map(Number)
  const drift = `${major}.${minor + 1}.${patch}`
  const cases = [
    { pkg: `{"version": "${drift}"}`, site: 'package.json' },
    { conf: `{"version": "${drift}"}`, site: 'src-tauri/tauri.conf.json' },
    {
      cargo: `[workspace.package]\nversion = "${drift}"\n`,
      site: 'Cargo.toml [workspace.package]',
    },
  ]
  for (const overrides of cases) {
    assert.throws(
      () => assertConsistentVersions(sources(overrides)),
      (error) => {
        assert.ok(error instanceof MismatchError, error)
        // The site AND its value: naming the site that actually drifted,
        // not just "some site appears in the report".
        assert.ok(error.message.includes(`${overrides.site}: ${drift}`), error.message)
        return true
      },
      overrides.site,
    )
  }
})

test('assertConsistentVersions: a non-X.Y.Z manifest version is a mismatch', () => {
  assert.throws(
    () => assertConsistentVersions(sources({ pkg: '{"version": "0.2.0-rc.1"}' })),
    (error) => {
      assert.ok(error instanceof MismatchError, error)
      assert.ok(error.message.includes('pre-release'), error.message)
      return true
    },
  )
})

test('checkTag: exact v + version, empty means no check', () => {
  checkTag('', '0.1.0') // no tag supplied — not an error
  checkTag(undefined, '0.1.0')
  checkTag('v0.1.0', '0.1.0')
  for (const badTag of ['0.1.0', 'v0.1.0-rc1', 'v0.1', 'v0.10.0', 'V0.1.0']) {
    assert.throws(() => checkTag(badTag, '0.1.0'), MismatchError, badTag)
  }
  assert.equal(tagForVersion('0.1.0'), 'v0.1.0')
})

test('CLI: prints only the version, exit 0; failures exit 1/2 with messages', () => {
  const ok = run([])
  assert.equal(ok.status, 0)
  assert.equal(ok.stdout.trim(), realVersion)
  assert.equal(ok.stderr, '')

  // A tag that disagrees with the manifests: judgment failure, exit 1.
  const wrongTag = run(['v9.9.9'])
  assert.equal(wrongTag.status, 1)
  assert.ok(wrongTag.stderr.includes('does not match'), wrongTag.stderr)

  // An empty-string tag is the documented "no tag" spelling.
  assert.equal(run(['']).status, 0)

  // Usage: more than one argument.
  const usage = run(['v0.1.0', 'extra'])
  assert.equal(usage.status, 2)
  assert.ok(usage.stderr.includes('usage'), usage.stderr)
})

test('CLI: runs against the real repo from its own directory', () => {
  // The script resolves the repo root from import.meta.url, so invoking it
  // from a different CWD (as CI does from the workspace root, and a shell
  // might from elsewhere) must still find the manifests.
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    cwd: realRoot,
  })
  assert.equal(result.status, 0)
  assert.equal(result.stdout.trim(), realVersion)
})
