<script setup lang="ts">
// The Settings window's "History and logs" section (T-208, DEF-001…004,
// LOG-006): the mock-up's fourth set-body section — the three §6.5
// limits LIVE through the shared M4 field (SettingNumberField.vue):
// the versions-per-entity limit (history.max_revisions, 10–1000), the
// log-entries limit (log.max_entries, 1000–100000) and the log-days
// limit (log.max_days, 7–3650 — LOG-006's own §6.5 row, the limits
// the log cleanup already reads from settings).
//
// THE FOLD TARGETS: the section renders and commits, no state of its
// own (the Defaults-section posture). The revisions commit is the
// single-member history group's scalar (the Backups posture); each of
// the two log fields emits the WHOLE `{maxEntries, maxDays}` pair (the
// Scanning posture), composed from THIS SECTION'S PROP (the draft),
// never from the store's map: a concurrent in-flight save may still be
// changing the sibling member, and a stale-map fold would revert it
// (the D-304 async-twin hazard — the scan group's recorded shape).
// The §6.5 ranges come in as props from the window's
// `settingNumberRanges` import (the one range source, D-284); each
// field holds its typed draft locally, shows its own range error and
// emits only valid integers — the emission is the window's
// apply-on-change ask (no Save button — DEF-001).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import SettingNumberField from './SettingNumberField.vue'
import type { SettingNumberRange, Settings } from '../../stores/settings/types'

const props = defineProps<{
  /** The drafted revisions limit (the window's historyDraft — the
   * single-member history group's scalar fold target). */
  readonly revisions: number
  /** The §6.5 revisions range (10–1000). */
  readonly revisionsRange: SettingNumberRange
  /** The drafted log group (the window's logDraft — the fold
   * target): every edit emits the whole next pair. */
  readonly log: Settings['log']
  /** The §6.5 log-entries range (1000–100000). */
  readonly logEntriesRange: SettingNumberRange
  /** The §6.5 log-days range (7–3650). */
  readonly logDaysRange: SettingNumberRange
}>()

const emit = defineEmits<{
  /** The applied revisions limit — the window's apply-on-change ask. */
  commitRevisions: [maxRevisions: number]
  /** The applied log group — the window's apply-on-change ask. */
  commitLog: [next: Settings['log']]
}>()

const { t } = useI18n()

const titleId = useId()

/** The shared field's model over the drafted revisions; the set is
 * the history group's scalar commit (the Backups posture). */
const revisionsModel = computed<number>({
  get: () => props.revisions,
  set: (maxRevisions) => emit('commitRevisions', maxRevisions),
})

/** The shared field's model over the drafted entries; the set commits
 * the WHOLE log group (the days ride from the draft). */
const entriesModel = computed<number>({
  get: () => props.log.maxEntries,
  set: (maxEntries) => emit('commitLog', { ...props.log, maxEntries }),
})

/** The shared field's model over the drafted days; the set commits
 * the WHOLE log group (the entries ride from the draft). */
const daysModel = computed<number>({
  get: () => props.log.maxDays,
  set: (maxDays) => emit('commitLog', { ...props.log, maxDays }),
})
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.logsTitle') }}</h3>

    <div class="ps-grid ps-grid-3">
      <SettingNumberField
        v-model="revisionsModel"
        :label="t('settings.revisionsLabel')"
        :range="props.revisionsRange"
        :hint="t('settings.revisionsHint')"
      />
      <SettingNumberField
        v-model="entriesModel"
        :label="t('settings.logEntriesLabel')"
        :range="props.logEntriesRange"
        :hint="t('settings.logEntriesHint')"
      />
      <SettingNumberField
        v-model="daysModel"
        :label="t('settings.logDaysLabel')"
        :range="props.logDaysRange"
        :hint="t('settings.logDaysHint')"
      />
    </div>
  </section>
</template>
