<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type VariantDeletePayload = {
  /** The variant the confirmation names. */
  readonly variantName: string
  /** The number of projects whose assignments move to the main
   * variant (LIB-023). */
  readonly affectedProjects: number
}
export type VariantDeleteResult = 'cancel' | 'delete' | 'close'
</script>

<script setup lang="ts">
// The variant-deletion confirmation (T-365, LIB-023, UI-010): the
// mock-up's #confirm-dialog ported for this use (the shared
// confirmation, docs/prototype/index.html 2733–2747; the demo fills
// its title and line per deleted variant, app.js requestDeleteVariant
// ~1889). The spec wins over the demo's static line: LIB-023 names the
// NUMBER of affected projects, so the count arrives in the payload.
// The question and the count phrase are two catalog keys composed
// here — vue-i18n pipe plurals are whole-message alternatives, so one
// piped message would lose the question in the 1/other forms (round-1
// review). No behavior beyond the typed result: Cancel/Delete are the
// form's method="dialog" return values, re-emitted as the typed
// result; the deletion and the assignment move are the owner's flow —
// the editor opens this dialog over the affected-projects count and
// runs the store's deleteVariant on 'delete' (T-194, landed).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<VariantDeletePayload, VariantDeleteResult>
}>()

const { t, n } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): VariantDeletePayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('VariantDeleteDialog mounted while not open')
  return value
})

const line = computed(
  () =>
    `${t('library.variantDelete.question', { name: payload.value.variantName })} ${t('library.variantDelete.count', { count: n(payload.value.affectedProjects) }, payload.value.affectedProjects)}`,
)

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<VariantDeleteResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('library.variantDelete.title') }}</h2>
      <!-- The message's parity pair (D-492, the `<time>`-fact shape;
           T-571's folded residual): bare block text exposes empty
           nodes on the WebKitGTK bridge (D-485 fact 3) — the
           visually-hidden span carries the composed line, the visible
           twin is aria-hidden so a healthy engine reads it once. -->
      <p class="modal-text">
        <span class="visually-hidden">{{ line }}</span>
        <span aria-hidden="true">{{ line }}</span>
      </p>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">
          {{ t('library.variantDelete.cancel') }}
        </button>
        <button value="delete" class="btn btn-danger">
          {{ t('library.variantDelete.delete') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
