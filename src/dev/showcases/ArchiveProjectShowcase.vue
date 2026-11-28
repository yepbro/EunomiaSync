<script setup lang="ts">
// DEV showcase (T-149/T-165): the archive confirmation (UI-010) on the
// seed's demo project — the name arrives through the payload (the
// Placeholder fallback is gone); a scan-origin project would add the
// PRJ-017 exclusions clause. Since the T-165 adoption the dialog is
// live: the confirm button enables on the typed name's exact match,
// Enter in the field confirms, and the domain result lands on the
// dialog object ('archive' | 'cancel' | 'close').
import { useI18n } from 'vue-i18n'
import ArchiveProjectDialog from '../../components/projects/ArchiveProjectDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  ArchiveProjectPayload,
  ArchiveProjectResult,
} from '../../components/projects/ArchiveProjectDialog.vue'
import { projects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const seedProject = projects[0]
if (seedProject === undefined) {
  throw new Error('showcase seed drift: no projects')
}

const dialog = useDialog<ArchiveProjectPayload, ArchiveProjectResult>()
dialog.show({ projectName: seedProject.name, origin: seedProject.origin })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsArchive') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsArchiveHint') }}</p>
    <ArchiveProjectDialog v-if="dialog.open" :dialog="dialog" />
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
