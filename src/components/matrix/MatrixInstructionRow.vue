<script setup lang="ts">
// One instruction row of the matrix (T-364, MAIN-001/MAIN-006…009,
// MAIN-015…023, LIB-005…007): the mock-up's instruction-row markup
// (docs/prototype/index.html, e.g. 401–488 for a plain row, 1101–1121
// for a hidden one, 1375–1391 for an empty instruction) as a component
// — the row-selection checkbox, the name cell (edit pencil, empty
// mark, variant chip, hidden chip) and one MatrixCell per project
// column. The hide/restore eye button is MAIN-012's behavior card's —
// the demo injects it with JS; the skeleton renders the static markup.
// SINCE T-169 (the virtualized grid) the row renders its CELLS — a
// fragment of `div` ARIA-grid twins of the old `td`/`th`; the grid's
// row element owns the positioned row box, the row-level classes
// (row-hidden) and the aria-rowindex, so this component receives the
// project COLUMN WINDOW (only the visible columns, each with its
// absolute index and content x) instead of the whole project list.
// SINCE T-170 the row's facts are the structural MatrixInstructionTree
// (tree.ts): the depth ceiling is lifted to the domain's full range —
// the indent is the owning heading's depth + 1 (ALG-021) whatever the
// data model above serves.
// The `row-hidden` styling keys on the row's own flag the grid puts
// on the row element. CONTAINER-AGNOSTIC: props in, one row's cells
// out — the script never touches the DOM order.
import { useI18n } from 'vue-i18n'
import MatrixCell from './MatrixCell.vue'
import type { Assignment, LibraryInstruction } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { MatrixInstructionTree } from './tree'

/** One visible project column as the grid hands it to the row. */
export type GridColumn = {
  /** The column's project. */
  readonly project: Project
  /** The column's ABSOLUTE index (0-based, after the pinned pair). */
  readonly index: number
  /** The column's content x (the absolute-positioned cell's left). */
  readonly x: number
}

defineProps<{
  /** The instruction row: the tree facts (name, indent depth, the
   *  empty/hidden/variants facts the name cell renders). */
  readonly row: MatrixInstructionTree
  /** The visible project columns (the grid's window), in column
   *  order — one MatrixCell each. */
  readonly columns: readonly GridColumn[]
  /** This row's cells keyed by project name (the seed matrix's row). */
  readonly rowAssignments: Readonly<Record<string, Assignment>>
}>()

const { t } = useI18n()
</script>

<template>
  <!-- The pinned check cell: the row-selection checkbox (§7.4 bulk
       operations) — renders unchecked; the selection state is the
       matrix behavior card's; the toolbar chip counts through App.vue. -->
  <div role="gridcell" class="c-check" aria-colindex="1">
    <input
      type="checkbox"
      class="row-sel"
      :aria-label="t('matrix.row.selectRow', { name: row.name })"
    />
  </div>
  <div role="rowheader" class="c-name" aria-colindex="2" :style="{ '--depth': row.depth }">
    <span v-if="row.text === null" class="name-wrap" :title="t('matrix.row.emptyTitle')">
      <button
        type="button"
        class="edit-btn"
        :aria-label="t('matrix.row.editInstruction', { name: row.name })"
      ></button>
      <span class="empty-mark" aria-hidden="true"></span>
      <span class="name name-empty">{{ row.name }}</span>
      <span class="visually-hidden">{{ t('matrix.row.emptyMark') }}</span>
    </span>
    <span v-else class="name-wrap">
      <button
        type="button"
        class="edit-btn"
        :aria-label="t('matrix.row.editInstruction', { name: row.name })"
      ></button>
      <span class="name">{{ row.name }}</span>
      <span
        v-if="row.variants.length > 0"
        class="chip"
        :title="
          t('matrix.row.variantChipTitle', { count: row.variants.length }, row.variants.length)
        "
      >
        {{ row.variants.length }}
      </span>
      <span v-if="row.hidden" class="hidden-chip">{{ t('matrix.row.hiddenChip') }}</span>
    </span>
  </div>
  <!-- One cell per VISIBLE column (the grid's window); each MatrixCell
       carries its own absolute aria-colindex and content x. The row
       cast: MatrixCell's frozen prop still caps depth at the seed's
       1|2, and the cell reads name/text/variants only (verified
       against its usages — depth and hidden never cross it), so the
       ceiling is invisible to everything it renders; widening that
       prop is the MatrixCell owner's move (T-170/D-305: the minimal
       forced seam the frozen wall leaves this card). -->
  <MatrixCell
    v-for="column in columns"
    :key="column.project.name"
    :row="row as LibraryInstruction"
    :project="column.project"
    :assignment="rowAssignments[column.project.name]"
    :grid-column="{ index: column.index, x: column.x }"
  />
</template>
