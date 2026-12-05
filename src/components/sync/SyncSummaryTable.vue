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

// The parity pairs (D-492, the `<time>`-fact shape; T-571's sweep): the
// WebKitGTK a11y bridge exposes bare th/td text as empty nodes (D-485
// fact 3), so every header and cell names itself through a
// visually-hidden span carrying its full text while the visible twin is
// aria-hidden (a healthy engine reads the block once). Composed lines
// single-source their string through the helpers below so the twins
// cannot drift.

/** The cell's honest absence mark (no fabricated copy — OUT-009). */
const NONE = '—'

/** The file cell's full text: the target file, or the absence mark. */
const fileText = (row: SyncSummaryRow): string => (row.targetFile !== null ? row.targetFile : NONE)

/** The reason cell's full text (the composed cell: the reason or the
 * absence mark, plus the coded row's E_* code and its §10 hint). */
const reasonText = (row: SyncSummaryRow): string => {
  const reason = row.reason !== null ? row.reason : NONE
  if (!hasCode(row)) return reason
  return `${reason} ${row.code} ${t(errorActionKey(row.code, ''))}`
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
          <th scope="col" class="ss-col-proj">
            <span class="visually-hidden">{{ t('sync.colProject') }}</span>
            <span aria-hidden="true">{{ t('sync.colProject') }}</span>
          </th>
          <th scope="col">
            <span class="visually-hidden">{{ t('sync.colTargetFile') }}</span>
            <span aria-hidden="true">{{ t('sync.colTargetFile') }}</span>
          </th>
          <th scope="col" class="ss-col-status">
            <span class="visually-hidden">{{ t('sync.colStatus') }}</span>
            <span aria-hidden="true">{{ t('sync.colStatus') }}</span>
          </th>
          <th scope="col">
            <span class="visually-hidden">{{ t('sync.colReason') }}</span>
            <span aria-hidden="true">{{ t('sync.colReason') }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in props.rows" :key="row.projectId">
          <td class="ss-proj">
            <span class="visually-hidden">{{ row.project }}</span>
            <span aria-hidden="true">{{ row.project }}</span>
          </td>
          <td class="ss-file">
            <span class="visually-hidden">{{ fileText(row) }}</span>
            <span v-if="row.targetFile !== null" aria-hidden="true"
              ><code>{{ row.targetFile }}</code></span
            >
            <span v-else class="ss-none" aria-hidden="true">{{ NONE }}</span>
          </td>
          <td class="ss-st-cell">
            <span class="visually-hidden">{{ t(statusKey[row.status]) }}</span>
            <span class="chip ss-st" :class="statusClass[row.status]" aria-hidden="true">
              {{ t(statusKey[row.status]) }}
            </span>
          </td>
          <td class="ss-reason">
            <span class="visually-hidden">{{ reasonText(row) }}</span>
            <span v-if="row.reason !== null" class="ss-reason-text" aria-hidden="true">{{
              row.reason
            }}</span>
            <span v-else class="ss-none" aria-hidden="true">{{ NONE }}</span>
            <!-- Skip and failure rows carry their E_* code and the
                 §10 what-to-do hint (UI-011). -->
            <span v-if="hasCode(row)" class="ss-code-row" aria-hidden="true">
              <span class="chip ss-code">{{ row.code }}</span>
              <span class="ss-hint">{{ t(errorActionKey(row.code, '')) }}</span>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
