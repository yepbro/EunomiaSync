<script setup lang="ts">
// DEV showcase (T-366 skeleton, T-160 payload): the project settings
// window (PRJ-008…012, 021) on the seed project of a given scheme, so
// every scheme-conditional block is visible from the gallery: A the
// extra files with their disabled-while-off position selects, B the
// marker hint with its live copy button, C the ready snippet. The
// Backups tab reads its own page through the mock's `backups_list`
// since T-164 (D-308): the payload's demo marker id has no mock row,
// so the tab answers the mock's typed unknown-id refusal in its
// panel — the refusal arm is part of the UI this gallery shows (the
// parity posture this showcase has carried since T-160's Save). The
// payload's `backups` field is the recorded forced seam (D-308
// reading 8): the window no longer reads it; the contract and the
// frozen opener keep it until the App.vue owner drops it.
//
// The payload is built through the T-160 settings view-model: the
// seed's demo hex colors map onto the DB-040 members by INDEX
// (projectPalette's order IS PROJECT_COLORS' order — the palette
// ruling, D-258), throwing on seed drift; the id is a demo marker —
// no mock row exists behind a seed project, so the gallery's Save
// answers the mock's typed unknown-id refusal in the window's error
// region (the dev-gallery parity posture: the refusal arm is part of
// the UI this gallery shows). The base-file options are the
// production closed list (./settings-facts PROJECT_BASE_FILES — a
// fixed vocabulary imported where needed, not payload data).
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ProjectSettingsDialog from '../../components/projects/ProjectSettingsDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { PROJECT_COLORS, type ProjectColor } from '../../lib/project-colors'
import type { ProjectSettingsFacts } from '../../components/projects/settings-facts'
import { projectPalette, projects } from '../seed'
import type { Project, ProjectScheme } from '../seed'

const props = defineProps<{
  /** Which seed project to open: the first with this scheme. */
  readonly scheme: ProjectScheme
}>()

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

/**
 * The seed's demo hex → the DB-040 member, by index: the demo
 * palette's tuple order IS the member order (D-258), so the mapping
 * is positional. A hex outside the demo palette is seed drift — loud.
 */
function colorMember(hex: string): ProjectColor {
  const index = projectPalette.findIndex(([demoHex]) => demoHex === hex)
  const member = index >= 0 ? PROJECT_COLORS[index] : undefined
  if (member === undefined) throw new Error(`seed drift: ${hex} is not a demo palette color`)
  return member
}

/** The seed row's settings facts (see the module header's id note). */
function factsOf(project: Project): ProjectSettingsFacts {
  return {
    id: `demo-${project.name}`,
    name: project.name,
    label: project.label,
    color: colorMember(project.color),
    description: project.description,
    path: project.path,
    origin: project.origin,
    scheme: project.scheme,
    baseFile: project.baseFile,
    extraLocal: project.extraLocal,
    extraLocalPos: project.extraLocalPos,
    extraProject: project.extraProject,
    extraProjectPos: project.extraProjectPos,
    syncedAt: project.syncedAt,
  }
}

const project = computed(() => {
  const found = projects.find((p) => p.scheme === props.scheme)
  return found ?? projects[0]
})

const dialog = useDialog<
  AppDialogs['projects.settings']['payload'],
  AppDialogs['projects.settings']['result']
>()
dialog.show({
  project: factsOf(project.value),
  // The contract's legacy field (D-308 reading 8): the window no
  // longer reads it; both callers pass the empty array until the
  // App.vue owner drops the field.
  backups: [],
})
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">
      {{ t('dev.showcase.projectsSettings', { scheme: props.scheme }) }}
    </h2>
    <p class="showcase-hint">
      {{ t('dev.showcase.projectsSettingsHint', { name: project.name }) }}
    </p>
    <ProjectSettingsDialog v-if="dialog.open" :dialog="dialog" />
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
