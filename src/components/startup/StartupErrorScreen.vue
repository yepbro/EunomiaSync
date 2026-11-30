<script setup lang="ts">
// The §10 startup-refusal message screen (T-220, DB-004 + UPD-004):
// the screen the shell mounts INSTEAD of the main window when the
// startup probe's refusal named the too-new gate (`E_DB_TOO_NEW`, the
// facade's isDbTooNewEnvelope) or the migration failure
// (`E_UPDATE_FAILED` carrying the deliberate
// `errors.update_migration_failed` key, the facade's
// isMigrationFailureEnvelope). ONE component serves both arms: the screen IS the §10 message — DB-004's "shows a
// message suggesting an app update" and UPD-004's "says that the
// previous version must be installed, pointing to the db-backups/
// pre-migration-* copy" — so the envelope renders through the landed
// AppErrorAlert (the message_key machinery: the interpolated title,
// the where-path row, the §10 action row — the action override
// interpolates the pre-migration copy's path) and the screen grows no
// controls of its own: neither §10 row names screen buttons (unlike
// the E_DB_CORRUPT recovery row), the actions are external advice —
// install another app version.
//
// Mode-screen posture (the D-330 reading-2 shape, RecoveryScreen's):
// no BaseModal, no Esc ownership, no close arm — a startup refusal
// names no in-app exit.
//
// All user-visible strings come from the i18n catalog (UI-020); the
// screen's own copy lives in src/locales/en/startup.json, the
// envelopes' texts in the `errors.*` family (src/locales/en.json, the
// T-013 registry lines).
import { useI18n } from 'vue-i18n'
import AppErrorAlert from '../AppErrorAlert.vue'
import type { AppErrorWire } from '../../ipc'

/** The §7.10 wire envelope the startup probe's verdict carried. */
const props = defineProps<{ error: AppErrorWire }>()

const { t } = useI18n()
</script>

<template>
  <section class="startup-error">
    <h1 class="startup-error-title">{{ t('startup.title') }}</h1>
    <AppErrorAlert :error="props.error" context-key="startup.context" />
  </section>
</template>
