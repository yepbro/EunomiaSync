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
// MAIN-010's 28 px floor, rendered exactly (grid-metrics). Arrow-key
// scrolling rides the focusable scroller (native arrow scrolling of
// a focused scroll container); the roving-focus cell navigation is
// the matrix interaction card's — recorded as a follow-up in
// DECISIONS.md.
//
// The UI-012 empty states, the D-14 search slice and the persistent
// live region moved here verbatim from MatrixFrame (T-152/D-14/
// D-259): the grid owns the region's contents now, the shell the
// region itself.
import { computed, provide, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVirtualizer, type VirtualItem } from '@tanstack/vue-virtual'
import ProjectColumnHeader from './ProjectColumnHeader.vue'
import MatrixHeadingRow from './MatrixHeadingRow.vue'
import MatrixInstructionRow from './MatrixInstructionRow.vue'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import { createFloatingLayer, FloatingLayerKey } from './floating'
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
import type {
  AssignmentMatrix,
  LibraryHeading,
  LibraryInstruction,
  LibraryRow,
} from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { GridColumn } from './MatrixInstructionRow.vue'
import { injectMatrixUi } from '../../stores/matrix/ui'

const props = defineProps<{
  /** The tracked projects: one pinned-width column each. */
  readonly projects: readonly Project[]
  /** The library rows in document order (the seed's `library`). */
  readonly rows: readonly LibraryRow[]
  /** The assignment cells, keyed by instruction then project name. */
  readonly assignments: AssignmentMatrix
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

const isHeading = (row: LibraryRow): row is LibraryHeading => row.kind === 'heading'
const isInstruction = (row: LibraryRow): row is LibraryInstruction => row.kind === 'instruction'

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
 * layer's own key — the demo model's `name` today, the DB-002 id once
 * the conversion card serves the store's columns (ui.ts's identity
 * note); the writer (AppToolbar's select) faces the same list, so the
 * tokens cannot mix worlds.
 */
const visibleProjects = computed<readonly Project[]>(() => {
  const hidden = ui.hiddenProjectIds.value
  if (hidden.size === 0) return props.projects
  return props.projects.filter((project) => !hidden.has(project.name))
})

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
const visibleRows = computed<readonly LibraryRow[]>(() => {
  if (props.projects.length === 0) return []
  if (!hasInstructions.value) return []
  if (!searching.value) {
    const collapsed = ui.collapsedSectionIds.value
    if (collapsed.size === 0 && ui.showHidden.value) return props.rows
    const visible: LibraryRow[] = []
    const open: LibraryHeading[] = []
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
  const matched = new Set<LibraryRow>()
  const openHeadings: LibraryHeading[] = []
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
 *  note: the serving layer's own key — the demo model's name today). */
const isCollapsed = (heading: LibraryHeading, collapsed: ReadonlySet<string>): boolean =>
  collapsed.has(heading.name)

/**
 * LIB-005…007's hidden gate (D-321 reading 1): an instruction renders
 * only while Show hidden is on — or it is not hidden. One AND-arm in
 * both walks (the collapse walk's instruction branch and the search
 * match), never bypassed by the search. Typed to the instruction row:
 * both call sites live in the walks' instruction arms (the heading
 * arms never call it — their rule is the demo's own, stated in the
 * visibleRows comment above).
 */
const hiddenVisible = (row: LibraryInstruction): boolean => ui.showHidden.value || !row.hidden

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
    .filter((entry): entry is { item: VirtualItem; row: LibraryRow } => entry.row !== undefined)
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
 * now; the `.row-hidden .name` rule still matches through it).
 */
const rowClass = (row: LibraryRow): Record<string, boolean> => ({
  'row-heading': isHeading(row),
  'row-instruction': isInstruction(row),
  'row-hidden': row.kind === 'instruction' && row.hidden,
})

/** The grid's full scrollable geometry (uniform sizes — plain
 *  arithmetic; the virtualizers only pick the window). The width
 *  follows the VISIBLE columns — a filtered-away column contributes
 *  nothing to the scroll range (D-316's read-only derivation). */
const gridWidth = computed(() => totalWidth(visibleProjects.value.length))
const gridHeight = computed(() => totalHeight(visibleRows.value.length))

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
const emptyKind = computed<EmptyKind | null>(() => {
  if (props.projects.length === 0) return 'projects'
  if (!hasInstructions.value) return 'instructions'
  if (searching.value && visibleInstructionCount.value === 0) return 'search'
  return null
})

/** The instruction rows among the visible ones (the search state's count). */
const visibleInstructionCount = computed(
  () => visibleRows.value.filter((row) => row.kind === 'instruction').length,
)

/**
 * The persistent live region's text: the active state's message,
 * empty at rest. The region itself mounts for the grid's whole life
 * (the house pattern — SyncPanel's progress hint): a region inserted
 * together with its message is not a reliable announcement, so the
 * state appearing mid-session is announced through a region that was
 * already there.
 */
const liveMessage = computed(() => {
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
       target (the pattern's focusable grid; arrows scroll the focused
       container natively). aria-rowcount/aria-colcount state the FULL
       logical table — the searched slice + the header row, the
       project columns + the pinned pair — while the DOM holds only
       the windows; aria-rowindex/aria-colindex on the rendered rows
       and cells carry the explicit positions (NFR-022). -->
  <div
    ref="scroller"
    role="grid"
    class="matrix-grid"
    tabindex="0"
    :aria-label="t('shell.matrix.caption')"
    :aria-rowcount="visibleRows.length + 1"
    :aria-colcount="visibleProjects.length + 2"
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
          <input type="checkbox" :aria-label="t('shell.matrix.selectAll')" />
        </div>
        <div id="instruction-header" role="columnheader" class="c-name" aria-colindex="2">
          {{ t('shell.matrix.instructionHeader') }}
          <!-- "+" adds a top-level section (MAIN-015): the header
               stays the drag-drop target for moving a section; the
               behavior is the library-editing card's. -->
          <button
            type="button"
            class="hbtn hbtn--add"
            :title="t('matrix.addSection')"
            :aria-label="t('matrix.addSection')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z" />
            </svg>
          </button>
        </div>
        <ProjectColumnHeader
          v-for="column in headCols"
          :key="column.project.name"
          :project="column.project"
          :grid-column="{ index: column.index, inset: column.inset }"
        />
      </div>
    </div>

    <!-- The body spacer: the full logical size (uniform rows/columns
         — plain arithmetic), the rows absolutely placed at their
         offsets inside it. -->
    <div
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
        />
        <MatrixInstructionRow
          v-else-if="isInstruction(entry.row)"
          :row="entry.row"
          :columns="colWindow"
          :row-assignments="assignments[entry.row.name]"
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
