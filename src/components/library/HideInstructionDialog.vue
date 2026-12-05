<script lang="ts">
// The dialog's contract types (T-149): void payload; the form's
// submit values + the canonical 'close'.
export type HideInstructionPayload = void
export type HideInstructionResult = 'cancel' | 'hide' | 'close'
</script>

<script setup lang="ts">
// The hide-instruction confirmation (T-365, MAIN-012…014, LIB-005,
// UI-010): the mock-up's #hide-dialog (docs/prototype/index.html
// 2748–2769) on the T-149 dialog contract — a dedicated dialog, since
// the shared confirmation is hard-labeled "Delete". No behavior:
// Cancel/Hide are the form's method="dialog" return values, re-emitted
// as the typed result; marking a row hidden is a behavior card's
// (MAIN-012's family).
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<HideInstructionPayload, HideInstructionResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<HideInstructionResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('library.hide.title') }}</h2>
      <p class="modal-text">
        <!-- The message's parity pair (D-492, the `<time>`-fact
             shape; T-571): bare block text exposes empty nodes on the
             WebKitGTK bridge (D-485 fact 3) — the visually-hidden
             span carries the full text, the visible twin is
             aria-hidden so a healthy engine reads it once. -->
        <span class="visually-hidden">{{ t('library.hide.text') }}</span>
        <span aria-hidden="true">{{ t('library.hide.text') }}</span>
      </p>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('library.hide.cancel') }}</button>
        <button value="hide" class="btn btn-primary">{{ t('library.hide.hide') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
