<script setup lang="ts">
// DEV showcase (T-213): the REAL Activity window over the mock
// backend's fixtures — the window fetches its own page, project
// options and limits (the seed payload retired, D-302 reading 2),
// so the showcase drives the same component the shell mounts, with
// the dialog's void payload.
import { useI18n } from 'vue-i18n'
import ActivityDialog from '../../components/activity/ActivityDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { ActivityDialogResult } from '../../components/activity/ActivityDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<void, ActivityDialogResult>()
dialog.show(undefined)
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.activity') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.activityHint') }}</p>
    <ActivityDialog v-if="dialog.open" :dialog="dialog" />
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
