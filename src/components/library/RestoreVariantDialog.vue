<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type RestoreVariantPayload = {
  /** The variant the confirmation names. */
  readonly variantName: string
}
export type RestoreVariantResult = 'cancel' | 'restore' | 'close'
</script>

<script setup lang="ts">
// The restore-variant confirmation (T-365 skeleton; the behavior is
// T-195, LIB-027): the mock-up's #restore-dialog
// (docs/prototype/index.html 3200–3220) on the T-149 dialog contract.
// The variant's name arrives through the payload (the demo fills the
// line from the delete row's snapshot, app.js ~2532 — the owner is
// the History panel, whose name fill serves the same snapshot fact,
// D-303 reading 5). Presentational: Cancel/Restore are the form's
// method="dialog" return values, re-emitted as the typed result; the
// restore itself is the owner's flow — on 'restore' the panel runs
// the store's restoreVariant and refetches its list; a refusal
// surfaces in the PANEL's error region (this window has none: it is
// closed by its verdict before the action runs, the T-194 shape).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<RestoreVariantPayload, RestoreVariantResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): RestoreVariantPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('RestoreVariantDialog mounted while not open')
  return value
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<RestoreVariantResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('library.restore.title') }}</h2>
      <p class="modal-text">
        <!-- The message's parity pair (D-492, the `<time>`-fact
             shape; T-571): bare block text exposes empty nodes on the
             WebKitGTK bridge (D-485 fact 3) — the visually-hidden
             span carries the full text, the visible twin is
             aria-hidden so a healthy engine reads it once. -->
        <span class="visually-hidden">{{
          t('library.restore.text', { name: payload.variantName })
        }}</span>
        <span aria-hidden="true">{{
          t('library.restore.text', { name: payload.variantName })
        }}</span>
      </p>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('library.restore.cancel') }}</button>
        <button value="restore" class="btn btn-primary">{{ t('library.restore.restore') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
