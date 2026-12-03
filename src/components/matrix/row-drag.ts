// The library rows' drag-and-drop mechanics (T-198, LIB-003/004,
// LIB-032/034, MAIN-018/019, ALG-060/062; D-398): the pure drop PLAN,
// the drop-site resolution and the sortablejs instance factory — the
// matrix family's second drag module beside column-drag.ts (the
// columns' native DnD; the rows ride sortablejs per the card's owner
// ruling, D-398 reading 1).
//
// THE SHAPE OF A DROP (D-398 reading 2). The instance runs
// `sort: false`: sortablejs's inline insertion is refused inside the
// list (verified: `canSort = options.sort` — sortable.esm.js line
// 1632), so the dragged element never leaves the Vue-owned DOM and the
// virtualized window is never reordered behind the keyed patch. The
// semantic target resolves from the drop COORDINATES through
// `document.elementFromPoint` — the drag image has
// `pointer-events: none` (line 1549) so it never shadows the hit — up
// to the row under the pointer (the grid's aria-rowindex resolution
// law) or the library column header. The drag carries IDS, never
// indices (the D-366 reading-5 rule); every plan reads the FULL row
// list (the T-197 discipline: tree facts from `props.rows`, never the
// search/collapse window).
//
// THE FOUR OUTCOMES (LIB-032) come out of `planRowMove` as the REAL
// wire contract — the semantic `MoveTarget` of §7.10 `items_move`
// (bindings.ts, T-330/D-191): an instruction on an instruction row →
// `after_item`; an instruction on a heading → `into_heading`; a
// section on a heading → `into_heading` (the last child); a section on
// the library column header → `root`. The pre-send blocks: a drop into
// the dragged branch's own range (ALG-060's closure walk — the branch
// ends before the next same-or-shallower heading), and the ALG-062
// whole-branch level alignment — VERIFIED pre-send, never applied
// client-side: the target's depth + 1 (0 for the header) fixes the
// branch root's new depth, the same delta moves every branch heading,
// and any new depth outside 0–4 (levels 2–6) refuses as
// `level-bounds`. The wire does the real shift (ALG-062) and the
// store's gated reload serves the truth; the frontend check is the
// seat, the backend's E_VALIDATION the defensive backstop (the T-197
// posture).
//
// The refusals: `level-bounds` renders through the ONE house alert —
// the composed envelope carries the DEDICATED per-class catalog key
// (`errors.heading_level_bounds`, D-440; reading (а): the
// `errors.validation.<member>` family shape is structurally
// impossible beside the string `errors.validation` — the installed
// vue-i18n resolver cannot resolve a child under a string node — so
// the key joins the `errors.*` per-code namespace instead). The
// wire's defensive backstop answers the SAME key since the
// backend+mock adoption landed (D-451/T-503: items_move's
// alignment arm, one coordinated change) — those envelopes read
// the same bounds title, and the shift/change-level arms answer
// their own family members. The
// settings store's EMPTY_CHANGES_ERROR precedent holds for the rest
// of the shape (a pre-empted refusal in the producer's own
// vocabulary, class-level params only — no user content, rule 8);
// `self-drop` and `invalid-target` stay silent — the snap-back is the
// rejection feedback (D-398 reading 4).
import Sortable from 'sortablejs'
import type { AppErrorWire } from '../../ipc'
import type { CatalogKey } from '../../i18n'
import type { MoveTarget } from '../../ipc/contract'
import type { MatrixRow } from './tree'
import { headingBranchLevelBounds, matrixRowId } from './tree'

/**
 * The ALG-062 bounds refusal's dedicated catalog key (D-440): the
 * display copy lives at `errors.heading_level_bounds` ("The move was
 * refused: a heading in the branch would leave heading levels 2 to
 * 6."). Typed `CatalogKey`, so a typo or a catalog rename fails
 * `vue-tsc` — the key strings are a contract with the locale file.
 * The mock's and backend's wire answers carry the SAME key since
 * their coordinated per-class adoption (D-451/T-503); this constant
 * is the client composition's own fact, the wire arms their own.
 */
const HEADING_LEVEL_BOUNDS_KEY: CatalogKey = 'errors.heading_level_bounds'

/** Where the pointer landed (the resolved drop site). A row site
 *  carries the row object — the grid's own `visibleRows` member, the
 *  same object identity the full list holds. */
export type RowDropSite =
  { readonly kind: 'row'; readonly row: MatrixRow } | { readonly kind: 'library-header' }

/** Why a drop is refused pre-send. `level-bounds` is the shown one
 *  (ALG-062); the other two stay silent. */
export type RowMoveRefusal = 'self-drop' | 'invalid-target' | 'level-bounds'

/** The plan's answer: the semantic wire target plus the dragged row's
 *  kind (the dispatch's `row.move`/`heading.move` split), or the
 *  refusal reason. */
export type RowMovePlan =
  | {
      readonly ok: true
      readonly kind: 'instruction' | 'heading'
      readonly target: MoveTarget
    }
  | { readonly ok: false; readonly reason: RowMoveRefusal }

/**
 * ALG-060's closure walk, as an identity question: does the heading
 * with `targetId` sit inside the dragged branch's own range? The
 * branch starts at the dragged heading and runs to — not including —
 * the next heading of the same or a shallower depth (the table end
 * closes the last); EVERY row in the range counts, hidden and
 * collapsed included (the membership walk's law, tree.ts). Identity
 * (`row === dragged`) is the law: the plan always reads the same array
 * the caller renders. Linear, one pass.
 */
const branchContains = (
  rows: readonly MatrixRow[],
  dragged: MatrixRow & { readonly kind: 'heading' },
  targetId: string,
): boolean => {
  let inside = false
  for (const row of rows) {
    if (!inside) {
      if (row === dragged) {
        inside = true
        if (matrixRowId(row) === targetId) return true
      }
      continue
    }
    if (row.kind === 'heading' && row.depth <= dragged.depth) return false
    if (matrixRowId(row) === targetId) return true
  }
  return false
}

/**
 * ALG-062's pre-send check: does the branch fit at the new root depth?
 * The branch's depth bounds (tree.ts's walk — an entry exists for
 * every heading of the passed list, so a miss is a wiring bug and
 * throws) shift by `delta = newRootDepth − min`; the whole-branch rule
 * holds when the shallowest stays at 0 (level 2) or deeper and the
 * deepest stays at 4 (level 6) or shallower. `min` IS the dragged
 * root's own depth (ALG-060 keeps every member strictly deeper — the
 * D-385 verified reading), so the delta moves every branch heading by
 * the same amount, which is exactly the wire's alignment shape.
 */
const branchFitsAt = (
  rows: readonly MatrixRow[],
  dragged: MatrixRow & { readonly kind: 'heading' },
  newRootDepth: number,
): boolean => {
  const bounds = headingBranchLevelBounds(rows).get(dragged)
  if (bounds === undefined) {
    throw new Error('row-drag: no branch-level bounds for a heading row — the walk missed it')
  }
  const delta = newRootDepth - bounds.min
  return bounds.min + delta >= 0 && bounds.max + delta <= 4
}

/**
 * The drop's pre-send plan (the module's ONE semantic entry). Refusal
 * arms, in order: the dragged id names no row of the list (a stale
 * drag — the list changed mid-drag) → `invalid-target`; for an
 * INSTRUCTION the header is not an outcome (and a seed-world site row
 * names no target) → `invalid-target`, a heading row names that
 * section's end (`into_heading` — LIB-032's second outcome) and an
 * instruction row names the gap right after itself (`after_item`, its
 * own row the silent no-op block); for a SECTION an instruction row is
 * not an outcome → `invalid-target`; the self arms (a section onto its
 * own root or descendant — ALG-060) → `self-drop`; a section drop
 * whose whole-branch alignment would leave 2–6 (ALG-062) →
 * `level-bounds`. The header arm's check is computed like the heading
 * arm's, not assumed: at root depth 0 the delta is `−min` and
 * `max − min ≤ 4` holds for every depth-bounded list — provably always
 * legal, still computed from the data.
 */
export const planRowMove = (
  rows: readonly MatrixRow[],
  draggedId: string,
  site: RowDropSite,
): RowMovePlan => {
  const dragged = rows.find((row) => matrixRowId(row) === draggedId)
  if (dragged === undefined) return { ok: false, reason: 'invalid-target' }

  if (dragged.kind === 'instruction') {
    // The instruction's two arms: the header is not an outcome; a
    // heading names its section's end; an instruction row names the
    // gap right after itself (its own row is the silent no-op block).
    if (site.kind === 'library-header') return { ok: false, reason: 'invalid-target' }
    const targetId = matrixRowId(site.row)
    if (targetId === undefined) return { ok: false, reason: 'invalid-target' }
    if (site.row.kind === 'heading') {
      return { ok: true, kind: 'instruction', target: { mode: 'into_heading', id: targetId } }
    }
    if (site.row === dragged) return { ok: false, reason: 'self-drop' }
    return { ok: true, kind: 'instruction', target: { mode: 'after_item', id: targetId } }
  }

  if (site.kind === 'library-header') {
    return branchFitsAt(rows, dragged, 0)
      ? { ok: true, kind: 'heading', target: { mode: 'root' } }
      : { ok: false, reason: 'level-bounds' }
  }
  if (site.row.kind !== 'heading') return { ok: false, reason: 'invalid-target' }
  const targetId = matrixRowId(site.row)
  if (targetId === undefined) return { ok: false, reason: 'invalid-target' }
  if (branchContains(rows, dragged, targetId)) return { ok: false, reason: 'self-drop' }
  return branchFitsAt(rows, dragged, site.row.depth + 1)
    ? { ok: true, kind: 'heading', target: { mode: 'into_heading', id: targetId } }
    : { ok: false, reason: 'level-bounds' }
}

/**
 * The pre-send ALG-062 refusal, composed at the seam (the settings
 * store's EMPTY_CHANGES_ERROR precedent, D-398 reading 4): the
 * dedicated per-class key (D-440 — the catalog's display copy, the
 * client-owned fact, identical in mock-run and backend-run) plus the
 * wire's class-level params shape — `field: 'heading_level'` + the
 * reason sentence, no index diagnostics (the client cannot know the
 * wire's row positions), no user content (rule 8). The wire's own
 * backstop envelope answers the SAME key since the coordinated
 * backend+mock adoption (D-451); its params twin is pinned in the
 * mock (commands.ts) and here.
 */
export const levelBoundsRefusal = (): AppErrorWire => ({
  code: 'E_VALIDATION',
  message_key: HEADING_LEVEL_BOUNDS_KEY,
  params: {
    field: 'heading_level',
    reason: 'the whole branch was refused because a heading would leave 2 to 6',
  },
  details: null,
})

/** The move sends' answer (the actions pair's WriteOutcome shape). */
export type RowMoveOutcome =
  { readonly ok: true } | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * The actions pair `dispatchRowDrop` sends through — the structural
 * slice of MatrixActions this module consumes (the grid passes its
 * injected owner; undefined on bare mounts — the seed world never
 * dispatches, seed rows are not draggable items).
 */
export type RowMoveActions = {
  readonly row: {
    readonly move: (instructionId: string, target: MoveTarget) => Promise<RowMoveOutcome>
  }
  readonly heading: {
    readonly move: (headingId: string, target: MoveTarget) => Promise<RowMoveOutcome>
  }
}

/**
 * The drop's dispatch (the factory's onEnd lands here; the grid wires
 * it): plan the drop; the silent refusals return without a send; the
 * `level-bounds` refusal shows the composed envelope through
 * `showRefusal`; a valid plan sends through the kind's action and a
 * wire refusal shows ITS envelope verbatim (a non-envelope rejection
 * is a wiring bug — the null error folds nothing, the family's
 * posture). An `undefined` actions owner with a served drop is the
 * mount-time wiring bug — throws (the T-173 loudness), never an
 * inert drop.
 */
export const dispatchRowDrop = async (
  rows: readonly MatrixRow[],
  actions: RowMoveActions | undefined,
  showRefusal: (error: AppErrorWire) => void,
  draggedId: string,
  site: RowDropSite,
): Promise<void> => {
  const plan = planRowMove(rows, draggedId, site)
  if (!plan.ok) {
    if (plan.reason === 'level-bounds') showRefusal(levelBoundsRefusal())
    return
  }
  if (actions === undefined) {
    throw new Error('row-drag: a served drop outside the matrix actions provider')
  }
  const outcome =
    plan.kind === 'instruction'
      ? await actions.row.move(draggedId, plan.target)
      : await actions.heading.move(draggedId, plan.target)
  if (!outcome.ok && outcome.error !== null) showRefusal(outcome.error)
}

/**
 * The drop-site resolution (the factory's hit-test seam, tested
 * directly — happy-dom has no layout, so the spec substitutes
 * `document.elementFromPoint`). The header is checked FIRST (the
 * header row is itself a `role="row"` — the walk must not read it);
 * rows resolve inside the body only. Null — the pointer left the
 * grid's surfaces (the drop outside cancels the move).
 */
export const resolveDropSite = (
  elementFromPoint: (x: number, y: number) => Element | null,
  x: number,
  y: number,
  host: RowDragHost,
): RowDropSite | null => {
  const hit = elementFromPoint(x, y)
  if (hit === null) return null
  if (host.isLibraryHeader(hit)) return { kind: 'library-header' }
  const rowEl = hit.closest('.grid-body [role="row"]')
  if (rowEl === null) return null
  const row = host.rowAt(rowEl)
  return row === undefined ? null : { kind: 'row', row }
}

/** The DOM facts the factory needs from the grid (the grid owns the
 *  row list and the header; this module owns the drag mechanics — the
 *  column-drag module posture). */
export interface RowDragHost {
  /** The full row a rendered row element presents (the grid's
   *  aria-rowindex resolution law); undefined when the element is not
   *  a body row of this grid. */
  rowAt(element: Element): MatrixRow | undefined
  /** Whether the element is (inside) the library column header. */
  isLibraryHeader(element: Element): boolean
}

/**
 * The drag-start handle selector (the factory's `handle` option): the
 * row fragments' name cell — the row's identity column, the project
 * cells being assignment controls. The class is OWNED by the row
 * fragments (`MatrixHeadingRow.vue`/`MatrixInstructionRow.vue` render
 * it); this constant is the one cross-module contract naming it — a
 * rename there must move this constant (the round-1 P3-4; the spec's
 * handle-DOM pin ties the pair to the rendered markup).
 */
export const ROW_DRAG_HANDLE = '.c-name'

/**
 * The pointer coordinates of a sortable end event: the mouse's
 * clientX/clientY, the touch's `changedTouches[0]` (the touchend's
 * position — sortable's own `drop()` helper reads the same member,
 * sortable.esm.js line 2630). The `as MouseEvent` tail is the
 * narrowing completion, not a claim: the TouchEvent arm returned
 * above whenever `changedTouches` carried a point.
 */
const endCoordinates = (
  event: MouseEvent | TouchEvent,
): { readonly x: number; readonly y: number } => {
  const touch = 'changedTouches' in event ? event.changedTouches[0] : undefined
  if (touch !== undefined) return { x: touch.clientX, y: touch.clientY }
  return { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY }
}

/**
 * Creates the rows' sortable instance on the grid body (ONE per grid,
 * destroyed with it — the instance-ownership rule, the floating-layer
 * posture). The options (D-398 reading 2): `sort: false` — the
 * dragged element never leaves the list, the virtualization window is
 * never DOM-reordered; the drag starts only from the name cell (the
 * ROW_DRAG_HANDLE contract — the project cells are assignment
 * controls), never from a control inside it (`filter` with
 * `preventOnFilter: false` keeps the buttons' and inputs' native
 * gestures); only rows carrying the served id are items (the
 * `.row-draggable` class the grid puts on them — the seed world
 * renders none, the D-334 unfed-seam posture); no FLIP animation (the
 * absolute-positioned rows have no flow to animate). The drop resolves
 * through the host and lands in `dispatch` with the dragged id.
 *
 * The instance also answers `isDragging()` — the live-drag fact the
 * grid's header drop arm consumes (the round-1 P2-1): sortable binds
 * `dragover` on its container alone, so the library column header —
 * OUTSIDE the body — never sees a preventDefault and the browser
 * refuses drops over the one surface LIB-032's fourth outcome names.
 * The grid preventDefaults header dragovers exactly while this fact
 * is true, so a row drag makes the header a legal drop surface (the
 * real `drop` fires and sortable's end event carries the drop's own
 * coordinates) and every other drag (a project column, an OS file)
 * keeps the header's default refusal.
 */
export const createRowDrag = (
  container: HTMLElement,
  host: RowDragHost,
  dispatch: (draggedId: string, site: RowDropSite) => void,
): { destroy(): void; isDragging(): boolean } => {
  let dragging = false
  const instance = new Sortable(container, {
    sort: false,
    animation: 0,
    draggable: '.row-draggable',
    handle: ROW_DRAG_HANDLE,
    filter: 'button, input, select, textarea',
    preventOnFilter: false,
    ghostClass: 'row-drag-ghost',
    chosenClass: 'row-drag-chosen',
    dragClass: 'row-dragging',
    onStart: () => {
      dragging = true
    },
    onEnd: (event) => {
      dragging = false
      // The cancel gate (the round-2 P2-1): sortable routes BOTH the
      // accepted `drop` and the canceled/refused `dragend` into the
      // same `_onDrop` (`handleEvent` — sortable.esm.js 2048–2053) and
      // dispatches `end` with that same native event (2019–2026). A
      // cancel must never land the write: a `dragend` carries the LAST
      // pointer position on the Chromium-class runtimes (Tauri's
      // WebView2 among them — the same runtime-diversity class the
      // header arm's fix cites), so the coordinates below would
      // resolve a valid target from an Escape or a release outside the
      // window. The accepted arms keep their own types — the native
      // `drop` (armed by the container's and the header's dragover
      // preventDefaults) and the fallback paths' pointerup / touchend /
      // mouseup — so only the cancel class is filtered here.
      const type = event.originalEvent.type
      if (type === 'dragend' || type === 'pointercancel' || type === 'touchcancel') return
      const row = host.rowAt(event.item)
      const draggedId = row === undefined ? undefined : matrixRowId(row)
      if (draggedId === undefined) return
      const { x, y } = endCoordinates(event.originalEvent)
      const site = resolveDropSite((px, py) => document.elementFromPoint(px, py), x, y, host)
      if (site === null) return
      dispatch(draggedId, site)
    },
  })
  return {
    destroy: () => instance.destroy(),
    isDragging: () => dragging,
  }
}
