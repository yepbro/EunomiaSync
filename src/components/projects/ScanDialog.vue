<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries — the per-opening CONFIGURATION only (the live
// progress and results are the flow's ONE state object, T-158's
// reading 1; the seed-walk fields of the static skeleton retired with
// it) — and the result (the window's own outcomes plus the canonical
// 'close': the Cancel button hides with 'cancel', Esc maps to
// 'close'; the flow treats ANY close as the cancellation it is).
import type { ScanWindowState } from './useScanFlow'

export type ScanPayload = {
  /** The display form of the scanned root (reading 7: the picked path). */
  readonly root: string
  /** The scan_start argument — the title's tooltip data and the re-run's root. */
  readonly rootPath: string
  /** The active scan depth (the settings store's scan.maxDepth). */
  readonly maxDepth: number
  /** The active exclusion names (the settings store's scan.excludeNames). */
  readonly excludeNames: readonly string[]
}
export type ScanResult = 'cancel' | 'close'
</script>

<script setup lang="ts">
// The scan window (T-158, PRJ-002…007, NFR-015): the mock-up's
// #scan-dialog (docs/prototype/index.html 3221–3282) on the T-149
// dialog contract — BaseModal (size lg, the `.scan-dialog` class
// hooking the section's height override) driven by the flow's Dialog
// object. The window renders the ONE state object the flow owns
// (`state` prop): phase 1 (the live counters, the current path, the
// indeterminate bar) while the walk streams, phase 2 (the three result
// groups) once the completed answer folds — the demo's JS `hidden`
// toggles become the `[hidden]` bindings the ported CSS already
// carries (scan.css's phase overrides). The configuration line
// interpolates the payload's depth and exclusions (the flow read them
// fresh from the settings store — §7.2's applies-without-a-restart
// mechanism).
//
// The selection model (v-model:selection): the checked New rows' paths.
// The flow checks every New row when a completed answer folds (PRJ-006)
// and empties it on a fresh pass; toggling a checkbox writes the model
// through. "Add selected" reads the same gating PRJ-002 states
// (disabled while nothing is checked) and emits `commit` — the flow
// owner sends `scan_commit` with exactly the checked rows (the commit
// card, T-159; D-295 reading 9's recorded follow-up landed). The
// dialog stays presentational: props in, emits out.
//
// The buttons: Cancel hides with 'cancel' (the flow's close watcher
// turns the close into `scan_cancel` while a walk is live — NFR-015's
// closing-means-cancel); "Scan again" emits `again` (PRJ-002's fresh
// pass — the flow re-runs the same root); "Add selected" emits
// `commit` (PRJ-002's one transaction over the checked rows); all
// three are the demo's phase-dependent visibilities.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import type { ScanSkipRowView, ScanSkipViewReason } from './scan-mappers'
import type { CatalogKey } from '../../i18n'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, config payload, hide(). */
  readonly dialog: Dialog<ScanPayload, ScanResult>
  /** The ONE window state object (the M6 ruling): phase, progress, results. */
  readonly state: ScanWindowState
  /**
   * A commit is in flight (T-159, round-1 P3-4): the action row's
   * buttons rest ANNOUNCED (T-507/D-447) and the New rows' checkboxes
   * disable while the sent copy is being committed — what the user
   * sees as selected must not drift from the frozen copy `scan_commit`
   * received.
   */
  readonly committing: boolean
}>()

/** The checked New rows' paths (the commit card's input). */
const selection = defineModel<readonly string[]>('selection', { required: true })

const emit = defineEmits<{ again: []; commit: [] }>()

const { t } = useI18n()

const titleId = useId()
const newHeadingId = useId()
const knownHeadingId = useId()
const skippedHeadingId = useId()

/** The reason badge's wording key (the wording is catalog copy keyed
 * by the display reason vocabulary, not wire data). */
const reasonKey: Record<ScanSkipViewReason, CatalogKey> = {
  excluded: 'projects.scan.reason.excluded',
  submodule: 'projects.scan.reason.submodule',
  noAccess: 'projects.scan.reason.noAccess',
  nonUtf8: 'projects.scan.reason.nonUtf8',
  archived: 'projects.scan.reason.archived',
  inExclusions: 'projects.scan.reason.inExclusions',
}

/** The reason's fix hint key (PRJ-002: each skipped row carries a
 * short hint on how to fix it). */
const hintKey: Record<ScanSkipViewReason, CatalogKey> = {
  excluded: 'projects.scan.skipHint.excluded',
  submodule: 'projects.scan.skipHint.submodule',
  noAccess: 'projects.scan.skipHint.noAccess',
  nonUtf8: 'projects.scan.skipHint.nonUtf8',
  archived: 'projects.scan.skipHint.archived',
  inExclusions: 'projects.scan.skipHint.inExclusions',
}

/** The badge tint class per reason (the demo's `tone` field is
 * presentation). Neutral reasons map to '' — the default .chip look,
 * the text carries the meaning. */
const reasonClass: Record<ScanSkipViewReason, string> = {
  excluded: 'scan-reason--warn',
  submodule: 'scan-reason--warn',
  noAccess: 'scan-reason--bad',
  nonUtf8: 'scan-reason--bad',
  archived: '',
  inExclusions: '',
}

/** The selection's membership set — the checkbox render reads it O(1)
 * per row (the model itself stays the path array the commit card
 * consumes). */
const selectionSet = computed(() => new Set(selection.value))

/** The skipped row's fix hint (PRJ-002/PRJ-007): the access reason
 * quotes the row's own OS code when the wire carried one — the hint's
 * code is row data, not the catalog constant — falling back to the
 * code-less wording when the walk could not name it. */
function skipHint(row: ScanSkipRowView): string {
  if (row.reason === 'noAccess') {
    return row.osCode !== null
      ? t('projects.scan.skipHint.noAccess', { code: row.osCode })
      : t('projects.scan.skipHint.noAccessUnknown')
  }
  return t(hintKey[row.reason])
}

/** The window's config payload (the dialog is mounted only while open). */
const payload = computed((): ScanPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ScanDialog mounted while not open')
  return value
})

/** Toggles one New row in the selection model (the checkbox's change). */
function toggleRow(path: string, checked: boolean): void {
  const next = checked ? [...selection.value, path] : selection.value.filter((row) => row !== path)
  selection.value = next
}

/**
 * The action row's own first layer (T-507/D-447, the T-433 layer
 * split): the buttons rest ANNOUNCED (`aria-disabled` + the dim
 * class) while a commit is out — the control keeps focusability — so
 * the handlers drop the activation the attribute cannot, before the
 * flow's own `guarded()` refusal (the second layer). The result
 * checkboxes keep their native disable (the recorded deviation,
 * D-447 reading 3).
 */
function onAgain(): void {
  if (props.committing) return
  emit('again')
}

function onCommit(): void {
  if (props.committing) return
  emit('commit')
}

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<ScanResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    class="scan-dialog"
    :labelled-by="titleId"
    @close="onClose"
  >
    <form method="dialog" novalidate>
      <h2 :id="titleId" :title="t('projects.scan.rootHint', { root: payload.rootPath })">
        {{ t('projects.scan.title', { root: payload.root }) }}
      </h2>
      <p class="modal-text" :title="t('projects.scan.configHint')">
        {{
          t('projects.scan.config', {
            depth: payload.maxDepth,
            excluded: payload.excludeNames.join(', '),
          })
        }}
      </p>

      <!-- Phase 1: the live progress (the walk started on open) -->
      <div class="scan-progress" :hidden="state.phase !== 'scanning'">
        <div class="scan-counters" aria-live="polite">
          <span>
            <strong>{{ state.progress.checked }}</strong>
            {{ t('projects.scan.foldersChecked') }}
          </span>
          <span>
            <strong>{{ state.progress.found }}</strong>
            {{ t('projects.scan.reposFound') }}
          </span>
        </div>
        <code class="scan-path">{{ state.progress.currentPath }}</code>
        <!-- Indeterminate: no value attribute (NFR-015's visible
             progress; the counters carry the live region). -->
        <progress class="scan-bar" aria-hidden="true"></progress>
      </div>

      <!-- Phase 2: results in three groups (PRJ-002) -->
      <div class="scan-results" :hidden="state.phase !== 'completed'">
        <section class="scan-group" :aria-labelledby="newHeadingId">
          <h3 :id="newHeadingId">
            {{ t('projects.scan.groupNew') }}
            <span class="chip">{{ state.results.newRows.length }}</span>
          </h3>
          <div class="scan-group-list">
            <label v-for="row in state.results.newRows" :key="row.path" class="scan-row">
              <input
                type="checkbox"
                class="scan-check"
                :checked="selectionSet.has(row.path)"
                :disabled="props.committing"
                @change="toggleRow(row.path, ($event.target as HTMLInputElement).checked)"
              />
              <span class="scan-row-name">{{ row.name }}</span>
              <code class="scan-row-path">{{ row.path }}</code>
            </label>
          </div>
        </section>
        <section class="scan-group" :aria-labelledby="knownHeadingId">
          <h3 :id="knownHeadingId">
            {{ t('projects.scan.groupKnown') }}
            <span class="chip">{{ state.results.knownRows.length }}</span>
          </h3>
          <div class="scan-group-list">
            <div
              v-for="row in state.results.knownRows"
              :key="row.path"
              class="scan-row scan-row-known"
            >
              <span class="scan-row-name">{{ row.name }}</span>
              <code class="scan-row-path">{{ row.path }}</code>
            </div>
          </div>
        </section>
        <section class="scan-group" :aria-labelledby="skippedHeadingId">
          <h3 :id="skippedHeadingId">
            {{ t('projects.scan.groupSkipped') }}
            <span class="chip">{{ state.results.skippedRows.length }}</span>
          </h3>
          <div class="scan-group-list">
            <div
              v-for="row in state.results.skippedRows"
              :key="row.path"
              class="scan-row scan-row-skip"
            >
              <span class="chip scan-reason" :class="reasonClass[row.reason]">
                {{ t(reasonKey[row.reason]) }}
              </span>
              <code class="scan-row-path">{{ row.path }}</code>
              <span class="scan-reason-hint">{{ skipHint(row) }}</span>
            </div>
          </div>
        </section>
      </div>

      <div class="modal-actions">
        <!-- Phase-dependent visibilities (the demo's): "Scan again"
             and "Add selected" belong to the result view; Cancel is
             always the way out (its hide() is the close that cancels
             a live walk). The in-flight rests are the announced state
             (T-507/D-447): the handlers' own guards are the button's
             first layer, the flow's `guarded()` the second. -->
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': props.committing }"
          :hidden="state.phase !== 'completed'"
          :aria-disabled="props.committing || undefined"
          @click="onAgain"
        >
          {{ t('projects.scan.scanAgain') }}
        </button>
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost" @click="props.dialog.hide('cancel')">
          {{ t('projects.scan.cancel') }}
        </button>
        <!-- PRJ-002's gating over the landed selection model; the
             click emits `commit` — the flow owner sends
             `scan_commit` with exactly the checked rows (T-159).
             The busy disjunct is round-1 P3-4: the sent copy is
             frozen at the click. The arms split honestly
             (T-507/D-447): the empty selection is the STRUCTURAL
             disable and stays native, the in-flight commit is the
             announced rest. -->
        <button
          type="button"
          class="btn btn-primary"
          :class="{ 'btn-resting': props.committing }"
          :hidden="state.phase !== 'completed'"
          :disabled="selection.length === 0"
          :aria-disabled="props.committing || undefined"
          @click="onCommit"
        >
          {{ t('projects.scan.addSelected') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
