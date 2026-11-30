<script setup lang="ts">
// DEV showcase (T-367 skeleton; store-driven since T-203, D-357): the
// sync summary window live over the mock — the window reads the sync
// store's `lastRun` itself, so the gallery stages a real run through
// the store (the HistoryShowcase T-195 posture): one row refuses the
// write step, one is unavailable — the partial badge and the
// skipped/failed rows carry their real E_* codes. The staging runs
// ONCE over the shared mock world (the `lastSyncRun` guard) and
// restores the rows' flags after the run, so the other gallery screens
// keep a healthy world; the summary keeps the outcome — the cold-start
// read IS the feature (a revisit renders the stored attempt).
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import SyncSummaryDialog from '../../components/sync/SyncSummaryDialog.vue'
import type { SyncSummaryResult } from '../../components/sync/SyncSummaryDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import { useSyncStore } from '../../stores/sync/store'
import { mockState } from '../../ipc/mock/state'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const sync = useSyncStore()

const dialog = useDialog<void, SyncSummaryResult>()
dialog.show(undefined)

onMounted(async () => {
  if (mockState().lastSyncRun === null) {
    // Stage the demo's verdict set on the fixture world (the tests'
    // cleanVerdicts posture): the first row stays writable (written),
    // the second is gone (skipped, E_PROJECT_UNAVAILABLE) — a partial
    // run with a coded skip row; a third row (the larger worlds)
    // refuses the write step for the failed arm. Two bad rows over the
    // two-row Set S world would answer `failed`, not the mock-up's
    // partial badge.
    const rows = mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    if (rows.length < 2) {
      throw new Error('showcase fixture drift: the world holds fewer than two active projects')
    }
    const gone = rows[1]!
    const failing = rows[2]
    const goneWasAvailable = gone.available
    gone.available = false
    const failingWasRefusing = failing?.writeFails ?? null
    if (failing !== undefined) failing.writeFails = true
    try {
      await sync.load()
      await sync.run()
    } finally {
      // The run consumed the flags; the world returns clean for the
      // other screens. The summary keeps the outcome.
      gone.available = goneWasAvailable
      if (failing !== undefined && failingWasRefusing !== null) {
        failing.writeFails = failingWasRefusing
      }
    }
  } else {
    // Already staged (a revisit): the cold read renders the stored
    // attempt.
    await sync.load()
  }
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.syncSummary') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.syncSummaryHint') }}</p>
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
