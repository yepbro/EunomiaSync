<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type BulkConfirmPayload = {
  /** The confirmation line (the owner names the change count). */
  readonly text: string
}
export type BulkConfirmResult = 'cancel' | 'continue' | 'close'
</script>

<script setup lang="ts">
// The bulk-change confirmation (T-364, UI-010, NFR-021): the mock-up's
// #bulk-confirm-dialog (docs/prototype/index.html 2792–2804) on the
// T-149 dialog contract — BaseModal driven by the owner's Dialog
// object. Shared by the bulk dialog and the column menu: it states the
// exact number of changed assignments before anything is applied. The
// text arrives through the payload (the owner composes the count) —
// required since T-149: the mock-up's static "Placeholder." fallback
// is gone, a caller always names the change (the dev gallery's
// showcase passes the seed's demo line).
// No behavior: Continue/Cancel are the dialog's own method="dialog"
// return values, re-emitted as the typed result; the real flow is the
// bulk-operations card's.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<BulkConfirmPayload, BulkConfirmResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): BulkConfirmPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('BulkConfirmDialog mounted while not open')
  return value
})

const line = computed(() => payload.value.text)

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<BulkConfirmResult>(raw))
</script>

<template>
  <!-- T-549/D-485: anchor at the document root — WebKitGTK's aria-modal
       pruning drops a top-layer dialog whose DOM anchor sits inside the
       grid's subtree (the live-desktop walk; app-level anchors expose). -->
  <Teleport to="body">
    <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
      <form method="dialog">
        <h2 :id="titleId">{{ t('matrix.bulkConfirm.title') }}</h2>
        <p class="modal-text">
          <!-- The ask's parity pair (D-492, the `<time>`-fact shape):
               the composed question is the block's AT name — a bare
               paragraph exposes empty on the WebKitGTK bridge (D-485
               fact 3) — and the visible twin is aria-hidden so a
               healthy engine reads it once. -->
          <span class="visually-hidden">{{ line }}</span>
          <span aria-hidden="true">{{ line }}</span>
        </p>
        <div class="modal-actions">
          <button value="cancel" class="btn btn-ghost">{{ t('matrix.bulkConfirm.cancel') }}</button>
          <button value="continue" class="btn btn-primary">
            {{ t('matrix.bulkConfirm.continue') }}
          </button>
        </div>
      </form>
    </BaseModal>
  </Teleport>
</template>
