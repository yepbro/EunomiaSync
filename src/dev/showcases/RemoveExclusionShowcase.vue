<script setup lang="ts">
// DEV showcase (T-149): the remove-exclusion confirmation (UI-010) on
// the seed's first demo exclusion — the path arrives through the
// payload (the Placeholder fallback is gone).
import { useI18n } from 'vue-i18n'
import RemoveExclusionDialog from '../../components/projects/RemoveExclusionDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  RemoveExclusionPayload,
  RemoveExclusionResult,
} from '../../components/projects/RemoveExclusionDialog.vue'
import { exclusions } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const seedExclusion = exclusions[0]
if (seedExclusion === undefined) {
  throw new Error('showcase seed drift: no exclusions')
}

const dialog = useDialog<RemoveExclusionPayload, RemoveExclusionResult>()
dialog.show({ path: seedExclusion.path })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsRemoveExclusion') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsRemoveExclusionHint') }}</p>
    <RemoveExclusionDialog v-if="dialog.open" :dialog="dialog" />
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
