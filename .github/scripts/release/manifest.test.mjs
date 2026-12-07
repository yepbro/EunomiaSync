// Unit tests for the latest.json assembly and the staged-release phase
// model (T-234; the phasing added by T-581/D-519). Zero dependencies —
// `node --test` runs them, in CI (lint job) and locally.
//
// The oracles are external facts, not mirrors of the code: the
// tauri-plugin-updater 2.14.1 manifest schema (RemoteRelease /
// ReleaseManifestPlatform in the installed plugin's updater.rs: version,
// notes, pub_date RFC 3339, platforms keyed by the updater target
// string), the artifact file names the Tauri CLI 2.12.5 bundler writes
// (verified against its sources: nsis/<Product>_<V>_x64-setup.exe,
// dmg/<Product>_<V>_<arch>.dmg, macos/<Product>.app.tar.gz after the
// workflow's per-arch rename, deb and appimage <Product>_<V>_amd64.*),
// the CONTRIBUTING.md notes contract, and — for the phase battery — the
// task card's own phase sets: Linux ships linux-x86_64-deb +
// linux-x86_64-appimage, Windows adds windows-x86_64, macOS adds
// darwin-aarch64 + darwin-x86_64, in the fixed order
// Linux → Windows → macOS.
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
  resolvePresentPhases,
  walkFiles,
} from './manifest.mjs'
import { PHASES, PHASE_ORDER, isKnownPhase, phaseOfSlot } from './phases.mjs'

const script = fileURLToPath(new URL('./manifest.mjs', import.meta.url))
const phasesScript = fileURLToPath(new URL('./phases.mjs', import.meta.url))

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
  deb: 'ZGViLXNpZ25hdHVyZQ==',
  appimage: 'YXBwaW1hZ2Utc2lnbmF0dXJl',
}

/** The files one phase's legs produce, with the bundler's real names. */
const PHASE_FILES = {
  linux: {
    'deb/EunomiaSync_0.2.0_amd64.deb': 'deb bytes',
    'deb/EunomiaSync_0.2.0_amd64.deb.sig': `${SIG.deb}\n`,
    'appimage/EunomiaSync_0.2.0_amd64.AppImage': 'AppImage bytes',
    'appimage/EunomiaSync_0.2.0_amd64.AppImage.sig': `${SIG.appimage}\n`,
  },
  windows: {
    'nsis/EunomiaSync_0.2.0_x64-setup.exe': 'windows installer bytes',
    'nsis/EunomiaSync_0.2.0_x64-setup.exe.sig': `${SIG['windows-setup']}\n`,
  },
  macos: {
    'dmg/EunomiaSync_0.2.0_aarch64.dmg': 'arm64 dmg bytes',
    'dmg/EunomiaSync_0.2.0_x64.dmg': 'x64 dmg bytes',
    // The workflow renamed the bundler's EunomiaSync.app.tar.gz per arch
    // (both legs write the same plain name; release assets need unique names).
    'macos/EunomiaSync_0.2.0_aarch64.app.tar.gz': 'arm64 app archive',
    'macos/EunomiaSync_0.2.0_aarch64.app.tar.gz.sig': `${SIG['updater-aarch64']}\n`,
    'macos/EunomiaSync_0.2.0_x64.app.tar.gz': 'x64 app archive',
    'macos/EunomiaSync_0.2.0_x64.app.tar.gz.sig': `${SIG['updater-x64']}\n`,
  },
}

/**
 * The artifact tree of the given phases' accumulated set — what the
 * release job's union directory holds on a run shipping the last of
 * them (the phases' files merged over the draft's).
 */
function makeArtifactTree(root, phaseNames) {
  for (const name of phaseNames) {
    for (const [relative, content] of Object.entries(PHASE_FILES[name])) {
      const path = join(root, relative)
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, content)
    }
  }
  return root
}

/** The whole release: all three phases' files (the terminal prefix). */
function makeFullTree(root) {
  return makeArtifactTree(root, PHASE_ORDER)
}

function buildTree(phaseNames = PHASE_ORDER) {
  const dir = mkdtempSync(join(tmpdir(), 'release-manifest-'))
  return { dir, artifacts: makeArtifactTree(join(dir, 'artifacts'), phaseNames) }
}

function run(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the script did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function runPhases(args) {
  const result = spawnSync(process.execPath, [phasesScript, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the script did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** buildManifest with the constants filled in; phase/solo vary. */
function build({ artifacts, phase, solo = false, repo = 'yepbro/EunomiaSync', version = VERSION }) {
  return buildManifest({
    repo,
    version,
    changelogText: CHANGELOG,
    artifactsDir: artifacts,
    phase,
    solo,
  })
}

test('the phase model: the fixed order is linux, windows, macos (the card)', () => {
  // The task card fixes the order; the workflow's prefix enforcement and
  // this module's messages lean on exactly this list.
  assert.deepEqual(PHASE_ORDER, ['linux', 'windows', 'macos'])
  assert.deepEqual(Object.keys(PHASES), PHASE_ORDER)
})

test('the phase model: phase slots partition ASSET_SLOTS exactly', () => {
  // Every slot name the phases reference must be a real ASSET_SLOTS
  // slot, the three phases must cover all 12 slots between them (the
  // complete release tree), and no slot may belong to two phases —
  // otherwise a phase's "complete" set would lie about the tree.
  const slotNames = ASSET_SLOTS.map(({ slot }) => slot)
  const allPhaseSlots = PHASE_ORDER.flatMap((name) => PHASES[name].slots)
  assert.equal(allPhaseSlots.length, 12, 'the phases carry 12 slot references')
  assert.deepEqual([...new Set(allPhaseSlots)].sort(), [...slotNames].sort())
  for (const name of PHASE_ORDER) {
    for (const slot of PHASES[name].slots) {
      assert.ok(slotNames.includes(slot), `${slot} must exist in ASSET_SLOTS`)
      assert.equal(phaseOfSlot(slot), name, `${slot} belongs to the ${name} phase only`)
    }
  }
  assert.equal(phaseOfSlot('not-a-slot'), undefined)
  for (const [phase, known] of [
    ['linux', true],
    ['windows', true],
    ['macos', true],
    ['darwin', false],
    ['', false],
  ]) {
    assert.equal(isKnownPhase(phase), known, `isKnownPhase(${JSON.stringify(phase)})`)
  }
})

test('the phase model: every key-bearing slot has its -sig twin in its phase', () => {
  // buildManifest reads a key slot's signature from `<slot>-sig` inside
  // the same phase; a phase that split the pair would emit a platform
  // entry whose signature read is the model's inconsistency guard.
  for (const name of PHASE_ORDER) {
    const slots = PHASES[name].slots
    for (const { slot, key } of ASSET_SLOTS) {
      if (key === undefined) continue
      if (slots.includes(slot)) {
        assert.ok(slots.includes(`${slot}-sig`), `${name}: ${slot} needs ${slot}-sig with it`)
      }
    }
  }
})

test('phases.mjs CLI: the matrix per phase, and refusals exit 2', () => {
  // The plan job consumes this JSON as strategy.matrix.os — the runner
  // labels are D-514's matrix, split per phase.
  assert.deepEqual(JSON.parse(runPhases(['--phase', 'linux', '--matrix']).stdout), ['ubuntu-24.04'])
  assert.deepEqual(JSON.parse(runPhases(['--phase', 'windows', '--matrix']).stdout), [
    'windows-latest',
  ])
  assert.deepEqual(JSON.parse(runPhases(['--phase', 'macos', '--matrix']).stdout), [
    'macos-15',
    'macos-15-intel',
  ])
  const unknown = runPhases(['--phase', 'darwin', '--matrix'])
  assert.equal(unknown.status, 2)
  assert.ok(unknown.stderr.includes('linux -> windows -> macos'), unknown.stderr)
  assert.equal(runPhases(['--phase', 'linux']).status, 2, 'missing --matrix')
  assert.equal(runPhases(['--matrix']).status, 2, 'missing --phase')
  assert.equal(runPhases(['--phase', 'linux', '--matrix', 'extra']).status, 2, 'extra arg')
})

test('walkFiles: recursive, files only, refuses an unreadable dir', () => {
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

test('classifyArtifacts: filled slots exactly once; duplicates and strays refuse', () => {
  const { dir, artifacts } = buildTree()
  try {
    const slots = classifyArtifacts(artifacts)
    assert.equal(slots.size, 12)
    assert.equal(slots.get('windows-setup').split(/[\\/]/).pop(), 'EunomiaSync_0.2.0_x64-setup.exe')
    assert.equal(slots.get('updater-x64').split(/[\\/]/).pop(), 'EunomiaSync_0.2.0_x64.app.tar.gz')
    // A partial tree classifies without judgment: completeness is the
    // phase resolver's call, exercised through buildManifest below.
    const partial = makeArtifactTree(join(dir, 'partial'), ['linux'])
    assert.equal(classifyArtifacts(partial).size, 4)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const cases = {
    'duplicated slot': (root) => {
      makeFullTree(root)
      mkdirSync(join(root, 'dmg2'), { recursive: true })
      writeFileSync(join(root, 'dmg2/EunomiaSync_0.2.0_aarch64.dmg'), 'dupe')
    },
    stray: (root) => {
      makeFullTree(root)
      writeFileSync(join(root, 'notes.txt'), 'not an artifact')
    },
    'stray sig': (root) => {
      makeFullTree(root)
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

test('resolvePresentPhases: each phase over its own accumulated tree', () => {
  const filled = (phaseNames) => {
    const { dir, artifacts } = buildTree(phaseNames)
    try {
      return classifyArtifacts(artifacts)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  // The accumulated prefix after each phase ships — the fixed order's
  // own shape, independent of any run's phase argument.
  assert.deepEqual(resolvePresentPhases(filled(['linux']), { phase: 'linux' }), ['linux'])
  assert.deepEqual(resolvePresentPhases(filled(['linux', 'windows']), { phase: 'windows' }), [
    'linux',
    'windows',
  ])
  assert.deepEqual(resolvePresentPhases(filled(PHASE_ORDER), { phase: 'macos' }), PHASE_ORDER)
  // A re-run of an earlier phase over a draft that already carries the
  // later ones is the repair path, not an error.
  assert.deepEqual(resolvePresentPhases(filled(['linux', 'windows']), { phase: 'linux' }), [
    'linux',
    'windows',
  ])
  // An unknown phase is a refusal naming the order.
  assert.throws(
    () => resolvePresentPhases(filled(['linux']), { phase: 'darwin' }),
    ManifestInputError,
  )
})

test('buildManifest: the linux phase emits exactly its two keys (the card set)', () => {
  const { dir, artifacts } = buildTree(['linux'])
  try {
    const { manifest, presentPhases, assetNames } = build({ artifacts, phase: 'linux' })
    assert.deepEqual(presentPhases, ['linux'])
    assert.deepEqual(Object.keys(manifest.platforms), ['linux-x86_64-deb', 'linux-x86_64-appimage'])
    assert.equal(
      manifest.platforms['linux-x86_64-deb'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_amd64.deb',
    )
    assert.equal(manifest.platforms['linux-x86_64-deb'].signature, SIG.deb)
    assert.equal(manifest.platforms['linux-x86_64-appimage'].signature, SIG.appimage)
    assert.equal(assetNames.length, 4)
    // notes and pub_date are the same values every phase serves.
    assert.equal(manifest.version, '0.2.0')
    assert.equal(manifest.pub_date, '2026-12-06T00:00:00Z')
    assert.equal(
      manifest.notes,
      'Projects can be sorted by name.\nThe sync button no longer stays dim after a cancelled run.',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildManifest: the windows phase adds windows-x86_64 over linux', () => {
  const { dir, artifacts } = buildTree(['linux', 'windows'])
  try {
    const { manifest, presentPhases } = build({ artifacts, phase: 'windows' })
    assert.deepEqual(presentPhases, ['linux', 'windows'])
    assert.deepEqual(Object.keys(manifest.platforms), [
      'linux-x86_64-deb',
      'linux-x86_64-appimage',
      'windows-x86_64',
    ])
    assert.equal(manifest.platforms['windows-x86_64'].signature, SIG['windows-setup'])
    assert.equal(
      manifest.platforms['windows-x86_64'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_x64-setup.exe',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildManifest: the macos phase completes the five keys, phase order', () => {
  const { dir, artifacts } = buildTree(PHASE_ORDER)
  try {
    const { manifest, notes, pubDate, assetNames, presentPhases } = build({
      artifacts,
      phase: 'macos',
    })
    // The schema fields, exactly as RemoteRelease deserializes them.
    assert.deepEqual(Object.keys(manifest), ['version', 'notes', 'pub_date', 'platforms'])
    assert.deepEqual(presentPhases, PHASE_ORDER)
    assert.equal(notes, manifest.notes)
    assert.equal(pubDate, manifest.pub_date)
    // The card's phase-3 key set: the two linux keys, windows, then the
    // two darwin keys — emitted in the fixed phase order.
    assert.deepEqual(Object.keys(manifest.platforms), [
      'linux-x86_64-deb',
      'linux-x86_64-appimage',
      'windows-x86_64',
      'darwin-aarch64',
      'darwin-x86_64',
    ])
    assert.deepEqual(Object.keys(manifest.platforms['darwin-x86_64']), ['signature', 'url'])
    assert.equal(
      manifest.platforms['darwin-aarch64'].url,
      'https://github.com/yepbro/EunomiaSync/releases/download/v0.2.0/EunomiaSync_0.2.0_aarch64.app.tar.gz',
    )
    assert.equal(manifest.platforms['darwin-aarch64'].signature, SIG['updater-aarch64'])
    assert.equal(manifest.platforms['darwin-x86_64'].signature, SIG['updater-x64'])
    // All 12 files (5 platform artifacts + 5 sigs + 2 dmgs) are release assets.
    assert.equal(assetNames.length, 12)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildManifest: a missing earlier platform refuses, naming the gap', () => {
  // The fixed order enforcement: windows before linux, macos before
  // windows — both are refusals, both name the phase that must ship
  // first (the card: the order is fixed, Linux → Windows → macOS).
  const windowsOnly = buildTree(['windows'])
  try {
    assert.throws(
      () => build({ artifacts: windowsOnly.artifacts, phase: 'windows' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes('the windows phase cannot ship before the linux phase'),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(windowsOnly.dir, { recursive: true, force: true })
  }
  const macosEarly = buildTree(['linux', 'macos'])
  try {
    assert.throws(
      () => build({ artifacts: macosEarly.artifacts, phase: 'macos' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes('the macos phase cannot ship before the windows phase'),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(macosEarly.dir, { recursive: true, force: true })
  }
})

test('buildManifest: a partial phase or an incomplete run phase refuses', () => {
  // The run's own phase incomplete: a sig went missing.
  const missingSig = buildTree(['linux'])
  try {
    rmSync(join(missingSig.artifacts, 'deb/EunomiaSync_0.2.0_amd64.deb.sig'))
    assert.throws(
      () => build({ artifacts: missingSig.artifacts, phase: 'linux' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes("the linux phase's artifact set is incomplete"),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(missingSig.dir, { recursive: true, force: true })
  }
  // A platform's set is all-or-nothing: an extra phase's file without
  // its twin reddens through the uncovered-slot branch.
  const partial = buildTree(['linux'])
  try {
    mkdirSync(join(partial.artifacts, 'nsis'), { recursive: true })
    writeFileSync(
      join(partial.artifacts, 'nsis/EunomiaSync_0.2.0_x64-setup.exe'),
      'windows installer bytes',
    )
    assert.throws(
      () => build({ artifacts: partial.artifacts, phase: 'linux' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes('the windows phase is incomplete (missing windows-setup-sig)'),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(partial.dir, { recursive: true, force: true })
  }
  // The realistic repair mistake: a macos dispatch whose legs produced
  // nothing (the draft still holds linux+windows) — the own-phase
  // incompleteness must win over any other reading of the tree.
  const macosNothing = buildTree(['linux', 'windows'])
  try {
    assert.throws(
      () => build({ artifacts: macosNothing.artifacts, phase: 'macos' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes("the macos phase's artifact set is incomplete"),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(macosNothing.dir, { recursive: true, force: true })
  }
})

test('buildManifest: a platform added twice refuses; a solo run stays alone', () => {
  // "Added twice" — two different files claim one slot, exactly what a
  // mis-merged draft would produce; the duplicate refusal names both.
  const twice = buildTree(['linux', 'windows'])
  try {
    mkdirSync(join(twice.artifacts, 'appimage2'), { recursive: true })
    writeFileSync(join(twice.artifacts, 'appimage2/EunomiaSync_0.2.0_amd64.AppImage'), 'dupe')
    assert.throws(
      () => build({ artifacts: twice.artifacts, phase: 'windows' }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes("a platform's artifacts are duplicated") &&
            error.message.includes('appimage'),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(twice.dir, { recursive: true, force: true })
  }
  // Solo mode (the branch rehearsal): each phase's own set alone is
  // green with only its keys — the expected sets are the card's phase
  // key sets verbatim, not a derivation from this module's tables.
  const SOLO_KEYS = {
    linux: ['linux-x86_64-deb', 'linux-x86_64-appimage'],
    windows: ['windows-x86_64'],
    macos: ['darwin-aarch64', 'darwin-x86_64'],
  }
  for (const [phase, phaseNames] of [
    ['linux', ['linux']],
    ['windows', ['windows']],
    ['macos', ['macos']],
  ]) {
    const soloTree = buildTree(phaseNames)
    try {
      const { manifest } = build({ artifacts: soloTree.artifacts, phase, solo: true })
      assert.deepEqual(Object.keys(manifest.platforms), SOLO_KEYS[phase], `solo ${phase} key set`)
    } finally {
      rmSync(soloTree.dir, { recursive: true, force: true })
    }
  }
  // …and anything beyond the phase's own set is a refusal — a branch
  // dry run has no draft to accumulate from.
  const soloExtra = buildTree(['linux', 'windows'])
  try {
    assert.throws(
      () => build({ artifacts: soloExtra.artifacts, phase: 'linux', solo: true }),
      (error) => {
        assert.ok(error instanceof ManifestInputError)
        assert.ok(
          error.message.includes('a solo linux run may carry only its own artifacts'),
          error.message,
        )
        return true
      },
    )
  } finally {
    rmSync(soloExtra.dir, { recursive: true, force: true })
  }
})

test('buildManifest: bad repo, bad version, bad changelog, bad signatures', () => {
  const { dir, artifacts } = buildTree(PHASE_ORDER)
  try {
    assert.throws(
      () => build({ artifacts, phase: 'macos', repo: 'yepbro' }),
      ManifestInputError,
      'repo without owner/name',
    )
    assert.throws(
      () => build({ artifacts, phase: 'macos', repo: 'https://github.com/yepbro' }),
      ManifestInputError,
      'repo with a scheme',
    )
    assert.throws(
      () => build({ artifacts, phase: 'macos', version: '0.2.0-rc1' }),
      ManifestInputError,
      'pre-release version',
    )
    // A changelog without the section: notes.mjs's ChangelogError is an
    // InputError subclass, so the manifest refuses to build.
    assert.throws(
      () => build({ artifacts, phase: 'macos', version: '9.9.9' }),
      ManifestInputError,
      'missing changelog section',
    )
    // A broken signature: empty, multi-line, and non-base64.
    for (const [name, content] of [
      ['empty', '\n'],
      ['multiline', 'AAAA\nBBBB'],
      ['not base64', 'not-base64!!'],
    ]) {
      const broken = makeFullTree(join(dir, `broken-${name}`))
      writeFileSync(join(broken, 'appimage/EunomiaSync_0.2.0_amd64.AppImage.sig'), content)
      assert.throws(() => build({ artifacts: broken, phase: 'macos' }), ManifestInputError, name)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI: writes latest.json and the notes file; failures exit 2', () => {
  const { dir, artifacts } = buildTree(['linux', 'windows'])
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
      '--phase',
      'windows',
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
      'linux-x86_64-deb',
      'linux-x86_64-appimage',
      'windows-x86_64',
    ])
    assert.equal(readFileSync(notesOut, 'utf8'), `${written.notes}\n`)
    assert.ok(ok.stdout.includes('latest.json for v0.2.0'), ok.stdout)
    assert.ok(ok.stdout.includes('windows phase'), ok.stdout)

    // The solo rehearsal mode runs the same way with --solo.
    const soloArtifacts = makeArtifactTree(join(dir, 'solo'), ['windows'])
    const soloRun = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--phase',
      'windows',
      '--solo',
      '--changelog',
      changelog,
      '--artifacts',
      soloArtifacts,
      '--notes-out',
      notesOut,
      '--out',
      out,
    ])
    assert.equal(soloRun.status, 0, soloRun.stderr)
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(out, 'utf8')).platforms), [
      'windows-x86_64',
    ])
    assert.ok(soloRun.stdout.includes('solo'), soloRun.stdout)

    // Usage errors: unknown flag, missing flags (including --phase), a
    // flag without its value, a flag given twice.
    assert.equal(run(['--repo', 'yepbro/EunomiaSync']).status, 2)
    assert.equal(run(['--bogus', 'x']).status, 2)
    assert.equal(run(['--repo']).status, 2)
    const noPhase = run([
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
    assert.equal(noPhase.status, 2)
    assert.ok(noPhase.stderr.includes('missing --phase'), noPhase.stderr)
    const twice = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--phase',
      'linux',
      '--phase',
      'linux',
      '--changelog',
      changelog,
      '--artifacts',
      artifacts,
      '--notes-out',
      notesOut,
      '--out',
      out,
    ])
    assert.equal(twice.status, 2)
    assert.ok(twice.stderr.includes('given twice'), twice.stderr)

    // An unknown phase is a usage refusal naming the fixed order.
    const unknownPhase = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--phase',
      'android',
      '--changelog',
      changelog,
      '--artifacts',
      artifacts,
      '--notes-out',
      notesOut,
      '--out',
      out,
    ])
    assert.equal(unknownPhase.status, 2)
    assert.ok(unknownPhase.stderr.includes('linux -> windows -> macos'), unknownPhase.stderr)

    // A bad artifact tree exits 2 with the offending file named.
    const bad = run([
      '--repo',
      'yepbro/EunomiaSync',
      '--version',
      VERSION,
      '--phase',
      'windows',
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
      '--phase',
      'windows',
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
