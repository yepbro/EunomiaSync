<script setup lang="ts">
// DEV showcase (T-365 skeleton; store-driven since T-195): the history
// panel (LIB-026/027) live over the mock backend's fixture world
// through the library store — the payload names the instruction's id
// and the panel derives everything from the wire (D-303 reading 1).
// The fixture's rows carry no revisions (the generator writes none),
// so the showcase stages a real one through the mock's own commands:
// a variant is created, renamed and deleted — the create, update and
// delete rows land in the panel, the deleted row carries the LIVE
// Restore variant button, and confirming runs the store's real
// variant_restore (the row returns through the gated reload).
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import { mockState } from '../../ipc/mock/state'
import HistoryDialog from '../../components/library/HistoryDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { HistoryPayload, HistoryResult } from '../../components/library/HistoryDialog.vue'
import { useLibraryStore } from '../../stores/library/store'

// The gallery binds the dialog controller on every mounted screen;
// these roots are not dialogs and declare no such prop, so drop the
// attribute fallthrough (otherwise the binding lands as a stray
// dialog="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const library = useLibraryStore()

const dialog = useDialog<HistoryPayload, HistoryResult>()

onMounted(async () => {
  await library.load()
  const row = library.rows.find((candidate) => candidate.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('showcase fixture drift: the world holds no instruction row')
  }
  // Stage ONCE (the sibling showcase's guard, round-1 P3-6): the
  // gallery mounts this screen repeatedly over the shared mock world —
  // an unguarded staging would pile up deleted variants and revisions.
  if (
    !mockState().library.some(
      (item) =>
        item.kind === 'instruction' &&
        item.variants.some((variant) => variant.name === 'Older wording'),
    )
  ) {
    const created = await ipc.commands.variantCreate(row.id, 'Old wording', 'empty')
    await ipc.commands.variantUpdate(created.id, 'Older wording', null)
    await ipc.commands.variantDelete(created.id, null)
    await library.load()
  }
  dialog.show({ instructionId: row.id, instructionName: row.title })
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.history') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.historyHint') }}</p>
    <HistoryDialog v-if="dialog.open" :dialog="dialog" />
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
