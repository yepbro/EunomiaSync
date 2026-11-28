<script setup lang="ts">
// The project settings window (T-366, PRJ-008…012, 021, BKP-004/012):
// the mock-up's #project-settings-dialog (docs/prototype/index.html
// 2874–3126) on the T-149 dialog contract — BaseModal (size lg)
// driven by the owner's Dialog object (the app-level registry's
// 'projects.settings' kind: the column header pencil opens it). The
// reference's two tabs (General / Backups) are ARIA tabs; the active
// tab is the skeleton's ONLY local UI state (click switching; the
// arrow-key roving focus is a feature card's). The panels compose the
// three tab components: the General panel carries the fields
// (SettingsGeneralTab) and the sync-settings section
// (SettingsSchemeTab) — the mock-up renders both inside the General
// panel; the Backups panel the copies table (SettingsBackupsTab).
// Every field carries the payload project's value; nothing here
// edits, validates, saves, copies or archives — the save/validation
// flow is T-158's family, the copy feedback T-160's, the archive flow
// T-165's. Cancel/Save are the form's method="dialog" return values,
// re-emitted as the typed result.
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'
import SettingsGeneralTab from './SettingsGeneralTab.vue'
import SettingsSchemeTab from './SettingsSchemeTab.vue'
import SettingsBackupsTab from './SettingsBackupsTab.vue'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'projects.settings'>
}>()

const { t } = useI18n()

const titleId = useId()
const generalTabId = useId()
const backupsTabId = useId()
const generalPanelId = useId()
const backupsPanelId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['projects.settings']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ProjectSettingsDialog mounted while not open')
  return value
})

/** Which panel is open; General is the mock-up's initial tab. */
const activeTab = ref<'general' | 'backups'>('general')

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => {
  props.dialog.hide(toResult<'save' | 'cancel' | 'close'>(raw))
}
</script>

<template>
  <BaseModal :open="props.dialog.open" size="lg" :labelled-by="titleId" @close="onClose">
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('projects.settings.title') }}</h2>

      <div class="ps-tabs" role="tablist" :aria-label="t('projects.settings.tabsLabel')">
        <button
          :id="generalTabId"
          type="button"
          class="ps-tab"
          role="tab"
          :aria-selected="activeTab === 'general'"
          :aria-controls="generalPanelId"
          :tabindex="activeTab === 'general' ? 0 : -1"
          @click="activeTab = 'general'"
        >
          {{ t('projects.settings.tabGeneral') }}
        </button>
        <button
          :id="backupsTabId"
          type="button"
          class="ps-tab"
          role="tab"
          :aria-selected="activeTab === 'backups'"
          :aria-controls="backupsPanelId"
          :tabindex="activeTab === 'backups' ? 0 : -1"
          @click="activeTab = 'backups'"
        >
          {{ t('projects.settings.tabBackups') }}
        </button>
      </div>

      <div class="ps-body">
        <div
          :id="generalPanelId"
          class="ps-panel"
          role="tabpanel"
          :aria-labelledby="generalTabId"
          :hidden="activeTab !== 'general'"
        >
          <SettingsGeneralTab :project="payload.project" :palette="payload.palette" />
          <SettingsSchemeTab :project="payload.project" :base-files="payload.baseFiles" />
        </div>
        <div
          :id="backupsPanelId"
          class="ps-panel"
          role="tabpanel"
          :aria-labelledby="backupsTabId"
          :hidden="activeTab !== 'backups'"
        >
          <SettingsBackupsTab :backups="payload.backups" />
        </div>
      </div>

      <div class="ps-danger">
        <button type="button" class="btn btn-danger">
          {{ t('projects.settings.archiveBtn') }}
        </button>
        <p class="ps-hint">{{ t('projects.settings.archiveHint') }}</p>
      </div>

      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('projects.settings.cancel') }}</button>
        <button value="save" class="btn btn-primary">{{ t('projects.settings.save') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
