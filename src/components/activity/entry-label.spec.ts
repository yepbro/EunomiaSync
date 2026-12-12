// The display label mapper's behavior (T-249, D-119's RENDER half).
// The oracles are independent: the legacy fixture is D-119's recorded
// literal shape verbatim (`project.changed`, both entity columns null,
// an exactly-`{"path":…}` details cell — never the module's own
// output), the genuine-row fixtures are the real producers' wire
// shapes (project_update/project_relink: entity + no details;
// projects_reorder: `{"changed":N}` + no entity), and the rendered
// strings come from the REAL vue-i18n instance resolving the real
// catalog — never from the module under test. The fixtures are typed
// literals in this file (the task's rule): the mock layer is not
// imported, and the journal's own producers stay untouched.
import { describe, expect, it } from 'vitest'
import type { ActivityEntry_Deserialize, ActivityEntry_Serialize } from '../../bindings'
import { i18n } from '../../i18n'
import { activityEntryLabel, EXCLUSION_REMOVED_KEY } from './entry-label'

const { t } = i18n.global

/** The removed path the fixtures carry (arbitrary but stable). */
const REMOVED = '/home/dev/repos/alpha'

/** The instruction id the entity-pair fixtures carry (arbitrary but
 * stable). */
const INSTRUCTION = '01997a5e-7c30-7cce-9462-9abc9abc9abc'

/** The exact English copy the catalog carries for the label —
 * written here as the literal, not read from the catalog object. */
const LABEL_COPY = `Exclusion removed: ${REMOVED}`

/** A full wire row (the `_Serialize` member — every column present,
 * the shape `activityList` answers); the tests override only the
 * discriminating fields. The defaults are the no-entity, no-details
 * row. */
function entry(overrides: Partial<ActivityEntry_Serialize> = {}): ActivityEntry_Serialize {
  return {
    id: 1,
    ts: '2026-11-21T10:00:00.000Z',
    level: 'info',
    visibility: 'user',
    action: 'project.changed',
    entity_type: null,
    entity_id: null,
    project_id: null,
    sync_run_id: null,
    result: 'ok',
    details: null,
    ...overrides,
  }
}

/** The legacy T-078-era row, D-119's recorded shape verbatim: the
 * removal journaled as a project change with no entity and the path
 * as the only details member. */
const legacyRow = entry({ details: JSON.stringify({ path: REMOVED }) })

/** The post-T-245 row (D-119's member): its own action, the entity
 * columns naming the removed row, the same path details. */
const newRow = entry({
  action: 'exclusion.removed',
  entity_type: 'exclusion',
  entity_id: '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
  details: JSON.stringify({ path: REMOVED }),
})

describe("activityEntryLabel (T-249, D-119's RENDER half)", () => {
  it('maps a legacy T-078-era row to the exclusion-removed label', () => {
    expect(activityEntryLabel(legacyRow)).toEqual({
      kind: 'exclusionRemoved',
      key: EXCLUSION_REMOVED_KEY,
      params: { path: REMOVED },
    })
  })

  it('renders the legacy label through the real catalog', () => {
    // The display oracle: the key resolves in the merged catalog and
    // interpolates the path — the copy is the catalog's own literal.
    const label = activityEntryLabel(legacyRow)
    expect(label.kind === 'exclusionRemoved' && t(label.key, label.params)).toBe(LABEL_COPY)
  })

  it('maps a native exclusion.removed row to the SAME label as the legacy row', () => {
    // The acceptance criterion's "one understandable label": same
    // variant, same key, same params — deep equal, not merely same kind.
    const legacyLabel = activityEntryLabel(legacyRow)
    expect(activityEntryLabel(newRow)).toEqual(legacyLabel)
    expect(legacyLabel.kind === 'exclusionRemoved' && t(legacyLabel.key, legacyLabel.params)).toBe(
      LABEL_COPY,
    )
  })

  it('carries an entity-carrying row pair verbatim for the catalog layer (T-428)', () => {
    // The supersede's carrier fact (D-383 reading 3): the mapper never
    // discards the entity columns — the catalog layer composes the
    // pair with the resolver, so the RAW pin here is the pair exactly
    // as the row carries it.
    const rename = entry({
      action: 'instruction.changed',
      entity_type: 'instruction',
      entity_id: INSTRUCTION,
    })
    expect(activityEntryLabel(rename)).toEqual({
      kind: 'action',
      action: 'instruction.changed',
      entityType: 'instruction',
      entityId: INSTRUCTION,
    })
  })

  it('keeps a genuine attributable project.changed row on its raw action', () => {
    // The project_update/project_relink producer shape: the entity and
    // project columns carry the row's id, no details. Never renamed.
    // The entity pair rides the descriptor verbatim (T-428: the pair
    // the catalog layer may name — D-383 reading 3).
    const genuine = entry({
      entity_type: 'project',
      entity_id: '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
      project_id: '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
    })
    expect(activityEntryLabel(genuine)).toEqual({
      kind: 'action',
      action: 'project.changed',
      entityType: 'project',
      entityId: '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
    })
  })

  it.each([
    ['both entity columns', 'project', '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e'],
    ['only the entity kind', 'project', null],
    ['only the entity id', null, '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e'],
  ])(
    'keeps an entity-attributed project.changed row raw even with a path cell (%s)',
    (_name, entityType, entityId) => {
      // The entity conjunct of the D-119 literal, pinned per half: the
      // legacy shape carries NO entity, so a project.changed row that
      // names any entity is genuine no matter what its details hold
      // (round-1 P2-1's mutant — dropping the conjunct — reddens here).
      const entityAndPath = entry({
        entity_type: entityType,
        entity_id: entityId,
        details: JSON.stringify({ path: REMOVED }),
      })
      expect(activityEntryLabel(entityAndPath)).toEqual({
        kind: 'action',
        action: 'project.changed',
        entityType,
        entityId,
      })
    },
  )

  it('keeps the genuine reorder form raw (bulk details, no entity)', () => {
    // projects_reorder's shape: the changed count as `{"changed":N}`,
    // no entity — the details FORM is the discriminator's other side.
    const reorder = entry({ details: JSON.stringify({ changed: 3 }) })
    expect(activityEntryLabel(reorder)).toEqual({
      kind: 'action',
      action: 'project.changed',
      entityType: null,
      entityId: null,
    })
  })

  it('keeps a path-with-extra details form raw (not the legacy shape)', () => {
    // "A path WITHOUT a project" — the legacy form is exactly the one
    // `{"path": <string>}` member. The Details::Failure family's real
    // form (code + path) is not the legacy shape either — a cell
    // carrying a path plus anything else never maps.
    const failureForm = entry({
      details: JSON.stringify({ code: 'E_WRITE_FAILED', path: REMOVED }),
    })
    expect(activityEntryLabel(failureForm)).toEqual({
      kind: 'action',
      action: 'project.changed',
      entityType: null,
      entityId: null,
    })
  })

  it.each([
    [
      'backup.created names a backup entity',
      'backup.created',
      'backup',
      '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
    ],
    [
      'sync.project_result names a project entity',
      'sync.project_result',
      'project',
      '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
    ],
  ])('keeps %s raw, path details and all', (_name, action, entityType, entityId) => {
    // Real Details::File producers outside the exclusion family
    // (sync::phase2's backup.created, sync::phase4's written-result
    // rows): the path travels the same way but the ACTION names no
    // exclusion — the action half of the discriminator keeps them raw.
    // The entity pair rides verbatim (T-428).
    const fileRow = entry({
      action,
      entity_type: entityType,
      entity_id: entityId,
      details: JSON.stringify({ path: REMOVED }),
    })
    expect(activityEntryLabel(fileRow)).toEqual({
      kind: 'action',
      action,
      entityType,
      entityId,
    })
  })

  it('keeps an unknown action with no entity raw even with path details', () => {
    // The vocabulary-drift guard (no current producer writes this
    // shape): a path-form cell on an entity-less row of ANY other
    // action is not the legacy exclusion shape — only `project.changed`
    // and `exclusion.removed` map.
    const drift = entry({ action: 'sync.finished', details: JSON.stringify({ path: REMOVED }) })
    expect(activityEntryLabel(drift)).toEqual({
      kind: 'action',
      action: 'sync.finished',
      entityType: null,
      entityId: null,
    })
  })

  it.each([
    ['unparseable text', 'not json'],
    ['a foreign one-key form', JSON.stringify({ other: 1 })],
    ['an array cell', JSON.stringify([REMOVED])],
    ['a non-string path', JSON.stringify({ path: 42 })],
    ['a JSON-null cell', 'null'],
    ['a bare string cell', JSON.stringify(REMOVED)],
    ['an empty path', JSON.stringify({ path: '' })],
  ])('degrades an exclusion row with %s to the raw action', (_name, details) => {
    // The honest-degradation reading: no fabricated path, no label
    // built on data the cell does not carry. The JSON-null and bare-
    // primitive cells are the only inputs that hit the parsed-null
    // guard — without it the mapper throws instead of degrading
    // (round-1 P3-1), and the empty path is unusable path data
    // degrading like absent data (round-1 P3-2).
    expect(activityEntryLabel({ ...newRow, details })).toEqual({
      kind: 'action',
      action: 'exclusion.removed',
      entityType: 'exclusion',
      entityId: '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e',
    })
  })

  it('degrades a legacy row with malformed details to the raw action too', () => {
    // The card's subject family has its own honest-degradation case:
    // the legacy mapping needs a path it can display, and without one
    // the row keeps its action arm (round-1 P3-1).
    expect(activityEntryLabel({ ...legacyRow, details: 'not json' })).toEqual({
      kind: 'action',
      action: 'project.changed',
      entityType: null,
      entityId: null,
    })
  })

  it('reads an absent entity column as no entity (the _Deserialize twin)', () => {
    // The `_Deserialize` member allows the optional columns to be
    // absent outright; that is the same "no entity" the legacy row
    // carries as null.
    const absentColumns: ActivityEntry_Deserialize = {
      id: 2,
      ts: '2026-11-21T10:00:00.000Z',
      level: 'info',
      visibility: 'user',
      action: 'project.changed',
      result: 'ok',
      details: JSON.stringify({ path: REMOVED }),
    }
    expect(activityEntryLabel(absentColumns)).toEqual({
      kind: 'exclusionRemoved',
      key: EXCLUSION_REMOVED_KEY,
      params: { path: REMOVED },
    })
  })

  it('carries the catalog key as its own type, resolving in the catalog', () => {
    // The key literal is compile-pinned (`satisfies CatalogKey`); this
    // leg pins the runtime half — the key the mapper exports is the
    // key the catalog serves.
    expect(t(EXCLUSION_REMOVED_KEY, { path: REMOVED })).toBe(LABEL_COPY)
  })
})
