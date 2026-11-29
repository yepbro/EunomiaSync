<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit value + the canonical 'close'
// (the window has no Save — DEF-001's immediate application).
import type { Settings, SettingNumberField, SettingNumberRange } from '../../stores/settings/types'

export type AppSettingsPayload = {
  /** The stored settings the controls carry (the seed's §6.5 values). */
  readonly values: Settings
  /** The §6.5 closed range of each number field (DEF-001…004). */
  readonly ranges: Record<SettingNumberField, SettingNumberRange>
  /** The one field in its range-error state with the typed
   * out-of-range value its input shows — null is the clean state. */
  readonly rangeError: {
    readonly field: SettingNumberField
    readonly value: number
  } | null
  /** The base-file options (the mock-up's static select options). */
  readonly baseFiles: readonly string[]
}
export type AppSettingsResult = 'close'
</script>

<script setup lang="ts">
// The app Settings window (T-367, DEF-001…004, DEF-005; §6.5 keys and
// ranges): the mock-up's #settings-dialog (docs/prototype/index.html
// 3368–3621) on the T-149 dialog contract — BaseModal (size lg)
// driven by the owner's Dialog object. Five vertical sections in one
// scrollable body (no tabs, unlike the project settings modal), one
// component each (the T-367 structure). There is NO Save button:
// the static status line says the settings are applied immediately
// (DEF-001). Everything visible is derived from the payload: the §6.5
// seed values, the §6.5 ranges, and the one field rendered in its
// range-error state (aria-invalid, the inline error, the typed
// out-of-range value shown while the stored setting keeps the previous
// value — DEF-001…004). No behavior: no field application, no
// validation, no exclusions editing, no link handling — the controls
// are the mock-up's inert controls and the behavior is the settings
// card's (T-199's family).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import SettingsDefaultsSection from './SettingsDefaultsSection.vue'
import SettingsBackupsSection from './SettingsBackupsSection.vue'
import SettingsScanningSection from './SettingsScanningSection.vue'
import SettingsLogsSection from './SettingsLogsSection.vue'
import SettingsUpdatesSection from './SettingsUpdatesSection.vue'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<AppSettingsPayload, AppSettingsResult>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppSettingsPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('AppSettingsDialog mounted while not open')
  return value
})

/** The error state of one number field, or null when the field is
 * clean (the dialog maps the single demo error onto the sections). */
const errorOf = (field: SettingNumberField): { readonly value: number } | null =>
  payload.value.rangeError?.field === field ? { value: payload.value.rangeError.value } : null

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<AppSettingsResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" size="lg" :labelled-by="titleId" @close="onClose">
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('settings.title') }}</h2>

      <div class="ps-body set-body">
        <SettingsDefaultsSection
          :defaults="payload.values.default"
          :base-files="payload.baseFiles"
        />
        <SettingsBackupsSection
          :value="payload.values.backup.retention"
          :range="payload.ranges.backupRetention"
          :error="errorOf('backupRetention')"
        />
        <SettingsScanningSection
          :depth="payload.values.scan.maxDepth"
          :range="payload.ranges.scanDepth"
          :error="errorOf('scanDepth')"
          :exclude-names="payload.values.scan.excludeNames"
        />
        <SettingsLogsSection
          :revisions="payload.values.history.maxRevisions"
          :revisions-range="payload.ranges.historyRevisions"
          :revisions-error="errorOf('historyRevisions')"
          :log-entries="payload.values.log.maxEntries"
          :log-entries-range="payload.ranges.logEntries"
          :log-entries-error="errorOf('logEntries')"
          :log-days="payload.values.log.maxDays"
          :log-days-range="payload.ranges.logDays"
          :log-days-error="errorOf('logDays')"
        />
        <SettingsUpdatesSection :check-on-start="payload.values.update.checkOnStart" />
      </div>

      <p class="ps-hint set-status">{{ t('settings.statusLine') }}</p>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('settings.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
