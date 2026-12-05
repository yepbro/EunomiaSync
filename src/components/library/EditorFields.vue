<script setup lang="ts">
// The instruction editor's name fields (T-365, UI-003, LIB-002): the
// mock-up's #ie-fields block (docs/prototype/index.html 2616–2640) —
// the separate "Instruction name" and "Variant name" inputs with
// their inline error paragraphs. Both fields are CONTROLLED (the
// variant name since T-193's D-262 follow-up; the instruction name
// joins in T-192 — the save flow's dirty gate reads its draft, so a
// child-local value would fork the draft): the dialog owns the live
// drafts (the R5 composable), the fields render and report. The
// verdicts arrive as props (the dialog's live computeds over the
// composable plus the save refusals mapped to their fields,
// T-192/D-296 reading 3) and wire the aria-invalid/aria-describedby
// pair — the SettingsGeneralTab shape: only the rendered notes join
// the describedby list, in DOM order. `focusVariantName()` is the
// dialog's add-flow seam: the demo focuses the name input and
// selects its text after adding a variant (a variant is added to be
// edited). The .ps-input/.ps-error styles live in src/styles/form.css
// (the shared form primitives).
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { FieldMessage } from './useInstructionDraft'

const props = defineProps<{
  /** The instruction name's field error (a live verdict or a mapped
   * save refusal); null renders nothing. */
  readonly nameError: FieldMessage | null
  /** The variant name's field error; null renders nothing. */
  readonly variantNameError: FieldMessage | null
  /** Freezes both inputs while the dialog's save is in flight (the
   * rule 7 region — the whole editable surface freezes). SINCE
   * T-507/D-447 the freeze is `readonly` — the focused input keeps
   * focusability through the Enter-save path (a native disable would
   * drop it to body) — announced by `aria-disabled`. */
  readonly readonly?: boolean
}>()

/** The instruction name field's live value — the composable's draft. */
const instructionName = defineModel<string>('instructionName', { required: true })

/** The variant name field's live value — the dialog's draft (the
 * selected variant's stored name, then the typed text). */
const variantName = defineModel<string>('variantName', { required: true })

const { t } = useI18n()

const nameId = useId()
const nameErrorId = useId()
const variantNameId = useId()
const variantNameErrorId = useId()

const variantNameInput = useTemplateRef<HTMLInputElement>('variantNameInput')

/** The aria-describedby lists: only the rendered notes (undefined
 * renders no attribute at all). */
const nameDescribedBy = computed(() => (props.nameError !== null ? nameErrorId : undefined))
const variantNameDescribedBy = computed(() =>
  props.variantNameError !== null ? variantNameErrorId : undefined,
)

function onInstructionNameInput(event: Event) {
  instructionName.value = (event.target as HTMLInputElement).value
}

function onVariantNameInput(event: Event) {
  variantName.value = (event.target as HTMLInputElement).value
}

/** Focuses the variant-name input and selects its text (the add
 * flow's landing — the prototype's `ieVName.focus(); .select()`). */
function focusVariantName(): void {
  variantNameInput.value?.focus()
  variantNameInput.value?.select()
}

defineExpose({ focusVariantName })
</script>

<template>
  <div class="ie-fields">
    <div class="ie-field">
      <label class="field-label" :for="nameId">{{ t('library.editor.nameLabel') }}</label>
      <input
        :id="nameId"
        class="ps-input"
        type="text"
        autocomplete="off"
        maxlength="200"
        :value="instructionName"
        :aria-invalid="nameError !== null"
        :aria-describedby="nameDescribedBy"
        :readonly="props.readonly ?? false"
        :aria-disabled="props.readonly || undefined"
        @input="onInstructionNameInput"
      />
      <p v-if="nameError !== null" :id="nameErrorId" class="ps-error">
        <!-- The error line's parity pair (D-492, T-571): the
             visually-hidden span carries the message — bare block
             text exposes empty nodes on the WebKitGTK bridge
             (D-485 fact 3), which would blank the field's
             aria-describedby target — the visible twin is
             aria-hidden. -->
        <span class="visually-hidden">{{ t(nameError.key, nameError.params) }}</span>
        <span aria-hidden="true">{{ t(nameError.key, nameError.params) }}</span>
      </p>
    </div>
    <div class="ie-field">
      <label class="field-label" :for="variantNameId">
        {{ t('library.editor.variantNameLabel') }}
      </label>
      <input
        :id="variantNameId"
        ref="variantNameInput"
        class="ps-input"
        type="text"
        autocomplete="off"
        maxlength="100"
        :value="variantName"
        :aria-invalid="variantNameError !== null"
        :aria-describedby="variantNameDescribedBy"
        :readonly="props.readonly ?? false"
        :aria-disabled="props.readonly || undefined"
        @input="onVariantNameInput"
      />
      <p v-if="variantNameError !== null" :id="variantNameErrorId" class="ps-error">
        <span class="visually-hidden">{{ t(variantNameError.key, variantNameError.params) }}</span>
        <span aria-hidden="true">{{ t(variantNameError.key, variantNameError.params) }}</span>
      </p>
    </div>
  </div>
</template>
