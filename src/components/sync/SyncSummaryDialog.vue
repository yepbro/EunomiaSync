<script lang="ts">
// The dialog's contract types (T-149): the window is self-contained
// (the void payload — it reads the sync store's `lastRun`, the fold of
// the run's own answer and of the `sync_last_result` read) and closes
// with the canonical 'close'.
export type SyncSummaryPayload = void
export type SyncSummaryResult = 'close'
</script>

<script setup lang="ts">
// The live sync summary window (T-203, OUT-009, MAIN-024…031, UI-002,
// UI-011; D-357): the mock-up's #sync-summary-dialog RESULT view
// (docs/prototype/index.html 3289–3329) made live over the sync store —
// the D-334 self-contained posture (UnsyncedChangesDialog T-200, the
// conversion idiom). Everything visible derives from `sync.lastRun`:
// the outcome badge renders the verdict's own §6.2 word with its short
// explanation (all five verdicts — a cold-start read over a
// crash-recovered or stopped attempt must not mislabel itself
// "partial"), the four counter chips are the run row's counted cells
// (`SyncRunCounts`, never a client recount), and the table is the
// SyncSummaryTable child over the mapper's joined rows
// (`toSummaryDisplayRows` — the projects columns' names by id, the
// archived row's honest fallback, the E_* code + §10 hint per
// skipped/failed row). The mock-up's one dialog carries two halves;
// the live list half lives in UnsyncedChangesDialog since T-200, so
// this window keeps only the result view.
//
// The backup failure's cold face (T-204, BKP-005/S10, D-363): a
// run-level `E_BACKUP_FAILED` code carries the no-write reassurance
// beside the code chip + §10 hint — the fact the code itself
// guarantees (the stop happened before the write step). The full
// detailed display (name, source path, backups folder, OS facts,
// cause) is the live refusal's surface through AppErrorAlert; the
// cold row serves none of the STRUCTURED fields (its details cell is
// the class-only abort line — id, copy path, OS text — no name, no
// source path, no os_code/os_kind), and nothing is fabricated here.
//
// The reads (reading 9): the window performs ONE cold-only load on
// mount (`!sync.loaded` — a cold opening needs the world; a post-run
// opening's store facts are the run's own answer). `noRuns` renders
// the honest "no sync has run yet" note; a load failure with nothing
// to render presents its envelope through BaseModal's error region
// (with a modal open the panel's strip is inert — the UnsyncedChanges
// posture) and never shows the note over it (a claim nobody served).
// No behavior: no run, no re-read — the run entry is the panel's.
import { computed, onMounted, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import SyncSummaryTable from './SyncSummaryTable.vue'
import { errorActionKey, errorNoChangesKey } from '../app-error-actions'
import { useSyncStore } from '../../stores/sync/store'
import { useProjectsStore } from '../../stores/projects/store'
import { toErrorCode, toSummaryDisplayRows } from '../../stores/sync/mappers'
import type { SyncVerdict } from '../../stores/sync/types'
import type { CatalogKey } from '../../i18n'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<SyncSummaryPayload, SyncSummaryResult>
}>()

const { t } = useI18n()

const sync = useSyncStore()
const projects = useProjectsStore()

const titleId = useId()

/** The cold-only load (reading 9): one read when the store is cold. */
onMounted(() => {
  if (!sync.loaded) fireAndForget(sync.load())
})

/** The last attempt's summary (null before any terminal run). */
const run = computed(() => sync.lastRun)

/**
 * The joined display rows (reading 6, round-1 P2-2): the run's rows in
 * the wire's order, the columns' names joined by id. The fallback label
 * is honest per the join's STATE: on a settled read the only miss is a
 * project archived after the run ("Archived project"); on a stood-down
 * join (the projects read failed — the store's `joinFailed`) NOTHING is
 * known about any id, so every row takes the neutral "Unknown project"
 * and none is mislabelled archived.
 */
const rows = computed(() => {
  if (run.value === null) return []
  const fallback = t(sync.joinFailed ? 'sync.projectUnknown' : 'sync.projectArchived')
  return toSummaryDisplayRows(run.value.rows, projects.columns, fallback)
})

/** The outcome badge's wording key (the closed §6.2 verdict enum). */
const outcomeKey = {
  success: 'sync.outcome.success',
  partial: 'sync.outcome.partial',
  failed: 'sync.outcome.failed',
  aborted: 'sync.outcome.aborted',
  interrupted: 'sync.outcome.interrupted',
} satisfies Record<SyncVerdict, CatalogKey>

/** The outcome's short explanation, per verdict (reading 2). */
const outcomeNoteKey = {
  success: 'sync.outcomeNote.success',
  partial: 'sync.outcomeNote.partial',
  failed: 'sync.outcomeNote.failed',
  aborted: 'sync.outcomeNote.aborted',
  interrupted: 'sync.outcomeNote.interrupted',
} satisfies Record<SyncVerdict, CatalogKey>

/** The outcome badge's tint class. */
const outcomeClass: Record<SyncVerdict, string> = {
  success: 'ss-run-badge--success',
  partial: 'ss-run-badge--partial',
  failed: 'ss-run-badge--failed',
  aborted: 'ss-run-badge--aborted',
  interrupted: 'ss-run-badge--interrupted',
}

/**
 * The run-level §10 facts (round-1 P2-3): the cold-start read adds the
 * run row's own code on a non-success attempt (UI-011's code + what-
 * to-do for the run-level error) and the §9.4 details line (the
 * empty-run message, the stop's own line). Narrowed through the same
 * closed union the rows narrow through; null renders neither.
 */
const runCode = computed(() =>
  run.value?.errorCode === null || run.value === null ? null : toErrorCode(run.value.errorCode),
)

/**
 * The no-write reassurance (T-204, BKP-005/S10, D-363): keyed by the
 * run-level code — an `E_BACKUP_FAILED` run stopped before the write
 * step, and the window says so beside the code chip. The full BKP-005
 * field display is the live envelope's surface (AppErrorAlert, D-363);
 * the cold row serves no structured BKP-005 fields (its details cell
 * is the class-only abort line) and none are fabricated here.
 */
const noChangesKey = computed(() =>
  runCode.value === null ? null : errorNoChangesKey(runCode.value),
)

/**
 * The honest-empty gates (reading 9, round-1 P2-1): nothing claims
 * before the store's own read settles — the cold mount load is in
 * flight between the mount and `loaded`, and a note or an alert painted
 * there would be a claim nobody served yet (the UnsyncedChangesDialog
 * empty-state posture). The note only when the store settled on no run
 * and no standing failure; the error region only for a settled failure
 * with nothing to render.
 */
const showEmpty = computed(() => sync.loaded && run.value === null && !sync.loadFailed)

/**
 * The window's §7.10 envelope from a settled failed load while nothing
 * renders (null → no alert — the non-envelope failure renders no fake
 * alert, the store's recorded posture).
 */
const error = computed(() =>
  sync.loaded && run.value === null && sync.loadFailed ? sync.loadError : null,
)

// The parity pairs (D-492, the `<time>`-fact shape; T-571's sweep): the
// WebKitGTK a11y bridge exposes bare block text as empty nodes (D-485
// fact 3), so each prose line and counter chip names itself through a
// visually-hidden span carrying its full text while the visible twins
// are aria-hidden. Composed lines single-source their string through
// the computeds below so the twins cannot drift.

/** The subtitle line's full text: the verdict word and its explanation. */
const subtitleLine = computed(() =>
  run.value === null
    ? ''
    : `${t(outcomeKey[run.value.verdict])} ${t(outcomeNoteKey[run.value.verdict])}`,
)

/** The run-note line's full text: the coded row's E_* code and its §10
 * hint, plus the §9.4 details line — the members the paragraph shows. */
const runNoteLine = computed(() => {
  if (run.value === null) return ''
  const parts: string[] = []
  if (runCode.value !== null) {
    parts.push(runCode.value, t(errorActionKey(runCode.value, '')))
  }
  if (run.value.details !== null) parts.push(run.value.details)
  return parts.join(' ')
})

/** The four counter chips' full texts (the label and the count — the
 * run's counted cells, MAIN-024). */
const countLines = computed(() => {
  const counts = run.value?.counts
  return {
    written: `${t('sync.countWritten')} ${counts?.written ?? 0}`,
    unchanged: `${t('sync.countUnchanged')} ${counts?.unchanged ?? 0}`,
    skipped: `${t('sync.countSkipped')} ${counts?.skipped ?? 0}`,
    failed: `${t('sync.countFailed')} ${counts?.failed ?? 0}`,
  }
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<SyncSummaryResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    class="sync-summary-dialog"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('sync.summaryTitle') }}</h2>

      <!-- The last attempt: outcome badge + counters + the table. -->
      <div v-if="run !== null" class="ss-result">
        <!-- The subtitle's parity pair (D-492, T-571): the
             visually-hidden span carries the composed line, the badge
             chip and the note span are its aria-hidden twins. -->
        <p class="modal-text ss-subtitle">
          <span class="visually-hidden">{{ subtitleLine }}</span>
          <span class="chip ss-run-badge" :class="outcomeClass[run.verdict]" aria-hidden="true">
            {{ t(outcomeKey[run.verdict]) }}
          </span>
          <span aria-hidden="true">{{ t(outcomeNoteKey[run.verdict]) }}</span>
        </p>
        <!-- The run-level §10 code + what-to-do hint (UI-011) and the
             §9.4 details line: the cold-start read's own members
             (round-1 P2-3). The line's parity pair binds the composed
             runNoteLine; the visible spans are aria-hidden twins. -->
        <p v-if="runCode !== null || run.details !== null" class="modal-text ss-run-note">
          <span class="visually-hidden">{{ runNoteLine }}</span>
          <span v-if="runCode !== null" class="ss-code-row" aria-hidden="true">
            <span class="chip ss-code">{{ runCode }}</span>
            <span class="ss-hint">{{ t(errorActionKey(runCode, '')) }}</span>
          </span>
          <span v-if="run.details !== null" class="ss-details" aria-hidden="true">{{
            run.details
          }}</span>
        </p>
        <!-- The no-write reassurance (T-204, BKP-005/S10, D-363): the
             cold row cannot carry the full BKP-005 envelope (the
             backend's class-only discipline), but the code alone
             guarantees nothing was written — stated, not implied. -->
        <p v-if="noChangesKey !== null" class="modal-text ss-no-changes">
          <span class="visually-hidden">{{ t(noChangesKey) }}</span>
          <span aria-hidden="true">{{ t(noChangesKey) }}</span>
        </p>

        <div class="ss-counters" role="group" :aria-label="t('sync.countersLabel')">
          <span class="chip ss-count ss-count--written">
            <span class="visually-hidden">{{ countLines.written }}</span>
            <span aria-hidden="true">{{ t('sync.countWritten') }}</span>
            <strong aria-hidden="true">{{ run.counts.written }}</strong>
          </span>
          <span class="chip ss-count ss-count--unchanged">
            <span class="visually-hidden">{{ countLines.unchanged }}</span>
            <span aria-hidden="true">{{ t('sync.countUnchanged') }}</span>
            <strong aria-hidden="true">{{ run.counts.unchanged }}</strong>
          </span>
          <span class="chip ss-count ss-count--skipped">
            <span class="visually-hidden">{{ countLines.skipped }}</span>
            <span aria-hidden="true">{{ t('sync.countSkipped') }}</span>
            <strong aria-hidden="true">{{ run.counts.skipped }}</strong>
          </span>
          <span class="chip ss-count ss-count--failed">
            <span class="visually-hidden">{{ countLines.failed }}</span>
            <span aria-hidden="true">{{ t('sync.countFailed') }}</span>
            <strong aria-hidden="true">{{ run.counts.failed }}</strong>
          </span>
        </div>

        <SyncSummaryTable :rows="rows" />
      </div>

      <!-- The honest pre-first-run arm (reading 9). -->
      <p v-else-if="showEmpty" class="modal-text hist-empty">
        <span class="visually-hidden">{{ t('sync.summaryEmpty') }}</span>
        <span aria-hidden="true">{{ t('sync.summaryEmpty') }}</span>
      </p>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('sync.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
