// Unit tests for the CHANGELOG.md notes extraction (T-234). Zero
// dependencies — `node --test` runs them, in CI (lint job) and locally.
//
// The oracles are the documented contract, never the implementation:
// CONTRIBUTING.md "Maintaining CHANGELOG.md" (the grammar) and "How release
// notes are consumed" (the exact notes transformation — bullets, leading
// `- ` removed, joined by single newlines), plus Keep a Changelog 1.1.0.
// Every fixture below was written by hand from those documents.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CHANGE_TYPES,
  ChangelogError,
  InputError,
  RELEASED_HEADING,
  extractReleaseSection,
  releaseNotes,
  toRfc3339,
} from './notes.mjs'

const script = fileURLToPath(new URL('./notes.mjs', import.meta.url))
// The real changelog is the integration oracle. T-233 shipped it with an
// empty Unreleased and no released sections; the version probed below is
// DERIVED from the real package.json (the next patch after the declared
// version) rather than typed as a literal — a literal would pin today's
// snapshot and redden the release commit that legitimately adds the
// section (the round-1 review P1-1). The next-patch version cannot have a
// released section while the manifests still declare the current one.
const realChangelog = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8')
const realVersion = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
).version
const absentVersion = (() => {
  const [major, minor, patch] = realVersion.split('.').map(Number)
  return `${major}.${minor}.${patch + 1}`
})()

/** A grammatical released section, the shape CONTRIBUTING.md documents. */
function releasedChangelog() {
  return [
    '# Changelog',
    '',
    'All notable changes are documented here.',
    '',
    '## [Unreleased]',
    '',
    '<!-- Add entries as single-line bullets. -->',
    '',
    '## [0.2.0] - 2026-12-06',
    '',
    '### Added',
    '',
    '- Projects can be sorted by name.',
    '- A Slovak translation.',
    '',
    '### Fixed',
    '',
    '- The sync button no longer stays dim after a cancelled run.',
    '',
    '[Unreleased]: https://github.com/yepbro/EunomiaSync/compare/v0.2.0...HEAD',
    '[0.2.0]: https://github.com/yepbro/EunomiaSync/compare/v0.1.0...v0.2.0',
    '',
  ].join('\n')
}

function run(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the script did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('extractReleaseSection: the documented shape, in document order', () => {
  const section = extractReleaseSection(releasedChangelog(), '0.2.0')
  assert.equal(section.version, '0.2.0')
  assert.equal(section.date, '2026-12-06')
  assert.deepEqual(
    section.bullets.map((bullet) => bullet.text),
    [
      'Projects can be sorted by name.',
      'A Slovak translation.',
      'The sync button no longer stays dim after a cancelled run.',
    ],
  )
  assert.deepEqual(
    section.bullets.map((bullet) => bullet.type),
    ['Added', 'Added', 'Fixed'],
  )
})

test('releaseNotes: the CONTRIBUTING transformation exactly', () => {
  const payload = releaseNotes(releasedChangelog(), '0.2.0')
  assert.equal(
    payload.notes,
    'Projects can be sorted by name.\nA Slovak translation.\n' +
      'The sync button no longer stays dim after a cancelled run.',
  )
  assert.equal(payload.notes.split('\n').length, 3)
  assert.equal(payload.pubDate, '2026-12-06T00:00:00Z')
  assert.equal(payload.date, '2026-12-06')
})

test('extractReleaseSection: only the requested section is read', () => {
  const two = [
    '## [Unreleased]',
    '',
    '## [0.1.0] - 2026-11-01',
    '',
    '### Fixed',
    '',
    '- Early fix.',
    '',
    '## [0.2.0] - 2026-12-06',
    '',
    '### Added',
    '',
    '- Later feature.',
    '',
  ].join('\n')
  assert.deepEqual(
    extractReleaseSection(two, '0.1.0').bullets.map((b) => b.text),
    ['Early fix.'],
  )
  assert.deepEqual(
    extractReleaseSection(two, '0.2.0').bullets.map((b) => b.text),
    ['Later feature.'],
  )
})

test('extractReleaseSection: CRLF line endings change nothing', () => {
  const crlf = releasedChangelog().split('\n').join('\r\n')
  assert.deepEqual(extractReleaseSection(crlf, '0.2.0').bullets.map((b) => b.text).length, 3)
})

test('a missing section is a failed check, not a refusal (exit 1 class)', () => {
  // The real changelog: whatever released sections it carries, the
  // next-patch version has none (the manifests declare the current one).
  assert.throws(() => releaseNotes(realChangelog, absentVersion), ChangelogError)
  assert.throws(() => releaseNotes('## [Unreleased]\n', '0.1.0'), ChangelogError)
  // An empty Unreleased must not be mistaken for a released section.
  assert.throws(
    () => releaseNotes('## [Unreleased]\n\n## [0.1.0] - 2026-12-06\n', '0.1.1'),
    ChangelogError,
  )
})

test('multi-line HTML comments are not content — the shipped header comment shape', () => {
  // The repo's own CHANGELOG.md carries exactly this two-line comment under
  // [Unreleased]; a release replaces that heading, so the comment rides
  // into the released section. The round-1 review P2-2: the continuation
  // line (not starting with '<!--') used to be refused as prose.
  const changelog = [
    '## [0.1.0] - 2026-12-06',
    '',
    '<!-- Add entries as single-line "- <summary>" bullets under one of the six',
    '     change-type headings listed in CONTRIBUTING.md. -->',
    '',
    '### Added',
    '',
    '- Real entry.',
    '',
  ].join('\n')
  const payload = releaseNotes(changelog, '0.1.0')
  assert.equal(payload.notes, 'Real entry.')
  // A single-line comment works too.
  const singleLine = '## [0.1.0] - 2026-12-06\n\n<!-- one line -->\n\n### Added\n\n- One.\n'
  assert.equal(releaseNotes(singleLine, '0.1.0').notes, 'One.')
  // A comment left open is malformed and refused — silently skipping to
  // the section end would swallow every entry after the unclosed `<!--`
  // (the round-2 review P3: the state was untested and under-specified).
  assert.throws(
    () =>
      releaseNotes(
        '## [0.1.0] - 2026-12-06\n\n<!-- never closed\n\n### Added\n\n- Lost.\n',
        '0.1.0',
      ),
    (error) => {
      assert.ok(error instanceof InputError, error)
      assert.ok(error.message.includes('never closed'), error.message)
      return true
    },
  )
  // Open at the end of the file — same refusal.
  assert.throws(
    () => releaseNotes('## [0.1.0] - 2026-12-06\n\n### Added\n\n- One.\n\n<!-- tail', '0.1.0'),
    InputError,
  )
  // Open across the next section heading — refused at the boundary, not
  // silently swallowing the section.
  assert.throws(
    () =>
      releaseNotes(
        '## [0.1.0] - 2026-12-06\n\n<!-- open\n\n### Added\n\n- x\n\n## [Unreleased]\n',
        '0.1.0',
      ),
    (error) => {
      assert.ok(error instanceof InputError, error)
      assert.ok(error.message.includes('never closed'), error.message)
      return true
    },
  )
})

test('a released section with zero bullets is an error', () => {
  assert.throws(
    () => releaseNotes('## [0.1.0] - 2026-12-06\n\n### Added\n\n', '0.1.0'),
    ChangelogError,
  )
  // Heading types present, but nothing recorded.
  assert.throws(
    () => releaseNotes('## [0.1.0] - 2026-12-06\n\n### Fixed\n\n### Security\n', '0.1.0'),
    ChangelogError,
  )
})

test('malformed section headings are refused, never skipped', () => {
  const bad = [
    ['## [0.1.0-rc1] - 2026-12-06', 'pre-release label: outside the grammar (D-513)'],
    ['## [0.1.0] - 2026-12-6', 'non-padded date'],
    ['## [0.1.0] - 12.06.2026', 'non-ISO date order'],
    ['## [0.1.0] 2026-12-06', 'missing dash separator'],
    ['## [0.1.0]', 'missing date'],
    ['## [0.1.0]-2026-12-06', 'missing spaces'],
    ['## Unreleased', 'missing brackets'],
    ['## [0.01.0] - 2026-12-06', 'leading zero: SemVer forbids it'],
  ]
  for (const [heading, why] of bad) {
    assert.throws(
      () => releaseNotes(`${heading}\n\n### Added\n\n- x.\n`, '0.1.0'),
      (error) => {
        assert.ok(error instanceof InputError, `${heading}: ${error}`)
        return true
      },
      `${heading} (${why})`,
    )
  }
})

test('out-of-grammar lines inside the section are refused loudly', () => {
  const cases = {
    '## [0.1.0] - 2026-12-06\n\n### Added\n\n- one.\ncontinued line\n': 'a wrapped bullet',
    '## [0.1.0] - 2026-12-06\n\n### Added\n\n- one.\nplain prose\n': 'prose',
    '## [0.1.0] - 2026-12-06\n\n### Known Issues\n\n- one.\n': 'an unknown change type',
    '## [0.1.0] - 2026-12-06\n\n### added\n\n- one.\n': 'lower-case change type',
    '## [0.1.0] - 2026-12-06\n\n#### Detail\n\n- one.\n': 'an h4 heading',
    '## [0.1.0] - 2026-12-06\n\n- before any type.\n': 'a bullet outside a type',
  }
  for (const [changelog, why] of Object.entries(cases)) {
    assert.throws(
      () => releaseNotes(changelog, '0.1.0'),
      (error) => {
        assert.ok(error instanceof InputError, `${why}: ${error}`)
        return true
      },
      why,
    )
  }
})

test('comments, link definitions and blank lines are not content', () => {
  const changelog = [
    '## [0.1.0] - 2026-12-06',
    '<!-- a note to editors -->',
    '',
    '### Added',
    '<!-- another comment -->',
    '',
    '- Real entry.',
    '[0.1.0]: https://github.com/yepbro/EunomiaSync/releases/tag/v0.1.0',
    '',
  ].join('\n')
  const payload = releaseNotes(changelog, '0.1.0')
  assert.equal(payload.notes, 'Real entry.')
})

test('CHANGE_TYPES matches the six documented types in order', () => {
  assert.deepEqual(CHANGE_TYPES, ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'])
  // A heading line matches the grammar exactly, trailing spaces and all.
  assert.equal(RELEASED_HEADING.test('## [1.2.3] - 2026-12-06'), true)
  assert.equal(RELEASED_HEADING.test('## [1.2.3] - 2026-12-06 '), false)
})

test('toRfc3339: midnight UTC, real calendar dates only', () => {
  assert.equal(toRfc3339('2026-12-06'), '2026-12-06T00:00:00Z')
  assert.equal(toRfc3339('2024-02-29'), '2024-02-29T00:00:00Z') // a real leap day
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-1-01', '26-12-06', '']) {
    assert.throws(() => toRfc3339(bad), InputError, bad)
  }
})

test('CLI: JSON payload on stdout, --out writes the notes file, exit codes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-notes-'))
  try {
    const changelog = join(dir, 'CHANGELOG.md')
    writeFileSync(changelog, releasedChangelog())
    const out = join(dir, 'notes.txt')

    const ok = run([changelog, '0.2.0', '--out', out])
    assert.equal(ok.status, 0, ok.stderr)
    const payload = JSON.parse(ok.stdout)
    assert.equal(payload.version, '0.2.0')
    assert.equal(payload.pubDate, '2026-12-06T00:00:00Z')
    assert.equal(payload.notes.split('\n')[0], 'Projects can be sorted by name.')
    // The notes file carries the same text with a trailing newline.
    assert.equal(readFileSync(out, 'utf8'), `${payload.notes}\n`)

    // Missing section: exit 1 (the changelog fails the check).
    const missing = run([changelog, '9.9.9'])
    assert.equal(missing.status, 1)
    assert.ok(missing.stderr.includes('no released section'), missing.stderr)

    // Out-of-grammar input: exit 2 (refused to judge).
    const broken = join(dir, 'broken.md')
    writeFileSync(broken, '## [0.1.0] - 2026-12-06\n\n### Added\n\n- one.\nprose\n')
    const refused = run([broken, '0.1.0'])
    assert.equal(refused.status, 2)
    assert.ok(refused.stderr.includes('prose'), refused.stderr)

    // Usage and unreadable file.
    assert.equal(run([]).status, 2)
    assert.equal(run([join(dir, 'nope.md'), '0.2.0']).status, 2)

    // An unwritable --out is a refusal (exit 2), not a crash (the
    // round-1 review P3-5: an unguarded write exits 1 with a stack trace).
    const unwritable = run([changelog, '0.2.0', '--out', join(dir, 'no-such-dir', 'n.txt')])
    assert.equal(unwritable.status, 2)
    assert.ok(unwritable.stderr.includes('cannot write'), unwritable.stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
