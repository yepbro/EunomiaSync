<script setup lang="ts">
// DEV showcase (T-410): the REAL NFR-023 root-warning banner over the
// two arms of the launch fact — a forced-true instance beside a false
// one. The mock's app_info serves a fixed running_as_root: false
// (D-266 reading 3: the frozen-false arm), so the gallery is the only
// place the banner is visible without a real sudo launch; the false
// arm stages the ordinary world — nothing renders, the v-if is the
// contract. The banner's copy comes from the component itself (the
// existing shell.rootWarning.message key — no banner text here); in
// the real app the shell (App.vue) feeds the app_info fact and the
// platform gate is the backend's (D-266 reading 1). Both arms are
// pinned by the component battery (RootWarningBanner.spec.ts) — this
// screen adds no test (the neighbors' practice: no showcase specs;
// D-362 reading 3). A real root launch is the manual smoke's item
// (manual-smoke §11, T-409).
import { useI18n } from 'vue-i18n'
import RootWarningBanner from '../../components/shell/RootWarningBanner.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.rootWarning') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.rootWarningHint') }}</p>
    <div class="root-warning-showcase-arm">
      <p class="root-warning-showcase-caption">
        {{ t('dev.showcase.rootWarningArmTrue') }}
      </p>
      <div class="root-warning-showcase-stage">
        <RootWarningBanner :running-as-root="true" />
      </div>
    </div>
    <div class="root-warning-showcase-arm">
      <p class="root-warning-showcase-caption">
        {{ t('dev.showcase.rootWarningArmFalse') }}
      </p>
      <div class="root-warning-showcase-stage">
        <RootWarningBanner :running-as-root="false" />
      </div>
    </div>
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). The
   stages frame both arms with the page background so the banner's
   surface-2 fill reads as the standing row it is in the shell — the
   false stage stays empty on purpose: the absence IS the arm
   (D-362 reading 2). */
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

.root-warning-showcase-arm {
  margin: 0 0 16px;
}

.root-warning-showcase-caption {
  color: var(--ink-muted);
  font-size: 11px;
  margin: 0 0 4px;
}

.root-warning-showcase-stage {
  /* The min-height keeps the false arm's empty stage reading as an
     empty row — a bare zero-height frame is a stray hairline, not a
     framed absence (review r1 P3-1). */
  border: 1px solid var(--border);
  min-height: 2.5rem;
}
</style>
