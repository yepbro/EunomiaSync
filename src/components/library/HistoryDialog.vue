<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit value + the canonical 'close'.
export type HistoryPayload = {
  /** The instruction whose history the panel lists — the store's
   * read actions address it; the name titles the window (the demo's
   * "History — <name>"; an empty name falls back to the demo's
   * literal "instruction"). */
  readonly instructionId: string
  readonly instructionName: string
}
export type HistoryResult = 'close'
</script>

<script setup lang="ts">
// The instruction history panel (T-365 skeleton; the behavior is
// T-195, LIB-026/027, D-16, D-303): the mock-up's #history-dialog
// (docs/prototype/index.html 3163–3199) on the T-149 dialog contract,
// size lg, on the internal chain under the editor (the app-dialogs
// registry's recorded exclusion).
//
// The data source is the LIBRARY STORE (D-303 reading 1): the payload
// names the instruction's id, the list is the store's loadRevisions
// read — the summaries mapped to view-model rows, the entity names
// resolved against the tree — fetched on mount and after every
// confirmed restore (reading 7: the real wire records a `restore`
// version, so the refetch shows it; the demo's in-place flip was
// demo feedback only). The order IS the wire's (newest first), never
// re-sorted.
//
// The deleted variants' names arrive per ENTITY (reading 3): the
// summary serves the id only, so the panel fills one revision_get per
// distinct deleted entity — its newest delete row's snapshot name —
// and shows it on every row of that entity; the pending/failed arm
// shows the honest "Deleted variant" fallback. Per-row historical
// names stay with the version view.
//
// The version view (reading 4): a row's snapshot disclosure fetches
// revision_get on first expand and caches per revision id (a revision
// row is immutable); the body follows the §9.8 shapes — an
// instruction version stores name + state, a variant version
// name + text. The parse lives in the store's mapping; a malformed
// snapshot throws there (contract corruption), a refused read
// surfaces in the panel's error region.
//
// The restore flow (LIB-027, readings 5–8): a delete row carries the
// Restore variant button only when its entity is a variant the tree
// no longer holds (the LIB-027 literal; the twice-deleted entity's
// older delete row keeps the button — the command converges on the
// same id). The intent captures the VARIANT ID, opens the panel's OWN
// RestoreVariantDialog (the internal-chain useDialog idiom — the
// editor's UnsavedChanges/VariantDelete shape) over the snapshot
// name, and on the 'restore' verdict runs the store's restoreVariant
// (the gated reload — the read is the truth, reading 6), then
// refetches the list. The verdict watcher treats `null` as the
// show() reset, never a verdict (the D-299 round-2 lesson; the
// two-cycle test pins it). A refusal (the variant_name collision, the
// by-id refusal) surfaces in the panel's error region (UI-011 — the
// envelope names no panel field) and touches nothing.
//
// The Restored chip is a derived fact (reading 8): a delete row whose
// entity has a later restore row shows the chip (the mapper computes
// it over the served order) — independent of the button, whose gate
// is the entity's current deletedness.
//
// The P1 boundary (reading 11): no diff, no version rollback — the
// surfaces are absent, not stubbed (D-16, LIB-028/029 are P1).
import { computed, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppErrorWire } from '../../ipc'
import { formatDateTime } from '../../date'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryRevisionRow, RevisionOp, RevisionSnapshot } from '../../stores/library/types'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, useDialog, type Dialog } from '../ui/useDialog'
import RestoreVariantDialog, {
  type RestoreVariantPayload,
  type RestoreVariantResult,
} from './RestoreVariantDialog.vue'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<HistoryPayload, HistoryResult>
}>()

const { t } = useI18n()

const library = useLibraryStore()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): HistoryPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('HistoryDialog mounted while not open')
  return value
})

// --- The list lifecycle (readings 2–3) --------------------------------------

/** The served revisions, wire order (newest first). */
const rows = ref<readonly LibraryRevisionRow[]>([])

/** The flow's one error surface (UI-011): the reads' and the
 * restore's §7.10 envelopes, rendered by BaseModal's error region. */
const error = ref<AppErrorWire | null>(null)

/** The deleted entities' snapshot names, keyed by the entity id (the
 * fill of reading 3; the restore intent reads the same map). */
const entityNames = ref(new Map<string, string>())

/**
 * The list fetch, token-guarded: only the latest opening's (or
 * refetch's) answer may land — a stale answer must not bury a newer
 * one. A refusal surfaces in the error region; the last good list
 * stays. The first settled answer (either arm) flips `listLoaded` so
 * the empty state never shows before the wire has spoken (the
 * round-1 P3-2 — an empty `rows` is not a fact yet).
 */
let listRequest = 0
const listLoaded = ref(false)

async function fetchList(): Promise<void> {
  const request = ++listRequest
  const outcome = await library.loadRevisions(payload.value.instructionId)
  if (request !== listRequest) return
  listLoaded.value = true
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  rows.value = outcome.revisions
  error.value = null
  fireAndForget(fillDeletedNames(outcome.revisions))
}

/**
 * Fills the deleted entities' names (reading 3): one revision_get per
 * DISTINCT entity — its newest delete row (the first in the served
 * newest-first order), whose snapshot names the variant it died with.
 * The names land on the shared map keyed by the entity id, so every
 * row of that entity shows the name. A refused fill surfaces in the
 * error region; the row keeps the fallback label (honest — the
 * variant IS deleted). Token-guarded by the caller's request.
 */
async function fillDeletedNames(revisions: readonly LibraryRevisionRow[]): Promise<void> {
  const request = listRequest
  const newestDeleteRowByEntity = new Map<string, LibraryRevisionRow>()
  for (const row of revisions) {
    if (row.entityType === 'variant' && row.entityDeleted && row.op === 'delete') {
      if (!newestDeleteRowByEntity.has(row.entityId)) {
        newestDeleteRowByEntity.set(row.entityId, row)
      }
    }
  }
  await Promise.all(
    [...newestDeleteRowByEntity].map(async ([entityId, row]) => {
      const outcome = await library.loadRevision(row.id)
      if (request !== listRequest) return
      if (!outcome.ok) {
        error.value = outcome.error
        return
      }
      entityNames.value.set(entityId, outcome.snapshot.name)
    }),
  )
}

onMounted(() => {
  fireAndForget(fetchList())
})

// --- The version view (reading 4) -------------------------------------------

/** The parsed §9.8 snapshots, cached per revision id (a revision row
 * is immutable — the cache never goes stale). */
const snapshots = ref(new Map<string, RevisionSnapshot>())

/**
 * Expanding a row's disclosure fetches its snapshot once. The guard is
 * the CACHE, not the details' open state: the panel never ships a row
 * open, so any click on an uncached summary is an expand — and a
 * collapse click on a CACHED row always finds the cache its own expand
 * click filled. (Reading the pre-click open state would be
 * environment-dependent: the native toggle's ordering against the
 * dispatched click differs between engines.) A row whose fetch REFUSED
 * stays uncached — a later click on it retries the read, which is the
 * affordance; the refusal surfaces in the error region and the body
 * stays empty (the no-loading-surface posture).
 */
async function onSnapshotClick(rev: LibraryRevisionRow): Promise<void> {
  if (snapshots.value.has(rev.id)) return
  const outcome = await library.loadRevision(rev.id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  snapshots.value.set(rev.id, outcome.snapshot)
}

// --- The row display facts ---------------------------------------------------

/** The op chip's i18n key per closed-vocabulary member (the mapper
 * throws on anything else, so the lookup is total). */
const OP_LABEL_KEYS: Record<RevisionOp, string> = {
  create: 'library.history.opCreate',
  update: 'library.history.opUpdate',
  hide: 'library.history.opHide',
  delete: 'library.history.opDelete',
  restore: 'library.history.opRestore',
  revert: 'library.history.opRevert',
}

/** The rows with their display facts, computed once (the template
 * consumes plain fields; the raw-text rule keeps computed strings in
 * script). The When cell formats through src/date — UI-020's zone
 * bearing Intl form, never a hand-rolled stamp. The composed
 * `entityText` is the entity cell's parity name (D-492/T-571: the
 * cell names itself through a visually-hidden span — D-485 fact 3 —
 * so the name cannot drift from what the cell shows; the Restore
 * button is a control, not part of the name). */
const displayRows = computed(() =>
  rows.value.map((rev) => ({
    rev,
    no: `#${rev.revNo}`,
    when: formatDateTime(rev.createdAt),
    opClass: `hist-op--${rev.op}`,
    opLabel: t(OP_LABEL_KEYS[rev.op]),
    /** The variant branch's entity fact (the instruction branch is the
     * template's own i18n word — the demo cell). */
    entity:
      rev.entityName ??
      entityNames.value.get(rev.entityId) ??
      t('library.history.entityDeletedVariant'),
    entityText:
      rev.entityType === 'instruction'
        ? t('library.history.entityInstruction')
        : [
            rev.entityName ??
              entityNames.value.get(rev.entityId) ??
              t('library.history.entityDeletedVariant'),
            ...(rev.restored ? [t('library.history.restoredChip')] : []),
          ].join(' '),
    snapshot: snapshots.value.get(rev.id) ?? null,
    canRestore: rev.op === 'delete' && rev.entityType === 'variant' && rev.entityDeleted,
  })),
)

const hasRevisions = computed(() => rows.value.length > 0)

// --- The restore flow (readings 5–8) ----------------------------------------

/** The panel's OWN restore confirmation (the internal-chain useDialog
 * idiom — the editor's UnsavedChangesDialog shape). */
const restoreConfirm = useDialog<RestoreVariantPayload, RestoreVariantResult>()

/** The variant whose restoration the open confirmation covers — and
 * the row element to hold the focus across the refetch (captured at
 * intent time, the round-1 P2-2: the refetch unmounts the row's
 * button, the tr itself is keyed and survives). */
let pendingRestoreId: string | null = null
let pendingRestoreRow: HTMLTableRowElement | null = null

/**
 * The restore intent (reading 5): the variant id is captured ONCE
 * here, from the clicked row — the row's OWN tr with it. The confirm's
 * name comes from the resolved facts — the tree, the name fill, or
 * (when both missed) a snapshot fetch of the entity's NEWEST delete
 * row (the same selection rule the fill uses: the name the variant
 * died with — what a restore revives; an OLDER delete row's snapshot
 * could name a stale rename, the round-1 P3-3). A failed fetch
 * surfaces in the error region and the confirm never opens.
 */
async function onRestoreIntent(rev: LibraryRevisionRow, event: MouseEvent): Promise<void> {
  error.value = null
  let name = rev.entityName ?? entityNames.value.get(rev.entityId) ?? null
  if (name === null) {
    const newestDeleteRow = rows.value.find(
      (candidate) => candidate.entityId === rev.entityId && candidate.op === 'delete',
    )
    if (newestDeleteRow === undefined) return
    const outcome = await library.loadRevision(newestDeleteRow.id)
    if (!outcome.ok) {
      error.value = outcome.error
      return
    }
    name = outcome.snapshot.name
  }
  pendingRestoreId = rev.entityId
  pendingRestoreRow = (event.currentTarget as HTMLElement | null)?.closest('tr') ?? null
  restoreConfirm.show({ variantName: name })
}

/**
 * The confirmation's typed verdicts: 'restore' runs the store's
 * restoreVariant with the captured id; 'cancel' and 'close' leave
 * everything as it stood. Every VERDICT drops the pending id — a
 * re-open states it afresh, and no stale identity can outlive its
 * confirmation. The `null` emission is NOT a verdict: useDialog.show()
 * resets the result to null on every open — a real reactive change
 * after any previous verdict — so treating it as one would wipe the id
 * the opening just captured and silently no-op the second restore of a
 * panel session (the D-299 round-2 lesson; the two-cycle regression
 * test pins it).
 */
watch(
  () => restoreConfirm.result,
  (verdict) => {
    if (verdict === null) return
    const id = pendingRestoreId
    const row = pendingRestoreRow
    pendingRestoreId = null
    pendingRestoreRow = null
    if (verdict !== 'restore' || id === null) return
    fireAndForget(runConfirmedRestore(id, row))
  },
)

/**
 * The confirmed restore (reading 6): the store action runs the wire
 * command and reloads the tree (the gated reload — the returning
 * row's served position is the truth, no client fold). A refusal
 * surfaces in the error region and touches nothing. A success
 * refetches the list (reading 7): the new `restore` version appears
 * on top (LIB-026's "each real change adds one version") and the
 * undone delete row gains its Restored chip through the mapper's
 * derivation.
 *
 * Focus never drops to `<body>` (the T-194/D-299 reading 7
 * discipline, the round-1 P2-2): the refetch flips the row's button
 * away (the `canRestore` gate unmounts it — the one flow where the
 * click changes the very control that was clicked). The row's ELEMENT
 * survives (the `rev.id` key patches it), so the row captured at
 * intent time holds the focus: the tr is the `tabindex="-1"` target
 * below.
 */
async function runConfirmedRestore(
  id: string,
  focusedRow: HTMLTableRowElement | null,
): Promise<void> {
  const outcome = await library.restoreVariant(id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  await fetchList()
  focusedRow?.focus()
}

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<HistoryResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">
        {{
          payload.instructionName !== ''
            ? t('library.history.title', { name: payload.instructionName })
            : t('library.history.titleFallback')
        }}
      </h2>
      <!-- The prose lines' parity pairs (D-492, the `<time>`-fact
           shape; T-571): bare block text exposes empty nodes on the
           WebKitGTK bridge (D-485 fact 3) — the visually-hidden span
           carries each block's full text, the visible twin is
           aria-hidden so a healthy engine reads it once. -->
      <p class="modal-text hist-subtitle">
        <span class="visually-hidden">{{ t('library.history.subtitle') }}</span>
        <span aria-hidden="true">{{ t('library.history.subtitle') }}</span>
      </p>

      <div class="hist-body">
        <table class="hist-table" :hidden="!listLoaded || !hasRevisions">
          <caption class="visually-hidden">
            {{
              t('library.history.caption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col" class="hist-col-no">
                <span class="visually-hidden">{{ t('library.history.colNo') }}</span>
                <span aria-hidden="true">{{ t('library.history.colNo') }}</span>
              </th>
              <th scope="col" class="hist-col-when">
                <span class="visually-hidden">{{ t('library.history.colWhen') }}</span>
                <span aria-hidden="true">{{ t('library.history.colWhen') }}</span>
              </th>
              <th scope="col" class="hist-col-op">
                <span class="visually-hidden">{{ t('library.history.colOp') }}</span>
                <span aria-hidden="true">{{ t('library.history.colOp') }}</span>
              </th>
              <th scope="col" class="hist-col-entity">
                <span class="visually-hidden">{{ t('library.history.colEntity') }}</span>
                <span aria-hidden="true">{{ t('library.history.colEntity') }}</span>
              </th>
              <th scope="col" class="hist-col-snap">
                <span class="visually-hidden">{{ t('library.history.colSnap') }}</span>
                <span aria-hidden="true">{{ t('library.history.colSnap') }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in displayRows" :key="row.rev.id" tabindex="-1">
              <td class="hist-no">
                <span class="visually-hidden">{{ row.no }}</span>
                <span aria-hidden="true">{{ row.no }}</span>
              </td>
              <td class="hist-when">
                <span class="visually-hidden">{{ row.when }}</span>
                <span aria-hidden="true">{{ row.when }}</span>
              </td>
              <td class="hist-op-cell">
                <span class="visually-hidden">{{ row.opLabel }}</span>
                <span class="chip hist-op" :class="row.opClass" aria-hidden="true">{{
                  row.opLabel
                }}</span>
              </td>
              <td class="hist-entity">
                <span class="visually-hidden">{{ row.entityText }}</span>
                <template v-if="row.rev.entityType === 'instruction'">
                  <span aria-hidden="true">{{ t('library.history.entityInstruction') }}</span>
                </template>
                <template v-else>
                  <span aria-hidden="true">{{ row.entity }}</span>
                  <!-- The demo attaches the chip in the variant branch
                       only (app.js ~2492): LIB-027 restores variants.
                       The chip is the derived `restored` fact — this
                       deletion was undone (a later restore row). -->
                  <span v-if="row.rev.restored" class="chip hist-restored" aria-hidden="true">
                    {{ t('library.history.restoredChip') }}
                  </span>
                </template>
                <!-- The button's gate is the entity's CURRENT
                     deletedness (D-303 reading 8): a restored entity's
                     delete rows show the chip without the button; a
                     still-deleted entity's rows keep the command. -->
                <button
                  v-if="row.canRestore"
                  type="button"
                  class="btn btn-ghost hist-restore-btn"
                  @click="onRestoreIntent(row.rev, $event)"
                >
                  {{ t('library.history.restoreButton') }}
                </button>
              </td>
              <td class="hist-snap-cell">
                <details class="hist-snap">
                  <summary @click="onSnapshotClick(row.rev)">
                    {{ t('library.history.snapshot') }}
                  </summary>
                  <div class="hist-snap-body">
                    <template v-if="row.snapshot">
                      <div class="hist-snap-row">
                        <span class="hist-snap-key">
                          <span class="visually-hidden">{{ t('library.history.snapName') }}</span>
                          <span aria-hidden="true">{{ t('library.history.snapName') }}</span>
                        </span>
                        <span>
                          <span class="visually-hidden">{{ row.snapshot.name }}</span>
                          <span aria-hidden="true">{{ row.snapshot.name }}</span>
                        </span>
                      </div>
                      <div v-if="row.snapshot.kind === 'instruction'" class="hist-snap-row">
                        <span class="hist-snap-key">
                          <span class="visually-hidden">{{ t('library.history.snapState') }}</span>
                          <span aria-hidden="true">{{ t('library.history.snapState') }}</span>
                        </span>
                        <span>
                          <span class="visually-hidden">{{ row.snapshot.state }}</span>
                          <span aria-hidden="true">{{ row.snapshot.state }}</span>
                        </span>
                      </div>
                      <pre
                        v-else
                        class="hist-snap-text"
                      ><span class="visually-hidden">{{ row.snapshot.text }}</span><span aria-hidden="true">{{ row.snapshot.text }}</span></pre>
                    </template>
                  </div>
                </details>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="hist-empty" :hidden="!listLoaded || hasRevisions">
          <span class="visually-hidden">{{ t('library.history.empty') }}</span>
          <span aria-hidden="true">{{ t('library.history.empty') }}</span>
        </p>
      </div>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('library.history.close') }}</button>
      </div>
    </form>
  </BaseModal>

  <!-- The panel's internal chain (the registry's recorded exclusion):
       the restore confirmation opens on top of the panel while it
       stays mounted; the editor rides its own chain underneath. -->
  <RestoreVariantDialog v-if="restoreConfirm.open" :dialog="restoreConfirm" />
</template>
