<script setup lang="ts">
// DEV showcase (T-366, T-166): the archived-projects window (PRJ-013…018)
// with the seed's demo list — color dot, name, path, "Archived <date>"
// and the origin wording, each row ending in the live Restore action:
// confirm, then project_restore — a confirmed restore removes the row
// and keeps the focus inside. The demo ids name no mock fixture row, so
// IN THIS GALLERY every restore lands the mock's typed unknown-id
// refusal in the window's error region (the refusal surface is part of
// the behavior; with real ids the happy path runs unchanged).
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
