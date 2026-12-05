<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type RemoveExclusionPayload = {
  /** The excluded path the dialog names. */
  readonly path: string
}
export type RemoveExclusionResult = 'cancel' | 'remove' | 'close'
</script>

<script setup lang="ts">
// The remove-excluded-path confirmation (T-366, D-10, §6.4, UI-010):
// the mock-up's #remove-exclusion-dialog (docs/prototype/index.html
// 3696–3715) on the T-149 dialog contract — a dedicated dialog
// because the shared confirmation is hard-labeled "Delete". The line
// states the spec's facts: the path is found by the scan again and
// its projects can be added as usual (the demo's composition,
// app.js ~4336). The path arrives through the payload — required
// since T-149: the mock-up's static "Placeholder." fallback is gone,
// a caller always names the path — the live window passes the served
// row's path, the dev gallery's standalone showcase a literal demo
// path (T-167; the seed module retired with the window's card). No
// behavior: Cancel/Remove are the
// form's method="dialog" return values, re-emitted as the typed
// result; the removal flow is the window's behavior card's.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<RemoveExclusionPayload, RemoveExclusionResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): RemoveExclusionPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('RemoveExclusionDialog mounted while not open')
  return value
})

const line = computed(() => t('projects.removeExclusion.text', { path: payload.value.path }))

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<RemoveExclusionResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('projects.removeExclusion.title') }}</h2>
      <p class="modal-text">
        <!-- The message's parity pair (D-492, the `<time>`-fact
             shape; T-577): bare block text exposes empty nodes on the
             WebKitGTK bridge (D-485 fact 3) — the visually-hidden
             span carries the full text, the visible twin is
             aria-hidden so a healthy engine reads it once. -->
        <span class="visually-hidden">{{ line }}</span>
        <span aria-hidden="true">{{ line }}</span>
      </p>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">
          {{ t('projects.removeExclusion.cancel') }}
        </button>
        <button value="remove" class="btn btn-primary">
          {{ t('projects.removeExclusion.confirm') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
