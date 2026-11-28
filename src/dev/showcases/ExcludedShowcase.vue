<script setup lang="ts">
// DEV showcase (T-366): the excluded-paths window (PRJ-013…018) with
// the seed's demo list — path, the human-readable reason badge and
// the "Added <date>" stamp, each row ending in the inert Remove
// action.
import { useI18n } from 'vue-i18n'
import ExcludedPathsDialog from '../../components/projects/ExcludedPathsDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { exclusions } from '../seed'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<
  AppDialogs['projects.excluded']['payload'],
  AppDialogs['projects.excluded']['result']
>()
dialog.show({ rows: exclusions })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsExcluded') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsExcludedHint') }}</p>
    <ExcludedPathsDialog v-if="dialog.open" :dialog="dialog" />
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
