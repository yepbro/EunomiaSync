<script setup lang="ts">
// DEV showcase (T-364): the five project-column-header statuses
// (ok, dirty, external, unavailable, deleted) side by side, riding the
// seed projects that carry them (MAIN-028). Since T-169 the headers
// are laid out by the scoped div-grid row below — the production
// matrix no longer renders a table; each header keeps its real
// classes.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ProjectColumnHeader from '../../components/matrix/ProjectColumnHeader.vue'
import { projects } from '../seed'

// The gallery binds the dialog controller on every mounted screen;
// these roots are not dialogs and declare no such prop, so drop the
// attribute fallthrough (otherwise the binding lands as a stray
// dialog="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

/** One header per status, in the spec's enumeration order. */
const byStatus = computed(() => {
  const wanted = ['ok', 'dirty', 'external', 'unavailable', 'deleted'] as const
  return wanted
    .map((status) => projects.find((p) => p.status === status))
    .filter((p) => p !== undefined)
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.headerStates') }}</h2>
    <!-- The ARIA grid wrapper (T-222): the headers carry
         role=columnheader, and a columnheader must sit inside a row
         inside a grid (axe's aria-required-parent) — the demo strip
         restates the production header row's structure so the headers'
         real roles hold here too. -->
    <div class="header-states-grid" role="grid" :aria-label="t('dev.showcase.headerStates')">
      <div class="header-states-row" role="row">
        <ProjectColumnHeader v-for="project in byStatus" :key="project.name" :project="project" />
      </div>
    </div>
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). Since
   T-169 the matrix is a div grid, not a table: the wrapper restates
   the reference facts the production grid gives its header row — the
   flex line of .matrix-row, the .grid-headrow surface and bottom
   rule, the header cell's column width / block display / paddings
   (.c-proj, .grid-head .c-proj, .matrix-grid [role='row'] > *) and
   the visible divider between adjacent headers
   (.grid-head .c-proj + .c-proj). The ProjectColumnHeader keeps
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

/* The grid wrapper carries the strip's paint; the role=row line below
   it keeps the flex layout the headers lay out by (the restated
   production facts, unchanged). */
.header-states-grid {
  background: var(--surface-2);
  border-block-end: 1px solid var(--line);
}

.header-states-row {
  display: flex;
  align-items: stretch;
}

.header-states-row > .c-proj {
  inline-size: var(--w-proj);
  flex: none;
  display: block;
  padding: 3px 10px;
}

.header-states-row > .c-proj + .c-proj {
  border-inline-start: 1px solid var(--line);
}
</style>
