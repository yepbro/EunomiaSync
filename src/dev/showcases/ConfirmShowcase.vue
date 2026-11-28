<script setup lang="ts">
// DEV showcase (T-150): the shared confirmation renderer's plain mode
// (UI-010, NFR-021) — title, explanation line, Cancel/Continue in the
// primary tone arm. The name-confirmation arm rides the second screen
// (ConfirmNameShowcase). The copy is the gallery's demo data (dev.json
// keys, composed into the payload here — the renderer owns no catalog
// copy), not a production call site: the nine confirm wrappers keep
// their own contracts and adopt the renderer in their own cards.
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../../components/ui/ConfirmDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { ConfirmPayload, ConfirmResult } from '../../components/ui/ConfirmDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<ConfirmPayload, ConfirmResult>()
dialog.show({
  title: t('dev.showcase.confirmDemoTitle'),
  message: t('dev.showcase.confirmDemoMessage'),
  confirmLabel: t('dev.showcase.confirmDemoConfirm'),
  cancelLabel: t('dev.showcase.confirmDemoCancel'),
  tone: 'primary',
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.confirm') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.confirmHint') }}</p>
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
