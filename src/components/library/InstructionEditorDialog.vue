<script setup lang="ts">
// The instruction editor (T-365, UI-003; the variant actions are
// T-193's): the mock-up's #edit-dialog (docs/prototype/index.html
// 2549–2718) on the T-149 dialog contract — BaseModal driven by the
// owner's Dialog object (the app-level registry's 'library.editor'
// kind: the "+" cell opens it in the custom mode, the library edit in
// the instruction mode), size xl. Two-pane window: the variant list on
// the left (EditorVariantList), the name fields, the custom-mode radio
// group and the Edit/Preview tabs on the right. Two modes (the
// payload's `mode`): 'instruction' — the library edit, the full
// two-pane window; 'custom' — the per-project custom editor of
// MAIN-007, where the mock-up's .ie-custom class hides the variant
// list and the name fields and shows the MAIN-034 replace/extend radio
// group. Save/Cancel are the form's method="dialog" return values,
// re-emitted as the typed result; History is an inert type="button"
// (the history panel is the editor's OWN chain — its owner is this
// editor's future wiring, never the app registry). The create mode's
// Section select is ported as inert markup (it is the same form in the
// reference) — the picker logic is T-185's, and .ie-section-field
// stays display:none outside .ie-create.
//
// The data source is the LIBRARY STORE (T-193, D-290 reading 1): the
// payload names the instruction's id, the variant list derives from
// the store row (the wire flags — id/name/isMain/isEmpty; no seed
// copy), and the two variant actions call the store's
// `createVariant`/`setVariantMain`, whose folds update the tree this
// derivation reads. The selected variant's TEXT is the editor's own
// `variant_get` read (D-277's command-surface note), fetched per
// selection through the facade — the tree carries no content by
// design (D-187); the answer seeds the dialog's draft, token-guarded,
// the draft clearing first so another variant's text never shows
// under a new selection. The live draft is the dialog's ONE state
// (D-262's follow-up): the variant-name input and the text field are
// controlled models bound to `nameDraft`/`textDraft`; the selected
// row's list entry overlays the drafts (its name and emptiness follow
// typing — LIB-036's "live" star gate), every other row reads its
// stored facts. Unsaved drafts die on selection switch: the save and
// the unsaved-changes tracking are the later cards'.
//
// The Add flow (LIB-017): the first free "Variant N" (NOCASE against
// the stored names), then the store action with the chosen source;
// the created id from the answer becomes the selection — deliberately,
// by id (R5) — and the variant-name input takes focus (the demo's
// flow: a variant is added to be edited). Make-main calls the store
// action with the row's id; the fold moves the badge; focus moves to
// the promoted row's button (the star that launched the action turns
// disabled — focus must not drop to body). A refused write surfaces
// its §7.10 envelope in BaseModal's error region (UI-011) and touches
// nothing.
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import { useLibraryStore } from '../../stores/library/store'
import BaseModal from '../ui/BaseModal.vue'
import { toResult } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'
import EditorVariantList, { type VariantAddSource } from './EditorVariantList.vue'
import type { EditorVariantRow } from './EditorVariantList.vue'
import EditorFields from './EditorFields.vue'
import EditorTextTabs from './EditorTextTabs.vue'
import { firstFreeVariantName } from './variant-names'
import { outputsNoText } from './variant-text'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'library.editor'>
}>()

const { t } = useI18n()

const library = useLibraryStore()

const titleId = useId()
const sectionLabelId = useId()
const modeLabelId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['library.editor']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('InstructionEditorDialog mounted while not open')
  return value
})

/**
 * The instruction row the payload addresses — the variant facts'
 * single owner (the store). A missing row means the opener addressed
 * an id the loaded tree does not hold: a wiring bug, thrown — the
 * dialog renders no alternative truth.
 */
const instructionRow = computed(() => {
  const row = library.byId.get(payload.value.instructionId)
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error(
      'InstructionEditorDialog: the payload names an id the library store does not hold',
    )
  }
  return row
})

/**
 * The selected variant's id — the R5 state: an id, never an index, so
 * no fold can shift it. The mock-up's initial selection is the first
 * row — the main (an active instruction always keeps exactly one,
 * DB-010; a row without variants is a contract bug).
 */
function initialVariantId(): string {
  const row = library.byId.get(payload.value.instructionId)
  const variants = row?.kind === 'instruction' ? row.variants : []
  const main = variants.find((variant) => variant.isMain) ?? variants[0]
  if (main === undefined) {
    throw new Error('InstructionEditorDialog: the instruction row holds no variants')
  }
  return main.id
}

const selectedId = ref<string>(initialVariantId())

/** The selected variant's live name draft (the controlled name field). */
const nameDraft = ref('')

/** The field's live text — the controlled text field; in the custom
 * mode it starts from the payload's custom text (MAIN-007). */
const textDraft = ref(payload.value.mode === 'custom' ? (payload.value.customText ?? '') : '')

/** The write-path error (UI-011): the refused fetch or write's §7.10
 * envelope, rendered by BaseModal's error region. */
const error = ref<AppErrorWire | null>(null)

/**
 * The selected variant's stored text, fetched per selection (the
 * editor's own variant_get read; §7.10). Token-guarded: only the
 * latest selection's answer may land. The draft clears before the
 * answer arrives — another variant's text must never show under the
 * new selection — so the fill window briefly shows the empty state
 * (the recorded cost of the no-loading-surface posture; the read is a
 * local row fetch, milliseconds-range per the bindings contract).
 * A §7.10 envelope rejection surfaces in the error region; a
 * non-envelope rejection is outside the wire contract (a wiring bug)
 * and propagates.
 */
let textRequest = 0

async function fetchSelectedText(id: string): Promise<void> {
  const request = ++textRequest
  let answer: Awaited<ReturnType<typeof ipc.commands.variantGet>>
  try {
    answer = await ipc.commands.variantGet(id)
  } catch (caught: unknown) {
    // The envelope surfaces in the error region; a non-envelope
    // rejection is outside the wire contract — a wiring bug — and
    // propagates loudly (the void'd call leaves it unhandled on
    // purpose), never disguised as a presentable error.
    const envelope = asAppError(caught)
    if (envelope === null) throw caught
    if (request === textRequest) error.value = envelope
    return
  }
  if (request === textRequest) textDraft.value = answer.content
}

/** The store seam's envelope guard, copied: the shared extraction
 * awaits its own card — the stores must not import each other for a
 * helper — and the dialog needs the same discrimination for its error
 * region (a non-envelope rejection marks nothing presentable). */
function asAppError(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/** Seeds the drafts for a selection: the name from the row (served by
 * the tree), the text cleared until the fetch lands. In the custom
 * mode the text is the payload's stored custom text (MAIN-007) — not
 * a variant body; the selection machinery (and its variant_get read)
 * idles while the list is hidden, and each selection starts with a
 * clean error region. */
function seedDrafts(id: string): void {
  const variant = instructionRow.value.variants.find((candidate) => candidate.id === id)
  nameDraft.value = variant?.name ?? ''
  error.value = null
  if (payload.value.mode === 'custom') return
  textDraft.value = ''
  void fetchSelectedText(id)
}

watch(selectedId, (id) => seedDrafts(id))
seedDrafts(selectedId.value)

/**
 * The variant rows in DISPLAY order — LIB-002's rule "the main
 * variant is always first", applied at every derivation so a
 * make-main fold re-orders the list the same breath it moves the
 * badge. The store serves the wire's creation order (its own type
 * contract; the prototype's flags-only promote contradicts the spec
 * sentence — the spec wins, AGENTS.md) — so the editor splits stably:
 * the main row first, the alternatives keeping their relative order.
 * The SELECTED row's live drafts overlay the flags: its name and
 * emptiness follow typing (LIB-036's live star gate, the marking
 * following the cleared text), while the draft's emptiness mirrors
 * the ORACLE — `outputsNoText`, the lifted ALG-002 predicate — so the
 * gate agrees with the backend on the whitespace classification (a
 * whitespace-only draft stays blocked). Every other row consumes its
 * stored facts: the wire flag, never a client-side re-derivation
 * (the T-191 split).
 */
const variantRows = computed<readonly EditorVariantRow[]>(() => {
  const rows = instructionRow.value.variants.map((variant) => {
    const selected = variant.id === selectedId.value
    return {
      id: variant.id,
      name: selected ? nameDraft.value : variant.name,
      main: variant.isMain,
      isEmpty: selected ? outputsNoText(textDraft.value) : variant.isEmpty,
    }
  })
  return [...rows.filter((row) => row.main), ...rows.filter((row) => !row.main)]
})

const variantListRef = useTemplateRef<InstanceType<typeof EditorVariantList>>('variantList')
const fieldsRef = useTemplateRef<InstanceType<typeof EditorFields>>('fields')

/**
 * The Add flow (LIB-017): the first free "Variant N" against the
 * stored names (NOCASE — the command's uniqueness rule), the store
 * action with the chosen source, then the deliberate selection of the
 * created id (the answer's, never an index — R5) and the name field's
 * focus (the demo's flow: a variant is added to be edited). A refusal
 * surfaces in the error region and touches nothing.
 */
async function onAdd(source: VariantAddSource): Promise<void> {
  error.value = null
  const name = firstFreeVariantName(
    instructionRow.value.variants.map((variant) => variant.name),
    (n) => t('library.editor.variantNameTemplate', { n }),
  )
  const outcome = await library.createVariant(instructionRow.value.id, name, source)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  selectedId.value = outcome.variantId
  // The watch re-keys the drafts on the flush; focusing before it
  // would land select() on the previous variant's name and the
  // re-render would collapse the selection.
  await nextTick()
  fieldsRef.value?.focusVariantName()
}

/**
 * The Make-main flow (LIB-036's enabled side): the store action with
 * the row's id; the fold moves the badge, the selection stays on the
 * promoted variant (id-keyed), and focus moves to the promoted row's
 * select button — the star that launched the action is disabled by
 * the fold, and focus must not drop to body.
 */
async function onMakeMain(id: string): Promise<void> {
  error.value = null
  const outcome = await library.setVariantMain(id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  variantListRef.value?.focusRow(id)
}

const title = computed(() =>
  payload.value.mode === 'custom'
    ? t('library.editor.titleCustom', {
        instruction: instructionRow.value.title,
        project: payload.value.projectName ?? '',
      })
    : t('library.editor.titleEdit', { name: instructionRow.value.title }),
)

/** The custom mode's .ie-custom class: the mock-up hides the left
 * pane and the name fields through it (styles.css 1204–1211). */
const bodyClass = computed(() => (payload.value.mode === 'custom' ? 'ie-custom' : undefined))

/** MAIN-034: the placeholder follows the mode — the extend draft
 * starts from empty (its wording says what will be appended). */
const placeholder = computed(() => {
  if (payload.value.mode === 'custom' && customMode.value === 'extend') {
    return t('library.editor.placeholderExtend')
  }
  return payload.value.mode === 'custom'
    ? t('library.editor.placeholderCustom')
    : t('library.editor.placeholder')
})

/** The MAIN-034 radio choice: local UI state, replace is the default. */
const customMode = ref<'replace' | 'extend'>('replace')

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => {
  props.dialog.hide(toResult<'save' | 'cancel' | 'close'>(raw))
}
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="xl"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ title }}</h2>

      <div class="ie-body" :class="bodyClass">
        <EditorVariantList
          ref="variantList"
          :variants="variantRows"
          :selected-id="selectedId"
          @select="selectedId = $event"
          @make-main="onMakeMain"
          @add="onAdd"
        />

        <div class="ie-main">
          <!-- Create mode only (S3 "pick a section", T-185): ported as
               inert markup — the same form carries it in the reference;
               .ie-section-field is display:none outside .ie-create. -->
          <div class="ie-section-field">
            <label class="field-label" :for="sectionLabelId">
              {{ t('library.editor.sectionLabel') }}
            </label>
            <select :id="sectionLabelId" class="ps-select"></select>
          </div>

          <EditorFields
            ref="fields"
            v-model:variant-name="nameDraft"
            :instruction-name="instructionRow.title"
          />

          <!-- Custom-instruction mode only (.ie-custom): how the
               per-cell text relates to the library variant (MAIN-034). -->
          <div class="ie-mode-group" role="radiogroup" :aria-labelledby="modeLabelId">
            <span :id="modeLabelId" class="field-label">{{ t('library.editor.modeLabel') }}</span>
            <label class="ie-mode-option">
              <input
                type="radio"
                name="ie-custom-mode"
                value="replace"
                :checked="customMode === 'replace'"
                @change="customMode = 'replace'"
              />
              <span class="ie-mode-text">
                <strong>{{ t('library.editor.modeReplace') }}</strong>
                <span class="ie-mode-hint">{{ t('library.editor.modeReplaceHint') }}</span>
              </span>
            </label>
            <label class="ie-mode-option">
              <input
                type="radio"
                name="ie-custom-mode"
                value="extend"
                :checked="customMode === 'extend'"
                @change="customMode = 'extend'"
              />
              <span class="ie-mode-text">
                <strong>{{ t('library.editor.modeExtend') }}</strong>
                <span class="ie-mode-hint">{{ t('library.editor.modeExtendHint') }}</span>
              </span>
            </label>
            <p class="ie-mode-base" :hidden="customMode !== 'extend'">
              {{ t('library.editor.modeBase', { base: payload.customBaseLabel ?? '' }) }}
            </p>
          </div>

          <EditorTextTabs v-model:text="textDraft" :placeholder="placeholder" />
        </div>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn-ghost">{{ t('library.editor.history') }}</button>
        <span class="spacer"></span>
        <button value="cancel" class="btn btn-ghost">{{ t('library.editor.cancel') }}</button>
        <button value="save" class="btn btn-primary">{{ t('library.editor.save') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
