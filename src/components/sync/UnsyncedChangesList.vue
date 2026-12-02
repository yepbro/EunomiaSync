<script setup lang="ts">
// The "Unsynced changes" list (T-367, MAIN-026): the mock-up's
// #ss-pending-list block of #sync-summary-dialog — one row per dirty
// project with the project and its target file (scheme C writes
// `<STEM>.project.md`, §9.4), rendered as the reference's two-column
// table, plus the "Everything is synced." empty state (the demo's
// hidden toggling: the list and the empty paragraph swap, UI-12's
// idiom). The sync card's own list component (the T-367 structure):
// its only live home is the "Unsynced changes" dialog (T-200) over
// the store's rows — the summary window (T-203/D-357) renders the
// result half through SyncSummaryTable instead.
// No behavior: the rows are props, nothing filters or refreshes them;
// the v-for keys on the row id (names are legally non-unique, §6.9 —
// the T-200 round-1 P2).
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SyncPendingRow } from '../../stores/sync/types'

const props = defineProps<{
  /** The dirty projects with their target files (the seed's demo list). */
  readonly rows: readonly SyncPendingRow[]
}>()

const { t } = useI18n()

const hasRows = computed(() => props.rows.length > 0)
</script>

<template>
  <div class="ss-body" :hidden="!hasRows">
    <table class="ss-table">
      <caption class="visually-hidden">
        {{
          t('sync.pendingCaption')
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col" class="ss-col-proj">{{ t('sync.colProject') }}</th>
          <th scope="col">{{ t('sync.colTargetFile') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in props.rows" :key="row.id">
          <td class="ss-proj">{{ row.project }}</td>
          <td class="ss-file">
            <code>{{ row.targetFile }}</code>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p class="hist-empty" :hidden="hasRows">{{ t('sync.pendingEmpty') }}</p>
</template>
