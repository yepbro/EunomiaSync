<script setup lang="ts">
// DEV showcase (T-367): the sync summary dialog in one of its two
// views — the run summary (the seed's demo run end state, the outcome
// badge and the four counter chips derived from the rows) or the
// pending list (MAIN-026). The gallery registers one wrapper per
// view.
import { useI18n } from 'vue-i18n'
import SyncSummaryDialog from '../../components/sync/SyncSummaryDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  SyncSummaryPayload,
  SyncSummaryResult,
} from '../../components/sync/SyncSummaryDialog.vue'
import { syncPendingRows, syncSummaryRows } from '../seed'

const props = defineProps<{
  /** Which view the dialog opens in. */
  readonly view: 'summary' | 'pending'
}>()

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<SyncSummaryPayload, SyncSummaryResult>()
dialog.show({ view: props.view, rows: syncSummaryRows, pendingRows: syncPendingRows })

const titleKey = props.view === 'summary' ? 'dev.showcase.syncSummary' : 'dev.showcase.syncPending'
const hintKey =
  props.view === 'summary' ? 'dev.showcase.syncSummaryHint' : 'dev.showcase.syncPendingHint'
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t(titleKey) }}</h2>
    <p class="showcase-hint">{{ t(hintKey) }}</p>
    <SyncSummaryDialog v-if="dialog.open" :dialog="dialog" />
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
