<script setup lang="ts">
// DEV showcase (T-149): the bulk-change confirmation (UI-010) with the
// seed's real change count — the assignments not at their `none` state
// are the skeleton's "changed" demo set; the composed line goes
// through the payload (the Placeholder fallback is gone).
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BulkConfirmDialog from '../../components/matrix/BulkConfirmDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  BulkConfirmPayload,
  BulkConfirmResult,
} from '../../components/matrix/BulkConfirmDialog.vue'
import { assignments } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

/** The changed assignments across the seed matrix (the demo count). */
const changedCount = computed(
  () =>
    Object.values(assignments)
      .flatMap((row) => Object.values(row))
      .filter((assignment) => assignment.state !== 'none').length,
)

const dialog = useDialog<BulkConfirmPayload, BulkConfirmResult>()
dialog.show({ text: t('dev.showcase.matrixBulkConfirmLine', { count: changedCount.value }) })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.matrixBulkConfirm') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.matrixBulkConfirmHint') }}</p>
    <BulkConfirmDialog v-if="dialog.open" :dialog="dialog" />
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
