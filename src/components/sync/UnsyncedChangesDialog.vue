<script lang="ts">
// The dialog's contract types (T-149): the window is self-contained
// (the void payload — it reads the sync store's dirty facts and
// fetches the target files itself) and closes with the canonical
// 'close'. Starting a run is NOT a close result: the window announces
// the intent through the `run` emit and the OWNER acts (the
// ScanDialog `@commit` idiom) — the run lands in the panel's one
// entry (reading 4).
export type UnsyncedChangesPayload = void
export type UnsyncedChangesResult = 'close'
</script>

<script setup lang="ts">
// The live "Unsynced changes" dialog (T-200, MAIN-026, S9, UI-002):
// the mock-up's #sync-summary-dialog PENDING view (docs/prototype/
// index.html 3328–3355) made live over the T-367 list skeleton —
// UnsyncedChangesList renders the rows — this window is that list
// block's only live home (the summary window keeps the result half
// alone since T-203/D-357, through its own SyncSummaryTable; the
// seed's demo payload died with it). The window is a thin wrapper in
// the D-334 idiom:
// everything visible derives from the sync store's facts, nothing is
// a prop.
//
// The rows (readings 1, 5, 7): the store's `dirtyRows` — the same
// fact the counter pill counts (MAIN-024/026 lockstep by
// construction) — joined with the row's target file, fetched through
// one `project_target_path(id)` read per dirty project while the
// window is open (T-407's light path read). The read is for FRESHNESS,
// not a missing wire field: `projects_list` has served path/scheme
// since T-632/D-627 (the flattened `ProjectDto`, D-627), but the
// store's columns are a loaded snapshot that can predate a target-path
// change (DB-023); mounted only while open, the window reads the world
// fresh at each opening. `project_target_path` is a pure §7.10 read —
// no SYS-005 gate, no journal — so this freshness read is safe during
// a run. The store's `state://dirty` seam re-derives
// the rows; the watcher below fetches the newly admitted ids, so an
// open window follows the live set. A row renders only when its file
// fact landed — no placeholder vocabulary, the list converges to the
// dirty count.
//
// The read's two exits (reading 6, narrowed by the round-1 P1): the
// typed `E_VALIDATION` naming `project_id` is the benign arm — an id
// no ACTIVE project answers (the verdicts prune archived rows; a row
// archived between the fold and the fetch), and that row simply
// yields nothing, the next read reconciling. EVERY OTHER rejection is
// a real failure — recovery mode's NoDatabase fallback, the store
// read's classified envelopes (the SQLite classes, the
// corrupt-vocabulary fallback), a non-UTF-8 path — and must not
// launder into an "Everything is synced." claim nobody served: the
// list renders nothing (honest absence, the D-339 reading-3 posture)
// and the envelope presents in the window's own error region (UI-011
// — with a modal open, the panel's strip is inert, so BaseModal's
// `error` region is the surface). A rejection that is not a §7.10
// envelope (a wiring bug) hides the list and renders no alert — the
// store's recorded posture.
//
// The gates key on the DIRTY SET, never on the fetched rows alone:
// the list shows while any row can render honestly, the empty state
// ("Everything is synced.") only when every dirty id is known —
// fetched or benignly dropped — and none renders (so a held or
// failing read can never flash the empty state; the round-1 P3-2);
// and the "Run sync" button's empty arm reads the dirty set too
// (the run's own preflight re-does everything, so a failed path
// read never blocks the start).
//
// The footer (readings 2–4): the "Run sync" renders always, and its
// disable hand splits by the transition's reachability (T-518, the
// D-456 reading): the empty dirty set is the LIVE member — the
// store's watch recalc can flip it under the focused button — so it
// announces (`aria-disabled` + the resting dim) and the handler's
// guard blocks; the live run is the STRUCTURAL member — dead at open
// (§11.3's shortcut scope bars Run sync over any dialog) — and keeps
// its native `disabled` (D-437 reading 5). The button does not run
// here: it emits `run` and the owner closes the window and starts
// through the panel's exposed `run()` — one entry, one error
// surface.
import { computed, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import UnsyncedChangesList from './UnsyncedChangesList.vue'
import type { SyncPendingRow } from '../../stores/sync/types'
import { useSyncStore } from '../../stores/sync/store'
import { asAppErrorWire, type AppErrorWire } from '../../ipc'
import { ipc } from '../../ipc'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<UnsyncedChangesPayload, UnsyncedChangesResult>
}>()

const emit = defineEmits<{ run: [] }>()

const sync = useSyncStore()
const { t } = useI18n()

const titleId = useId()

/**
 * The fetched target files, keyed by the project row id. The window
 * is mounted only while open (T-149 point 4), so the map lives and
 * dies with ONE opening — no cache survives a reopen, and every
 * opening reads the world fresh.
 */
const targetFiles = ref(new Map<string, string>())
/** The ids benignly dropped (the E_VALIDATION arm — see the header); reactive — the computeds read it. */
const benignDrops = ref(new Set<string>())
/** The ids with a read in flight (a re-entry guard, not UI state). */
const fetching = new Set<string>()

/**
 * The window's §7.10 envelope from a non-benign read failure; null
 * while every settled read was benign or successful. A rejection that
 * is not an envelope sets the failure fact without one (the
 * wiring-bug posture — the list hides, no fake alert).
 */
const readError = ref<AppErrorWire | null>(null)
/** A non-benign read failure happened (the list's hard gate). */
const readFailed = ref(false)

/**
 * The mount burst: fetch every id the store holds at open (the
 * watcher below covers only LATER changes — a non-immediate watch
 * would never fire for the opening's own set).
 */
onMounted(() => {
  for (const row of sync.dirtyRows) fireAndForget(fetchTargetFile(row.id))
})

// The window follows the live set (reading 5): every re-computation
// of the store's rows offers its ids to the fetcher. The map and the
// in-flight set make CONCURRENT repeats no-ops; a benignly dropped id
// is deliberately RE-READ on a later event — the reconcile path (a
// project restored after the drop gets its fresh read there). The
// getter form tracks the store's computed (a plain array value cannot
// be watched).
watch(
  () => sync.dirtyRows,
  (rows) => {
    for (const row of rows) fireAndForget(fetchTargetFile(row.id))
  },
)

/**
 * One path read (T-407's `project_target_path` — the light read the
 * dialog's row needs; the full preview build per row was the weight
 * the card retired). The answer's `target_path` lands in the map (a
 * Vue-reactive Map — the rows re-compute); the benign refusal adds
 * the id to the drops; anything else sets the failure facts. A double
 * arrival (the mount burst and the watcher meeting on the same id) is
 * one read — the map and the in-flight set guard.
 */
async function fetchTargetFile(id: string): Promise<void> {
  if (targetFiles.value.has(id) || fetching.has(id)) return
  fetching.add(id)
  try {
    const answer = await ipc.commands.projectTargetPath(id)
    targetFiles.value.set(id, answer.target_path)
  } catch (caught: unknown) {
    const envelope = asAppErrorWire(caught)
    const benign =
      envelope !== null &&
      envelope.code === 'E_VALIDATION' &&
      envelope.params['field'] === 'project_id'
    if (benign) benignDrops.value.add(id)
    else {
      readFailed.value = true
      readError.value = envelope
    }
  } finally {
    fetching.delete(id)
  }
}

/**
 * Every dirty id's file fact is KNOWN: fetched, or benignly dropped —
 * the empty state's license. A held or failing read leaves an id
 * unknown, so "Everything is synced." cannot flash over in-flight
 * work (reading 7) nor over a failure (the round-1 P1/P3-2 — the
 * gate is per-transition, computed from the CURRENT dirty set).
 */
const allKnown = computed(() =>
  sync.dirtyRows.every((row) => targetFiles.value.has(row.id) || benignDrops.value.has(row.id)),
)

/**
 * The rendered rows: the store's dirty rows joined with the fetched
 * files, in the store's wire order. The id rides the row — the render
 * keys on it (names are legally non-unique, §6.9; the round-1 P2).
 */
const pendingRows = computed<readonly SyncPendingRow[]>(() => {
  const rows: SyncPendingRow[] = []
  for (const dirty of sync.dirtyRows) {
    const file = targetFiles.value.get(dirty.id)
    if (file !== undefined) rows.push({ id: dirty.id, project: dirty.name, targetFile: file })
  }
  return rows
})

/**
 * The list renders while it can be honest: rows on the screen, or
 * every dirty id known and none rendering (the empty state's own
 * arm). A read failure hides the whole list — the error region owns
 * the story (the header's posture).
 */
const showList = computed(
  () => !readFailed.value && (pendingRows.value.length > 0 || allKnown.value),
)

/**
 * The Run button's disable hand, split by the transition's
 * reachability (T-518, the D-456 reading): the empty dirty set is
 * the LIVE member (the store's watch recalc can flip it under the
 * focused button — the clean event lands without any gesture), so it
 * ANNOUNCES instead of natively disabling; the live run is the
 * STRUCTURAL member (dead at open — §11.3's shortcut scope bars Run
 * sync over any dialog, so no focused control can transition into
 * it) and keeps its native `disabled` (D-437 reading 5).
 */
const runEmpty = computed(() => sync.dirtyRows.length === 0)

/**
 * The Run click's guard (the D-437 idiom's blocking half, rule 7):
 * the announcement blocks nothing, so the handler drops the
 * activation while EITHER member of the disable hand holds — the
 * owner's store refusal (`E_SYNC_RUNNING`) stays the third layer.
 */
const onRunClick = (): void => {
  if (runEmpty.value || sync.isRunning) return
  emit('run')
}

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<UnsyncedChangesResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="readError"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('sync.pendingTitle') }}</h2>

      <!-- The mock-up's #ss-pending-list block: the subtitle, the live list, the hint.
           Both prose lines take the parity pair (D-492): bare paragraphs
           expose empty on the WebKitGTK bridge (D-485 fact 3). -->
      <p class="modal-text">
        <span class="visually-hidden">{{ t('sync.pendingSubtitle') }}</span>
        <span aria-hidden="true">{{ t('sync.pendingSubtitle') }}</span>
      </p>
      <UnsyncedChangesList v-if="showList" :rows="pendingRows" />
      <p class="ps-hint">
        <span class="visually-hidden">{{ t('sync.pendingHint') }}</span>
        <span aria-hidden="true">{{ t('sync.pendingHint') }}</span>
      </p>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('sync.close') }}</button>
        <!-- The convenience start (MAIN-026, readings 2–4): rendered
             always; the emit lands in the panel's ONE entry. The
             disable hand's members (T-518, the D-456 reading): the
             empty dirty set is the LIVE member — the store's watch
             recalc can flip it under the focused button — announced
             (`aria-disabled` + the resting dim, the T-507 class) with
             the guard in onRunClick blocking; the live run is the
             STRUCTURAL member — dead at open (§11.3) — and keeps its
             native `disabled`. -->
        <button
          type="button"
          class="btn btn-primary"
          :class="{ 'btn-resting': runEmpty }"
          :disabled="sync.isRunning"
          :aria-disabled="runEmpty || undefined"
          @click="onRunClick"
        >
          {{ t('sync.runSync') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
