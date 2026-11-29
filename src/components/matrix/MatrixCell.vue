<script setup lang="ts">
// One assignment cell (T-364, MAIN-001…005, MAIN-007, MAIN-032, §11.2,
// NFR-019/020): the mock-up's `td.c-cell` (docs/prototype/index.html
// 425–487; the select/id/icon structure app.js builds in
// buildVariantSelects and refreshCellIcons) as a component. All eight
// §11.2 states render from data, told apart by SHAPE, not color
// (NFR-020):
//   not assigned   — bare checkbox, no select;
//   main variant   — checked + inline select showing "Main";
//   alternative    — checked + select with the variant's name;
//   custom text    — checked + DISABLED select "Custom" + edit/delete;
//   extend custom  — the same plus the dashed "+" chip (.extend-mark);
//   empty variant  — checked + DASHED-border select (the assigned
//                    variant's text is empty, LIB-014/D-13; an
//                    instruction with text: null has an empty main);
//   changed        — any state above, dimmed (.cell-changed), a visible
//                    "(changed)" suffix and a title tooltip;
//   unavailable    — the project column's status is `unavailable`
//                    (D-211 ruling 7: derived here, not stored in the
//                    seed): the cell renders disabled, the header
//                    carries the warning icon.
// Every cell carries the "+" affordance (MAIN-007) — the demo hides the
// icon cluster on unchecked cells, the spec wins ("Every cell, assigned
// or not", §11.2 line 810). Each cell's accessible name is
// "instruction — project: state", including "(changed)" (NFR-019).
// The eye button opens the read-only variant popover (MAIN-032) through
// the matrix's ONE floating-layer owner (T-368, useFloatingLayer via
// provide/inject): the cell holds NO layer state — the owner's
// aria-expanded fact derives from the state's trigger, and the open
// call snapshots the entries. BARE-MOUNT FALLBACK (D-294 reading 3):
// without a provider this cell falls back to the same module singleton
// and renders its own MatrixFloatingLayer instance (the DEV showcases
// and the component specs mount cells bare); under the grid's
// provider the fallback stays dormant and the grid's single host
// renders the layer. CONTAINER-AGNOSTIC: props in, one cell's content
// out; the popover positioning computes from anchor data (floating.ts).
// SINCE T-169 (the virtualized grid) the cell renders the grid's cell
// element — a `div[role="gridcell"]`, the ARIA-grid twin of the old
// `<td>` (MAIN-010/NFR-022: the virtualized grid speaks
// aria-rowindex/aria-colindex, and a real `<table>` cannot carry the
// absolutely-positioned virtual window) — and takes the OPTIONAL
// `gridColumn` fact from the grid; without it (the bare-mounted
// showcases and specs) the cell renders the pre-T-169 static markup.
import { computed, inject, useTemplateRef, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import { FloatingLayerKey, useFloatingLayer, type VariantEntry } from './floating'
import { PROJ_W, ROW_H } from './grid-metrics'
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

/** An unavailable project's cells render disabled (§11.2 row 8). */
const unavailable = computed(() => props.project.status === 'unavailable')

const isCustom = computed(() => props.assignment.state === 'custom')
const isExtend = computed(
  () => props.assignment.state === 'custom' && props.assignment.mode === 'extend',
)
/** Checked = assigned in any shape (custom cells toggle like the demo's). */
const assigned = computed(() => props.assignment.state !== 'none')

/**
 * The extend cell's base variant display name (MAIN-034: fixed while
 * the cell is custom; `base` names the variant assigned when "+" was
 * pressed, absent on a replace cell and defaulting to the main).
 */
const baseVariantName = computed(() =>
  props.assignment.state === 'custom'
    ? (props.assignment.base ?? t('matrix.cell.mainVariant'))
    : '',
)

/**
 * Empty variant (§11.2 row 6): the assigned variant's text is empty.
 * Reading: the seed's `Variant.text === ''` and an instruction's
 * `text === null` (an empty main) are the two empty shapes — the
 * demo's "empty variant assigned" cell is exactly the latter (D-211
 * ruling 7).
 */
const isEmptyVariant = computed(() => {
  const a = props.assignment
  if (a.state === 'main') return props.row.text === null
  if (a.state === 'variant') {
    const v = props.row.variants.find((candidate: Variant) => candidate.name === a.variant)
    return v !== undefined && v.text === ''
  }
  return false
})

/** The state's screen-reader label (§11.2 column 3), then "(changed)". */
const stateLabel = computed(() => {
  // Unavailable project (§11.2 row 8): the column's state names the
  // cell's label — the disabled cells of the column announce it.
  if (unavailable.value) return t('matrix.cell.stateUnavailable')
  const a = props.assignment
  let label: string
  switch (a.state) {
    case 'none':
      label = t('matrix.cell.stateNone')
      break
    case 'main':
      // Empty variant (§11.2 row 6): the assigned variant's text is
      // empty — its own label, not the main-variant one.
      label = isEmptyVariant.value ? t('matrix.cell.stateEmpty') : t('matrix.cell.stateMain')
      break
    case 'variant':
      label = isEmptyVariant.value
        ? t('matrix.cell.stateEmpty')
        : t('matrix.cell.stateVariant', { variant: a.variant })
      break
    case 'custom':
      label = a.mode === 'extend' ? t('matrix.cell.stateExtend') : t('matrix.cell.stateCustom')
      break
    default: {
      const exhaustive: never = a
      throw new Error(`unknown assignment state: ${String(exhaustive)}`)
    }
  }
  return a.dirty ? `${label} ${t('matrix.cell.changedSuffix')}` : label
})

/** The cell's accessible name: "instruction — project: state" (NFR-019). */
const accessibleName = computed(() =>
  t('matrix.cell.name', {
    instruction: props.row.name,
    project: props.project.name,
    state: stateLabel.value,
  }),
)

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
    current: props.assignment.state === 'main',
  },
  ...props.row.variants.map((v: Variant) => ({
    name: v.name,
    text: v.text,
    isEmpty: v.text === '',
    current: props.assignment.state === 'variant' && props.assignment.variant === v.name,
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
    :class="{ 'cell-changed': assignment.dirty }"
    :aria-colindex="gridColumn === undefined ? undefined : gridColumn.index + 3"
    :style="gridStyle"
    :title="assignment.dirty ? t('matrix.cell.changedTitle') : undefined"
  >
    <span class="cell-assign">
      <input
        type="checkbox"
        class="assign"
        :checked="assigned"
        :disabled="unavailable"
        :aria-label="accessibleName"
      />
      <!-- Inline variant select on an assigned cell (MAIN-001); a
           custom cell shows the DISABLED "Custom" select (§11.2 row 4),
           an empty variant adds the dashed border (§11.2 row 6). -->
      <select
        v-if="assigned && !isCustom"
        class="variant-select"
        :class="{ 'variant-select--empty': isEmptyVariant }"
        :disabled="unavailable"
        :aria-label="selectLabel"
      >
        <option value="main" :selected="assignment.state === 'main'">
          {{ t('matrix.cell.mainVariant') }}
        </option>
        <option
          v-for="v in row.variants"
          :key="v.name"
          :value="v.name"
          :selected="assignment.state === 'variant' && assignment.variant === v.name"
        >
          {{ v.name }}
        </option>
      </select>
      <select v-else-if="isCustom" class="variant-select" disabled :aria-label="selectLabel">
        <option value="custom" selected>{{ t('matrix.cell.customLabel') }}</option>
      </select>
      <!-- Extend-mode marker chip (MAIN-034): the dashed "+" — the
           custom text supplements the named base variant. -->
      <span
        v-if="isExtend"
        class="extend-mark"
        :title="t('matrix.custom.extendMarkTitle', { variant: baseVariantName })"
        >+</span
      >
      <!-- Per-cell icon cluster; an unavailable column carries none
           (the demo removes the box, app.js ~2610). -->
      <span v-if="!unavailable" class="cell-icons">
        <button
          v-if="isCustom"
          type="button"
          class="cell-icon cell-icon--edit"
          :title="
            isExtend
              ? t('matrix.custom.editExtend', {
                  variant: baseVariantName,
                  instruction: row.name,
                  project: project.name,
                })
              : t('matrix.custom.edit', { instruction: row.name, project: project.name })
          "
          :aria-label="
            isExtend
              ? t('matrix.custom.editExtend', {
                  variant: baseVariantName,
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
          v-if="isCustom"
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
          v-if="assigned && !isCustom"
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
        <!-- The "+" affordance on EVERY cell (MAIN-007): opens the
             per-project custom editor — the editor card's behavior. -->
        <button
          v-if="!isCustom"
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
    <span v-if="assignment.dirty" class="cell-changed-mark">
      {{ t('matrix.cell.changedSuffix') }}
    </span>
    <!-- Bare-mount fallback (D-294 reading 3, the script comment): a
         provided cell renders nothing here — the grid's host does. -->
    <MatrixFloatingLayer v-if="bareHost && popoverOpen" />
  </div>
</template>
