<script setup lang="ts">
// DEV showcase (T-365; store-driven since T-193): the instruction
// editor on an EMPTIED variant — the LIB-014 dashed mark and dimmed
// name, the LIB-036 star disabled with the empty-variant reason (the
// main keeps its badge while empty), and the Delete disabled WITHOUT
// the hint — the D-207 ruling (a single-variant instruction renders
// no "Make another variant main first" text). The fixture world gives
// every instruction a filled main, so the showcase empties the picked
// row's main through the mock's own `variant_update` (an empty
// variant is a legal stored state — LIB-014/015) and re-reads before
// opening.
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
  if (!main.isEmpty) {
    await ipc.commands.variantUpdate(main.id, null, '')
    await library.load()
  }
  dialog.show({ instructionId: row.id })
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.editorEmpty') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.editorEmptyHint') }}</p>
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
