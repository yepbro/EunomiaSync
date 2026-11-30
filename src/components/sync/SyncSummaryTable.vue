<script setup lang="ts">
// The sync summary table (T-203, OUT-009, MAIN-024, UI-011; D-357):
// the mock-up's #ss-rows table of #sync-summary-dialog (docs/prototype/
// index.html 3310–3329) — one row per project of the last run with the
// project, its target file, the status badge and the reason column,
// where the skipped and failed rows carry their `E_*` code chip and the
// §10 what-to-do hint (UI-011's four answers: the row names the project
// and path, the code says why, the action says what to do). The
// SyncSummaryDialog's table component (the UnsyncedChangesList
// structure): the rows are props — the id-keyed display rows the
// window's mapper joins (./stores/sync/mappers toSummaryDisplayRows) —
// nothing here filters or refreshes them.
//
// The render keys on the row ID, never on the name (§6.9 names are
// legally non-unique — the T-200 round-1 P2 rule). Absent facts render
// an em-dash (no fabricated copy — OUT-009 gives reasons to the skips
// and errors only). The status words are the catalog's (the closed
// §6.2 row-status enum, `not_started` included); the hint text is the
// §10 user action catalog (errors.actions.*) derived through
// errorActionKey — the app-error-actions table owns the code → action
// mapping, this component only consults it.
import { useI18n } from 'vue-i18n'
import { errorActionKey } from '../app-error-actions'
import type { ErrorCode } from '../../ipc'
import type { SyncProjectOutcome, SyncSummaryRow } from '../../stores/sync/types'
import type { CatalogKey } from '../../i18n'

const props = defineProps<{
  /** The run's id-keyed display rows (the window's joined fold). */
  readonly rows: readonly SyncSummaryRow[]
}>()

const { t } = useI18n()

/** The coded rows (the union's skipped/failed arm). */
type SyncCodedRow = Extract<SyncSummaryRow, { code: ErrorCode }>

const hasCode = (row: SyncSummaryRow): row is SyncCodedRow =>
  row.status === 'skipped' || row.status === 'failed'

/** The status badge's wording key (the closed §6.2 row-status enum). */
const statusKey = {
  written: 'sync.status.written',
  unchanged: 'sync.status.unchanged',
  skipped: 'sync.status.skipped',
  failed: 'sync.status.failed',
  not_started: 'sync.status.notStarted',
} satisfies Record<SyncProjectOutcome, CatalogKey>

/** The status badge's tint class per status (NFR-020: the word is the
 * signal, the tint is the secondary cue). */
const statusClass: Record<SyncProjectOutcome, string> = {
  written: 'ss-st--written',
  unchanged: 'ss-st--unchanged',
  skipped: 'ss-st--skipped',
  failed: 'ss-st--failed',
  not_started: 'ss-st--not-started',
}
</script>

<template>
  <div class="ss-body">
    <table class="ss-table">
      <caption class="visually-hidden">
        {{
          t('sync.summaryCaption')
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col" class="ss-col-proj">{{ t('sync.colProject') }}</th>
          <th scope="col">{{ t('sync.colTargetFile') }}</th>
          <th scope="col" class="ss-col-status">{{ t('sync.colStatus') }}</th>
          <th scope="col">{{ t('sync.colReason') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in props.rows" :key="row.projectId">
          <td class="ss-proj">{{ row.project }}</td>
          <td class="ss-file">
            <code v-if="row.targetFile !== null">{{ row.targetFile }}</code>
            <span v-else class="ss-none">—</span>
          </td>
          <td class="ss-st-cell">
            <span class="chip ss-st" :class="statusClass[row.status]">
              {{ t(statusKey[row.status]) }}
            </span>
          </td>
          <td class="ss-reason">
            <span v-if="row.reason !== null" class="ss-reason-text">{{ row.reason }}</span>
            <span v-else class="ss-none">—</span>
            <!-- Skip and failure rows carry their E_* code and the
                 §10 what-to-do hint (UI-011). -->
            <span v-if="hasCode(row)" class="ss-code-row">
              <span class="chip ss-code">{{ row.code }}</span>
              <span class="ss-hint">{{ t(errorActionKey(row.code, '')) }}</span>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
