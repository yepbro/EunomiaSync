<script setup lang="ts">
// The settings Backups panel (T-164, BKP-004, BKP-012): the mock-up's
// #ps-panel-backups — the copies table (date, file, size, sync run
// number) ending in the narrow "Save to a chosen location" action
// column with a visually-hidden header label; the icon button's
// tooltip names the file and the backup date (BKP-012's tooltip
// fact). The rows are the tab's OWN facts (D-308 reading 1, the
// D-302 posture): the tab fetches one page of the opened project's
// history through the paged `backups_list` (T-380/D-287's
// `{rows, total}`) on mount — one fetch per opening (the dialog is
// mount-on-demand, T-149) at the wire's default window (the query is
// exactly `{ project_id }`: D-287's 50-row default at offset 0 is the
// wire's considered page; the truncation notice keeps the claim
// honest when `total` exceeds it, reading 2). No store slice: the
// page is window-local state with no second consumer. No generation
// gate either: the tab has ONE fetch per mount and no re-entry path
// (the Activity window's gate guards its filter re-fetches; this tab
// re-fetches by remounting) — an answer landing after the dialog
// closed writes refs that die with the unmounted instance, silently.
//
// The states are the house posture (reading 6): while loading the tab
// claims nothing (the hint line only); a successful zero page shows
// the empty sentence; over a FAILED read the empty claim stays hidden
// whatever the rejection was (the loadFailed split), the §7.10
// envelope rendering in the PANEL via the shared AppErrorAlert — the
// dialog's BaseModal error region is the WINDOW save's (project_
// update's) region, not this read's — and a non-envelope rejection
// marks nothing presentable (a wiring bug, the quiet posture).
//
// RESTORE FROM THE UI IS P1 AND IS NOT BUILT (reading 7): the
// boundary is the ABSENCE OF CONTROLS — no restore, diff or rollback
// affordance exists here: the tab's interactive surface is exactly
// the save buttons (pinned by the boundary test over the
// interactive-element set, not a raw text scan). The standing hint
// copy below the table NAMES restore as a later stage — that is the
// mock-up's own sentence, copy rather than an affordance.
//
// THE SAVE ACTION IS LIVE (T-354, BKP-012, D-313): each row's button
// calls `backup_save` with the row's id — the OS save dialog opens
// from Rust (SEC-001), the button sends only the id, and the status
// gate is the command's own refusal vocabulary (reading 5). While a
// save is in flight the whole save column is one guarded region
// (reading 1: the real command opens a blocking OS dialog per call —
// two concurrent exports would stack two OS dialogs). The outcome
// renders in the panel: the written path as the polite confirmation
// line (reading 2 — the command's answer is the honest fact), a
// refusal through the tab's own §7.10 envelope region under a
// separate `saveError` (reading 3 — never the dialog's window-save
// region), a dialog cancel through nothing (reading 4: neither a
// refusal nor a success claim); a fresh intent clears both outcome
// renderings.
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppErrorAlert from '../AppErrorAlert.vue'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import { backupRowViews, type BackupRowView } from './settings-backups'

const props = defineProps<{
  /** The opened project's row id — the page's scope (the caller
   * named it; not per-row data, D-193's scoping ruling). */
  readonly projectId: string
}>()

const { t, n } = useI18n()

// --- The page fetch (the envelope split) -------------------------------

/** The page's rows in display form, newest first (the wire's own
 * order — never re-sorted client-side). */
const rows = ref<readonly BackupRowView[]>([])
/** How many rows the project's history holds in total (the wire's
 * meta, independent of the page). */
const total = ref(0)
/** A fetch is in flight (or not yet settled on this mount). */
const loading = ref(true)
/** The read's §7.10 envelope, when the contract held; null renders
 * nothing (a non-envelope rejection is a wiring bug). */
const loadError = ref<AppErrorWire | null>(null)
/** The read FAILED — set whatever the rejection was: the empty claim
 * never renders over a failed read (the loadFailed split). */
const loadFailed = ref(false)

async function fetchPage(): Promise<void> {
  loading.value = true
  loadError.value = null
  loadFailed.value = false
  try {
    // The query is exactly the scope: no limit/offset — the wire's
    // default page (50 at offset 0, D-287) IS the tab's window, and a
    // duplicated client-side constant would drift from the wire's.
    const page = await ipc.commands.backupsList({ project_id: props.projectId })
    rows.value = backupRowViews(page.rows)
    total.value = page.total
  } catch (caught: unknown) {
    // The FACT of the failure is recorded whatever the rejection was
    // (the empty claim must not render over a failed read); only the
    // PRESENTATION is envelope-gated (the Activity window's split).
    loadFailed.value = true
    loadError.value = asAppErrorWire(caught)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void fetchPage()
})

/** The honest empty sentence: a settled, successful, zero-row page —
 * never over a failed or still-running read. */
const empty = computed(() => !loading.value && !loadFailed.value && rows.value.length === 0)

/** The filters... match nothing here — the project's history is
 * longer than the one served page: the tab says so instead of
 * pretending (the T-213 truncation posture). */
const truncated = computed(
  () => !loading.value && !loadFailed.value && total.value > rows.value.length,
)

/** The save action's tooltip/accessible name: the file and the
 * backup date (BKP-012; the demo's saveTitle, app.js ~3057). */
const saveTitle = (row: BackupRowView): string =>
  t('projects.settings.saveTitle', { file: row.file, date: row.date })

// --- The save action (T-354, BKP-012, D-313) ---------------------------

/** A save is in flight — the WHOLE save column rests while it lasts
 * (reading 1: one guarded region; the real command opens a blocking
 * OS save dialog per call). */
const savePending = ref(false)
/** The save's §7.10 envelope, when the contract held; null renders
 * nothing (a non-envelope rejection is a wiring bug, the quiet
 * posture). Separate from the read's `loadError`: different intents,
 * neither must pose as the other (reading 3) — and in practice
 * mutually exclusive, a failed read leaving no rows to click. */
const saveError = ref<AppErrorWire | null>(null)
/** The last successful save's written path (the command's answer —
 * the honest fact, D-233 reading 1); null claims nothing. */
const saveDone = ref<string | null>(null)

/** The confirmation sentence, empty while nothing is claimed — the
 * live region is a persistent wrapper (the AboutDialog posture): it
 * exists in the a11y tree BEFORE the text arrives, so the first
 * answer announces (a `hidden`-toggled region appearing with its
 * text would not — round-1 P3-3). */
const saveDoneLine = computed(() =>
  saveDone.value === null ? '' : t('projects.settings.saveDone', { path: saveDone.value }),
)

/**
 * Exports one row's copy through the id-addressed command (BKP-012):
 * the OS save dialog opens from Rust (SEC-001), the button sends only
 * the row's id, and the status gate is the command's own refusal
 * vocabulary — `E_RESTORE_SOURCE_MISSING` naming the record's status
 * (reading 5; the view-model deliberately carries no status). A fresh
 * intent clears both prior outcome renderings first (reading 2: a
 * stale path line above a new save invites misreading).
 */
async function saveCopy(row: BackupRowView): Promise<void> {
  if (savePending.value) return // the guarded region: no second send
  savePending.value = true
  saveError.value = null
  saveDone.value = null
  try {
    const written = await ipc.commands.backupSave(row.id)
    // `null` is the user cancelling the OS dialog — neither a refusal
    // nor a success claim; the quiet posture (reading 4).
    if (written !== null) saveDone.value = written
  } catch (caught: unknown) {
    saveError.value = asAppErrorWire(caught)
  } finally {
    savePending.value = false
  }
}
</script>

<template>
  <table class="ps-backups">
    <caption class="visually-hidden">
      {{
        t('projects.settings.backupsTableCaption')
      }}
    </caption>
    <thead>
      <tr>
        <th scope="col">{{ t('projects.settings.colWhen') }}</th>
        <th scope="col">{{ t('projects.settings.colFile') }}</th>
        <th scope="col">{{ t('projects.settings.colSize') }}</th>
        <th scope="col">{{ t('projects.settings.colRun') }}</th>
        <th scope="col" class="ps-backup-save">
          <span class="visually-hidden">{{ t('projects.settings.colSave') }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in rows" :key="row.id">
        <td>{{ row.when }}</td>
        <td class="ps-backup-file">{{ row.file }}</td>
        <td>{{ row.size }}</td>
        <!-- The swept-run honest cell (D-193: None is the truth, not
             an error); the run renders as the run's own id (D-193
             ruling 1 — no derived ordinal). -->
        <td>{{ row.run ?? '—' }}</td>
        <td class="ps-backup-save">
          <!-- One guarded region (D-313 reading 1): while any export
               is in flight every save button rests; the handler's
               own guard is the second layer (rule 7). -->
          <button
            type="button"
            class="cell-icon cell-icon--save"
            :title="saveTitle(row)"
            :aria-label="saveTitle(row)"
            :disabled="savePending"
            @click="saveCopy(row)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M16 13h-3V3h-2v10H8l4 4 4-4zM4 19v2h16v-2H4z" />
            </svg>
          </button>
        </td>
      </tr>
    </tbody>
  </table>
  <!-- The body's states never overlap (the Activity window's
       discipline): while loading the tab claims nothing; over a failed
       read the empty sentence stays hidden; a truncation notice names
       the served page when the history is longer. -->
  <p class="ps-hint ps-backups-empty" :hidden="!empty">
    {{ t('projects.settings.backupsEmpty') }}
  </p>
  <p class="ps-hint ps-backups-loading" aria-live="polite" :hidden="!loading">
    {{ t('projects.settings.backupsLoading') }}
  </p>
  <p v-if="truncated" class="ps-hint ps-backups-truncated" aria-live="polite">
    {{ t('projects.settings.backupsTruncated', { shown: n(rows.length), total: n(total) }) }}
  </p>
  <!-- The read refusal in the panel's own region (UI-011): the
       dialog's error region is the WINDOW save's, not this read's. -->
  <AppErrorAlert v-if="loadError !== null" :error="loadError" />
  <!-- The save action's outcome (D-313 readings 2–4), before the
       standing hint so the hint stays the table's own last word: the
       refusal in the tab's own envelope region (never the window
       save's), the written path as the polite confirmation, a dialog
       cancel silent. The live region is the AboutDialog posture — a
       persistent wrapper present before its text, the inner line
       mounting with the answer (round-1 P3-3). Fresh intent clears
       both outcome renderings; the two alerts cannot show together
       (a failed read leaves no rows to click). -->
  <AppErrorAlert v-if="saveError !== null" :error="saveError" />
  <div class="ps-backups-saved" aria-live="polite">
    <p v-if="saveDoneLine !== ''" class="ps-hint">{{ saveDoneLine }}</p>
  </div>
  <p class="ps-hint">{{ t('projects.settings.backupsHint') }}</p>
</template>
