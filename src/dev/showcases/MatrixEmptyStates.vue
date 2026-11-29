<script setup lang="ts">
// DEV showcase (T-152): the matrix region's three UI-012 empty states
// (MAIN-010) side by side, so the reviewer and the owner can see each
// state (and its actions) in both themes without driving the props by
// hand. The frames ride the REAL seed library for the search state;
// the query is fabricated here (data, not behavior).
//
// The running app never shows any of the three: the seed always has
// projects and rows. SINCE T-180/D-316 the grid injects the matrix's
// UI-state owner (the searchQuery PROP is retired — the T-169 seam
// died with its consumer), so this showcase provides a LOCAL owner
// with the query set on it: the third frame's search state renders
// through the injected owner, while the first two keep their own
// states (the emptyKind precedence: no projects / no instructions
// wins over an active query — the landed D-259 reading). The state
// actions are inert stubs: the dialogs they would open are the
// projects/library cards' (the dialog infrastructure is T-149's).
import { provide } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFrame from '../../components/shell/MatrixFrame.vue'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { assignments, library, projects } from '../seed'

// The gallery binds v-model:open on every mounted screen; these roots
// are not dialogs and declare no model, so drop the attribute
// fallthrough (otherwise the binding lands as a stray open="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

// The LOCAL UI-state owner (the grid injects it): the search query is
// showcase DATA fabricated here — the toolbar writes the same ref in
// the real app.
const ui = useMatrixUi()
ui.searchQuery.value = 'zzz nothing in the seed matches this'
provide(matrixUiKey, ui)

const solo = projects[0]
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.matrixEmptyStates') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.matrixEmptyStatesHint') }}</p>
    <div class="stack">
      <MatrixFrame :projects="[]" :rows="[]" :assignments="{}" />
      <MatrixFrame :projects="[solo]" :rows="[]" :assignments="{}" />
      <MatrixFrame :projects="[solo]" :rows="library" :assignments="assignments" />
    </div>
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). The
   frames are the production .matrix-wrap boxes; the stack only spaces
   them (a child component's root node carries the parent's scope). */
.showcase {
  margin: 16px;
}

.showcase-title {
  font-size: 14px;
  margin: 0 0 8px;
}

.showcase-hint {
  color: var(--ink-muted);
  font-size: 11px;
  margin: 0 0 16px;
}

.stack > :not(:first-child) {
  margin-top: 24px;
}
</style>
