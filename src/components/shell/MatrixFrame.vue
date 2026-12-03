<script lang="ts">
export type { MatrixRegionError } from '../matrix/region-error'
</script>

<script setup lang="ts">
// The matrix REGION of the main window (T-363, MAIN-010): the shell's
// window region and layout only — a <main> landmark carrying the
// region's accessible name and the flex slot the toolbar and sync
// panel squeeze (MAIN-025). SINCE T-169 the matrix CONTAINER lives in
// the matrix family (matrix/MatrixGrid.vue — the 2026-11-26
// architecture review's L3/H2 ruling): the virtualized grid, the
// UI-012 empty states, the D-14 search slice, the live region and the
// floating-layer owner all belong to the grid; this file forwards the
// data props and the shell's add-project and scan-folder emits
// (T-158's scan entry rides the same re-emit chain) and renders
// nothing else. The region keeps its own visible identity (the aria-label —
// an explicit role would strip <main> of its implicit main landmark);
// the grid inside is the focusable role=grid scroller. SINCE T-180
// the grid consumes the matrix's UI-state owner directly
// (injectMatrixUi — D-316): the search query travels no prop through
// here (the T-169 placeholder seam retired with its consumer).
// SINCE T-434/D-439 the frame forwards ONE more display fact: the
// region-level error (the recorded write refusals and the two read
// refusals, resolved in App.vue) — the same props-down posture as the
// rows and assignments.
import { useI18n } from 'vue-i18n'
import MatrixGrid from '../matrix/MatrixGrid.vue'
import type { MatrixRegionError } from '../matrix/region-error'
import type { AssignmentCellMatrix, AssignmentMatrix } from '../../stores/library/types'
import type { MatrixRow } from '../matrix/tree'
import type { MatrixProject } from '../../stores/projects/types'

defineProps<{
  /** The tracked projects: one pinned-width column each — the served
   *  `ProjectColumn`s in the live app (the store feed since T-511),
   *  the seed demo's `Project`s in the gallery and the specs. */
  readonly projects: readonly MatrixProject[]
  /** The library rows in document order — the mapped served rows in
   *  the live app (T-444/D-403: served-tree.ts over the library
   *  store) or the seed demo rows in the gallery and the specs; both
   *  worlds flow through the same MatrixRow union. */
  readonly rows: readonly MatrixRow[]
  /** The assignment cells, keyed by the serving world's own token —
   *  the library store's sparse id-keyed matrix in the live app
   *  (T-512/D-458), the seed demo's full name-keyed one in its own. */
  readonly assignments: AssignmentMatrix | AssignmentCellMatrix
  /** The region's UI-011 error fact (D-439), resolved in App.vue;
   *  null at rest. */
  readonly regionError?: MatrixRegionError | null
}>()

const emit = defineEmits<{ 'add-project': []; 'scan-folder': [] }>()

const { t } = useI18n()
</script>

<template>
  <!-- The region only — the spec's behavioral truth (docs/spec.md)
       wins where it disagrees with the reference. The reference's
       role="region" is dropped: an explicit role would strip <main>
       of its implicit main landmark (the aria-label alone names it).
       The grid is the scroll region; the region box does not scroll
       (the empty states and the live region are its only other
       children, in flow below the grid). -->
  <main class="matrix-wrap" :aria-label="t('shell.matrix.regionLabel')">
    <MatrixGrid
      :projects="projects"
      :rows="rows"
      :assignments="assignments"
      :region-error="regionError ?? null"
      @add-project="emit('add-project')"
      @scan-folder="emit('scan-folder')"
    />
  </main>
</template>
