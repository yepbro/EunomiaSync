<script lang="ts">
// The dialog's contract types (T-149): the form's submit values plus
// the canonical 'close'. The payload is void — the confirmation copy
// is static localization (the cell's own icons already name the
// instruction and the project in their labels; the dialog states the
// CONSEQUENCE, which is the same for every pair), so the owner's
// show() carries nothing.
export type CustomDeleteResult = 'delete' | 'cancel' | 'close'
</script>

<script setup lang="ts">
// The per-project custom-text deletion confirmation (T-188, MAIN-007,
// UI-010, NFR-021; D-355 reading 3): the mock-up's delete question
// (app.js ~2660: "Delete custom instruction … The cell returns to the
// selected option of the list") converted onto the shared renderer
// (T-150's ConfirmDialog) — the HideInstructionDialog adaptation with
// the DANGER tone (unlike a hide, the deletion discards stored data
// with no way back: NFR-021's destructive class, UI-010's list names
// it explicitly). The copy states MAIN-007's own consequence: the
// custom text is deleted and the cell assigns the main variant back.
// The domain result maps onto the canonical arms at the same seam:
// delete('delete') resolves the renderer's 'confirm'; cancel/close
// pass through.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import type { Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, CustomDeleteResult>
}>()

const { t } = useI18n()

/** The renderer's payload, composed fresh from the catalog: the
 *  finished copy (the renderer owns none of its own), the danger tone
 *  (the stored text has no restore command), and no name field (the
 *  plain arm — UI-010's typing gate is the archive's alone). */
const confirmPayload = computed((): ConfirmPayload => ({
  title: t('matrix.custom.deleteConfirm.title'),
  message: t('matrix.custom.deleteConfirm.message'),
  confirmLabel: t('matrix.custom.deleteConfirm.confirm'),
  cancelLabel: t('matrix.custom.deleteConfirm.cancel'),
  tone: 'danger',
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
    return result === 'delete' ? 'confirm' : result
  },
  show(): void {
    throw new Error('CustomDeleteDialog: the owner drives show()')
  },
  hide(result: ConfirmResult): void {
    if (result === 'confirm') props.dialog.hide('delete')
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
