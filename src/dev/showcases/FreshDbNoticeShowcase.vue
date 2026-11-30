<script setup lang="ts">
// DEV showcase (T-221): the REAL fresh-database notice over a
// forced-true fixture — the flag is never true in the DEV mock world
// (the frozen-false arm, the D-335 posture), so the gallery is the
// only place the strip is visible without a real fresh launch. The
// shell passes the launch facts in the real app; the fixture's path is
// the mock's data_dir shape.
import { useI18n } from 'vue-i18n'
import FreshDbNotice from '../../components/shell/FreshDbNotice.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.freshDbNotice') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.freshDbNoticeHint') }}</p>
    <div class="fresh-db-showcase-stage">
      <FreshDbNotice :db-created-fresh="true" data-dir="/home/dev/.local/share/eunomiasync" />
    </div>
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). The
   stage frames the strip with the page background so its surface-2
   fill and border read as the standing row it is in the shell. */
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

.fresh-db-showcase-stage {
  border: 1px solid var(--border);
}
</style>
