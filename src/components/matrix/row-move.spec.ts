// The library rows' keyboard reordering battery (T-495, LIB-003/004,
// PRJ-019/020's model, D-441): the card's AC — a correct `items_move`
// target per press, the boundaries refusing before the call, the
// drag's outcomes matched where the drag expresses them, the refusal
// shown through the ONE house alert, the announcement and the focus
// following a committed move.
//
// Four surfaces, each pinned against its spec literal (the
// row-drag.spec.ts shape, the drag's twin):
//   1. THE PLAN (row-move.ts planRowKeyboardMove): the D-441
//      semantics as the exact `MoveTarget` literals (bindings.ts —
//      the REAL wire contract) — an instruction's after_item gap arm
//      and into_heading section-end arm, the leave-upward owner
//      arm, the section's sibling swaps (instruction siblings,
//      heading siblings, the skip-nested tree), the root arm (the
//      second root's header-drop outcome), and the boundaries (the
//      list edges, a parent's first child, the seed world's missing
//      ids, the visible-step over a hidden row).
//   2. THE FACTS (rowKeyboardMoveFacts): one derivation per rendered
//      row, keyed on row identity, both directions present.
//   3. THE DISPATCH (dispatchRowKeyboardMove): the kind split into
//      `row.move`/`heading.move` with the exact arguments, a wire
//      refusal shown VERBATIM, the null-error fold, the boundary
//      sending nothing, and the served-move-without-provider
//      loudness (the announcement and the focus are the grid's
//      settle — pinned in the wiring battery below).
//   4. THE GRID WIRING: the buttons render with the planned disable
//      states (boundary directions disabled with the reason in the
//      accessible name; the seed world fully disabled), a press sends
//      through the spied actions pair, a refusal renders the alert,
//      a committed move announces through the persistent live region
//      and lands the focus on the moved row's command across a
//      re-render, and the latch drops a second press while a send is
//      out (D-437's silent posture).
//
// The level-bounds plan arm has NO battery on purpose: over any
// depth-bounded list the fits-check is provably always legal (the
// drag planner's provably-legal header-arm posture, D-441 reading 2)
// — no fixture the planner's own law can produce reaches it, and the
// D-385 lesson bans unreachable-arm fixtures. The wire-refusal
// battery below pins the shown-refusal half instead.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import MatrixGrid from './MatrixGrid.vue'
import { i18n } from '../../i18n'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { dispatchRowKeyboardMove, planRowKeyboardMove, rowKeyboardMoveFacts } from './row-move'
import type { RowMoveActions } from './row-drag'
import type { MatrixHeadingTree, MatrixInstructionTree, MatrixRow } from './tree'
import type { Assignment, AssignmentMatrix } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { AppErrorWire } from '../../ipc'
import type { WriteOutcome } from '../../stores/library/store'

// The sortablejs stub: this battery mounts the real grid, whose body
// carries the drag factory — the drag mechanics are not this card's
// subject, and happy-dom cannot construct a real Sortable safely (the
// row-drag.spec.ts stub posture).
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
// ever see (the row-drag.spec.ts lesson).
// ---------------------------------------------------------------------------

const hRow = (id: string, name: string, depth: number): MatrixHeadingTree => ({
  kind: 'heading',
  id,
  name,
  depth,
})

const iRow = (id: string, name: string, depth: number, hidden = false): MatrixInstructionTree => ({
  kind: 'instruction',
  id,
  name,
  depth,
  text: null,
  hidden,
  variants: [],
})

/** The seed world's twins: the same shapes without the served id. */
const seedHeading = (name: string, depth: number): MatrixHeadingTree => ({
  kind: 'heading',
  name,
  depth,
})
const seedInstruction = (name: string, depth: number): MatrixInstructionTree => ({
  kind: 'instruction',
  name,
  depth,
  text: null,
  hidden: false,
  variants: [],
})

/** One section with two instructions: the swap arms' smallest world. */
const ONE_SECTION: readonly MatrixRow[] = [
  hRow('h-a', 'Alpha', 0),
  iRow('i-a1', 'Alpha one', 1),
  iRow('i-a2', 'Alpha two', 1),
]

/** Two root sections, one instruction each: the crossing arms' world. */
const TWO_SECTIONS: readonly MatrixRow[] = [
  hRow('h-a', 'Alpha', 0),
  iRow('i-a1', 'Alpha one', 1),
  hRow('h-b', 'Beta', 0),
  iRow('i-b1', 'Beta one', 1),
]

/** Three root sections: the sibling-swap and root-arm world. */
const THREE_ROOTS: readonly MatrixRow[] = [
  hRow('h-a', 'Alpha', 0),
  iRow('i-a1', 'Alpha one', 1),
  hRow('h-b', 'Beta', 0),
  iRow('i-b1', 'Beta one', 1),
  hRow('h-c', 'Gamma', 0),
  iRow('i-c1', 'Gamma one', 1),
]

/** The skip-nested world (the D-441 reading-2 walk): A ⊃ S ⊃ (s1,
 *  T ⊃ t2); U is S's sibling at A's scope despite the depth gap. */
const SKIP_WORLD: readonly MatrixRow[] = [
  hRow('h-a', 'Alpha', 0),
  hRow('h-s', 'Section', 1),
  iRow('i-s1', 'Section one', 2),
  hRow('h-t', 'Topic', 2),
  iRow('i-t2', 'Topic two', 3),
  hRow('h-u', 'Union', 1),
  iRow('i-u1', 'Union one', 2),
]

const plan = (
  rows: readonly MatrixRow[],
  row: MatrixRow,
  direction: 'up' | 'down',
  visible: readonly MatrixRow[] = rows,
): ReturnType<typeof planRowKeyboardMove> => planRowKeyboardMove(rows, visible, row, direction)

const byName = (rows: readonly MatrixRow[], name: string): MatrixRow => {
  const row = rows.find((candidate) => candidate.name === name)
  if (row === undefined) throw new Error(`fixture miss: ${name}`)
  return row
}

// ---------------------------------------------------------------------------
// 1. THE PLAN.
// ---------------------------------------------------------------------------

describe('planRowKeyboardMove: the instruction arms (D-441 reading 2)', () => {
  it('down on an instruction neighbor is the drag outcome: after_item', () => {
    const rows = ONE_SECTION
    expect(plan(rows, byName(rows, 'Alpha one'), 'down')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a1',
      target: { mode: 'after_item', id: 'i-a2' },
    })
  })

  it('up is the gap above the previous visible row: after_item of its preceding row', () => {
    const rows = ONE_SECTION
    // Alpha two above Alpha one: the gap right after the heading —
    // the landing the drag cannot express (a drop on the heading
    // means the section END) and the swap needs.
    expect(plan(rows, byName(rows, 'Alpha two'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a2',
      target: { mode: 'after_item', id: 'h-a' },
    })
  })

  it('the gap at the list top rides the root arm (the step above the first row)', () => {
    // A sectionless library (LIB-002's table-end world): the second
    // instruction's up-step is the swap with the first — the mirror
    // of the down-move the drag produces by dropping the first row
    // onto the second.
    const bare: readonly MatrixRow[] = [iRow('i-1', 'First', 0), iRow('i-2', 'Second', 0)]
    expect(plan(bare, byName(bare, 'Second'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-2',
      target: { mode: 'root' },
    })
    // The first item of the FIRST section: the step above the owner
    // heading is the gap before it — the file-start position.
    const first: readonly MatrixRow[] = [hRow('h-a', 'Alpha', 0), iRow('i-a1', 'Alpha one', 1)]
    expect(plan(first, byName(first, 'Alpha one'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a1',
      target: { mode: 'root' },
    })
  })

  it('down on a heading neighbor is the drag outcome: into_heading (the section end)', () => {
    const rows = TWO_SECTIONS
    expect(plan(rows, byName(rows, 'Alpha one'), 'down')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a1',
      target: { mode: 'into_heading', id: 'h-b' },
    })
  })

  it('up from a section top leaves the section: the gap above the owner heading', () => {
    const rows = TWO_SECTIONS
    // Beta one above its owner: the gap right after Alpha one — the
    // end of Alpha's section, the leave-upward landing.
    expect(plan(rows, byName(rows, 'Beta one'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-b1',
      target: { mode: 'after_item', id: 'i-a1' },
    })
  })

  it('the list edges are boundaries: the first visible row up, the last row down', () => {
    // The instruction up-boundary is the FIRST VISIBLE row (nothing
    // above it — the gap-above arm needs a previous row); the
    // second-row shape now rides the root arm (the test above).
    const rows: readonly MatrixRow[] = [
      iRow('i-top', 'Top note', 0),
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
    ]
    expect(plan(rows, byName(rows, 'Top note'), 'up')).toEqual({
      ok: false,
      reason: 'boundary',
    })
    expect(plan(rows, byName(rows, 'Alpha one'), 'down')).toEqual({
      ok: false,
      reason: 'boundary',
    })
  })

  it('up inside a nested section crosses only to the owner boundary', () => {
    const rows = SKIP_WORLD
    // Topic two above Section one: the gap right after the Topic
    // heading (the swap inside the Topic section).
    expect(plan(rows, byName(rows, 'Topic two'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-t2',
      target: { mode: 'after_item', id: 'i-s1' },
    })
    // Section one above its owner: the gap right after the Alpha
    // heading — the leave-upward arm to the file-start scope.
    expect(plan(rows, byName(rows, 'Section one'), 'up')).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-s1',
      target: { mode: 'after_item', id: 'h-a' },
    })
  })

  it('the step is the VISIBLE list: a hidden row between is skipped', () => {
    const rows: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
      iRow('i-a2', 'Alpha two', 1, true),
      iRow('i-a3', 'Alpha three', 1),
    ]
    // The grid's window without the hidden row.
    const visible: readonly MatrixRow[] = [rows[0]!, rows[1]!, rows[3]!]
    // Alpha three's previous VISIBLE row is Alpha one (the hidden row
    // between is skipped) — the gap above Alpha one, not above the
    // hidden row's position.
    expect(plan(rows, byName(rows, 'Alpha three'), 'up', visible)).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a3',
      target: { mode: 'after_item', id: 'h-a' },
    })
    // Alpha one's next VISIBLE row is Alpha three — the send targets
    // it, never the hidden row.
    expect(plan(rows, byName(rows, 'Alpha one'), 'down', visible)).toEqual({
      ok: true,
      kind: 'instruction',
      id: 'i-a1',
      target: { mode: 'after_item', id: 'i-a3' },
    })
  })

  it('the seed world plans nothing: a missing id is a boundary on every arm', () => {
    const rows: readonly MatrixRow[] = [
      seedHeading('Alpha', 0),
      seedInstruction('Alpha one', 1),
      seedInstruction('Alpha two', 1),
    ]
    expect(plan(rows, byName(rows, 'Alpha one'), 'down')).toEqual({ ok: false, reason: 'boundary' })
    expect(plan(rows, byName(rows, 'Alpha two'), 'up')).toEqual({ ok: false, reason: 'boundary' })
    // A served row above seed rows: the gap row without an id
    // refuses too — the plan never sends a name.
    const mixed: readonly MatrixRow[] = [
      seedInstruction('Top note', 0),
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
    ]
    expect(plan(mixed, byName(mixed, 'Alpha one'), 'up')).toEqual({
      ok: false,
      reason: 'boundary',
    })
  })
})

describe('planRowKeyboardMove: the section arms (D-441 reading 2)', () => {
  it('up swaps with the previous sibling extent: the extent-start walk', () => {
    const rows = THREE_ROOTS
    // Beta above Alpha: the previous sibling extent IS Alpha's, and it
    // starts at the list top — the ROOT ARM (the drag's header-drop
    // outcome: the first root position). One sibling step, the same
    // landing a swap would produce.
    expect(plan(rows, byName(rows, 'Beta'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-b',
      target: { mode: 'root' },
    })
    // Gamma above Beta: the previous sibling extent starts past the
    // list top — after_item of the row before Beta's extent.
    expect(plan(rows, byName(rows, 'Gamma'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-c',
      target: { mode: 'after_item', id: 'i-a1' },
    })
  })

  it('down swaps with the next sibling extent: after_item of its last row', () => {
    const rows = THREE_ROOTS
    expect(plan(rows, byName(rows, 'Beta'), 'down')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-b',
      target: { mode: 'after_item', id: 'i-c1' },
    })
    expect(plan(rows, byName(rows, 'Alpha'), 'down')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-a',
      target: { mode: 'after_item', id: 'i-b1' },
    })
  })

  it('a second root moving up takes the header-drop outcome: the root arm', () => {
    const rows: readonly MatrixRow[] = [hRow('h-a', 'Alpha', 0), hRow('h-b', 'Beta', 0)]
    expect(plan(rows, byName(rows, 'Beta'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-b',
      target: { mode: 'root' },
    })
  })

  it('the first root has nothing above: a boundary, not an identity root send', () => {
    const rows: readonly MatrixRow[] = [hRow('h-a', 'Alpha', 0), hRow('h-b', 'Beta', 0)]
    expect(plan(rows, byName(rows, 'Alpha'), 'up')).toEqual({ ok: false, reason: 'boundary' })
    expect(plan(rows, byName(rows, 'Beta'), 'down')).toEqual({ ok: false, reason: 'boundary' })
  })

  it('a parent scope walking past file-start instructions stays after_item', () => {
    const rows: readonly MatrixRow[] = [
      iRow('i-top', 'Top note', 0),
      hRow('h-a', 'Alpha', 0),
      hRow('h-b', 'Beta', 0),
    ]
    // Beta above Alpha: the gap right after the file-start note —
    // Beta becomes the first root section, the note stays above it.
    expect(plan(rows, byName(rows, 'Beta'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-b',
      target: { mode: 'after_item', id: 'i-top' },
    })
  })

  it('the skip-nested tree swaps at the parent scope, not the extent run', () => {
    const rows = SKIP_WORLD
    // Union (depth 1) above Section's whole branch: the gap right
    // after the Alpha heading — never between Section's rows.
    expect(plan(rows, byName(rows, 'Union'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-u',
      target: { mode: 'after_item', id: 'h-a' },
    })
    // Topic (depth 2) above Section one: the gap right after its own
    // parent heading.
    expect(plan(rows, byName(rows, 'Topic'), 'up')).toEqual({
      ok: true,
      kind: 'heading',
      id: 'h-t',
      target: { mode: 'after_item', id: 'h-s' },
    })
    // Union down: the next sibling extent's last row is Union one's
    // own... no — Union is the LAST section; its down is a boundary.
    expect(plan(rows, byName(rows, 'Union'), 'down')).toEqual({ ok: false, reason: 'boundary' })
    // A parent's first child has nothing above: Topic up-past-Section
    // is a boundary (Topic's parent scope starts at it).
    expect(plan(rows, byName(rows, 'Section'), 'up')).toEqual({ ok: false, reason: 'boundary' })
  })

  it('a deeper closer that ends the parent scope is a boundary, not a swap', () => {
    const rows: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      hRow('h-s', 'Section', 1),
      hRow('h-t', 'Topic', 2),
      hRow('h-u', 'Union', 1),
    ]
    // Topic (depth 2) inside Section: its next heading Union (depth 1)
    // closes the PARENT's scope — Topic is Section's last child and
    // has no next sibling.
    expect(plan(rows, byName(rows, 'Topic'), 'down')).toEqual({ ok: false, reason: 'boundary' })
  })

  it('the seed world plans nothing: a heading without an id is a boundary', () => {
    const rows: readonly MatrixRow[] = [seedHeading('Alpha', 0), seedHeading('Beta', 0)]
    expect(plan(rows, byName(rows, 'Beta'), 'up')).toEqual({ ok: false, reason: 'boundary' })
    expect(plan(rows, byName(rows, 'Alpha'), 'down')).toEqual({ ok: false, reason: 'boundary' })
  })
})

// ---------------------------------------------------------------------------
// 2. THE FACTS.
// ---------------------------------------------------------------------------

describe('rowKeyboardMoveFacts: one derivation per rendered row, keyed on identity', () => {
  it('answers both directions for every visible row and skips unrendered ones', () => {
    const rows = TWO_SECTIONS
    // The window hides Beta one (a collapsed section's row in the
    // caller's world); Alpha one stays.
    const visible: readonly MatrixRow[] = [rows[0]!, rows[1]!, rows[2]!]
    const facts = rowKeyboardMoveFacts(rows, visible)
    expect(facts.size).toBe(3)
    const alphaOne = byName(rows, 'Alpha one')
    expect(facts.get(alphaOne)).toEqual({
      // The gap above its owner heading is the list top: the root arm
      // (the file-start landing).
      up: { ok: true, kind: 'instruction', id: 'i-a1', target: { mode: 'root' } },
      down: {
        ok: true,
        kind: 'instruction',
        id: 'i-a1',
        target: { mode: 'into_heading', id: 'h-b' },
      },
    })
    // An unrendered row has no facts (no buttons to drive).
    expect(facts.has(byName(rows, 'Beta one'))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 3. THE DISPATCH.
// ---------------------------------------------------------------------------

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

describe('dispatchRowKeyboardMove: the kind split, the refusals', () => {
  it('an instruction plan sends row.move with the exact arguments', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const showRefusal = vi.fn()
    const rows = ONE_SECTION
    const moved = await dispatchRowKeyboardMove(
      rows,
      rows,
      actions,
      showRefusal,
      byName(rows, 'Alpha two'),
      'up',
    )
    expect(moved).toBe(true)
    expect(rowMove).toHaveBeenCalledOnce()
    expect(rowMove).toHaveBeenCalledWith('i-a2', { mode: 'after_item', id: 'h-a' })
    expect(headingMove).not.toHaveBeenCalled()
    expect(showRefusal).not.toHaveBeenCalled()
  })

  it('a heading plan sends heading.move with the exact arguments', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const rows = THREE_ROOTS
    const moved = await dispatchRowKeyboardMove(
      rows,
      rows,
      actions,
      vi.fn(),
      byName(rows, 'Beta'),
      'down',
    )
    expect(moved).toBe(true)
    expect(headingMove).toHaveBeenCalledOnce()
    expect(headingMove).toHaveBeenCalledWith('h-b', { mode: 'after_item', id: 'i-c1' })
    expect(rowMove).not.toHaveBeenCalled()
  })

  it('a wire refusal shows ITS envelope verbatim', async () => {
    const envelope: AppErrorWire = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', reason: 'no library row has this id' },
      details: null,
    }
    const { actions, rowMove } = moveActions()
    rowMove.mockResolvedValueOnce({ ok: false, error: envelope })
    const showRefusal = vi.fn()
    const rows = ONE_SECTION
    const moved = await dispatchRowKeyboardMove(
      rows,
      rows,
      actions,
      showRefusal,
      byName(rows, 'Alpha two'),
      'up',
    )
    expect(moved).toBe(false)
    expect(showRefusal).toHaveBeenCalledOnce()
    expect(showRefusal).toHaveBeenCalledWith(envelope)
  })

  it('a null-error refusal folds nothing (the family posture) and sends once', async () => {
    const { actions, rowMove } = moveActions()
    rowMove.mockResolvedValueOnce({ ok: false, error: null })
    const showRefusal = vi.fn()
    const rows = ONE_SECTION
    const moved = await dispatchRowKeyboardMove(
      rows,
      rows,
      actions,
      showRefusal,
      byName(rows, 'Alpha two'),
      'up',
    )
    expect(moved).toBe(false)
    expect(showRefusal).not.toHaveBeenCalled()
    expect(rowMove).toHaveBeenCalledOnce()
  })

  it('a boundary plan sends nothing and shows nothing', async () => {
    const { actions, rowMove, headingMove } = moveActions()
    const showRefusal = vi.fn()
    const rows = ONE_SECTION
    // The last row's down is a boundary (no insert-at-end arm).
    const moved = await dispatchRowKeyboardMove(
      rows,
      rows,
      actions,
      showRefusal,
      byName(rows, 'Alpha two'),
      'down',
    )
    expect(moved).toBe(false)
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
    expect(showRefusal).not.toHaveBeenCalled()
  })

  it('a served move without the actions provider is the loud wiring bug', async () => {
    const rows = ONE_SECTION
    await expect(
      dispatchRowKeyboardMove(rows, rows, undefined, vi.fn(), byName(rows, 'Alpha two'), 'up'),
    ).rejects.toThrow('outside the matrix actions provider')
  })
})

// ---------------------------------------------------------------------------
// 4. THE GRID WIRING.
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

const assignmentsFor = (
  rows: readonly MatrixRow[],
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
 *  the virtualizers render (the row-drag.spec.ts viewport pattern). */
const mountMoveGrid = async (rows: readonly MatrixRow[]) => {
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
  const moveButtons = (marker: string) =>
    wrapper.findAll(`.grid-body [role="row"] button.${marker}`)
  const buttonOf = (rowName: string, marker: string) => {
    const rowEl = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes(rowName))
    if (rowEl === undefined) throw new Error(`fixture miss: row ${rowName}`)
    return rowEl.find(`button.${marker}`)
  }
  return { wrapper, rowMove, headingMove, moveButtons, buttonOf, owner, projects }
}

beforeEach(() => {
  sortableState.constructed.length = 0
  sortableState.destroyed = 0
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
})

describe('the grid wiring: the buttons, the sends, the refusal, the announcement, the focus', () => {
  it('the pair renders on every served row with the planned disable states', async () => {
    const { moveButtons, buttonOf } = await mountMoveGrid(TWO_SECTIONS)
    // Four rows, two buttons each: the headings' twins ride the hbtn
    // box, the instructions' the move-btn box — one marker class.
    expect(moveButtons('move-btn--up').length).toBe(4)
    expect(moveButtons('move-btn--down').length).toBe(4)
    expect(moveButtons('move-btn--up').filter((b) => b.classes().includes('hbtn')).length).toBe(2)
    expect(moveButtons('move-btn--up').filter((b) => b.classes().includes('move-btn')).length).toBe(
      2,
    )
    // The edges: the first row's up and the last row's down are
    // disabled with the boundary reason in the accessible name; the
    // enabled ones name the command.
    const firstUp = buttonOf('Alpha', 'move-btn--up')
    expect(firstUp.attributes('disabled')).toBeDefined()
    expect(firstUp.attributes('aria-label')).toContain('already the first section')
    const betaOneUp = buttonOf('Beta one', 'move-btn--up')
    expect(betaOneUp.attributes('disabled')).toBeUndefined()
    expect(betaOneUp.attributes('aria-label')).toBe('Move instruction up: Beta one')
    const betaOneDown = buttonOf('Beta one', 'move-btn--down')
    expect(betaOneDown.attributes('disabled')).toBeDefined()
    expect(betaOneDown.attributes('aria-label')).toContain('already at the end')
  })

  it('a press sends through the actions pair with the exact arguments', async () => {
    const { rowMove, buttonOf } = await mountMoveGrid(TWO_SECTIONS)
    await buttonOf('Beta one', 'move-btn--up').trigger('click')
    await flushPromises()
    expect(rowMove).toHaveBeenCalledOnce()
    expect(rowMove).toHaveBeenCalledWith('i-b1', { mode: 'after_item', id: 'i-a1' })
  })

  it('a heading press sends heading.move (the sibling swap)', async () => {
    const { headingMove, buttonOf } = await mountMoveGrid(THREE_ROOTS)
    await buttonOf('Beta', 'move-btn--down').trigger('click')
    await flushPromises()
    expect(headingMove).toHaveBeenCalledOnce()
    expect(headingMove).toHaveBeenCalledWith('h-b', { mode: 'after_item', id: 'i-c1' })
  })

  it('the seed world renders every direction disabled (no send ever)', async () => {
    const rows: readonly MatrixRow[] = [
      seedHeading('Alpha', 0),
      seedInstruction('Alpha one', 1),
      seedInstruction('Alpha two', 1),
    ]
    const { rowMove, headingMove, moveButtons } = await mountMoveGrid(rows)
    expect(moveButtons('move-btn--up').length).toBe(3)
    for (const button of [...moveButtons('move-btn--up'), ...moveButtons('move-btn--down')]) {
      expect(button.attributes('disabled')).toBeDefined()
    }
    // A disabled control cannot dispatch: the sends stay cold even
    // when a forced trigger slips through a stubbed DOM.
    await moveButtons('move-btn--up')[0]!.trigger('click')
    await flushPromises()
    expect(rowMove).not.toHaveBeenCalled()
    expect(headingMove).not.toHaveBeenCalled()
  })

  it('a wire refusal renders the house alert with the envelope copy', async () => {
    const envelope: AppErrorWire = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', reason: 'no library row has this id' },
      details: null,
    }
    const rows = TWO_SECTIONS
    const actions = createMatrixActions()
    const rowMove = vi.spyOn(actions.row, 'move').mockResolvedValue({ ok: false, error: envelope })
    vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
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
    const rowEl = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (rowEl === undefined) throw new Error('fixture miss')
    await rowEl.find('button.move-btn--up').trigger('click')
    await flushPromises()
    expect(rowMove).toHaveBeenCalledOnce()
    expect(wrapper.find('.app-error').exists()).toBe(true)
    expect(wrapper.get('.app-error .title .visually-hidden').text()).toBe(
      'A field or value failed validation',
    )
    // The next attempt clears the refusal first (the D-360 rule): a
    // valid plan leaves no alert standing.
    rowMove.mockResolvedValueOnce({ ok: true })
    await rowEl.find('button.move-btn--up').trigger('click')
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a committed move announces the NEW position (the reload lands before the text)', async () => {
    const rows = TWO_SECTIONS
    const { wrapper, rowMove, buttonOf, projects } = await mountMoveGrid(rows)
    // The send is held until the reloaded rows are in the props — the
    // store's own reload posture (the reload resolves before the
    // dispatch answers). The announcement's position fact only means
    // anything against the POST-move list: Beta one lands at Alpha's
    // end, visible index 2 — position 3 (a mutant reading the
    // pre-move index announces 4 and this pin stays red).
    let release!: (outcome: WriteOutcome) => void
    rowMove.mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    await buttonOf('Beta one', 'move-btn--up').trigger('click')
    expect(rowMove).toHaveBeenCalledOnce()
    const moved: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
      iRow('i-b1', 'Beta one', 1),
      hRow('h-b', 'Beta', 0),
    ]
    await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    const live = wrapper.find('p[aria-live="polite"]')
    expect(live.exists()).toBe(true)
    expect(live.text()).toBe('Moved Beta one up to position 3')
  })

  it('successive same-direction presses publish different texts (the differentiator)', async () => {
    const rows = TWO_SECTIONS
    const { wrapper, rowMove, buttonOf, projects } = await mountMoveGrid(rows)
    // Press 1: Beta one up → Alpha's end (position 3).
    let release!: (outcome: WriteOutcome) => void
    rowMove.mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    await buttonOf('Beta one', 'move-btn--up').trigger('click')
    const moved: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
      iRow('i-b1', 'Beta one', 1),
      hRow('h-b', 'Beta', 0),
    ]
    await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    expect(wrapper.find('p[aria-live="polite"]').text()).toBe('Moved Beta one up to position 3')
    // Press 2 (the same row, the same direction): Beta one rides the
    // gap above Alpha one — the list top gap rides the root arm, so
    // the row lands at position 1. The text CHANGES — an aria-live
    // region re-announces only on a text change (the round-1 P2-2's
    // purpose, pinned end to end).
    rowMove.mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    await buttonOf('Beta one', 'move-btn--up').trigger('click')
    const movedAgain: readonly MatrixRow[] = [
      iRow('i-b1', 'Beta one', 0),
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
      hRow('h-b', 'Beta', 0),
    ]
    await wrapper.setProps({
      rows: movedAgain,
      assignments: assignmentsFor(movedAgain, projects),
    })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    expect(wrapper.find('p[aria-live="polite"]').text()).toBe('Moved Beta one up to position 1')
  })

  it('a committed down move announces the down copy (position included)', async () => {
    const rows = TWO_SECTIONS
    const { wrapper, rowMove, buttonOf, projects } = await mountMoveGrid(rows)
    // Alpha one down = the drag's into_heading outcome: Beta's end —
    // visible index 3, position 4 against the reloaded list.
    let release!: (outcome: WriteOutcome) => void
    rowMove.mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    await buttonOf('Alpha one', 'move-btn--down').trigger('click')
    const moved: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      hRow('h-b', 'Beta', 0),
      iRow('i-b1', 'Beta one', 1),
      iRow('i-a1', 'Alpha one', 1),
    ]
    await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    const live = wrapper.find('p[aria-live="polite"]')
    expect(live.text()).toBe('Moved Alpha one down to position 4')
  })

  it('an empty state clears the stale move text (no re-announce on leaving)', async () => {
    const { wrapper, owner, buttonOf } = await mountMoveGrid(TWO_SECTIONS)
    await buttonOf('Beta one', 'move-btn--up').trigger('click')
    await flushPromises()
    expect(wrapper.find('p[aria-live="polite"]').text()).toContain('Moved Beta one up')
    // A search that matches nothing takes the region (the search
    // empty state) — the stale move text clears with it.
    owner.searchQuery.value = 'zzz-no-match'
    await nextTick()
    expect(wrapper.find('p[aria-live="polite"]').text()).not.toContain('Moved')
    // Leaving the state must NOT re-announce the old move.
    owner.searchQuery.value = ''
    await nextTick()
    expect(wrapper.find('p[aria-live="polite"]').text()).toBe('')
  })

  it("the focus lands on the moved row's command across the reload re-render", async () => {
    const rows = TWO_SECTIONS
    const actions = createMatrixActions()
    // The send HELD until the test swaps the props (the store's
    // reload posture: the rows swap, then the dispatch answers).
    let release!: (outcome: WriteOutcome) => void
    const rowMove = vi
      .spyOn(actions.row, 'move')
      .mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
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
    const rowEl = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (rowEl === undefined) throw new Error('fixture miss')
    await rowEl.find('button.move-btn--up').trigger('click')
    expect(rowMove).toHaveBeenCalledOnce()
    // The reload lands while the send is still out: Beta one moves to
    // Alpha's END (after Alpha one) — the row's element re-renders at
    // the new index and its pressed direction stays enabled there
    // (the row above it is an instruction now).
    const moved: readonly MatrixRow[] = [
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
      iRow('i-b1', 'Beta one', 1),
      hRow('h-b', 'Beta', 0),
    ]
    await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    // The moved row's pressed command took the DOM focus — at its NEW
    // position (Alpha's end), after the re-render.
    const movedRow = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (movedRow === undefined) throw new Error('the moved row left the window')
    expect(document.activeElement).toBe(movedRow.find('button.move-btn--up').element)
  })

  it("the settle's focus return opens no name tooltip (the cluster exception, MAIN-006/D-467)", async () => {
    // The T-495 review's P3-4 scenario, now the spec's own exception
    // (D-467): the committed move's settle re-focuses the pressed
    // button, the `.focus()` dispatches a real bubbling focusin (the
    // environment's HTMLElementUtility.focus — the shape a browser
    // fires), and the moved row's name cell hears it. Without the
    // cluster filter the reading box arms on the return and opens
    // after the 400 ms — this pin advances the fake clock through
    // exactly that window and reddens on the mutant. The row's text
    // is non-null — the served reading fact (an empty instruction
    // never requests, MAIN-009) would silence even the mutant and
    // prove nothing.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const rows: readonly MatrixRow[] = [
        hRow('h-a', 'Alpha', 0),
        { ...iRow('i-a1', 'Alpha one', 1), text: 'Alpha one reading text' },
        { ...iRow('i-b1', 'Beta one', 1), text: 'Beta one reading text' },
        hRow('h-b', 'Beta', 0),
      ]
      const actions = createMatrixActions()
      let release!: (outcome: WriteOutcome) => void
      const rowMove = vi
        .spyOn(actions.row, 'move')
        .mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
      vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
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
      const rowEl = wrapper
        .findAll('.grid-body [role="row"]')
        .find((row) => row.text().includes('Beta one'))
      if (rowEl === undefined) throw new Error('fixture miss')
      await rowEl.find('button.move-btn--up').trigger('click')
      expect(rowMove).toHaveBeenCalledOnce()
      // The reload lands Beta one at Alpha's end (the focus pin's own
      // posture); the pressed up direction stays enabled there.
      const moved: readonly MatrixRow[] = [
        hRow('h-a', 'Alpha', 0),
        iRow('i-a1', 'Alpha one', 1),
        { ...iRow('i-b1', 'Beta one', 1), text: 'Beta one reading text' },
        hRow('h-b', 'Beta', 0),
      ]
      await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
      await nextTick()
      release({ ok: true })
      await flushPromises()
      // The settle's focus return HAPPENED — the scenario's honesty
      // half: without the landed focus a silent box proves nothing.
      const movedRow = wrapper
        .findAll('.grid-body [role="row"]')
        .find((row) => row.text().includes('Beta one'))
      if (movedRow === undefined) throw new Error('the moved row left the window')
      expect(document.activeElement).toBe(movedRow.find('button.move-btn--up').element)
      // The box never appears: the return's focusin targeted a
      // command button, and the cluster exception filtered it.
      await vi.advanceTimersByTimeAsync(400)
      await nextTick()
      expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a direction that turned disabled at the new position yields the focus to the opposite command', async () => {
    const rows = TWO_SECTIONS
    const actions = createMatrixActions()
    let release!: (outcome: WriteOutcome) => void
    const rowMove = vi
      .spyOn(actions.row, 'move')
      .mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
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
    const rowEl = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (rowEl === undefined) throw new Error('fixture miss')
    await rowEl.find('button.move-btn--up').trigger('click')
    expect(rowMove).toHaveBeenCalledOnce()
    // The reload lands Beta one at the very TOP of the list (the
    // root-arm-shaped landing): its up direction is now a boundary
    // (no previous visible row) — a disabled control cannot take
    // focus, the opposite command does.
    const moved: readonly MatrixRow[] = [
      iRow('i-b1', 'Beta one', 0),
      hRow('h-b', 'Beta', 0),
      hRow('h-a', 'Alpha', 0),
      iRow('i-a1', 'Alpha one', 1),
    ]
    await wrapper.setProps({ rows: moved, assignments: assignmentsFor(moved, projects) })
    await nextTick()
    release({ ok: true })
    await flushPromises()
    const movedRow = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (movedRow === undefined) throw new Error('the moved row left the window')
    expect(movedRow.find('button.move-btn--up').attributes('disabled')).toBeDefined()
    expect(document.activeElement).toBe(movedRow.find('button.move-btn--down').element)
  })

  it('the latch drops a second press while a send is out (the silent posture)', async () => {
    const rows = TWO_SECTIONS
    const actions = createMatrixActions()
    let release!: (outcome: WriteOutcome) => void
    const rowMove = vi
      .spyOn(actions.row, 'move')
      .mockImplementation(() => new Promise<WriteOutcome>((resolve) => (release = resolve)))
    vi.spyOn(actions.heading, 'move').mockResolvedValue({ ok: true })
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
    const rowEl = wrapper
      .findAll('.grid-body [role="row"]')
      .find((row) => row.text().includes('Beta one'))
    if (rowEl === undefined) throw new Error('fixture miss')
    const up = rowEl.find('button.move-btn--up')
    await up.trigger('click')
    expect(rowMove).toHaveBeenCalledOnce()
    // The second press while the send is out: no second send, no
    // disabled flip on the button (the D-437 posture — focusability
    // never taken away for a transient window).
    expect(up.attributes('disabled')).toBeUndefined()
    await up.trigger('click')
    expect(rowMove).toHaveBeenCalledOnce()
    release({ ok: true })
    await flushPromises()
    // After the settle the flow re-arms: the next press sends.
    await up.trigger('click')
    expect(rowMove).toHaveBeenCalledTimes(2)
  })
})
