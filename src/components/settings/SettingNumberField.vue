<script setup lang="ts">
// The Settings window's shared number field (T-207, DEF-001…004; the
// 2026-11-26 architecture review's M4 ruling): ONE component for the
// window's §6.5 number edits — label, range, hint and the stored
// value's v-model.
//
// THE LOCAL DRAFT (M4): the field holds the typed text LOCALLY and
// validates it against the range on every input. An invalid draft —
// empty, non-integer, outside the range ("ноль запрещён" is the
// backup range's own sentence, BKP-005) — shows THIS field's error
// and emits NOTHING: the draft never leaves the component, so it
// cannot reach the store (DEF-001's "the previous value stays until
// it is fixed" is the stored value's arm of the same sentence). A
// valid integer clears the error and applies through the model —
// apply-on-change, no Save button. The error state is PER-FIELD: each
// instance keeps its own, so one invalid field never dims another.
//
// Enter in the input is preventDefaulted (the bare `.prevent`
// modifier): the window's form(method="dialog") implicit submitter
// is Close, and Enter in ANY text-entry field — number inputs
// included — would submit and close the window (the demo's setForm
// keydown prevents Enter on every non-radio/checkbox input,
// docs/prototype/app.js; the HelpDialog round-1 P2-1 record is the
// repo precedent). Enter applies nothing here — the value has
// already applied on input.
//
// The error wording composes from ONE catalog key over the visible
// label and the range ends (the demo composes the same sentence at
// runtime — docs/prototype/app.js wireSetNumber; DEF-001 pins "an
// inline error", not a sentence). The typed draft initializes ONCE
// from the prop and is not watched back: every opening is a fresh
// mount (the demo's loadSettingsUI re-sync IS this initialization —
// reopening shows the canonical values and drops any invalid text),
// and the only mid-opening model changes are this window's own saves
// and refusals, where the user's typed value must stay visible (the
// control shows the intent, the D-317 posture).
//
// The range is the caller's §6.5 fact — the `settingNumberRanges`
// table, the one range source (D-284): the field renders it as
// min/max/step and validates against it; the wire re-validates on
// write (the backend's `SettingValue::from_json`) and the frontend
// does not duplicate the write-path checks (the store's posture).
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SettingNumberRange } from '../../stores/settings/types'

const props = defineProps<{
  /** The visible field label (translated by the section). */
  readonly label: string
  /** The §6.5 closed range (the input's min/max and the error's ends). */
  readonly range: SettingNumberRange
  /** The hint line under the input (translated by the section). */
  readonly hint: string
}>()

/** The stored value (the section's draft); only valid input applies. */
const model = defineModel<number>({ required: true })

const { t } = useI18n()

const inputId = useId()
const hintId = useId()
const errorId = useId()

/** The typed text — local until it validates (M4: the draft is the
 * field's own). Bound as the raw STRING (v-model's number coercion
 * would lose the invalid drafts the error state must show). */
const draft = ref(String(model.value))

/** THIS field's range-error state (per-field independent). */
const invalid = ref(false)

/** The composed error sentence: one key, the visible label and the
 * range ends (the demo's runtime composition). */
const errorMessage = computed(() =>
  t('settings.error.numberRange', {
    label: props.label,
    min: props.range.min,
    max: props.range.max,
  }),
)

/**
 * The input event: track the typed text, then validate it against the
 * §6.5 range. An invalid draft marks this field's error and emits
 * nothing; a valid integer clears the error and applies when it
 * differs from the stored value (an equal draft is no application —
 * the store's diff has no honest answer for a no-op).
 */
function onInput(event: Event): void {
  // The handler is bound on the field's own input — the target IS
  // that element (the EditorFields @input shape).
  draft.value = (event.target as HTMLInputElement).value
  const raw = draft.value.trim()
  const parsed = Number(raw)
  if (
    raw === '' ||
    !Number.isInteger(parsed) ||
    parsed < props.range.min ||
    parsed > props.range.max
  ) {
    invalid.value = true
    return
  }
  invalid.value = false
  // An equal integer is no application: the model's useModel setter
  // swallows the emission when the value equals the stored one (the
  // framework's no-change guarantee), and the window's convergence
  // skip is the second guard. Assigned unconditionally — a guard
  // here would be dead code.
  model.value = parsed
}
</script>

<template>
  <div class="ps-field">
    <label class="field-label" :for="inputId">{{ props.label }}</label>
    <input
      :id="inputId"
      class="ps-input set-number"
      type="number"
      :value="draft"
      :min="props.range.min"
      :max="props.range.max"
      step="1"
      :aria-invalid="invalid"
      :aria-describedby="`${hintId} ${errorId}`"
      @input="onInput"
      @keydown.enter.prevent
    />
    <p :id="hintId" class="ps-hint">{{ props.hint }}</p>
    <p :id="errorId" class="ps-error" :hidden="!invalid">
      {{ errorMessage }}
    </p>
  </div>
</template>
