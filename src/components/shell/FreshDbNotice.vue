<script setup lang="ts">
// The §5.5 fresh-database notice (T-221, D-335): the informational
// strip the healthy shell shows when this launch created the database
// from scratch — the spec tip's "the app starts with an empty DB and
// says so" half, made visible.
//
// The root banner's shape (T-168): pure presentational, no IPC — the
// shell (App.vue) consumes app_info once on mount and feeds the facts
// down. The platform-free flag decides (`db_created_fresh` is the
// backend's launch-time fact; it degrades to false without a running
// database, so the mode screens never carry this notice). It renders
// iff the prop is true.
//
// No dismissal (D-335 reading 4): the spec names none — the notice is
// a launch fact like the root warning, a standing strip for the
// session.
//
// Accessibility (D-335 reading 5): role="status" (polite) — an
// informational hint is not an alert; the banner's role="alert" is
// NFR-023's warning posture, not copied. The decorative glyph carries
// no accessible name (the banner icon's rule, review r1 F8).
//
// Styling: fresh-db-notice.css, imported by src/assets/main.css —
// theme tokens only, so the theme.spec.ts contrast pins (accent on
// surface-2, both themes) cover the notice wherever it renders. No
// authored motion (D-257).
import { useI18n } from 'vue-i18n'

defineProps<{
  /**
   * The launch fact from `app_info` (§5.5 tip): true only when this
   * launch created the database from scratch — the backend degrades
   * it to false in every other world (an existing database, recovery
   * mode), so true alone is render-worthy.
   */
  readonly dbCreatedFresh: boolean
  /**
   * The data-directory root from the same `app_info` read (§5.5): the
   * path the data-folder line interpolates. Empty when the read failed
   * or has not settled — the line stays hidden, the fresh-start
   * sentence does not depend on it.
   */
  readonly dataDir: string
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="dbCreatedFresh" role="status" class="fresh-db-notice">
    <p class="fresh-db-notice-text">
      <span class="fresh-db-notice-icon" aria-hidden="true">ⓘ</span>
      {{ t('shell.freshDb.message') }}
    </p>
    <p v-if="dataDir !== ''" class="fresh-db-notice-path">
      {{ t('shell.freshDb.dataDir', { path: dataDir }) }}
    </p>
    <p class="fresh-db-notice-text">{{ t('shell.freshDb.backups') }}</p>
  </div>
</template>
