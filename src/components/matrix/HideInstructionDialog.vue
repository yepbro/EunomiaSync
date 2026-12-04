<script lang="ts">
// The dialog's contract types (T-149): the form's submit values plus
// the canonical 'close'. The payload is void — MAIN-012's confirmation
// copy is static localization (the instruction is not named in it; the
// demo's #hide-dialog, docs/prototype/index.html:2748–2761, names
// nothing either), so the owner's show() carries nothing.
export type HideInstructionResult = 'hide' | 'cancel' | 'close'
</script>

<script setup lang="ts">
// The hide confirmation (T-182, MAIN-012, UI-010, NFR-021): the
// mock-up's #hide-dialog converted onto the shared renderer (T-150's
// ConfirmDialog, D-276) — the ArchiveProjectDialog adaptation minus
// the typed-name gate (UI-010's typing arm is the archive's alone;
// this dialog confirms by the button only, the renderer's plain
// payload arm). The wrapper keeps its owner-facing Dialog contract
// and composes the catalog strings into the payload: the explanation
// line states MAIN-012's three facts — the instruction leaves the
// built files, its assignments are kept, saved files change only
// after the next sync. The domain result maps onto the canonical arms
// at the same seam: hide('hide') resolves the renderer's 'confirm';
// cancel/close pass through.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import type { Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, HideInstructionResult>
}>()

const { t } = useI18n()

/** The renderer's payload, composed fresh from the catalog: the
 *  finished copy (the renderer owns none of its own), the primary
 *  tone (a hide is reversible — the row comes back through the same
 *  button and the "Show hidden" toggle, MAIN-013 — so it is not the
 *  danger tone), and no name field (the plain arm). */
const confirmPayload = computed((): ConfirmPayload => ({
  title: t('matrix.hideConfirm.title'),
  message: t('matrix.hideConfirm.message'),
  confirmLabel: t('matrix.hideConfirm.confirm'),
  cancelLabel: t('matrix.hideConfirm.cancel'),
  tone: 'primary',
}))

/**
 * The owner's dialog object viewed as the renderer's Dialog: the
 * getters project the owner state, hide() is the result translation.
 * `show` throws — the OWNER drives show() (T-149); the renderer only
 * reads and hides.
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
    // 'close' would conflate "not closed yet" with Esc (the
    // ArchiveProjectDialog round-1 P2-1 posture); the domain arm
    // maps, cancel/close pass through verbatim.
    if (result === null) return null
    return result === 'hide' ? 'confirm' : result
  },
  show(): void {
    throw new Error('HideInstructionDialog: the owner drives show()')
  },
  hide(result: ConfirmResult): void {
    if (result === 'confirm') props.dialog.hide('hide')
    else props.dialog.hide(result)
  },
}
</script>

<template>
  <!-- T-549/D-485: anchor at the document root — WebKitGTK's aria-modal
       pruning drops a top-layer dialog whose DOM anchor sits inside the
       grid's subtree (the live-desktop walk; app-level anchors expose). -->
  <Teleport to="body">
    <ConfirmDialog :dialog="confirmDialog" />
  </Teleport>
</template>
