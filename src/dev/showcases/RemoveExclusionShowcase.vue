<script setup lang="ts">
// DEV showcase (T-149, re-pointed by T-167): the remove-exclusion
// confirmation (UI-010) naming a demo path through the payload — the
// confirm's standalone display; the LIVE flow (the window opening
// this dialog and running the removal) is the excluded-paths
// showcase. The seed's exclusions module retired with the window's
// card (D-310 reading 6), so the demo path is a literal.
import { useI18n } from 'vue-i18n'
import RemoveExclusionDialog from '../../components/projects/RemoveExclusionDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  RemoveExclusionPayload,
  RemoveExclusionResult,
} from '../../components/projects/RemoveExclusionDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<RemoveExclusionPayload, RemoveExclusionResult>()
dialog.show({ path: '~/projects/archive/old-sandbox' })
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
