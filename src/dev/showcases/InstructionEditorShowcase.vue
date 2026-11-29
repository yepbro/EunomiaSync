<script setup lang="ts">
// DEV showcase (T-365; store-driven since T-193): the instruction
// editor in the library-edit mode (UI-003). The world is the mock
// backend's fixture state through the library store — the payload
// names the instruction's id and the dialog derives everything from
// the store row (D-290 reading 1). The fixture profile serves one
// variant per instruction, so the showcase stages a second one
// through the mock's own `variant_create` (a copy of the main) when
// the picked row lacks an alternative: the two-variant list, the main
// badge, the star and Delete gates with the LIB-024 hint. The Preview
// tab renders markdown_preview's real output over the mock IPC
// backend.
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import InstructionEditorDialog from '../../components/library/InstructionEditorDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'

// The gallery binds the dialog controller on every mounted screen;
// these roots are not dialogs and declare no such prop, so drop the
// attribute fallthrough (otherwise the binding lands as a stray
// dialog="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const library = useLibraryStore()

const dialog = useDialog<
  AppDialogs['library.editor']['payload'],
  AppDialogs['library.editor']['result']
>()

onMounted(async () => {
  await library.load()
  const row = library.rows.find((candidate) => candidate.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('showcase fixture drift: the world holds no instruction row')
  }
  if (row.variants.length < 2) {
    await ipc.commands.variantCreate(row.id, 'Variant 1', 'copy_main')
    await library.load()
  }
  dialog.show({ instructionId: row.id })
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.instructionEditor') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.editorHint') }}</p>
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
