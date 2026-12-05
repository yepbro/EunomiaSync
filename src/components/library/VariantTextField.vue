<script setup lang="ts">
// The instruction editor's variant-text field (T-189, LIB-009…016,
// DB-006, §6.9): the mock-up's #ie-panel-edit field block
// (docs/prototype/index.html 2677–2689) — the multi-line monospace
// textarea (the .edit-text primitive, form.css), the live character
// counter line (.ie-meta), the over-limit warning, and the field
// error slot (the reserved-marker paragraph of the mock-up markup —
// the general field-error slot since T-192: a live NUL/reserved
// verdict or the mapped save refusal renders in it, D-296 reading 3).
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
// The field is CONTROLLED (T-193; the D-262 reading-5 follow-up —
// this is the dialog-wiring card): the value is a `defineModel`, the
// dialog owns the draft keyed to the selection, so the child-local
// draft and its recorded equal-text swap limitation (two variants
// sharing the exact same stored text swapping without re-keying it)
// are gone by construction — there is no child state left to go
// stale.
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { VARIANT_TEXT_LIMIT, countCodePoints } from './variant-text'
import type { FieldMessage } from './useInstructionDraft'

/** The field's live value — the dialog's draft (the fetched stored
 * text, then the typed text). */
const text = defineModel<string>('text', { required: true })

/** The text field's placeholder (mode-dependent in the dialog). */
const props = defineProps<{
  readonly placeholder: string
  /** The field error (a live NUL/reserved verdict or the mapped save
   * refusal); null/absent renders nothing — the slot paragraph stays
   * out of the layout and contributes no flex gap. */
  readonly error?: FieldMessage | null
  /** Freezes the textarea (the dialog's save in flight — the rule 7
   * region freezes the whole editable surface). SINCE T-507/D-447 the
   * freeze is `readonly` — the focused textarea keeps focusability —
   * announced by `aria-disabled`. */
  readonly readonly?: boolean
}>()

const { t, n } = useI18n()

const charCountId = useId()
const overLimitId = useId()
const markerErrorId = useId()

function onInput(event: Event) {
  text.value = (event.target as HTMLTextAreaElement).value
}

/** The live code-point count (the validator's unit). */
const count = computed(() => countCodePoints(text.value))

const textInput = useTemplateRef<HTMLTextAreaElement>('textInput')

/** Focuses the text field — the dialog's switch-guard seam (T-420):
 * "Keep editing" over a dirty variant switch returns the focus to the
 * surface the guard defends (forwarded through EditorTextTabs). */
function focusText(): void {
  textInput.value?.focus()
}

defineExpose({ focusText })

/** Strictly over the limit — 262,144 itself is legal (§6.9 "up
 * to"; the validator errors only above it). */
const overLimit = computed(() => count.value > VARIANT_TEXT_LIMIT)

const charCount = computed(() => t('library.editor.charCount', { count: n(count.value) }))
const describedBy = computed(() => `${charCountId} ${overLimitId} ${markerErrorId}`)
/** The rendered field error (absent = null). */
const error = computed(() => props.error ?? null)
</script>

<template>
  <textarea
    ref="textInput"
    class="edit-text"
    rows="8"
    :aria-label="t('library.editor.textLabel')"
    :aria-describedby="describedBy"
    :aria-invalid="overLimit || error !== null || undefined"
    :readonly="props.readonly ?? false"
    :aria-disabled="props.readonly || undefined"
    :placeholder="props.placeholder"
    :value="text"
    @input="onInput"
  ></textarea>
  <p :id="overLimitId" class="ps-error" :hidden="!overLimit">
    <!-- The error lines' parity pairs (D-492, T-571): the
         visually-hidden spans carry the messages — bare block text
         exposes empty nodes on the WebKitGTK bridge (D-485 fact 3),
         which would blank the textarea's aria-describedby targets —
         the visible twins are aria-hidden. -->
    <span class="visually-hidden">{{ overLimit ? t('library.editor.overLimit') : '' }}</span>
    <span aria-hidden="true">{{ overLimit ? t('library.editor.overLimit') : '' }}</span>
  </p>
  <p class="visually-hidden" aria-live="polite">
    {{ overLimit ? t('library.editor.overLimit') : '' }}
  </p>
  <p :id="markerErrorId" class="ps-error" :hidden="error === null">
    <span class="visually-hidden">{{ error !== null ? t(error.key, error.params) : '' }}</span>
    <span aria-hidden="true">{{ error !== null ? t(error.key, error.params) : '' }}</span>
  </p>
  <p class="ie-meta">
    <!-- The describedby target IS the parity name span (D-492/T-571,
         review r1 P2-6): the bridge reads static text only from
         visually-hidden spans (D-485 fact 3), so the textarea's
         description rides the named span, not the pruned twin. -->
    <span :id="charCountId" class="visually-hidden">{{ charCount }}</span>
    <span aria-hidden="true">{{ charCount }}</span>
  </p>
</template>
