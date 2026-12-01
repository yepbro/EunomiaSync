<script setup lang="ts">
// DEV showcase (T-366; live over the mock IPC since T-359): the file
// preview dialog (MAIN-033) on the mock backend's fixture state —
// the payload names the project's id and the window reads its own
// `project_build_preview`, rendering the answer through
// `markdown_preview`/MarkdownPreview (SEC-005, the M2 pipeline
// ruling). The static seed sample (the ALG-020/022 typed blocks)
// retired with T-359 — the demo rendering it documented is not
// followed (D-203 (5)).
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import FilePreviewDialog from '../../components/projects/FilePreviewDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { useProjectsStore } from '../../stores/projects/store'

// The gallery binds the dialog controller on every mounted screen;
// these roots are not dialogs and declare no such prop, so drop the
// attribute fallthrough (otherwise the binding lands as a stray
// dialog="…" attr).
defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const projects = useProjectsStore()

const dialog = useDialog<
  AppDialogs['projects.preview']['payload'],
  AppDialogs['projects.preview']['result']
>()

onMounted(async () => {
  await projects.load()
  const id = projects.columns[0]?.id
  if (id === undefined) {
    throw new Error('showcase fixture drift: the world holds no project')
  }
  dialog.show({ projectId: id })
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.projectsPreview') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.projectsPreviewHint') }}</p>
    <FilePreviewDialog v-if="dialog.open" :dialog="dialog" />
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
