<script setup lang="ts">
// The settings' sync-settings PANEL (T-160's tab, formalized by
// T-161/D-304): the mock-up's section.ps-section — the section title,
// the scheme block (./SchemeFields.vue, the M3 shared component with
// the ONE v-model object) and the DB-023 dirty hint.
//
// The dirty hint is THIS panel's, not the block's: DB-023's own words
// name the project settings ("Project settings show a hint"), and the
// defaults section (T-206) never dirties anything (PRJ-012/DEF-005) —
// D-304 reading 3. The block's other strings (the scheme-A
// .local.md-not-in-Git hint included) travel with SchemeFields.
import { useI18n } from 'vue-i18n'
import SchemeFields from './SchemeFields.vue'
import type { SchemeFieldsValue } from './settings-facts'

/** The block's whole value — the dialog's draft slice through the
 * shared contract; forwarded to SchemeFields untouched. */
const fields = defineModel<SchemeFieldsValue>({ required: true })

const { t } = useI18n()
</script>

<template>
  <section class="ps-section">
    <h3 class="ps-section-title">{{ t('projects.settings.syncSettingsTitle') }}</h3>

    <SchemeFields v-model="fields" />

    <p class="ps-hint">{{ t('projects.settings.dirtyHint') }}</p>
  </section>
</template>
