<script setup lang="ts">
// DEV showcase (T-157): the manual-add flow (PRJ-001/003/004) running
// for real against the mock backend — the composable is the same one
// App.vue owns, with the same region facts and windows. Every click
// picks a fresh mock path (the mock's dialogPickFolder suffixes the
// store size), so the happy add repeats, and the mock answers the
// archived-restore arm when its pick names an archived row. The
// filesystem arms — repo_root_offered and E_NOT_A_REPO — need a
// filesystem the mock does not model (its documented limits), so they
// stay the spec tests', synthesized at the facade seam. The
// duplicate arm needs a FIXED pick, which the gallery's fresh-path
// clicks never produce — the spec pins it by stubbing the pick.
// No `openSettings` seam: T-160 lands the opener (the running app's
// record, mirrored here).
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../../components/ui/ConfirmDialog.vue'
import RestoreProjectDialog from '../../components/projects/RestoreProjectDialog.vue'
import AppErrorAlert from '../../components/AppErrorAlert.vue'
import { useAddProjectFlow } from '../../components/projects/useAddProjectFlow'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const { start, error, warning, rootOffer, duplicateNotice, restoreOffer } = useAddProjectFlow()
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsAdd') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsAddHint') }}</p>
    <button type="button" class="btn btn-primary" @click="start">
      {{ t('dev.showcase.projectsAddRun') }}
    </button>

    <div v-if="error" class="showcase-region">
      <AppErrorAlert :error="error" context-key="projects.add.context" />
    </div>
    <p v-else-if="warning" role="alert" class="showcase-warning">{{ warning }}</p>

    <ConfirmDialog v-if="rootOffer.open" :dialog="rootOffer" />
    <ConfirmDialog v-if="duplicateNotice.open" :dialog="duplicateNotice" />
    <RestoreProjectDialog v-if="restoreOffer.open" :dialog="restoreOffer" />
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

.showcase-region {
  margin-top: 12px;
}

.showcase-warning {
  margin: 12px 0 0;
  color: var(--warning);
  font-size: 13px;
  font-weight: 600;
}
</style>
