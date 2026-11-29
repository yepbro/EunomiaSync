<script setup lang="ts">
// One heading row of the matrix (T-364, MAIN-015…023): the mock-up's
// `tr.row-heading` markup (docs/prototype/index.html 369–383) as a
// component — the caret button (the collapse behavior itself is
// UI-004's card; the skeleton renders the reference's static
// aria-expanded="true" state), the section name and the fill cell.
// SINCE T-169 (the virtualized grid) the row renders its CELLS — a
// fragment of `div` ARIA-grid twins of the old `td`/`th` (the grid's
// row element is the grid's; the cells position themselves from the
// grid-metrics constants: the pinned pair in flow, the fill cell
// absolutely placed across every project column, announced to screen
// readers with aria-colspan since the virtual window renders only the
// visible columns). CONTAINER-AGNOSTIC: props in, one row's cells out
// — the script never touches the DOM order.
import { useI18n } from 'vue-i18n'
import { PINNED_W, PROJ_W } from './grid-metrics'
import type { LibraryHeading } from '../../stores/library/types'

defineProps<{
  /** The heading row (name + tree depth). */
  readonly heading: LibraryHeading
  /** The project column count: the fill cell spans them. */
  readonly columnCount: number
}>()

const { t } = useI18n()
</script>

<template>
  <!-- The pinned check cell (empty, decorative — the mock-up's
       aria-hidden fill). -->
  <div class="c-check" aria-hidden="true"></div>
  <!-- data-level is the demo's markup fact (the section's `##`/`###`
       depth: tree depth 0 is a level-2 heading, 1 a level-3 one). -->
  <div
    role="rowheader"
    class="c-name"
    aria-colindex="2"
    :data-level="heading.depth + 2"
    :style="{ '--depth': heading.depth }"
  >
    <span class="name-wrap"
      ><button
        type="button"
        class="caret-btn"
        aria-expanded="true"
        :aria-label="t('matrix.row.toggleSection', { name: heading.name })"
      ></button
      ><span class="hname">{{ heading.name }}</span></span
    >
  </div>
  <!-- The fill cell: one cell spanning every project column — the
       virtual window renders no per-column cells here, so the span is
       announced with aria-colspan (aria-colindex of the FIRST spanned
       column) and positioned across the full columns' width. -->
  <div
    role="gridcell"
    class="c-fill"
    aria-colindex="3"
    :aria-colspan="columnCount"
    :style="{
      position: 'absolute',
      insetBlockStart: '0',
      insetInlineStart: `${PINNED_W}px`,
      inlineSize: `${columnCount * PROJ_W}px`,
      blockSize: '100%',
    }"
  ></div>
</template>
