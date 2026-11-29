<script setup lang="ts">
// The instruction editor's name fields (T-365, UI-003, LIB-002): the
// mock-up's #ie-fields block (docs/prototype/index.html 2616–2640) —
// the separate "Instruction name" and "Variant name" inputs with
// their inline error paragraphs. No validation here: the error
// paragraphs keep the mock-up's markup hidden until the validation
// card lands. The variant-name field is CONTROLLED (T-193, the
// D-262 dialog-wiring follow-up): the dialog owns the live draft —
// the LIB-036 star gate reads it as typed — so the field binds
// `v-model:variant-name` instead of keeping child-local state (the
// child-local draft and its equal-text swap limitation die with this
// change). The instruction name stays a plain prop (no gate reads
// it). `focusVariantName()` is the dialog's add-flow seam: the demo
// focuses the name input and selects its text after adding a variant
// (a variant is added to be edited). The .ps-input/.ps-error styles
// live in src/styles/form.css (the shared form primitives).
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{
  /** The instruction name field's value (the store row's title). */
  readonly instructionName: string
}>()

/** The variant name field's live value — the dialog's draft (the
 * selected variant's stored name, then the typed text). */
const variantName = defineModel<string>('variantName', { required: true })

const { t } = useI18n()

const nameId = useId()
const nameErrorId = useId()
const variantNameId = useId()
const variantNameErrorId = useId()

const variantNameInput = useTemplateRef<HTMLInputElement>('variantNameInput')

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
        :aria-describedby="nameErrorId"
      />
      <p :id="nameErrorId" class="ps-error" hidden></p>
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
        :aria-describedby="variantNameErrorId"
        @input="onVariantNameInput"
      />
      <p :id="variantNameErrorId" class="ps-error" hidden></p>
    </div>
  </div>
</template>
