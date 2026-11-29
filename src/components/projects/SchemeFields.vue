<script setup lang="ts">
// The scheme block (T-161, PRJ-012, §7.5; the 2026-11-26 architecture
// review's M3 ruling): the scheme radios, the base-file select and the
// scheme-conditional blocks as ONE component with ONE v-model OBJECT —
// the shared contract the project settings and the defaults section
// (T-206, future) both mount. The rendered output is T-160's block,
// byte-for-byte; this file formalizes it (D-304 readings 1–4).
//
// THE OBJECT CONTRACT: the model is the whole
// `SchemeFieldsValue` — every control writes a NEW object through
// `set()` (never a prop mutation: the emitted object is correct for a
// reactive draft, a plain object, or any other parent state), and the
// per-field computeds keep the bindings reading exactly as before.
//
// The drafted scheme decides which block renders; the extra-file
// fields exist ONLY for scheme A (the card's acceptance literal) —
// the builder ignores the options under schemes B and C (ALG-030's
// "(A only)"; the stored columns are NOT NULL regardless — D-204
// point 3). The derived names and the D-21 snippet FOLLOW the drafted
// base file live through ./settings-facts extraFileNames (D-20 — the
// pure derivation, unit-tested there), and each position select is
// disabled while its Include flag is off (PRJ-008).
//
// The Copy buttons: scheme B copies the D-19 marker pair (each marker
// on its own line — ./settings-facts markerBlock), scheme C copies the
// composed snippet line; both report "Copied" / "Copy failed" for
// 1.5 s through the shared useCopy extraction (the M5 landing — the
// settings' own PRJ-008 number; the extraction's parameter keeps
// AppErrorAlert's 2.5 s separate). The outcome is announced by a
// visually hidden role="status" region and is never color-only; the
// buttons sit outside any live region, so the announcement cannot
// nest.
//
// NOT here: the DB-023 dirty hint — the project-settings dialog's own
// fact ("Project settings show a hint"; the defaults section never
// dirties anything, PRJ-012/DEF-005). It stays with the consuming
// panel (D-304 reading 3).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CatalogKey } from '../../i18n'
import {
  PROJECT_BASE_FILES,
  extraFileNames,
  markerBlock,
  type SchemeFieldsValue,
} from './settings-facts'
import { useCopyFeedback } from '../ui/useCopy'

const model = defineModel<SchemeFieldsValue>({ required: true })

const { t } = useI18n()

const baseFileFieldId = useId()

/**
 * The radio group's name is PER-INSTANCE (the round-1 review's P3-1):
 * native radios group by name across the whole document, and the block
 * is built to be mounted twice (project settings + the defaults
 * section, T-206) — two live instances sharing the constant would
 * merge into one group (checking A in one unchecks the other).
 */
const schemeGroupName = `ps-scheme-${useId()}`

/** The closed scheme vocabulary, in the mock-up's radio order. */
const schemes: readonly SchemeFieldsValue['scheme'][] = ['A', 'B', 'C']

/** Each scheme radio's wording key (the letter itself is the option's
 * value — data, rendered as the <strong> lead). */
const schemeTextKey = {
  A: 'projects.settings.schemeA',
  B: 'projects.settings.schemeB',
  C: 'projects.settings.schemeC',
} satisfies Record<SchemeFieldsValue['scheme'], CatalogKey>

/**
 * Writes a changed member back as a WHOLE new object — the emitted
 * value always carries all six members, whatever the parent's state
 * shape (D-304 reading 1). ONE write per control event: the model's
 * local copy refreshes only when the parent re-renders (defineModel
 * emits without updating it when a v-model listener is present), so
 * two writes in ONE synchronous tick would spread the pre-first value
 * and drop the first change — batch at the parent instead (a
 * reset-style consumer folds the whole object, it does not chain two
 * writes).
 */
function set(patch: Partial<SchemeFieldsValue>): void {
  model.value = { ...model.value, ...patch }
}

/** Per-field views over the model object: the get reads the member,
 * the set emits the patched object. */
const scheme = computed({
  get: () => model.value.scheme,
  set: (value: SchemeFieldsValue['scheme']) => set({ scheme: value }),
})
const baseFile = computed({
  get: () => model.value.baseFile,
  set: (value: string) => set({ baseFile: value }),
})
const extraLocal = computed({
  get: () => model.value.extraLocal,
  set: (value: boolean) => set({ extraLocal: value }),
})
const extraLocalPos = computed({
  get: () => model.value.extraLocalPos,
  set: (value: SchemeFieldsValue['extraLocalPos']) => set({ extraLocalPos: value }),
})
const extraProject = computed({
  get: () => model.value.extraProject,
  set: (value: boolean) => set({ extraProject: value }),
})
const extraProjectPos = computed({
  get: () => model.value.extraProjectPos,
  set: (value: SchemeFieldsValue['extraProjectPos']) => set({ extraProjectPos: value }),
})

/** The base file's derived extra names (D-20, the pure function). */
const names = computed(() => extraFileNames(model.value.baseFile))
const localName = computed(() => names.value.local)
const projectFileName = computed(() => names.value.project)

/** The D-21 snippet line (scheme C's copyable fact). */
const snippet = computed(() => t('projects.settings.snippet', { file: projectFileName.value }))

/** The scheme-conditional block the drafted scheme renders. */
const isA = computed(() => model.value.scheme === 'A')
const isB = computed(() => model.value.scheme === 'B')
const isC = computed(() => model.value.scheme === 'C')

// The two copy buttons (PRJ-008's 1.5 s each; independent states —
// one button's feedback never touches the other's).
const { state: markerState, copy: copyMarkerBlock } = useCopyFeedback(1500)
const { state: snippetState, copy: copySnippet } = useCopyFeedback(1500)
</script>

<template>
  <fieldset class="ps-field ps-scheme-set">
    <legend class="field-label">{{ t('projects.settings.schemeLabel') }}</legend>
    <div class="ps-schemes">
      <label v-for="s in schemes" :key="s" class="ps-scheme">
        <input v-model="scheme" type="radio" :name="schemeGroupName" :value="s" />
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
      <option v-for="file in PROJECT_BASE_FILES" :key="file" :value="file">
        {{ file }}
      </option>
    </select>
  </div>

  <!-- Scheme A: extra files — the block exists ONLY here (the card's
       acceptance literal; the builder ignores the options under B/C). -->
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
</template>
