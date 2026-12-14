// The settings model's pins (T-160): the added-project mapper (the
// App.vue opener's payload source, D-285's seam) maps the wire answer's
// stored facts onto the view-model and THROWS on any vocabulary drift
// (a wire lie never renders as garbage — the sync mappers' rule); the
// §6.9 validators table-test the backend's own arms (the oracle is the
// spec table, §6.9, not the implementation); the draft seeds from the
// facts; the marker block and the base-file list are the spec's own
// literals (D-19, D-03).
//
// The bounds parity pin (T-681, D-590): the three TS limit constants in
// ./settings-facts are the CONSCIOUS mirrors of the backend's PRIVATE
// Rust constants (crates/eunomia-core/src/project_validators.rs —
// D-571 reading 1: private, no Rust consumer; a TS surface cannot
// import a Rust const), and until this pin nothing held the two
// spellings together — a TS↔Rust drift reddened nothing while the
// modal's validators are the only client defense before the wire's
// `E_VALIDATION`. The pin reads the Rust source AS BYTES (node:fs —
// the eslint-config.spec.ts house pattern) and parses each
// `const <NAME>: usize = <digits>;` declaration (line-start-anchored,
// exactly ONE match — see readRustLimit); the ORACLE is the Rust
// source (independent truth), never a mirror of the TS side: a drift
// reddens naming both files and the value pair.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { formatDateTime } from '../../date'
import type { AddedProjectWire, ProjectDtoWire } from '../../ipc/contract'
import {
  DESCRIPTION_LIMIT,
  LABEL_LIMIT,
  NAME_LIMIT,
  PROJECT_BASE_FILES,
  PROJECT_MARKERS,
  descriptionLength,
  draftOf,
  extraFileNames,
  markerBlock,
  sameProjectName,
  settingsFactsFromAdded,
  settingsFactsFromGet,
  validateSettingsDescription,
  validateSettingsLabel,
  validateSettingsName,
} from './settings-facts'

/** A wire answer in the mock's own fixture shape, overridden per test. */
function addedWire(overrides: Partial<AddedProjectWire> = {}): AddedProjectWire {
  return {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4ff0',
    path: '/home/dev/repos/fresh',
    name: 'fresh',
    label: 'FRESH',
    color: 'teal',
    description: '',
    added_via: 'manual',
    sort_order: 5,
    scheme: 'A',
    base_name: 'AGENTS.md',
    extra_local: { enabled: true, position: 'end' },
    extra_project: { enabled: false, position: 'end' },
    state: 'active',
    archived_at: null,
    last_synced_at: null,
    write_access_warning: null,
    ...overrides,
  }
}

describe('settingsFactsFromAdded (the opener payload, D-285)', () => {
  it('maps the created row wire facts onto the settings view-model', () => {
    const facts = settingsFactsFromAdded(addedWire())
    expect(facts.id).toBe('0195ae7e-8a10-7cc1-bc21-3f6d5a9e4ff0')
    expect(facts.name).toBe('fresh')
    expect(facts.label).toBe('FRESH')
    expect(facts.color).toBe('teal') // the stored DB-040 member, verbatim
    expect(facts.path).toBe('/home/dev/repos/fresh')
    expect(facts.origin).toBe('manual')
    expect(facts.scheme).toBe('A')
    expect(facts.baseFile).toBe('AGENTS.md')
    expect(facts.extraLocal).toBe(true)
    expect(facts.extraLocalPos).toBe('end')
    expect(facts.extraProject).toBe(false)
    expect(facts.extraProjectPos).toBe('end')
  })

  it('the add flow carries no description and has never synced (the wire facts)', () => {
    const facts = settingsFactsFromAdded(addedWire())
    expect(facts.description).toBe('')
    expect(facts.syncedAt).toBeNull()
  })

  it('a scan-born row reads "scan"', () => {
    expect(settingsFactsFromAdded(addedWire({ added_via: 'scan' })).origin).toBe('scan')
  })

  it('throws on a color outside the palette members (a wire lie)', () => {
    // Anchored pin (rule 8, D-452): the new sentence is a PREFIX of the
    // old interpolating message, so only the ^…$ form reds it — the
    // offending hex never interpolates.
    expect(() => settingsFactsFromAdded(addedWire({ color: '#10b981' }))).toThrowError(
      /^the added-project answer carries an unknown palette color$/,
    )
  })

  it('throws on a scheme, base_name, added_via or position outside the closed vocabularies', () => {
    expect(() => settingsFactsFromAdded(addedWire({ scheme: 'X' }))).toThrowError(
      /^the added-project answer carries an unknown scheme$/,
    )
    expect(() => settingsFactsFromAdded(addedWire({ base_name: 'README.md' }))).toThrowError(
      /^the added-project answer carries an unknown base_name$/,
    )
    expect(() => settingsFactsFromAdded(addedWire({ added_via: 'magic' }))).toThrowError(
      /^the added-project answer carries an unknown added_via$/,
    )
    expect(() =>
      settingsFactsFromAdded(addedWire({ extra_project: { enabled: false, position: 'middle' } })),
    ).toThrowError(/^the added-project answer carries an unknown extra_project_position$/)
  })
})

/** A `project_get` answer in the mock's own shape, overridden per test. */
function getWire(overrides: Partial<ProjectDtoWire> = {}): ProjectDtoWire {
  return {
    id: '01a1f640-bc00-7a62-9b1c-47018753cec8',
    name: 'parser-core',
    label: 'PARSER',
    color: 'red',
    description: 'The parsing half of the suite.',
    path: '/home/dev/repos/parser-core',
    added_via: 'scan',
    scheme: 'B',
    base_name: 'CLAUDE.md',
    extra_local: { enabled: true, position: 'start' },
    extra_project: { enabled: false, position: 'end' },
    state: 'active',
    archived_at: null,
    last_synced_at: '2026-11-20T09:14:00.000Z',
    sort_order: 3,
    ...overrides,
  }
}

describe('settingsFactsFromGet (the pencil payload, T-511 — D-304 reading 6\u2019s mapper)', () => {
  it('maps the per-entity read onto the settings view-model — every §6.9 field', () => {
    const facts = settingsFactsFromGet(getWire())
    expect(facts.id).toBe('01a1f640-bc00-7a62-9b1c-47018753cec8')
    expect(facts.name).toBe('parser-core')
    expect(facts.label).toBe('PARSER')
    expect(facts.color).toBe('red') // the stored DB-040 member, verbatim
    expect(facts.description).toBe('The parsing half of the suite.')
    expect(facts.path).toBe('/home/dev/repos/parser-core')
    expect(facts.origin).toBe('scan')
    expect(facts.scheme).toBe('B')
    expect(facts.baseFile).toBe('CLAUDE.md')
    expect(facts.extraLocal).toBe(true)
    expect(facts.extraLocalPos).toBe('start')
    expect(facts.extraProject).toBe(false)
    expect(facts.extraProjectPos).toBe('end')
  })

  it('the stamp formats at the mapping through src/date; null before the first sync (OUT-020)', () => {
    // The display form is formatDateTime's own rendering (the boundary
    // rule) — the mapper's oracle is the date module, not a re-echo.
    expect(settingsFactsFromGet(getWire()).syncedAt).toBe(
      formatDateTime('2026-11-20T09:14:00.000Z'),
    )
    expect(settingsFactsFromGet(getWire({ last_synced_at: null })).syncedAt).toBeNull()
  })

  it('throws on a color, scheme, base_name, added_via or position outside the closed vocabularies', () => {
    expect(() => settingsFactsFromGet(getWire({ color: '#ef4444' }))).toThrow(
      /unknown palette color/,
    )
    expect(() => settingsFactsFromGet(getWire({ scheme: 'X' }))).toThrow(/unknown scheme/)
    expect(() => settingsFactsFromGet(getWire({ base_name: 'README.md' }))).toThrow(
      /unknown base_name/,
    )
    expect(() => settingsFactsFromGet(getWire({ added_via: 'magic' }))).toThrow(/unknown added_via/)
    expect(() =>
      settingsFactsFromGet(getWire({ extra_local: { enabled: true, position: 'middle' } })),
    ).toThrow(/unknown extra_local_position/)
  })
})

describe('the §6.9 name validator (1–100 after trimming, no NUL)', () => {
  it('accepts a name at both bounds, trimming the Rust whitespace class', () => {
    expect(validateSettingsName('fresh')).toBeNull()
    expect(validateSettingsName('  padded  ')).toBeNull()
    expect(validateSettingsName('x'.repeat(100))).toBeNull()
  })

  it('rejects the empty-after-trimming form (whitespace included)', () => {
    expect(validateSettingsName('')).toBe('projects.settings.errName')
    expect(validateSettingsName('   ')).toBe('projects.settings.errName')
    // The BOM is NOT Rust whitespace — a BOM-only name is a stored
    // name for the backend, and the client gate must not be stricter.
    expect(validateSettingsName('\uFEFF')).toBeNull()
  })

  it('rejects past 100 code points (astral characters count one)', () => {
    expect(validateSettingsName('x'.repeat(101))).toBe('projects.settings.errName')
    // 51 emoji are 51 code points but 102 UTF-16 units: legal. The
    // crossing is 101 code points — 101 emoji, not 101 UTF-16 units.
    expect(validateSettingsName('🌵'.repeat(51))).toBeNull()
    expect(validateSettingsName('🌵'.repeat(100))).toBeNull()
    expect(validateSettingsName('🌵'.repeat(101))).toBe('projects.settings.errName')
  })

  it("rejects a NUL anywhere (the name row's extension)", () => {
    expect(validateSettingsName('fra\u0000sh')).toBe('projects.settings.errNameNul')
  })
})

describe('the §6.9 label validator (1–6 visible characters, case kept)', () => {
  it('accepts up to six visible characters as-is', () => {
    expect(validateSettingsLabel('EUNOMI')).toBeNull()
    expect(validateSettingsLabel('eunomi')).toBeNull() // case kept, not folded
    expect(validateSettingsLabel('ab cd')).toBeNull()
  })

  it('rejects past six characters and the no-visible form', () => {
    expect(validateSettingsLabel('EUNOMIS')).toBe('projects.settings.errLabel')
    expect(validateSettingsLabel('')).toBe('projects.settings.errLabel')
    expect(validateSettingsLabel('   ')).toBe('projects.settings.errLabel')
  })

  it('rejects a control character (a paste can carry one)', () => {
    expect(validateSettingsLabel('a\u0007b')).toBe('projects.settings.errLabelBadChar')
  })
})

describe('the §6.9 description validator (up to 1000, NUL stripped silently)', () => {
  it('accepts up to 1000 code points and rejects past them', () => {
    expect(validateSettingsDescription('x'.repeat(1000))).toBeNull()
    expect(validateSettingsDescription('x'.repeat(1001))).toBe('projects.settings.errDescription')
  })

  it('measures the STRIPPED text — a NUL never counts and never blocks by itself', () => {
    expect(validateSettingsDescription(`${'x'.repeat(1000)}\u0000`)).toBeNull()
    expect(validateSettingsDescription(`${'x'.repeat(1001)}\u0000`)).toBe(
      'projects.settings.errDescription',
    )
    expect(descriptionLength('a\u0000b\u0000c')).toBe(3)
  })

  it('counts code points, not UTF-16 units', () => {
    expect(descriptionLength('🌵'.repeat(1000))).toBe(1000)
    expect(validateSettingsDescription('🌵'.repeat(1000))).toBeNull()
    expect(validateSettingsDescription('🌵'.repeat(1001))).toBe('projects.settings.errDescription')
  })
})

// ---------------------------------------------------------------------------
// The §6.9 bounds parity pin (T-681, D-590): the TS constants vs the
// backend's private Rust constants, read from the Rust source bytes.
// ---------------------------------------------------------------------------

// The variable indirection is load-bearing: vite statically rewrites
// `new URL('<literal>', import.meta.url)` into an asset reference, and
// the Rust source is no asset (the version-pin.spec.ts pattern).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

const RUST_VALIDATORS = '../../../crates/eunomia-core/src/project_validators.rs'

/** The three §6.9 pairs the pin holds equal (the D-571 constant names). */
const PARITY_PAIRS = [
  { constant: NAME_LIMIT, name: 'NAME_LIMIT' },
  { constant: LABEL_LIMIT, name: 'LABEL_LIMIT' },
  { constant: DESCRIPTION_LIMIT, name: 'DESCRIPTION_LIMIT' },
] as const

/**
 * Reads one private Rust limit constant out of the validators' source
 * bytes, or throws naming the loss. The anchor is the D-571 declaration
 * shape AT A LINE START (`^const NAME_LIMIT: usize = 100;`): a `//`
 * line comment cannot match it (the line begins with `/` — the
 * T-526 lesson), and the match must be UNIQUE — a block-comment shadow
 * or a second copy reddens as an ambiguity rather than reading either
 * (D-590 reading 1; a block-commented-out live constant cannot compile
 * anyway — the validators reference it — so CI reddens independently).
 * Stated limit: the anchor pins the declaration SHAPE, so a type
 * re-spelling (usize → u64 …) reddens as "no declaration" — the
 * deliberate-update cue.
 */
const readRustLimit = (source: string, name: string): number => {
  const matches = [...source.matchAll(new RegExp(`^const ${name}: usize = (\\d+);`, 'gm'))]
  if (matches.length === 0) {
    throw new Error(
      `${RUST_VALIDATORS} carries no \`const ${name}: usize = <digits>;\` declaration — the pin has nothing to read`,
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `${RUST_VALIDATORS} carries ${matches.length} \`const ${name}: usize = <digits>;\` declarations — the pin cannot tell which is live`,
    )
  }
  return Number(matches[0][1])
}

describe('the §6.9 bounds parity: the TS mirrors vs the private Rust constants (T-681)', () => {
  const rustSource = readSource(RUST_VALIDATORS)

  /** Pins one pair equal, the message naming both files and the values. */
  const expectMirrorsRust = (name: string, tsValue: number): void => {
    const rustValue = readRustLimit(rustSource, name)
    expect(
      tsValue,
      `settings-facts.ts ${name}=${tsValue} differs from the backend's private ${name}=${rustValue} in crates/eunomia-core/src/project_validators.rs — the mirror drifted; update the constant (or the Rust twin) deliberately`,
    ).toBe(rustValue)
  }

  it.each(PARITY_PAIRS)('$name: the TS mirror equals the Rust constant', ({ constant, name }) => {
    expectMirrorsRust(name, constant)
  })
})

// The reader's contract, exercised directly on degraded shapes (the
// eslint-config.spec.ts synthetic-input house style): a missing
// declaration, a duplicated one, a commented-out stale copy must never
// answer silently — a throw naming the loss, an ambiguity, or the live
// value only.
describe('the Rust limit reader throws on degraded sources', () => {
  it('throws naming the constant when the declaration is gone', () => {
    expect(() => readRustLimit('const OTHER: usize = 5;\n', 'NAME_LIMIT')).toThrowError(
      /carries no `const NAME_LIMIT: usize = <digits>;` declaration/,
    )
  })

  it('throws on a duplicate instead of reading either', () => {
    const source = 'const NAME_LIMIT: usize = 7;\nconst NAME_LIMIT: usize = 100;\n'
    expect(() => readRustLimit(source, 'NAME_LIMIT')).toThrowError(
      /carries 2 `const NAME_LIMIT: usize = <digits>;` declarations — the pin cannot tell which is live/,
    )
  })

  it('reads the live declaration, not a //-commented stale copy', () => {
    // The "kept for reference" shape (the T-526 lesson): the stale copy
    // sits in a line comment above the live line. The line-start anchor
    // cannot match the commented form, so the live value is the answer.
    const source = '// const NAME_LIMIT: usize = 7;\nconst NAME_LIMIT: usize = 100;\n'
    expect(readRustLimit(source, 'NAME_LIMIT')).toBe(100)
  })
})

describe('the duplicate-name comparison (the warning, never a refusal)', () => {
  it('matches case-insensitively over the trimmed forms', () => {
    expect(sameProjectName('MyProject', 'myproject')).toBe(true)
    expect(sameProjectName('  spaced  ', 'spaced')).toBe(true)
    expect(sameProjectName('alpha', 'beta')).toBe(false)
  })
})

describe('the draft and the constants', () => {
  it('the draft seeds every editable field from the facts', () => {
    const draft = draftOf(settingsFactsFromAdded(addedWire()))
    expect(draft).toEqual({
      name: 'fresh',
      label: 'FRESH',
      color: 'teal',
      description: '',
      scheme: 'A',
      baseFile: 'AGENTS.md',
      extraLocal: true,
      extraLocalPos: 'end',
      extraProject: false,
      extraProjectPos: 'end',
    })
  })

  it('the base-file list is the D-03 closed pair', () => {
    expect(PROJECT_BASE_FILES).toEqual(['AGENTS.md', 'CLAUDE.md'])
  })

  it('the marker block is the D-19 pair, each marker on its own line', () => {
    expect(PROJECT_MARKERS.begin).toBe('<!-- EUNOMIASYNC:BEGIN -->')
    expect(PROJECT_MARKERS.end).toBe('<!-- EUNOMIASYNC:END -->')
    expect(markerBlock()).toBe('<!-- EUNOMIASYNC:BEGIN -->\n<!-- EUNOMIASYNC:END -->')
  })
})

describe('extraFileNames (the D-20 derivation, T-161)', () => {
  // The oracle for the primary rows is D-20's own wording — the names
  // depend on the stem: `<STEM>.local.md` and `<STEM>.project.md` —
  // not the regex.
  it('the D-03 base files derive their stem pairs', () => {
    expect(extraFileNames('AGENTS.md')).toEqual({
      local: 'AGENTS.local.md',
      project: 'AGENTS.project.md',
    })
    expect(extraFileNames('CLAUDE.md')).toEqual({
      local: 'CLAUDE.local.md',
      project: 'CLAUDE.project.md',
    })
  })

  it('a value without the .md suffix keeps its whole name as the stem', () => {
    expect(extraFileNames('NOTES')).toEqual({
      local: 'NOTES.local.md',
      project: 'NOTES.project.md',
    })
  })

  it('exactly ONE trailing .md is stripped — a doubled suffix keeps its inner one', () => {
    // CHARACTERIZATION, not a D-20 requirement: the UI's closed list
    // (D-03) can never produce these inputs — the rows pin the demo's
    // stemOf edge behavior the derivation must stay byte-identical to
    // (docs/prototype/app.js ~2983).
    expect(extraFileNames('NOTES.md.md')).toEqual({
      local: 'NOTES.md.local.md',
      project: 'NOTES.md.project.md',
    })
  })

  it('the suffix match is case-sensitive: .MD is part of the stem', () => {
    // CHARACTERIZATION (see above): pins the demo's stemOf behavior.
    expect(extraFileNames('NOTES.MD')).toEqual({
      local: 'NOTES.MD.local.md',
      project: 'NOTES.MD.project.md',
    })
  })
})
