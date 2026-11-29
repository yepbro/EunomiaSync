<script lang="ts">
// The dialog's contract types (T-149): void payload; the form's
// submit values + the canonical 'close'.
export type HeadingDeletePayload = void
export type HeadingDeleteResult = 'cancel' | 'delete' | 'close'
</script>

<script setup lang="ts">
// The delete-section confirmation (T-365, MAIN-015…023, LIB-033,
// §6.4, UI-010): the mock-up's #heading-delete-dialog
// (docs/prototype/index.html 2856–2873) on the T-149 dialog contract.
// The line states the spec's exact fact: only the heading row goes —
// the section's instructions stay in place and become part of the
// previous section. No behavior: Cancel/Delete are the form's
// method="dialog" return values, re-emitted as the typed result; the
// deletion is the heading flow's own behavior card's (pending).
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
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('library.headingDelete.title') }}</h2>
      <p class="modal-text">{{ t('library.headingDelete.text') }}</p>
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
</template>
