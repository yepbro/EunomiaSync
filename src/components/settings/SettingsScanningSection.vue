<script setup lang="ts">
// The Settings window's "Scanning" section (T-207, DEF-001…004, D-04,
// D-05): the depth number LIVE through the shared M4 field
// (SettingNumberField.vue) and the excluded folder names as an
// EDITABLE chip list — DEF-001's own sentence: "add with the button or
// Enter, remove with the chip's cross; empty values, duplicates, and
// values longer than 256 characters are rejected".
//
// THE FOLD TARGET: the section renders and commits whole scan groups,
// no state beyond the add row's typed text — every edit emits the next
// `{maxDepth, excludeNames}` pair and the window's scanDraft folds it.
// A fold composes from THIS SECTION'S PROP (the draft), never from the
// store's map: a concurrent in-flight save may still be changing
// sibling members, and a stale-map fold would revert them (the D-304
// async-twin hazard — the round-1 review reproduced the revert for the
// defaults world; the scan group is the same shape).
//
// THE ADD VALIDATION is the demo verbatim (docs/prototype/app.js
// addExclusion): trimmed, non-empty (whitespace-only rejected),
// exact-match duplicates rejected; the error clears as soon as the
// input changes; a successful add clears the input, drops the error
// and refocuses the input. Enter in the input adds AND is
// preventDefaulted — the form's implicit submitter is Close, and the
// Enter-add must not close the dialog (the demo's setForm keydown).
// Removal is the demo's splice-by-index (the row IS its list
// position; the add rejects duplicates, so the rows are stable).
import { computed, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import SettingNumberField from './SettingNumberField.vue'
import type { SettingNumberRange, Settings } from '../../stores/settings/types'

const props = defineProps<{
  /** The drafted scan group (the window's scanDraft — the fold
   * target): every edit emits the whole next group. */
  readonly scan: Settings['scan']
  /** The §6.5 depth range (1–20, D-04). */
  readonly range: SettingNumberRange
}>()

const emit = defineEmits<{
  /** The applied scan group — the window's apply-on-change ask. */
  commit: [next: Settings['scan']]
}>()

const { t } = useI18n()

const exclLabelId = useId()
const exclInputId = useId()
const exclErrorId = useId()
const titleId = useId()

const addInput = useTemplateRef<HTMLInputElement>('addInput')

/** The typed add-row text (this section's only local state). */
const addName = ref('')

/** The add row's own error, as the discriminated kind its message
 * composes from (empty, or a duplicate carrying the name). */
const addError = ref<{ kind: 'empty' } | { kind: 'duplicate'; name: string } | null>(null)

/** The shared field's model over the drafted depth; the set commits
 * the WHOLE group (the names ride from the draft). */
const depthModel = computed<number>({
  get: () => props.scan.maxDepth,
  set: (maxDepth) => emit('commit', { ...props.scan, maxDepth }),
})

/** The add row's message (the demo's two sentences, catalog-keyed). */
const addErrorMessage = computed(() => {
  const error = addError.value
  if (error === null) return ''
  return error.kind === 'empty'
    ? t('settings.error.exclusionEmpty')
    : t('settings.error.exclusionDuplicate', { name: error.name })
})

/**
 * Adds the typed name: trimmed, non-empty, not a duplicate (the demo's
 * checks); the commit folds the extended list up. Success clears the
 * row, drops the error and refocuses the input (the demo verbatim).
 */
function addExclusion(): void {
  const name = addName.value.trim()
  if (name === '') {
    addError.value = { kind: 'empty' }
    return
  }
  if (props.scan.excludeNames.includes(name)) {
    addError.value = { kind: 'duplicate', name }
    return
  }
  emit('commit', { ...props.scan, excludeNames: [...props.scan.excludeNames, name] })
  addName.value = ''
  addError.value = null
  addInput.value?.focus()
}

/** Removes one row (the demo's splice-by-index). */
function removeExclusion(index: number): void {
  emit('commit', {
    ...props.scan,
    excludeNames: props.scan.excludeNames.filter((_, at) => at !== index),
  })
}
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.scanningTitle') }}</h3>

    <SettingNumberField
      v-model="depthModel"
      :label="t('settings.scanDepthLabel')"
      :range="props.range"
      :hint="t('settings.scanDepthHint')"
    />

    <div class="ps-field">
      <span :id="exclLabelId" class="field-label">{{ t('settings.exclusionsLabel') }}</span>
      <div class="set-excl-list" role="group" :aria-labelledby="exclLabelId">
        <div v-for="(name, index) in props.scan.excludeNames" :key="index" class="set-excl-row">
          <span class="chip">{{ name }}</span>
          <button
            type="button"
            class="cell-icon cell-icon--delete set-excl-remove"
            :title="t('settings.exclusionRemoveTitle', { name })"
            :aria-label="t('settings.exclusionRemoveAria', { name })"
            @click="removeExclusion(index)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
              />
            </svg>
          </button>
        </div>
      </div>
      <div class="set-excl-add">
        <label class="visually-hidden" :for="exclInputId">
          {{ t('settings.exclusionsInputLabel') }}
        </label>
        <input
          :id="exclInputId"
          ref="addInput"
          v-model="addName"
          class="ps-input"
          type="text"
          autocomplete="off"
          maxlength="100"
          :placeholder="t('settings.exclusionsPlaceholder')"
          :aria-invalid="addError !== null"
          :aria-describedby="exclErrorId"
          @input="addError = null"
          @keydown.enter.prevent="addExclusion"
        />
        <button type="button" class="btn btn-ghost" @click="addExclusion">
          {{ t('settings.exclusionsAdd') }}
        </button>
      </div>
      <p :id="exclErrorId" class="ps-error" :hidden="addError === null">
        {{ addErrorMessage }}
      </p>
      <p class="ps-hint">{{ t('settings.exclusionsHint') }}</p>
    </div>
  </section>
</template>
