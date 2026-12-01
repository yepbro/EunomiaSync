// The settings domain's component-facing types (T-156, the wire →
// view-model boundary of the 2026-11-26 architecture review, per the
// T-153/T-154/T-155 precedents).
//
// The `Settings`/`SettingNumberField`/`SettingNumberRange` family moved
// here from src/dev/seed/types.ts (the seed now imports them FROM this
// module — dev depends on production, never the reverse). One deliberate
// reshape against the verbatim rule, recorded in DECISIONS.md (D-284):
// `baseName` narrows from `string` to the §6.5 closed list
// (`'AGENTS.md' | 'CLAUDE.md'`) — read-compatible at every consuming
// site (each import flip stays line-only), and the type now agrees with
// the §6.5 table the mapper validates against. Everything else is
// verbatim.
//
// The family IS the store's view-model: every demo fact is a wire fact.
// `settings_get` serves the fourteen §6.5 keys as a FLAT list of
// `SettingItem { key, value }` (the value as canonical JSON text); the
// pure mapper (./mappers) parses and range-checks that list into this
// nested typed object — the components never see the wire shape.
//
// `settingNumberRanges` moved with the family on purpose: it is the
// §6.5 closed ranges keyed by the Settings window's field identity —
// production schema, not demo data (the mapper's per-key validators
// build on it; the Settings window serves its number fields' ranges
// from here since T-206, never from the DEV seed — the seed's demo
// settings module retired with the live window, D-317).

import type { ExtraFilePosition, ProjectScheme } from '../projects/types'

/**
 * The §6.5 `default.base_name` closed list (the wire docs: "type list,
 * `AGENTS.md`, `CLAUDE.md`"). The seed carried `string`; the boundary
 * narrows it to what the backend's validator admits.
 */
export type BaseFileName = 'AGENTS.md' | 'CLAUDE.md'

/**
 * The §6.5 settings, as the store serves them (demo SETTINGS' shape:
 * the nested groups the Settings window's sections read). Key names
 * mirror the §6.5 table camelCased; the wire's dotted keys and the
 * JSON-text values are the mapper's business.
 */
export type Settings = {
  readonly default: {
    readonly scheme: ProjectScheme
    readonly baseName: BaseFileName
    readonly extraLocal: boolean
    readonly extraLocalPos: ExtraFilePosition
    readonly extraProject: boolean
    readonly extraProjectPos: ExtraFilePosition
  }
  readonly backup: { readonly retention: number }
  readonly sync: { readonly skipIdentical: boolean }
  readonly scan: {
    readonly maxDepth: number
    readonly excludeNames: readonly string[]
  }
  readonly history: { readonly maxRevisions: number }
  readonly log: { readonly maxEntries: number; readonly maxDays: number }
  readonly ui: { readonly language: string; readonly treeCollapse: readonly string[] }
  readonly update: { readonly checkOnStart: boolean }
}

/** The five number fields the Settings window edits (DEF-001…004). */
export type SettingNumberField =
  'backupRetention' | 'scanDepth' | 'historyRevisions' | 'logEntries' | 'logDays'

/** A §6.5 closed range of one number field. */
export type SettingNumberRange = { readonly min: number; readonly max: number }

/** The §6.5 ranges, keyed per field (the mapper's range source). */
export const settingNumberRanges: Record<SettingNumberField, SettingNumberRange> = {
  backupRetention: { min: 1, max: 200 },
  scanDepth: { min: 1, max: 20 },
  historyRevisions: { min: 10, max: 1000 },
  logEntries: { min: 1000, max: 100000 },
  logDays: { min: 7, max: 3650 },
}
