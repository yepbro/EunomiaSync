<script setup lang="ts">
// The archived-projects window (T-166, D-10, PRJ-013…018): the
// mock-up's #archived-dialog (docs/prototype/index.html 3622–3649) on
// the T-149 dialog contract — BaseModal (size lg, the
// `.archived-dialog` class hooking the section's auto height) driven
// by the owner's Dialog object (the app-level registry's
// 'projects.archived' kind: the settings link opens it).
//
// One row per archived project in the scan-results row idiom: the
// color dot, the name, the path, the "Archived <date>" stamp and the
// origin wording (the same words the settings modal's "Added" row
// uses). The color dot is the demo's `--c` variable fed with the
// DB-040 member's palette token (T-146) — `var(--proj-<member>)`,
// theme-aware like every palette consumer; the bg utilities are not
// bound on this element because the unlayered `.proj-color` rule
// (matrix-columns.css, a plain main.css import) beats the layered
// utilities in the cascade. The Restore button repeats the project
// name for screen readers (the demo's aria-label fact, app.js ~4207).
//
// The restore flow (this card's behavior, PRJ-018/UI-010): Restore
// opens the local RestoreProjectDialog naming the row's project — the
// window is that dialog's owner (the T-149 owner rule), and it mounts
// inside this window's default slot AFTER the form (a dialog is flow
// content; nesting it in the form would nest forms). BaseModal's
// stacked registry gives the topmost-owns-Esc semantics for free.
// Only the confirmation's 'restore' result sends the command — the
// window calls `ipc.commands.projectRestore` through the facade (the
// seam reading is D-282's: the rows are the OWNER's payload data, not
// store state, so no store action is extended for them yet). A
// confirmed restore removes the row from the local list — keyed by id
// (D-112), the removal filters by id — and hands focus to the first
// remaining Restore button, or to Close when the list emptied (the
// demo's rule, app.js ~4255; PRJ-013…018's "after a row is deleted,
// focus stays inside the dialog"). Cancel/Esc send nothing; BaseModal
// returns focus to the row's Restore button on its own. A refused
// restore keeps the row and renders the §7.10 envelope in the
// window's error region (BaseModal's `error` prop — UI-011), cleared
// by the next ask; a rejection that is not the wire envelope is a
// wiring bug and marks nothing (the projects store's quiet posture).
//
// The list is the window's LOCAL state, initialized from the opening
// payload (every opening is a fresh mount — the T-149 mount-on-demand;
// the demo's re-render-on-open falls out of that). The rows' display
// facts (path, stamp, origin) are the owner's; the payload shape
// describes the real wire facts where the wire serves them (the id,
// the name, the DB-040 color member). The list and the empty
// paragraph both stay in the DOM with the mock-up's hidden toggling
// (UI-012). Close is the form's method="dialog" return value,
// re-emitted as the typed result.
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc, type AppErrorWire } from '../../ipc'
import type { ProjectColor } from '../../lib/project-colors'
import type { ArchivedProject } from '../../dev/seed'
import BaseModal from '../ui/BaseModal.vue'
import RestoreProjectDialog from './RestoreProjectDialog.vue'
import type { RestoreProjectPayload, RestoreProjectResult } from './RestoreProjectDialog.vue'
import { toResult, useDialog } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'projects.archived'>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['projects.archived']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ArchivedProjectsDialog mounted while not open')
  return value
})

/**
 * The live row list — the opening payload's rows, minus the ones a
 * confirmed restore has already brought back. Replaced wholesale on a
 * removal; keyed and filtered by the row id (D-112).
 */
const rows = ref<readonly ArchivedProject[]>([...payload.value.rows])

const hasRows = computed(() => rows.value.length > 0)

// --- The restore flow (PRJ-018, UI-010) ------------------------------------

/** The row whose confirmation is (or was last) open; a pure marker. */
const pending = ref<ArchivedProject | null>(null)

/** The last restore refusal's envelope, rendered in the error region. */
const restoreError = ref<AppErrorWire | null>(null)

/** The confirm dialog this window owns (the T-149 local owner rule). */
const restoreConfirm = useDialog<RestoreProjectPayload, RestoreProjectResult>()

/** The row's color dot value: the member's palette token (T-146). */
const dotStyle = (color: ProjectColor): Record<string, string> => ({
  '--c': `var(--proj-${color})`,
})

/** The origin wording (the demo's "Manual" / "Found by scan" — the
 * settings modal's "Added" wording). */
const originText = (origin: ArchivedProject['origin']): string =>
  origin === 'manual' ? t('projects.settings.originManual') : t('projects.settings.originScan')

/** Opens the confirmation for one row; no command leaves here. */
function askRestore(row: ArchivedProject): void {
  restoreError.value = null
  pending.value = row
  restoreConfirm.show({ projectName: row.name })
}

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * projects store's `asAppErrorWire` twin (the third copy of the same
 * guard line — lifted into the facade when a fourth caller lands):
 * a non-envelope rejection is a wiring bug, not a presentable error.
 */
function asRestoreError(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/** Runs the confirmed restore; a success removes the row, a refusal
 * keeps it and records the envelope. */
async function runRestore(row: ArchivedProject): Promise<void> {
  restoreError.value = null
  try {
    await ipc.commands.projectRestore(row.id)
  } catch (caught: unknown) {
    restoreError.value = asRestoreError(caught)
    return
  }
  removeRestoredRow(row)
}

/**
 * Removes the restored row and keeps the keyboard inside the window:
 * the first remaining Restore button takes focus, or Close when the
 * list emptied (the demo's rule, app.js ~4255). The DOM must carry
 * the removal before the target is looked up — hence the tick.
 */
async function removeRestoredRow(row: ArchivedProject): Promise<void> {
  rows.value = rows.value.filter((candidate) => candidate.id !== row.id)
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
    void runRestore(row)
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
    :error="restoreError"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('projects.archived.title') }}</h2>
      <p class="modal-text">{{ t('projects.archived.subtitle') }}</p>

      <div class="ar-body">
        <ul ref="listEl" class="ar-list" :hidden="!hasRows">
          <li v-for="row in rows" :key="row.id" class="scan-row">
            <span class="proj-color" :style="dotStyle(row.color)" aria-hidden="true"></span>
            <span class="scan-row-name">{{ row.name }}</span>
            <code class="scan-row-path">{{ row.path }}</code>
            <span class="ar-meta">{{
              t('projects.archived.archivedAt', { date: row.archivedAt })
            }}</span>
            <span class="ar-meta">{{ originText(row.origin) }}</span>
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
        <p class="hist-empty" :hidden="hasRows">{{ t('projects.archived.empty') }}</p>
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
