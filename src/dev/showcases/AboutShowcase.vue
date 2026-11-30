<script setup lang="ts">
// DEV showcase (T-212): the About window (UPD-005, REL-004) — the
// window is self-contained since T-212 (D-326 reading 1): it reads its
// own `app_info` on mount, so the showcase opens it bare and the
// gallery shows the DEV mock's canned fact sheet (commands.ts's
// appInfo arm) — the same wire path the real window runs. The update
// block is live since T-211 (the check button, the startup-verdict
// states and the confirm-gated install render over the mock
// commands).
import { useI18n } from 'vue-i18n'
import AboutDialog from '../../components/about/AboutDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<AppDialogs['help.about']['payload'], AppDialogs['help.about']['result']>()
dialog.show({})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.about') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.aboutHint') }}</p>
    <AboutDialog v-if="dialog.open" :dialog="dialog" />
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
</style>
