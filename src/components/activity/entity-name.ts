// The entity-name resolver (T-428, D-383 readings 1–2): the ONE pure
// lookup both display surfaces share — an entity kind and id in, the
// entity's human name out, or null when nothing on the snapshot
// carries it.
//
// The INPUT is a snapshot of the stores' own view-model maps (reading
// 1): the library store's served rows (instruction/heading titles,
// variant names) and the projects domain's id→name pairs. The module
// imports types only — no store runtime, no ipc — so it stays a pure
// mapper beside its consumers (the entry-label.ts placement
// precedent, D-292). The snapshot BUILDERS below are pure too: a
// component derives its snapshot from whatever it already holds
// (D-383 reading 5: the Activity window from its all-states list and
// the library rows; the Diagnostics section from the projects store's
// BOTH lists — the active by-id plus the archived rows, T-470/D-422),
// and the builder never dials the wire.
//
// The OUTPUT is honest: a name only when the snapshot carries it,
// null otherwise — a deleted or unknown id, a kind the stores do not
// name (assignment, exclusion, sync_run, backup, setting), an empty
// (unloaded) snapshot. The caller degrades to today's raw form
// (reading 2); nothing is fabricated here.

import type { LibraryTreeRow } from '../../stores/library/types'

/**
 * The resolved-name snapshot (D-383 reading 1): one map per entity
 * kind the stores can name, id → display name. An empty map means
 * "this surface holds no names of this kind" — every lookup answers
 * null and the display degrades, exactly like a deleted entity.
 */
export type EntityNames = {
  readonly instructions: ReadonlyMap<string, string>
  readonly headings: ReadonlyMap<string, string>
  readonly variants: ReadonlyMap<string, string>
  readonly projects: ReadonlyMap<string, string>
}

/** An empty snapshot — the degenerate input the null-degradation
 * tests read through (no surface constructs this in production). */
export const NO_ENTITY_NAMES: EntityNames = {
  instructions: new Map(),
  headings: new Map(),
  variants: new Map(),
  projects: new Map(),
}

/**
 * The entity's display name from the snapshot, or null when nothing
 * carries it (D-383 reading 2). The kinds are the journal's
 * `EntityType` wire spellings that a store can name (verified:
 * crates/eunomia-store/src/action_log.rs `EntityType::as_str` —
 * "instruction", "heading", "variant", "project"); every other
 * spelling answers null without a lookup.
 */
export function entityName(
  names: EntityNames,
  entityType: string,
  entityId: string,
): string | null {
  switch (entityType) {
    case 'instruction':
      return names.instructions.get(entityId) ?? null
    case 'heading':
      return names.headings.get(entityId) ?? null
    case 'variant':
      return names.variants.get(entityId) ?? null
    case 'project':
      return names.projects.get(entityId) ?? null
    default:
      return null
  }
}

/** The library half of a snapshot: the served tree's titles and
 * variant names, keyed by id (the identity rule — names never key a
 * map). Hidden rows carry their titles too: the journal names rows
 * the tree filters out (the D-14 toggle is the UI's filter, the
 * served read is the store's). */
export function libraryNameMaps(rows: readonly LibraryTreeRow[]): {
  readonly instructions: ReadonlyMap<string, string>
  readonly headings: ReadonlyMap<string, string>
  readonly variants: ReadonlyMap<string, string>
} {
  const instructions = new Map<string, string>()
  const headings = new Map<string, string>()
  const variants = new Map<string, string>()
  for (const row of rows) {
    if (row.kind === 'heading') {
      headings.set(row.id, row.title)
    } else {
      instructions.set(row.id, row.title)
      for (const variant of row.variants) variants.set(variant.id, variant.name)
    }
  }
  return { instructions, headings, variants }
}

/** The minimal id→name pair shape any projects source serves (the
 * wire's `ProjectColumnEntry`, the store's `ProjectColumn` — both
 * carry exactly these two fields for this purpose). */
export type ProjectNameSource = { readonly id: string; readonly name: string }

/** The projects half of a snapshot, from any id→name source (the
 * Activity window's all-states list, the projects store's columns —
 * D-383 reading 5). */
export function projectNameMap(sources: readonly ProjectNameSource[]): ReadonlyMap<string, string> {
  return new Map(sources.map((source) => [source.id, source.name]))
}
