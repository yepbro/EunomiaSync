// The row-selection bulk derivation — the pure battery (T-183, D-347
// reading 5). The falsifiable oracles over buildRowBulkPlan, the
// column-bulk.ts twin: the pair classification mirrors the backend's
// bulk arms (assign takes `none` only; `main`/`variant` pairs are the
// already-assigned projection; a CUSTOM cell — replace AND extend —
// enters NEITHER, MAIN-007's own acceptance sentence); the unavailable
// column's pairs enter neither the count nor the send (§11.2 row 8
// through the deriveCellState probe — the grid's navigableColumns
// composition, D-329 reading 3); the send's ids ride the store's
// document order (the Set is orderless); the warning's projects are
// deduped in the payload order. The flow's component battery
// (useBulkAssignFlow.spec.ts) pins these same laws over the REAL mock
// IPC; this file pins the module's total table directly.
import { describe, expect, it } from 'vitest'
import { buildRowBulkPlan, type RowBulkProject } from './row-bulk'
import type { AssignmentCell } from '../../stores/library/types'
import type { ProjectStatus } from '../../stores/projects/types'

/** The table's row discriminants — `extend` is the AssignmentCell's
 *  `custom` state carrying the extend mode (the served union's shape). */
type CellFixture = 'none' | 'main' | 'variant' | 'custom' | 'extend'

const cell = (state: CellFixture): AssignmentCell => {
  switch (state) {
    case 'none':
      return { state: 'none' }
    case 'main':
      return { state: 'main', variantId: 'v-main', isEmpty: false }
    case 'variant':
      return { state: 'variant', variantId: 'v-alt', isEmpty: false }
    case 'custom':
      return { state: 'custom', mode: 'replace' }
    case 'extend':
      return { state: 'custom', mode: 'extend', baseVariantId: 'v-base', baseIsEmpty: false }
    default:
      throw new Error(`the table names no ${String(state)} fixture`)
  }
}

const project = (id: string, status: ProjectStatus = 'ok'): RowBulkProject => ({ id, status })

/** One-plan driver: the ids in the given (scrambled) order, the store's
 *  document order fixed as r1 < r2 < r3, cells addressed by a map. */
const plan = (
  selectedIds: readonly string[],
  checkedProjects: readonly RowBulkProject[],
  cells: Readonly<Record<string, AssignmentCell>>,
  variantId: string | null = null,
) =>
  buildRowBulkPlan({
    selectedIds,
    documentOrderIds: ['r1', 'r2', 'r3'],
    checkedProjects,
    variantId,
    variantName: variantId === null ? '' : 'Variant 1',
    cellOf: (instructionId, projectId) =>
      cells[`${instructionId}@${projectId}`] ?? { state: 'none' },
  })

describe('buildRowBulkPlan — the pair classification (MAIN-007, the backend mirror)', () => {
  it('a none cell is affected — the assign arm writes it', () => {
    const result = plan(['r1'], [project('p1')], { 'r1@p1': cell('none') })
    expect(result.affectedCount).toBe(1)
    expect(result.alreadyProjectIds).toEqual([])
  })

  it('a main cell and a variant cell are never affected — they are the already-assigned projection', () => {
    const main = plan(['r1'], [project('p1')], { 'r1@p1': cell('main') })
    expect(main.affectedCount).toBe(0)
    expect(main.alreadyProjectIds).toEqual(['p1'])
    const variant = plan(['r1'], [project('p1')], { 'r1@p1': cell('variant') })
    expect(variant.affectedCount).toBe(0)
    expect(variant.alreadyProjectIds).toEqual(['p1'])
  })

  it('a REPLACE custom cell enters neither arm (MAIN-007)', () => {
    const result = plan(['r1'], [project('p1')], { 'r1@p1': cell('custom') })
    expect(result.affectedCount).toBe(0)
    expect(result.alreadyProjectIds).toEqual([])
  })

  it('an EXTEND custom cell enters neither arm (MAIN-007 — the same cell family)', () => {
    const result = plan(['r1'], [project('p1')], { 'r1@p1': cell('extend') })
    expect(result.affectedCount).toBe(0)
    expect(result.alreadyProjectIds).toEqual([])
  })

  it('an absent cell is the sparse-table none — affected like any unassigned pair', () => {
    const result = plan(['r1'], [project('p1')], {})
    expect(result.affectedCount).toBe(1)
    expect(result.alreadyProjectIds).toEqual([])
  })

  it('a project warned for a variant-backed pair can still carry none pairs — both facts in one plan', () => {
    const result = plan(['r1', 'r2'], [project('p1')], {
      'r1@p1': cell('variant'),
      'r2@p1': cell('none'),
    })
    expect(result.affectedCount).toBe(1)
    expect(result.alreadyProjectIds).toEqual(['p1'])
  })

  it('the warning names a project once — deduped per project, payload order (reading 8)', () => {
    const result = plan(['r1', 'r2'], [project('p1'), project('p2'), project('p3')], {
      'r1@p3': cell('main'),
      'r2@p3': cell('variant'),
      'r1@p1': cell('variant'),
    })
    expect(result.alreadyProjectIds).toEqual(['p1', 'p3'])
    expect(result.alreadyProjectIds).toHaveLength(2)
  })

  it('an empty selection or an empty check answers the honest empty plan (total over inputs)', () => {
    const noRows = plan([], [project('p1')], {})
    expect(noRows.instructionIds).toEqual([])
    expect(noRows.affectedCount).toBe(0)
    expect(noRows.alreadyProjectIds).toEqual([])
    // The checked project still rides the send (the selection is
    // empty — the backend classifies zero pairs for it).
    expect(noRows.projectIds).toEqual(['p1'])
    const noProjects = plan(['r1'], [], {})
    expect(noProjects.projectIds).toEqual([])
    expect(noProjects.affectedCount).toBe(0)
  })
})

describe('buildRowBulkPlan — the send shape (D-347 reading 6)', () => {
  it('the send carries the WHOLE selection, normalized to the store document order', () => {
    const result = plan(['r3', 'r1', 'r2'], [project('p1')], {})
    expect(result.instructionIds).toEqual(['r1', 'r2', 'r3'])
    expect(result.projectIds).toEqual(['p1'])
  })

  it('a selected token outside the document order contributes nothing (total, not trusting the guard)', () => {
    const result = plan(['r2', 'gone'], [project('p1')], {})
    expect(result.instructionIds).toEqual(['r2'])
  })

  it('the checked projects ride in the payload order', () => {
    const result = plan(['r1'], [project('p3'), project('p1'), project('p2')], {})
    expect(result.projectIds).toEqual(['p3', 'p1', 'p2'])
  })

  it('the variant rides the plan verbatim — the wire shape the flow composes', () => {
    const main = plan(['r1'], [project('p1')], {}, null)
    expect(main.variantId).toBeNull()
    const picked = plan(['r1'], [project('p1')], {}, 'v-alt')
    expect(picked.variantId).toBe('v-alt')
    expect(picked.variantName).toBe('Variant 1')
  })
})

describe('buildRowBulkPlan — the unavailable law (§11.2 row 8, the probe composition)', () => {
  it('an unavailable project is excluded from BOTH the count and the send', () => {
    const result = plan(['r1'], [project('p1', 'unavailable'), project('p2', 'ok')], {
      'r1@p1': cell('none'),
      'r1@p2': cell('main'),
    })
    // The unavailable none-pair never counts (the row-8 law); the
    // available main-pair rides as already-assigned.
    expect(result.affectedCount).toBe(0)
    expect(result.projectIds).toEqual(['p2'])
    expect(result.alreadyProjectIds).toEqual(['p2'])
  })

  it('an unavailable project with variant-backed pairs is not warned either', () => {
    const result = plan(['r1'], [project('p1', 'unavailable')], { 'r1@p1': cell('main') })
    expect(result.alreadyProjectIds).toEqual([])
    expect(result.projectIds).toEqual([])
  })

  it('the other statuses stay available — the row-8 law names unavailable alone', () => {
    const statuses: ProjectStatus[] = ['ok', 'dirty', 'external', 'deleted']
    for (const status of statuses) {
      const result = plan(['r1'], [project('p1', status)], {})
      expect(result.projectIds).toEqual(['p1'])
      expect(result.affectedCount).toBe(1)
    }
  })
})
