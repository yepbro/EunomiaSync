<script setup lang="ts">
// DEV showcase (T-150): the shared confirmation renderer's
// name-confirmation mode (UI-010) in the danger tone arm — the field's
// confirm button stays disabled until the typed name matches the
// payload's (compared trimmed, fail-closed on an empty target); Enter
// in the field submits through the confirm button. The demo copy is
// UI-010's one name-typing case (archiving a project) over the seed's
// first project (data, not copy).
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../../components/ui/ConfirmDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { ConfirmPayload, ConfirmResult } from '../../components/ui/ConfirmDialog.vue'
import { projects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const seedProject = projects[0]
if (seedProject === undefined) {
  throw new Error('showcase seed drift: no projects')
}

const dialog = useDialog<ConfirmPayload, ConfirmResult>()
dialog.show({
  title: t('dev.showcase.confirmNameDemoTitle'),
  message: t('dev.showcase.confirmNameDemoMessage', { name: seedProject.name }),
  confirmLabel: t('dev.showcase.confirmNameDemoConfirm'),
  cancelLabel: t('dev.showcase.confirmNameDemoCancel'),
  tone: 'danger',
  confirmName: seedProject.name,
  nameLabel: t('dev.showcase.confirmNameDemoLabel'),
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.confirmName') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.confirmNameHint') }}</p>
    <ConfirmDialog v-if="dialog.open" :dialog="dialog" />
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
