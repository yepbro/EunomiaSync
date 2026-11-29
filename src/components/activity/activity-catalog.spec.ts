// The Activity window's typed vocabulary tables and the row-label
// resolution (T-213, D-302). The oracles are independent: the full
// 26-member vocabulary comes from the mock fixtures' ACTION_MEMBERS
// (the deliberate mirror of `Action::as_str` in
// crates/eunomia-store/src/action_log.rs — the wire's own closed
// vocabulary, never this module's output), the row fixtures are the
// real producers' shapes (the journal's Details cells as the Rust
// writes them), and the rendered strings come from the REAL vue-i18n
// instance resolving the real catalog. The five-group placement of
// the two homeless members (`settings.changed`, `error.reported`) is
// D-302 reading 3's recorded ruling — the ruling is the oracle.
import { describe, expect, it } from 'vitest'
import type { ActivityEntry_Serialize } from '../../bindings'
import { ACTION_MEMBERS } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'
import {
  ACTIVITY_ACTIONS,
  ACTION_BULK_LABELS,
  ACTION_GROUPS,
  ACTION_LABELS,
  actionsOfGroup,
  activityRowLabel,
  parseDetails,
  UNKNOWN_ACTION_KEY,
  type ActivityGroup,
} from './activity-catalog'
import { EXCLUSION_REMOVED_KEY } from './entry-label'

const { t } = i18n.global

/** A full wire row (the `_Serialize` member); the tests override
 * only the discriminating fields. */
function entry(overrides: Partial<ActivityEntry_Serialize> = {}): ActivityEntry_Serialize {
  return {
    id: 1,
    ts: '2026-11-21T10:00:00.000Z',
    level: 'info',
    visibility: 'user',
    action: 'project.added',
    entity_type: null,
    entity_id: null,
    project_id: null,
    sync_run_id: null,
    result: 'ok',
    details: null,
    ...overrides,
  }
}

describe('the group table covers the whole wire vocabulary (D-302 reading 3)', () => {
  it('the module tuple IS the wire vocabulary, member for member', () => {
    // Both directions: no wire member unmapped, no invented member.
    expect([...ACTIVITY_ACTIONS].sort()).toEqual([...ACTION_MEMBERS].sort())
    expect(new Set(ACTIVITY_ACTIONS).size).toBe(ACTIVITY_ACTIONS.length)
  })

  it('every member maps to exactly one of the five §7.7 groups', () => {
    const five: readonly ActivityGroup[] = ['projects', 'library', 'assignments', 'sync', 'backups']
    for (const action of ACTIVITY_ACTIONS) {
      expect(five, `${action} has no group`).toContain(ACTION_GROUPS[action])
    }
    // The distinct values of the table are exactly the five — the
    // filter's option list renders the table's own vocabulary.
    expect([...new Set(Object.values(ACTION_GROUPS))].sort()).toEqual([...five].sort())
  })

  it('the card-named late members landed in their groups', () => {
    // The four sync additions (T-124/D-223, T-337/D-234, T-371/D-244)
    // and the exclusion member (T-245) — the card names them so none
    // is dropped.
    expect(ACTION_GROUPS['sync.run_started']).toBe('sync')
    expect(ACTION_GROUPS['sync.run_aborted']).toBe('sync')
    expect(ACTION_GROUPS['sync.run_cancelled']).toBe('sync')
    expect(ACTION_GROUPS['sync.run_interrupted']).toBe('sync')
    expect(ACTION_GROUPS['exclusion.removed']).toBe('projects')
  })

  it('the two homeless members carry D-302 reading 3 recorded placements', () => {
    expect(ACTION_GROUPS['settings.changed']).toBe('projects')
    expect(ACTION_GROUPS['error.reported']).toBe('sync')
  })

  it("a group selection sends exactly that group's members", () => {
    // The sync group's members, hardcoded here as the ruling's
    // oracle — not read back through actionsOfGroup. The seven
    // include D-302 reading 3's error.reported placement.
    expect(actionsOfGroup('sync')).toEqual([
      'sync.run_started',
      'sync.run_finished',
      'sync.run_aborted',
      'sync.run_cancelled',
      'sync.run_interrupted',
      'sync.project_result',
      'error.reported',
    ])
    expect(actionsOfGroup('backups')).toEqual(['backup.created'])
  })
})

describe('the label tables are complete and resolve in the real catalog', () => {
  it('every action has a plain label key present in the catalog', () => {
    for (const action of ACTIVITY_ACTIONS) {
      const key = ACTION_LABELS[action]
      expect(t(key), `${key} resolves to itself (missing from the catalog)`).not.toBe(key)
    }
  })

  it('every bulk label key is present in the catalog', () => {
    for (const key of Object.values(ACTION_BULK_LABELS)) {
      expect(t(key), `${key} resolves to itself (missing from the catalog)`).not.toBe(key)
    }
  })

  it("the T-249 exclusion label stays the mapper's own key", () => {
    // The mapper owns this label; the window's tables never shadow it.
    expect(ACTION_LABELS['exclusion.removed']).not.toBe(EXCLUSION_REMOVED_KEY)
    expect(t(EXCLUSION_REMOVED_KEY, { path: '/a' })).toBe('Exclusion removed: /a')
  })
})

describe('activityRowLabel — the mapper consumption (D-302 reading 4)', () => {
  it('a native exclusion row renders the T-249 label with its path', () => {
    const row = entry({
      action: 'exclusion.removed',
      entity_type: 'exclusion',
      entity_id: 'row-1',
      details: JSON.stringify({ path: '/old-prototype' }),
    })
    expect(activityRowLabel(row)).toEqual({
      key: EXCLUSION_REMOVED_KEY,
      params: { path: '/old-prototype' },
    })
  })

  it('a legacy T-078 exclusion row renders the SAME label', () => {
    const row = entry({ action: 'project.changed', details: JSON.stringify({ path: '/legacy' }) })
    expect(activityRowLabel(row)).toEqual({
      key: EXCLUSION_REMOVED_KEY,
      params: { path: '/legacy' },
    })
  })

  it('an exclusion row with unusable details degrades to the plain label', () => {
    // The mapper falls back to the raw action; the table's plain
    // label serves the degraded arm — never the parametrized one.
    const row = entry({ action: 'exclusion.removed', entity_type: 'exclusion', entity_id: 'r' })
    const label = activityRowLabel(row)
    expect(label).toEqual({ key: 'activity.action.exclusionRemovedPlain', params: {} })
    expect(t(label.key)).toBe('Exclusion removed')
  })

  it('a bulk assignment renders the LOG-001 count', () => {
    // assignments.rs writes Details::Bulk for single sets too; 12 is
    // the bulk story the card tells.
    const row = entry({
      action: 'assignment.changed',
      entity_type: 'assignment',
      entity_id: 'a-1',
      details: JSON.stringify({ changed: 12 }),
    })
    const label = activityRowLabel(row)
    expect(label).toEqual({ key: 'activity.action.assignmentsChanged', params: { count: 12 } })
    expect(t(label.key, label.params)).toBe('Assignments changed: 12')
  })

  it('a details-less assignment row degrades to the plain singular', () => {
    expect(activityRowLabel(entry({ action: 'assignment.changed' }))).toEqual({
      key: 'activity.action.assignmentChanged',
      params: {},
    })
  })

  it('a reorder renders the project.changed bulk form', () => {
    // projects_reorder: Details::Bulk, no entity (the real shape).
    const row = entry({ action: 'project.changed', details: JSON.stringify({ changed: 5 }) })
    expect(activityRowLabel(row)).toEqual({
      key: 'activity.action.projectsReordered',
      params: { count: 5 },
    })
  })

  it('an entity-attributed project.changed keeps its plain display', () => {
    // project_update/project_relink: entity + no details (the real
    // shape; a genuine project change is never renamed).
    const row = entry({
      action: 'project.changed',
      entity_type: 'project',
      entity_id: 'p-1',
    })
    expect(activityRowLabel(row)).toEqual({ key: 'activity.action.projectChanged', params: {} })
  })

  it('the move forms render their counted labels', () => {
    const instructionMove = entry({
      action: 'instruction.changed',
      entity_type: 'instruction',
      entity_id: 'i-1',
      details: JSON.stringify({ changed: 3 }),
    })
    expect(activityRowLabel(instructionMove)).toEqual({
      key: 'activity.action.instructionsMoved',
      params: { count: 3 },
    })
    const headingMove = entry({
      action: 'heading.changed',
      entity_type: 'heading',
      entity_id: 'h-1',
      details: JSON.stringify({ changed: 7 }),
    })
    expect(activityRowLabel(headingMove)).toEqual({
      key: 'activity.action.headingMoved',
      params: { count: 7 },
    })
  })

  it("a settings row renders the entity's dotted key (D-051's carrier)", () => {
    const row = entry({
      action: 'settings.changed',
      entity_type: 'setting',
      entity_id: 'sync.skip_identical',
    })
    const label = activityRowLabel(row)
    expect(label).toEqual({
      key: 'activity.action.settingChanged',
      params: { key: 'sync.skip_identical' },
    })
    expect(t(label.key, label.params)).toBe('Setting changed: sync.skip_identical')
  })

  it('a settings row without its entity renders the empty key, not a lie', () => {
    // Degraded arm (no current producer): the params stay complete so
    // the interpolation renders deterministically.
    expect(activityRowLabel(entry({ action: 'settings.changed' }))).toEqual({
      key: 'activity.action.settingChanged',
      params: { key: '' },
    })
  })

  it('an action outside the vocabulary degrades to the raw string', () => {
    const row = entry({ action: 'future.thing' as ActivityEntry_Serialize['action'] })
    const label = activityRowLabel(row)
    expect(label).toEqual({ key: UNKNOWN_ACTION_KEY, params: { action: 'future.thing' } })
    expect(t(label.key, label.params)).toBe('future.thing')
  })
})

describe('parseDetails — extraction over the three canonical shapes', () => {
  it('lifts the File shape', () => {
    expect(parseDetails(JSON.stringify({ path: '/a/b' }))).toEqual({
      changed: null,
      path: '/a/b',
      code: null,
    })
  })

  it("lifts the Failure shape's code and its optional path", () => {
    const full = JSON.stringify({ code: 'E_FILE_LOCKED', path: '/a/b', os_code: 11 })
    expect(parseDetails(full)).toEqual({ changed: null, path: '/a/b', code: 'E_FILE_LOCKED' })
    expect(parseDetails(JSON.stringify({ code: 'E_MARKERS_INVALID' }))).toEqual({
      changed: null,
      path: null,
      code: 'E_MARKERS_INVALID',
    })
  })

  it("lifts the Bulk shape's count", () => {
    expect(parseDetails(JSON.stringify({ changed: 3 }))).toEqual({
      changed: 3,
      path: null,
      code: null,
    })
  })

  it('rejects unusable cells field by field, never throws', () => {
    const bad = JSON.stringify({
      changed: 'three',
      path: '',
      code: 'not-a-code',
    })
    expect(parseDetails(bad)).toEqual({ changed: null, path: null, code: null })
    expect(parseDetails('not json')).toEqual({ changed: null, path: null, code: null })
    expect(parseDetails(JSON.stringify(['a']))).toEqual({ changed: null, path: null, code: null })
    expect(parseDetails(JSON.stringify(null))).toEqual({ changed: null, path: null, code: null })
    expect(parseDetails(null)).toEqual({ changed: null, path: null, code: null })
    expect(parseDetails(undefined)).toEqual({ changed: null, path: null, code: null })
  })

  it('a fractional count is no count (a u64 column never serves one)', () => {
    expect(parseDetails(JSON.stringify({ changed: 2.5 })).changed).toBeNull()
  })
})
