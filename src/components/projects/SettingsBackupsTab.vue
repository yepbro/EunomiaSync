<script setup lang="ts">
// The settings Backups panel (T-164, BKP-004, BKP-012): the mock-up's
// #ps-panel-backups — the copies table (date, file, size, sync run
// number) ending in the narrow "Save to a chosen location" action
// column with a visually-hidden header label; the icon button's
// tooltip names the file and the backup date (BKP-012's tooltip
// fact). The rows are the tab's OWN facts (D-308 reading 1, the
// D-302 posture): the tab opens on one page of the opened project's
// history through the paged `backups_list` (T-380/D-287's
// `{rows, total}`) on mount — the dialog is mount-on-demand (T-149),
// the query exactly `{ project_id }`: D-287's 50-row default at
// offset 0 is the wire's considered page (no client-side constant to
// drift), and the truncation notice keeps the claim honest when
// `total` exceeds it, reading 2. The Load-more pager (T-458, the
// D-376 adoption) fetches the NEXT page at the served count and
// appends it in the wire's order under the tab's ONE generation gate:
// the gate is the Activity window's form (D-376 reading 1) — every
// fetch bumps one counter through `supersede`, the bump drops BOTH
// in-flight flags, and a gen-guarded install writes nothing stale; a
// reopen creates fresh refs and a fresh counter, so an answer landing
// after the dialog closed writes refs that die with the unmounted
// instance, silently. The tab has no filters and no re-fetch path, so
// the gate has no supersession trigger here and no `stale` flag
// (D-376 reading 6's reachable half only: the counts are the last
// GOOD install's — a refused mount leaves `total` at 0 and claims
// nothing, a refused pager leaves the served view live with the retry
// standing). No store slice: the page is window-local state with no
// second consumer.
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
// the save buttons plus the Load-more pager (T-458, the D-376
// adoption — a paging control, not a restore affordance; pinned by
// the boundary test over the interactive-element set in BOTH worlds,
// the small and the paged one, not a raw text scan). The standing
// hint copy below the table NAMES restore as a later stage — that is
// the mock-up's own sentence, copy rather than an affordance.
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
import { fireAndForget } from '../../lib/fire-and-forget'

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
/** The session's paging fact (T-479): sticky once any answer reports
 * truncation — see the install note in fetchPage. */
const pagedSession = ref(false)
/** A fetch is in flight (or not yet settled on this mount). */
const loading = ref(true)
/** A pager fetch is in flight (the Load-more button's announced
 * resting state — T-507/D-447: the rest is `aria-disabled`, never a
 * native disable). Mutually exclusive with `loading` by construction:
 * every fetch starts at `supersede`, which clears BOTH flags first,
 * and then raises only its own. */
const loadingMore = ref(false)
/** The read's §7.10 envelope, when the contract held; null renders
 * nothing (a non-envelope rejection is a wiring bug). */
const loadError = ref<AppErrorWire | null>(null)
/** The read FAILED — set whatever the rejection was: the empty claim
 * never renders over a failed read (the loadFailed split). */
const loadFailed = ref(false)

// The tab's ONE generation counter (T-458, the D-376 adoption
// reading 1): every fetch of either kind bumps it through
// `supersede`, and the bump kills every in-flight fetch of this
// instance — so BOTH in-flight flags drop with it (a superseded
// flight's own `finally` is gen-guarded and would never clear its
// flag), and each flight raises its own flag AFTER the clear. On this
// tab the counter has no supersession trigger (no filters, no
// re-fetch: the mount page and the pager never race — the button
// exists only over a settled read), but the gate is the D-376 form
// verbatim, and the mount-on-demand posture it serves is unchanged: a
// reopen creates fresh refs and a fresh counter, an answer landing
// after the dialog closed writes dead refs.
let generation = 0

function supersede(): number {
  loading.value = false
  loadingMore.value = false
  return ++generation
}

async function fetchPage(): Promise<void> {
  const gen = supersede()
  loading.value = true
  loadError.value = null
  loadFailed.value = false
  try {
    // The query is exactly the scope: no limit/offset — the wire's
    // default page (50 at offset 0, D-287) IS the tab's window, and a
    // duplicated client-side constant would drift from the wire's.
    const page = await ipc.commands.backupsList({ project_id: props.projectId })
    if (gen !== generation) return
    rows.value = backupRowViews(page.rows)
    total.value = page.total
    // The paged-session fact, sticky by design (T-479, the D-376
    // form): once an answer reports a history bigger than what it
    // served, the session IS paged — the live region mounts for the
    // whole domain and its text flips to the terminal all-shown
    // sentence when the last page lands. An exactly-served history
    // (the mount page was the whole thing) never becomes a paged
    // session: no region, no announcement noise.
    if (page.total > page.rows.length) pagedSession.value = true
  } catch (caught: unknown) {
    if (gen !== generation) return
    // The FACT of the failure is recorded whatever the rejection was
    // (the empty claim must not render over a failed read); only the
    // PRESENTATION is envelope-gated (the Activity window's split).
    loadFailed.value = true
    loadError.value = asAppErrorWire(caught)
  } finally {
    if (gen === generation) loading.value = false
  }
}

/**
 * The Load-more pager (T-458, the D-376 adoption): fetches the page
 * AFTER the served rows — `offset = rows.length`, the served count
 * (reading 2: in every reachable state this equals
 * `offset += page size`, and the derivation keeps ONE fact — how many
 * rows are served — where a tracked cursor keeps two) — at the wire's
 * default window: the query adds ONLY the offset, the limit stays the
 * wire's own default (D-308 reading 2, no client-side constant to
 * drift). The gate is the tab's ONE counter (reading 1). The rows
 * concatenate in the wire's order — append verbatim, no client
 * re-sort, no client dedupe (reading 3: the newest-first page is the
 * served order's continuation, and a repeated id is a wire anomaly
 * the `:key` warning surfaces). The failure posture is the mount
 * fetch's own (reading 4): the §7.10 envelope lands in the tab's
 * panel region, nothing appends, the served view and its counts stand
 * (they are the last GOOD install's), and the button — resting only
 * while the fetch is in flight — stays enabled for the retry, whose
 * first act clears the stale error.
 */
async function loadMore(): Promise<void> {
  if (loadingMore.value) return
  const gen = supersede()
  loadingMore.value = true
  loadError.value = null
  loadFailed.value = false
  try {
    const page = await ipc.commands.backupsList({
      project_id: props.projectId,
      offset: rows.value.length,
    })
    if (gen !== generation) return
    rows.value = [...rows.value, ...backupRowViews(page.rows)]
    total.value = page.total
  } catch (caught: unknown) {
    if (gen !== generation) return
    loadFailed.value = true
    loadError.value = asAppErrorWire(caught)
  } finally {
    if (gen === generation) loadingMore.value = false
  }
}

onMounted(() => {
  fireAndForget(fetchPage())
})

/** The honest empty sentence: a settled, successful, zero-row page —
 * never over a failed or still-running read. */
const empty = computed(() => !loading.value && !loadFailed.value && rows.value.length === 0)

/** The project's history is longer than the rows served so far: the
 * tab says so instead of pretending (the T-213 truncation posture),
 * and the SAME fact carries the Load-more button (the D-376 adoption
 * reading 4 — the button renders exactly when the notice names a
 * truncation, and rests while the pager fetch is in flight). The
 * counts need no loading/failure guards here: they are only ever a
 * GOOD install's — the gate installs nothing on a stale or failed
 * read, so a refused mount leaves `total` at 0 (nothing served, no
 * claim) and a refused pager leaves the served view standing (the
 * notice and the retry-enabled button stay over the refusal). */
const truncated = computed(() => total.value > rows.value.length)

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

/** The paged session's status line (the parity pair's single source —
 * the truncation notice or the terminal all-shown sentence). */
const noticeLine = computed(() =>
  truncated.value
    ? t('projects.settings.backupsTruncated', {
        shown: n(rows.value.length),
        total: n(total.value),
      })
    : t('projects.settings.backupsAllShown', { total: n(total.value) }),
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
        <th scope="col">
          <!-- The header/cell parity pairs (D-492, the
               `<time>`-fact shape; T-571): bare th/td text exposes
               empty nodes on the WebKitGTK bridge (D-485 fact 3) —
               the visually-hidden span carries the full text, the
               visible twin is aria-hidden so a healthy engine reads
               it once. -->
          <span class="visually-hidden">{{ t('projects.settings.colWhen') }}</span>
          <span aria-hidden="true">{{ t('projects.settings.colWhen') }}</span>
        </th>
        <th scope="col">
          <span class="visually-hidden">{{ t('projects.settings.colFile') }}</span>
          <span aria-hidden="true">{{ t('projects.settings.colFile') }}</span>
        </th>
        <th scope="col">
          <span class="visually-hidden">{{ t('projects.settings.colSize') }}</span>
          <span aria-hidden="true">{{ t('projects.settings.colSize') }}</span>
        </th>
        <th scope="col">
          <span class="visually-hidden">{{ t('projects.settings.colRun') }}</span>
          <span aria-hidden="true">{{ t('projects.settings.colRun') }}</span>
        </th>
        <th scope="col" class="ps-backup-save">
          <span class="visually-hidden">{{ t('projects.settings.colSave') }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in rows" :key="row.id">
        <td>
          <span class="visually-hidden">{{ row.when }}</span>
          <span aria-hidden="true">{{ row.when }}</span>
        </td>
        <td class="ps-backup-file">
          <span class="visually-hidden">{{ row.file }}</span>
          <span aria-hidden="true">{{ row.file }}</span>
        </td>
        <td>
          <span class="visually-hidden">{{ row.size }}</span>
          <span aria-hidden="true">{{ row.size }}</span>
        </td>
        <!-- The swept-run honest cell (D-193: None is the truth, not
             an error); the run renders as the run's own id (D-193
             ruling 1 — no derived ordinal). -->
        <td>
          <span class="visually-hidden">{{ row.run ?? '—' }}</span>
          <span aria-hidden="true">{{ row.run ?? '—' }}</span>
        </td>
        <td class="ps-backup-save">
          <!-- One guarded region (D-313 reading 1): while any export
               is in flight every save button rests — announced, not
               natively disabled (T-507/D-447, the D-437 idiom: the
               control keeps focusability through the send, the
               handler's own guard blocks the action, the dim class
               carries the look). -->
          <button
            type="button"
            class="cell-icon cell-icon--save"
            :class="{ 'cell-icon-resting': savePending }"
            :title="saveTitle(row)"
            :aria-label="saveTitle(row)"
            :aria-disabled="savePending || undefined"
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
       the served rows when the history is longer, and the pager button
       under it rides the same fact (the D-376 adoption). -->
  <p class="ps-hint ps-backups-empty" :hidden="!empty">
    <span class="visually-hidden">{{ t('projects.settings.backupsEmpty') }}</span>
    <span aria-hidden="true">{{ t('projects.settings.backupsEmpty') }}</span>
  </p>
  <p class="ps-hint ps-backups-loading" aria-live="polite" :hidden="!loading">
    <span class="visually-hidden">{{ t('projects.settings.backupsLoading') }}</span>
    <span aria-hidden="true">{{ t('projects.settings.backupsLoading') }}</span>
  </p>
  <p v-if="pagedSession" class="ps-hint ps-backups-truncated" aria-live="polite">
    <!-- The status line of the paged session (T-479, the D-376 form
         verbatim): mounted for the whole paged domain so the polite
         live region's TEXT updates on every install — including the
         terminal one, which switches it to the all-shown sentence
         instead of removing the region. The parity pair binds the
         noticeLine computed. -->
    <span class="visually-hidden">{{ noticeLine }}</span>
    <span aria-hidden="true">{{ noticeLine }}</span>
  </p>
  <!-- The Load-more pager (T-458, the D-376 adoption reading 4): under
       the notice, riding the SAME truncation fact; resting (the
       announced `aria-disabled` state, T-507/D-447) while the pager
       fetch is in flight, the label constant (the Activity window's
       reused key — no new locale text). -->
  <button
    v-if="truncated"
    type="button"
    class="btn btn-ghost ps-backups-more"
    :class="{ 'btn-resting': loadingMore }"
    :aria-disabled="loadingMore || undefined"
    @click="loadMore"
  >
    {{ t('activity.loadMore') }}
  </button>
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
    <p v-if="saveDoneLine !== ''" class="ps-hint">
      <span class="visually-hidden">{{ saveDoneLine }}</span>
      <span aria-hidden="true">{{ saveDoneLine }}</span>
    </p>
  </div>
  <p class="ps-hint">
    <span class="visually-hidden">{{ t('projects.settings.backupsHint') }}</span>
    <span aria-hidden="true">{{ t('projects.settings.backupsHint') }}</span>
  </p>
</template>
