<script setup lang="ts">
// DEV showcase (T-220): the REAL startup-refusal screen over the two
// §10 envelope fixtures — one instance per arm, byte-shaped to the
// producers (db.rs's DbInitError::app_error: the too-new envelope with
// both schema versions, the migration-failure envelope with the
// pre-migration copy's path in backup_path). The shell passes the
// verdict's envelope in the real app; there is no re-probe here — the
// screens have no controls, the showcase simply renders them.
import { useI18n } from 'vue-i18n'
import type { AppErrorWire } from '../../ipc'
import StartupErrorScreen from '../../components/startup/StartupErrorScreen.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

// The too-new envelope (db.rs DbInitError::TooNew's wire form).
const tooNew: AppErrorWire = {
  code: 'E_DB_TOO_NEW',
  message_key: 'errors.db_too_new',
  params: {
    path: '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3',
    database_schema_version: '7',
    app_schema_version: '6',
  },
  details: null,
}

// The migration-failure envelope (db.rs DbInitError::Migration's wire
// form: E_UPDATE_FAILED carrying the deliberate override key).
const migrationFailed: AppErrorWire = {
  code: 'E_UPDATE_FAILED',
  message_key: 'errors.update_migration_failed',
  params: {
    path: '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3',
    backup_path:
      '/home/dev/.local/share/eunomiasync/db-backups/pre-migration-v7-20261129T101500Z.sqlite3',
  },
  details: null,
}
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.startupErrors') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.startupErrorsHint') }}</p>
    <div class="startup-showcase-pair">
      <StartupErrorScreen :error="tooNew" />
      <StartupErrorScreen :error="migrationFailed" />
    </div>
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

.startup-showcase-pair {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
</style>
