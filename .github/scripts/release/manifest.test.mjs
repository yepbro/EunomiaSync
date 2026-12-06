// Unit tests for the latest.json assembly (T-234). Zero dependencies —
// `node --test` runs them, in CI (lint job) and locally.
//
// The oracles are external facts, not mirrors of the code: the
// tauri-plugin-updater 2.14.1 manifest schema (RemoteRelease / ReleaseManifestPlatform
// in the installed plugin's updater.rs: version, notes, pub_date RFC 3339,
// platforms keyed by the updater target string), the artifact file names
// the Tauri CLI 2.12.5 bundler writes (verified against its sources:
// nsis/<Product>_<V>_x64-setup.exe, dmg/<Product>_<V>_<arch>.dmg,
// macos/<Product>.app.tar.gz after the workflow's per-arch rename, deb and
// appimage <Product>_<V>_amd64.*), and the CONTRIBUTING.md notes contract.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ASSET_SLOTS,
  ManifestInputError,
  buildManifest,
  classifyArtifacts,
  walkFiles,
} from './manifest.mjs'

const script = fileURLToPath(new URL('./manifest.mjs', import.meta.url))

const VERSION = '0.2.0'
const CHANGELOG = [
  '## [Unreleased]',
  '',
  '## [0.2.0] - 2026-12-06',
  '',
  '### Added',
  '',
  '- Projects can be sorted by name.',
  '',
  '### Fixed',
  '',
  '- The sync button no longer stays dim after a cancelled run.',
  '',
].join('\n')

/** One base64-looking line per signature, distinct so cross-wiring shows. */
const SIG = {
  'windows-setup': 'd2luZG93cy1zaWduYXR1cmU=',
  'updater-aarch64': 'bWFjb3MtYXJtNjQtc2lnbmF0dXJl',
  'updater-x64': 'bWFjb3MteDY0LXNpZ25hdHVyZQ==',
  deb: 'ZGVic2lnbmF0dXJl',
  appimage: 'YXBwaW1hZ2VzaWduYXR1cmU=',
}

/** The full 12-file release tree with the bundler's real names. */
function makeArtifactTree(root) {
  const files = {
    'nsis/EunomiaSync_0.2.0_x64-setup.exe': 'windows installer bytes',
    'nsis/EunomiaSync_0.2.0_x64-setup.exe.sig': `${SIG['windows-setup']}\n`,
    'dmg/EunomiaSync_0.2.0_aarch64.dmg': 'arm64 dmg bytes',
    'dmg/EunomiaSync_0.2.0_x64.dmg': 'x64 dmg bytes',
    // The workflow renamed the bundler's EunomiaSync.app.tar.gz per arch
    // (both legs write the same plain name; release assets need unique names).
    'macos/EunomiaSync_0.2.0_aarch64.app.tar.gz': 'arm64 app archive',
    'macos/EunomiaSync_0.2.0_aarch64.app.tar.gz.sig': `${SIG['updater-aarch64']}\n`,
    'macos/EunomiaSync_0.2.0_x64.app.tar.gz': 'x64 app archive',
    'macos/EunomiaSync_0.2.0_x64.app.tar.gz.sig': `${SIG['updater-x64']}\n`,
    'deb/EunomiaSync_0.2.0_amd64.deb': 'deb bytes',
    'deb/EunomiaSync_0.2.0_amd64.deb.sig': `${SIG.deb}\n`,
    'appimage/EunomiaSync_0.2.0_amd64.AppImage': 'AppImage bytes',
    'appimage/EunomiaSync_0.2.0_amd64.AppImage.sig': `${SIG.appimage}\n`,
  }
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
  }
  return root
}

function buildTree() {
  const dir = mkdtempSync(join(tmpdir(), 'release-manifest-'))
  return { dir, artifacts: makeArtifactTree(join(dir, 'artifacts')) }
}

function run(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the script did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('ASSET_SLOTS: every platform slot has a sig twin; patterns are unambiguous', () => {
  const slots = ASSET_SLOTS.map(({ slot }) => slot)
  for (const { slot, key } of ASSET_SLOTS) {
    if (key === undefined) continue
    assert.ok(slots.includes(`${slot}-sig`), `${slot} needs a ${slot}-sig twin`)
  }
  // The whole expected release set: 12 slots, 5 platform entries.
  assert.equal(slots.length, 12)
  assert.equal(ASSET_SLOTS.filter((entry) => entry.key !== undefined).length, 5)
})

test('walkFiles: recursive, files only, path-separator agnostic', () => {
  const { dir, artifacts } = buildTree()
  try {
    const names = walkFiles(artifacts)
      .map((path) => path.split(/[\\/]/).pop())
      .sort()
    assert.equal(names.length, 12)
    assert.ok(names.includes('EunomiaSync_0.2.0_x64-setup.exe'))
    assert.ok(names.includes('EunomiaSync_0.2.0_aarch64.app.tar.gz.sig'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.throws(() => walkFiles(join(tmpdir(), 'no-such-release-dir-xyz')), ManifestInputError)
})

test('classifyArtifacts: the full tree fills every slot exactly once', () => {
  const { dir, artifacts } = buildTree()
  try {
    const slots = classifyArtifacts(artifacts)
    assert.equal(slots.size, 12)
    assert.equal(slots.get('windows-setup').split(/[\\/]/).pop(), 'EunomiaSync_0.2.0_x64-setup.exe')
    assert.equal(slots.get('updater-x64').split(/[\\/]/).pop(), 'EunomiaSync_0.2.0_x64.app.tar.gz')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('classifyArtifacts: missing, duplicated and stray files are refused', () => {
  const cases = {
    missing: (root) => {
      makeArtifactTree(root)
      rmSync(join(root, 'nsis/EunomiaSync_0.2.0_x64-setup.exe.sig'))
    },
    duplicated: (root) => {
      makeArtifactTree(root)
      mkdirSync(join(root, 'dmg2'), { recursive: true })
      writeFileSync(join(root, 'dmg2/EunomiaSync_0.2.0_aarch64.dmg'), 'dupe')
    },
    stray: (root) => {
      makeArtifactTree(root)
      writeFileSync(join(root, 'notes.txt'), 'not an artifact')
    },
    'stray sig': (root) => {
      makeArtifactTree(root)
      writeFileSync(join(root, 'macos/EunomiaSync.app.tar.gz.sig'), 'orphan')
    },
  }
  for (const [name, populate] of Object.entries(cases)) {
    const dir = mkdtempSync(join(tmpdir(), 'release-manifest-'))
    try {
      populate(dir)
      assert.throws(() => classifyArtifacts(dir), ManifestInputError, name)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('buildManifest: the exact updater manifest (the plugin schema oracle)', () => {
  const { dir, artifacts } = buildTree()
  try {
    const { manifest, notes, pubDate, assetNames } = buildManifest({
      repo: 'yepbro/EunomiaSync',
      version: VERSION,
      changelogText: CHANGELOG,
      artifactsDir: artifacts,
    })
    // The schema fields, exactly as RemoteRelease deserializes them.
    assert.deepEqual(Object.keys(manifest), ['version', 'notes', 'pub_date', 'platforms'])
    assert.equal(manifest.version, '0.2.0')
    assert.equal(manifest.pub_date, '2026-12-06T00:00:00Z')
    assert.equal(
      manifest.notes,
      'Projects can be sorted by name.\nThe sync button no longer stays dim after a cancelled run.',
    )
    assert.equal(notes, manifest.notes)
    assert.equal(pubDate, manifest.pub_date)
    // Five platform keys; Linux carries both install types, qualified.
    assert.deepEqual(Object.keys(manifest.platforms), [
      'windows-x86_64',
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-x86_64-deb',
      'linux-x86_64-appimage',
    ])
    assert.deepEqual(Object.keys(manifest.platforms['darwin-x86_64']), ['signature', 'url'])
    assert.equal(manifest.platforms['windows-x86_64'].signature, SIG['windows-setup'])
    assert.equal(
      manifest.platforms['windows-x86_64'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_x64-setup.exe',
    )
    assert.equal(
      manifest.platforms['darwin-aarch64'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_aarch64.app.tar.gz',
    )
    assert.equal(manifest.platforms['darwin-aarch64'].signature, SIG['updater-aarch64'])
    assert.equal(
      manifest.platforms['linux-x86_64-deb'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_amd64.deb',
    )
    assert.equal(manifest.platforms['linux-x86_64-appimage'].signature, SIG.appimage)
    // All 12 files (5 platform artifacts + 5 sigs + 2 dmgs) are release assets.
    assert.equal(assetNames.length, 12)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildManifest: bad repo, bad version, bad changelog, bad signatures', () => {
  const { dir, artifacts } = buildTree()
  try {
    assert.throws(
      () =>
        buildManifest({
          repo: 'yepbro',
          version: VERSION,
          changelogText: CHANGELOG,
          artifactsDir: artifacts,
        }),
      ManifestInputError,
      'repo without owner/name',
    )
    assert.throws(
      () =>
        buildManifest({
          repo: 'https://github.com/yepbro',
          version: VERSION,
          changelogText: CHANGELOG,
          artifactsDir: artifacts,
        }),
      ManifestInputError,
      'repo with a scheme',
    )
    assert.throws(
      () =>
        buildManifest({
          repo: 'yepbro/EunomiaSync',
          version: '0.2.0-rc1',
          changelogText: CHANGELOG,
          artifactsDir: artifacts,
        }),
      ManifestInputError,
      'pre-release version',
    )
    // A changelog without the section: notes.mjs's ChangelogError is an
    // InputError subclass, so the manifest refuses to build.
    assert.throws(
      () =>
        buildManifest({
          repo: 'yepbro/EunomiaSync',
          version: '9.9.9',
          changelogText: CHANGELOG,
          artifactsDir: artifacts,
        }),
      ManifestInputError,
      'missing changelog section',
    )
    // A broken signature: empty, multi-line, and non-base64.
    for (const [name, content] of [
      ['empty', '\n'],
      ['multiline', 'AAAA\nBBBB'],
      ['not base64', 'not-base64!!'],
    ]) {
      const broken = makeArtifactTree(join(dir, `broken-${name}`))
      writeFileSync(join(broken, 'appimage/EunomiaSync_0.2.0_amd64.AppImage.sig'), content)
      assert.throws(
        () =>
          buildManifest({
            repo: 'yepbro/EunomiaSync',
            version: VERSION,
            changelogText: CHANGELOG,
            artifactsDir: broken,
          }),
        ManifestInputError,
        name,
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI: writes latest.json and the notes file; failures exit 2', () => {
  const { dir, artifacts } = buildTree()
  try {
    const changelog = join(dir, 'CHANGELOG.md')
    writeFileSync(changelog, CHANGELOG)
    const out = join(dir, 'latest.json')
    const notesOut = join(dir, 'notes.txt')
    const ok = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--changelog',
      changelog,
      '--artifacts',
      artifacts,
      '--notes-out',
      notesOut,
      '--out',
      out,
    ])
    assert.equal(ok.status, 0, ok.stderr)
    const written = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(written.version, '0.2.0')
    assert.deepEqual(Object.keys(written.platforms), [
      'windows-x86_64',
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-x86_64-deb',
      'linux-x86_64-appimage',
    ])
    assert.equal(readFileSync(notesOut, 'utf8'), `${written.notes}\n`)
    assert.ok(ok.stdout.includes('latest.json for v0.2.0'), ok.stdout)

    // Usage errors: unknown flag, missing flags, flag without value.
    assert.equal(run(['--repo', 'yepbro/EunomiaSync']).status, 2)
    assert.equal(run(['--bogus', 'x']).status, 2)
    assert.equal(run(['--repo']).status, 2)

    // A bad artifact tree exits 2 with the offending file named.
    const bad = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--changelog',
      changelog,
      '--artifacts',
      join(dir, 'nope'),
      '--notes-out',
      notesOut,
      '--out',
      out,
    ])
    assert.equal(bad.status, 2)
    assert.ok(bad.stderr.includes('cannot read artifact directory'), bad.stderr)

    // An unwritable output is a refusal (exit 2), not a crash with a
    // stack trace (the round-1 review P3-5).
    const unwritable = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--changelog',
      changelog,
      '--artifacts',
      artifacts,
      '--notes-out',
      notesOut,
      '--out',
      join(dir, 'no-such-dir', 'latest.json'),
    ])
    assert.equal(unwritable.status, 2)
    assert.ok(unwritable.stderr.includes('cannot write'), unwritable.stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
