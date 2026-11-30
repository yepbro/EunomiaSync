<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
// The contract is the wrapper's OWN (D-276's adoption map): the owner
// faces these types, never the renderer's canonical ones.
import type { ProjectOrigin } from '../../stores/projects/types'

export type ArchiveProjectPayload = {
  /** The project the dialog names — also the typed gate's target
   * (UI-010: the confirm stays disabled until the typed name matches
   * it). The exact string travels verbatim; the comparison itself is
   * the renderer's trimmed, fail-closed machinery. */
  readonly projectName: string
  /** The project's origin — a scan-found project's line gains the
   * exclusions clause (PRJ-017). OPTIONAL since T-177/D-360 reading 5:
   * the wire's `projects_list` serves no `added_via` (the
   * `ProjectColumnEntry` fact), so the matrix header's ask — the
   * unavailable project's Archive action — cannot state the clause and
   * omits the member (the seed prop's origin is demo data that must
   * not leak into a live ask); absent means no clause. The ask's own
   * origin read (a `project_get` prefill) is the recorded follow-up. */
  readonly origin?: ProjectOrigin
}
export type ArchiveProjectResult = 'cancel' | 'archive' | 'close'
</script>

<script setup lang="ts">
// The archive confirmation (T-165, PRJ-013…018, UI-010, NFR-021): the
// mock-up's #archive-dialog (docs/prototype/index.html 3140–3155),
// converted from the inert skeleton (T-366) onto the shared renderer
// (T-150's ConfirmDialog, D-276). The wrapper keeps its owner-facing
// Dialog contract and composes its catalog strings into the payload:
// the explanation line states the spec's facts — the folder is not
// touched, assignments are kept, the project leaves the syncs; a
// scan-found project's path goes to the exclusions (PRJ-017); the way
// back through "Archived projects" — one composed line, rendered by
// the renderer's string arm (the mock-up's <p class="modal-text">;
// the #message slot stays unused — no block content here). The
// name-confirmation arm arrives through the payload: confirmName is
// the project's name, so the disabled-until-match gate, the
// fail-closed empty target, the trimmed comparison and the Enter-in-
// the-field confirm are the renderer's own machinery (D-276's
// recorded semantics) — none of it is re-implemented here. The domain
// result maps onto the canonical arms at the same seam: hide(confirm)
// resolves the owner's 'archive'; cancel/close pass through.
//
// The store's archive ACTION is deliberately not wired: this card is
// the dialog (the ТЗ's acceptance names the gate and the Enter path
// alone) — the matrix/consumer card that opens this dialog will call
// the store on its 'archive' result.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import type { Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<ArchiveProjectPayload, ArchiveProjectResult>
}>()

const { t } = useI18n()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): ArchiveProjectPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ArchiveProjectDialog mounted while not open')
  return value
})

/** The explanation line: intro + the scan clause + the way back —
 * composed from catalog keys like the demo composes it (app.js
 * ~3280). */
const message = computed(() => {
  const intro = t('projects.archive.intro', { name: payload.value.projectName })
  const scanClause = payload.value.origin === 'scan' ? t('projects.archive.scanSuffix') : ''
  return intro + scanClause + t('projects.archive.wayBack')
})

/** The renderer's payload, composed fresh from this dialog's state:
 * the finished catalog copy (the renderer owns none of its own) plus
 * the typed gate's target — the project's name. */
const confirmPayload = computed((): ConfirmPayload => ({
  title: t('projects.archive.title'),
  message: message.value,
  confirmLabel: t('projects.archive.confirm'),
  cancelLabel: t('projects.archive.cancel'),
  tone: 'danger',
  confirmName: payload.value.projectName,
  nameLabel: t('projects.archive.inputLabel'),
}))

/**
 * The owner's dialog object viewed as the renderer's Dialog: the
 * getters project the owner state through the composed payload, hide()
 * is the result translation. `show` throws — the OWNER drives show()
 * (T-149); the renderer only reads and hides. A re-show with the
 * identical ArchiveProjectPayload object while staying open produces
 * no reactive signal in the renderer's reset watcher (the composed
 * payload does not recompute) — the D-276 recorded ownerless case;
 * every caller constructs its payload inline.
 */
const confirmDialog: Dialog<ConfirmPayload, ConfirmResult> = {
  get open() {
    return props.dialog.open
  },
  get payload() {
    return confirmPayload.value
  },
  get result(): ConfirmResult | null {
    const result = props.dialog.result
    // null (open / never closed) stays null — projecting it onto
    // 'close' would conflate "not closed yet" with Esc (round 1,
    // P2-1); the domain arms map, cancel/close pass through verbatim.
    if (result === null) return null
    return result === 'archive' ? 'confirm' : result
  },
  show(): void {
    throw new Error('ArchiveProjectDialog: the owner drives show()')
  },
  hide(result: ConfirmResult): void {
    if (result === 'confirm') props.dialog.hide('archive')
    else props.dialog.hide(result)
  },
}
</script>

<template>
  <ConfirmDialog :dialog="confirmDialog" />
</template>
