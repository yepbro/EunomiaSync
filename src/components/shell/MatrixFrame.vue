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
// the grid inside is the focusable role=grid scroller.
import { useI18n } from 'vue-i18n'
import MatrixGrid from '../matrix/MatrixGrid.vue'
import type { AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

defineProps<{
  /** The tracked projects: one pinned-width column each. */
  readonly projects: readonly Project[]
  /** The library rows in document order (the seed's `library`). */
  readonly rows: readonly LibraryRow[]
  /** The assignment cells, keyed by instruction then project name. */
  readonly assignments: AssignmentMatrix
  /**
   * The search query (D-14): absent or blank while the toolbar's
   * search is not active. The search card's behavior — forwarded.
   */
  readonly searchQuery?: string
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
      :search-query="searchQuery"
      @add-project="emit('add-project')"
      @scan-folder="emit('scan-folder')"
    />
  </main>
</template>
