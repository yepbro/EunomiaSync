<script setup lang="ts">
// DEV showcase (T-364): one matrix cell per §11.2 state, laid out as
// div-grid rows ("state label + cell") — since T-169 the production
// matrix is a div grid, not a table, so the wrapper restates the
// reference row facts in scoped styles while every cell keeps its own
// real classes. The states ride REAL seed rows; the assignments are
// fabricated here (data, not behavior).
import { useI18n } from 'vue-i18n'
import MatrixCell from '../../components/matrix/MatrixCell.vue'
import { library, projects } from '../seed'
import type { Assignment, LibraryInstruction, Project } from '../seed'

// The gallery binds the dialog controller on every mounted screen;
// these roots are not dialogs and declare no such prop, so drop the
// attribute fallthrough (otherwise the binding lands as a stray
// dialog="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const byName = (name: string): LibraryInstruction => {
  const row = library.find((r) => r.kind === 'instruction' && r.name === name)
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error(`showcase seed drift: no instruction named ${name}`)
  }
  return row
}

const projectByName = (name: string): Project => {
  const p = projects.find((candidate) => candidate.name === name)
  if (p === undefined) throw new Error(`showcase seed drift: no project named ${name}`)
  return p
}

const responseTone = byName('Response tone')
const language = byName('Language of responses')
const naming = byName('Naming conventions')
const preCommit = byName('Pre-commit checks')
const yepbro = projectByName('yepbro/site')
const dejaVu = projectByName('utils/deja-vu')

const states: readonly {
  readonly labelKey: string
  readonly row: LibraryInstruction
  readonly project: Project
  readonly assignment: Assignment
}[] = [
  {
    labelKey: 'matrix.cell.stateNone',
    row: responseTone,
    project: yepbro,
    assignment: { state: 'none', dirty: false },
  },
  {
    labelKey: 'matrix.cell.stateMain',
    row: responseTone,
    project: yepbro,
    assignment: { state: 'main', dirty: false },
  },
  {
    labelKey: 'matrix.cell.stateVariant',
    row: language,
    project: yepbro,
    assignment: { state: 'variant', variant: 'Spanish', dirty: false },
  },
  {
    labelKey: 'matrix.cell.stateCustom',
    row: responseTone,
    project: yepbro,
    assignment: { state: 'custom', mode: 'replace', dirty: false },
  },
  {
    labelKey: 'matrix.cell.stateExtend',
    row: naming,
    project: yepbro,
    assignment: { state: 'custom', mode: 'extend', base: 'Strict', dirty: false },
  },
  {
    labelKey: 'matrix.cell.stateEmpty',
    row: preCommit,
    project: yepbro,
    assignment: { state: 'main', dirty: false },
  },
  {
    labelKey: 'matrix.cell.changedSuffix',
    row: responseTone,
    project: yepbro,
    assignment: { state: 'main', dirty: true },
  },
  {
    labelKey: 'matrix.header.subUnavailable',
    row: responseTone,
    project: dejaVu,
    assignment: { state: 'none', dirty: false },
  },
]
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.cellStates') }}</h2>
    <!-- The ARIA grid wrapper (T-222): the cells carry role=gridcell,
         and a gridcell must sit inside a row inside a grid (axe's
         aria-required-parent) — the demo table restates the production
         grid's row structure so the cells' real roles hold here too.
         The label is the row's header. -->
    <div class="cell-states-grid" role="grid" :aria-label="t('dev.showcase.cellStates')">
      <div v-for="state in states" :key="state.labelKey" class="cell-states-row" role="row">
        <span class="showcase-label" role="rowheader">{{ t(state.labelKey) }}</span>
        <MatrixCell :row="state.row" :project="state.project" :assignment="state.assignment" />
      </div>
    </div>
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). Since
   T-169 the matrix is a div grid, not a table: the wrapper restates
   the reference facts the production grid gives its rows and cells —
   the flex line, the 28px row floor and the bottom rule of
   .grid-body .matrix-row, the cell paddings of
   .matrix-grid [role='row'] > *, the 150px column width the grid
   inlines on every cell (base.css --w-proj). The MatrixCell keeps
   rendering its own real classes — a bare-mounted child root carries
   the parent's scope attribute, so these rules lay it out without
   replacing anything. */
.showcase {
  margin: 16px;
}

.showcase-title {
  font-size: 14px;
  margin: 0 0 8px;
}

.cell-states-grid {
  min-inline-size: 480px;
}

.cell-states-row {
  display: flex;
  align-items: center;
  min-block-size: 28px;
  border-block-end: 1px solid var(--border);
}

.showcase-label {
  inline-size: 220px;
  flex: none;
  padding: 3px 10px;
  color: var(--ink-muted);
  font-size: 11px;
}

.cell-states-row > .c-cell {
  inline-size: var(--w-proj);
  flex: none;
  /* The cited production rule's remaining declarations (the flex
     centering, the start alignment): in the grid they out-crowd the
     bare .c-cell { text-align: center } both by specificity and by
     the flex layout — the bare showcase needs them restated the same
     way, or the cell's cluster would sit centered. */
  display: flex;
  align-items: center;
  text-align: start;
  padding: 3px 10px;
}

/* The changed state's production tint (matrix-states.css's
   `.grid-body .matrix-row .c-cell.cell-changed`): the board's rows are
   not .grid-body/.matrix-row, so the production selector never fires
   here and the changed cell rendered on the bare page background — a
   pair production never shows (round-1 P1-1). Restated so the board
   scans the REAL pair: the suffix's strong ink on the changed tint. */
.cell-states-row > .c-cell.cell-changed {
  background-color: var(--cell-changed);
}
</style>
