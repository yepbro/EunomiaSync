<script setup lang="ts">
// The Settings window's "Defaults for new projects" section (T-206,
// DEF-001…005): the mock-up's first set-body section carrying the M3
// SHARED scheme block — SchemeFields.vue (T-161, D-304), the one
// block the project settings and this section both mount; the
// skeleton's inline radios/select/derivation copy was deleted, not
// migrated. The block's whole-object emissions fold back onto the
// §6.5 default group and ride `commit` up; the window saves through
// the settings store (apply-on-change, no Save button — DEF-001; the
// section holds no state of its own: the draft is the window's).
//
// The base file narrows onto the §6.5 closed list at the fold: the
// shared block's contract carries `baseFile` as a string (the
// projects world's shape, D-304), the §6.5 group's `baseName` is the
// typed `BaseFileName` — a member lookup over PROJECT_BASE_FILES,
// throwing on drift (a closed-vocabulary member is nameable,
// SEC-008; a cast would launder a markup lie).
//
// The DEF-005 hint travels with the section (the block's own D-304
// reading 3: the dirty hint is the project dialog's fact; this
// hint is the defaults' — changing the defaults never affects
// existing projects).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import SchemeFields from '../projects/SchemeFields.vue'
import { PROJECT_BASE_FILES, type SchemeFieldsValue } from '../projects/settings-facts'
import type { BaseFileName, Settings } from '../../stores/settings/types'

const props = defineProps<{
  /** The defaults draft (the window's; the block's emissions fold
   * into it there — this component renders and commits, no state). */
  readonly defaults: Settings['default']
}>()

const emit = defineEmits<{
  /** The folded default group — the window's apply-on-change ask
   * (every group carries all six members, the D-304 whole-object
   * contract). */
  commit: [next: Settings['default']]
}>()

const { t } = useI18n()

const titleId = useId()

/**
 * Narrows the shared block's base-file string onto the §6.5 closed
 * list (the block's select offers exactly PROJECT_BASE_FILES — a
 * value outside it is a markup lie, not a runtime condition).
 */
function narrowBaseFile(raw: string): BaseFileName {
  const member = PROJECT_BASE_FILES.find((candidate) => candidate === raw)
  if (member === undefined) {
    throw new Error(`the scheme block emitted an unknown base file: ${raw}`)
  }
  return member
}

/**
 * The shared block's value: a view over the defaults draft; the set
 * folds the emitted object onto the §6.5 group (`baseFile` ↔
 * `baseName` is the one rename) and commits the WHOLE group. One
 * write per control event — the fold lands in the window's draft and
 * rides back down through the prop (the D-304 whole-object contract;
 * a batched consumer folds the whole object, never chains writes).
 */
const schemeValue = computed<SchemeFieldsValue>({
  get: () => ({
    scheme: props.defaults.scheme,
    baseFile: props.defaults.baseName,
    extraLocal: props.defaults.extraLocal,
    extraLocalPos: props.defaults.extraLocalPos,
    extraProject: props.defaults.extraProject,
    extraProjectPos: props.defaults.extraProjectPos,
  }),
  set: (value) => {
    emit('commit', {
      scheme: value.scheme,
      baseName: narrowBaseFile(value.baseFile),
      extraLocal: value.extraLocal,
      extraLocalPos: value.extraLocalPos,
      extraProject: value.extraProject,
      extraProjectPos: value.extraProjectPos,
    })
  },
})
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.defaultsTitle') }}</h3>

    <SchemeFields v-model="schemeValue" />

    <p class="ps-hint">{{ t('settings.defaultsHint') }}</p>
  </section>
</template>
