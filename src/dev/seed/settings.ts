/*
 * Seed settings (T-363): the §6.5 defaults of the frozen prototype
 * (docs/prototype/app.js `SETTINGS`, ~line 3880) typed by the settings
 * store's types module. The real app keeps these in the settings table
 * as JSON (D-18); `sync.skip_identical` and `ui.language` have no
 * control in the demo.
 *
 * The settings FAMILY's types and the §6.5 range table live in
 * src/stores/settings/types.ts since the wire → view-model boundary
 * landed (T-156) — this module imports them FROM there (dev depends on
 * production, never the reverse) and re-exports the range table so the
 * demo bundle's re-export chain keeps resolving. What stays here is
 * the demo's own data: the seed values and the demo's one range-error
 * state.
 */

import type { SettingNumberField, Settings } from '../../stores/settings/types'

export { settingNumberRanges } from '../../stores/settings/types'

export const settings: Settings = {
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
  ui: { language: 'en' },
  update: { checkOnStart: true },
}

/*
 * The Settings window's number facts (T-367, DEF-001…004): the demo's
 * one range-error state — a typed value outside its §6.5 range that
 * the window renders with aria-invalid and the inline error while the
 * stored setting above keeps the previous value (DEF-001: "the
 * previous value stays until it is fixed" — the stored 10, with 300
 * shown as the typed content). The RANGES themselves moved with the
 * family (T-156, re-exported above).
 */

/** The demo's range-error state: the field in error and the typed
 * out-of-range value its input shows. */
export const settingsRangeError: {
  readonly field: SettingNumberField
  readonly value: number
} = { field: 'backupRetention', value: 300 }
