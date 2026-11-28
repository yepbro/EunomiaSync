<script setup lang="ts">
// DEV showcase (T-149): the restore-project confirmation (UI-010) on
// the seed's first archived demo project — the name arrives through
// the payload (the Placeholder fallback is gone).
import { useI18n } from 'vue-i18n'
import RestoreProjectDialog from '../../components/projects/RestoreProjectDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  RestoreProjectPayload,
  RestoreProjectResult,
} from '../../components/projects/RestoreProjectDialog.vue'
import { archivedProjects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const seedArchived = archivedProjects[0]
if (seedArchived === undefined) {
  throw new Error('showcase seed drift: no archived projects')
}

const dialog = useDialog<RestoreProjectPayload, RestoreProjectResult>()
dialog.show({ projectName: seedArchived.name })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsRestore') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsRestoreHint') }}</p>
    <RestoreProjectDialog v-if="dialog.open" :dialog="dialog" />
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
