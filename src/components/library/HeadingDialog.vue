<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type HeadingPayload = {
  /** Which flow opens the dialog: the title follows it. */
  readonly mode?: 'add' | 'rename'
  /** The field's prefill (the rename flow's current name). */
  readonly initialName?: string
}
export type HeadingResult = 'cancel' | 'save' | 'close'
</script>

<script setup lang="ts">
// The add/rename section dialog (T-365, MAIN-015…023, LIB-030/031):
// the mock-up's #heading-dialog (docs/prototype/index.html 2829–2855)
// on the T-149 dialog contract — shared by the header "+", a heading's
// "+" and the heading's pencil. The title follows the payload's `mode`
// the way the demo's openHeadingDialog sets it (app.js ~840–845): add
// → "Add section", rename → "Rename section" with the field prefilled
// through `initialName` (the demo's headingNameInput.value fact; the
// parent-context "Add sub-section under …" title is the heading
// create flow's data — that flow's own card, pending). No behavior:
// no validation, no create/rename (the heading flow card's);
// Cancel/Save are the form's method="dialog" return
// values, re-emitted as the typed result. The .ps-field/.ps-input/
// .ps-error/.ps-hint styles live in src/styles/form.css (the shared
// form primitives).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<HeadingPayload, HeadingResult>
}>()

const { t } = useI18n()

const titleId = useId()
const nameId = useId()
const nameErrorId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): HeadingPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('HeadingDialog mounted while not open')
  return value
})

const title = computed(() =>
  payload.value.mode === 'rename'
    ? t('library.heading.titleRename')
    : t('library.heading.titleAdd'),
)

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<HeadingResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ title }}</h2>
      <div class="ps-field">
        <label class="field-label" :for="nameId">{{ t('library.heading.nameLabel') }}</label>
        <input
          :id="nameId"
          class="ps-input"
          type="text"
          autocomplete="off"
          maxlength="200"
          :value="payload.initialName ?? ''"
          :aria-describedby="nameErrorId"
        />
        <p :id="nameErrorId" class="ps-error" hidden></p>
      </div>
      <p class="ps-hint">{{ t('library.heading.hint') }}</p>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('library.heading.cancel') }}</button>
        <button value="save" class="btn btn-primary">{{ t('library.heading.save') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
