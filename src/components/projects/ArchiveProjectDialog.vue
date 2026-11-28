<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
import type { ProjectOrigin } from '../../stores/projects/types'

export type ArchiveProjectPayload = {
  /** The project the dialog names. */
  readonly projectName: string
  /** The project's origin — a scan-found project's line gains the
   * exclusions clause (PRJ-017). */
  readonly origin: ProjectOrigin
}
export type ArchiveProjectResult = 'cancel' | 'archive' | 'close'
</script>

<script setup lang="ts">
// The archive confirmation (T-366, PRJ-013…018, UI-010, NFR-021): the
// mock-up's #archive-dialog (docs/prototype/index.html 3140–3162) on
// the T-149 dialog contract. The explanation states the spec's facts
// — the folder is not touched, assignments are kept, the project
// leaves the syncs; a scan-found project's path goes to the
// exclusions (PRJ-017); the way back through "Archived projects"
// (PRJ-013…018) — composed from catalog keys like the demo composes
// it (app.js ~3280). The name arrives through the payload — required
// since T-149: the mock-up's static "Placeholder." fallback is gone,
// a caller always names the project (the dev gallery's showcase passes
// the seed's demo project). The confirm button is disabled at rest:
// matching the typed name is T-165's behavior (the field is inert
// here).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<ArchiveProjectPayload, ArchiveProjectResult>
}>()

const { t } = useI18n()

const titleId = useId()
const inputId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): ArchiveProjectPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ArchiveProjectDialog mounted while not open')
  return value
})

/** The explanation line: intro + the scan clause + the way back. */
const line = computed(() => {
  const intro = t('projects.archive.intro', { name: payload.value.projectName })
  const scanClause = payload.value.origin === 'scan' ? t('projects.archive.scanSuffix') : ''
  return intro + scanClause + t('projects.archive.wayBack')
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<ArchiveProjectResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('projects.archive.title') }}</h2>
      <p class="modal-text">{{ line }}</p>
      <div class="ps-field">
        <label class="field-label" :for="inputId">{{ t('projects.archive.inputLabel') }}</label>
        <input :id="inputId" class="ps-input" type="text" autocomplete="off" />
      </div>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('projects.archive.cancel') }}</button>
        <button value="archive" class="btn btn-danger" disabled>
          {{ t('projects.archive.confirm') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
