<script setup lang="ts">
// DEV showcase (T-366): the archived-projects window (PRJ-013…018)
// with the seed's demo list — color dot, name, path, "Archived <date>"
// and the origin wording, each row ending in the inert Restore action.
import { useI18n } from 'vue-i18n'
import ArchivedProjectsDialog from '../../components/projects/ArchivedProjectsDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { archivedProjects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<
  AppDialogs['projects.archived']['payload'],
  AppDialogs['projects.archived']['result']
>()
dialog.show({ rows: archivedProjects })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsArchived') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsArchivedHint') }}</p>
    <ArchivedProjectsDialog v-if="dialog.open" :dialog="dialog" />
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). */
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
  margin: 0 0 12px;
}
</style>
