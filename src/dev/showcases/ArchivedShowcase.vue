<script setup lang="ts">
// DEV showcase (T-439 re-worlding): the archived-projects window
// (PRJ-013…018) LIVE over the mock — the window reads the projects
// store's include_archived list on mount (D-396 readings 1/3), so the
// gallery stages no rows: the fixture world's archived rows are the
// demo list (the ExcludedShowcase/T-214 parity posture — profiles
// S/M/L all seed archived rows). Restore is the real flow: the
// confirm, then the store's project_restore — a confirmed restore
// removes the row, reloads the active columns and keeps the focus
// inside.
import { useI18n } from 'vue-i18n'
import ArchivedProjectsDialog from '../../components/projects/ArchivedProjectsDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<
  AppDialogs['projects.archived']['payload'],
  AppDialogs['projects.archived']['result']
>()
dialog.show(undefined)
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
