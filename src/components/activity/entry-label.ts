// The Activity display-stage label mapper (T-249, D-119's RENDER
// half): one journal row from the `activity_list` wire
// (src/bindings.ts, imported — never forked) to its display label,
// the mapping the Activity window (T-213) applies when it renders.
//
// The legacy T-078-era rows — `project.changed`, no entity columns, a
// `{"path":…}` details cell — are the D-106 cost D-119 left open for
// this task: at display time they map to the "exclusion removed"
// label (with the path), the SAME label the post-T-245
// `exclusion.removed` rows carry natively. A genuine `project.changed`
// row never matches the legacy shape, so it keeps its own display.
//
// The discriminator is D-119's recorded literal, verbatim:
// `project.changed` + both entity columns null + a details cell of
// exactly the one-key `{"path": <string>}` form. "Exactly" is the
// load-bearing word — the Rust `Details` vocabulary puts a `path` key
// into TWO shapes (crates/eunomia-store/src/action_log.rs
// `Details::to_json`, verified): `Details::File`
// (`{"path":"…"}` — the exclusion shape, legacy and new alike) and
// `Details::Failure` (`{"code":…,"path":…?}`), while the genuine
// `project.changed` producers write entity-attributed rows with no
// details (`project_update`, `project_relink`) or the bulk form with
// no entity (`projects_reorder`'s `{"changed":N}`). Only the exact
// one-key path form on an entity-less `project.changed` row is the
// legacy exclusion shape.
//
// The output is a discriminated union so the consuming window
// switches on `kind` exhaustively (the type-system-discipline rule):
// the exclusion-removed variant carries the catalog key and the
// interpolation params; every other row carries its action AND its
// entity pair verbatim (T-428: the columns a resolvable name can
// label — D-383 reading 3's supersede). The mapper itself stays pure
// over the row: whether the entity's NAME resolves is the catalog
// layer's composition with entity-name.ts, not a decision here. An
// exclusion row whose details do not parse to the path form (no
// current producer) degrades to the action arm honestly: the display
// never fabricates a path.

import type { ActivityEntry } from '../../bindings'
import type { CatalogKey } from '../../i18n'

/**
 * The catalog key of the exclusion-removed label
 * (`src/locales/en/activity.json`). `satisfies CatalogKey` turns a
 * catalog rename into a `vue-tsc` error here — the compile-time half
 * of the i18n typo gate (a table-passed key is invisible to the
 * catalog-coverage scan, which only sees `t('…')` literals in `.vue`
 * templates).
 */
export const EXCLUSION_REMOVED_KEY = 'activity.action.exclusionRemoved' satisfies CatalogKey

/** The display label of one journal row (T-249). */
export type ActivityEntryLabel =
  | {
      /** An exclusion removal: the legacy T-078 shape mapped at display
       * time (D-119) or a native `exclusion.removed` row — one label
       * for both. */
      readonly kind: 'exclusionRemoved'
      readonly key: typeof EXCLUSION_REMOVED_KEY
      readonly params: { readonly path: string }
    }
  | {
      /** Every other row: the raw `object.verb` action plus the row's
       * own entity pair, carried verbatim for the catalog layer's
       * name resolution (T-428, D-383 reading 3 — the raw form is the
       * degradation arm; a resolvable entity renders its name). */
      readonly kind: 'action'
      readonly action: string
      readonly entityType: string | null
      readonly entityId: string | null
    }

/**
 * The removed path iff `details` parses to exactly the one-key
 * `{"path": <string>}` form — the canonical `Details::File` cell
 * (SEC-008's re-serialized JSON text; parsing it here is the
 * documented frontend choice, the `modified_utc` precedent of
 * `DbBackupInfo`). Anything else — absent, unparseable, a non-object,
 * extra keys, a non-string path — yields null, and the caller
 * degrades to the raw action instead of fabricating a label.
 */
function removedPath(details: string | null | undefined): string | null {
  if (details === null || details === undefined) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(details) as unknown
  } catch {
    return null
  }
  // The null guard is the only throw risk (`Object.keys(null)`
  // throws — M8 pins it); the typeof guard is the compile-time
  // boundary that narrows for Object.keys. No Array.isArray guard:
  // an array's keys are indexes, never "path", so the one-key check
  // below already rejects it (round-2 P3's redundancy finding).
  if (parsed === null || typeof parsed !== 'object') return null
  const keys = Object.keys(parsed)
  if (keys.length !== 1 || keys[0] !== 'path') return null
  const path = (parsed as { path: unknown }).path
  // An empty string is no path to display — the label promises the
  // path (the card's "with the path"), so unusable path data of any
  // shape degrades exactly like absent data (round-1 P3-2).
  return typeof path === 'string' && path.length > 0 ? path : null
}

/**
 * The display label for one `activity_list` row (T-249, D-119's
 * RENDER half): a legacy T-078-era exclusion row (`project.changed`,
 * both entity columns null, the exact `{"path":…}` details form) and
 * a native `exclusion.removed` row (D-119's member) map to the ONE
 * "exclusion removed" label with the path; every other row — a
 * genuine `project.changed` included — carries its action and its
 * entity pair for the catalog layer (T-428: the pair a resolvable
 * name labels; D-383 reading 3).
 */
export function activityEntryLabel(entry: ActivityEntry): ActivityEntryLabel {
  const path = removedPath(entry.details)
  if (path !== null) {
    // The wire marks an absent column `null`; the `_Deserialize` twin
    // allows the field to be absent outright — both mean "no entity".
    const noEntity = entry.entity_type == null && entry.entity_id == null
    const legacyExclusion = entry.action === 'project.changed' && noEntity
    if (legacyExclusion || entry.action === 'exclusion.removed') {
      return { kind: 'exclusionRemoved', key: EXCLUSION_REMOVED_KEY, params: { path } }
    }
  }
  return {
    kind: 'action',
    action: entry.action,
    entityType: entry.entity_type ?? null,
    entityId: entry.entity_id ?? null,
  }
}
