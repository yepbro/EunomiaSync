<script setup lang="ts">
// DEV showcase (T-365; store-driven since T-193): the instruction
// editor in the per-project custom mode (MAIN-007, MAIN-034) — the
// .ie-custom window: the variant list and the name fields hidden, the
// replace/extend radio group shown. The data mirrors the demo's
// custom-cell ADD flow (app.js 2680–2692): the cell's replace draft
// starts as the base variant's text (read through the editor's own
// `variant_get`), and the "Appended after" label names the instruction
// and base variant the supplement appends to.
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import InstructionEditorDialog from '../../components/library/InstructionEditorDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'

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
  const main = row.variants.find((variant) => variant.isMain)
  if (main === undefined) {
    throw new Error('showcase fixture drift: the instruction row holds no main variant')
  }
  const base = await ipc.commands.variantGet(main.id)
  dialog.show({
    instructionId: row.id,
    mode: 'custom',
    projectName: 'quotameter',
    customText: base.content,
    customBaseLabel: `${row.title} — ${base.name}`,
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
