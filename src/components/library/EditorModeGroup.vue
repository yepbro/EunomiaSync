<script setup lang="ts">
// The custom editor's mode radio group (T-357, MAIN-034): the
// mock-up's #ie-mode-group (docs/prototype/index.html 2621–2652) —
// "Fully replaces the library variant" (the default) and "Supplements
// the library variant", each option carrying its own hint line, plus
// the base paragraph that names the instruction—variant pair the
// supplement appends after (visible in extend mode only — the spec's
// own sentence: "The supplement mode shows which instruction and
// variant it appends after"). Visible only in the custom mode: the
// dialog's custom arm is this group's only mount site (the
// instruction mode renders no radios — the TEXT-FIELD-ONLY shape's
// D-355 reading 1 gains the pair MAIN-034 requires).
//
// Presentational on purpose: the mode is the DIALOG's state (the swap
// and the save read it there); this component renders the checked
// radio from the model and reports the change. The words are catalog
// text (the T-365 keys — modeReplace/modeReplaceHint/modeExtend/
// modeExtendHint/modeBase; the locale carried them since the
// mock-up's mapping, unused until this card).
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  /** The cell's text mode — the checked radio. */
  readonly modelValue: 'replace' | 'extend'
  /** The instruction—variant pair the extend hint names ("Appended
   * after: …"). The dialog resolves it from the store row. */
  readonly baseLabel: string
  /** Rests the radios while the dialog's save is in flight (the
   * rule 7 region — the whole editable surface freezes). */
  readonly disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: 'replace' | 'extend'] }>()

const { t } = useI18n()

const groupId = useId()
const replaceId = useId()
const extendId = useId()

function onReplaceChange(): void {
  if (props.modelValue !== 'replace') emit('update:modelValue', 'replace')
}

function onExtendChange(): void {
  if (props.modelValue !== 'extend') emit('update:modelValue', 'extend')
}
</script>

<template>
  <!-- The supplemented-pair paragraph sits OUTSIDE the radiogroup
       (round-1 review P3): a radiogroup's owned children are its
       radios — the hint paragraph after the group reads cleaner in
       the SR tree. A recorded deviation from the mock-up's DOM (the
       prototype nests it inside; the visual layout is unchanged). -->
  <div>
    <div class="ie-mode-group" role="radiogroup" :aria-labelledby="groupId">
      <span :id="groupId" class="field-label">{{ t('library.editor.modeLabel') }}</span>
      <label class="ie-mode-option" :for="replaceId">
        <input
          :id="replaceId"
          type="radio"
          name="ie-custom-mode"
          value="replace"
          :checked="modelValue === 'replace'"
          :disabled="props.disabled ?? false"
          @change="onReplaceChange"
        />
        <span class="ie-mode-text">
          <strong>{{ t('library.editor.modeReplace') }}</strong>
          <span class="ie-mode-hint">{{ t('library.editor.modeReplaceHint') }}</span>
        </span>
      </label>
      <label class="ie-mode-option" :for="extendId">
        <input
          :id="extendId"
          type="radio"
          name="ie-custom-mode"
          value="extend"
          :checked="modelValue === 'extend'"
          :disabled="props.disabled ?? false"
          @change="onExtendChange"
        />
        <span class="ie-mode-text">
          <strong>{{ t('library.editor.modeExtend') }}</strong>
          <span class="ie-mode-hint">{{ t('library.editor.modeExtendHint') }}</span>
        </span>
      </label>
    </div>
    <!-- The supplemented pair (MAIN-034): extend mode only — the
         spec's own visibility rule (the paragraph is hidden in
         replace mode, not merely empty). The line's parity pair
         (D-492, T-571) binds the same composed t() call. -->
    <p v-if="modelValue === 'extend'" class="ie-mode-base">
      <span class="visually-hidden">{{ t('library.editor.modeBase', { base: baseLabel }) }}</span>
      <span aria-hidden="true">{{ t('library.editor.modeBase', { base: baseLabel }) }}</span>
    </p>
  </div>
</template>
