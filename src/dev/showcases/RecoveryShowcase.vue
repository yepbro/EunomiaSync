<script setup lang="ts">
// DEV showcase (T-219): the REAL recovery screen over the mock
// backend's fixtures — the screen fetches its own `db_backups_list`
// page (the shell passes the data-dir prop in the real app; the
// showcase hands the mock's canned data_dir), so the showcase drives
// the same component the shell mounts in recovery mode. The screen's
// `recovered` emit has no listener here (no shell to re-probe): the
// confirmation flows run and the wire resolves, the screen simply
// stays — the hint says so.
import { useI18n } from 'vue-i18n'
import RecoveryScreen from '../../components/recovery/RecoveryScreen.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.recovery') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.recoveryHint') }}</p>
    <RecoveryScreen data-dir="/home/dev/.local/share/eunomiasync" />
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
