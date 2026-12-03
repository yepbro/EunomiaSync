// The library rows' keyboard reordering (T-495, LIB-003/004,
// LIB-032/034, ALG-060/062; D-441): the pure move PLAN, the per-render
// facts map and the dispatch — the matrix family's third move module
// beside row-drag.ts (whose plan/dispatch shape this follows) and
// column-drag.ts. The columns' keyboard alternative (PRJ-019/020's
// "Move left / Move right", `header.move`, D-366) is the model: a pure
// derivation over the lists the caller renders, boundary arms that
// plan NOTHING (refusal-inert — nothing sends), the send through the
// ONE MatrixActions pair the drag already uses (`row.move`/
// `heading.move`, D-398 reading 5 — the full WriteOutcome answer, the
// caller shows the refusal). The module holds no state; the grid owns
// the lists (its props), the alert state and the live region, and
// wires the dispatch below.
//
// THE SEMANTICS (D-441 reading 2). An INSTRUCTION steps one VISIBLE
// position per press. DOWN the landing is the drag's own LIB-032
// outcome: `after_item` on an instruction neighbor (right after it),
// `into_heading` on a heading neighbor (that section's END — the
// drag's "dropped on a heading" outcome). UP the landing is the
// original-list gap immediately above the previous visible row — the
// wire's own `after_item` semantics (§7.10's "the original-list gap
// immediately after this row", any row kind; verified in
// `headings.rs`: `AfterItem` checks no target kind), expressed as
// `after_item` of the row preceding that gap; the gap at the list
// top rides the `root` arm (the wire aligns nothing for an
// instruction source — the one-visible-position step above the first
// row). A SECTION steps one
// SIBLING step per press: its whole ALG-060 branch swaps with the
// adjacent sibling extent and LEVELS NEVER CHANGE. The swap moves
// rows only — in a skip-level tree the surrounding order decides
// ownership, so swapping a deeper skip sibling past a shallower one
// can change the parent section without touching a level; the
// NESTING moves themselves (into a heading as the last child,
// re-leveling) stay drag-only. The one crossing arm kept
// from the drag: a root-scope section whose previous sibling extent
// starts at the list top moves up through `root` — the header-drop
// outcome (the first root position, aligned to level 2) — guarded
// pre-send by the drag planner's own whole-branch ALG-062 fits-check
// and refusing, on a depth-unbounded list only, through the SHARED
// `levelBoundsRefusal()` composer (D-440's seam — no new catalog
// key). Every other boundary answers `boundary` and nothing sends.
//
// The planner reads the FULL ordered list for structure (the T-197
// discipline — the drag's own law: tree facts from `props.rows`,
// never the search/collapse window) and the visible list for the
// instruction step targets; the section steps read the full-list
// sibling structure (a search-filtered sibling is still the
// structural neighbor). Identity is the law throughout: the plans
// key on the very row objects the caller renders (the drag's
// `branchContains` law), and a row whose id the plan needs is missing
// one answers `boundary` — the seed world's honest structural
// deadness (D-441 reading 5).
import type { AppErrorWire } from '../../ipc'
import type { MoveTarget } from '../../ipc/contract'
import type { MatrixHeadingTree, MatrixInstructionTree, MatrixRow } from './tree'
import { headingBranchLevelBounds, matrixRowId } from './tree'
import { levelBoundsRefusal, type RowMoveActions } from './row-drag'

/** Which way the pressed command moves the row. */
export type RowKeyboardDirection = 'up' | 'down'

/**
 * One press's plan (the drag's `RowMovePlan` twin): the semantic wire
 * target plus the moved row's kind and id, or the refusal reason.
 * `boundary` — the structural edge (the list top/bottom, a parent's
 * first/last child, a missing id): nothing sends, the row fragment
 * disables the direction. `level-bounds` — the whole-branch ALG-062
 * fits-check refused (unreachable over any depth-bounded list — the
 * drag planner's provably-legal header arm posture; still computed
 * from the data), shown through the shared composer.
 */
export type RowKeyboardPlan =
  | {
      readonly ok: true
      readonly kind: 'instruction' | 'heading'
      readonly id: string
      readonly target: MoveTarget
    }
  | { readonly ok: false; readonly reason: 'boundary' | 'level-bounds' }

const boundary: RowKeyboardPlan = { ok: false, reason: 'boundary' }

/** The plan for an instruction row (D-441 reading 2's instruction
 *  arms). `visible` decides the step's target (the adjacent VISIBLE
 *  row); `rows` supplies the full-list gap facts. Linear per call. */
const planInstructionMove = (
  rows: readonly MatrixRow[],
  visible: readonly MatrixRow[],
  row: MatrixInstructionTree,
  direction: RowKeyboardDirection,
): RowKeyboardPlan => {
  const id = matrixRowId(row)
  if (id === undefined) return boundary
  const at = visible.indexOf(row)
  if (at < 0) return boundary
  if (direction === 'down') {
    const next = visible[at + 1]
    if (next === undefined) return boundary
    const targetId = matrixRowId(next)
    if (targetId === undefined) return boundary
    // The drag's own outcomes: right after an instruction; a heading
    // names that section's END (LIB-032's "dropped on a heading").
    return next.kind === 'heading'
      ? { ok: true, kind: 'instruction', id, target: { mode: 'into_heading', id: targetId } }
      : { ok: true, kind: 'instruction', id, target: { mode: 'after_item', id: targetId } }
  }
  const prev = visible[at - 1]
  if (prev === undefined) return boundary
  // The gap immediately above the previous visible row: `after_item`
  // of whatever row precedes it — an instruction (a drop on it) or a
  // heading (the section's start gap; the owner-heading arm's
  // leave-upward landing included). A gap at the list top has no
  // preceding row: the `root` arm lands the row before everything —
  // the exact one-visible-position step above the first row (the
  // wire aligns nothing for an instruction source; the swap with the
  // first row is the outcome the mirror down-move also produces).
  const gap = rows.indexOf(prev)
  const before = rows[gap - 1]
  if (before === undefined) {
    return { ok: true, kind: 'instruction', id, target: { mode: 'root' } }
  }
  const targetId = matrixRowId(before)
  if (targetId === undefined) return boundary
  return { ok: true, kind: 'instruction', id, target: { mode: 'after_item', id: targetId } }
}

/**
 * The parent-scope walk: the nearest strictly-shallower heading above
 * `at` (−1 at root scope — a skip-root section's parent is the list
 * itself). Linear.
 */
const parentIndex = (rows: readonly MatrixRow[], at: number, depth: number): number => {
  for (let j = at - 1; j >= 0; j -= 1) {
    const candidate = rows[j]
    if (candidate !== undefined && candidate.kind === 'heading' && candidate.depth < depth) {
      return j
    }
  }
  return -1
}

/**
 * The section extent's end: the next heading of the same or a
 * shallower depth (ALG-060's closure law — the tree walks' own rule),
 * the list end closing the last.
 */
const extentEnd = (rows: readonly MatrixRow[], start: number, depth: number): number => {
  for (let j = start + 1; j < rows.length; j += 1) {
    const candidate = rows[j]
    if (candidate !== undefined && candidate.kind === 'heading' && candidate.depth <= depth) {
      return j
    }
  }
  return rows.length
}

/**
 * The plan for a heading row (D-441 reading 2's section arms): one
 * sibling step, levels untouched. UP finds the previous sibling
 * extent [s, b) by walking the parent scope's child extents (an
 * extent starts at its root — an instruction leaf or a heading whose
 * subtree closes at the next same-or-shallower heading) and plans the
 * gap right before it: `after_item` of the row preceding the extent,
 * or the `root` arm when that gap is the list top (a second-or-later
 * root-scope section — the drag's header-drop outcome, the ALG-062
 * fits-check riding it). DOWN finds the next sibling extent and plans
 * the gap right after it (`after_item` of the extent's last row — any
 * kind, the wire's own gap semantics). The whole-branch levels never
 * move: `after_item` aligns nothing on the wire, and the `root` arm's
 * level-2 alignment is the identity for a level-2 root (the only
 * root-scope shape a same-depth sibling list can hold).
 */
const planHeadingMove = (
  rows: readonly MatrixRow[],
  row: MatrixHeadingTree,
  direction: RowKeyboardDirection,
): RowKeyboardPlan => {
  const id = matrixRowId(row)
  if (id === undefined) return boundary
  const at = rows.indexOf(row)
  if (at < 0) return boundary
  if (direction === 'up') {
    const parent = parentIndex(rows, at, row.depth)
    // The previous sibling extent: walk the parent scope's extents
    // from its first row; the walk stops at the extent B closes.
    let start = parent + 1
    while (start < at) {
      const root = rows[start]
      if (root === undefined) return boundary
      const rootDepth = root.kind === 'heading' ? root.depth : Number.POSITIVE_INFINITY
      let end = start + 1
      while (end < at) {
        const candidate = rows[end]
        if (
          candidate !== undefined &&
          candidate.kind === 'heading' &&
          candidate.depth <= rootDepth
        ) {
          break
        }
        end += 1
      }
      if (end >= at) break
      start = end
    }
    if (start >= at) return boundary
    if (start === 0) {
      // The gap is the list top: the header-drop outcome. `at > 0`
      // holds here (the first root's walk above answers `boundary`
      // with start === at === 0).
      const bounds = headingBranchLevelBounds(rows).get(row)
      if (bounds === undefined) {
        throw new Error('row-move: no branch-level bounds for a heading row — the walk missed it')
      }
      // ALG-062's whole-branch shape at root depth 0: delta = −min, so
      // the branch fits when max − min ≤ 4. Provably always true over
      // the domain's depth 0–4 lists (the drag planner's header-arm
      // posture); still computed from the data.
      const fits = bounds.max - bounds.min <= 4
      return fits
        ? { ok: true, kind: 'heading', id, target: { mode: 'root' } }
        : { ok: false, reason: 'level-bounds' }
    }
    const before = rows[start - 1]
    if (before === undefined) return boundary
    const targetId = matrixRowId(before)
    if (targetId === undefined) return boundary
    return { ok: true, kind: 'heading', id, target: { mode: 'after_item', id: targetId } }
  }
  // DOWN: the branch's own extent closes at `close`; the next sibling
  // extent starts there and runs to its own closure. The closer must
  // be a sibling (deeper than B's parent) — a same-or-shallower-than-
  // parent heading closes an ANCESTOR's section, and B has no next
  // sibling.
  const close = extentEnd(rows, at, row.depth)
  if (close >= rows.length) return boundary
  const closer = rows[close]
  if (closer === undefined || closer.kind !== 'heading') return boundary
  const parent = parentIndex(rows, at, row.depth)
  const parentRow = parent >= 0 ? rows[parent] : undefined
  if (parentRow !== undefined && parentRow.kind === 'heading' && closer.depth <= parentRow.depth) {
    return boundary
  }
  const siblingEnd = extentEnd(rows, close, closer.depth)
  const last = rows[siblingEnd - 1]
  if (last === undefined) return boundary
  const targetId = matrixRowId(last)
  if (targetId === undefined) return boundary
  return { ok: true, kind: 'heading', id, target: { mode: 'after_item', id: targetId } }
}

/**
 * The keyboard move's pre-send plan (the module's ONE semantic entry,
 * `planRowMove`'s twin): `row` must be a member of both lists (the
 * identity law — the caller renders what it passes); the seed world's
 * id-less rows answer `boundary` on every arm.
 */
export const planRowKeyboardMove = (
  rows: readonly MatrixRow[],
  visible: readonly MatrixRow[],
  row: MatrixRow,
  direction: RowKeyboardDirection,
): RowKeyboardPlan => {
  if (row.kind === 'instruction') return planInstructionMove(rows, visible, row, direction)
  return planHeadingMove(rows, row, direction)
}

/** Both directions' plans for one rendered row. The grid's per-row
 *  DISABLE facts derive from this map at render time (the D-341
 *  reading-2 posture: the disable states are render facts over the
 *  full list, never click-time computations); the DISPATCH does not
 *  consume the map — it re-plans from the live lists at press time,
 *  so a stale rendered row object cannot send a stale target (a row
 *  gone from the list answers `boundary`). */
export type RowKeyboardMoveFacts = { readonly up: RowKeyboardPlan; readonly down: RowKeyboardPlan }

/**
 * The facts for every VISIBLE row (only rendered rows carry command
 * buttons), keyed by row identity within the passed arrays — the
 * membership walk's own contract. Re-derived on every list
 * replacement (the spec's refresh clause: every order mutation swaps
 * the arrays). Complexity, stated (rule 6): O(v·n) — v rendered rows,
 * n the full list; bounded by the L dataset's ~1100 + ~100 rows.
 */
export const rowKeyboardMoveFacts = (
  rows: readonly MatrixRow[],
  visible: readonly MatrixRow[],
): ReadonlyMap<MatrixRow, RowKeyboardMoveFacts> => {
  const facts = new Map<MatrixRow, RowKeyboardMoveFacts>()
  for (const row of visible) {
    facts.set(row, {
      up: planRowKeyboardMove(rows, visible, row, 'up'),
      down: planRowKeyboardMove(rows, visible, row, 'down'),
    })
  }
  return facts
}

/**
 * The keyboard move's dispatch (the drag's `dispatchRowDrop` twin,
 * D-441 reading 4): plan; the boundary returns without a send; the
 * `level-bounds` refusal shows the shared composed envelope; a valid
 * plan sends through the kind's action and a wire refusal shows ITS
 * envelope verbatim (a non-envelope rejection is a wiring bug — the
 * null error folds nothing, the family's posture); a committed move
 * answers true — the grid then settles the move (the focus restore
 * and the announcement are the grid's seat: the lists, the scroll,
 * the live region and the DOM live there; the announcement's
 * position fact needs the post-reload index, which only exists after
 * the grid's own re-render). An `undefined` actions owner with a
 * served move is the mount-time wiring bug — throws (the T-173
 * loudness), never an inert press.
 */
export const dispatchRowKeyboardMove = async (
  rows: readonly MatrixRow[],
  visible: readonly MatrixRow[],
  actions: RowMoveActions | undefined,
  showRefusal: (error: AppErrorWire) => void,
  row: MatrixRow,
  direction: RowKeyboardDirection,
): Promise<boolean> => {
  const plan = planRowKeyboardMove(rows, visible, row, direction)
  if (!plan.ok) {
    if (plan.reason === 'level-bounds') showRefusal(levelBoundsRefusal())
    return false
  }
  if (actions === undefined) {
    throw new Error('row-move: a served keyboard move outside the matrix actions provider')
  }
  const outcome =
    plan.kind === 'instruction'
      ? await actions.row.move(plan.id, plan.target)
      : await actions.heading.move(plan.id, plan.target)
  if (!outcome.ok) {
    if (outcome.error !== null) showRefusal(outcome.error)
    return false
  }
  return true
}
