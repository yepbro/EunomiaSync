<script setup lang="ts">
// DEV showcase (T-365; store-driven since T-193): the instruction
// editor in the per-project custom mode (MAIN-007) — the
// TEXT-FIELD-ONLY window since T-188 (D-355 reading 1): the variant
// list and the name fields unmounted, the MAIN-034 radio pair is
// T-357's. The payload seeds the field through its `customText`
// member (the contract's prefill arm — a live opener passes none
// until T-357's prefill read lands; this showcase demonstrates the
// member, not the live entry's empty-draft shape).
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import InstructionEditorDialog from '../../components/library/InstructionEditorDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const library = useLibraryStore()
const projects = useProjectsStore()

const dialog = useDialog<
  AppDialogs['library.editor']['payload'],
  AppDialogs['library.editor']['result']
>()

onMounted(async () => {
  await Promise.all([library.load(), projects.load()])
  const row = library.rows.find((candidate) => candidate.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('showcase fixture drift: the world holds no instruction row')
  }
  const main = row.variants.find((variant) => variant.isMain)
  if (main === undefined) {
    throw new Error('showcase fixture drift: the instruction row holds no main variant')
  }
  const project = projects.columns[0]
  if (project === undefined) {
    throw new Error('showcase fixture drift: the world holds no project column')
  }
  const base = await ipc.commands.variantGet(main.id)
  dialog.show({
    instructionId: row.id,
    projectId: project.id,
    mode: 'custom',
    projectName: project.name,
    // The demo's "stored" text rides the dialog's own prefill seam
    // (no read command serves a stored text, D-187); the mode and the
    // base pair derive from the store row inside the dialog (T-357).
    customText: base.content,
  })
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.editorCustom') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.editorCustomHint') }}</p>
    <InstructionEditorDialog v-if="dialog.open" :dialog="dialog" />
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). */
.showcase {
  margin: 16px;
}

.showcase-title {
  font-size: 14px;
  margin: 0 0 8px;
}

.showcase-hint {
  color: var(--ink-muted);
  font-size: 11px;
  margin: 0 0 12px;
}
</style>
