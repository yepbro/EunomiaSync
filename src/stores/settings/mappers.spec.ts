// The settings domain's wire → view-model mapper spec (T-156; the
// boundary rule's "табличные тесты", the T-153/T-154/T-155 shape). The
// oracles are independent everywhere: the defaults object and the
// boundary numbers are §6.5 table literals hand-transcribed here (never
// read back from the module's own tables), the key-set pin is the §6.5
// table order as a hand-written list, and the canonical spellings are
// the wire docs' own examples (`"C"`, `10`,
// `{"enabled":true,"position":"end"}`) — none of them mirror the code.
//
// The contract-bug arms (an unknown/duplicate/missing key, a wrong
// kind, an out-of-range value, non-JSON text) are pinned as THROWS:
// a wire lie must never render as silent garbage.

import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../ipc/fixtures/settings'
import type { SettingItem } from '../../ipc/contract'
import { toChanges, toSettings, WIRE_KEYS } from './mappers'
import type { Settings } from './types'

/** The §6.5 defaults, hand-transcribed from the spec table (the
 * full-map test's oracle; also `toChanges`'s baseline). */
const SPEC_DEFAULTS: Settings = {
  default: {
    scheme: 'A',
    baseName: 'AGENTS.md',
    extraLocal: false,
    extraLocalPos: 'end',
    extraProject: false,
    extraProjectPos: 'end',
  },
  backup: { retention: 10 },
  sync: { skipIdentical: true },
  scan: {
    maxDepth: 6,
    excludeNames: ['node_modules', 'vendor', '.git', 'dist', 'build', 'target', '.venv'],
  },
  history: { maxRevisions: 200 },
  log: { maxEntries: 10000, maxDays: 180 },
  ui: { language: 'en', treeCollapse: [] },
  update: { checkOnStart: true },
}

/** The §6.5 table order, hand-transcribed (the key-set pin's oracle). */
const SPEC_KEY_ORDER: readonly string[] = [
  'default.scheme',
  'default.base_name',
  'default.extra_local',
  'default.extra_project',
  'backup.retention',
  'sync.skip_identical',
  'scan.max_depth',
  'scan.exclude_names',
  'history.max_revisions',
  'log.max_entries',
  'log.max_days',
  'ui.language',
  'ui.tree_collapse',
  'update.check_on_start',
]

/** The §6.5 integer ranges, hand-transcribed (the boundary table's
 * oracle — deliberately NOT the module's `settingNumberRanges`). */
const SPEC_RANGES: readonly { readonly key: string; readonly min: number; readonly max: number }[] =
  [
    { key: 'backup.retention', min: 1, max: 200 },
    { key: 'scan.max_depth', min: 1, max: 20 },
    { key: 'history.max_revisions', min: 10, max: 1000 },
    { key: 'log.max_entries', min: 1000, max: 100000 },
    { key: 'log.max_days', min: 7, max: 3650 },
  ]

/** A complete 14-key wire list with one key's value text replaced. */
function withValue(key: string, value: string): SettingItem[] {
  return DEFAULT_SETTINGS.map((item) => (item.key === key ? { key, value } : item))
}

/** A complete 14-key wire list without one key (the missing-key arm). */
function withoutKey(key: string): SettingItem[] {
  return DEFAULT_SETTINGS.filter((item) => item.key !== key)
}

/** The parsed number of one integer key (the boundary tests' lens). */
const NUMBER_OF: Record<string, (settings: Settings) => number> = {
  'backup.retention': (settings) => settings.backup.retention,
  'scan.max_depth': (settings) => settings.scan.maxDepth,
  'history.max_revisions': (settings) => settings.history.maxRevisions,
  'log.max_entries': (settings) => settings.log.maxEntries,
  'log.max_days': (settings) => settings.log.maxDays,
}

/** A `Settings` copy with one group overridden (the `toChanges` driver).
 * The overrides are group-partial: every present group merges over
 * `SPEC_DEFAULTS`. */
type SettingsOverrides = {
  default?: Partial<Settings['default']>
  backup?: Partial<Settings['backup']>
  sync?: Partial<Settings['sync']>
  scan?: Partial<Settings['scan']>
  history?: Partial<Settings['history']>
  log?: Partial<Settings['log']>
  ui?: Partial<Settings['ui']>
  update?: Partial<Settings['update']>
}

/** A `Settings` copy with one group overridden (the `toChanges` driver). */
function withOverrides(overrides: SettingsOverrides): Settings {
  return {
    default: { ...SPEC_DEFAULTS.default, ...(overrides.default ?? {}) },
    backup: { ...SPEC_DEFAULTS.backup, ...(overrides.backup ?? {}) },
    sync: { ...SPEC_DEFAULTS.sync, ...(overrides.sync ?? {}) },
    scan: { ...SPEC_DEFAULTS.scan, ...(overrides.scan ?? {}) },
    history: { ...SPEC_DEFAULTS.history, ...(overrides.history ?? {}) },
    log: { ...SPEC_DEFAULTS.log, ...(overrides.log ?? {}) },
    ui: { ...SPEC_DEFAULTS.ui, ...(overrides.ui ?? {}) },
    update: { ...SPEC_DEFAULTS.update, ...(overrides.update ?? {}) },
  }
}

// ---------------------------------------------------------------------------
// toSettings — the full map
// ---------------------------------------------------------------------------

describe('toSettings — the full map', () => {
  it('maps the wire’s documented §6.5 defaults to the typed object', () => {
    expect(toSettings(DEFAULT_SETTINGS)).toEqual(SPEC_DEFAULTS)
  })

  it('maps a non-default world field by field', () => {
    const answer: SettingItem[] = [
      { key: 'default.scheme', value: '"B"' },
      { key: 'default.base_name', value: '"CLAUDE.md"' },
      { key: 'default.extra_local', value: '{"enabled":true,"position":"start"}' },
      { key: 'default.extra_project', value: '{"enabled":false,"position":"end"}' },
      { key: 'backup.retention', value: '55' },
      { key: 'sync.skip_identical', value: 'false' },
      { key: 'scan.max_depth', value: '12' },
      { key: 'scan.exclude_names', value: '["node_modules",".venv"]' },
      { key: 'history.max_revisions', value: '999' },
      { key: 'log.max_entries', value: '5000' },
      { key: 'log.max_days', value: '30' },
      { key: 'ui.language', value: '"ru"' },
      { key: 'ui.tree_collapse', value: '["General","Deployment"]' },
      { key: 'update.check_on_start', value: 'false' },
    ]
    expect(toSettings(answer)).toEqual(
      withOverrides({
        default: {
          scheme: 'B',
          baseName: 'CLAUDE.md',
          extraLocal: true,
          extraLocalPos: 'start',
        },
        backup: { retention: 55 },
        sync: { skipIdentical: false },
        scan: { maxDepth: 12, excludeNames: ['node_modules', '.venv'] },
        history: { maxRevisions: 999 },
        log: { maxEntries: 5000, maxDays: 30 },
        ui: { language: 'ru', treeCollapse: ['General', 'Deployment'] },
        update: { checkOnStart: false },
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// toSettings — the §6.5 range boundaries (the five integer keys)
// ---------------------------------------------------------------------------

describe('toSettings — the §6.5 range boundaries', () => {
  it.each(SPEC_RANGES)('$key admits both range ends', ({ key, min, max }) => {
    expect(NUMBER_OF[key](toSettings(withValue(key, String(min))))).toBe(min)
    expect(NUMBER_OF[key](toSettings(withValue(key, String(max))))).toBe(max)
  })

  it.each(SPEC_RANGES)('$key refuses one below its minimum', ({ key, min, max }) => {
    expect(() => toSettings(withValue(key, String(min - 1)))).toThrow(
      new RegExp(
        `^setting ${key.replace('.', '\\.')}: ${min - 1} is outside the range ${min}\\.\\.=${max}$`,
      ),
    )
  })

  it.each(SPEC_RANGES)('$key refuses one above its maximum', ({ key, min, max }) => {
    expect(() => toSettings(withValue(key, String(max + 1)))).toThrow(
      new RegExp(
        `^setting ${key.replace('.', '\\.')}: ${max + 1} is outside the range ${min}\\.\\.=${max}$`,
      ),
    )
  })
})

// ---------------------------------------------------------------------------
// toSettings — the kinds
// ---------------------------------------------------------------------------

describe('toSettings — the kinds', () => {
  it.each(SPEC_RANGES.map(({ key }) => key))('%s refuses a floating-point value', (key) => {
    expect(() => toSettings(withValue(key, '10.5'))).toThrow(
      `setting ${key}: expected integer, found floating-point number`,
    )
  })

  it('refuses a non-integer kind for an integer key', () => {
    expect(() => toSettings(withValue('backup.retention', '"ten"'))).toThrow(
      'setting backup.retention: expected integer, found string',
    )
  })

  it('refuses a non-boolean for a boolean key (the wire text spells booleans, not numbers)', () => {
    expect(() => toSettings(withValue('sync.skip_identical', '1'))).toThrow(
      'setting sync.skip_identical: expected boolean, found integer',
    )
    expect(() => toSettings(withValue('update.check_on_start', '"true"'))).toThrow(
      'setting update.check_on_start: expected boolean, found string',
    )
  })

  it('refuses a scheme outside the §6.5 closed list', () => {
    // Class-only diagnostics (rule 8, D-452): the offending value never
    // interpolates — two different lies, one and the same message.
    expect(() => toSettings(withValue('default.scheme', '"D"'))).toThrow(
      'setting default.scheme: the value is outside the allowed set: A, B, C',
    )
    expect(() => toSettings(withValue('default.scheme', '"a"'))).toThrow(
      'setting default.scheme: the value is outside the allowed set: A, B, C',
    )
    expect(() => toSettings(withValue('default.scheme', '3'))).toThrow(
      'setting default.scheme: expected string, found integer',
    )
  })

  it('refuses a base file outside the §6.5 closed list', () => {
    expect(() => toSettings(withValue('default.base_name', '"GEMINI.md"'))).toThrow(
      'setting default.base_name: the value is outside the allowed set: AGENTS.md, CLAUDE.md',
    )
  })

  it('refuses an extra-file pair that is not exactly {enabled, position}', () => {
    const key = 'default.extra_local'
    expect(() => toSettings(withValue(key, '{"enabled":true}'))).toThrow(
      `setting ${key}: malformed object: missing field "position"`,
    )
    expect(() => toSettings(withValue(key, '{"position":"end"}'))).toThrow(
      `setting ${key}: malformed object: missing field "enabled"`,
    )
    expect(() => toSettings(withValue(key, '{"enabled":"yes","position":"end"}'))).toThrow(
      `setting ${key}: expected boolean, found string`,
    )
    expect(() => toSettings(withValue(key, '{"enabled":true,"position":2}'))).toThrow(
      `setting ${key}: expected string ("start" or "end"), found integer`,
    )
    expect(() => toSettings(withValue(key, '{"enabled":true,"position":"middle"}'))).toThrow(
      `setting ${key}: the position is outside the allowed set: start, end`,
    )
    expect(() =>
      toSettings(withValue(key, '{"enabled":true,"position":"end","side":"left"}')),
    ).toThrow(`setting ${key}: malformed object: 1 unknown field(s)`)
    expect(() => toSettings(withValue(key, '[true,"end"]'))).toThrow(
      `setting ${key}: expected object with "enabled" and "position", found array`,
    )
  })

  it('refuses a non-list exclude_names', () => {
    expect(() => toSettings(withValue('scan.exclude_names', '"node_modules"'))).toThrow(
      'setting scan.exclude_names: expected array of strings, found string',
    )
  })

  it('diagnoses a non-string list element by INDEX and kind, never by content', () => {
    // The element content is user-shaped (SEC-008): the throw names the
    // position and the kind, and carries no string of it.
    expect(() => toSettings(withValue('scan.exclude_names', '["ok",7]'))).toThrow(
      'setting scan.exclude_names: expected string array element at index 1, found integer',
    )
  })

  it('accepts list elements of any content — names are free-form, not validated', () => {
    const settings = toSettings(
      withValue('scan.exclude_names', '["a very long user-shaped folder name", ".git"]'),
    )
    expect(settings.scan.excludeNames).toEqual(['a very long user-shaped folder name', '.git'])
  })

  it('refuses a non-list tree_collapse', () => {
    expect(() => toSettings(withValue('ui.tree_collapse', '"General"'))).toThrow(
      'setting ui.tree_collapse: expected array of strings, found string',
    )
  })

  it('diagnoses a non-string collapse token by INDEX and kind, never by content', () => {
    // The tokens are the serving layer's identity vocabulary —
    // user-shaped (SEC-008): the throw names the position and the
    // kind, and carries no token of it.
    expect(() => toSettings(withValue('ui.tree_collapse', '["General",7]'))).toThrow(
      'setting ui.tree_collapse: expected string array element at index 1, found integer',
    )
  })

  it('accepts collapse tokens of any content and an empty list — the resting default', () => {
    expect(toSettings(withValue('ui.tree_collapse', '[]')).ui.treeCollapse).toEqual([])
    const settings = toSettings(withValue('ui.tree_collapse', '["heading-1","renamed §2"]'))
    expect(settings.ui.treeCollapse).toEqual(['heading-1', 'renamed §2'])
  })

  it('refuses a non-string language by kind only (the content is user-shaped)', () => {
    expect(() => toSettings(withValue('ui.language', '42'))).toThrow(
      'setting ui.language: expected string, found integer',
    )
  })

  it('refuses a non-string value text — the wire carries the value as JSON TEXT', () => {
    // A wire lie of the wrong JS kind: JSON.parse would coerce a raw
    // number or boolean silently, so the kind is checked first. The
    // items are built with a cast — the generated type names `string`,
    // the lie is exactly what the cast asserts.
    const numericLie = { key: 'backup.retention', value: 10 } as unknown as SettingItem
    expect(() => toSettings([numericLie])).toThrow(
      'setting backup.retention: expected string, found integer',
    )
    const booleanLie = { key: 'sync.skip_identical', value: true } as unknown as SettingItem
    expect(() => toSettings([booleanLie])).toThrow(
      'setting sync.skip_identical: expected string, found boolean',
    )
  })

  it('refuses non-JSON value text', () => {
    expect(() => toSettings(withValue('backup.retention', 'not json'))).toThrow(
      'setting backup.retention: the value is not valid JSON',
    )
  })
})

// ---------------------------------------------------------------------------
// toSettings — the key set
// ---------------------------------------------------------------------------

describe('toSettings — the key set', () => {
  it('knows exactly the fourteen §6.5 keys, in table order', () => {
    expect(WIRE_KEYS).toEqual(SPEC_KEY_ORDER)
    expect(WIRE_KEYS).toHaveLength(14)
  })

  it('throws on an unknown key', () => {
    const answer: SettingItem[] = [...DEFAULT_SETTINGS, { key: 'default.scheme_v2', value: '"A"' }]
    // Class-only (rule 8, D-452): the unknown key is arbitrary wire
    // text — the message names the class, the key never appears.
    expect(() => toSettings(answer)).toThrow('the settings answer carries an unknown setting key')
  })

  it('throws on a duplicate key', () => {
    const answer: SettingItem[] = [...DEFAULT_SETTINGS, { key: 'backup.retention', value: '20' }]
    expect(() => toSettings(answer)).toThrow('duplicate setting key: backup.retention')
  })

  it('throws on a missing key — settings serves the FULL list (no client-side defaults)', () => {
    expect(() => toSettings(withoutKey('scan.exclude_names'))).toThrow(
      'settings answer is missing: scan.exclude_names',
    )
    expect(() => toSettings(withoutKey('ui.language'))).toThrow(
      'settings answer is missing: ui.language',
    )
  })

  it('walks large inputs in a single linear pass (rule 6)', () => {
    // `scan.exclude_names` and `ui.language` are stored user-shaped
    // text, bounded by the store (D-531: StrList 1,000 × 256 chars,
    // `Str` ≤ 64 — `ui.language` a member of its shipped set); the
    // mapper still walks ANY wire text — a tampered or stale answer is
    // not the store's validation domain — so this pin's samples sit
    // deliberately far beyond those caps. The mapper's walk is linear,
    // and this pin's
    // scale is chosen so an accidental quadratic (an `includes` inside
    // the loop) EXCEEDS vitest's 5 s default timeout while the linear
    // walk stays trivial — measured on this machine: the quadratic
    // shape runs ~0.25 s at 10,000 names (under the timeout — the
    // first draft's scale could not redden it) and ~6.4 s at 50,000,
    // while the linear walk at 50,000 runs ~30 ms; mutation-verified
    // (an `includes` injection reddens exactly this test by timeout).
    const names = Array.from({ length: 50_000 }, (_, index) => `folder-${index}`)
    const language = 'x'.repeat(100_000)
    const answer = DEFAULT_SETTINGS.map((item) => {
      if (item.key === 'scan.exclude_names') {
        return { key: item.key, value: JSON.stringify(names) }
      }
      if (item.key === 'ui.language') {
        return { key: item.key, value: JSON.stringify(language) }
      }
      return item
    })
    const settings = toSettings(answer)
    expect(settings.scan.excludeNames).toHaveLength(50_000)
    expect(settings.scan.excludeNames[0]).toBe('folder-0')
    expect(settings.scan.excludeNames[49_999]).toBe('folder-49999')
    expect(settings.ui.language).toHaveLength(100_000)
  })
})

// ---------------------------------------------------------------------------
// toChanges — the typed diff
// ---------------------------------------------------------------------------

describe('toChanges', () => {
  it('builds the empty list for an equal pair', () => {
    expect(toChanges(SPEC_DEFAULTS, withOverrides({}))).toEqual([])
  })

  it('serializes each changed key as the wire’s canonical JSON text', () => {
    // The spellings are the wire docs' own examples: `"C"`-style
    // strings, bare integers, `true`/`false`, the struct-order extra
    // object, the JSON array.
    const next = withOverrides({
      default: { scheme: 'B', baseName: 'CLAUDE.md', extraLocal: true, extraLocalPos: 'start' },
      backup: { retention: 55 },
      sync: { skipIdentical: false },
      scan: { maxDepth: 12, excludeNames: ['src'] },
      history: { maxRevisions: 300 },
      log: { maxEntries: 20000, maxDays: 90 },
      ui: { language: 'ru', treeCollapse: ['General'] },
      update: { checkOnStart: false },
    })
    expect(toChanges(SPEC_DEFAULTS, next)).toEqual([
      { key: 'default.scheme', value: '"B"' },
      { key: 'default.base_name', value: '"CLAUDE.md"' },
      { key: 'default.extra_local', value: '{"enabled":true,"position":"start"}' },
      { key: 'backup.retention', value: '55' },
      { key: 'sync.skip_identical', value: 'false' },
      { key: 'scan.max_depth', value: '12' },
      { key: 'scan.exclude_names', value: '["src"]' },
      { key: 'history.max_revisions', value: '300' },
      { key: 'log.max_entries', value: '20000' },
      { key: 'log.max_days', value: '90' },
      { key: 'ui.language', value: '"ru"' },
      { key: 'ui.tree_collapse', value: '["General"]' },
      { key: 'update.check_on_start', value: 'false' },
    ])
  })

  it('sends the whole extra-file pair when either half changes, in struct order', () => {
    const positionOnly = withOverrides({
      default: { extraProjectPos: 'start' },
    })
    expect(toChanges(SPEC_DEFAULTS, positionOnly)).toEqual([
      { key: 'default.extra_project', value: '{"enabled":false,"position":"start"}' },
    ])
    const enabledOnly = withOverrides({
      default: { extraProject: true },
    })
    expect(toChanges(SPEC_DEFAULTS, enabledOnly)).toEqual([
      { key: 'default.extra_project', value: '{"enabled":true,"position":"end"}' },
    ])
  })

  it('emits in §6.5 table order when every key changes', () => {
    const everythingChanged = withOverrides({
      default: {
        scheme: 'C',
        baseName: 'CLAUDE.md',
        extraLocal: true,
        extraLocalPos: 'start',
        extraProject: true,
        extraProjectPos: 'start',
      },
      backup: { retention: SPEC_DEFAULTS.backup.retention + 1 },
      sync: { skipIdentical: false },
      scan: { maxDepth: SPEC_DEFAULTS.scan.maxDepth + 1, excludeNames: ['x'] },
      history: { maxRevisions: SPEC_DEFAULTS.history.maxRevisions + 1 },
      log: { maxEntries: SPEC_DEFAULTS.log.maxEntries + 1, maxDays: SPEC_DEFAULTS.log.maxDays + 1 },
      ui: { language: 'de', treeCollapse: ['General'] },
      update: { checkOnStart: false },
    })
    const changes = toChanges(SPEC_DEFAULTS, everythingChanged)
    expect(changes.map((change) => change.key)).toEqual(SPEC_KEY_ORDER)
  })

  it('diffs the collapse list element-wise: equal is silent, changed is the one-key canonical delta', () => {
    // The collapse list is compared element-wise like every list: an
    // equal list under a new reference is unchanged (the same pin as
    // exclude_names), and a changed list emits the one-key diff with
    // the canonical JSON spelling.
    const sameSet = withOverrides({ ui: { treeCollapse: [...SPEC_DEFAULTS.ui.treeCollapse] } })
    expect(toChanges(SPEC_DEFAULTS, sameSet)).toEqual([])
    const changed = withOverrides({ ui: { treeCollapse: ['General', 'Deployment'] } })
    expect(toChanges(SPEC_DEFAULTS, changed)).toEqual([
      { key: 'ui.tree_collapse', value: '["General","Deployment"]' },
    ])
  })

  it('treats an equal list under a new reference as unchanged', () => {
    const sameNames = withOverrides({
      scan: { excludeNames: [...SPEC_DEFAULTS.scan.excludeNames] },
    })
    expect(toChanges(SPEC_DEFAULTS, sameNames)).toEqual([])
  })

  it('never produces duplicate keys (the wire’s duplicate arm is unreachable from the diff)', () => {
    const everythingChanged = withOverrides({
      default: { scheme: 'C' },
      backup: { retention: 20 },
    })
    const changes = toChanges(SPEC_DEFAULTS, everythingChanged)
    expect(new Set(changes.map((change) => change.key)).size).toBe(changes.length)
  })
})
