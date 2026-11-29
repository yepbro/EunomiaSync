<script setup lang="ts">
// DEV showcase (T-158): the scan flow (PRJ-002…007, NFR-015) running
// for real against the mock backend — the composable is the same one
// App.vue owns, with the same region fact and window. The gallery
// button plays the UI-012 empty-state entry: every click picks a fresh
// mock path (the mock's dialogPickFolder suffixes the store size) and
// the mock walk streams its six scan://progress ticks through the
// bus accessor below (the mock backend IS the events source in the
// DEV runtime; the real shell waits for the facade's ipc.events line,
// D-295 reading 2).
import { useI18n } from 'vue-i18n'
import { mockEvents } from '../../ipc/mock/events'
import AppErrorAlert from '../../components/AppErrorAlert.vue'
import ScanDialog from '../../components/projects/ScanDialog.vue'
import { useScanFlow } from '../../components/projects/useScanFlow'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const { start, error, dialog, state, selection, rescan, commit, committing } = useScanFlow({
  events: { onScanProgress: mockEvents.scanProgress.on },
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsScan') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsScanHint') }}</p>
    <button type="button" class="btn btn-primary" @click="start()">
      {{ t('dev.showcase.projectsScanRun') }}
    </button>

    <div v-if="error" class="showcase-region">
      <AppErrorAlert :error="error" context-key="projects.scan.context" />
    </div>

    <ScanDialog
      v-if="dialog.open"
      v-model:selection="selection"
      :dialog="dialog"
      :state="state"
      :committing="committing"
      @again="rescan()"
      @commit="commit()"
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

.showcase-region {
  margin-top: 12px;
}
</style>
