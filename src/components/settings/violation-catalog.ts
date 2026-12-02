// The Diagnostics section's violation vocabulary (T-210, DB-017, §6.3):
// the typed tables that turn one `db_verify` wire violation into its
// display facts.
//
// The invariant ids are the backend's closed sweep vocabulary —
// `"DB-010"` … `"DB-016"` (src/bindings.ts:2468–2471; DB-013 has no
// data check, D-230 reading 3, so the sweep never answers it). The
// spellings travel the wire as plain strings, so this module owns the
// frontend's twin: the `DB_INVARIANTS` tuple and the per-id rule label
// keys (the §6.3 sentences), every table typed `satisfies` over the
// tuple — the L2 ruling's typed-catalog posture (the activity
// family's ACTION_GROUPS shape). An id outside the tuple (a wire
// member the bindings grew without this catalog, or foreign data) has
// no key: the display degrades to the raw id and never fabricates.
//
// The entity kinds are the action-log entity vocabulary the sweep
// emits — the five kinds the binding itself names (bindings.ts:2473–
// 2477: `"instruction"`, `"heading"`, `"variant"`, `"assignment"`,
// `"project"`; the DTO comment carries the producer's truth since
// T-442 — `db_verify.rs` emits `EntityType::Heading` for a
// mis-positioned heading row, DB-011's `kind` arm,
// src-tauri/src/db_verify.rs:357–358). Labeled keys per
// member, the raw string for anything else.
//
// The detail sentence is an EXHAUSTIVE switch over the eight
// `DbViolationDetail` kinds (bindings.ts:2539–2615): each kind lifts
// its own params into one display sentence. A kind added to the wire
// union fails `vue-tsc` on the `never` arm until it lands here; an
// unknown RUNTIME kind (type-lagging wire drift) degrades to null —
// the row renders without its fact line, the display never guesses.
// Every param is an identifier, a count, a position or the fixed
// D-19 marker literal — stored text never crosses (SEC-008, the DTO's
// own contract sentence).

import type { DbViolationDetail } from '../../bindings'
import type { DbVerifyViolationWire } from '../../ipc/contract'
import type { CatalogKey } from '../../i18n'

/** The closed invariant vocabulary the `db_verify` sweep answers. */
export const DB_INVARIANTS = ['DB-010', 'DB-011', 'DB-012', 'DB-014', 'DB-015', 'DB-016'] as const

/** One invariant id the sweep can name. */
export type DbInvariant = (typeof DB_INVARIANTS)[number]

/**
 * The rule label key per invariant id — the §6.3 sentence each id
 * stands for (docs/spec.md:353–359, shortened to their display
 * halves).
 */
export const INVARIANT_LABELS = {
  'DB-010': 'settings.violation.invariant.db010',
  'DB-011': 'settings.violation.invariant.db011',
  'DB-012': 'settings.violation.invariant.db012',
  'DB-014': 'settings.violation.invariant.db014',
  'DB-015': 'settings.violation.invariant.db015',
  'DB-016': 'settings.violation.invariant.db016',
} as const satisfies Record<DbInvariant, CatalogKey>

/** The own-property guard the label lookups read through (a bare
 * index walks the prototype chain — `constructor` would answer the
 * Object constructor; the activity catalog guards the same shape). */
function ownLabel(table: Record<string, CatalogKey>, key: string): CatalogKey | null {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key]! : null
}

/**
 * The invariant id's rule label key, or null when the id is outside
 * the known vocabulary (the display renders the raw id — the
 * degradation is honest, never fabricated).
 */
export function invariantLabelKey(invariant: string): CatalogKey | null {
  return ownLabel(INVARIANT_LABELS, invariant)
}

/** The labeled entity kinds (the sweep's emitted vocabulary). */
export const ENTITY_LABELS = {
  instruction: 'settings.violation.entity.instruction',
  variant: 'settings.violation.entity.variant',
  assignment: 'settings.violation.entity.assignment',
  project: 'settings.violation.entity.project',
  heading: 'settings.violation.entity.heading',
} as const

/**
 * The entity kind's label key, or null when the kind is outside the
 * vocabulary (the raw string renders instead).
 */
export function entityLabelKey(entityType: string): CatalogKey | null {
  return ownLabel(ENTITY_LABELS, entityType)
}

/** One detail's display sentence: the key plus its own params. */
export type ViolationFact = {
  readonly key: CatalogKey
  readonly params: Readonly<Record<string, string | number>>
}

/**
 * The detail's display sentence over the eight wire kinds — the kind
 * params lifted field-by-field (the activity catalog's extraction
 * posture). Unknown runtime kinds (type-lagging wire drift) answer
 * null; per the closed union that arm is unreachable, and the `never`
 * guard keeps a new kind a compile error here until it lands.
 */
export function detailFact(detail: DbViolationDetail): ViolationFact | null {
  switch (detail.kind) {
    case 'variantCounts':
      return {
        key: 'settings.violation.fact.variantCounts',
        params: { active: detail.active, activeMain: detail.active_main },
      }
    case 'position':
      return {
        key: 'settings.violation.fact.position',
        params: { position: detail.position, expected: detail.expected },
      }
    case 'deletedVariant':
      return {
        key: 'settings.violation.fact.deletedVariant',
        params: { variantId: detail.variant_id },
      }
    case 'missingVariant':
      return {
        key: 'settings.violation.fact.missingVariant',
        params: { variantId: detail.variant_id },
      }
    case 'foreignVariant':
      return {
        key: 'settings.violation.fact.foreignVariant',
        params: { variantId: detail.variant_id, instructionId: detail.instruction_id },
      }
    case 'archivedAtMismatch':
      return detail.on_active
        ? { key: 'settings.violation.fact.archivedAtActive', params: {} }
        : { key: 'settings.violation.fact.archivedAtArchived', params: {} }
    case 'sharedPathKey':
      return {
        key: 'settings.violation.fact.sharedPathKey',
        params: { pathKey: detail.path_key },
      }
    case 'markerLine':
      return {
        key: 'settings.violation.fact.markerLine',
        params: { line: detail.line, marker: detail.marker },
      }
    default: {
      // Unreachable while the wire union and this switch agree: the
      // never guard makes a kind added to `DbViolationDetail` a
      // compile error here until its case lands. The runtime arm
      // itself answers the honest null (reading 3) — the row renders
      // without its fact line, never a fabricated sentence.
      const exhaustive: never = detail
      void exhaustive
      return null
    }
  }
}

/** The detail fact of one wire violation, null-safe over the DTO's
 * `detail` member (`DbViolationDetail | null` on the wire,
 * bindings.ts:2490–2494). */
export function violationFact(violation: DbVerifyViolationWire): ViolationFact | null {
  return violation.detail === null || violation.detail === undefined
    ? null
    : detailFact(violation.detail)
}
