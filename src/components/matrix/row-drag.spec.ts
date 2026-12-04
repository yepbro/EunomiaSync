// The library rows' drag-and-drop battery (T-198, LIB-003/004,
// LIB-032/034, MAIN-018/019, ALG-060/062, D-398): the card's AC — a
// correct `items_move` target per drop, an invalid target refused
// before the call, the whole-branch level auto-shift verified after a
// drop on a heading and on the header (the store battery in
// store.spec.ts drives that AC through the REAL mock's `items_move`),
// and the out-of-2–6 refusal shown.
//
// Five surfaces, each pinned against its spec literal:
//   1. THE PLAN (row-drag.ts planRowMove): the four LIB-032 outcomes
//      as the exact `MoveTarget` literals (bindings.ts — the REAL
//      wire contract, T-330/D-191), the ALG-060 self-range block, the
//      not-an-outcome pairs (a section on a row, an instruction on
//      the header, a seed-world row), and the ALG-062 pre-send
//      bounds — the refusal arms REACHABLE through the planner's own
//      law (the D-385 lesson: no fixture a closure law cannot
//      produce).
//   2. THE DISPATCH (dispatchRowDrop): the plan's kind split into
//      `row.move`/`heading.move` with the exact arguments, the
//      `level-bounds` refusal showing the composed envelope (the
//      exact wire shape — the settings store's EMPTY_CHANGES_ERROR
//      precedent), a wire refusal shown VERBATIM, the silent arms
//      sending nothing, and the served-drop-without-provider
//      loudness.
//   3. THE RESOLUTION (resolveDropSite): the header checked before
//      the row walk (the header row is itself a role="row"), the
//      body-scoped row resolution, the null cancel — over a
//      fabricated DOM with a stubbed `document.elementFromPoint`
//      (happy-dom has no layout; the stub is the seam the factory
//      injects).
//   4. THE FACTORY (createRowDrag): the sortablejs options pin
//      (`sort: false` — the virtualization posture, D-398 reading 2;
//      the handle/filter pair; the drag classes), the end-event drive
//      through a mocked sortablejs (happy-dom cannot drive a real
//      drag — the D-319/D-393 flake class stays out by construction),
//      the id gate on the dragged row, the touch coordinates, and the
//      teardown.
//   5. THE GRID WIRING: a served drop lands on the spied actions
//      pair with the exact arguments (the AC's `items_move` pin at
//      the actions boundary; the wire boundary is the store spec's),
//      the refusal alert renders, the self-drop stays silent, the
//      `row-draggable` class rides exactly the served rows (the seed
//      world renders zero draggable items — the D-334 posture), and
//      the unmount tears the instance down.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import MatrixGrid from './MatrixGrid.vue'
import { i18n } from '../../i18n'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import {
  planRowMove,
  dispatchRowDrop,
  resolveDropSite,
  createRowDrag,
  levelBoundsRefusal,
  ROW_DRAG_HANDLE,
} from './row-drag'
import type { RowDropSite, RowMoveActions } from './row-drag'
import type { AppErrorWire } from '../../ipc'
import type { SortableEvent } from 'sortablejs'

// The sortablejs stub (the factory's only import): the constructed
// (el, options) pairs are captured for the options pin, the onEnd
// drive and the teardown count. happy-dom cannot drive a real drag —
// and must not: the D-319/D-393 flake class stays out by
// construction, and the end-event contract is sortable's own
// (`evt.item = dragEl`, `evt.originalEvent` — sortable.esm.js lines
// 795/801/858, verified in the installed sources, D-398 reading 1).
const sortableState = vi.hoisted(() => ({
  constructed: [] as Array<{ el: HTMLElement; options: Record<string, unknown> }>,
  destroyed: 0,
}))

vi.mock('sortablejs', () => ({
  default: class SortableStub {
    constructor(el: HTMLElement, options: Record<string, unknown>) {
      sortableState.constructed.push({ el, options })
    }
    destroy(): void {
      sortableState.destroyed += 1
    }
  },
}))

// ---------------------------------------------------------------------------
// Fixtures — the ALG-060 branch law is the fixture generator's law: a
// branch starts at its heading and runs to the next same-or-shallower
// heading, so the lists below are exactly the lists the planner can
// ever see.
// ---------------------------------------------------------------------------

const hRow = (id: string, name: string, depth: number): LibraryRow =>
  // The tree shapes carry the FULL domain depth (0–4); the seed's
  // `LibraryRow` union caps its declared depth at the demo's two
  // levels — the grid's own prop lie (tree.ts's scope note). The
  // assertion is the MatrixTreeRows.spec pattern (`as unknown as
  // LibraryRow`): the served world's rows are the tree facts, the
  // grid's prop type just declares fewer.
  ({ kind: 'heading', id, name, depth }) as unknown as LibraryRow

const iRow = (id: string, name: string, depth: number): LibraryRow =>
  ({
    kind: 'instruction',
    id,
    name,
    depth,
    text: null,
    hidden: false,
    variants: [],
  }) as unknown as LibraryRow

/** The main planner world: A(0) ⊃ a(1); B(1) ⊃ b(2); C(2) ⊃ c(3) —
 *  all inside A's branch —; D(0) ⊃ d(1) closes it. */
const WORLD: readonly LibraryRow[] = [
  hRow('h-a', 'Alpha', 0),
  iRow('i-a', 'Alpha rule', 1),
  hRow('h-b', 'Beta', 1),
  iRow('i-b', 'Beta rule', 2),
  hRow('h-c', 'Gamma', 2),
  iRow('i-c', 'Gamma rule', 3),
  hRow('h-d', 'Delta', 0),
  iRow('i-d', 'Delta rule', 1),
]

const onRow = (row: LibraryRow): RowDropSite => ({ kind: 'row', row })
const onHeader: RowDropSite = { kind: 'library-header' }

/** A fresh actions pair with independent spies (every test states its
 *  own mocks — the §5.7 posture). */
const moveActions = (): {
  actions: RowMoveActions
  rowMove: ReturnType<typeof vi.fn>
  headingMove: ReturnType<typeof vi.fn>
} => {
  const rowMove = vi.fn().mockResolvedValue({ ok: true })
  const headingMove = vi.fn().mockResolvedValue({ ok: true })
  return {
    actions: { row: { move: rowMove }, heading: { move: headingMove } },
    rowMove,
    headingMove,
  }
}

// ---------------------------------------------------------------------------
// Mounting (the house discipline: every wrapper unmounted in
// afterEach — a failed assertion must not leak mounted components).
// ---------------------------------------------------------------------------

const mounted: VueWrapper[] = []

const project = (name: string): Project => ({
  name,
  label: 'EUNOMI',
  color: '#2563eb',
  description: '',
  path: `/srv/${name}`,
  origin: 'manual',
  scheme: 'A',
  baseFile: 'AGENTS.md',
  extraLocal: false,
  extraLocalPos: 'end',
  extraProject: false,
  extraProjectPos: 'end',
  syncedAt: '19 Nov 2026, 09:14 (UTC+3)',
  runs: 3,
  status: 'ok',
})

/** A "not assigned" cell for every instruction × project pair (the
 *  row components read the matrix directly — the MatrixGrid.spec
 *  pattern). */
const assignmentsFor = (
  rows: readonly LibraryRow[],
  projects: readonly Project[],
): AssignmentMatrix => {
  const matrix: Record<string, Record<string, Assignment>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    matrix[row.name] = {}
    for (const projectRow of projects) {
      matrix[row.name][projectRow.name] = { state: 'none', dirty: false }
    }
  }
  return matrix
}

/** Mounts the grid over the given rows with spied actions, sized so
 *  the virtualizers render (the MatrixGrid.spec viewport pattern).
 *  Returns the wrapper, the spies, the stub sortable's options (the
 *  onStart/onEnd drive) and the ui owner (the collapse-walk tests). */
const mountDragGrid = async (rows: readonly LibraryRow[]) => {
  const actions = createMatrixActions()
  const rowMove = vi.spyOn(actions.row, 'move').mockResolvedValue({ ok: true })
  const headingMove = vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
  const projects = [project('p0')]
  const owner = useMatrixUi()
  const wrapper = mount(MatrixGrid, {
    global: { plugins: [i18n], provide: { [matrixUiKey]: owner, [matrixActionsKey]: actions } },
    props: { projects, rows, assignments: assignmentsFor(rows, projects) },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  const scroller = wrapper.get('[role="grid"]').element as HTMLElement
  Object.defineProperty(scroller, 'clientWidth', { value: 1200, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true })
  await nextTick()
  await nextTick()
  const sortable = sortableState.constructed[sortableState.constructed.length - 1]
  if (sortable === undefined) throw new Error('the grid mounted no sortable instance')
  const options = sortable.options as Record<string, unknown>
  return {
    wrapper,
    rowMove,
    headingMove,
    options,
    onEnd: options.onEnd as (event: SortableEvent) => void,
    owner,
    bodyRows: () =>
      wrapper.findAll('.grid-body [role="row"]').map((row) => row.element as HTMLElement),
  }
}

/** The fabricated DOM for the resolution and factory batteries (the
 *  real tree the resolver walks; happy-dom renders it with no
 *  layout, which is why the hit-test itself is always stubbed). */
const fabricateGrid = (): { bodyRows: HTMLElement[] } => {
  document.body.innerHTML = `
    <div class="matrix-grid">
      <div class="grid-head">
        <div role="row" class="grid-headrow">
          <div id="instruction-header"><button type="button">+</button></div>
        </div>
      </div>
      <div class="grid-body">
        <div role="row" aria-rowindex="2"><div class="c-name">A</div></div>
        <div role="row" aria-rowindex="3"><div class="c-name">B</div></div>
      </div>
    </div>`
  const bodyRows = [...document.querySelectorAll<HTMLElement>('.grid-body [role="row"]')]
  return { bodyRows }
}

const stubHitTest = (hit: Element | null): ReturnType<typeof vi.fn> => {
  const hitTest = vi.fn(() => hit)
  Object.defineProperty(document, 'elementFromPoint', { value: hitTest, configurable: true })
  return hitTest
}

beforeEach(() => {
  sortableState.constructed.length = 0
  sortableState.destroyed = 0
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  // The stubbed hit-test must not leak into later tests: remove the
  // own property (a prototype member, if happy-dom serves one,
  // resurfaces; the stub was always an own configurable one).
  Reflect.deleteProperty(document, 'elementFromPoint')
})

// ---------------------------------------------------------------------------
// 1. THE PLAN.
// ---------------------------------------------------------------------------

describe('planRowMove: the four LIB-032 outcomes as the exact MoveTarget literals', () => {
  it('an instruction dropped on an instruction row goes right after it (after_item)', () => {
    expect(planRowMove(WORLD, 'i-a', onRow(WORLD[3]!))).toEqual({
      ok: true,
      kind: 'instruction',
      target: { mode: 'after_item', id: 'i-b' },
    })
  })

  it('an instruction dropped on a heading goes to that section (into_heading)', () => {
    expect(planRowMove(WORLD, 'i-a', onRow(WORLD[2]!))).toEqual({
      ok: true,
      kind: 'instruction',
      target: { mode: 'into_heading', id: 'h-b' },
    })
  })

  it('a section dropped on a heading becomes its last child (into_heading)', () => {
    expect(planRowMove(WORLD, 'h-d', onRow(WORLD[2]!))).toEqual({
      ok: true,
      kind: 'heading',
      target: { mode: 'into_heading', id: 'h-b' },
    })
  })

  it('a section dropped on the library column header becomes the first root (root)', () => {
    expect(planRowMove(WORLD, 'h-a', onHeader)).toEqual({
      ok: true,
      kind: 'heading',
      target: { mode: 'root' },
    })
  })
})

describe('planRowMove: the pre-send blocks (the AC — an invalid target never reaches the call)', () => {
  it('an instruction dropped on itself is blocked — the wire no-op never takes the round trip', () => {
    expect(planRowMove(WORLD, 'i-a', onRow(WORLD[1]!))).toEqual({
      ok: false,
      reason: 'self-drop',
    })
  })

  it('a section dropped on its own root is blocked (ALG-060)', () => {
    expect(planRowMove(WORLD, 'h-a', onRow(WORLD[0]!))).toEqual({
      ok: false,
      reason: 'self-drop',
    })
  })

  it('a section dropped inside its own branch — a nested descendant — is blocked (ALG-060)', () => {
    // C(2) sits inside A's branch (A closes at D(0)).
    expect(planRowMove(WORLD, 'h-a', onRow(WORLD[4]!))).toEqual({
      ok: false,
      reason: 'self-drop',
    })
  })

  it('a section dropped on a FOLLOWER heading outside its branch is legal', () => {
    // D(0) closes A's branch — the target is outside it.
    expect(planRowMove(WORLD, 'h-a', onRow(WORLD[6]!))).toMatchObject({
      ok: true,
      target: { mode: 'into_heading', id: 'h-d' },
    })
  })

  it('a section dropped on an instruction row is not an outcome — invalid', () => {
    expect(planRowMove(WORLD, 'h-a', onRow(WORLD[7]!))).toEqual({
      ok: false,
      reason: 'invalid-target',
    })
  })

  it('an instruction dropped on the library column header is not an outcome — invalid', () => {
    expect(planRowMove(WORLD, 'i-a', onHeader)).toEqual({
      ok: false,
      reason: 'invalid-target',
    })
  })

  it('a dragged id no list row holds is a stale drag — invalid', () => {
    expect(planRowMove(WORLD, 'h-gone', onRow(WORLD[2]!))).toEqual({
      ok: false,
      reason: 'invalid-target',
    })
  })

  it('a seed-world site row (no served id) cannot name a target — invalid', () => {
    const seedHeading: LibraryRow = { kind: 'heading', name: 'Seed', depth: 0 }
    expect(planRowMove(WORLD, 'h-d', onRow(seedHeading))).toEqual({
      ok: false,
      reason: 'invalid-target',
    })
  })
})

describe('planRowMove: the ALG-062 whole-branch bounds are the pre-send seat', () => {
  /** The target heading comes FIRST (outside the branch — a heading
   *  before the dragged root is a follower), so the whole deep drop is
   *  reachable: R(0)=level 2 ⊃ leaf(4)=level 6, the target at depth 3
   *  puts the branch root at level 6 and the same +4 delta takes the
   *  leaf to level 8. */
  const DEEP: readonly LibraryRow[] = [
    hRow('h-target', 'Target', 3),
    iRow('i-t', 'Target rule', 4),
    hRow('h-root', 'Root', 0),
    iRow('i-r', 'Root rule', 1),
    hRow('h-leaf', 'Leaf', 4),
    iRow('i-l', 'Leaf rule', 5),
  ]

  it('a drop that would push a level-6 descendant past 6 is refused (level-bounds)', () => {
    expect(planRowMove(DEEP, 'h-root', onRow(DEEP[0]!))).toEqual({
      ok: false,
      reason: 'level-bounds',
    })
  })

  it('the sibling-closure arm: a branch at the ceiling dropped on a same-depth follower is refused too', () => {
    // R(0) ⊃ leaf(4); the sibling root closes the branch (outside it),
    // but the +1 delta still takes the leaf to level 7.
    const SIBLING: readonly LibraryRow[] = [
      hRow('h-root', 'Root', 0),
      iRow('i-r', 'Root rule', 1),
      hRow('h-leaf', 'Leaf', 4),
      iRow('i-l', 'Leaf rule', 5),
      hRow('h-sib', 'Sibling', 0),
    ]
    expect(planRowMove(SIBLING, 'h-root', onRow(SIBLING[4]!))).toEqual({
      ok: false,
      reason: 'level-bounds',
    })
  })

  it('a shallower drop stays legal when the whole branch fits', () => {
    // T(2)=level 4; M(1)=level 3 ⊃ leaf(2)=level 4: the +2 delta
    // lands M at level 5 and the leaf at level 6 — the exact ceiling,
    // still inside 2–6.
    const LEGAL: readonly LibraryRow[] = [
      hRow('h-t', 'Target', 2),
      hRow('h-m', 'Mid', 1),
      iRow('i-m', 'Mid rule', 2),
      hRow('h-mleaf', 'Mid leaf', 2),
    ]
    expect(planRowMove(LEGAL, 'h-m', onRow(LEGAL[0]!))).toEqual({
      ok: true,
      kind: 'heading',
      target: { mode: 'into_heading', id: 'h-t' },
    })
  })

  it('the header arm shifts to level 2 — legal for every bounded branch', () => {
    // The nested root (depth 1) ⊃ leaf(4): the −1 delta keeps the
    // leaf at depth 3. Computed from the data, never assumed.
    const NESTED: readonly LibraryRow[] = [
      hRow('h-top', 'Top', 0),
      hRow('h-root', 'Root', 1),
      hRow('h-leaf', 'Leaf', 4),
    ]
    expect(planRowMove(NESTED, 'h-root', onHeader)).toEqual({
      ok: true,
      kind: 'heading',
      target: { mode: 'root' },
    })
  })
})

describe('levelBoundsRefusal: the composed envelope (the dedicated key, D-440; the wire envelope adds the numeric params)', () => {
  it('E_VALIDATION / errors.heading_level_bounds / field heading_level, class-level params only', () => {
    expect(levelBoundsRefusal()).toEqual({
      code: 'E_VALIDATION',
      message_key: 'errors.heading_level_bounds',
      params: {
        field: 'heading_level',
        reason: 'the whole branch was refused because a heading would leave 2 to 6',
      },
      details: null,
    })
  })
})

// ---------------------------------------------------------------------------
// 2. THE DISPATCH.
// ---------------------------------------------------------------------------

describe('dispatchRowDrop: the kind split, the shown refusal, the silent arms', () => {
  it('an instruction outcome sends row.move with the exact id and target', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const refusal = vi.fn()
    await dispatchRowDrop(WORLD, actions, refusal, 'i-a', onRow(WORLD[3]!))
    expect(rowMove).toHaveBeenCalledTimes(1)
    expect(rowMove).toHaveBeenCalledWith('i-a', { mode: 'after_item', id: 'i-b' })
    expect(headingMove).not.toHaveBeenCalled()
    expect(refusal).not.toHaveBeenCalled()
  })

  it('a heading outcome sends heading.move — the header arm rides the same pair', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const refusal = vi.fn()
    await dispatchRowDrop(WORLD, actions, refusal, 'h-d', onHeader)
    expect(headingMove).toHaveBeenCalledTimes(1)
    expect(headingMove).toHaveBeenCalledWith('h-d', { mode: 'root' })
    expect(rowMove).not.toHaveBeenCalled()
    expect(refusal).not.toHaveBeenCalled()
  })

  it('a level-bounds refusal shows the composed envelope and sends nothing (the AC)', async () => {
    // The target heading comes FIRST (outside the branch): R(0)=level
    // 2 ⊃ leaf(4)=level 6, the +4 delta takes the leaf to level 8.
    const DEEP: readonly LibraryRow[] = [
      hRow('h-target', 'Target', 3),
      iRow('i-t', 'Target rule', 4),
      hRow('h-root', 'Root', 0),
      iRow('i-r', 'Root rule', 1),
      hRow('h-leaf', 'Leaf', 4),
      iRow('i-l', 'Leaf rule', 5),
    ]
    const { actions, rowMove, headingMove } = moveActions()
    const refusal = vi.fn()
    await dispatchRowDrop(DEEP, actions, refusal, 'h-root', onRow(DEEP[0]!))
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    expect(refusal).toHaveBeenCalledTimes(1)
    expect(refusal).toHaveBeenCalledWith(levelBoundsRefusal())
  })

  it('a wire refusal is shown VERBATIM — the envelope the store answered', async () => {
    const envelope: AppErrorWire = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', reason: 'no library row has this id' },
      details: null,
    }
    const rowMove = vi.fn().mockResolvedValue({ ok: false, error: envelope })
    const actions: RowMoveActions = {
      row: { move: rowMove },
      heading: { move: vi.fn().mockResolvedValue({ ok: true }) },
    }
    const refusal = vi.fn()
    await dispatchRowDrop(WORLD, actions, refusal, 'i-a', onRow(WORLD[3]!))
    expect(refusal).toHaveBeenCalledTimes(1)
    expect(refusal).toHaveBeenCalledWith(envelope)
  })

  it('a non-envelope rejection (error null) is a wiring bug — it folds nothing, shows nothing', async () => {
    const rowMove = vi.fn().mockResolvedValue({ ok: false, error: null })
    const actions: RowMoveActions = {
      row: { move: rowMove },
      heading: { move: vi.fn().mockResolvedValue({ ok: true }) },
    }
    const refusal = vi.fn()
    await dispatchRowDrop(WORLD, actions, refusal, 'i-a', onRow(WORLD[3]!))
    expect(refusal).not.toHaveBeenCalled()
  })

  it('the silent arms — self-drop and invalid-target — never send and never show', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const refusal = vi.fn()
    await dispatchRowDrop(WORLD, actions, refusal, 'h-a', onRow(WORLD[4]!)) // self-range
    await dispatchRowDrop(WORLD, actions, refusal, 'h-a', onRow(WORLD[7]!)) // section on a row
    await dispatchRowDrop(WORLD, actions, refusal, 'i-a', onHeader) // instruction on the header
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    expect(refusal).not.toHaveBeenCalled()
  })

  it('a served drop outside the actions provider is the loud wiring bug', async () => {
    const refusal = vi.fn()
    await expect(
      dispatchRowDrop(WORLD, undefined, refusal, 'i-a', onRow(WORLD[3]!)),
    ).rejects.toThrow(/actions provider/)
    expect(refusal).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 3. THE RESOLUTION.
// ---------------------------------------------------------------------------

describe('resolveDropSite: the header first, the body-scoped row walk, the null cancel', () => {
  const ROW_SITE_ROWS: readonly LibraryRow[] = [
    hRow('h-a', 'Alpha', 0),
    iRow('i-a', 'Alpha rule', 1),
  ]

  const host = {
    rowAt: (element: Element): LibraryRow | undefined => {
      const rowEl = element.closest('.grid-body [role="row"]')
      const index = rowEl === null ? null : rowEl.getAttribute('aria-rowindex')
      return index === null ? undefined : ROW_SITE_ROWS[Number(index) - 2]
    },
    isLibraryHeader: (element: Element): boolean => element.closest('#instruction-header') !== null,
  }

  it('a body row under the pointer resolves to the row site', () => {
    const { bodyRows } = fabricateGrid()
    const hitTest = stubHitTest(bodyRows[1]!.querySelector('.c-name')!)
    expect(resolveDropSite((x, y) => document.elementFromPoint(x, y), 10, 10, host)).toEqual({
      kind: 'row',
      row: ROW_SITE_ROWS[1],
    })
    expect(hitTest).toHaveBeenCalledWith(10, 10)
  })

  it('a descendant of the library header resolves to the header site — checked FIRST', () => {
    const fabric = fabricateGrid()
    // The header's "+" button sits inside #instruction-header — and
    // inside the HEAD row, which is itself a role="row": the header
    // arm must win before the row walk reads the head row.
    stubHitTest(
      fabric.bodyRows[0]!.parentElement!.parentElement!.querySelector(
        '#instruction-header button',
      )!,
    )
    expect(resolveDropSite((x, y) => document.elementFromPoint(x, y), 1, 2, host)).toEqual({
      kind: 'library-header',
    })
  })

  it('a hit on the HEAD row (a role="row" outside the body) cancels — not a body row', () => {
    const { bodyRows } = fabricateGrid()
    const headRow = bodyRows[0]!.parentElement!.parentElement!.querySelector('[role="row"]')!
    stubHitTest(headRow)
    expect(resolveDropSite((x, y) => document.elementFromPoint(x, y), 1, 2, host)).toBeNull()
  })

  it('a hit on nothing cancels the drop', () => {
    fabricateGrid()
    stubHitTest(null)
    expect(resolveDropSite((x, y) => document.elementFromPoint(x, y), 1, 2, host)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 4. THE FACTORY.
// ---------------------------------------------------------------------------

describe('createRowDrag: the sortablejs options pin, the end-event drive, the teardown', () => {
  const HOST_ROWS: readonly LibraryRow[] = [hRow('h-a', 'Alpha', 0), iRow('i-a', 'Alpha rule', 1)]

  const hostFor = (rows: readonly LibraryRow[]) => ({
    rowAt: (element: Element): LibraryRow | undefined => {
      const rowEl = element.closest('.grid-body [role="row"]')
      const index = rowEl === null ? null : rowEl.getAttribute('aria-rowindex')
      return index === null ? undefined : rows[Number(index) - 2]
    },
    isLibraryHeader: (element: Element): boolean => element.closest('#instruction-header') !== null,
  })

  it('the instance mounts on the container with the virtualization-posture options', () => {
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(HOST_ROWS), dispatch)
    expect(sortableState.constructed).toHaveLength(1)
    const { el, options } = sortableState.constructed[0]!
    expect(el).toBe(bodyRows[0]!.parentElement)
    expect(options.sort).toBe(false)
    expect(options.animation).toBe(0)
    expect(options.draggable).toBe('.row-draggable')
    // The handle names the row fragments' own `.c-name` cell through
    // the ONE contract constant (the round-1 P3-4) — the pin reads
    // the constant, not a copy of the literal.
    expect(options.handle).toBe(ROW_DRAG_HANDLE)
    expect(ROW_DRAG_HANDLE).toBe('.c-name')
    expect(options.filter).toBe('button, input, select, textarea')
    expect(options.preventOnFilter).toBe(false)
    expect(options.ghostClass).toBe('row-drag-ghost')
    expect(options.chosenClass).toBe('row-drag-chosen')
    expect(options.dragClass).toBe('row-dragging')
    expect(typeof options.onEnd).toBe('function')
  })

  it('destroy tears the instance down (the grid unmount path)', () => {
    const { bodyRows } = fabricateGrid()
    const drag = createRowDrag(
      bodyRows[0]!.parentElement as HTMLElement,
      hostFor(HOST_ROWS),
      vi.fn(),
    )
    expect(sortableState.destroyed).toBe(0)
    drag.destroy()
    expect(sortableState.destroyed).toBe(1)
  })

  it('an end event dispatches the dragged id with the resolved site (mouse coordinates)', () => {
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(HOST_ROWS), dispatch)
    const { options } = sortableState.constructed[0]!
    const hitTest = stubHitTest(bodyRows[1]!)
    ;(options.onEnd as (event: SortableEvent) => void)({
      item: bodyRows[0]!,
      from: bodyRows[0]!.parentElement as HTMLElement,
      to: bodyRows[0]!.parentElement as HTMLElement,
      oldIndex: 0,
      newIndex: 0,
      originalEvent: new MouseEvent('mouseup', { clientX: 12, clientY: 34 }),
    })
    expect(hitTest).toHaveBeenCalledWith(12, 34)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith('h-a', { kind: 'row', row: HOST_ROWS[1] })
  })

  it('a touch end event reads changedTouches[0] (the touchend position)', () => {
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(HOST_ROWS), dispatch)
    const { options } = sortableState.constructed[0]!
    const hitTest = stubHitTest(bodyRows[1]!)
    ;(options.onEnd as (event: SortableEvent) => void)({
      item: bodyRows[0]!,
      from: bodyRows[0]!.parentElement as HTMLElement,
      to: bodyRows[0]!.parentElement as HTMLElement,
      oldIndex: 0,
      newIndex: 0,
      originalEvent: {
        changedTouches: [{ clientX: 7, clientY: 8 }],
      } as unknown as TouchEvent,
    })
    expect(hitTest).toHaveBeenCalledWith(7, 8)
    expect(dispatch).toHaveBeenCalledWith('h-a', { kind: 'row', row: HOST_ROWS[1] })
  })

  it('a canceled drag dispatches nothing — the dragend class never lands the write (round-2 P2-1)', () => {
    // sortable routes the accepted `drop` AND the canceled `dragend`
    // into the same `_onDrop` and dispatches `end` with that native
    // event; on the Chromium-class runtimes a `dragend` carries the
    // last pointer position — an Escape over a valid row would resolve
    // a target from a canceled gesture.
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(HOST_ROWS), dispatch)
    const { options } = sortableState.constructed[0]!
    const hitTest = stubHitTest(bodyRows[1]!)
    const canceled = (type: string): void => {
      ;(options.onEnd as (event: SortableEvent) => void)({
        item: bodyRows[0]!,
        from: bodyRows[0]!.parentElement as HTMLElement,
        to: bodyRows[0]!.parentElement as HTMLElement,
        oldIndex: 0,
        newIndex: 0,
        originalEvent: new MouseEvent(type, { clientX: 12, clientY: 34 }),
      })
    }
    canceled('dragend')
    canceled('pointercancel')
    canceled('touchcancel')
    expect(hitTest).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
    // The accepted native drop — the SAME coordinates, the drop type —
    // still dispatches (the gate filters the cancel class alone).
    canceled('drop')
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith('h-a', { kind: 'row', row: HOST_ROWS[1] })
  })

  it('a drop outside every surface cancels — no dispatch', () => {
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(HOST_ROWS), dispatch)
    const { options } = sortableState.constructed[0]!
    stubHitTest(null)
    ;(options.onEnd as (event: SortableEvent) => void)({
      item: bodyRows[0]!,
      from: bodyRows[0]!.parentElement as HTMLElement,
      to: bodyRows[0]!.parentElement as HTMLElement,
      oldIndex: 0,
      newIndex: 0,
      originalEvent: new MouseEvent('mouseup', { clientX: 0, clientY: 0 }),
    })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('a dragged row without the served id dispatches nothing (the seed world)', () => {
    const { bodyRows } = fabricateGrid()
    const dispatch = vi.fn()
    const seedRows: readonly LibraryRow[] = [{ kind: 'heading', name: 'Seed', depth: 0 }]
    createRowDrag(bodyRows[0]!.parentElement as HTMLElement, hostFor(seedRows), dispatch)
    const { options } = sortableState.constructed[0]!
    stubHitTest(bodyRows[1]!)
    ;(options.onEnd as (event: SortableEvent) => void)({
      item: bodyRows[0]!,
      from: bodyRows[0]!.parentElement as HTMLElement,
      to: bodyRows[0]!.parentElement as HTMLElement,
      oldIndex: 0,
      newIndex: 0,
      originalEvent: new MouseEvent('mouseup', { clientX: 1, clientY: 1 }),
    })
    expect(dispatch).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 5. THE GRID WIRING (the AC: the items_move call, the shown refusal,
//    the silent self-drop, the drag gate, the teardown).
// ---------------------------------------------------------------------------

describe('the grid wires the drag (T-198)', () => {
  it('an instruction drop on a row sends row.move with the exact target (the actions boundary)', async () => {
    const { onEnd, rowMove, headingMove, bodyRows } = await mountDragGrid(WORLD)
    const hitTest = stubHitTest(bodyRows()[3]!) // i-b's row
    onEnd({
      item: bodyRows()[1]!, // i-a's row
      from: bodyRows()[1]!.parentElement as HTMLElement,
      to: bodyRows()[1]!.parentElement as HTMLElement,
      oldIndex: 1,
      newIndex: 1,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(hitTest).toHaveBeenCalled()
    expect(rowMove).toHaveBeenCalledTimes(1)
    expect(rowMove).toHaveBeenCalledWith('i-a', { mode: 'after_item', id: 'i-b' })
    expect(headingMove).not.toHaveBeenCalled()
    expect(mounted[0]!.find('.app-error').exists()).toBe(false)
  })

  it('a section drop on the library column header sends heading.move root', async () => {
    const { wrapper, onEnd, headingMove, rowMove, bodyRows } = await mountDragGrid(WORLD)
    stubHitTest(wrapper.get('#instruction-header').element)
    onEnd({
      item: bodyRows()[6]!, // h-d's row
      from: bodyRows()[6]!.parentElement as HTMLElement,
      to: bodyRows()[6]!.parentElement as HTMLElement,
      oldIndex: 6,
      newIndex: 6,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(headingMove).toHaveBeenCalledTimes(1)
    expect(headingMove).toHaveBeenCalledWith('h-d', { mode: 'root' })
    expect(rowMove).not.toHaveBeenCalled()
  })

  it('a section drop on a heading sends heading.move into_heading (the last-child arm)', async () => {
    const { onEnd, headingMove, rowMove, bodyRows } = await mountDragGrid(WORLD)
    stubHitTest(bodyRows()[2]!) // h-b's row
    onEnd({
      item: bodyRows()[6]!, // h-d's row
      from: bodyRows()[6]!.parentElement as HTMLElement,
      to: bodyRows()[6]!.parentElement as HTMLElement,
      oldIndex: 6,
      newIndex: 6,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(headingMove).toHaveBeenCalledTimes(1)
    expect(headingMove).toHaveBeenCalledWith('h-d', { mode: 'into_heading', id: 'h-b' })
    expect(rowMove).not.toHaveBeenCalled()
  })

  it('a drop whose ALG-062 alignment leaves 2–6 shows the refusal alert and sends nothing (the AC)', async () => {
    // The target heading comes FIRST (outside the branch): the +4
    // delta takes the level-6 leaf to level 8 — the pre-send refusal.
    const DEEP: readonly LibraryRow[] = [
      hRow('h-target', 'Target', 3),
      iRow('i-t', 'Target rule', 4),
      hRow('h-root', 'Root', 0),
      iRow('i-r', 'Root rule', 1),
      hRow('h-leaf', 'Leaf', 4),
      iRow('i-l', 'Leaf rule', 5),
    ]
    const { wrapper, onEnd, headingMove, rowMove, bodyRows } = await mountDragGrid(DEEP)
    stubHitTest(bodyRows()[0]!) // the target heading's row
    onEnd({
      item: bodyRows()[2]!, // the dragged branch's root row
      from: bodyRows()[2]!.parentElement as HTMLElement,
      to: bodyRows()[2]!.parentElement as HTMLElement,
      oldIndex: 2,
      newIndex: 2,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    // The house alert renders the code row and the message title —
    // the dedicated per-class copy through the composed envelope's
    // key (D-440), the params only inside the collapsed envelope.
    expect(alert.text()).toContain('E_VALIDATION')
    // The parity name span (D-492): the catalog line itself — the
    // ⚠ icon is presentational, never part of the name.
    expect(alert.get('.title .visually-hidden').text()).toBe(
      'The move was refused: a heading in the branch would leave heading levels 2 to 6.',
    )
  })

  it('a self-drop stays silent — no send, no alert (the snap-back is the feedback)', async () => {
    const { wrapper, onEnd, headingMove, rowMove, bodyRows } = await mountDragGrid(WORLD)
    stubHitTest(bodyRows()[4]!) // h-c — inside h-a's branch
    onEnd({
      item: bodyRows()[0]!, // h-a's row
      from: bodyRows()[0]!.parentElement as HTMLElement,
      to: bodyRows()[0]!.parentElement as HTMLElement,
      oldIndex: 0,
      newIndex: 0,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('the row-draggable class rides exactly the served rows (the seed world drags nothing)', async () => {
    const MIXED: readonly LibraryRow[] = [
      hRow('h-a', 'Alpha', 0),
      { kind: 'heading', name: 'Seed section', depth: 0 },
      iRow('i-a', 'Alpha rule', 1),
    ]
    const { wrapper } = await mountDragGrid(MIXED)
    const classes = wrapper.findAll('.grid-body [role="row"]').map((row) => row.classes())
    expect(classes[0]).toContain('row-draggable')
    expect(classes[1]).not.toContain('row-draggable')
    expect(classes[2]).toContain('row-draggable')
    // The handle contract's rendered half (the round-1 P3-4): the
    // factory's ROW_DRAG_HANDLE selector matches an element inside the
    // draggable rows the grid renders — renaming the fragments' class
    // breaks this pin, not the drag silently.
    expect(wrapper.find(`.row-draggable ${ROW_DRAG_HANDLE}`).exists()).toBe(true)
  })

  it('the library header is armed as a drop surface exactly while a row drag is live (round-1 P2-1)', async () => {
    const { options, bodyRows } = await mountDragGrid(WORLD)
    const header = document.querySelector('#instruction-header') as HTMLElement
    const dragoverPrevented = (): boolean => {
      const event = new Event('dragover', { cancelable: true })
      header.dispatchEvent(event)
      return event.defaultPrevented
    }
    // No live row drag: the header keeps its native refusal — a
    // project-column drag or an OS file drag is untouched.
    expect(dragoverPrevented()).toBe(false)
    // The drag starts: the surface arms — the browser may drop the
    // section on the header (the real `drop` fires, sortable's end
    // event carries the drop's own coordinates).
    ;(options.onStart as (event: SortableEvent) => void)({
      item: bodyRows()[0]!,
      from: bodyRows()[0]!.parentElement as HTMLElement,
      to: bodyRows()[0]!.parentElement as HTMLElement,
      originalEvent: new MouseEvent('mousedown', { clientX: 1, clientY: 1 }),
    })
    expect(dragoverPrevented()).toBe(true)
    // The drop (any coordinates — the hit-test resolves nothing here)
    // ends the drag and retracts the arm.
    stubHitTest(null)
    ;(options.onEnd as (event: SortableEvent) => void)({
      item: bodyRows()[0]!,
      from: bodyRows()[0]!.parentElement as HTMLElement,
      to: bodyRows()[0]!.parentElement as HTMLElement,
      originalEvent: new MouseEvent('mouseup', { clientX: 2, clientY: 2 }),
    })
    expect(dragoverPrevented()).toBe(false)
  })

  it('the plan reads the FULL list, never the collapse window (round-1 P3-5)', async () => {
    // Collapsing the dragged branch's root conceals its level-6 leaf
    // (a strict ancestor's collapsedness conceals the descendants, not
    // itself): the visible window's bounds for the branch are 0–0 and
    // the +4 delta would PASS there — the full list's 0–4 bounds
    // refuse. The grid plans over props.rows (D-398 reading 3).
    const DEEP: readonly LibraryRow[] = [
      hRow('h-target', 'Target', 3),
      iRow('i-t', 'Target rule', 4),
      hRow('h-root', 'Root', 0),
      iRow('i-r', 'Root rule', 1),
      hRow('h-leaf', 'Leaf', 4),
    ]
    const { wrapper, onEnd, owner, headingMove, rowMove, bodyRows } = await mountDragGrid(DEEP)
    // The token is tree.ts's collapseToken (T-444/D-403): the fixture
    // headings carry ids, so the set holds the ID — the D-394 meaning
    // change this adoption owns (a name-token would be inert).
    owner.collapsedSectionIds.value = new Set(['h-root'])
    await nextTick()
    await nextTick()
    // The window shrank — the leaf is out of it — while the full list
    // still holds it (the plan's input).
    expect(bodyRows().length).toBe(3)
    stubHitTest(bodyRows()[0]!) // the target heading's row
    onEnd({
      item: bodyRows()[2]!, // the dragged branch's root row
      from: bodyRows()[2]!.parentElement as HTMLElement,
      to: bodyRows()[2]!.parentElement as HTMLElement,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    expect(wrapper.find('.app-error').exists()).toBe(true)
  })

  it('the unmount destroys the sortable instance (no listeners leak)', async () => {
    const grid = await mountDragGrid(WORLD)
    const before = sortableState.destroyed
    grid.wrapper.unmount()
    mounted.length = 0 // already unmounted — afterEach must not double-unmount
    expect(sortableState.destroyed).toBe(before + 1)
  })

  it('a wire refusal replaces the alert content on the next drop (the SyncPanel reading)', async () => {
    const envelope: AppErrorWire = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', reason: 'no library row has this id' },
      details: null,
    }
    const actions = createMatrixActions()
    const rowMove = vi
      .spyOn(actions.row, 'move')
      .mockResolvedValueOnce({ ok: false, error: envelope })
    const headingMove = vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
    const projects = [project('p0')]
    const owner = useMatrixUi()
    const wrapper = mount(MatrixGrid, {
      global: { plugins: [i18n], provide: { [matrixUiKey]: owner, [matrixActionsKey]: actions } },
      props: { projects, rows: WORLD, assignments: assignmentsFor(WORLD, projects) },
      attachTo: document.body,
    })
    mounted.push(wrapper)
    const scroller = wrapper.get('[role="grid"]').element as HTMLElement
    Object.defineProperty(scroller, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true })
    await nextTick()
    await nextTick()
    const sortable = sortableState.constructed[sortableState.constructed.length - 1]!
    const onEnd = sortable.options.onEnd as (event: SortableEvent) => void
    const bodyRows = () =>
      wrapper.findAll('.grid-body [role="row"]').map((row) => row.element as HTMLElement)
    stubHitTest(bodyRows()[3]!)
    onEnd({
      item: bodyRows()[1]!,
      from: bodyRows()[1]!.parentElement as HTMLElement,
      to: bodyRows()[1]!.parentElement as HTMLElement,
      oldIndex: 1,
      newIndex: 1,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(true)
    // The class boundary (D-440/D-451): an ID-class wire envelope
    // keeps the default `errors.validation` key (the mock's and
    // backend's T-394 posture; the id classes were never in the
    // bounds family), so the rendered title is the GENERIC
    // validation copy — the bounds family's arms answer their own
    // dedicated keys on the wire since D-451.
    expect(wrapper.get('.app-error .title .visually-hidden').text()).toBe(
      'A field or value failed validation',
    )
    // The next drop attempt clears or replaces the refusal — a valid
    // plan (and its mock resolution) leaves no alert standing.
    rowMove.mockResolvedValueOnce({ ok: true })
    onEnd({
      item: bodyRows()[1]!,
      from: bodyRows()[1]!.parentElement as HTMLElement,
      to: bodyRows()[1]!.parentElement as HTMLElement,
      oldIndex: 1,
      newIndex: 1,
      originalEvent: new MouseEvent('mouseup', { clientX: 100, clientY: 100 }),
    })
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(headingMove).not.toHaveBeenCalled()
  })
})
