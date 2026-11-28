<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit value + the canonical 'close'.
import type { PreviewBlock } from '../../dev/seed'

export type FilePreviewPayload = {
  /** The project's target path (the build preview's path fact). */
  readonly path: string
  /** The managed content as typed blocks (the seed's ALG-020/022
   * sample; the real text is project_build_preview's). */
  readonly blocks: readonly PreviewBlock[]
}
export type FilePreviewResult = 'close'
</script>

<script setup lang="ts">
// The file preview dialog (T-366, MAIN-033, UI-002): the mock-up's
// #file-preview-dialog (docs/prototype/index.html 3127–3139) on the
// T-149 dialog contract — BaseModal (size lg) driven by the owner's
// Dialog object. The project's target path renders monospace
// (.fp-path); the body renders the next sync's managed content as
// typed blocks — template markup, no v-html (the real rendering is
// markdown_preview's, 7.10/SEC-005, a behavior card's). The text
// follows the SPEC, not the demo: section headings that have assigned
// instructions (ALG-020) and the instruction texts, WITHOUT
// instruction names (ALG-022) — the demo's rendering (each
// instruction's name as a `##` heading, no section headings) is not
// followed (D-203 (5)); the seed sample documents the reading. An
// empty column (no blocks) shows the spec's note instead of an empty
// document (MAIN-033). No behavior: Close is the form's
// method="dialog" return value, re-emitted as the typed result.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<FilePreviewPayload, FilePreviewResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): FilePreviewPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('FilePreviewDialog mounted while not open')
  return value
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<FilePreviewResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" size="lg" :labelled-by="titleId" @close="onClose">
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('projects.preview.title') }}</h2>
      <p class="fp-path">{{ payload.path }}</p>
      <div class="fp-body ie-preview">
        <template v-for="(block, index) in payload.blocks" :key="index">
          <h2 v-if="block.kind === 'heading' && block.level === 2">{{ block.text }}</h2>
          <h3 v-else-if="block.kind === 'heading' && block.level === 3">{{ block.text }}</h3>
          <h4 v-else-if="block.kind === 'heading' && block.level === 4">{{ block.text }}</h4>
          <p v-else-if="block.kind === 'paragraph'">{{ block.text }}</p>
          <pre v-else-if="block.kind === 'code'"><code>{{ block.text }}</code></pre>
          <ul v-else-if="block.kind === 'list'">
            <li v-for="item in block.items" :key="item">{{ item }}</li>
          </ul>
        </template>
        <!-- MAIN-033: a column with no assignments shows a note. -->
        <p v-if="payload.blocks.length === 0" class="fp-note">
          {{ t('projects.preview.emptyNote') }}
        </p>
      </div>
      <div class="modal-actions">
        <button value="close" class="btn btn-primary">{{ t('projects.preview.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
