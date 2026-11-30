// The column drag's mechanics (T-179, PRJ-019/020; D-366 readings 4–6):
// the native HTML5 drag of a project column header, as a plain module —
// the header source stays free of owned reactive state (the
// floating-owner.spec structural needle), and the browser guarantees
// one drag at a time, so the bookkeeping below is a module singleton
// (the D-294 posture). The drag carries IDS, never indices: the drop
// target derives the placement from ids against the store's full
// active list, so a scroll mid-drag (the colVirt window re-rendering)
// cannot corrupt it — an unrendered column is simply not a target, and
// nothing can drop into the void (D-366 reading 5).
//
// The drop is side-aware (the standard convention): the pointer's half
// of the target — left half = insert before it, right half = after —
// so every visible drop gesture does something sensible (no dead zone
// on the immediate-right-neighbor drop). The feedback is DOM-transient:
// `.drag-source` marks the dragged header, `.drop-before` /
// `.drop-after` the hovered one with the edge line on that side
// (matrix-columns.css); the classes are classList facts cleared on
// drop/dragend — no app state, nothing to fold or restore.

/** The private drag payload type: a non-renderable MIME name no OS
 *  drag carries, so a file or a text selection never arms a column
 *  drop (the hover/drop guards check it; D-366 reading 4). */
export const COLUMN_DRAG_TYPE = 'application/x-eunomia-project-column'

/** The dragged column's project id while a drag is live; null between
 *  drags. One drag at a time (browser-guaranteed). */
let draggingId: string | null = null

/** The last element the hover painted, with the side class it got;
 *  cleared by the drop or the dragend — a cancelled drag (Escape) must
 *  not leave the class on. */
let hoverEl: Element | null = null

/** The id the live drag carries, for the self-hover guard. */
export const draggedColumnId = (): string | null => draggingId

/**
 * Whether the live PRESS started inside a BUTTON (the round-1 P1
 * fix, D-366's corrected reading 4): the real browser's `dragstart`
 * carries the DRAG SOURCE element as its target — the draggable
 * ancestor, never the pressed button — so the button origin is only
 * observable at press time. The header stashes the pointerdown fact
 * here; `beginColumnDrag` reads and clears it. One press at a time,
 * the same singleton discipline (every dragstart is preceded by its
 * own pointerdown, so the stash is always overwritten before it is
 * read; the dragend clears it for good measure).
 */
let pressInButton = false

/** The press arm (the header's `pointerdown`): stashes whether the
 *  press started inside a button — the icon trio and the D-09 pair
 *  keep their gestures (a press-and-move on a button is not a
 *  column drag). */
export function noteColumnPress(event: PointerEvent | MouseEvent): void {
  pressInButton = (event.target as Element | null)?.closest?.('button') !== null
}

/** The pointer's half of the element: the left half inserts before
 *  the target, the right half after it (the standard convention). An
 *  unmeasurable element (a zero rect) decides by `clientX < left` —
 *  deterministic either way. */
function dropSide(event: DragEvent, el: Element): 'before' | 'after' {
  const rect = el.getBoundingClientRect()
  return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
}

const SIDE_CLASSES: Readonly<Record<'before' | 'after', string>> = {
  before: 'drop-before',
  after: 'drop-after',
}

function paintHover(el: Element, side: 'before' | 'after'): void {
  if (el !== hoverEl) {
    hoverEl?.classList.remove(SIDE_CLASSES.before, SIDE_CLASSES.after)
    hoverEl = el
  }
  // Idempotent repaint: a side flip on the same target swaps the
  // classes (the synchronous remove+add repaints nothing in between).
  el.classList.remove(SIDE_CLASSES.before, SIDE_CLASSES.after)
  el.classList.add(SIDE_CLASSES[side])
}

/**
 * Starts the drag from a header (its `dragstart`). A drag whose PRESS
 * started inside a button is cancelled — see `noteColumnPress` (the
 * real browser's dragstart target is the source element, so the
 * origin rides the press stash, not the event). The cancel keeps the
 * button's own gesture: a cancelled dragstart aborts the drag
 * operation, the click sequence proceeds.
 */
export function beginColumnDrag(event: DragEvent, projectId: string): void {
  if (pressInButton) {
    pressInButton = false
    event.preventDefault()
    return
  }
  draggingId = projectId
  event.dataTransfer?.setData(COLUMN_DRAG_TYPE, projectId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  ;(event.currentTarget as Element | null)?.classList.add('drag-source')
}

/**
 * The hover arm (a header's `dragover`): answers whether THIS header
 * accepts the drop — only our own drag, never the source itself (the
 * no-drop glyph over the dragged column). When accepted, the default
 * is prevented (the drop becomes possible), `dropEffect` reads
 * 'move', and the hovered element paints the side's class
 * (`.drop-before` / `.drop-after`).
 */
export function hoverColumnDrop(event: DragEvent, targetProjectId: string): boolean {
  const types = event.dataTransfer?.types
  if (types === undefined || !types.includes(COLUMN_DRAG_TYPE)) return false
  if (draggingId === null || draggingId === targetProjectId) return false
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  const el = event.currentTarget as Element | null
  if (el !== null) paintHover(el, dropSide(event, el))
  return true
}

/**
 * The hover's leave arm (a header's `dragleave`): un-paints unless the
 * pointer moved onto a DESCENDANT of this header (a child's boundary
 * fires a bubbling leave; the next dragover on this element repaints
 * anyway).
 */
export function leaveColumnHover(event: DragEvent): void {
  const el = event.currentTarget as Element | null
  if (el === null || el !== hoverEl) return
  const related = event.relatedTarget as Node | null
  if (related !== null && el.contains(related)) return
  el.classList.remove(SIDE_CLASSES.before, SIDE_CLASSES.after)
  hoverEl = null
}

/** The drop's answer: the dragged column's id and the pointer's side
 *  at the drop moment, or null when this element was not an armed
 *  target (a foreign drag — the browser's default must stay intact
 *  for it, so the caller checks `hoverColumnDrop` first). */
export type ColumnDrop = { readonly id: string; readonly side: 'before' | 'after' }

/**
 * The drop arm (a header's `drop`): the dragged id plus the side.
 * Clears the hover bookkeeping; the dragend's cleanup finishes the
 * rest.
 */
export function takeColumnDrop(event: DragEvent): ColumnDrop | null {
  const el = event.currentTarget as Element | null
  const id = event.dataTransfer?.getData(COLUMN_DRAG_TYPE) ?? ''
  if (el !== null) el.classList.remove(SIDE_CLASSES.before, SIDE_CLASSES.after)
  if (hoverEl === el) hoverEl = null
  return id === '' ? null : { id, side: el === null ? 'before' : dropSide(event, el) }
}

/**
 * Ends the drag (the source header's `dragend` — it fires after the
 * drop AND after a cancel): all bookkeeping and the paint go. The id
 * stays readable until the NEXT dragstart (the drop already consumed
 * it); the null reset happens here so a drag that never began cannot
 * leak a stale id into the guards.
 */
export function endColumnDrag(event: DragEvent): void {
  ;(event.currentTarget as Element | null)?.classList.remove('drag-source')
  hoverEl?.classList.remove(SIDE_CLASSES.before, SIDE_CLASSES.after)
  hoverEl = null
  draggingId = null
  pressInButton = false
}
