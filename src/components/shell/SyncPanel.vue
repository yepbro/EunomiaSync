<script setup lang="ts">
// The live sync panel (T-199, MAIN-024…027/030/031): the T-363
// skeleton's markup driven by the sync store's view-models. Pinned
// outside the scroll area — `flex: none` in the `.app` column — so the
// Run sync button is visible at every scroll position and window size
// (MAIN-025; the layout posture is base.css/matrix-frame.css's, pinned
// by source in the spec). The facts, left to right:
//
// - The Run sync button (MAIN-024). Rests while a run is live
//   (MAIN-030's "a second start … is not possible"; the store holds
//   the SYS-004 flag): SINCE T-433 (D-437) the rest is an ANNOUNCED
//   state, not the native disable — the button keeps native
//   focusability across the whole run window (the keyboard user's
//   position survives the app's own async work, NFR-019), the
//   `aria-disabled` attribute announces the state, the resting dim
//   class renders it (the .btn:disabled pair's visual), and the
//   click guard drops the activation the attribute cannot. The
//   guard lives on the BUTTON's click alone: the §11.3 shortcut and
//   the dialog paths share THIS component's `run()` unguarded on
//   this layer — one entry, one error surface, and the store's
//   E_SYNC_RUNNING refusal remains their second layer. The click's
//   await never rejects silently: the
//   store returns the refusals as `{ ok, error }` and a wire lie
//   throws loudly by its own contract.
// - The run-progress region (MAIN-030): shown while a run ticks; the
//   "k of N" text renders only while the store holds progress facts —
//   without them (the optimistic start) the region shows the animation
//   alone; the wired stream (App.vue's events wiring, T-455) folds the
//   ticks in production. "k of N" is a polite live region, the spinner is
//   decorative and drops its animation under reduced motion (UI-022,
//   D-257 — the spec file keeps the motion battery).
// - The mid-run Cancel control (T-552, §9.4 phase 2 step 3): live
//   exactly while a run holds the flag, sending `sync_cancel` through
//   the store's ONE cancel seam — no confirmation (cancel-before-
//   backups destroys nothing: outside NFR-021's class, UI-010 names it
//   not), the three-state answer consumed as a state (the run's own
//   `sync_run` answer stays the authoritative outcome the panel
//   renders), no phase-based gating (the ticks are rate-bounded and
//   advisory; the command's honest answer is the truth), and the
//   rule-7 latch keeps one send across the await.
// - The last-sync slot (MAIN-027, §9.4 phase 4 step 4): the last
//   successful sync's local time with the zone (the store's display
//   form, mapped through src/date), or — after a partial attempt —
//   "Last attempt: partial" in its place, until the next success
//   moves the derived time back in (the D-339 reading 1 XOR slot).
// - The unsynced-changes counter (MAIN-024/026): the store's
//   dirty-row count — the pill and the "Unsynced changes" dialog are
//   the same number by construction. The badge is the count through
//   the locale's `n()` (decorative; T-437 — the T-181 chip parity, so
//   badge and words cannot disagree at 4+ digits; T-437 supersedes
//   D-339 reading 7's raw-badge clause — the record's correction is a
//   follow-up); the words render the catalog's three plural forms
//   with the count interpolated through `n()` (D-339 reading 7, the
//   words clause this card keeps). The
//   click opens T-200's live dialog (the window is this panel's
//   local owner per the T-149 owner rule; reading 3: it opens
//   mid-run too, the spec's unconditional sentence over the demo's
//   gate).
// - The D-25 empty-build confirmation (T-202, UI-010/NFR-021, §9.4
//   phase 1 step 6): when a run answers `needsConfirmation`, the panel
//   asks through the shared ConfirmDialog renderer — the D-352 reading
//   1 idiom (AboutUpdateCard's install-confirm precedent, D-245): the
//   plural count sentence plus the projects' names (the ids joined
//   through the projects store's columns, reading 3), the danger tone
//   (the wipe's kept copy is exportable, not in-app restorable — the
//   strict NFR-021 reading, reading 2 as corrected by round-1 P3-2).
//   'confirm' re-calls the run with `confirm_empty=true` through THIS
//   panel's one entry (reading 4); Cancel/Esc decline — no re-call,
//   the asker's run row is already terminal (D-138).
// - The run summary window (MAIN-024's "When it finishes, a summary
//   opens", T-462 — D-357's follow-up (a)): a completed run whose
//   verdict is a §9.4 phase-4 finish (step 3: success/partial/failed;
//   step 5's "show the summary") opens the window from THIS panel's
//   one run entry — the owner is the run outcome's consumer (the
//   T-149 owner rule). The edges stay closed: a refusal ran nothing,
//   the D-25 ask is not a finish, and an aborted run (the pre-write
//   stop — E_DISK_FULL's phase-1 free-space check or the phase-2
//   E_BACKUP_FAILED — or the cancel latch) never reached the finish.
//   The window is
//   self-contained — the void payload (D-357 reading 1) reads the
//   store's lastRun, which the completed arm just installed.
// - The summary opener (T-575, MAIN-024/031, OUT-009): the window's
//   second open path — a ghost button beside the last-attempt slot,
//   visible exactly while a last terminal run is a served fact (the
//   settled `sync_last_result` fold; a noRuns world hides it), opening
//   the same summaryDialog with no guard (the pill's mid-run
//   precedent). The finish gate above stays untouched; the data path
//   is the store's own load (`sync_last_result` through the facade —
//   the panel's mount load is a cold start's reader, so the served
//   attempt is honest after a restart). SINCE T-585 the fold is kept
//   current across the live session for every terminal verdict: the
//   run entry's refusal arm re-reads when the refusal concluded the
//   attempt (the S10 backup-failure shape — the committed `aborted`
//   row), so the button serves the newest terminal run the moment it
//   exists, not at the next restart (MAIN-024's on-demand sentence:
//   "until a run has reached a terminal verdict, the button is
//   absent" — after the verdict it is present).
//
// The facts render only once the store's load has settled, and a
// failed read hides them behind the panel's error surface (D-339
// reading 3): a §7.10 envelope presents through AppErrorAlert with
// the load context key; the run's refusals present with the run
// context key (D-339 reading 4) and clear when an attempt lands —
// the next attempt replaces them, an ok outcome clears the standing
// one (the alert must not outlive the run it described). A completed
// run is followed by the sync store's OWN post-run read: the columns'
// OUT-020 stamps ride no §7.10 event, so the store fires the columns
// read from its completed arm (T-452, D-402 — the panel's old
// side-effect reload, re-homed; D-339 reading 5's mechanism now
// family-owned). The store's newest generation installs its own facts
// (a superseded read is skipped); the columns' install itself is the
// projects store's own ungated one — the D-402 W3 follow-up. The
// panel's own loads are the mount read and — since T-585 — the run
// entry's refusal arm's re-read; the completed path's post-run read
// stays family-owned (review-t-585 P2-1: the old "mount load only"
// claim died with the refusal arm).
//
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppErrorAlert from '../AppErrorAlert.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import { useDialog } from '../ui/useDialog'
import type { AppErrorWire } from '../../ipc'
import { useProjectsStore } from '../../stores/projects/store'
import { useSyncStore, type RunOutcome } from '../../stores/sync/store'
import type { SyncVerdict } from '../../stores/sync/types'
import UnsyncedChangesDialog from '../sync/UnsyncedChangesDialog.vue'
import type { UnsyncedChangesResult } from '../sync/UnsyncedChangesDialog.vue'
import SyncSummaryDialog from '../sync/SyncSummaryDialog.vue'
import type { SyncSummaryResult } from '../sync/SyncSummaryDialog.vue'
import { fireAndForget } from '../../lib/fire-and-forget'

const sync = useSyncStore()
const projects = useProjectsStore()
const { t, n } = useI18n()

/** The panel loads its facts at mount (the region-owning fetch). */
onMounted(() => {
  fireAndForget(sync.load())
})

/**
 * The "Unsynced changes" window's state (T-200, MAIN-026): this panel
 * is the owner (the component the pill lives in — the T-149 owner
 * rule), the window mounts only while open and reads the store's
 * facts itself.
 */
const unsyncedDialog = useDialog<void, UnsyncedChangesResult>()

/** The pill's click (MAIN-026): opens the dialog over the store's live facts. */
function openUnsynced(): void {
  unsyncedDialog.show(undefined)
}

/**
 * The dialog's run emit (reading 4): the window closes and the run
 * starts through THIS panel's `run()` — the same entry the button and
 * the §11.3 shortcut use (T-199's expose idiom), so the error surface
 * and the D-25 passthrough stay single.
 */
function onDialogRun(): void {
  unsyncedDialog.hide('close')
  fireAndForget(run())
}

/**
 * The run summary window's state (T-462, MAIN-024): this panel is the
 * owner — the run outcome's consumer (the T-149 owner rule; D-357's
 * follow-up (a) names exactly this arm). The window mounts only while
 * open and reads the store's `lastRun` itself (the self-contained
 * void payload, D-357 reading 1).
 */
const summaryDialog = useDialog<void, SyncSummaryResult>()

/**
 * The verdicts a §9.4 phase-4 finish answers (step 3): only a run that
 * reached its own finish opens the summary (MAIN-024's "When it
 * finishes"; step 5's "show the summary" is this finish's own act).
 * An aborted run — the pre-write stop (the phase-1 free-space
 * E_DISK_FULL, the phase-2 E_BACKUP_FAILED) or
 * the cancel latch — never reached it; the D-25 gate-stop's stored row
 * is contractually `aborted` too, and `interrupted` is the crash
 * recovery's own verdict, never a live run's answer.
 */
const SUMMARY_VERDICTS: ReadonlySet<SyncVerdict> = new Set<SyncVerdict>([
  'success',
  'partial',
  'failed',
])

/**
 * The summary opener's click (T-575, MAIN-024/031, OUT-009): the
 * window's second open path beside the finish gate above — the gate
 * stays untouched (a finished run still opens the window on its own).
 * No guard: opening the historical, read-only window mid-run is the
 * pill's own precedent (the spec's unconditional sentence), and the
 * data path is unchanged — the self-contained void payload reads the
 * store's `lastRun`, the fold of `sync_last_result` through the
 * facade (the store's load reads `sync_last_result`; the panel's
 * mount load is a cold start's reader and the run entry's refusal arm
 * re-reads since T-585 — the window mounts only behind
 * a served fact), so the served attempt is honest after a restart.
 */
function openLastSummary(): void {
  summaryDialog.show(undefined)
}

/**
 * The D-25 empty-build confirmation window (T-202): this panel is the
 * owner (the run outcome's consumer — the T-149 owner rule), the window
 * mounts only while open (the AboutUpdateCard idiom, D-245 — the
 * sibling confirm protocol this card follows).
 */
const emptyConfirm = useDialog<ConfirmPayload, ConfirmResult>()

/**
 * The ids awaiting the empty-build confirmation — the answer's wire
 * fact (`sort_order` order). Set when a confirmation answer lands;
 * the window renders them only while open, and the next confirmation
 * answer replaces them.
 */
const awaitingIds = ref<readonly string[]>([])

/**
 * The confirmation list's rows: the ids joined with the projects
 * store's columns (the wire doc's "the dialog maps them through the
 * projects the matrix already renders"; D-352 reading 3). An id the
 * columns do not hold renders no row — the `toDirtyRows` benign-race
 * posture — while the count sentence stays the wire's fact.
 */
const awaitingRows = computed(() => {
  const ids = new Set(awaitingIds.value)
  return projects.columns.filter((column) => ids.has(column.id))
})

/**
 * The confirmation's typed verdicts (reading 4): 'confirm' re-calls
 * the run with `confirm_empty=true` through the ONE entry; 'cancel'
 * and 'close' decline — no re-call (the asker's row is already
 * terminal, D-138). The `null` reset is not a verdict (the
 * AboutUpdateCard lesson: useDialog.show() resets the result on every
 * open).
 */
watch(
  () => emptyConfirm.result,
  (verdict) => {
    if (verdict === 'confirm') fireAndForget(run(true))
  },
)

/** The last attempt's refusal (the run's own §7.10 envelope); null at rest. */
const runError = ref<AppErrorWire | null>(null)

// A NEWER load failure outranks a standing run refusal: another
// consumer loads the same store (AboutUpdateCard's mount line is the
// recorded precedent) and its settled failure is the newest fact —
// the refusal yields (round-2 P3-3; reading 4's "more recent" premise
// held only while the panel was the sole trigger of either fact).
// The reverse order already wins by the template's precedence: a
// refusal set after a failed load IS the newer fact.
watch(
  () => sync.loadFailed,
  (failed) => {
    if (failed) runError.value = null
  },
)

/**
 * The ONE Run-sync entry: the button and the §11.3 shortcut both land
 * here (App.vue passes the exposed seam), and the D-25 confirmation's
 * re-call joins them with `confirm_empty=true` (D-352 reading 4). The
 * refusal — when the wire serves one — presents in the panel's error
 * region; a completed run is followed by the store's own post-run
 * read (D-402 — the store re-derives the dirty facts and the column
 * stamps; D-339 reading 5's reload, re-homed to the family); a
 * `needsConfirmation` answer opens the asking window with the wire's
 * ids.
 */
async function run(confirmEmpty?: boolean | null): Promise<RunOutcome> {
  runError.value = null
  const outcome = await sync.run(confirmEmpty ?? null)
  // An ok outcome clears any standing refusal — including the
  // "already running" one a mid-run shortcut attempt set: the run it
  // described is THIS outcome (the panel is the only run starter),
  // and the alert must not outlive it (round-1 P3-5). A refusal
  // replaces whatever stood (the more recent fact wins).
  runError.value = outcome.ok ? null : outcome.error
  // No post-run reload on the completed path here: the completed arm
  // of the store's run() fires the columns read itself (T-452/D-402) —
  // a second one from the panel would only double the reads. The
  // refusal path below is the complement, not a doubling.
  // The refusal arm's fold (T-585, MAIN-024's on-demand sentence): a
  // refusal that concluded THIS attempt leaves a terminal run row in
  // the database — D-138's P3-4 ruling (every post-phase-0 `Err`
  // commits the row, `aborted` with the error's §10 code) — and
  // `sync_last_result` serves it, so the summary opener must serve it
  // too: the newest terminal run is a served fact the moment the
  // answer lands, not at the next restart. The store's refusal answer
  // carries no summary to fold directly (D-138's Err shape) and the
  // load is the store's one read seam, so the re-fold rides THIS
  // panel's load — the same generation-gated install the mount load
  // and the D-352 refresh use; a world where the refusal committed no
  // row (a phase-0 stop) re-serves the standing newest terminal run —
  // an idempotent no-op install. `E_SYNC_RUNNING` is the exclusion,
  // not a special case: that refusal concluded nothing — another run
  // holds the flag, no row moved, and the live run's own answer stays
  // the authority. Fire-and-forget (D-435): the refusal's presentation
  // is the alert above; the button's arrival is the read's own act.
  if (!outcome.ok && outcome.error?.code !== 'E_SYNC_RUNNING') {
    fireAndForget(sync.load())
  }
  if (outcome.ok && outcome.kind === 'needsConfirmation') {
    awaitingIds.value = outcome.projectIds
    emptyConfirm.show({
      title: t('sync.emptyConfirmTitle'),
      confirmLabel: t('sync.emptyConfirmConfirm'),
      cancelLabel: t('sync.emptyConfirmCancel'),
      tone: 'danger',
    })
  }
  // The finish's own act (§9.4 phase 4 step 5; MAIN-024): a completed
  // run whose verdict is a phase-4 finish opens the summary — the
  // payload is void (the window reads the store's lastRun, the fold
  // THIS answer installed). A refusal ran nothing; the ask above is
  // not a finish; an aborted verdict never reached the finish
  // (SUMMARY_VERDICTS' own reading).
  if (outcome.ok && outcome.kind === 'completed' && SUMMARY_VERDICTS.has(outcome.summary.verdict)) {
    summaryDialog.show(undefined)
  }
  return outcome
}

defineExpose({ run })

/**
 * The button's click (MAIN-024, T-433/D-437): the code guard drops the
 * activation the `aria-disabled` state cannot — the attribute
 * announces the resting state, the guard blocks the action (rule 7's
 * whole-region posture; the D-313 reading-1 shape with the layers
 * split: this guard is the button's own first layer, the store's
 * `E_SYNC_RUNNING` refusal the second for the paths that pass this
 * one). The button is the ONLY surface this guard owns — the shortcut
 * and the dialog paths call `run()` directly, their contract
 * unchanged.
 */
function onRunClick(): void {
  if (sync.isRunning) return
  fireAndForget(run())
}

/**
 * The mid-run Cancel control (T-552, §9.4 phase 2 step 3): visible
 * exactly while a run is live (`v-if` on the store's flag — its whole
 * lifetime is the run window), sending `sync_cancel` through the
 * store's ONE cancel seam. No confirmation: cancel-before-backups
 * destroys nothing (files and rows stay untouched, the run answers
 * the `aborted` summary, re-running is safe) — outside NFR-021's
 * destructive class, and UI-010's list names it not. The three-state
 * answer is consumed as a state with no surface of its own: the run's
 * own `sync_run` answer is the authoritative outcome the panel
 * already renders (the progress region closes when the run concludes;
 * the summary opens only on a §9.4 phase-4 finish, so a cancelled run
 * closes silently and a tooLate one finishes visibly). NO phase-based
 * gating: the progress ticks are rate-bounded and advisory, so a
 * `write`-phase disable would lie in both directions — the command's
 * honest answer is the truth.
 *
 * The guard (rule 7's whole-region posture): a plain latch holds
 * across the send's await — a second click while the first
 * `sync_cancel` is in flight drops (the command is idempotent by
 * contract, the latch keeps one send — the double-click race). The
 * rejection propagates into the fire-and-forget seam (D-435): the
 * wire's only `Err` is the managed slot's missing-state fallback, a
 * contract-bug class with no designed error surface.
 */
let cancelInFlight = false

function onCancelClick(): void {
  if (cancelInFlight) return
  cancelInFlight = true
  fireAndForget(
    sync.cancel().finally(() => {
      cancelInFlight = false
    }),
  )
}

/** The stamp slot's partial arm (§9.4 phase 4 step 4; reading 1). */
const showPartialNote = computed(() => sync.loaded && !sync.loadFailed && sync.lastAttemptPartial)
/** The stamp slot's success arm: a settled fact and no partial note in front of it. */
const showStamp = computed(
  () =>
    sync.loaded && !sync.loadFailed && !sync.lastAttemptPartial && sync.lastSuccessAtLabel !== null,
)
/**
 * The counter pill renders once the count is a read fact (reading 3)
 * AND the dirty join stood up: a failed projects read leaves the
 * folded set unknown-claimed (empty on a cold start) — the pill must
 * not claim zero then (round-1 P3-6; the store's `joinFailed` fact —
 * the refusal is recorded on the projects store, whose envelope
 * renders in the matrix region's alert since T-434/D-439; the pill's
 * suppression stays the panel's honest derived-fact posture).
 */
const showCounter = computed(() => sync.loaded && !sync.loadFailed && !sync.joinFailed)

/**
 * The summary opener's fact gate (T-575, reading 3): the button exists
 * exactly while a last terminal run is a SERVED fact — the settled
 * load's `sync_last_result` fold (or a live session's own run answer,
 * or — since T-585 — the refusal arm's re-read when the refusal
 * concluded the attempt: the same newest-terminal-run fact, kept
 * current without a restart). A noRuns world (a fresh database)
 * or a failed read hides it: a control with nothing to open is noise,
 * and the panel's honest-absence posture (D-339 reading 3) keeps
 * unserved facts unpainted — the same gate shape as the stamp and the
 * pill. Hidden, not disabled: a fresh-install noRuns is indefinite,
 * not a temporary rest like the Run-sync `aria-disabled` state (whose
 * lift the run's own answer defines); the window's own honest
 * "No sync has run yet." note stays for a store-level defense.
 * `joinFailed` deliberately does not gate here: the summary rows join
 * the columns with their own honest fallback (the window's landed
 * posture), so a stood-down dirty join says nothing about this fact.
 */
const showSummaryOpener = computed(() => sync.loaded && !sync.loadFailed && sync.lastRun !== null)

/**
 * The badge's number (T-437, the T-181 chip idiom — the Show hidden
 * chip's round-1 P3-1 fix): the store's count through the locale's
 * `n()`, composed once — the badge and the words (whose `{count}`
 * rides the same `n()` inside the plural form) cannot disagree at 4+
 * digits.
 */
const dirtyCountText = computed(() => n(sync.dirtyCount))

/**
 * The progress line's single-sourced string (D-492): the parity pair
 * (the visually-hidden name span + the aria-hidden visible twin) binds
 * ONE computed — the twins cannot drift.
 */
const progressText = computed(() =>
  sync.progress === null
    ? null
    : t('sync.progress', { done: n(sync.progress.done), total: n(sync.progress.total) }),
)

/**
 * The last-sync stamp line's single-sourced string (D-492): exactly
 * what the block shows — the label, a space, the store's display form.
 */
const stampLine = computed(() =>
  sync.lastSuccessAtLabel === null ? null : `${t('sync.lastSyncLabel')} ${sync.lastSuccessAtLabel}`,
)
</script>

<template>
  <!-- The panel's error surface (readings 3–4): the run's own refusal
       outranks a failed read — it is the more recent and more specific
       fact. A failed read whose rejection is not a §7.10 envelope
       (a wiring bug) renders neither this nor the facts. -->
  <div v-if="runError !== null" class="sync-panel-error">
    <AppErrorAlert :error="runError" context-key="sync.runContext" />
  </div>
  <div v-else-if="sync.loadFailed && sync.loadError !== null" class="sync-panel-error">
    <AppErrorAlert :error="sync.loadError" context-key="sync.loadContext" />
  </div>

  <footer class="syncbar">
    <button
      type="button"
      class="btn btn-primary"
      :class="{ 'sync-run-resting': sync.isRunning }"
      :aria-disabled="sync.isRunning || undefined"
      :title="t('sync.runSyncTitle')"
      @click="onRunClick"
    >
      {{ t('sync.runSync') }}
    </button>

    <!-- Run progress (MAIN-030): shown while a run ticks; the "k of N"
         text waits for progress facts (the sync store's production
         subscription — the facade seam exists since T-417/D-373), the
         spinner alone covers the optimistic start. The "k of N" line
         takes the parity pair (D-492): the aria-live region's
         announcement carries nothing on the WebKitGTK bridge without a
         visually-hidden name span (D-485 fact 3); the twin is
         aria-hidden so a healthy engine reads it once. The mid-run
         Cancel control (T-552, §9.4 phase 2 step 3) rides beside it,
         live exactly while a run holds the flag. -->
    <span class="sync-progress" aria-live="polite" :hidden="!sync.isRunning">
      <span class="sync-spinner" aria-hidden="true"></span>
      <span v-if="progressText !== null">
        <span class="visually-hidden">{{ progressText }}</span>
        <span aria-hidden="true">{{ progressText }}</span>
      </span>
    </span>
    <button
      v-if="sync.isRunning"
      type="button"
      class="btn btn-ghost sync-cancel"
      :title="t('sync.cancelRunTitle')"
      :aria-label="t('sync.cancelRunTitle')"
      @click="onCancelClick"
    >
      {{ t('sync.cancelRun') }}
    </button>

    <!-- The last-sync slot (MAIN-027, reading 1): the partial note
         replaces the stamp until the next success moves the time in.
         Both arms take the parity pair (D-492) — bare footer status
         text is empty on the bridge; the stamp's hidden span binds the
         composed line (label + space + display form, the `stampLine`
         computed), the visible label span and the `<strong>` are
         aria-hidden twins. -->
    <span v-if="showPartialNote" class="sync-last">
      <span class="visually-hidden">{{ t('sync.lastAttemptPartial') }}</span>
      <span aria-hidden="true">{{ t('sync.lastAttemptPartial') }}</span>
    </span>
    <span v-else-if="showStamp" class="sync-last">
      <span class="visually-hidden">{{ stampLine }}</span>
      <span aria-hidden="true">{{ t('sync.lastSyncLabel') }}</span>
      <strong aria-hidden="true">{{ sync.lastSuccessAtLabel }}</strong>
    </span>

    <!-- The last-run summary opener (T-575, MAIN-024/031, OUT-009):
         the summary window's second open path beside the finish gate's
         own act (the gate stays untouched). A plain text button whose
         visible label is its accessible name (the landed button
         pattern — the D-492 parity pairs are for bare footer status
         text, not buttons); the label reuses the window's own title
         key, so the name announces the window it opens. -->
    <button
      v-if="showSummaryOpener"
      type="button"
      class="btn btn-ghost sync-summary-open"
      @click="openLastSummary"
    >
      {{ t('sync.summaryTitle') }}
    </button>

    <span class="spacer"></span>

    <!-- The unsynced-changes counter (MAIN-024/026, reading 7): the
         badge is the locale-formatted count (the same `n()` the words
         interpolate), the words the catalog's plural forms. The click
         opens the live "Unsynced changes" dialog (T-200,
         MAIN-026; reading 3 — it opens mid-run too, the spec's
         unconditional sentence over the demo's gate). -->
    <button
      v-if="showCounter"
      type="button"
      class="sync-counter"
      :title="t('sync.counterTitle')"
      @click="openUnsynced()"
    >
      <span class="badge" aria-hidden="true">{{ dirtyCountText }}</span>
      <span>{{ t('sync.counter', { count: n(sync.dirtyCount) }, sync.dirtyCount) }}</span>
    </button>
  </footer>

  <!-- The "Unsynced changes" window (T-200, MAIN-026): the panel is
       the local owner (the T-149 owner rule) — mounted only while
       open, reading the store's facts itself. The `run` emit closes
       the window and lands in this panel's ONE run entry (reading 4). -->
  <UnsyncedChangesDialog v-if="unsyncedDialog.open" :dialog="unsyncedDialog" @run="onDialogRun()" />

  <!-- The D-25 empty-build confirmation (T-202, §9.4 phase 1 step 6):
       the shared renderer's #message slot composes the count sentence
       and the projects' names (D-352 readings 1 and 3 — the renderer
       owns no copy, the panel's catalog does). Mounted only while
       open; stacked over any window through BaseModal's registry. -->
  <ConfirmDialog v-if="emptyConfirm.open" :dialog="emptyConfirm">
    <template #message>
      <!-- The ask's message and the wiped projects' names take the
           parity pair (D-492): a bare slot paragraph is as empty on
           the bridge as the renderer's own (D-485 fact 3), and the
           names are NFR-021's informed-consent content — the list rows
           carry their own pairs. -->
      <p>
        <span class="visually-hidden">{{
          t('sync.emptyConfirmMessage', { count: n(awaitingIds.length) }, awaitingIds.length)
        }}</span>
        <span aria-hidden="true">{{
          t('sync.emptyConfirmMessage', { count: n(awaitingIds.length) }, awaitingIds.length)
        }}</span>
      </p>
      <ul class="sync-empty-list">
        <li v-for="row in awaitingRows" :key="row.id">
          <span class="visually-hidden">{{ row.name }}</span>
          <span aria-hidden="true">{{ row.name }}</span>
        </li>
      </ul>
    </template>
  </ConfirmDialog>

  <!-- The run summary window (T-462, MAIN-024: "When it finishes, a
       summary opens"): the panel is the owner (the run outcome's
       consumer — the T-149 owner rule), mounted only while open. It
       stacks over any open window through BaseModal's registry (the
       §11.3 order — the topmost window owns Esc; the D-260 shortcut
       gate counts it like every open window). Self-contained: the
       void payload reads the store's lastRun itself. -->
  <SyncSummaryDialog v-if="summaryDialog.open" :dialog="summaryDialog" />
</template>
