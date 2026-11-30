<script setup lang="ts">
// DEV showcase (T-203, D-357): the mock-up's pending view — live as the
// "Unsynced changes" window (T-200) over the sync store's dirty rows.
// The gallery stages no rows: the fixture world's dirty set is the demo
// list (the ExcludedShowcase T-167 posture) — the staging here only
// re-dirties the first two active rows (absolute flags, idempotent on
// remount; a staged summary run elsewhere may have cleared them). The
// rows' target files fetch through the real preview command on open.
// The window's `run` emit acts here the way the panel's owner would:
// the window closes and the store's run starts (the ONE-entry rule —
// the showcase simply stands in for the panel).
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import UnsyncedChangesDialog from '../../components/sync/UnsyncedChangesDialog.vue'
import type { UnsyncedChangesResult } from '../../components/sync/UnsyncedChangesDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import { useSyncStore } from '../../stores/sync/store'
import { mockState } from '../../ipc/mock/state'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const sync = useSyncStore()

const dialog = useDialog<void, UnsyncedChangesResult>()
dialog.show(undefined)

onMounted(async () => {
  const rows = mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
  rows.forEach((row, index) => {
    row.dirty = index < 2
  })
  await sync.load()
})

/** The run emit's owner stand-in: close, then the store's run. */
function onRun(): void {
  dialog.hide('close')
  void sync.run()
}
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.syncPending') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.syncPendingHint') }}</p>
    <UnsyncedChangesDialog v-if="dialog.open" :dialog="dialog" @run="onRun" />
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
