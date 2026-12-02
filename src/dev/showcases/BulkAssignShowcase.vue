<script setup lang="ts">
// DEV showcase (T-149, widened by T-183/D-347 reading 10): the
// bulk-assign dialog (§7.4 bulk operations) over the seed's projects
// mapped into the served option shape — the demo's display identity
// rides the name (the seed world never sends; the ids are the
// dialog's row keys). The variant block stays hidden (no `variants`
// in the payload — the one-selected-row case is the shell flow's);
// the checked ids and the picked variant ride the models.
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BulkAssignDialog from '../../components/matrix/BulkAssignDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  BulkAssignPayload,
  BulkAssignResult,
} from '../../components/matrix/BulkAssignDialog.vue'
import { projects } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<BulkAssignPayload, BulkAssignResult>()
dialog.show({
  projects: projects.map((project) => ({
    id: project.name,
    name: project.name,
    color: project.color,
    unavailable: false,
  })),
})
const selection = ref<readonly string[]>([])
const variantId = ref<string | null>(null)
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.matrixBulk') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.matrixBulkHint') }}</p>
    <BulkAssignDialog
      v-if="dialog.open"
      v-model:selection="selection"
      v-model:variant-id="variantId"
      :dialog="dialog"
    />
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
