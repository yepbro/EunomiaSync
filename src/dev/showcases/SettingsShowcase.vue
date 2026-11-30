<script setup lang="ts">
// DEV showcase (T-206): the REAL app Settings window in the gallery —
// mounted the way App.vue mounts it (the shell-local owner, the void
// payload). The window reads the settings store, so the gallery shows
// the §6.5 map over the mock IPC and every section applies live
// (T-206/T-207/T-208/T-209). The Updates section's openings dial the
// app-level registry, whose owner App.vue provides — the opened
// windows render in the shell's stack above the gallery.
import { useI18n } from 'vue-i18n'
import AppSettingsDialog from '../../components/settings/AppSettingsDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppSettingsResult } from '../../components/settings/AppSettingsDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<void, AppSettingsResult>()
dialog.show(undefined)
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.settings') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.settingsHint') }}</p>
    <AppSettingsDialog v-if="dialog.open" :dialog="dialog" />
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
