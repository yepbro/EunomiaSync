<script lang="ts">
// The dialog's contract types (T-149): void payload; the form's
// submit values + the canonical 'close'.
export type HeadingDeletePayload = void
export type HeadingDeleteResult = 'cancel' | 'delete' | 'close'
</script>

<script setup lang="ts">
// The delete-section confirmation (T-365's skeleton → the live flow's
// presentational window, MAIN-015…023, LIB-033, §6.4, UI-010,
// T-196/D-341): the mock-up's #heading-delete-dialog
// (docs/prototype/index.html 2856–2873) on the T-149 dialog contract.
// The line states the spec's exact fact: only the heading row goes —
// the section's instructions stay in place and become part of the
// previous section. NO BEHAVIOR, deliberately (D-341 reading 1): the
// window stays a void-payload presentational dialog (the DEV gallery
// registers it directly against a void dialog — screens.ts's
// contract) and the ROW sends on the confirmed result — the
// HideInstruction ask's exact shape (the HideInstructionDialog
// wrapper's void-payload contract, D-334): the row snapshots the
// ask-time id and `heading_delete` leaves through the ONE
// MatrixActions object. Cancel/Delete are the form's method="dialog"
// return values, re-emitted as the typed result.
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<HeadingDeletePayload, HeadingDeleteResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<HeadingDeleteResult>(raw))
</script>

<template>
  <!-- T-549/D-485: anchor at the document root — WebKitGTK's aria-modal
       pruning drops a top-layer dialog whose DOM anchor sits inside the
       grid's subtree (the live-desktop walk; app-level anchors expose). -->
  <Teleport to="body">
    <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
      <form method="dialog">
        <h2 :id="titleId">{{ t('library.headingDelete.title') }}</h2>
        <p class="modal-text">
          <!-- The message's parity pair (D-492, the `<time>`-fact
             shape; T-571): bare block text exposes empty nodes on the
             WebKitGTK bridge (D-485 fact 3) — the visually-hidden
             span carries the full text, the visible twin is
             aria-hidden so a healthy engine reads it once. -->
          <span class="visually-hidden">{{ t('library.headingDelete.text') }}</span>
          <span aria-hidden="true">{{ t('library.headingDelete.text') }}</span>
        </p>
        <div class="modal-actions">
          <button value="cancel" class="btn btn-ghost">
            {{ t('library.headingDelete.cancel') }}
          </button>
          <button value="delete" class="btn btn-danger">
            {{ t('library.headingDelete.delete') }}
          </button>
        </div>
      </form>
    </BaseModal>
  </Teleport>
</template>
