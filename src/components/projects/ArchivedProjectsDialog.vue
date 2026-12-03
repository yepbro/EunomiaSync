<script setup lang="ts">
// The archived-projects window (T-166, D-10, PRJ-013…018): the
// mock-up's #archived-dialog (docs/prototype/index.html 3622–3649) on
// the T-149 dialog contract — BaseModal (size lg, the
// `.archived-dialog` class hooking the section's auto height) driven
// by the owner's Dialog object (the app-level registry's
// 'projects.archived' kind: the settings link opens it — T-439's
// wiring; the DEV gallery drove it until then).
//
// The list is the window's OWN fact now (T-439/D-396 readings 1 and
// 3, the D-310 posture): the registry payload is void — the window
// reads the projects store's include_archived list on mount (one
// `loadArchived()` fetch per opening; the dialog is mount-on-demand,
// T-149) and renders its `ArchivedRow`s — the identity facts
// the column form serves (DB-014: an archived id is a first-class
// identity). The re-fetch-per-opening is the fresh truth; the store
// keeps the last good list and the read's envelope (archivedError),
// which lands in this window's error region.
//
// The rows' display facts (path, origin, the archive stamp's date)
// are NOT the column form's — the wire serves them only per row (the
// T-463 posture: the per-entity read serves the ask that needs it,
// D-446 reading 1): the window fetches each row's `project_get` on
// mount (the FilePreviewDialog self-contained posture — the store's
// map serves the column facts and this window is the only consumer)
// and holds them id-keyed, mapped through the pure `archivedRowFacts`
// mapper (the excluded-views precedent). The rows render immediately
// with the identity facts; the path, the origin wording and the
// stamp's date fill in as the gets settle (no path element renders
// over absent facts — nothing fabricated). A refused get keeps the
// row (projects_list served it — the truth) and lands the envelope
// in the window's one error region — the region is shared by the
// list read, the facts fetch and the restore refusal (the
// ExcludedPathsDialog's one-surface shape): the newest ask wins, and
// the next ask clears it.
//
// The "Archived" stamp carries its date now (T-481/D-446): the wire
// read that this window's own fan-out runs serves `archived_at`
// (PRJ-013…018's "Archived <date>" — the fact D-396 reading 5
// recorded as missing). The date joins the other facts as they
// settle: the dated wording renders once the row's get answered WITH
// a stamp, the date-less one while the get is in flight or answered
// `null` (an active row never reaches this window, but a wire lie
// degrades honestly — nothing fabricated, the reading-4 posture).
// The date form is the excluded twin's: the calendar day, no clock,
// no zone (the mapper's own ruling).
//
// One row per archived project in the scan-results row idiom: the
// color dot, the name, the path, the stamp and the origin wording
// (the same words the settings modal's "Added" row uses; a foreign
// origin literal renders verbatim — the D-310 reading 4 degrade for
// the same closed-vocabulary family). The color dot goes through the
// `isProjectColor` boundary into the member's palette token (the
// ProjectColumnHeader posture) — `var(--proj-<member>)`, theme-aware
// like every palette consumer; the bg utilities are not bound on this
// element because the unlayered `.proj-color` rule
// (matrix-columns.css, a plain main.css import) beats the layered
// utilities in the cascade. The Restore button repeats the project
// name for screen readers (the demo's aria-label fact, app.js ~4207).
//
// The restore flow (PRJ-018/UI-010, D-282's shape): Restore opens the
// local RestoreProjectDialog naming the row's project — the window is
// that dialog's owner (the T-149 owner rule), and it mounts inside
// this window's default slot AFTER the form (a dialog is flow
// content; nesting it in the form would nest forms). BaseModal's
// stacked registry gives the topmost-owns-Esc semantics for free.
// Only the confirmation's 'restore' result sends the command — the
// confirmed send goes through the store's `restoreProject` action now
// (the rows are store state, so the action joined them — D-396
// reading 2): a success drops the row from the store's list and
// reloads the ACTIVE columns (the matrix regains the project through
// the fresh read), and the window hands focus to the first remaining
// Restore button, or to Close when the list emptied (the demo's rule,
// app.js ~4255; PRJ-013…018's "after a row is deleted, focus stays
// inside the dialog"). Cancel/Esc send nothing; BaseModal returns
// focus to the row's Restore button on its own. A refusal keeps the
// row and renders the outcome's §7.10 envelope in the error region
// (UI-011), cleared by the next ask.
//
// The list and the empty paragraph both stay in the DOM with the
// mock-up's hidden toggling (UI-012); the empty sentence needs a
// settled, successful, zero-row read of THIS opening (the window's
// opening-scoped `settled` flag beside the store's `archivedFailed` —
// the store's `archivedLoaded` is app-scoped and stays set across
// openings, so it cannot gate the claim; the round-1 P2-1; the
// D-308 reading 6 gate). Close is the form's method="dialog" return
// value, re-emitted as the typed result.
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import { isProjectColor } from '../../lib/project-colors'
import { useProjectsStore } from '../../stores/projects/store'
import type { ArchivedRow } from '../../stores/projects/types'
import { archivedRowFacts, type ArchivedRowFacts } from './archived-views'
import BaseModal from '../ui/BaseModal.vue'
import RestoreProjectDialog from './RestoreProjectDialog.vue'
import type { RestoreProjectPayload, RestoreProjectResult } from './RestoreProjectDialog.vue'
import { toResult, useDialog } from '../ui/useDialog'
import type { AppDialogOf } from '../ui/app-dialogs'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, void payload, hide(). */
  readonly dialog: AppDialogOf<'projects.archived'>
}>()

const { t } = useI18n()

const titleId = useId()

const store = useProjectsStore()

// --- The list read (the store's include_archived read, one fetch per
// opening) and the per-row display facts (D-396 reading 4) ----------

/** One row's display facts, fetched per row through `project_get`
 * and mapped by the pure mapper — the path and the origin in their
 * stored spellings (the wording maps at render), the archive
 * stamp's date as the calendar day (`null` while the wire serves
 * no stamp). */
type RowFacts = ArchivedRowFacts

/** A row plus its facts, when they have settled (the render model). */
type RowView = { readonly row: ArchivedRow; readonly facts: RowFacts | null }

/** The fetched display facts, keyed by the row id (the identity rule).
 * The map is per-instance state and the fetch runs once per mount (the
 * restore only removes rows), so there is no overlapping-fetch hazard
 * to token-guard — a previous window instance's answers cannot reach
 * this instance's map. */
const facts = ref(new Map<string, RowFacts>())

/** The window's one error surface (UI-011): the read's, the facts
 * fetch's and the restore refusal's §7.10 envelopes — the newest ask
 * wins, the next ask clears. */
const error = ref<AppErrorWire | null>(null)

/**
 * The mount read plus the facts fan-out. The list lands first (the
 * store's read), its envelope — when the read failed — joins the
 * region, then each row's facts fetch runs. A refused get records the
 * envelope and the remaining rows still fetch (each row's facts are
 * its own read); a rejection that is not the wire envelope is a
 * wiring bug and records nothing — it must not clear a genuine
 * envelope already in the region (the quiet posture, the store's
 * own). The mapping rides the SAME per-row guard (the round-1 P2-2):
 * the whole facts step — the read and the mapping — is one unit, so
 * a failure of either costs that row alone; the mapper itself
 * degrades a malformed stamp to the null arm (the T-463 posture,
 * `archived-views.ts`), keeping the row's path and origin.
 */
async function fetchFacts(): Promise<void> {
  for (const row of store.archived) {
    if (facts.value.has(row.id)) continue
    try {
      const answer = await ipc.commands.projectGet(row.id)
      facts.value.set(row.id, archivedRowFacts(answer))
    } catch (caught: unknown) {
      const envelope = asAppErrorWire(caught)
      if (envelope !== null) error.value = envelope
      continue
    }
  }
}

/** The opening-scoped settle flag: the empty claim never renders
 * before THIS opening's wire has spoken (the store's `archivedLoaded`
 * is app-scoped and stays set across openings — the excluded
 * window's window-local `listLoaded` shape, the round-1 P2-1). */
const settled = ref(false)

onMounted(() => {
  fireAndForget(
    store.loadArchived().then(() => {
      error.value = store.archivedError
      settled.value = true
      return fetchFacts()
    }),
  )
})

/** The render model: the store's rows beside their settled facts. */
const rowViews = computed<readonly RowView[]>(() =>
  store.archived.map((row) => ({ row, facts: facts.value.get(row.id) ?? null })),
)

const hasRows = computed(() => store.archived.length > 0)

/**
 * The empty claim's gate: a settled, successful, zero-row read of
 * THIS opening — the claim never renders before the wire has spoken
 * (the opening-scoped `settled`) or over a failed read
 * (`archivedFailed`).
 */
const showEmpty = computed(() => settled.value && !store.archivedFailed && !hasRows.value)

// --- The restore flow (PRJ-018, UI-010) ------------------------------------

/** The row whose confirmation is (or was last) open; a pure marker. */
const pending = ref<ArchivedRow | null>(null)

/** The confirm dialog this window owns (the T-149 local owner rule). */
const restoreConfirm = useDialog<RestoreProjectPayload, RestoreProjectResult>()

/** The row's color dot value: the member's palette token through the
 * `isProjectColor` boundary (the ProjectColumnHeader posture), the
 * raw value otherwise. */
const dotStyle = (color: string): Record<string, string> =>
  isProjectColor(color) ? { '--c': `var(--proj-${color})` } : { '--c': color }

/** The origin wording (the demo's "Manual" / "Found by scan" — the
 * settings modal's "Added" wording); a foreign literal renders
 * verbatim (the D-310 reading 4 degrade). */
const originText = (origin: string): string =>
  origin === 'manual'
    ? t('projects.settings.originManual')
    : origin === 'scan'
      ? t('projects.settings.originScan')
      : origin

/** The stamp's wording (PRJ-013…018's "Archived <date>"): the dated
 * key once the row's facts settled WITH a stamp, the date-less one
 * while the get is in flight or over a `null` answer — both arms
 * state the fact the window holds, neither fabricates a day (D-446
 * reading 3). */
const stampText = (facts: RowFacts | null): string =>
  facts?.archivedAt != null
    ? t('projects.archived.archivedAt', { date: facts.archivedAt })
    : t('projects.archived.archivedStamp')

/** Opens the confirmation for one row; no command leaves here — the
 * ask also clears the region (the next ask's rule). */
function askRestore(row: ArchivedRow): void {
  error.value = null
  pending.value = row
  restoreConfirm.show({ projectName: row.name })
}

/**
 * Runs the confirmed restore through the store action (D-396 reading
 * 2): a success has already dropped the row from the store's list and
 * reloaded the active columns — the window shifts the focus inside;
 * a refusal keeps the row and records the outcome's envelope.
 */
async function runRestore(row: ArchivedRow): Promise<void> {
  const outcome = await store.restoreProject(row.id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  facts.value.delete(row.id)
  await nextTick()
  const next = listEl.value?.querySelector<HTMLButtonElement>('.ar-restore') ?? closeEl.value
  next?.focus()
}

const listEl = useTemplateRef<HTMLUListElement>('listEl')
const closeEl = useTemplateRef<HTMLButtonElement>('closeEl')

// The confirmation closed: only its 'restore' result sends the command
// (UI-010's gate is RestoreProjectDialog's own buttons — a cancel or
// an Esc lands here with a different result and sends nothing).
watch(
  () => restoreConfirm.open,
  (isOpen) => {
    if (isOpen) return
    const decision = restoreConfirm.result
    const row = pending.value
    pending.value = null
    if (decision !== 'restore' || row === null) return
    fireAndForget(runRestore(row))
  },
)

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<'close'>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    class="archived-dialog"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('projects.archived.title') }}</h2>
      <p class="modal-text">{{ t('projects.archived.subtitle') }}</p>

      <div class="ar-body">
        <ul ref="listEl" class="ar-list" :hidden="!hasRows">
          <li v-for="{ row, facts: rowFacts } in rowViews" :key="row.id" class="scan-row">
            <span class="proj-color" :style="dotStyle(row.color)" aria-hidden="true"></span>
            <span class="scan-row-name">{{ row.name }}</span>
            <code v-if="rowFacts !== null" class="scan-row-path">{{ rowFacts.path }}</code>
            <span class="ar-meta">{{ stampText(rowFacts) }}</span>
            <span v-if="rowFacts !== null" class="ar-meta">{{ originText(rowFacts.origin) }}</span>
            <button
              type="button"
              class="btn btn-ghost ar-restore"
              :aria-label="t('projects.archived.restoreAria', { name: row.name })"
              @click="askRestore(row)"
            >
              {{ t('projects.archived.restore') }}
            </button>
          </li>
        </ul>
        <p class="hist-empty" :hidden="!showEmpty">{{ t('projects.archived.empty') }}</p>
        <p class="ps-hint">{{ t('projects.archived.hint') }}</p>
      </div>

      <div class="modal-actions">
        <button ref="closeEl" value="close" class="btn btn-ghost">
          {{ t('projects.archived.close') }}
        </button>
      </div>
    </form>

    <!-- The restore confirmation (UI-010): mounted inside the window's
         dialog but OUTSIDE the form (a form must not nest a form), on
         the T-149 mount-on-demand. The stacked BaseModal registry owns
         the Esc semantics — the topmost dialog (this one while open)
         takes the key. -->
    <RestoreProjectDialog v-if="restoreConfirm.open" :dialog="restoreConfirm" />
  </BaseModal>
</template>
