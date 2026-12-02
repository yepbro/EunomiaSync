// The Diagnostics section's violation vocabulary tables (T-210,
// DB-017, §6.3). The oracles are independent, per the house rule: the
// invariant ids are hand-copied from the spec's own §6.3 list
// (docs/spec.md:353–359 — DB-010…DB-016, never this module's output;
// DB-013 has no data check, D-230 reading 3, so the sweep never
// answers it), the detail fixtures are the wire DTO's own shapes
// (bindings.ts:2539–2615, spelled field for field), and the rendered
// sentences come from the REAL vue-i18n instance resolving the real
// catalog (settings.json).
import { describe, expect, it } from 'vitest'
import type { DbViolationDetail } from '../../bindings'
import { i18n } from '../../i18n'
import {
  DB_INVARIANTS,
  ENTITY_LABELS,
  INVARIANT_LABELS,
  detailFact,
  entityLabelKey,
  invariantLabelKey,
  violationFact,
} from './violation-catalog'

const { t } = i18n.global

/** The §6.3 census (docs/spec.md:353–359), hand-copied — the
 * independent oracle the module tuple is set-compared against. */
const SPEC_INVARIANTS = ['DB-010', 'DB-011', 'DB-012', 'DB-014', 'DB-015', 'DB-016']

describe('the invariant table covers the whole sweep vocabulary (D-333 reading 3)', () => {
  it('the module tuple IS the §6.3 census, member for member', () => {
    expect([...DB_INVARIANTS].sort()).toEqual([...SPEC_INVARIANTS].sort())
    expect(new Set(DB_INVARIANTS).size).toBe(DB_INVARIANTS.length)
  })

  it('every member maps to a resolvable rule label — the §6.3 sentence', () => {
    for (const invariant of DB_INVARIANTS) {
      const key = INVARIANT_LABELS[invariant]
      // The key resolves in the REAL catalog (a wrong key would render
      // the raw string or throw in the window).
      expect(t(key), `${key} resolves`).not.toBe(key)
      expect(t(key).length, `${key} carries a sentence`).toBeGreaterThan(10)
    }
  })

  it('an invariant outside the census degrades to null (the raw id renders)', () => {
    expect(invariantLabelKey('DB-013')).toBeNull() // no data check
    expect(invariantLabelKey('DB-099')).toBeNull()
    expect(invariantLabelKey('')).toBeNull()
  })
})

describe('the entity table covers the sweep-emitted vocabulary', () => {
  it('the labeled kinds are exactly the sweep-emitted set (the producer truth)', () => {
    // The binding's comment names the producer's truth since T-442:
    // the five kinds at bindings.ts:2473–2477, heading included —
    // `db_verify.rs` emits EntityType::Heading for DB-011's
    // mis-positioned heading rows (src-tauri/src/db_verify.rs:357–358).
    expect(Object.keys(ENTITY_LABELS).sort()).toEqual(
      ['assignment', 'heading', 'instruction', 'project', 'variant'].sort(),
    )
    for (const key of Object.values(ENTITY_LABELS)) {
      expect(t(key), `${key} resolves`).not.toBe(key)
    }
  })

  it('a kind outside the sweep vocabulary degrades to null — including the prototype names', () => {
    expect(entityLabelKey('exclusion')).toBeNull()
    expect(entityLabelKey('sync_run')).toBeNull()
    expect(entityLabelKey('')).toBeNull()
    // The bare-index lookups must not walk the prototype chain (the
    // round-1 P3-2 fix): inherited Object members answer null.
    expect(entityLabelKey('constructor')).toBeNull()
    expect(entityLabelKey('toString')).toBeNull()
    expect(invariantLabelKey('constructor')).toBeNull()
    expect(invariantLabelKey('toString')).toBeNull()
  })
})

describe('the detail sentence per wire kind (the DTO’s eight kinds)', () => {
  /** The one sentence of a detail, resolved through the real catalog. */
  const sentenceOf = (detail: DbViolationDetail): string => {
    const fact = detailFact(detail)
    expect(fact, `${detail.kind} carries a fact`).not.toBeNull()
    return t(fact!.key, fact!.params)
  }

  it('variantCounts lifts both counts (DB-010)', () => {
    const text = sentenceOf({ kind: 'variantCounts', active: 0, active_main: 2 })
    expect(text).toContain('0')
    expect(text).toContain('2')
  })

  it('position lifts both positions (DB-011)', () => {
    const text = sentenceOf({ kind: 'position', position: 7, expected: 3 })
    expect(text).toContain('7')
    expect(text).toContain('3')
  })

  it('deletedVariant and missingVariant lift the variant id (DB-012)', () => {
    expect(sentenceOf({ kind: 'deletedVariant', variant_id: 'v-1' })).toContain('v-1')
    expect(sentenceOf({ kind: 'missingVariant', variant_id: 'v-2' })).toContain('v-2')
  })

  it('foreignVariant lifts both ids (DB-012)', () => {
    const text = sentenceOf({
      kind: 'foreignVariant',
      variant_id: 'v-3',
      instruction_id: 'i-9',
    })
    expect(text).toContain('v-3')
    expect(text).toContain('i-9')
  })

  it('archivedAtMismatch distinguishes the two directions (DB-014)', () => {
    expect(sentenceOf({ kind: 'archivedAtMismatch', on_active: true })).not.toBe(
      sentenceOf({ kind: 'archivedAtMismatch', on_active: false }),
    )
  })

  it('sharedPathKey lifts the path key (DB-015)', () => {
    expect(sentenceOf({ kind: 'sharedPathKey', path_key: '/home/dev/proj' })).toContain(
      '/home/dev/proj',
    )
  })

  it('markerLine lifts the line and the fixed marker (DB-016)', () => {
    const text = sentenceOf({ kind: 'markerLine', line: 4, marker: '<!-- EUNOMIASYNC:BEGIN -->' })
    expect(text).toContain('4')
    expect(text).toContain('<!-- EUNOMIASYNC:BEGIN -->')
  })

  it('a detail-less violation renders no fact line (the DTO’s null)', () => {
    // violationFact is null-safe over the DTO's detail member.
    expect(
      violationFact({
        invariant: 'DB-010',
        entity_type: 'instruction',
        entity_id: 'i-1',
        project_id: null,
        detail: null,
      }),
    ).toBeNull()
  })
})
