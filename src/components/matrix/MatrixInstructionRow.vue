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
// SINCE T-171 (LIB-001/008, D-307) the row renders its OWN FACTS when
// the row carries them — the variant count (the served `variantCount`
// fact, falling back to `variants.length` on the seed rows — equal on
// the wire's read), the creation/change dates (compact day-month
// visible, the full UI-020 form in the tooltip AND the sr label — the
// D-305 round-1 P2-1 parity pattern; the `<time datetime>` attribute
// carries the served ISO verbatim) and the colored project chips (the
// served labels verbatim — backend-derived, never recomputed here; the
// dot resolves the DB-040 member through the `--proj-<member>` tokens).
// The seed rows carry none of the optional facts, so the demo renders
// byte-compatibly (the T-170 icon precedent; D-307 reading 1). The two
// name-wrap arms merged into one so the chip and the facts render on
// the empty-instruction arm too (D-307 reading 4 — LIB-001's sentence
// covers every row; the seed's empty rows carry `variants: []`, so the
// demo shows no chip there either way).
// The `row-hidden` styling keys on the row's own flag the grid puts
// on the row element. CONTAINER-AGNOSTIC: props in, one row's cells
// out — the script never touches the DOM order.
import { computed, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixCell from './MatrixCell.vue'
import type { Assignment, LibraryInstruction } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import { isProjectColor } from '../../lib/project-colors'
import { formatDateTime, formatDayMonth } from '../../date'
import type { MatrixInstructionTree } from './tree'

/** One visible project column as the grid hands it to the row. */
export type GridColumn = {
  /** The column's project. */
  readonly project: Project
  /** The column's index in the VISIBLE list (0-based, after the
   *  pinned pair) — absolute only while no project is filtered away
   *  (since T-180/D-316 the filter shortens the list; the ARIA
   *  numbering stays truthful because aria-colindex is the
   *  visible-list position and aria-colcount the visible count). */
  readonly index: number
  /** The column's content x (the absolute-positioned cell's left). */
  readonly x: number
}

const props = defineProps<{
  /** The instruction row: the tree facts (name, indent depth, the
   *  empty/hidden/variants facts the name cell renders) plus the
   *  optional LIB-001 facts (the count, the dates, the chips). */
  readonly row: MatrixInstructionTree
  /** The visible project columns (the grid's window), in column
   *  order — one MatrixCell each. */
  readonly columns: readonly GridColumn[]
  /** This row's cells keyed by project name (the seed matrix's row). */
  readonly rowAssignments: Readonly<Record<string, Assignment>>
  /**
   * The grid's roving-focus identity (T-175, D-329 reading 2): the
   * ONE focused cell as { row, column } name tokens, passed by the
   * grid to EVERY row it renders. Absent on bare mounts (the specs,
   * the DEV showcases) — the cells then get no focus fact at all (no
   * tabindex attribute, the pre-T-175 markup). Present, each cell of
   * this row learns true (this row + this column) or false.
   */
  readonly focusCell?: { readonly row: string; readonly column: string }
}>()

const { t } = useI18n()

/**
 * LIB-001's count fact (D-307 reading 1): the served `variantCount`
 * wins when the row carries it; the seed rows fall back to
 * `variants.length` — the store types' own contract keeps them equal
 * on the wire's read ("equals `variants.length` on the wire's read").
 */
const variantCount = computed(() => props.row.variantCount ?? props.row.variants.length)

/**
 * The date facts (D-307 reading 3), computed once per fact: the exact
 * served ISO (the `<time datetime>` attribute — the deterministic test
 * oracle), the compact visible form (day-month through src/date) and
 * the full UI-020 string ("Created …" / "Changed …") that rides BOTH
 * the sighted tooltip and the visually-hidden label — the parity
 * pattern (a title alone is mouse-only). `null` — the fact is absent
 * (the seed rows, and the served view-model until the adoption card
 * widens it): nothing renders. Formatting goes through src/date with
 * its system defaults (UI-020: the system locale, local time with the
 * zone) — never hand-rolled here.
 */
const created = computed(() => {
  if (props.row.createdAt === undefined) return null
  return {
    iso: props.row.createdAt,
    compact: formatDayMonth(props.row.createdAt),
    full: t('matrix.row.createdFull', { date: formatDateTime(props.row.createdAt) }),
  }
})

/** The change-date fact — the same contract as `created`. */
const changed = computed(() => {
  if (props.row.updatedAt === undefined) return null
  return {
    iso: props.row.updatedAt,
    compact: formatDayMonth(props.row.updatedAt),
    full: t('matrix.row.changedFull', { date: formatDateTime(props.row.updatedAt) }),
  }
})

/** True while the row carries at least one optional fact — the facts
 *  group renders only then (the seed rows render none). */
const hasFacts = computed(
  () => created.value !== null || changed.value !== null || props.row.labels !== undefined,
)

/**
 * The chip dot's inline style: the DB-040 member resolved through the
 * `--proj-<member>` token. The wire's `color` is a plain string —
 * isProjectColor guards it; a miss sets no `--c` and the css rule's
 * own fallback (`var(--c, var(--ink-muted))` — the `.proj-color`
 * idiom) renders the muted gray (D-307 reading 5).
 */
const dotStyle = (color: string): CSSProperties | undefined =>
  isProjectColor(color) ? { '--c': `var(--proj-${color})` } : undefined

/**
 * The roving-focus fact for ONE of this row's cells (D-329 reading 2):
 * true when the grid's focused identity names this row and that
 * column; false for the row's other cells. Undefined on bare mounts
 * (no focus fact at all) — the undefined-vs-false split is what keeps
 * the bare cell's DOM attribute-free.
 */
const cellFocus = (columnName: string): boolean | undefined => {
  const focus = props.focusCell
  if (focus === undefined) return undefined
  return focus.row === props.row.name && focus.column === columnName
}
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
    <!-- The merged name-wrap (D-307 reading 4): the empty arm's title,
         mark and sr text ride their own conditional pieces; the count
         chip and the LIB-001 facts render on both arms. -->
    <span class="name-wrap" :title="row.text === null ? t('matrix.row.emptyTitle') : undefined">
      <button
        type="button"
        class="edit-btn"
        :aria-label="t('matrix.row.editInstruction', { name: row.name })"
      ></button>
      <span v-if="row.text === null" class="empty-mark" aria-hidden="true"></span>
      <span class="name" :class="{ 'name-empty': row.text === null }">{{ row.name }}</span>
      <span v-if="row.text === null" class="visually-hidden">{{ t('matrix.row.emptyMark') }}</span>
      <span
        v-if="variantCount > 0"
        class="chip"
        :title="t('matrix.row.variantChipTitle', { count: variantCount }, variantCount)"
      >
        {{ variantCount }}
      </span>
      <span v-if="row.hidden" class="hidden-chip">{{ t('matrix.row.hiddenChip') }}</span>
      <!-- The row's own facts (T-171, LIB-001/008): the two dates and
           the project chips, only when the row carries them. Each date
           is a <time> whose datetime attribute IS the served ISO (the
           deterministic oracle); the visible compact form is
           aria-hidden shorthand — the full string lives in the title
           and the visually-hidden label alike (the parity pattern).
           A chip's sr text is the project NAME — the same string its
           tooltip carries; the dot and the short visible label are
           decorative (aria-hidden), the color never the only signal. -->
      <span v-if="hasFacts" class="row-facts">
        <time
          v-if="created !== null"
          class="fact-date"
          :datetime="created.iso"
          :title="created.full"
        >
          <span class="visually-hidden">{{ created.full }}</span>
          <span aria-hidden="true">{{ created.compact }}</span>
        </time>
        <time
          v-if="changed !== null"
          class="fact-date"
          :datetime="changed.iso"
          :title="changed.full"
        >
          <span class="visually-hidden">{{ changed.full }}</span>
          <span aria-hidden="true">{{ changed.compact }}</span>
        </time>
        <span v-if="row.labels !== undefined" class="row-labels">
          <span
            v-for="label in row.labels"
            :key="label.projectId"
            class="proj-chip"
            :title="label.name"
          >
            <span class="proj-chip-dot" aria-hidden="true" :style="dotStyle(label.color)"></span>
            <span class="proj-chip-label" aria-hidden="true">{{ label.label }}</span>
            <span class="visually-hidden">{{ label.name }}</span>
          </span>
        </span>
      </span>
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
    :grid-focus="cellFocus(column.project.name)"
  />
</template>
