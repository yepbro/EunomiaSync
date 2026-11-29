<script setup lang="ts">
// The settings' sync-settings section (T-160, PRJ-008, PRJ-012): the
// mock-up's section.ps-section inside the General panel — the scheme
// radios, the base-file select and the scheme-conditional blocks.
//
// The values are the dialog's draft through `defineModel` models (the
// dialog owns the draft and the save): the drafted scheme decides
// which block renders, the derived names and the D-21 snippet FOLLOW
// the drafted base file name live (D-20: `<STEM>.local.md` /
// `<STEM>.project.md` — the demo's stemOf as computeds), and each
// position select is disabled while its Include flag is off (PRJ-008).
//
// The Copy buttons are this card's behavior (PRJ-008): scheme B copies
// the D-19 marker pair (each marker on its own line — ./settings-facts
// markerBlock), scheme C copies the composed snippet line; both report
// "Copied" / "Copy failed" for 1.5 s through the shared useCopy
// extraction (the M5 landing — the settings' own PRJ-008 number; the
// extraction's parameter keeps AppErrorAlert's 2.5 s separate). The
// outcome is announced by a visually hidden role="status" region and
// is never color-only; the buttons sit outside any live region, so
// the announcement cannot nest.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CatalogKey } from '../../i18n'
import type { ExtraFilePosition, ProjectScheme } from '../../stores/projects/types'
import { useCopyFeedback } from '../ui/useCopy'
import { markerBlock } from './settings-facts'

const props = defineProps<{
  /** The base-file options (the §6.9 closed list, D-03). */
  readonly baseFiles: readonly string[]
}>()

const scheme = defineModel<ProjectScheme>('scheme', { required: true })
const baseFile = defineModel<string>('baseFile', { required: true })
const extraLocal = defineModel<boolean>('extraLocal', { required: true })
const extraLocalPos = defineModel<ExtraFilePosition>('extraLocalPos', { required: true })
const extraProject = defineModel<boolean>('extraProject', { required: true })
const extraProjectPos = defineModel<ExtraFilePosition>('extraProjectPos', { required: true })

const { t } = useI18n()

const baseFileFieldId = useId()

/** The closed scheme vocabulary, in the mock-up's radio order. */
const schemes: readonly ProjectScheme[] = ['A', 'B', 'C']

/** Each scheme radio's wording key (the letter itself is the option's
 * value — data, rendered as the <strong> lead). */
const schemeTextKey = {
  A: 'projects.settings.schemeA',
  B: 'projects.settings.schemeB',
  C: 'projects.settings.schemeC',
} satisfies Record<ProjectScheme, CatalogKey>

/** The base file's stem: the derived names and the snippet follow it
 * (D-20; the demo's stemOf, app.js ~2982 — a display derivation). */
const stem = computed(() => baseFile.value.replace(/\.md$/, ''))

const localName = computed(() => `${stem.value}.local.md`)
const projectFileName = computed(() => `${stem.value}.project.md`)

/** The D-21 snippet line (scheme C's copyable fact). */
const snippet = computed(() => t('projects.settings.snippet', { file: projectFileName.value }))

/** The scheme-conditional block the drafted scheme renders. */
const isA = computed(() => scheme.value === 'A')
const isB = computed(() => scheme.value === 'B')
const isC = computed(() => scheme.value === 'C')

// The two copy buttons (PRJ-008's 1.5 s each; independent states —
// one button's feedback never touches the other's).
const { state: markerState, copy: copyMarkerBlock } = useCopyFeedback(1500)
const { state: snippetState, copy: copySnippet } = useCopyFeedback(1500)
</script>

<template>
  <section class="ps-section">
    <h3 class="ps-section-title">{{ t('projects.settings.syncSettingsTitle') }}</h3>

    <fieldset class="ps-field ps-scheme-set">
      <legend class="field-label">{{ t('projects.settings.schemeLabel') }}</legend>
      <div class="ps-schemes">
        <label v-for="s in schemes" :key="s" class="ps-scheme">
          <input v-model="scheme" type="radio" name="ps-scheme" :value="s" />
          <!-- Scheme C's label carries the reference's <code> around
               the STEM placeholder (index.html 3004) — the only code
               element in the three labels, so it composes through
               i18n-t's named slots; A and B are plain text. -->
          <i18n-t v-if="s === 'C'" :keypath="schemeTextKey[s]" tag="span" scope="global">
            <template #letter
              ><strong>{{ s }}</strong></template
            >
            <template #stem
              ><code>{{ t('projects.settings.schemeCToken') }}</code></template
            >
          </i18n-t>
          <span v-else>
            <strong>{{ s }}</strong>
            {{ t(schemeTextKey[s]) }}
          </span>
        </label>
      </div>
    </fieldset>

    <div class="ps-field">
      <label class="field-label" :for="baseFileFieldId">
        {{ t('projects.settings.baseFileLabel') }}
      </label>
      <select :id="baseFileFieldId" v-model="baseFile" class="ps-input ps-select">
        <option v-for="file in props.baseFiles" :key="file" :value="file">
          {{ file }}
        </option>
      </select>
    </div>

    <!-- Scheme A: extra files -->
    <div v-if="isA" class="ps-field">
      <span class="field-label">{{ t('projects.settings.extraFilesLabel') }}</span>
      <div class="ps-extra-row">
        <label class="ps-check-row">
          <input v-model="extraLocal" type="checkbox" />
          {{ t('projects.settings.includeExtra') }} <code>{{ localName }}</code>
        </label>
        <select
          v-model="extraLocalPos"
          class="ps-input ps-select ps-pos-select"
          :disabled="!extraLocal"
          :aria-label="t('projects.settings.posLocalLabel')"
        >
          <option value="start">{{ t('projects.settings.posStart') }}</option>
          <option value="end">{{ t('projects.settings.posEnd') }}</option>
        </select>
      </div>
      <div class="ps-extra-row">
        <label class="ps-check-row">
          <input v-model="extraProject" type="checkbox" />
          {{ t('projects.settings.includeExtra') }} <code>{{ projectFileName }}</code>
        </label>
        <select
          v-model="extraProjectPos"
          class="ps-input ps-select ps-pos-select"
          :disabled="!extraProject"
          :aria-label="t('projects.settings.posProjectLabel')"
        >
          <option value="start">{{ t('projects.settings.posStart') }}</option>
          <option value="end">{{ t('projects.settings.posEnd') }}</option>
        </select>
      </div>
      <i18n-t keypath="projects.settings.extraHint" tag="p" class="ps-hint" scope="global">
        <template #local
          ><code>{{ localName }}</code></template
        >
        <template #gitignore
          ><code>{{ t('projects.settings.gitignoreName') }}</code></template
        >
      </i18n-t>
    </div>

    <!-- Scheme B: the marker pair hint + the copyable block -->
    <div v-else-if="isB" class="ps-field">
      <p class="ps-hint">{{ t('projects.settings.schemeBHint') }}</p>
      <button type="button" class="btn btn-ghost" @click="copyMarkerBlock(markerBlock())">
        {{
          markerState === 'copied'
            ? t('projects.settings.copied')
            : markerState === 'failed'
              ? t('projects.settings.copyFailed')
              : t('projects.settings.copyMarkers')
        }}
      </button>
      <span role="status" class="visually-hidden">
        {{
          markerState === 'copied'
            ? t('projects.settings.copiedAnnouncement')
            : markerState === 'failed'
              ? t('projects.settings.copyFailedAnnouncement')
              : ''
        }}
      </span>
    </div>

    <!-- Scheme C: the ready snippet -->
    <div v-else-if="isC" class="ps-field">
      <p class="ps-hint">{{ t('projects.settings.schemeCHint') }}</p>
      <code class="ps-snippet">{{ snippet }}</code>
      <button type="button" class="btn btn-ghost" @click="copySnippet(snippet)">
        {{
          snippetState === 'copied'
            ? t('projects.settings.copied')
            : snippetState === 'failed'
              ? t('projects.settings.copyFailed')
              : t('projects.settings.copy')
        }}
      </button>
      <span role="status" class="visually-hidden">
        {{
          snippetState === 'copied'
            ? t('projects.settings.copiedAnnouncement')
            : snippetState === 'failed'
              ? t('projects.settings.copyFailedAnnouncement')
              : ''
        }}
      </span>
    </div>

    <p class="ps-hint">{{ t('projects.settings.dirtyHint') }}</p>
  </section>
</template>
