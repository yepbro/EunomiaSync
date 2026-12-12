<script setup lang="ts">
// The instruction editor's text pane (T-365, UI-003): the mock-up's
// #ie-tabs tablist and its two panels (docs/prototype/index.html
// 2680–2714) — "Edit" and "Preview" as ARIA tabs, the Markdown text
// field with its character counter, and the Preview panel with the
// non-blocking warnings block. The active tab is this component's
// local state (switching by click; the arrow-key/Home/End navigation
// is a feature card's). The Edit panel hosts VariantTextField
// (T-189) — the field, its code-point counter and the over-limit
// warning are that component's. The Preview panel hosts
// MarkdownPreview (T-190, D-15/SEC-005): the tab calls
// `markdown_preview` through the IPC facade and hands the sanitized
// HTML and the warnings to the composite — the v-html render and the
// warnings block live there.
//
// The preview follows the dialog's `text` model — the SELECTED
// variant's text, then the LIVE draft: T-193 made the chain
// controlled (the D-262 dialog-wiring follow-up), so the live-draft
// preview landed here — an open Preview tab refreshes as the draft
// types, through the same watch. SINCE T-357 (MAIN-034) the dialog
// can hand a `previewText` — the custom mode's extend arm composes
// the EFFECTIVE cell output (ALG-023: the base variant's text with
// the supplement appended); when the prop is defined it — not the
// raw draft — is what the preview renders, so the panel shows the
// build's own composition. Refresh policy: on every Preview open and
// when the previewed text changes while Preview is active (variant
// selection is reachable while the tab shows); a request-token guard
// keeps only the latest answer, so a stale response cannot land. No
// loading surface (the bindings contract puts the render in the
// milliseconds range) and no error surface (the contract: no `Err` is
// reachable today — a rejection leaves the previous preview standing,
// the catch is the documented no-op).
import { ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc, asAppErrorWire } from '../../ipc'
import MarkdownPreview from '../ui/MarkdownPreview.vue'
import VariantTextField from './VariantTextField.vue'
import type { FieldMessage } from './useInstructionDraft'
import { fireAndForget } from '../../lib/fire-and-forget'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>

/** The field's live value — the dialog's draft, passed through: the
 * model chain is controlled end to end (the dialog owns the state). */
const text = defineModel<string>('text', { required: true })

const props = defineProps<{
  /** The text field's placeholder (mode-dependent in the dialog). */
  readonly placeholder: string
  /** The text field's error (the dialog's live verdict / mapped
   * refusal), passed through to the field's error slot. */
  readonly textError?: FieldMessage | null
  /** Freezes the textarea while the dialog's save is in flight (the
   * rule 7 region — the whole editable surface freezes). SINCE
   * T-507/D-447 the freeze is `readonly` (the focusability-preserving
   * form), announced by `aria-disabled`. */
  readonly fieldResting?: boolean
  /**
   * The text the PREVIEW renders, when it differs from the edited
   * draft (T-357, MAIN-034: the extend mode's ALG-023 composition —
   * the draft alone is the supplement, the preview must show the
   * effective output). Undefined/null previews the draft itself (the
   * instruction mode's and replace mode's own behavior — unchanged).
   */
  readonly previewText?: string | null
}>()

const { t } = useI18n()

const editTabId = useId()
const previewTabId = useId()
const editPanelId = useId()
const previewPanelId = useId()

/** Which panel is open; Edit is the mock-up's initial tab. */
const activeTab = ref<'edit' | 'preview'>('edit')

/**
 * Brings the Edit panel back — the dialog's seam for a text-mapped
 * save refusal: the error paragraph lives in the Edit panel, and Save
 * is reachable while Preview is active, so the refusal would render
 * into a hidden panel (round-1 review P2-1). The tab is the user's
 * state; only the dialog's seams move it — the refusal's and the
 * switch-guard Keep's (the T-420 `focusText` below), for the same
 * hidden-panel reason.
 */
function showEdit(): void {
  activeTab.value = 'edit'
}

/** The Edit panel's text field — the focus seam's target. */
const textFieldRef = useTemplateRef<InstanceType<typeof VariantTextField>>('textField')

/**
 * Brings the Edit panel back and focuses the text field — the two
 * seams the dialog calls with one promise: a text-mapped save refusal
 * (the error paragraph lives in the Edit panel, and an error
 * rendering into a hidden panel is no display at all — round-1
 * review P2-1) and the switch-guard Keep (T-420, D-372: the focus
 * promise lands on the surface the guard defends — a focus into a
 * hidden panel is no focus, the same reason).
 */
function focusText(): void {
  showEdit()
  textFieldRef.value?.focusText()
}

defineExpose({ showEdit, focusText })

/** The last markdown_preview answer: empty until the first open. */
const previewHtml = ref('')
const previewWarnings = ref<PreviewPayload['warnings']>([])

/** The latest in-flight request; only its answer may land. */
let previewRequest = 0

/** The text the preview renders: the dialog's composition (the
 * extend arm's effective output) when handed, the draft otherwise. */
const previewedText = (): string => props.previewText ?? text.value

const refreshPreview = async (): Promise<void> => {
  const request = ++previewRequest
  let answer: PreviewPayload
  try {
    answer = await ipc.commands.markdownPreview(previewedText(), null)
  } catch (error) {
    const envelope = asAppErrorWire(error)
    if (envelope?.code === 'E_VALIDATION' && envelope.params['field'] === 'text') {
      // The command is fallible on the §6.9 length cap (T-627/D-558):
      // a draft over the stored cap is refused, and the Preview tab
      // must not keep showing the PREVIOUS draft's render — that
      // reads as a current render of the overflowing text. Clearing
      // the stale document hands the surface to the field's own
      // over-limit state.
      if (request === previewRequest) {
        previewHtml.value = ''
        previewWarnings.value = []
      }
      return
    }
    // A transport-class failure is not the draft's fault: keeping the
    // last good render beats blanking the panel.
    return
  }
  if (request === previewRequest) {
    previewHtml.value = answer.html
    previewWarnings.value = answer.warnings
  }
}

watch(activeTab, (tab) => {
  if (tab === 'preview') fireAndForget(refreshPreview())
})

watch(
  () => previewedText(),
  () => {
    if (activeTab.value === 'preview') fireAndForget(refreshPreview())
  },
)
</script>

<template>
  <div class="ps-tabs" role="tablist" :aria-label="t('library.editor.tabsLabel')">
    <button
      :id="editTabId"
      type="button"
      class="ps-tab"
      role="tab"
      :aria-selected="activeTab === 'edit'"
      :aria-controls="editPanelId"
      :tabindex="activeTab === 'edit' ? 0 : -1"
      @click="activeTab = 'edit'"
    >
      {{ t('library.editor.tabEdit') }}
    </button>
    <button
      :id="previewTabId"
      type="button"
      class="ps-tab"
      role="tab"
      :aria-selected="activeTab === 'preview'"
      :aria-controls="previewPanelId"
      :tabindex="activeTab === 'preview' ? 0 : -1"
      @click="activeTab = 'preview'"
    >
      {{ t('library.editor.tabPreview') }}
    </button>
  </div>

  <div
    :id="editPanelId"
    class="ie-panel"
    role="tabpanel"
    :aria-labelledby="editTabId"
    :hidden="activeTab !== 'edit'"
  >
    <VariantTextField
      ref="textField"
      v-model:text="text"
      :placeholder="props.placeholder"
      :error="props.textError ?? null"
      :readonly="props.fieldResting ?? false"
    />
  </div>

  <div
    :id="previewPanelId"
    class="ie-panel"
    role="tabpanel"
    :aria-labelledby="previewTabId"
    :hidden="activeTab !== 'preview'"
  >
    <MarkdownPreview :html="previewHtml" :warnings="previewWarnings" />
  </div>
</template>
