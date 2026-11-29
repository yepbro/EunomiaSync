<script setup lang="ts">
// The Settings window's "Backups" section (T-207, DEF-001…004, D-17,
// BKP-005): the mock-up's second set-body section — the per-file
// retention number LIVE through the shared M4 field
// (SettingNumberField.vue). The §6.5 range comes in as a prop from the
// window's `settingNumberRanges` import (the one range source, D-284);
// D-17's default and BKP-005's zero ban travel in the hint. The
// section renders and commits, no state of its own: the field holds
// the typed draft locally and emits only a valid integer, and the
// emission is the window's apply-on-change ask (no Save button —
// DEF-001).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import SettingNumberField from './SettingNumberField.vue'
import type { SettingNumberRange } from '../../stores/settings/types'

const props = defineProps<{
  /** The drafted retention (the window's backupDraft — the fold
   * target; the store installs what this window saves). */
  readonly retention: number
  /** The §6.5 closed range (1–200 — zero forbidden, BKP-005). */
  readonly range: SettingNumberRange
}>()

const emit = defineEmits<{
  /** The applied retention — the window's apply-on-change ask. */
  commit: [retention: number]
}>()

const { t } = useI18n()

const titleId = useId()

/**
 * The shared field's model: a view over the section's prop; the set
 * is the commit (the D-304 whole-object contract — here the group is
 * the one scalar).
 */
const retentionModel = computed<number>({
  get: () => props.retention,
  set: (retention) => emit('commit', retention),
})
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.backupsTitle') }}</h3>

    <SettingNumberField
      v-model="retentionModel"
      :label="t('settings.backupRetentionLabel')"
      :range="props.range"
      :hint="t('settings.backupRetentionHint')"
    />
  </section>
</template>
