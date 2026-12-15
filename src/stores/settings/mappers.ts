// The wire → view-model mappers of the settings domain (T-156, the
// boundary rule of the 2026-11-26 architecture review, per the
// T-153/T-154/T-155 precedents).
//
// PURE functions, one direction. The wire serves the fourteen §6.5
// settings as a FLAT list of `SettingItem { key, value }` — the value as
// canonical JSON TEXT (`"C"`, `10`, `{"enabled":true,"position":"end"}`,
// `["node_modules","vendor"]`), the D-052 wire rule (the string-shaped
// `SettingItem.value`, parsing stays the frontend's choice). The parse
// and the range checks live HERE, never in the components: `toSettings`
// walks the list against the §6.5 schema and builds the nested typed
// object; `toChanges` serializes a typed diff back into the flat
// changes list `settings_set` consumes.
//
// The wire-lie discipline (the T-155 posture): a value outside the
// §6.5 schema — an unknown key, a duplicate key, a MISSING key (the
// backend serves every §6.5 key with its default applied — the
// `settings_get` wire docs), a value of the wrong kind or outside its
// closed range, non-JSON text — is a contract bug and THROWS loudly,
// naming the key and the fact. A wire lie never renders as garbage.
// Key names and closed-vocabulary members are schema words (nameable);
// user-shaped strings (the `ui.language` value, `scan.exclude_names`
// and `ui.tree_collapse` elements) are diagnosed by KIND and INDEX
// only (SEC-008's class rule). A drift arm never names the offending
// value either — there the text is by definition not a schema word,
// so the message names the lie's class and the allowed set (rule 8's
// class-only diagnostics, D-452).
//
// The §6.5 table order (14 keys) is the module's canonical order: the
// validator map is built in it, so `WIRE_KEYS` reads in table order and
// `toChanges` emits its diff in table order — the same order the
// backend's `validated_settings_changes` walks.

import type { SettingChange, SettingItem } from '../../ipc/contract'
import type { ExtraFilePosition, ProjectScheme } from '../projects/types'
import {
  settingNumberRanges,
  type BaseFileName,
  type SettingNumberRange,
  type Settings,
} from './types'

/** The wire's `{ enabled, position }` object shape (§6.5's
 * `enabled + position` pair, exactly two fields). */
type ExtraHintWire = { enabled: boolean; position: ExtraFilePosition }

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

/**
 * The JSON kind of a parsed value, as the diagnostics name it (the
 * backend's own `json_kind` spelling: integers and floats split). Fixed
 * words only — safe to interpolate.
 */
function jsonKind(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number')
    return Number.isInteger(value) ? 'integer' : 'floating-point number'
  if (isString(value)) return 'string'
  if (Array.isArray(value)) return 'array'
  return 'object'
}

/** A §6.5 value validator: the parsed JSON value in, the narrowed
 * value out — a value outside the key's schema THROWS (the wire-lie
 * rule above; the caller prefixes the key). */
type Validator<T> = (value: unknown) => T

/** The closed-vocabulary member check (§6.5's enum-ish keys: scheme,
 * base name; the extra-file position inside the pair check). The drift
 * arm's message is class-only (rule 8): the offending wire text is by
 * definition NOT a member, so it never interpolates — the allowed set
 * (schema words) is the fact the diagnostic names instead. */
function memberOf<T extends string>(allowed: readonly T[]): Validator<T> {
  return (value) => {
    if (!isString(value)) throw new Error(`expected string, found ${jsonKind(value)}`)
    const member = allowed.find((candidate) => candidate === value)
    if (member === undefined) {
      throw new Error(`the value is outside the allowed set: ${allowed.join(', ')}`)
    }
    return member
  }
}

/** The inclusive-range integer check, ranged from the §6.5 table
 * (types.ts's `settingNumberRanges` — one range source). */
function intInRange(range: SettingNumberRange): Validator<number> {
  return (value) => {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new Error(`expected integer, found ${jsonKind(value)}`)
    }
    if (value < range.min || value > range.max) {
      throw new Error(`${value} is outside the range ${range.min}..=${range.max}`)
    }
    return value
  }
}

const boolValue: Validator<boolean> = (value) => {
  if (typeof value !== 'boolean') throw new Error(`expected boolean, found ${jsonKind(value)}`)
  return value
}

/** The string-list check (`scan.exclude_names`). The elements are
 * user-shaped strings: a wrong element is diagnosed by index and kind,
 * its content never interpolated (SEC-008). */
function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error(`expected array of strings, found ${jsonKind(value)}`)
  for (let index = 0; index < value.length; index += 1) {
    if (!isString(value[index])) {
      throw new Error(
        `expected string array element at index ${index}, found ${jsonKind(value[index])}`,
      )
    }
  }
  return value
}

/** Any string. The bounds are the store's, not the mapper's (D-531:
 * `Str` ≤ 64 chars, `ui.language` a member of the shipped set — spec
 * §6.5 records both); the mapper still walks any wire text. */
const plainString: Validator<string> = (value) => {
  if (!isString(value)) throw new Error(`expected string, found ${jsonKind(value)}`)
  return value
}

const POSITIONS: readonly ExtraFilePosition[] = ['start', 'end']

/** The `enabled + position` pair, EXACTLY two fields — the backend's
 * own shape check (extra fields are refused on the write path, so a
 * stored extra field is a wire lie too). */
const extraHint: Validator<ExtraHintWire> = (value) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`expected object with "enabled" and "position", found ${jsonKind(value)}`)
  }
  const fields = value as Record<string, unknown>
  if (!('enabled' in fields)) throw new Error('malformed object: missing field "enabled"')
  if (typeof fields.enabled !== 'boolean') {
    throw new Error(`expected boolean, found ${jsonKind(fields.enabled)}`)
  }
  if (!('position' in fields)) throw new Error('malformed object: missing field "position"')
  if (!isString(fields.position)) {
    throw new Error(`expected string ("start" or "end"), found ${jsonKind(fields.position)}`)
  }
  const position = POSITIONS.find((candidate) => candidate === fields.position)
  if (position === undefined) {
    throw new Error(`the position is outside the allowed set: ${POSITIONS.join(', ')}`)
  }
  const unknownFields = Object.keys(fields)
    .filter((name) => name !== 'enabled' && name !== 'position')
    .sort()
  if (unknownFields.length > 0) {
    // The field NAMES are wire text — the count (a number) is the fact
    // the diagnostic carries (rule 8's class-only form).
    throw new Error(`malformed object: ${unknownFields.length} unknown field(s)`)
  }
  return { enabled: fields.enabled, position }
}

/** The §6.5 validator table, in table order. One parser per wire key —
 * the same closed set the backend's `SettingValue::from_json` admits
 * (the mock layer's `SETTING_VALUE_VALIDATORS` is its consistent twin
 * — the twin covers the closed set of validated keys, not the refusal
 * wordings: these mappers answer class-only diagnostics (rule 8,
 * T-515/D-452), while the mock's texts mirror the store's
 * value-shape wire sentences verbatim (D-273 reading 6; D-460's
 * mirror-the-wire ruling)).
 * The entries array carries the §6.5 table order (the map preserves
 * it; `WIRE_KEYS` derives from the same list — one order source). */
const VALIDATOR_ENTRIES: readonly (readonly [string, Validator<unknown>])[] = [
  ['default.scheme', memberOf<ProjectScheme>(['A', 'B', 'C'])],
  ['default.base_name', memberOf<BaseFileName>(['AGENTS.md', 'CLAUDE.md'])],
  ['default.extra_local', extraHint],
  ['default.extra_project', extraHint],
  ['backup.retention', intInRange(settingNumberRanges.backupRetention)],
  ['sync.skip_identical', boolValue],
  ['scan.max_depth', intInRange(settingNumberRanges.scanDepth)],
  ['scan.exclude_names', stringList],
  ['history.max_revisions', intInRange(settingNumberRanges.historyRevisions)],
  ['log.max_entries', intInRange(settingNumberRanges.logEntries)],
  ['log.max_days', intInRange(settingNumberRanges.logDays)],
  ['ui.language', plainString],
  ['ui.tree_collapse', stringList],
  ['update.check_on_start', boolValue],
]

const VALIDATORS: ReadonlyMap<string, Validator<unknown>> = new Map(VALIDATOR_ENTRIES)

/** The §6.5 keys in table order (the validator table's own order). */
export const WIRE_KEYS: readonly string[] = VALIDATOR_ENTRIES.map(([key]) => key)

/** Parses one wire value text; a non-STRING text is the wrong wire
 * kind outright (the contract carries the value as JSON TEXT —
 * `JSON.parse` would silently coerce a raw number or boolean, so the
 * kind is checked first, class-only), and a non-JSON text is the fixed
 * sentence (the key is prefixed by the caller, like every other
 * fact). */
function parseSettingJson(text: unknown): unknown {
  if (typeof text !== 'string') {
    throw new Error(`expected string, found ${jsonKind(text)}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('the value is not valid JSON')
  }
}

/** Runs one parse under the key prefix: every validator/JSON throw
 * reads as `setting <key>: <fact>` (the §6.5 dotted key is the "where"
 * of the diagnostic, the fact names the lie's class). The symptom is
 * attached as the explicit `cause` property (the DateFormatError
 * pattern — the ES2020 lib has no Error-options overload). */
function withKey(key: string, parse: () => unknown): unknown {
  try {
    return parse()
  } catch (caught) {
    const error = new Error(`setting ${key}: ${(caught as Error).message}`)
    ;(error as { cause?: unknown }).cause = caught
    throw error
  }
}

/**
 * Maps a FULL flat `SettingItem` list — the `settings_get` answer, or
 * the equally-complete fresh map a `settings_set` response carries —
 * to the typed §6.5 settings object.
 *
 * The honest reading (D-284): the backend serves EVERY §6.5 key with
 * its default applied (the wire docs), so the mapper substitutes no
 * defaults of its own — a missing key is a contract bug and throws, as
 * are an unknown key, a duplicate key, non-JSON text, a wrong kind and
 * an out-of-range value. The list's order is not asserted (the wire
 * promises §6.5 table order; the parse is order-independent by key).
 */
export function toSettings(items: readonly SettingItem[]): Settings {
  const parsed = new Map<string, unknown>()
  for (const item of items) {
    const validate = VALIDATORS.get(item.key)
    // The unknown-key arm proves the key is NOT a schema word — the
    // message stays class-only, the wire text never interpolates
    // (rule 8; the key set itself is `WIRE_KEYS` above).
    if (validate === undefined) {
      throw new Error('the settings answer carries an unknown setting key')
    }
    if (parsed.has(item.key)) throw new Error(`duplicate setting key: ${item.key}`)
    parsed.set(
      item.key,
      withKey(item.key, () => validate(parseSettingJson(item.value))),
    )
  }
  const missing = WIRE_KEYS.filter((key) => !parsed.has(key))
  if (missing.length > 0) {
    throw new Error(`settings answer is missing: ${missing.join(', ')}`)
  }
  // Every read below is guarded by the validator table: a value entered
  // the map only by passing its key's validator, so the narrowing holds.
  const extraLocal = parsed.get('default.extra_local') as ExtraHintWire
  const extraProject = parsed.get('default.extra_project') as ExtraHintWire
  return {
    default: {
      scheme: parsed.get('default.scheme') as ProjectScheme,
      baseName: parsed.get('default.base_name') as BaseFileName,
      extraLocal: extraLocal.enabled,
      extraLocalPos: extraLocal.position,
      extraProject: extraProject.enabled,
      extraProjectPos: extraProject.position,
    },
    backup: { retention: parsed.get('backup.retention') as number },
    sync: { skipIdentical: parsed.get('sync.skip_identical') as boolean },
    scan: {
      maxDepth: parsed.get('scan.max_depth') as number,
      excludeNames: parsed.get('scan.exclude_names') as string[],
    },
    history: { maxRevisions: parsed.get('history.max_revisions') as number },
    log: {
      maxEntries: parsed.get('log.max_entries') as number,
      maxDays: parsed.get('log.max_days') as number,
    },
    ui: {
      language: parsed.get('ui.language') as string,
      treeCollapse: parsed.get('ui.tree_collapse') as string[],
    },
    update: { checkOnStart: parsed.get('update.check_on_start') as boolean },
  }
}

/** Element-wise list equality for the `scan.exclude_names` diff. */
function listEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

/**
 * Builds the `settings_set` changes list from the typed objects' diff:
 * one `SettingChange` per §6.5 key whose value differs, in §6.5 table
 * order, each value as the CANONICAL JSON text the wire stores (the
 * extra-file pairs re-serialize in struct order — `enabled`,
 * `position` — the backend's canonical form; the mock's write path
 * re-canonicalizes to the same spelling).
 *
 * The diff cannot produce duplicate keys (one check per unique wire
 * key) — the wire's duplicate-key refusal is the defensive surface
 * behind that invariant, contract-covered through the seam in the
 * store spec, not defended against here. An equal pair yields the
 * EMPTY list — the store refuses the no-op before the wire (the
 * backend's own loud choice; the store's D-284 reading).
 */
export function toChanges(current: Settings, next: Settings): SettingChange[] {
  const changes: SettingChange[] = []
  const add = (key: string, value: unknown): void => {
    changes.push({ key, value: JSON.stringify(value) })
  }
  // §6.5 table order.
  if (current.default.scheme !== next.default.scheme) add('default.scheme', next.default.scheme)
  if (current.default.baseName !== next.default.baseName) {
    add('default.base_name', next.default.baseName)
  }
  if (
    current.default.extraLocal !== next.default.extraLocal ||
    current.default.extraLocalPos !== next.default.extraLocalPos
  ) {
    add('default.extra_local', {
      enabled: next.default.extraLocal,
      position: next.default.extraLocalPos,
    })
  }
  if (
    current.default.extraProject !== next.default.extraProject ||
    current.default.extraProjectPos !== next.default.extraProjectPos
  ) {
    add('default.extra_project', {
      enabled: next.default.extraProject,
      position: next.default.extraProjectPos,
    })
  }
  if (current.backup.retention !== next.backup.retention) {
    add('backup.retention', next.backup.retention)
  }
  if (current.sync.skipIdentical !== next.sync.skipIdentical) {
    add('sync.skip_identical', next.sync.skipIdentical)
  }
  if (current.scan.maxDepth !== next.scan.maxDepth) add('scan.max_depth', next.scan.maxDepth)
  if (!listEqual(current.scan.excludeNames, next.scan.excludeNames)) {
    add('scan.exclude_names', next.scan.excludeNames)
  }
  if (current.history.maxRevisions !== next.history.maxRevisions) {
    add('history.max_revisions', next.history.maxRevisions)
  }
  if (current.log.maxEntries !== next.log.maxEntries) {
    add('log.max_entries', next.log.maxEntries)
  }
  if (current.log.maxDays !== next.log.maxDays) add('log.max_days', next.log.maxDays)
  if (current.ui.language !== next.ui.language) add('ui.language', next.ui.language)
  if (!listEqual(current.ui.treeCollapse, next.ui.treeCollapse)) {
    add('ui.tree_collapse', next.ui.treeCollapse)
  }
  if (current.update.checkOnStart !== next.update.checkOnStart) {
    add('update.check_on_start', next.update.checkOnStart)
  }
  return changes
}
