<script setup lang="ts">
// DEV showcase (T-213): the REAL Activity window over the mock
// backend's fixtures — the window fetches its own page, project
// options and limits (the seed payload retired, D-302 reading 2),
// so the showcase drives the same component the shell mounts, with
// the dialog's void payload. The fixture journal caps at 60 entries,
// so the Load-more pager (T-427) is unreachable over the default
// world: this screen stages a deterministic tail batch into the
// mock's own state BEFORE the dialog mounts (D-376 reading 5 — the
// HistoryShowcase staging posture, SyncPendingShowcase's direct-row
// precedent; the src/ipc/** files are imported, not edited).
import { useI18n } from 'vue-i18n'
import ActivityDialog from '../../components/activity/ActivityDialog.vue'
import { ACTIVITY_PAGE_LIMIT } from '../../components/activity/useActivityWindow'
import { useDialog } from '../../components/ui/useDialog'
import type { ActivityDialogResult } from '../../components/activity/ActivityDialog.vue'
import type { ActivityEntryWire } from '../../ipc/contract'
import { BASE_TS_MS } from '../../ipc/fixtures/generator'
import { mockState } from '../../ipc/mock/state'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

// Stage ONCE (the sibling remount guard, round-1 P3-6): the gallery
// mounts this screen repeatedly over the shared mock world. The ids
// start at 100 000 — clear of the fixtures' 1..60 and of the mock's
// journal counter (nextActivityId starts at 1 000 000). Enough rows
// for one full page plus a tail: the pager shows, one click drains.
const STAGED_ID_BASE = 100_000
const STAGED_COUNT = ACTIVITY_PAGE_LIMIT + 60
const stagedActions = [
  'sync.project_result',
  'backup.created',
  'instruction.changed',
  'project.changed',
] as const
const stagedResults = ['ok', 'ok', 'error', 'ok', 'skipped'] as const
const state = mockState()
if (!state.activity.some((entry) => entry.id >= STAGED_ID_BASE)) {
  const projects = state.projects.filter((project) => project.state === 'active')
  state.activity.push(
    ...Array.from({ length: STAGED_COUNT }, (_, index): ActivityEntryWire => ({
      id: STAGED_ID_BASE + index,
      ts: new Date(BASE_TS_MS - index * 60 * 1000).toISOString(),
      level: stagedResults[index % stagedResults.length] === 'error' ? 'error' : 'info',
      visibility: 'user',
      action: stagedActions[index % stagedActions.length],
      entity_type: null,
      entity_id: null,
      project_id: projects[index % projects.length]?.id ?? null,
      sync_run_id: null,
      result: stagedResults[index % stagedResults.length],
      details: null,
    })),
  )
}

const dialog = useDialog<void, ActivityDialogResult>()
dialog.show(undefined)
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.activity') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.activityHint') }}</p>
    <ActivityDialog v-if="dialog.open" :dialog="dialog" />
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
