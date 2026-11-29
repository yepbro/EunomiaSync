<script setup lang="ts">
// One assignment cell (T-364, MAIN-001…005, MAIN-007, MAIN-032, §11.2,
// NFR-019/020): the mock-up's `td.c-cell` (docs/prototype/index.html
// 425–487; the select/id/icon structure app.js builds in
// buildVariantSelects and refreshCellIcons) as a component. SINCE
// T-172 (the R4 ruling, D-311) the eight §11.2 states are derived in
// ONE place — the pure `deriveCellState` in ./cell-state.ts — and
// this component is the VIEW over the discriminated `CellState`: the
// template switches on `cell.kind` (rows 1–6) and the two modifiers
// (`cell.changed` — row 7's dimmed cell with its visible "(changed)"
// suffix and tooltip; `cell.unavailable` — row 8's disabled controls,
// the header carrying the warning icon), and the accessible name
// composes "instruction — project: state" through `cellStateLabel`
// (NFR-019). Told apart by SHAPE, not color (NFR-020). Every cell
// carries the "+" affordance (MAIN-007) on ALL SIX arms — §11.2 line
// 812's sentence after the table is explicitly additive ("Every
// cell, assigned or not, ALSO carries it"), the round-1 review's
// P1-1 (the demo hides it on custom and unchecked cells; the spec
// wins, the D-212 precedent), and the two custom arms additionally
// carry their edit/delete pair (rows 4–5). The eye button opens the
// read-only variant
// popover (MAIN-032) through the matrix's ONE floating-layer owner
// (T-368, useFloatingLayer via provide/inject): the cell holds NO
// layer state — the owner's aria-expanded fact derives from the
// state's trigger, and the open call snapshots the entries. ENTER
// (§11.3, MAIN-001's "the select's variant picker"; D-311 reading 3):
// the cell claims Enter from itself or its assign checkbox only (a
// button's Enter keeps its native activation) and only when the state
// carries an ACTIVE select (the main/variant/empty arms on an
// available column), then focuses the select and calls its picker —
// demo mechanics (app.js 1443–1456): `showPicker()` when the UA has
// it, `click()` otherwise; no floating layer, no per-cell layer state.
// BARE-MOUNT FALLBACK (D-294 reading 3): without a provider this cell
// falls back to the same module singleton and renders its own
// MatrixFloatingLayer instance (the DEV showcases and the component
// specs mount cells bare); under the grid's provider the fallback
// stays dormant and the grid's single host renders the layer.
// CONTAINER-AGNOSTIC: props in, one cell's content out; the popover
// positioning computes from anchor data (floating.ts). SINCE T-169
// (the virtualized grid) the cell renders the grid's cell element — a
// `div[role="gridcell"]`, the ARIA-grid twin of the old `<td>`
// (MAIN-010/NFR-022: the virtualized grid speaks aria-rowindex/
// aria-colindex, and a real `<table>` cannot carry the
// absolutely-positioned virtual window) — and takes the OPTIONAL
// `gridColumn` fact from the grid; without it (the bare-mounted
// showcases and specs) the cell renders the pre-T-169 static markup.
import { computed, inject, useTemplateRef, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import { FloatingLayerKey, useFloatingLayer, type VariantEntry } from './floating'
import { PROJ_W, ROW_H } from './grid-metrics'
import { deriveCellState, cellStateLabel } from './cell-state'
import type { Assignment, LibraryInstruction, Variant } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

const props = defineProps<{
  /** The instruction row: its variants and main text feed the select
   *  and the popover. */
  readonly row: LibraryInstruction
  /** The column's project. */
  readonly project: Project
  /** This cell's assignment (the seed matrix's cell). */
  readonly assignment: Assignment
  /**
   * The column's grid fact (T-169): the ABSOLUTE column index (for
   * aria-colindex; 0-based, the grid adds the two pinned columns) and
   * the content x of the column's left edge. Present for every
   * grid-rendered cell; absent on bare mounts — the cell then renders
   * unpositioned, exactly the pre-T-169 markup.
   */
  readonly gridColumn?: { readonly index: number; readonly x: number }
}>()

const { t } = useI18n()

/**
 * The ONE derived state (D-311): everything below reads it — the
 * template's shape switch, the modifiers, the accessible name and the
 * Enter guard alike. The derivation is pure and table-tested against
 * §11.2's eight rows (cell-state.spec.ts).
 */
const cell = computed(() => deriveCellState(props.assignment, props.row, props.project))

/** The state's screen-reader label (§11.2 column 3, then "(changed)"). */
const stateLabel = computed(() => cellStateLabel(cell.value, t))

/** The cell's accessible name: "instruction — project: state" (NFR-019). */
const accessibleName = computed(() =>
  t('matrix.cell.name', {
    instruction: props.row.name,
    project: props.project.name,
    state: stateLabel.value,
  }),
)

/**
 * The arms with an ACTIVE inline select (§11.2 rows 2/3/6 — main,
 * alternative, empty variant): the select renders, and it is also the
 * eye's arm set (MAIN-032: an assigned cell with a variant select
 * carries the eye). The custom arms render the DISABLED "Custom"
 * select instead (rows 4/5); row 1 renders no select at all.
 */
const activeSelect = computed(
  () => cell.value.kind === 'main' || cell.value.kind === 'variant' || cell.value.kind === 'empty',
)

/** The two custom-text arms (rows 4/5): edit/delete icons ride
 *  BESIDE the "+" affordance (§11.2 line 812 is additive; the
 *  pre-round-1 "replace" reading is overturned — D-311's round-1
 *  P1-1 disposition). */
const customText = computed(() => cell.value.kind === 'custom' || cell.value.kind === 'extend')

/**
 * The active select's selected option: `null` = the "Main" option
 * (the main arm, and the empty main's `variant: null`); otherwise the
 * named variant's option.
 */
const selectedName = computed<string | null>(() => {
  switch (cell.value.kind) {
    case 'variant':
    case 'empty':
      return cell.value.variant
    default:
      return null
  }
})

/** The extend chip's tooltip (MAIN-034): the base variant's name —
 *  `null` resolving to the localized "Main" (the settled fallback). */
const extendMarkTitle = computed(() => {
  const state = cell.value
  if (state.kind !== 'extend') return ''
  const base = state.base === null ? t('matrix.cell.mainVariant') : state.base
  return t('matrix.custom.extendMarkTitle', { variant: base })
})

/** The select's own label (the demo's aria-label fact, app.js ~267). */
const selectLabel = computed(() => t('matrix.cell.assignedText', { instruction: props.row.name }))

/**
 * The popover's entries (MAIN-032): every variant of the row, the main
 * variant first, with its FULL text (library.ts is the text source —
 * the real app fetches per-variant through `variant_get`), the
 * assigned one marked, empty ones noted.
 */
const popoverEntries = computed<readonly VariantEntry[]>(() => [
  {
    name: t('matrix.popover.mainVariantLabel'),
    text: props.row.text ?? '',
    isEmpty: props.row.text === null,
    current: selectedName.value === null,
  },
  ...props.row.variants.map((v: Variant) => ({
    name: v.name,
    text: v.text,
    isEmpty: v.text === '',
    current: selectedName.value === v.name,
  })),
])

// --- The popover rides the ONE floating-layer owner (T-368): the
// --- cell holds no layer state — the eye toggles through the owner. ---
// Bare mounts (no provider — the showcases, the specs) fall back to
// the same module singleton and render their own host instance;
// provided cells render nothing here (the frame's host does).
const provided = inject(FloatingLayerKey)
const layer = provided ?? useFloatingLayer()
const bareHost = provided === undefined

/** The eye element — the trigger the owner's state names when open. */
const eye = useTemplateRef<Element>('eye')

/** True while THIS cell's eye is the open layer's trigger. */
const popoverOpen = computed(
  () =>
    layer.state.value !== null &&
    layer.state.value.kind === 'popover' &&
    layer.state.value.trigger === eye.value,
)

const togglePopover = (): void => {
  if (popoverOpen.value) {
    layer.close()
    return
  }
  if (eye.value === null) return
  layer.open({ kind: 'popover', entries: popoverEntries.value }, eye.value)
}

/**
 * Enter opens the select's variant picker (§11.3; D-311 reading 3).
 * The cell claims the key only from ITSELF or its assign checkbox —
 * the demo's guard (app.js 1431–1432): a button's Enter keeps its
 * native activation — and only when the state carries an ACTIVE
 * select on an available column (the custom arms' select is disabled
 * on purpose; focusing it would trip the picker's refusal). Demo
 * mechanics: focus the select, then `showPicker()` when the UA has
 * it, `click()` otherwise.
 */
const onCellKeydown = (event: KeyboardEvent): void => {
  if (event.key !== 'Enter') return
  const target = event.target
  const cellEl = event.currentTarget
  if (!(target instanceof HTMLElement) || !(cellEl instanceof HTMLElement)) return
  if (target !== cellEl && !target.classList.contains('assign')) return
  if (!activeSelect.value || cell.value.unavailable) return
  const select = cellEl.querySelector('.variant-select')
  if (!(select instanceof HTMLSelectElement)) return
  event.preventDefault()
  select.focus()
  // `showPicker` is missing on older UAs (and in happy-dom); the
  // demo's fallback click keeps the focus-at-least behavior. The cast
  // keeps the module compiling against older lib.dom too.
  const picker = select as HTMLSelectElement & { showPicker?: () => void }
  try {
    if (typeof picker.showPicker === 'function') picker.showPicker()
    else select.click()
  } catch {
    select.click()
  }
}

/**
 * The grid cell's positioning (T-169): absolutely placed at the
 * column's content x, the column width and the row height inlined —
 * the virtualized row's window cannot express column offsets in flow.
 * Undefined on bare mounts (no grid fact): the cell keeps the
 * pre-T-169 static flow.
 */
const gridStyle = computed<CSSProperties | undefined>(() => {
  const col = props.gridColumn
  if (col === undefined) return undefined
  return {
    position: 'absolute',
    insetBlockStart: '0',
    insetInlineStart: `${col.x}px`,
    inlineSize: `${PROJ_W}px`,
    blockSize: `${ROW_H}px`,
  }
})
</script>

<template>
  <!-- The grid's cell element (T-169): the ARIA-grid twin of the old
       <td> — role=gridcell, aria-colindex only under the grid (the
       grid fact), absolutely positioned by the inline style there. -->
  <div
    role="gridcell"
    class="c-cell"
    :class="{ 'cell-changed': cell.changed }"
    :aria-colindex="gridColumn === undefined ? undefined : gridColumn.index + 3"
    :style="gridStyle"
    :title="cell.changed ? t('matrix.cell.changedTitle') : undefined"
    @keydown="onCellKeydown"
  >
    <span class="cell-assign">
      <input
        type="checkbox"
        class="assign"
        :checked="cell.kind !== 'none'"
        :disabled="cell.unavailable"
        :aria-label="accessibleName"
      />
      <!-- Inline variant select on an assigned cell (MAIN-001); a
           custom cell shows the DISABLED "Custom" select (§11.2 rows
           4/5), an empty variant adds the dashed border (§11.2 row 6). -->
      <select
        v-if="activeSelect"
        class="variant-select"
        :class="{ 'variant-select--empty': cell.kind === 'empty' }"
        :disabled="cell.unavailable"
        :aria-label="selectLabel"
      >
        <option value="main" :selected="selectedName === null">
          {{ t('matrix.cell.mainVariant') }}
        </option>
        <option
          v-for="v in row.variants"
          :key="v.name"
          :value="v.name"
          :selected="selectedName === v.name"
        >
          {{ v.name }}
        </option>
      </select>
      <select v-else-if="customText" class="variant-select" disabled :aria-label="selectLabel">
        <option value="custom" selected>{{ t('matrix.cell.customLabel') }}</option>
      </select>
      <!-- Extend-mode marker chip (MAIN-034): the dashed "+" — the
           custom text supplements the named base variant. -->
      <span v-if="cell.kind === 'extend'" class="extend-mark" :title="extendMarkTitle">+</span>
      <!-- Per-cell icon cluster; an unavailable column carries none
           (the demo removes the box, app.js ~2610). -->
      <span v-if="!cell.unavailable" class="cell-icons">
        <button
          v-if="customText"
          type="button"
          class="cell-icon cell-icon--edit"
          :title="
            cell.kind === 'extend'
              ? t('matrix.custom.editExtend', {
                  variant: cell.base === null ? t('matrix.cell.mainVariant') : cell.base,
                  instruction: row.name,
                  project: project.name,
                })
              : t('matrix.custom.edit', { instruction: row.name, project: project.name })
          "
          :aria-label="
            cell.kind === 'extend'
              ? t('matrix.custom.editExtend', {
                  variant: cell.base === null ? t('matrix.cell.mainVariant') : cell.base,
                  instruction: row.name,
                  project: project.name,
                })
              : t('matrix.custom.edit', { instruction: row.name, project: project.name })
          "
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
            />
          </svg>
        </button>
        <button
          v-if="customText"
          type="button"
          class="cell-icon cell-icon--delete"
          :title="t('matrix.custom.delete', { instruction: row.name, project: project.name })"
          :aria-label="t('matrix.custom.delete', { instruction: row.name, project: project.name })"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
            />
          </svg>
        </button>
        <button
          v-if="activeSelect"
          ref="eye"
          type="button"
          class="cell-icon cell-icon--eye"
          :aria-expanded="popoverOpen"
          :title="t('matrix.popover.showTexts', { instruction: row.name })"
          :aria-label="t('matrix.popover.showTexts', { instruction: row.name })"
          @click="togglePopover()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
            />
          </svg>
        </button>
        <!-- The "+" affordance on EVERY cell (MAIN-007; §11.2 line
             812's sentence after the table is explicitly additive —
             "Every cell, assigned or not, also carries it", and
             MAIN-001 repeats it), the two custom arms included (their
             editor entry point — the same per-project editor the edit
             icon opens): opens the per-project custom editor — the
             editor card's behavior. -->
        <button
          type="button"
          class="cell-icon cell-icon--add"
          :title="t('matrix.custom.add', { instruction: row.name, project: project.name })"
          :aria-label="t('matrix.custom.add', { instruction: row.name, project: project.name })"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z" />
          </svg>
        </button>
      </span>
    </span>
    <!-- The visible "(changed)" suffix (§11.2 row 7): color is not the
         only signal (NFR-020). -->
    <span v-if="cell.changed" class="cell-changed-mark">
      {{ t('matrix.cell.changedSuffix') }}
    </span>
    <!-- Bare-mount fallback (D-294 reading 3, the script comment): a
         provided cell renders nothing here — the grid's host does. -->
    <MatrixFloatingLayer v-if="bareHost && popoverOpen" />
  </div>
</template>
