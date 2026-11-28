<script setup lang="ts">
// DEV showcase (T-149): the bulk-assign dialog (§7.4 bulk operations)
// open on the seed's project columns — the multi-select rows; the
// single-instruction variant block stays hidden (no `variants` in the
// payload — the one-selected-row case is the bulk card's).
import { useI18n } from 'vue-i18n'
import BulkAssignDialog from '../../components/matrix/BulkAssignDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  BulkAssignPayload,
  BulkAssignResult,
} from '../../components/matrix/BulkAssignDialog.vue'
import { projects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<BulkAssignPayload, BulkAssignResult>()
dialog.show({ projects })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.matrixBulk') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.matrixBulkHint') }}</p>
    <BulkAssignDialog v-if="dialog.open" :dialog="dialog" />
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
