<script setup lang="ts">
// The matrix grid (T-169, MAIN-010, NFR-017/NFR-019/NFR-022, §12.2):
// the assignment matrix's CONTAINER — the body of the old shell
// MatrixFrame (T-363/T-364) moved here per the 2026-11-26
// architecture review (L3/H2): the shell keeps the window region and
// layout (MatrixFrame.vue is now a slim <main> hosting this
// component), and the matrix family owns its container.
//
// VIRTUALIZATION. Rows and project columns both virtualize through
// @tanstack/vue-virtual (the card's ruling; 3.13.54 / virtual-core
// 3.19.13, verified against the installed sources). The L data set
// (§12.2: 500 projects × 1000 instructions + 100 headings) renders
// only the visible window — the DOM-budget target "no more than 3000
// matrix DOM nodes" is a test oracle here (MatrixGrid.spec.ts counts
// the real DOM), not an assumption.
//
// LAYOUT (one scroll element, sticky pins):
//   <div role=grid> (the scroller, focusable — the WAI-ARIA grid
//     pattern's focusable grid; the region <main> is not)
//     <div role=rowgroup .grid-head>   — position: sticky; top: 0
//       <div role=row .grid-headrow>   — the pinned header row
//         the two pinned corner headers (sticky left, in flow) +
//         the visible ProjectColumnHeaders in flow (flex margins:
//         the window's first carries the pinned-strip offset), so
//         their two-line content sizes the row like the reference's
//         th did
//     <div role=rowgroup .grid-body>   — the spacer: full height/width
//       <div role=row .matrix-row> ×window — absolute at the row's
//         offset; the pinned pair in flow (sticky left) + MatrixCell
//         per VISIBLE column (absolute at the column's content x)
//
// The margins the two virtualizers need follow from that shape, both
// CONSTANTS (no measurement machinery anywhere):
//   - rows: scrollMargin 0. The header rowgroup sits IN FLOW above
//     the body spacer, so body row i lives at content y = headerH +
//     i·28 while the virtualizer thinks it lives at i·28 — and that
//     constant headerH skew is exactly right: the sticky header
//     covers the top headerH px of the viewport, the first rendered
//     row starts precisely below it, and the same headerH renders
//     past the bottom edge as free overscan (~1.5 rows).
//   - columns: scrollMargin PINNED_W. The sticky check+name cells
//     occupy the left 340 px of every row in flow, so project column
//     c lives at content x = 340 + c·150.
//
// THE UNMEASURED FALLBACK. Until the scroll element reports a
// non-zero viewport the virtualizers return no items (virtual-core's
// calculateRange: outerSize 0 → null range — verified in the
// installed sources). A container with no layout facts (component
// tests, detached/hidden frames) renders the bounded conservative
// top window instead (FALLBACK_ROWS/COLS) — the bare-mounted frames
// of the specs and the DEV gallery must still show their rows, and a
// detached container must not mount the whole matrix. Production
// measures synchronously on mount, so the window shows at most one
// frame.
//
// THE FLOATING LAYER (T-368/D-294): the grid is the matrix family's
// layer OWNER now — it creates an INSTANCE owner (two grids on one
// page cannot render each other's layer; a grid unmount tears its
// owner's state and listeners down with it), provides it through the
// typed FloatingLayerKey, and mounts the ONE MatrixFloatingLayer host
// in its ROOT — outside the scroller and the virtual windows, so
// virtualization can never unmount an open layer (the whole point of
// the single owner). The owner's own scroll policy closes a layer
// whose trigger left the viewport/document; this grid adds the
// container-side heal D-294 reading 6 assigned to T-169: when a
// re-render (a search shrink, a window slide without a scroll event)
// unmounts an open layer's trigger, the layer closes immediately
// instead of stranding until the next scroll.
//
// A11Y (NFR-022): the grid is role=grid with aria-rowcount/
// aria-colcount (the searched slice + the header row; the project
// columns + the pinned pair); every row carries aria-rowindex and
// every cell aria-colindex — the explicit indices replace the
// missing DOM rows/columns of the virtual windows (the ARIA grid
// pattern's virtualization clause). The old table semantics map
// 1:1: the instruction name cell is role=rowheader (was `th
// scope="row"`), project cells role=gridcell (was `td`), the header
// cells role=columnheader (was `th scope="col"`); a heading row's
// fill cell spans all columns with aria-colspan. The row height is
// MAIN-010's 28 px floor, rendered exactly (grid-metrics).
//
// KEYBOARD (T-175, §11.3, MAIN-010, D-329): the grid is the
// navigation's owner. The roving tabindex rides the CELL ROOTS —
// exactly one assignment cell carries tabindex=0 (the focused one,
// resolved to the first navigable cell whenever the identity is
// unset or filtered away), the rest −1 — while the region keeps its
// own tabindex=0 (the ARIA pattern's focusable grid; a Tab outside
// the windows still reaches it). ONE delegated keydown claims the
// four arrows, only from the region, a cell root or the cell's
// assign checkbox: Up/Down walk the visible instruction rows in the
// same navigable column, Left/Right walk the navigable columns in
// the same row (a column whose derived cell state is unavailable is
// SKIPPED — the row-8 law read through deriveCellState, never
// re-derived), heading and filtered rows are skipped by
// construction, and an edge press is consumed without wrapping.
// Each move scrolls both virtualizers to the focused cell
// (scrollToIndex, align auto — an in-window item writes the current
// offset, no event storm; an out-of-window item lands the window —
// MAIN-010), and a post-flush watcher on [focus, rowWindow,
// colWindow] lands/restores DOM focus on the focused cell's element
// once it materializes (a scroll re-render, a virtualization remount)
// — focus-only, never yanking a deliberate focus outside the grid.
// Shift+↑/↓ is the row-range gesture: the anchor (grid-local) is set
// lazily at the pre-move focus row, reset by any checkbox click
// inside the grid, and the exact span between the anchor and the
// focus row is written WHOLESALE into the ui owner's selectedRowIds
// (§7.4's set). Plain arrows and Shift+←/→ never touch the selection.
// SINCE T-183 (D-347) the set's own gestures are live here too: the
// per-row checkboxes ride the OPTIONAL selected fact / toggle-select
// event (the row stays container-agnostic — reading 3), and the
// header's select-all derives its checked/indeterminate over the
// VISIBLE instruction rows (the demo's law, app.js 187–188) and
// clicks as a wholesale replacement — unchecked → the visible ids,
// checked or indeterminate → the empty set (reading 2; the DOM's own
// indeterminate-click flips `checked` to true, which IS the
// resolve-partial-to-all arm). SINCE T-453/D-428 every selection
// write and read keys on ui.ts's selectionToken — the served DB-002
// id in the live world, the seed demo's name in its own (the
// collapseToken twin) — so the bulk flow's served seam resolves the
// tokens through the library store's byId. The send-relevant half of
// the keyboard walk is token-keyed too: the range ANCHOR and the
// focused ROW's token (below) resolve the true row even among
// duplicate display names (the round-1 P2-3 / round-2 P2-1
// readings), while the RING itself (focusedCell, D-329) stays the
// grid-local NAME domain — its truth is the DOM, nothing outside the
// grid consumes it, and among identical names it may land on either
// twin (a recorded nuance, not a send fact).
// Escape-from-select is the
// CELL's arm (MatrixCell, D-329 reading 8); Enter/Space remain the
// landed cell rules (T-172/D-314); the select's and the buttons'
// keys stay native (D-318 reading 1).
//
// The UI-012 empty states, the D-14 search slice and the persistent
// live region moved here verbatim from MatrixFrame (T-152/D-14/
// D-259): the grid owns the region's contents now, the shell the
// region itself.
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useVirtualizer, type VirtualItem } from '@tanstack/vue-virtual'
import AppErrorAlert from '../AppErrorAlert.vue'
import ProjectColumnHeader from './ProjectColumnHeader.vue'
import MatrixHeadingRow from './MatrixHeadingRow.vue'
import MatrixInstructionRow from './MatrixInstructionRow.vue'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import HeadingDialog from '../library/HeadingDialog.vue'
import type { HeadingPayload, HeadingResult } from '../library/HeadingDialog.vue'
import { createFloatingLayer, FloatingLayerKey } from './floating'
import { createRowDrag, dispatchRowDrop, type RowDropSite } from './row-drag'
import {
  dispatchRowKeyboardMove,
  rowKeyboardMoveFacts,
  type RowKeyboardDirection,
} from './row-move'
import { deriveCellState } from './cell-state'
import {
  FALLBACK_COLS,
  FALLBACK_ROWS,
  OVERSCAN_COLS,
  OVERSCAN_ROWS,
  PINNED_W,
  PROJ_W,
  ROW_H,
  colX,
  totalHeight,
  totalWidth,
} from './grid-metrics'
import {
  collapseToken,
  headingBranchLevelBounds,
  headingSectionsWithItems,
  matrixRowId,
  type HeadingBranchLevelBounds,
  type MatrixHeadingTree,
  type MatrixInstructionTree,
  type MatrixRow,
} from './tree'
import type { AssignmentCellMatrix, AssignmentMatrix } from '../../stores/library/types'
import type { AppErrorWire } from '../../ipc'
import type { MatrixProject } from '../../stores/projects/types'
import type { GridColumn } from './MatrixInstructionRow.vue'
import type { MatrixRegionError } from './region-error'
import { matrixActionsKey } from '../../stores/matrix/actions'
import { injectMatrixUi, projectToken, selectionToken } from '../../stores/matrix/ui'
import { useDialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The tracked projects: one pinned-width column each — the served
   *  `ProjectColumn`s in the live app (the store feed since T-511),
   *  the seed demo's `Project`s in the gallery and the specs; the
   *  identity keys ride projectToken, never a bare name. */
  readonly projects: readonly MatrixProject[]
  /** The library rows in document order — the mapped served rows in
   *  the live app (served-tree.ts over the library store, T-444) or
   *  the seed demo rows in the gallery and the specs (both worlds
   *  flow through the same MatrixRow union). */
  readonly rows: readonly MatrixRow[]
  /**
   * The assignment cells, keyed by the serving world's own token — the
   * library store's SPARSE id-keyed matrix in the live app since
   * T-512/D-458 (`AssignmentCellMatrix`, cells only where an
   * assignment stands), the seed demo's FULL name-keyed matrix in the
   * gallery and the specs (`AssignmentMatrix`). The row slices below
   * resolve through `selectionToken` (the id-first law: the served id
   * when the row carries one, the display name otherwise), the cells
   * through `projectToken` — one world's vocabulary per feed, never
   * mixed (App.vue's single source); the sparse world's absent pairs
   * default to the store's `NONE_CELL` at the cell resolution.
   */
  readonly assignments: AssignmentMatrix | AssignmentCellMatrix
  /** The region-level error fact (D-439) — the recorded library
   *  write refusals and the two read refusals, resolved in App.vue;
   *  null at rest. Rendered through the ONE house alert beside the
   *  grid's own drag refusal. */
  readonly regionError?: MatrixRegionError | null
}>()

const emit = defineEmits<{ 'add-project': []; 'scan-folder': [] }>()

const { t } = useI18n()

// --- The floating-layer owner (T-368): created here once per grid —
// --- an instance, not the module singleton — provided to every
// --- descendant, rendered by the ONE host in this component's root;
// --- its scope teardown (floating.ts) closes the layer and drops its
// --- listeners with the grid. ---
const layer = createFloatingLayer()
provide(FloatingLayerKey, layer)

const isHeading = (row: MatrixRow): row is MatrixHeadingTree => row.kind === 'heading'
const isInstruction = (row: MatrixRow): row is MatrixInstructionTree => row.kind === 'instruction'

// The matrix's UI state (T-153's owner, D-316): the search query, the
// project filter's conceal set and the collapsed sections are adopted
// from below — injected, never forked by a second useMatrixUi() call.
const ui = injectMatrixUi()

/** True while the library holds at least one instruction row. */
const hasInstructions = computed(() => props.rows.some((row) => row.kind === 'instruction'))

/** The trimmed, lower-cased query; empty when no search is active. */
const query = computed(() => ui.searchQuery.value.trim().toLowerCase())

/** True while a non-blank query is in force. */
const searching = computed(() => query.value !== '')

/**
 * The columns the filter leaves visible (D-14): the served list minus
 * the concealed projects — a READ-ONLY derivation, never a mutation
 * and never a command (the AC). The identity token is the serving
 * layer's own key through ui.ts's `projectToken` (the id-first law:
 * the store's DB-002 id in the live world since T-511, the seed demo's
 * name in its own); the writer (AppToolbar's select) faces the same
 * list, so the tokens cannot mix worlds.
 */
const visibleProjects = computed<readonly MatrixProject[]>(() => {
  const hidden = ui.hiddenProjectIds.value
  if (hidden.size === 0) return props.projects
  return props.projects.filter((project) => !hidden.has(projectToken(project)))
})

/**
 * The column's served id (T-511): the header's served seam prop — the
 * identity its live flows (preview, bulk, order, D-09 pair, settings
 * pencil) address the wire by. The seed demo's `Project` carries no id
 * and feeds no header (the bare-mount inert posture); the store's
 * `ProjectColumn` always does.
 */
const projectIdOf = (project: MatrixProject): string | undefined =>
  'id' in project ? project.id : undefined

/**
 * The rows the grid presents. Nothing — while the region shows one of
 * the two library states (no project columns, or a library without
 * instructions: the state owns the region, the D-259 reading). Without
 * a query — every row the hidden gate and no collapsed section
 * conceals: a heading is visible unless a STRICT ancestor heading is
 * collapsed (its own collapsedness conceals its descendants, not
 * itself), an instruction unless the hidden gate or ANY ancestor in
 * its owner chain conceals it (UI-004's collapse walk + the D-321
 * hidden gate, one AND-arm each). While searching — the collapse state
 * is NOT CONSULTED at all (UI-004: "collapse states are ignored", both
 * directions), but the hidden gate still applies (D-321 reading 1: the
 * demo composes `byHidden` into the match set — app.js ~120 — and the
 * spec bypasses collapse only): the matched instructions plus the
 * headings with a matching descendant, the match set already gated.
 * The match: the name contains the trimmed, lower-cased query
 * (case-insensitive substring — the landed semantics, pinned).
 *
 * ONE attribution rule drives both walks (round-2 F1: the two walks
 * MUST agree, or the iff breaks on grammar-violating lists):
 * ALG-021's literal law — an instruction belongs to the nearest
 * HEADING above it (tree.ts's written contract); instructions are not
 * headings and never end a section. The stack therefore holds open
 * headings only: a HEADING pops the stack to its strictly-shallower
 * chain and pushes itself; an INSTRUCTION only FILTERS the stack to
 * its strictly-shallower chain (depth < its own) and never mutates it
 * — a same-depth-or-deeper instruction must not strip a later
 * instruction's owner, and a matching instruction must not unmark a
 * heading the next instruction still owns. The walk is linear over
 * the row list either way; the rows are filtered back into document
 * order by identity. Clearing the query returns to the collapse walk
 * with the set untouched — the bypass never destroys the state, which
 * IS the restore (UI-004).
 *
 * THE HIDDEN GATE (T-181/D-321, LIB-005…007): `showHidden` (the
 * owner's) off conceals every hidden instruction in BOTH walks — one
 * AND-arm, never bypassed by the search; on, they render like any
 * row, the `row-hidden` class (the grid puts it on the row element)
 * carrying the dimmed name and the row fragment's dashed chip (the
 * MAIN-013 marking, distinguishable without color). A heading keeps
 * the demo's rule either way: not searching it shows whenever its own
 * ancestors are expanded (an all-hidden section's heading stays);
 * searching it follows the gated match set (a heading whose only
 * matching descendants are hidden stays concealed with the toggle
 * off). Read-only over the props — no command, no mutation (the AC).
 */
const visibleRows = computed<readonly MatrixRow[]>(() => {
  if (props.projects.length === 0) return []
  if (!hasInstructions.value) return []
  if (!searching.value) {
    const collapsed = ui.collapsedSectionIds.value
    if (collapsed.size === 0 && ui.showHidden.value) return props.rows
    const visible: MatrixRow[] = []
    const open: MatrixHeadingTree[] = []
    for (const row of props.rows) {
      if (row.kind === 'heading') {
        while (open.length > 0 && open[open.length - 1].depth >= row.depth) {
          open.pop()
        }
        open.push(row)
        const insideCollapsed = open.slice(0, -1).some((heading) => isCollapsed(heading, collapsed))
        if (!insideCollapsed) visible.push(row)
      } else {
        // The owner chain: the open headings strictly shallower than
        // this instruction — the stack itself is NOT mutated (ALG-021:
        // the nearest heading ABOVE it; a later row may still own what
        // this one doesn't).
        const insideCollapsed = open.some(
          (heading) => heading.depth < row.depth && isCollapsed(heading, collapsed),
        )
        if (!insideCollapsed && hiddenVisible(row)) visible.push(row)
      }
    }
    return visible
  }
  const matched = new Set<MatrixRow>()
  const openHeadings: MatrixHeadingTree[] = []
  for (const row of props.rows) {
    if (row.kind === 'heading') {
      while (openHeadings.length > 0 && openHeadings[openHeadings.length - 1].depth >= row.depth) {
        openHeadings.pop()
      }
      openHeadings.push(row)
    } else if (hiddenVisible(row) && row.name.toLowerCase().includes(query.value)) {
      matched.add(row)
      // Mark the matching instruction's owner chain — the strictly
      // shallower open headings — WITHOUT popping: the stack mutation
      // would steal the next instruction's owner (round-2 F1).
      for (const open of openHeadings) {
        if (open.depth < row.depth) matched.add(open)
      }
    }
  }
  return props.rows.filter((row) => matched.has(row))
})

/** The identity token a heading is collapsed under (ui.ts's identity
 *  note; tree.ts's collapseToken — the served id in the live world,
 *  the demo name in the seed world; the D-394 meaning change is
 *  D-403's). */
const isCollapsed = (heading: MatrixHeadingTree, collapsed: ReadonlySet<string>): boolean =>
  collapsed.has(collapseToken(heading))

/**
 * LIB-005…007's hidden gate (D-321 reading 1): an instruction renders
 * only while Show hidden is on — or it is not hidden. One AND-arm in
 * both walks (the collapse walk's instruction branch and the search
 * match), never bypassed by the search. Typed to the instruction row:
 * both call sites live in the walks' instruction arms (the heading
 * arms never call it — their rule is the demo's own, stated in the
 * visibleRows comment above).
 */
const hiddenVisible = (row: MatrixInstructionTree): boolean => ui.showHidden.value || !row.hidden

// --- The two virtualizers. The scroll element is the role=grid div
// --- itself; the refs bind on mount and the watchers inside
// --- useVirtualizer re-measure when they do. ---
const scroller = useTemplateRef<HTMLElement>('scroller')

const rowVirt = useVirtualizer(
  computed(() => ({
    count: visibleRows.value.length,
    getScrollElement: () => scroller.value,
    estimateSize: () => ROW_H,
    overscan: OVERSCAN_ROWS,
    // scrollMargin 0: the in-flow sticky header is the constant skew
    // that makes the window land exactly below it (the file comment).
  })),
)

const colVirt = useVirtualizer(
  computed(() => ({
    count: visibleProjects.value.length,
    horizontal: true,
    getScrollElement: () => scroller.value,
    estimateSize: () => PROJ_W,
    overscan: OVERSCAN_COLS,
    // The sticky pinned pair occupies the left strip of every row, so
    // column 0 lives at content x = PINNED_W (the file comment).
    scrollMargin: PINNED_W,
    // The strip is also the scroll padding (the round-1 P1-1 fix,
    // T-175/D-329): a 'start'-aligned focus jump must land its column
    // RIGHT of the sticky pair — without the padding the write puts
    // the column at viewport x 0, under the strip (occluded while
    // rendered). The padding touches only the alignment math
    // (getOffsetForIndex/getOffsetForAlignment — verified in the
    // installed virtual-core), never the window.
    scrollPaddingStart: PINNED_W,
  })),
)

/**
 * The row window. The virtualizer's items while the viewport is
 * measured; the bounded conservative top window while it is not
 * (virtual-core returns no items for a zero-size viewport — the
 * file comment). The fabricated items carry the same shape and the
 * same uniform geometry the virtualizer would compute.
 */
const rowItems = computed<readonly VirtualItem[]>(() => {
  const virtual = rowVirt.value
  if ((virtual.scrollRect?.height ?? 0) > 0) return virtual.getVirtualItems()
  const count = Math.min(visibleRows.value.length, FALLBACK_ROWS)
  return Array.from({ length: count }, (_, index) => ({
    key: index,
    index,
    start: index * ROW_H,
    end: (index + 1) * ROW_H,
    size: ROW_H,
    lane: 0,
  }))
})

/** The column window — the same fallback on the horizontal axis. */
const colItems = computed<readonly VirtualItem[]>(() => {
  const virtual = colVirt.value
  if ((virtual.scrollRect?.width ?? 0) > 0) return virtual.getVirtualItems()
  const count = Math.min(visibleProjects.value.length, FALLBACK_COLS)
  return Array.from({ length: count }, (_, index) => ({
    key: index,
    index,
    start: index * PROJ_W,
    end: (index + 1) * PROJ_W,
    size: PROJ_W,
    lane: 0,
  }))
})

/** The window's columns as the row components consume them (the
 *  undefined filter is the same window-vs-data race guard as
 *  rowsWindow's). */
const colWindow = computed<readonly GridColumn[]>(() =>
  colItems.value.flatMap((item) => {
    const project = visibleProjects.value[item.index]
    return project === undefined ? [] : [{ project, index: item.index, x: colX(item.index) }]
  }),
)

/**
 * The header's columns: the same window, with the flex margin the
 * header row's flow needs — the first rendered column carries the
 * whole pinned-strip offset (the corner pair consumes the strip, so
 * the first header pushes itself to its column's content x); the
 * rest sit adjacent at one column width apart. Flow placement keeps
 * the row's height driven by the two-line header content.
 */
const headCols = computed(() =>
  colWindow.value.map((column, position) => ({
    ...column,
    inset: position === 0 ? colX(column.index) - PINNED_W : 0,
  })),
)

/** The window's rows paired with their data (the undefined filter is
 *  the window-vs-data race guard: the virtualizer's range can span
 *  one item past a shrinking list for a frame). */
const rowsWindow = computed(() => {
  const rows = visibleRows.value
  return rowItems.value
    .map((item) => ({ item, row: rows[item.index] }))
    .filter((entry): entry is { item: VirtualItem; row: MatrixRow } => entry.row !== undefined)
})

// The container-side heal (D-294 reading 6): a trigger that left the
// document (its row or column virtualized away by a re-render that
// fired no scroll event — a search shrink and a filter change are the
// reachable cases)
// closes its layer at once. Scroll-driven unmounts need no help: the
// owner's followTrigger runs the same isConnected check on every
// scroll. The watch rides the WINDOW changes and runs post-render —
// after the DOM patch the trigger is genuinely detached; a pre-flush
// check would still see it connected and close nothing.
watch(
  [rowsWindow, colWindow],
  () => {
    const state = layer.state.value
    if (state !== null && !state.trigger.isConnected) layer.close()
  },
  { flush: 'post' },
)

/**
 * The row element's classes: the kind classes the row-family styles
 * key on, plus the hidden flag (was MatrixInstructionRow's own
 * `row-hidden` on the old <tr> — the row element belongs to the grid
 * now; the `.row-hidden .name` rule still matches through it), plus
 * the drag gate (T-198, D-398 reading 2): `row-draggable` marks the
 * rows that carry the served id — sortablejs's item selector — so the
 * seed world renders zero draggable items and every drag flow stays
 * inert (the D-334 unfed-seam posture).
 */
const rowClass = (row: MatrixRow): Record<string, boolean> => ({
  'row-heading': isHeading(row),
  'row-instruction': isInstruction(row),
  'row-hidden': row.kind === 'instruction' && row.hidden,
  'row-draggable': matrixRowId(row) !== undefined,
})

/** The grid's full scrollable geometry (uniform sizes — plain
 *  arithmetic; the virtualizers only pick the window). The width
 *  follows the VISIBLE columns — a filtered-away column contributes
 *  nothing to the scroll range (D-316's read-only derivation). */
const gridWidth = computed(() => totalWidth(visibleProjects.value.length))
const gridHeight = computed(() => totalHeight(visibleRows.value.length))

// --- KEYBOARD (T-175, §11.3, MAIN-010, D-329): the roving tabindex
// --- over the cell roots, the arrow walk, the row range and the
// --- scroll-to-focus. The focus identity and the range anchor are
// --- GRID-LOCAL state (D-329 reading 1): their truth is the DOM and
// --- nothing outside the grid consumes them — the RANGE itself is
// --- the owner's existing selectedRowIds (§7.4), written wholesale.

/** The roving focus's identity: the row and column NAME tokens — the
 *  grid-local focus domain (D-329 reading 1), deliberately NOT the
 *  sets' selectionToken/collapseToken/projectToken vocabulary (ui.ts's
 *  identity note): nothing outside the grid consumes these. The
 *  column half stays the name domain with the served columns fed
 *  (T-511) — the D-428 ring posture: the focus drives no send (a
 *  cell's send is addressed by the cell family's id pair, whose
 *  wiring is that family's card — unfed today), only the ring's own
 *  navigation. */
const focusedCell = ref<{ readonly row: string; readonly column: string } | null>(null)

/** The Shift+↑/↓ range anchor: the anchor ROW's selectionToken (the
 *  sets' vocabulary — it decides which rows the bulk flow can
 *  receive, the round-1 P2-3 reading); null = unset. */
const anchorRow = ref<string | null>(null)

/**
 * The focused ROW's selectionToken — the send-relevant half of the
 * focus identity (the round-2 P2-1 reading). The roving RING stays
 * the name domain above (D-329: its truth is the DOM, and among
 * duplicate display names it may land on either twin — a grid-local
 * nuance); but the range walk's FROM position must resolve the TRUE
 * focused row, because the span it derives feeds the bulk flow's
 * sends. Written wherever the grid holds the real row (the focusin
 * adoption's aria-indexed row, this walk's own moved-to row); a stale
 * token (the row filtered away) falls back to the name resolution —
 * the same fallback resolvedFocus's ring already takes.
 */
const focusedRowToken = ref<string | null>(null)

/**
 * The visible instruction rows with their position in the walk — the
 * navigation domain's row axis. Heading and filtered-out rows are
 * skipped BY CONSTRUCTION (they never enter the list; §11.3's skip
 * laws need no per-cell work).
 */
const instructionRows = computed<
  readonly { readonly row: MatrixInstructionTree; readonly at: number }[]
>(() => {
  const list: { row: MatrixInstructionTree; at: number }[] = []
  visibleRows.value.forEach((row, at) => {
    if (row.kind === 'instruction') list.push({ row, at })
  })
  return list
})

/**
 * The columns whose cells can take the focus: the visible projects
 * MINUS the unavailable ones — the row-8 fact read through the ONE
 * cell-state derivation (D-329 reading 3; the R4 rule: the state
 * comes from CellState, never re-derived). The unavailable flag is
 * inherently column-level (the derivation computes it from the
 * project input alone), so one derive call per column is the exact
 * composition — and the walk itself needs no per-cell derivation:
 * every (instruction row × navigable column) pair is navigable.
 */
const navigableColumns = computed<
  readonly { readonly project: MatrixProject; readonly at: number }[]
>(() => {
  const list: { project: MatrixProject; at: number }[] = []
  visibleProjects.value.forEach((project, at) => {
    const probe = deriveCellState(
      { state: 'none', dirty: false },
      { text: '', variants: [] },
      project,
    )
    if (!probe.unavailable) list.push({ project, at })
  })
  return list
})

/**
 * The roving focus resolved (D-329 reading 2): the explicit identity
 * while it still names a navigable cell, otherwise the FIRST
 * navigable cell — §11.3's "exactly one cell has tabindex=0" holds at
 * every render, bare mount included (the demo's recovery law: a
 * focus filtered away falls back to the first cell).
 */
const resolvedFocus = computed<{ readonly row: string; readonly column: string } | null>(() => {
  const rows = instructionRows.value
  const columns = navigableColumns.value
  if (rows.length === 0 || columns.length === 0) return null
  const explicit = focusedCell.value
  if (
    explicit !== null &&
    rows.some((entry) => entry.row.name === explicit.row) &&
    columns.some((entry) => entry.project.name === explicit.column)
  ) {
    return explicit
  }
  return { row: rows[0]!.row.name, column: columns[0]!.project.name }
})

/**
 * The focus fact the rows receive (D-329 reading 2): the resolved
 * identity, or a token matching nothing when NO cell is navigable —
 * every rendered cell then carries tabindex −1 (the §11.3 "the rest
 * −1"; the demo's initGridNavigation law). Bare mounts never see the
 * prop at all: no tabindex attribute renders.
 */
const focusFact = computed<{ readonly row: string; readonly column: string }>(() => {
  const resolved = resolvedFocus.value
  return resolved ?? { row: '', column: '' }
})

/**
 * The Shift+↑/↓ range (§11.3, D-329 reading 4): the EXACT span of
 * instruction rows between the anchor and the moved-to row, wholesale
 * into the owner's selectedRowIds (a NEW Set — the owner's
 * replacement rule, never a mutation). The anchor resolves lazily:
 * unset or filtered away — the pre-move focus row (the demo's law).
 * The ANCHOR rides the sets' token vocabulary (T-453/D-428; the
 * round-1 P2-3 reading — it decides which rows the bulk flow can
 * receive, so a duplicate display name must not re-anchor the span at
 * the wrong twin: the anchor is compared and stored through
 * selectionToken, and every write site holds the real row, never a
 * looked-up name). The FOCUS stays the grid-local NAME domain
 * (D-329 reading 1); the span positions derive from indexes, so the
 * keyboard-only walk follows the ring the user sees.
 */
const extendRangeSelection = (
  rows: readonly { readonly row: MatrixInstructionTree; readonly at: number }[],
  fromRow: number,
  toRow: number,
): void => {
  let anchor = anchorRow.value
  if (anchor === null || !rows.some((entry) => selectionToken(entry.row) === anchor)) {
    anchor = selectionToken(rows[fromRow]!.row)
    anchorRow.value = anchor
  }
  const anchorIndex = rows.findIndex((entry) => selectionToken(entry.row) === anchor)
  const from = Math.min(anchorIndex, toRow)
  const to = Math.max(anchorIndex, toRow)
  const range: string[] = []
  for (let i = from; i <= to; i += 1) range.push(selectionToken(rows[i]!.row))
  ui.selectedRowIds.value = new Set(range)
}

// --- ROW SELECTION (T-183, §7.4, D-347 readings 1–2): the per-row
// --- toggles and the header's select-all, all writes WHOLESALE (a new
// --- Set — the ui owner's replacement rule). The tokens are
// --- selectionToken's (T-453/D-428): served ids in the live world,
// --- seed names in the demo.

/**
 * One row checkbox's toggle: the token joins or leaves the set —
 * built as a NEW set each write (never mutated in place). Rows
 * filtered away are untouched (reading 1: the selection persists
 * across search/filter/collapse; only the user's gestures clear).
 * The token is the caller's selectionToken derivation (the template
 * passes it) — the sets' vocabulary, T-453/D-428.
 */
const onRowSelectToggle = (token: string, selected: boolean): void => {
  const next = new Set(ui.selectedRowIds.value)
  if (selected) next.add(token)
  else next.delete(token)
  ui.selectedRowIds.value = next
}

/**
 * The select-all's checked arm over the VISIBLE instruction rows (the
 * demo's law, app.js 187–188): true when at least one row is visible
 * and every visible row is selected. Rows filtered away are neither
 * counted nor affected (reading 1's two display domains: the checkbox
 * speaks for the visible window; the toolbar chip for the whole set).
 */
const selectAllChecked = computed(() => {
  const rows = instructionRows.value
  const selected = ui.selectedRowIds.value
  return rows.length > 0 && rows.every((entry) => selected.has(selectionToken(entry.row)))
})

/** The partial arm: some visible rows selected, not all. */
const selectAllIndeterminate = computed(() => {
  const rows = instructionRows.value
  if (rows.length === 0) return false
  const selected = ui.selectedRowIds.value
  const checked = rows.filter((entry) => selected.has(selectionToken(entry.row))).length
  return checked > 0 && checked < rows.length
})

/**
 * The select-all's click law (reading 2 — the demo gap resolved):
 * wholesale replacement. The DOM flips `checked` to true on an
 * indeterminate checkbox's click, so the input's own new state drives
 * both arms: true (unchecked → all, indeterminate → all) replaces the
 * set with the VISIBLE instruction ids; false (checked → clear) with
 * the empty set. One click never leaves a partial visible selection.
 */
const onSelectAllChange = (event: Event): void => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  ui.selectedRowIds.value = target.checked
    ? new Set(instructionRows.value.map((entry) => selectionToken(entry.row)))
    : new Set<string>()
}

/**
 * Moves the roving focus one step; NEVER wraps (§11.3 — an edge press
 * is consumed and the focus stays). `extend` (Shift+↑/↓ only) grows
 * the owner's row range from the anchor — resolved BEFORE the move
 * (the demo's law: the anchor is the pre-move focus row). The
 * scroll-to-focus rides the virtualizers (MAIN-010, D-329 reading 5):
 * scrollToIndex align auto — an already-visible item writes the
 * current offset (no event storm, verified in the installed
 * virtual-core); an out-of-window item lands the window. Skipped in
 * the unmeasured fallback world (no window to land — the file
 * comment).
 */
const moveFocus = (stepRow: number, stepColumn: number, extend: boolean): void => {
  const rows = instructionRows.value
  const columns = navigableColumns.value
  const focus = resolvedFocus.value
  if (rows.length === 0 || columns.length === 0 || focus === null) return
  // The FROM position resolves the TRUE focused row through its token
  // (the round-2 P2-1 reading: a duplicate display name must not walk
  // from the first name-match — the span feeds the bulk flow's sends).
  // A stale token (the row filtered away) falls back to the ring's
  // name resolution — the same fallback resolvedFocus takes.
  const token = focusedRowToken.value
  let fromRow = token !== null ? rows.findIndex((entry) => selectionToken(entry.row) === token) : -1
  if (fromRow < 0) fromRow = rows.findIndex((entry) => entry.row.name === focus.row)
  const fromColumn = columns.findIndex((entry) => entry.project.name === focus.column)
  if (fromRow < 0 || fromColumn < 0) return
  const toRow = fromRow + stepRow
  const toColumn = fromColumn + stepColumn
  if (toRow < 0 || toRow >= rows.length) return
  if (toColumn < 0 || toColumn >= columns.length) return
  if (extend) extendRangeSelection(rows, fromRow, toRow)
  focusedCell.value = { row: rows[toRow]!.row.name, column: columns[toColumn]!.project.name }
  focusedRowToken.value = selectionToken(rows[toRow]!.row)
  if ((rowVirt.value.scrollRect?.height ?? 0) > 0) {
    rowVirt.value.scrollToIndex(rows[toRow]!.at, { align: 'auto' })
  }
  if ((colVirt.value.scrollRect?.width ?? 0) > 0) {
    colVirt.value.scrollToIndex(columns[toColumn]!.at, { align: 'auto' })
  }
}

/**
 * THE ARROWS (§11.3; D-329 reading 7): ONE delegated handler on the
 * scroller, claimed ONLY when the keydown target is the region
 * itself, a cell root, or the cell's assign checkbox — the select's
 * arrows stay native (D-318 reading 1: never claimed, never
 * suppressed), the buttons' keys stay native, and Enter/Space remain
 * the CELL's landed rules (the cell's own handler has had its chance
 * when the event arrives here). No auto-repeat guard: a held arrow
 * walks multiple cells — correct navigation, unlike Space where a
 * held key must stay one write (D-314). preventDefault consumes the
 * press — the region's native arrow scroll is superseded by the
 * scroll-to-focus.
 */
const onGridKeydown = (event: KeyboardEvent): void => {
  const key = event.key
  if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowRight') {
    return
  }
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const cellEl = target.closest('.c-cell')
  const claimed =
    target === event.currentTarget ||
    (cellEl !== null && (target === cellEl || target.classList.contains('assign')))
  if (!claimed) return
  event.preventDefault()
  switch (key) {
    case 'ArrowUp':
      moveFocus(-1, 0, event.shiftKey)
      break
    case 'ArrowDown':
      moveFocus(1, 0, event.shiftKey)
      break
    case 'ArrowLeft':
      moveFocus(0, -1, false)
      break
    case 'ArrowRight':
      moveFocus(0, 1, false)
      break
  }
}

/**
 * Focus ADOPTION + the REGION TAKEOVER (D-329 reading 7, the round-1
 * P2-3 fix): focusing any part of a CELL — its root or the checkbox
 * inside it — makes that cell the roving one (the demo's focusin
 * law; clicking a checkbox focuses the checkbox, and its CELL becomes
 * the roving cell). Focus landing on the REGION itself — a plain Tab
 * into the grid — FORWARDS to the roving cell (the demo's
 * `matrixWrap` focusin), so the first Tab stops at a cell, never at
 * the scroll container; a pointer-initiated region focus skips the
 * takeover (the pointerdown guard above — a blank-space click must
 * not steal focus mid-gesture). The identity reads back through the
 * grid's own rendered aria indices — exact by construction (NFR-022:
 * the grid renders them; the body rows start at aria-rowindex 2, the
 * project cells at aria-colindex 3). Focus on any non-cell element
 * adopts nothing.
 */
const onGridFocusin = (event: FocusEvent): void => {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target === scroller.value) {
    // The region takeover: keyboard focus forwards to the roving
    // cell; pointer focus does not steal (the demo's guard).
    if (Date.now() - pointerDownAt < 150) return
    fireAndForget(landFocusOnCell())
    return
  }
  const cellEl = target.closest('.c-cell')
  const rowEl = cellEl?.closest('[role="row"]')
  if (cellEl === null || rowEl === undefined || rowEl === null) return
  const rowIndex = rowEl.getAttribute('aria-rowindex')
  const colIndex = cellEl.getAttribute('aria-colindex')
  if (rowIndex === null || colIndex === null) return
  const row = visibleRows.value[Number(rowIndex) - 2]
  const column = visibleProjects.value[Number(colIndex) - 3]
  if (row === undefined || row.kind !== 'instruction' || column === undefined) return
  // The row's token rides beside the name identity (the round-2 P2-1
  // reading): duplicate display names share `next` but not the token,
  // so the skip guard compares both — twin-a → twin-b must write.
  const nextToken = selectionToken(row)
  const next = { row: row.name, column: column.name }
  const current = focusedCell.value
  if (
    current === null ||
    current.row !== next.row ||
    current.column !== next.column ||
    focusedRowToken.value !== nextToken
  ) {
    focusedCell.value = next
    focusedRowToken.value = nextToken
  }
}

/**
 * ANY checkbox click RE-ANCHORS at the clicked row (the demo's exact
 * law, app.js ~1470: `gridAnchorRow = e.target.closest('tr')` — the
 * round-1 P3-1 correction; a reset-to-null would lazily re-anchor at
 * the pre-move FOCUS row, which diverges whenever the clicked row is
 * not the focused one). §11.3's own sentence "a checkbox click resets
 * the anchor" holds — the anchor is reset, TO the clicked row — and
 * the checkbox's synthesized click carries a keyboard Space into the
 * same listener. The header's select-all checkbox names neither class
 * and re-anchors nothing.
 */
const onGridClick = (event: MouseEvent): void => {
  const target = event.target
  if (!(target instanceof Element) || target.closest('.assign, .row-sel') === null) return
  const rowEl = target.closest('[role="row"]')
  const rowIndex = rowEl === null ? null : rowEl.getAttribute('aria-rowindex')
  const row = rowIndex === null ? undefined : visibleRows.value[Number(rowIndex) - 2]
  // The clicked row's TOKEN, never its display name (the round-1
  // P2-3 reading: duplicate names are reachable in the live world —
  // a name-twin re-anchoring the span at the first twin would select
  // rows the user did not click, and the bulk flow now sends that
  // span).
  anchorRow.value = row !== undefined && row.kind === 'instruction' ? selectionToken(row) : null
}

/**
 * Lands DOM focus on the focused cell's element when it materializes
 * (D-329 reading 6): the identity is re-read AFTER nextTick — the
 * body may have been queued by an older trigger and resume after a
 * newer identity write, and focusing the STALE capture yanks focus
 * to the old cell, whose focusin adoption clobbers the fresh identity
 * right back (the race the battery caught). The re-read and the focus
 * land in one synchronous block, so any newer write wins its own run.
 * A descendant of the focused cell holding focus wins (the checkbox
 * after Escape-to-checkbox, the select after Enter); a focus sitting
 * deliberately OUTSIDE this grid is never yanked (the search field).
 * Restoration is FOCUS-ONLY — this code never scrolls (the UA's own
 * focus-scroll side effect is the browser's, and happy-dom does not
 * reproduce it).
 */
const landFocusOnCell = async (): Promise<void> => {
  await nextTick()
  const scrollerEl = scroller.value
  if (scrollerEl === null || !scrollerEl.isConnected) return
  const focus = resolvedFocus.value
  if (focus === null) return
  const active = document.activeElement
  if (active !== null && active !== document.body && !scrollerEl.contains(active)) return
  // The land resolves the TRUE focused row through its token (the
  // round-2 P2-1 reading): a name resolution among duplicate display
  // names would yank DOM focus (and the adoption's token with it) to
  // the first twin. A stale token falls back to the ring's name
  // resolution.
  const rowToken = focusedRowToken.value
  const rowEntry =
    (rowToken !== null
      ? instructionRows.value.find((entry) => selectionToken(entry.row) === rowToken)
      : undefined) ?? instructionRows.value.find((entry) => entry.row.name === focus.row)
  const columnIndex = visibleProjects.value.findIndex((project) => project.name === focus.column)
  if (rowEntry === undefined || columnIndex < 0) return
  const cellEl = scrollerEl.querySelector(
    `[role="row"][aria-rowindex="${rowEntry.at + 2}"] .c-cell[aria-colindex="${columnIndex + 3}"]`,
  )
  if (!(cellEl instanceof HTMLElement) || !cellEl.isConnected) return
  if (active !== null && cellEl.contains(active)) return
  cellEl.focus()
}

/**
 * The pointerdown stamp for the region takeover's guard (the demo's
 * law, app.js 1347–1358): a pointer-initiated region focus — a click
 * on the blank scroll space — must not steal focus mid-gesture, so a
 * focusin within 150 ms of any pointerdown skips the takeover. The
 * listener is document-level capture (a pointerdown anywhere precedes
 * the focus it causes) and tears down with the grid.
 */
let pointerDownAt = 0
const stampPointerDown = (): void => {
  pointerDownAt = Date.now()
}

onMounted(() => document.addEventListener('pointerdown', stampPointerDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', stampPointerDown, true))

/**
 * The RESTORATION watcher (D-329 reading 6, the round-1 P2-1 fix):
 * gated on the EXPLICIT identity — `focusedCell` is set only by the
 * adoption or an arrow, both of which require real grid focus — so a
 * window change with nothing focused (the first measurement on
 * mount, a data arrival, a resize) never grabs focus. The wheel-
 * scroll remount case keeps its recorded posture: when the identity
 * is set and the element was recreated, the same logical cell is
 * re-focused (focus-only, never a scroll).
 */
watch(
  [focusedCell, rowsWindow, colWindow],
  () => {
    if (focusedCell.value === null) return
    fireAndForget(landFocusOnCell())
  },
  { flush: 'post' },
)

/**
 * Which UI-012 empty state the region shows, in precedence order:
 * without projects the onboarding state wins (a matrix without
 * columns cannot render, whatever the library holds); without
 * instruction rows the library is empty and "New instruction" is the
 * way out — a headings-only library included (the UI-012 literal keys
 * on instructions, not on rows), even mid-search, since there is
 * nothing to search yet; only a search over a library with
 * instructions that matches none shows the search state. Null — the
 * grid renders rows.
 */
type EmptyKind = 'projects' | 'instructions' | 'search'

/** The instruction rows among the visible ones (the search state's count).
 *  Declared BEFORE `emptyKind`: the `watch(emptyKind, …)` below evaluates
 *  the getter during setup, and the search arm reads this computed — a
 *  declaration below the watch threw a TDZ ReferenceError in any world
 *  that mounts mid-search with rows (the matrix-empty showcase; T-222's
 *  a11y-screens run surfaced it). */
const visibleInstructionCount = computed(
  () => visibleRows.value.filter((row) => row.kind === 'instruction').length,
)

const emptyKind = computed<EmptyKind | null>(() => {
  if (props.projects.length === 0) return 'projects'
  if (!hasInstructions.value) return 'instructions'
  if (searching.value && visibleInstructionCount.value === 0) return 'search'
  return null
})

/**
 * The LIB-037 membership fact (T-196, D-341 reading 2): the heading
 * rows whose section holds at least one row — tree.ts's walk over the
 * FULL ordered list, `props.rows` (hidden and collapsed rows count;
 * never a visibility filter). The set re-runs on every list
 * replacement — every membership mutation (create, drag, section
 * add/delete) swaps the array, which is the spec's refresh clause —
 * and the trash disable follows it into the row fragments through
 * `section-has-items`. An empty library (or a headings-only one
 * with no items) answers the empty set: every heading deletable.
 */
const nonEmptySections = computed(() => headingSectionsWithItems(props.rows))

/**
 * The level commands' branch facts (T-197, LIB-032/ALG-062): every
 * heading row's ALG-060 branch depth bounds — tree.ts's walk over
 * the FULL ordered list, `props.rows` (the same list the membership
 * walk reads; the disable is derived from the tree BEFORE the send,
 * never from a click-time recomputation). The map re-runs on every
 * list replacement — a level change or a move swaps the array, the
 * spec's refresh clause — and the shift arms' disables follow it
 * into the row fragments through `branch-min-depth`/`branch-max-depth`.
 */
const branchLevelBounds = computed(() => headingBranchLevelBounds(props.rows))

/**
 * One heading row's branch bounds — the loud accessor: the walk
 * guarantees an entry for every heading of the passed list, so a
 * miss (or an instruction row handed in) is a wiring bug and throws
 * rather than rendering a silent default disable state.
 */
function branchBoundsOf(row: MatrixRow): HeadingBranchLevelBounds {
  const bounds = branchLevelBounds.value.get(row)
  if (row.kind !== 'heading' || bounds === undefined) {
    throw new Error('MatrixGrid: no branch-level bounds for a heading row — the walk missed it')
  }
  return bounds
}

// --- THE LIBRARY ROW DRAG (T-198, LIB-003/004, LIB-032/034,
// --- MAIN-018/019, ALG-060/062, D-398): the sortablejs instance on
// --- the grid body (`sort: false` — the dragged element never leaves
// --- this Vue-owned list; the drop resolves from the pointer
// --- coordinates, the mechanics live in row-drag.ts). The identity
// --- law: only rows carrying the served id are draggable items (the
// --- `row-draggable` class below — the seed world renders none, the
// --- D-334 unfed-seam posture), and the drop dispatch sends through
// --- the matrix actions pair (`row.move`/`heading.move`).

/**
 * The actions owner — the NULLABLE inject (deliberately not
 * injectMatrixActions()): the grid mounts bare in the showcases and
 * component specs, and `injectMatrixActions` would throw at mount.
 * The loudness lives where the unfed seam would matter — the drop
 * dispatch throws on a served drop without the provider (the T-173
 * rule at the seam, not at the mount; a seed row never dispatches
 * because it is never a draggable item).
 */
const matrixActions = inject(matrixActionsKey)

/** The drag-refusal surface's state (D-398 reading 4): the §7.10
 *  envelope the alert renders — a wire refusal verbatim, or the
 *  pre-send ALG-062 refusal composed in the wire's own shape. Null at
 *  rest; the next attempt replaces or clears it (the SyncPanel
 *  reading: the last refusal stands until the next attempt). SINCE
 *  T-434/D-439 this is the chain's FIRST arm: the region fact (the
 *  recorded writes and the two reads, the `regionError` prop) renders
 *  in the same ONE alert only while no drag refusal stands — the
 *  flows-region precedence law (D-360) at the grid's scale, the
 *  residual documented in D-439 reading 7. The drag pair neither
 *  records nor clears (D-439 reading 6): its lifecycle is this
 *  attempt posture alone. SINCE T-495/D-441 the keyboard move pair
 *  shares the state (the same items_move refusal class): its wire
 *  refusals render verbatim and its whole-branch ALG-062 refusal
 *  composes through the shared `levelBoundsRefusal()` (D-440's seam),
 *  cleared at each new attempt exactly like the drag's. */
const dragRefusal = ref<AppErrorWire | null>(null)

/** The drop dispatch (the factory's onEnd lands here): clears the
 *  refusal at the attempt, plans and sends through the actions pair,
 *  shows a refusal envelope through the alert. */
const onRowDrop = (draggedId: string, site: RowDropSite): void => {
  dragRefusal.value = null
  fireAndForget(
    dispatchRowDrop(
      props.rows,
      matrixActions,
      (error) => {
        dragRefusal.value = error
      },
      draggedId,
      site,
    ),
  )
}

// --- THE ROWS' KEYBOARD MOVES (T-495, LIB-003/004, PRJ-019/020's
// --- model, D-441): the row fragments' "Move up / Move down" pair
// --- dispatches HERE — the grid owns the lists the planner reads
// --- (its props and its visible window), the alert state above and
// --- the live region below; the fragments stay container-agnostic
// --- (props in, the direction event out — the row-selection
// --- checkbox's posture). The send rides the SAME MatrixActions pair
// --- as the drag (row.move/heading.move — D-441 reading 3); the
// --- refusal renders through the SAME alert state (`dragRefusal` —
// --- the D-439 surface, the one house alert).

/**
 * Both directions' plans per rendered row (row-move.ts's facts map,
 * re-derived on every list replacement — the spec's refresh clause is
 * the array swap). The map is the DISABLE-STATE derivation only: the
 * row fragments read the two booleans, while the dispatch below
 * RE-PLANS from the live lists at press time — a stale rendered row
 * object cannot send a stale target (a row gone from the list
 * answers `boundary` in the re-plan).
 */
const keyboardMoveFacts = computed(() => rowKeyboardMoveFacts(props.rows, visibleRows.value))

/** The direction's disable fact: no plan (boundary, seed world) is a
 *  disabled command — the structural-deadness class (D-437 reading 1). */
const moveDisabled = (row: MatrixRow, direction: RowKeyboardDirection): boolean => {
  const facts = keyboardMoveFacts.value.get(row)
  if (facts === undefined) return true
  return !facts[direction].ok
}

/**
 * The move announcement (D-441 reading 4): the observable outcome of
 * the LAST committed keyboard move, through the persistent live
 * region below (the house pattern — the region is already mounted).
 * The copy carries the moved row's NEW visible position, so two
 * successive presses in one direction publish two DIFFERENT texts —
 * an aria-live region re-announces only on a text change (the
 * round-1 P2-2). The empty states keep their precedence (a state the
 * region is announcing is the region's truth); the watch below
 * clears the stale move text when an empty state takes the region,
 * so leaving the state never re-announces a long-finished move.
 */
const moveAnnouncement = ref<string | null>(null)

watch(emptyKind, (kind) => {
  if (kind !== null) moveAnnouncement.value = null
})

/**
 * The family's silent re-entry latch (D-437's posture, the eye's
 * shape at the grid's one-dispatch scale): while a keyboard move's
 * send is out, further activations drop silently — a held Enter's
 * auto-repeat re-sends nothing — and no button ever gains `disabled`
 * from it (the focus stays where the keyboard user left it). A plain
 * variable on purpose: no template fact rides it (the header's
 * `locateInFlight` posture).
 */
let keyboardMoveInFlight = false

/**
 * One press's flow: latch, clear the refusal (the D-360 rule — the
 * previous attempt's error stops showing the moment the user asks
 * again), dispatch, and on a committed move settle it — the focus
 * restore and the announcement (both need the post-reload index,
 * which only exists after this component's re-render). The latch
 * covers the whole flow — the send, the restore and the announce —
 * so a repeat cannot interleave.
 */
const onRowMoveRequest = (row: MatrixRow, direction: RowKeyboardDirection): void => {
  if (keyboardMoveInFlight) return
  keyboardMoveInFlight = true
  dragRefusal.value = null
  fireAndForget(
    dispatchRowKeyboardMove(
      props.rows,
      visibleRows.value,
      matrixActions,
      (error) => {
        dragRefusal.value = error
      },
      row,
      direction,
    )
      .then(async (moved) => {
        if (moved) await settleMove(row, direction)
      })
      .finally(() => {
        keyboardMoveInFlight = false
      }),
  )
}

/**
 * The committed move's settle (D-441 reading 4). The reloaded list
 * lands first (the store's reload resolves before the dispatch
 * answers; one flush lets this component's re-render serve the new
 * order), the row scrolls into the window (align auto — the
 * arrow-walk's own posture), the pressed direction's button on the
 * moved row takes the DOM focus — the nudge posture, repeated
 * activations keep moving the row. A direction that turned
 * structurally disabled at the new position cannot take focus (a
 * disabled control never does) — the opposite command does, keeping
 * the focus inside the moved row's cluster. LAST the move announces
 * through the persistent region with the row's NEW visible position
 * — the fact that changes between successive same-direction presses,
 * so each publishes (the round-1 P2-2; the region re-announces only
 * on a text change).
 */
const settleMove = async (row: MatrixRow, direction: RowKeyboardDirection): Promise<void> => {
  await nextTick()
  const id = matrixRowId(row)
  if (id === undefined) return
  const index = visibleRows.value.findIndex((candidate) => matrixRowId(candidate) === id)
  if (index < 0) return
  if ((rowVirt.value.scrollRect?.height ?? 0) > 0) {
    rowVirt.value.scrollToIndex(index, { align: 'auto' })
  }
  // The focus query races the virtual window: scrollToIndex schedules
  // the window update on a frame, so after a FAR jump the moved row's
  // element is not in the DOM on the next microtask — one wait and a
  // missed query would drop the focus to the body (the round-2 P2-2,
  // the opposite of the deterministic-guarantee reading). The probe
  // retries across frames, bounded (a real window materializes its
  // rows within a handful of frames; the bound keeps a pathological
  // runtime from spinning).
  const rowIndex = index + 2
  const pressed = direction === 'up' ? 'move-btn--up' : 'move-btn--down'
  const opposite = direction === 'up' ? 'move-btn--down' : 'move-btn--up'
  const probe = (): HTMLElement | null => {
    const scrollerEl = scroller.value
    if (scrollerEl === null) return null
    const button = scrollerEl.querySelector(
      `[role="row"][aria-rowindex="${rowIndex}"] button.${pressed}:not(:disabled)`,
    )
    const fallback =
      button ??
      scrollerEl.querySelector(
        `[role="row"][aria-rowindex="${rowIndex}"] button.${opposite}:not(:disabled)`,
      )
    return fallback instanceof HTMLElement ? fallback : null
  }
  let button = probe()
  for (let attempt = 0; attempt < 10 && button === null; attempt += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    button = probe()
  }
  button?.focus()
  moveAnnouncement.value =
    direction === 'up'
      ? t('matrix.row.movedUp', { name: row.name, position: index + 1 })
      : t('matrix.row.movedDown', { name: row.name, position: index + 1 })
}

/** The body row element → the full row (the grid's own resolution
 *  law — the aria-rowindex − 2 index into the visible list; the same
 *  read the focusin and click handlers make). */
const dragHost = {
  rowAt: (element: Element): MatrixRow | undefined => {
    const rowEl = element.closest('.grid-body [role="row"]')
    const index = rowEl === null ? null : rowEl.getAttribute('aria-rowindex')
    return index === null ? undefined : visibleRows.value[Number(index) - 2]
  },
  isLibraryHeader: (element: Element): boolean => element.closest('#instruction-header') !== null,
}

/** The instance — created with the body, destroyed with the grid (the
 *  instance-ownership rule; a torn-down grid leaves no listeners). */
let rowDrag: { destroy(): void; isDragging(): boolean } | null = null
const gridBody = useTemplateRef<HTMLElement>('gridBody')
onMounted(() => {
  const el = gridBody.value
  if (el === null) return
  rowDrag = createRowDrag(el, dragHost, onRowDrop)
})
onBeforeUnmount(() => {
  rowDrag?.destroy()
  rowDrag = null
})

/**
 * The library header's drop arm (T-198 round-1 P2-1): preventDefault
 * over the header — the ONE surface LIB-032's fourth outcome names —
 * while a row drag is live. sortable binds `dragover` on its container
 * (the body) alone, so without this arm the browser refuses drops over
 * the header (the "no drop" paint), the drop never fires there, and
 * sortable's end event falls back to the `dragend` coordinates a
 * runtime may zero — the root outcome would hang on that fallback.
 * The gate is the live ROW drag (the factory's isDragging fact): a
 * project-column drag or an OS file drag keeps the header's default
 * refusal.
 */
const onHeaderDragover = (event: DragEvent): void => {
  if (rowDrag?.isDragging()) event.preventDefault()
}

/**
 * The header "+" add flow (MAIN-015, T-196/D-341 reading 1): the
 * grid is the component the flow starts from, so it owns the window
 * (the T-149 owner rule) — the ROOT payload (level 2, parent null:
 * the table end). The dialog itself sends through the store (the
 * CreateInstructionDialog posture); the flow is live unconditionally
 * — no id seam exists for the root arm.
 */
const addSectionAsk = useDialog<HeadingPayload, HeadingResult>()

/** The header "+": opens the root add dialog. */
function onAddSectionClick(): void {
  addSectionAsk.show({ mode: 'add', level: 2, parentId: null })
}

/**
 * The persistent live region's text: the active state's message,
 * empty at rest. The region itself mounts for the grid's whole life
 * (the house pattern — SyncPanel's progress hint): a region inserted
 * together with its message is not a reliable announcement, so the
 * state appearing mid-session is announced through a region that was
 * already there.
 */
const liveMessage = computed(() => {
  if (emptyKind.value === null) return moveAnnouncement.value ?? ''
  switch (emptyKind.value) {
    case 'projects':
      return t('shell.matrix.emptyProjectsMessage')
    case 'instructions':
      return t('shell.matrix.emptyMessage')
    case 'search':
      return t('shell.matrix.emptySearchMessage')
    default:
      return ''
  }
})
</script>

<template>
  <!-- The grid itself is the scroll region and the WAI-ARIA focus
       target (the pattern's focusable grid). The keyboard lives here
       (T-175/D-329): the delegated arrows claim only the four keys,
       only from the region, a cell root or the cell's assign checkbox;
       focusin adopts the cell under any focused descendant; any
       checkbox click resets the range anchor. -->
  <div
    ref="scroller"
    role="grid"
    class="matrix-grid"
    tabindex="0"
    :aria-label="t('shell.matrix.caption')"
    :aria-rowcount="visibleRows.length + 1"
    :aria-colcount="visibleProjects.length + 2"
    @keydown="onGridKeydown"
    @focusin="onGridFocusin"
    @click="onGridClick"
  >
    <!-- The pinned header row (MAIN-010): the rowgroup is sticky at
         the top of the scroller; its corner cells are sticky at the
         left in flow, its project headers are FLOW items in the row's
         flex line (the window's first carries the pinned-strip
         margin) — the column window renders only the visible ones,
         they scroll horizontally with the content, and the sticky top
         keeps the row itself in view. -->
    <div role="rowgroup" class="grid-head">
      <div
        role="row"
        class="matrix-row grid-headrow"
        aria-rowindex="1"
        :style="{ inlineSize: `${gridWidth}px` }"
      >
        <div role="columnheader" class="c-check" aria-colindex="1">
          <!-- The select-all (§7.4, T-183/D-347 reading 2): the state
               derives over the VISIBLE instruction rows (indeterminate
               on a partial selection); the click is the wholesale
               replacement — the empty set or the visible ids. The
               grid's click-anchor law never fires for it (the checkbox
               names neither .assign nor .row-sel). -->
          <input
            type="checkbox"
            :checked="selectAllChecked"
            :indeterminate="selectAllIndeterminate"
            :aria-label="t('shell.matrix.selectAll')"
            @change="onSelectAllChange"
          />
        </div>
        <div
          id="instruction-header"
          role="columnheader"
          class="c-name"
          aria-colindex="2"
          @dragover="onHeaderDragover"
        >
          {{ t('shell.matrix.instructionHeader') }}
          <!-- "+" adds a top-level section (MAIN-015, T-196/D-341):
               the click opens the grid-owned HeadingDialog over the
               root payload (level 2, parent null — the table end;
               the dialog itself sends, the CreateInstructionDialog
               posture). The button stays the section drop target —
               the header's drag arm is the rows' drag card's (the
               @dragover above arms the surface, T-198 round-1 P2-1);
               the behavior here is only the add flow. -->
          <button
            type="button"
            class="hbtn hbtn--add"
            :title="t('matrix.addSection')"
            :aria-label="t('matrix.addSection')"
            @click="onAddSectionClick"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z" />
            </svg>
          </button>
        </div>
        <ProjectColumnHeader
          v-for="column in headCols"
          :key="projectToken(column.project)"
          :project="column.project"
          :project-id="projectIdOf(column.project)"
          :grid-column="{ index: column.index, inset: column.inset }"
        />
      </div>
    </div>

    <!-- The body spacer: the full logical size (uniform rows/columns
         — plain arithmetic), the rows absolutely placed at their
         offsets inside it. This element is also the rows' sortable
         container (T-198, D-398 reading 2): `sort: false` keeps every
         element Vue-owned, only the drop semantics travel. -->
    <div
      ref="gridBody"
      role="rowgroup"
      class="grid-body"
      :style="{ blockSize: `${gridHeight}px`, inlineSize: `${gridWidth}px` }"
    >
      <div
        v-for="entry in rowsWindow"
        :key="entry.row.name"
        role="row"
        class="matrix-row"
        :class="rowClass(entry.row)"
        :aria-rowindex="entry.item.index + 2"
        :style="{
          insetBlockStart: `${entry.item.start}px`,
          blockSize: `${entry.item.size}px`,
          inlineSize: `${gridWidth}px`,
        }"
      >
        <MatrixHeadingRow
          v-if="isHeading(entry.row)"
          :heading="entry.row"
          :column-count="visibleProjects.length"
          :section-has-items="nonEmptySections.has(entry.row)"
          :branch-min-depth="branchBoundsOf(entry.row).min"
          :branch-max-depth="branchBoundsOf(entry.row).max"
          :move-up-disabled="moveDisabled(entry.row, 'up')"
          :move-down-disabled="moveDisabled(entry.row, 'down')"
          @move-up="onRowMoveRequest(entry.row, 'up')"
          @move-down="onRowMoveRequest(entry.row, 'down')"
        />
        <MatrixInstructionRow
          v-else-if="isInstruction(entry.row)"
          :row="entry.row"
          :columns="colWindow"
          :row-assignments="assignments[selectionToken(entry.row)] ?? {}"
          :focus-cell="focusFact"
          :selected="ui.selectedRowIds.value.has(selectionToken(entry.row))"
          :move-up-disabled="moveDisabled(entry.row, 'up')"
          :move-down-disabled="moveDisabled(entry.row, 'down')"
          @toggle-select="onRowSelectToggle(selectionToken(entry.row), $event)"
          @move-up="onRowMoveRequest(entry.row, 'up')"
          @move-down="onRowMoveRequest(entry.row, 'down')"
        />
      </div>
    </div>
  </div>

  <!-- The ONE floating-layer host (T-368): renders exactly the open
       layer, positioned from its live anchor (scroll-followed,
       floating.ts), nothing when none is open. It lives OUTSIDE the
       scroller and the virtual windows — virtualization cannot
       unmount an open layer (the T-368/D-294 contract). -->
  <MatrixFloatingLayer />

  <!-- The region's error surface (T-198/D-398; SINCE T-434/D-439 the
       family's UI-011 region): the ONE house alert over the grid-local
       drag refusal first, then the region fact App.vue resolves (the
       recorded library writes, the library read, the projects read —
       the D-439 chain). Mounted only while a refusal stands — zero DOM
       cost at rest (the §12.2 budget) — and flows below the grid like
       the empty states. role=alert (the component's own cluster)
       announces the mount. -->
  <AppErrorAlert v-if="dragRefusal !== null" :error="dragRefusal" />
  <AppErrorAlert
    v-else-if="props.regionError !== null && props.regionError !== undefined"
    :error="props.regionError.error"
    :context-key="props.regionError.contextKey"
  />

  <!-- The header "+" add flow's window (T-196, MAIN-015): the
       grid-owned HeadingDialog over the root payload, mounted while
       open (the T-149 owner rule) — outside the scroller, beside the
       floating-layer host. -->
  <HeadingDialog v-if="addSectionAsk.open" :dialog="addSectionAsk" />

  <!-- The persistent live region (the house pattern — SyncPanel's
       progress hint): mounted for the grid's whole life, filled
       while a UI-012 state is active, empty at rest, so a state
       appearing mid-session (the last instruction deleted, a search
       emptying the list) is announced through a region that was
       already there; whether the announcement fires is a
       manual-smoke hand check once the states are reachable
       (D-259). The visible messages below are the sighted copy. -->
  <p class="visually-hidden" aria-live="polite">{{ liveMessage }}</p>

  <!-- The UI-012 empty states (one at a time, the emptyKind
       precedence). "Add project" emits to the shell's manual-add flow
       (T-157) and "Scan folder" to its scan flow (T-158, the spec's
       ONE scan entry) — MatrixFrame re-emits both to the shell. -->
  <div v-if="emptyKind === 'projects'" class="empty-state">
    <p>{{ t('shell.matrix.emptyProjectsMessage') }}</p>
    <div class="empty-actions">
      <button type="button" class="btn btn-ghost" @click="emit('add-project')">
        {{ t('shell.matrix.emptyProjectsAdd') }}
      </button>
      <button type="button" class="btn btn-ghost" @click="emit('scan-folder')">
        {{ t('shell.matrix.emptyProjectsScan') }}
      </button>
    </div>
  </div>
  <div v-else-if="emptyKind === 'instructions'" class="empty-state">
    <p>{{ t('shell.matrix.emptyMessage') }}</p>
    <button type="button" class="btn btn-ghost">{{ t('shell.matrix.emptyAction') }}</button>
  </div>
  <div v-else-if="emptyKind === 'search'" class="empty-state">
    <p>{{ t('shell.matrix.emptySearchMessage') }}</p>
  </div>
</template>
