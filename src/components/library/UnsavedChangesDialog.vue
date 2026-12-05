<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries (void — the window opens with no data) and the typed
// close result (the form's submit values + the canonical 'close').
export type UnsavedChangesPayload = void
export type UnsavedChangesResult = 'keep' | 'discard' | 'close'
</script>

<script setup lang="ts">
// The unsaved-changes guard (T-365, UI-010/UI-003; wired by T-192):
// the mock-up's #unsaved-dialog (docs/prototype/index.html 2719–2732)
// on the T-149 dialog contract — BaseModal driven by the owner's
// Dialog object. The OWNER is the instruction editor (the app-dialogs
// registry's recorded internal chain): it opens the guard when a
// close path runs against a dirty draft, and reads the typed result —
// "Keep editing" and the guard's own Esc keep the editor open,
// "Discard" closes it. Keep/Discard are the form's method="dialog"
// return values, re-emitted as the typed result.
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<UnsavedChangesPayload, UnsavedChangesResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<UnsavedChangesResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('library.unsaved.title') }}</h2>
      <p class="modal-text">
        <!-- The message's parity pair (D-492, the `<time>`-fact
             shape; T-571): bare block text exposes empty nodes on the
             WebKitGTK bridge (D-485 fact 3) — the visually-hidden
             span carries the full text, the visible twin is
             aria-hidden so a healthy engine reads it once. -->
        <span class="visually-hidden">{{ t('library.unsaved.text') }}</span>
        <span aria-hidden="true">{{ t('library.unsaved.text') }}</span>
      </p>
      <div class="modal-actions">
        <button value="keep" class="btn btn-ghost">{{ t('library.unsaved.keep') }}</button>
        <button value="discard" class="btn btn-danger">{{ t('library.unsaved.discard') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
