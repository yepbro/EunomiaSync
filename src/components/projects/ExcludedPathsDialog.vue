<script setup lang="ts">
// The excluded-paths window (T-167, D-10, §6.2 project_exclusions):
// the mock-up's #exclusions-dialog (docs/prototype/index.html
// 3669–3695) on the T-149 dialog contract — BaseModal (size lg, the
// `.excluded-dialog` class hooking the section's auto height) driven
// by the owner's Dialog object (the app-level registry's
// 'projects.excluded' kind: the settings link opens it — T-209's
// wiring; the DEV gallery drove it until then).
//
// The list is the window's OWN fact (D-310 reading 1, the D-308 tab
// posture): the window reads `exclusions_list` on mount — one fetch
// per opening (the dialog is mount-on-demand, T-149) — and the
// registry payload is void (the ActivityDialog shape: the window is
// self-contained; the settings link names no data). The re-fetches
// are token-guarded (the HistoryDialog's listRequest idiom): only the
// latest read's answer may land — the confirmed-removal flow closes
// the confirm while its re-read is still in flight, so a SECOND
// removal can start (and re-read) before the first re-read settles;
// a stale answer applying last would resurrect a row the wire no
// longer serves (the round-1 P2-1 demonstrated interleaving; the
// regression pin stages it). The stale arm writes nothing — a late
// failure cannot bury a fresh success either.
//
// One row per excluded path in the archived row idiom: the path, a
// human-readable reason badge ("Removed by archiving" / "Added
// manually" — the wording carries the meaning, the tint only supports
// it; a foreign reason literal renders verbatim, the demo's own
// `?? x.reason` degrade — D-310 reading 4) and the "Added <date>"
// stamp through the pure mapper (excluded-views.ts — the served
// order kept as served). The Remove button repeats the path for
// screen readers (the demo's aria-label fact, app.js ~4302).
//
// The removal flow (UI-010, D-310 readings 2–3): Remove opens the
// window's OWN RemoveExclusionDialog (the internal-chain useDialog
// idiom — the editor's chain shape); nothing leaves without the
// confirmation. The confirmed verdict runs `exclusion_remove` with
// the row id captured at intent time, then RE-READS the list (the
// command answers nothing, D-283 — the served list is the truth, the
// T-195 reload posture; no client splice fold). After the re-read the
// focus follows the demo's index rule (app.js ~4346, the D-282 family
// oracle): the row now at the removed row's index, else the first
// remaining, else Close — the focus never leaves the window. A
// refusal surfaces in BaseModal's error region (UI-011 — this window
// has no save, so the region is the window's own, shared by the read
// and the removal), touches nothing, and the focus stays where the
// confirm's close-restore put it: the refused row's own button.
//
// The verdict watcher treats `null` as the show() reset, never a
// verdict (the D-299 round-2 P1 lesson; the two-cycle test removes
// two rows in one window session).
//
// The list and the empty paragraph both stay in the DOM with the
// mock-up's hidden toggling (UI-012); the empty sentence needs a
// settled, successful, zero-row read (the loadFailed split — the
// empty claim never renders over a failed read, D-308 reading 6), and
// while the first read is in flight the window claims nothing (the
// hint line only — no loading announcement, the HistoryDialog
// shape: a "Loading…" line would fire on every post-removal refetch).
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, useDialog } from '../ui/useDialog'
import type { AppDialogOf } from '../ui/app-dialogs'
import RemoveExclusionDialog, {
  type RemoveExclusionPayload,
  type RemoveExclusionResult,
} from './RemoveExclusionDialog.vue'
import { excludedRowViews, type ExcludedRowView } from './excluded-views'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import type { CatalogKey } from '../../i18n'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'projects.excluded'>
}>()

const { t } = useI18n()

const titleId = useId()

/** The form element — the focus rule's lookup root (the row buttons
 * and the Close action both live in it). */
const formEl = useTemplateRef<HTMLFormElement>('form')

// --- The list fetch (the D-308 envelope split) --------------------------

/** The served rows in display form, oldest first (the wire's own
 * order — never re-sorted client-side). */
const rows = ref<readonly ExcludedRowView[]>([])
/** The flow's one error surface (UI-011): the read's and the
 * removal's §7.10 envelopes, rendered by BaseModal's error region. */
const error = ref<AppErrorWire | null>(null)
/** The first settled read happened (either arm) — the empty claim
 * never renders before the wire has spoken (the D-303 P3-2 gate). */
const listLoaded = ref(false)
/** The read FAILED — set whatever the rejection was: the empty claim
 * never renders over a failed read (the loadFailed split). */
const loadFailed = ref(false)

/**
 * The list fetch, token-guarded: only the latest read's answer may
 * land — a stale answer must not bury a newer one (the round-1 P2-1:
 * the removal flow's confirm closes while its re-read is in flight,
 * so a second removal's re-read can overlap the first; both arms are
 * guarded, so a stale failure cannot overwrite a fresh success
 * either). A refusal surfaces in the error region; the last good list
 * stays. The first settled answer (either arm) flips `listLoaded` so
 * the empty state never shows before the wire has spoken (the
 * D-303 P3-2 — an empty `rows` is not a fact yet).
 */
let readGeneration = 0

async function fetchList(): Promise<void> {
  const mine = ++readGeneration
  try {
    const next = excludedRowViews(await ipc.commands.exclusionsList())
    if (mine !== readGeneration) return
    rows.value = next
    error.value = null
    loadFailed.value = false
  } catch (caught: unknown) {
    if (mine !== readGeneration) return
    // The FACT of the failure is recorded whatever the rejection was
    // (the empty claim must not render over a failed read); only the
    // PRESENTATION is envelope-gated (the quiet posture below).
    loadFailed.value = true
    error.value = asAppErrorWire(caught)
  } finally {
    listLoaded.value = true
  }
}

onMounted(() => {
  fireAndForget(fetchList())
})

const hasRows = computed(() => rows.value.length > 0)

/** The honest empty sentence: a settled, successful, zero-row read —
 * never over a failed read (whatever the rejection was). */
const empty = computed(() => listLoaded.value && !loadFailed.value && !hasRows.value)

// --- The removal flow (UI-010; D-310 readings 2–3) ----------------------

/** The window's OWN removal confirmation (the internal-chain
 * useDialog idiom): the payload carries the display fact (the path
 * the confirmation names), the flow owns the identity below. */
const confirm = useDialog<RemoveExclusionPayload, RemoveExclusionResult>()

/** The row whose removal the open confirmation covers, and its
 * position — both captured ONCE at intent time (a re-open states
 * them afresh; the index feeds the demo's focus rule after the
 * re-read). */
let pendingId: string | null = null
let pendingIndex = -1

/** The removal intent: the id and the index are captured from the
 * clicked row; the confirm names the path. No command here — the
 * AC's whole point (UI-010): nothing leaves without the verdict. */
function onRemoveIntent(row: ExcludedRowView): void {
  error.value = null
  pendingId = row.id
  pendingIndex = rows.value.findIndex((candidate) => candidate.id === row.id)
  confirm.show({ path: row.path })
}

/**
 * The confirmation's typed verdicts: 'remove' runs `exclusion_remove`
 * with the captured id and re-reads the list (the command answers
 * nothing, D-283 — the re-read is the removal's confirmation);
 * 'cancel' and 'close' leave everything as it stood. Every VERDICT
 * drops the pending identity — a re-open states it afresh, and no
 * stale identity can outlive its confirmation. The `null` emission is
 * NOT a verdict: useDialog.show() resets the result to null on every
 * open — a real reactive change after any previous verdict — so
 * treating it as one would wipe the id the opening just captured and
 * silently no-op the second removal of a window session (the D-299
 * round-2 lesson; the two-cycle test pins it).
 */
watch(
  () => confirm.result,
  (verdict) => {
    if (verdict === null) return
    const id = pendingId
    const index = pendingIndex
    pendingId = null
    pendingIndex = -1
    if (verdict !== 'remove' || id === null) return
    fireAndForget(runConfirmedRemove(id, index))
  },
)

/**
 * The confirmed removal: the command, then the re-read (the served
 * list is the truth), then the demo's focus rule (app.js ~4346): the
 * row now at the removed row's index, else the first remaining, else
 * Close — inside the window either way (PRJ-013…018). A refusal
 * surfaces in the error region and touches nothing: the row stays,
 * and the focus stays where the confirm's close-restore put it (the
 * refused row's own button).
 */
async function runConfirmedRemove(id: string, index: number): Promise<void> {
  try {
    await ipc.commands.exclusionRemove(id)
  } catch (caught: unknown) {
    error.value = asAppErrorWire(caught)
    return
  }
  await fetchList()
  // The re-read's rows write triggers the re-render on the next tick;
  // the focus lookup needs the PATCHED list (the archived window's
  // explicit-tick precedent), not a scheduler accident.
  await nextTick()
  focusAfterRemoval(index)
}

/** The demo's index rule over the re-read's rows: the same index,
 * else the first remaining, else the Close action. */
function focusAfterRemoval(index: number): void {
  const form = formEl.value
  const buttons = form?.querySelectorAll<HTMLButtonElement>('.ex-remove')
  const target =
    buttons?.[index] ??
    buttons?.[0] ??
    form?.querySelector<HTMLButtonElement>('button[value="close"]')
  target?.focus()
}

/** The reason badge's wording key (the demo's EXCLUSION_REASONS table
 * is catalog copy keyed by the §6.2 DDL enum); a key outside the
 * vocabulary has no entry and renders verbatim (the degrade arm,
 * D-310 reading 4) — the string-keyed record is what makes that arm
 * expressible. */
const REASON_KEYS: Record<string, CatalogKey> = {
  removed_scanned: 'projects.excluded.reasonRemoved',
  manual: 'projects.excluded.reasonManual',
}

const reasonText = (row: ExcludedRowView): string => {
  // The own-property guard is the degrade arm's floor (the round-2
  // P3-1, the activity-catalog precedent): the wire's reason is a
  // string typed blindly from the DDL, and a literal like "__proto__"
  // walks Object.prototype through a plain indexing — a non-undefined
  // junk value would reach t() and abort the render instead of
  // degrading to the verbatim arm.
  const key = Object.prototype.hasOwnProperty.call(REASON_KEYS, row.reason)
    ? REASON_KEYS[row.reason]
    : undefined
  return key !== undefined ? t(key) : row.reason
}

/** The badge's modifier class (a class name, not copy — computed in
 * script; the template-only raw-text rule reads template literals). */
const reasonClass = (row: ExcludedRowView): string => `ex-reason--${row.reason}`

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<'close'>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    class="excluded-dialog"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form ref="form" method="dialog">
      <h2 :id="titleId">{{ t('projects.excluded.title') }}</h2>
      <p class="modal-text">{{ t('projects.excluded.subtitle') }}</p>

      <div class="ar-body">
        <!-- The claims never overlap (the house discipline): before the
             first settled read nothing renders (the hint line only);
             the list shows real rows, the empty sentence needs a
             settled successful zero read (the loadFailed split). -->
        <ul class="ar-list" :hidden="!listLoaded || !hasRows">
          <li v-for="row in rows" :key="row.id" class="scan-row">
            <code class="scan-row-path">{{ row.path }}</code>
            <span class="chip ex-reason" :class="reasonClass(row)">
              {{ reasonText(row) }}
            </span>
            <span class="ar-meta">{{ t('projects.excluded.addedAt', { date: row.date }) }}</span>
            <button
              type="button"
              class="btn btn-ghost ex-remove"
              :aria-label="t('projects.excluded.removeAria', { path: row.path })"
              @click="onRemoveIntent(row)"
            >
              {{ t('projects.excluded.remove') }}
            </button>
          </li>
        </ul>
        <p class="hist-empty" :hidden="!empty">{{ t('projects.excluded.empty') }}</p>
        <p class="ps-hint">{{ t('projects.excluded.hint') }}</p>
      </div>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('projects.excluded.close') }}</button>
      </div>
    </form>
  </BaseModal>
  <!-- The window's own confirmation (the internal-chain shape: a
       sibling root, the HistoryDialog/RestoreVariantDialog posture). -->
  <RemoveExclusionDialog v-if="confirm.open" :dialog="confirm" />
</template>
