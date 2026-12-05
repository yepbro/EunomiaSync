<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
export type RestoreProjectPayload = {
  /** The project the dialog names. */
  readonly projectName: string
}
export type RestoreProjectResult = 'cancel' | 'restore' | 'close'
</script>

<script setup lang="ts">
// The restore-archived-project confirmation (T-366, PRJ-018, D-10,
// UI-010): the mock-up's #restore-project-dialog (docs/prototype/
// index.html 3650–3668) on the T-149 dialog contract — a dedicated
// dialog because the shared confirmation is hard-labeled "Delete".
// The line states the spec's facts: the project comes back active
// with its assignments and its path leaves the exclusions so a scan
// finds it again (the demo's composition, app.js ~4242). The name
// arrives through the payload — required since T-149: the mock-up's
// static "Placeholder." fallback is gone, a caller always names the
// project (the dev gallery's showcase passes the seed's demo
// archived project). No behavior: Cancel/Restore are the form's
// method="dialog" return values, re-emitted as the typed result; the
// restore flow is a behavior card's.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<RestoreProjectPayload, RestoreProjectResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): RestoreProjectPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('RestoreProjectDialog mounted while not open')
  return value
})

const line = computed(() => t('projects.restore.text', { name: payload.value.projectName }))

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<RestoreProjectResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('projects.restore.title') }}</h2>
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
        <button value="cancel" class="btn btn-ghost">{{ t('projects.restore.cancel') }}</button>
        <button value="restore" class="btn btn-primary">
          {{ t('projects.restore.confirm') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
