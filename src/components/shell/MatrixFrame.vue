<script setup lang="ts">
// The matrix frame (T-363, MAIN-010; rows since T-364; the UI-012
// empty states since T-152): the scroll region with the pinned header
// row and the pinned first columns — table, colgroup, thead, and a
// tbody rendering the library rows (MatrixHeadingRow /
// MatrixInstructionRow per row; the #rows slot mechanism of the
// skeleton phase is gone). The header row carries the select-all
// checkbox, the "Instruction" column header with the add-section
// button (MAIN-015; the styles.css 618–621 rule targets the
// `instruction-header` id — a markup fact of the reference), and one
// ProjectColumnHeader per project (the styled header internals: color
// chip, label, status sub-line, edit/preview icons, the "⋮").
//
// The three UI-012 empty states render in the frame's region, in a
// fixed precedence (the spec lists them independently; D-259 records
// the reading): no projects ("Add project" and "Scan folder"), then
// no instructions ("New instruction" — keyed on zero instruction
// rows, the UI-012 literal, so a headings-only library shows it
// too), then an empty search result. Under either library state the
// tbody renders nothing — the state owns the region. With no projects
// the reason is the columns: a matrix without project columns has no
// rows to offer, and the onboarding pair is the only way out of the
// state.
//
// A persistent visually-hidden live region (the house pattern,
// SyncPanel's progress hint) carries the active state's message for
// screen readers; the visible state boxes are the sighted copy.
//
// The search slice is the D-14 row's RENDERING half, owned here
// because the empty-search state's truth depends on it: the frame
// takes the query as an optional prop and derives the visible rows —
// an instruction matches by name (case-insensitive substring), a
// heading is visible if and only if one of its descendants matches
// (the D-14 sentence). The INPUT stays unwired (the toolbar's search
// is the search card's: Ctrl+F, the focus/reset behavior, the
// collapse-state interplay of UI-004 and the hidden-instructions
// interplay of LIB-005…007); until that card passes the query down,
// the prop is absent and the frame renders every row — the running
// skeleton never shows the search state, and the DEV gallery's
// MatrixEmptyStates showcase is its only surface.
//
// The empty-state actions (UI-012): "Add project" emits `add-project`
// since T-157 and "Scan folder" emits `scan-folder` since T-158 (the
// shell owns both flows — in a bare mount without a listener the
// buttons stay inert, the pre-T-157 behavior). The other toolbar
// buttons stay stubs too: the dialogs they would open are the
// projects/library cards' (and the dialog infrastructure is T-149's
// window). The frame stays the CONTAINER: the row and cell components
// are container-agnostic (props in, no DOM-order traversal), so T-169
// can re-host them in a virtualized container.
//
// The floating layers (T-368, review H2; D-294): the frame is the
// matrix family's layer OWNER — it creates an INSTANCE owner
// (createFloatingLayer, so two frames on one page — the DEV gallery
// mounts three — cannot render each other's layer, and a frame
// unmount tears its owner's state and listeners down with it),
// provides it through the typed FloatingLayerKey (the cells and
// headers inject it and hold no layer state), and mounts the ONE
// MatrixFloatingLayer host that renders the at most one open layer
// (a variant popover, a column menu; the tooltip is T-187's). T-169
// may re-provide its own instance and re-host; the components'
// inject seam is the contract.
import { computed, provide } from 'vue'
import { useI18n } from 'vue-i18n'
import ProjectColumnHeader from '../matrix/ProjectColumnHeader.vue'
import MatrixHeadingRow from '../matrix/MatrixHeadingRow.vue'
import MatrixInstructionRow from '../matrix/MatrixInstructionRow.vue'
import MatrixFloatingLayer from '../matrix/MatrixFloatingLayer.vue'
import { createFloatingLayer, FloatingLayerKey } from '../matrix/floating'
import type {
  AssignmentMatrix,
  LibraryHeading,
  LibraryInstruction,
  LibraryRow,
} from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

const props = defineProps<{
  /** The tracked projects: one pinned-width column each. */
  readonly projects: readonly Project[]
  /** The library rows in document order (the seed's `library`). */
  readonly rows: readonly LibraryRow[]
  /** The assignment cells, keyed by instruction then project name. */
  readonly assignments: AssignmentMatrix
  /**
   * The search query (D-14): absent or blank while the toolbar's
   * search is not active. Only the rendering half lives here — the
   * input, the shortcuts and the toggle interplays are the search
   * card's.
   */
  readonly searchQuery?: string
}>()

const emit = defineEmits<{ 'add-project': []; 'scan-folder': [] }>()

const { t } = useI18n()

// The floating-layer owner (T-368): created here once per frame —
// an instance, not the module singleton — provided to every
// descendant, rendered by the ONE host below; its scope teardown
// (floating.ts) closes the layer and drops its listeners with the
// frame.
provide(FloatingLayerKey, createFloatingLayer())

const isHeading = (row: LibraryRow): row is LibraryHeading => row.kind === 'heading'
const isInstruction = (row: LibraryRow): row is LibraryInstruction => row.kind === 'instruction'

/** True while the library holds at least one instruction row. */
const hasInstructions = computed(() => props.rows.some((row) => row.kind === 'instruction'))

/** The trimmed, lower-cased query; empty when no search is active. */
const query = computed(() => (props.searchQuery ?? '').trim().toLowerCase())

/** True while a non-blank query is in force. */
const searching = computed(() => query.value !== '')

/**
 * The rows the tbody renders. Nothing — while the region shows one of
 * the two library states (no project columns, or a library without
 * instructions: the state owns the region, the D-259 reading). All
 * rows — without a query. While searching — the matched instructions
 * plus the headings with a matching descendant (D-14). A linear walk:
 * an instruction belongs to its nearest preceding shallower heading
 * (the flat `library_items` order rule, DB-005/DB-011 — the pop below
 * keeps the walk correct even for a list that violates the depth
 * grammar the seed follows), and the heading stack never exceeds the
 * two nesting levels (depth 0|1), so the marking is O(n) over the row
 * list; the rows are filtered back into document order by identity.
 */
const visibleRows = computed<readonly LibraryRow[]>(() => {
  if (props.projects.length === 0) return []
  if (!hasInstructions.value) return []
  if (!searching.value) return props.rows
  const matched = new Set<LibraryRow>()
  const openHeadings: LibraryHeading[] = []
  for (const row of props.rows) {
    if (row.kind === 'heading') {
      while (openHeadings.length > 0 && openHeadings[openHeadings.length - 1].depth >= row.depth) {
        openHeadings.pop()
      }
      openHeadings.push(row)
    } else if (row.name.toLowerCase().includes(query.value)) {
      matched.add(row)
      while (openHeadings.length > 0 && openHeadings[openHeadings.length - 1].depth >= row.depth) {
        openHeadings.pop()
      }
      for (const open of openHeadings) matched.add(open)
    }
  }
  return props.rows.filter((row) => matched.has(row))
})

/** The instruction rows among the visible ones (the search state's count). */
const visibleInstructionCount = computed(
  () => visibleRows.value.filter((row) => row.kind === 'instruction').length,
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
 * matrix renders rows.
 */
type EmptyKind = 'projects' | 'instructions' | 'search'
const emptyKind = computed<EmptyKind | null>(() => {
  if (props.projects.length === 0) return 'projects'
  if (!hasInstructions.value) return 'instructions'
  if (searching.value && visibleInstructionCount.value === 0) return 'search'
  return null
})

/**
 * The persistent live region's text: the active state's message,
 * empty at rest. The region itself mounts for the frame's whole life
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
  <!-- The frame only — the spec's behavioral truth (docs/spec.md) wins
       where it disagrees with the reference. The reference's
       role="region" is dropped: an explicit role would strip <main> of
       its implicit main landmark (the aria-label alone names it). -->
  <main class="matrix-wrap" :aria-label="t('shell.matrix.regionLabel')" tabindex="0">
    <table class="matrix">
      <caption class="visually-hidden">
        {{
          t('shell.matrix.caption')
        }}
      </caption>

      <colgroup>
        <col class="col-check" />
        <col class="col-name" />
        <col v-for="project in projects" :key="project.name" class="col-proj" />
      </colgroup>

      <thead>
        <tr>
          <th scope="col" class="c-check">
            <input type="checkbox" :aria-label="t('shell.matrix.selectAll')" />
          </th>
          <th id="instruction-header" scope="col" class="c-name">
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
          </th>
          <ProjectColumnHeader v-for="project in projects" :key="project.name" :project="project" />
        </tr>
      </thead>

      <tbody>
        <template v-for="row in visibleRows" :key="row.name">
          <MatrixHeadingRow v-if="isHeading(row)" :heading="row" :column-count="projects.length" />
          <MatrixInstructionRow
            v-else-if="isInstruction(row)"
            :row="row"
            :projects="projects"
            :row-assignments="assignments[row.name]"
          />
        </template>
      </tbody>
    </table>

    <!-- The ONE floating-layer host (T-368): renders exactly the open
         layer, positioned from its live anchor (scroll-followed,
         floating.ts), nothing when none is open. -->
    <MatrixFloatingLayer />

    <!-- The persistent live region (the house pattern — SyncPanel's
         progress hint): mounted for the frame's whole life, filled
         while a UI-012 state is active, empty at rest, so a state
         appearing mid-session (the last instruction deleted, a search
         emptying the list) is announced through a region that was
         already there; whether the announcement fires is a
         manual-smoke hand check once the states are reachable
         (D-259). The visible messages below are the sighted copy. -->
    <p class="visually-hidden" aria-live="polite">{{ liveMessage }}</p>

    <!-- The UI-012 empty states (one at a time, the emptyKind
         precedence). "Add project" emits to the shell's flow (T-157);
         "Scan folder" emits to the shell's scan flow (T-158, NFR-015's
         S2 entry). -->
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
  </main>
</template>
