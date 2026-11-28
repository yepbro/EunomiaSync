<script setup lang="ts">
// DEV showcase (T-152): the matrix region's three UI-012 empty states
// (MAIN-010) side by side, so the reviewer and the owner can see each
// state (and its actions) in both themes without driving the props by
// hand. The frames ride the REAL seed library for the search state;
// the query is fabricated here (data, not behavior).
//
// The running skeleton never shows any of the three: the seed always
// has projects and rows, and the toolbar's search input is unwired —
// the search card passes the query into the frame (searchQuery). The
// state actions are inert stubs: the dialogs they would open are the
// projects/library cards' (the dialog infrastructure is T-149's).
import { useI18n } from 'vue-i18n'
import MatrixFrame from '../../components/shell/MatrixFrame.vue'
import { assignments, library, projects } from '../seed'

// The gallery binds v-model:open on every mounted screen; these roots
// are not dialogs and declare no model, so drop the attribute
// fallthrough (otherwise the binding lands as a stray open="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const solo = projects[0]
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.matrixEmptyStates') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.matrixEmptyStatesHint') }}</p>
    <div class="stack">
      <MatrixFrame :projects="[]" :rows="[]" :assignments="{}" />
      <MatrixFrame :projects="[solo]" :rows="[]" :assignments="{}" />
      <MatrixFrame
        :projects="[solo]"
        :rows="library"
        :assignments="assignments"
        search-query="zzz nothing in the seed matches this"
      />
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
