<script setup lang="ts">
// The instruction editor's variant-text field (T-189, LIB-009…016,
// DB-006, §6.9): the mock-up's #ie-panel-edit field block
// (docs/prototype/index.html 2677–2689) — the multi-line monospace
// textarea (the .edit-text primitive, form.css), the live character
// counter line (.ie-meta), the over-limit warning, and the inert
// reserved-marker error slot (DB-016's, a later card's feature, kept
// from the mock-up markup).
//
// The counter counts CODE POINTS (countCodePoints — the validator's
// unit, variant-text.ts), never String.prototype.length's UTF-16
// units, and formats through the locale (the spec's `0 / 262,144`
// literal). The warning fires when the count is strictly over
// DB-006's 262,144 — 262,144 itself is legal ("up to") — and marks
// the field the LIB-002 "validation is inline and live" way: the
// textarea turns aria-invalid and the warning shows. The announcement
// follows the house T-152 split: ONE persistent visually-hidden live
// region (in the accessibility tree at rest, so its message lands
// when it appears — a region inserted with its message is not a
// reliable announcement, the D-259 lesson) carries the STATIC message
// — interpolating the live count would re-announce on every keystroke
// past the limit, while the counter beside it carries the number —
// and the visible .ps-error copy is the sighted text with no live
// role of its own; being `hidden` at rest it contributes no flex gap
// to .ie-panel, so the rest layout stays the mock-up's.
//
// No maxlength: the mock-up's maxlength="262144" caps UTF-16 units —
// a browser cap stricter than DB-006's code-point limit, never
// looser (a UTF-16 count is never below the code-point count), but
// strict in a harmful direction: it silently truncates a legal
// astral-heavy text past 131,072 code points and can never let typed
// text exceed the limit, leaving the live warning unreachable — so
// the spec-true field drops it and lets the live warning and the
// save-time validator (E_VALIDATION, §8) carry the rule; the reading
// is the D-entry's.
//
// The typed text stays a LOCAL draft re-synced from the prop: the
// watch fires when the PROP VALUE changes (the dialog re-renders the
// field on selection), no input events leave this component — the
// dialog's draft and unsaved-changes wiring is its own behavior
// card's (T-365's note stands). Two variants sharing the exact same
// stored text swap without firing the watch, so a draft typed in one
// stays — the selection identity that would re-key the draft is the
// dialog-wiring card's input (the D-entry's recorded follow-up).
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { VARIANT_TEXT_LIMIT, countCodePoints } from './variant-text'

const props = defineProps<{
  /** The text field's value (the dialog's selected variant's text). */
  readonly text: string
  /** The text field's placeholder (mode-dependent in the dialog). */
  readonly placeholder: string
}>()

const { t, n } = useI18n()

const charCountId = useId()
const overLimitId = useId()
const markerErrorId = useId()

/** The field's live value: what the counter and the warning read. */
const draft = ref(props.text)
watch(
  () => props.text,
  (value) => {
    draft.value = value
  },
)

function onInput(event: Event) {
  draft.value = (event.target as HTMLTextAreaElement).value
}

/** The live code-point count (the validator's unit). */
const count = computed(() => countCodePoints(draft.value))

/** Strictly over the limit — 262,144 itself is legal (§6.9 "up
 * to"; the validator errors only above it). */
const overLimit = computed(() => count.value > VARIANT_TEXT_LIMIT)

const charCount = computed(() => t('library.editor.charCount', { count: n(count.value) }))
const describedBy = computed(() => `${charCountId} ${overLimitId} ${markerErrorId}`)
</script>

<template>
  <textarea
    class="edit-text"
    rows="8"
    :aria-label="t('library.editor.textLabel')"
    :aria-describedby="describedBy"
    :aria-invalid="overLimit || undefined"
    :placeholder="placeholder"
    :value="draft"
    @input="onInput"
  ></textarea>
  <p :id="overLimitId" class="ps-error" :hidden="!overLimit">
    {{ overLimit ? t('library.editor.overLimit') : '' }}
  </p>
  <p class="visually-hidden" aria-live="polite">
    {{ overLimit ? t('library.editor.overLimit') : '' }}
  </p>
  <p :id="markerErrorId" class="ps-error" hidden></p>
  <p class="ie-meta">
    <span :id="charCountId">{{ charCount }}</span>
  </p>
</template>
