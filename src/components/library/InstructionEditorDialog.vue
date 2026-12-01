<script setup lang="ts">
// The instruction editor (T-365, UI-003; the variant actions are
// T-193's; the save and the guarded close are T-192's; the confirmed
// variant delete is T-194's): the mock-up's #edit-dialog
// (docs/prototype/index.html 2549–2718) on the T-149
// dialog contract — BaseModal driven by the owner's Dialog object
// (the app-level registry's 'library.editor' kind: the "+" cell opens
// it in the custom mode, the library edit in the instruction mode),
// size xl. Two-pane window: the variant list on the left
// (EditorVariantList), the name fields and the Edit/Preview tabs on
// the right. Two modes (the payload's `mode`): 'instruction' — the
// library edit, the full two-pane window; 'custom' — the per-project
// custom editor of MAIN-007 (T-188), the TEXT-FIELD-ONLY shape the
// requirement states: the variant list and the name fields do not
// mount, and the MAIN-034 replace/extend radio group is T-357's
// (D-355 reading 1 — the skeleton's static block was removed here;
// leaving it visible while this card's send pins `replace` would let
// the user pick extend and silently store a replace cell).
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
// under a new selection.
//
// The live draft is the R5 composable's (T-192, D-296): the
// window-local `useInstructionDraft` holds the three fields (the
// instruction name, the variant name, the text), their stored
// baselines, the unsaved-changes verdict (`isDirty`) and the §6.9
// live validation (`validate`) — the LIB-002 sentence's inline and
// live marking, rendered at the fields through the error props. The
// verdicts never gate the send: Save sends the DIRTY fields —
// `instruction_update` for the title draft, `variant_update` for the
// variant name/text (the wire's `null` keeps a stored value) —
// sequentially, stopping at the first refusal; the typed refusals
// (`E_VALIDATION`, `E_CONTENT_RESERVED`) map back to the field their
// envelope names (`refusalToFieldError`), an unfielded one surfaces in
// BaseModal's error region (UI-011). A successful save re-keys the
// drafts to the stored truth (the folded title; the variant's stored
// body through the same `variant_get` read) and closes with 'save'.
// THE CUSTOM MODE'S SAVE (T-188, MAIN-007, D-355 reading 2): the
// dirty-gated `assignment_set_custom` through the store — the text
// stored in the assignment itself, no variant reference (§6.2,
// replace mode; the mode pair is T-357's) — closing with 'save' on
// the fold; an untyped save (no dirty text) sends nothing (an
// existing cell's stored text survives the open-and-close), a
// refused send surfaces in the error region (the `custom_text`
// vocabulary is unfielded, D-296 reading 3) and the window stays
// open. The editor opens on an EMPTY draft: the store serves no
// custom text (D-187; no read command exists), the prefill read is
// T-357's own UI task (types.ts' recorded defer).
//
// Closing with unsaved changes confirms (UI-003): Esc runs BaseModal's
// owned guard (`beforeClose`), the Cancel button the same flow with
// its own origin; dirty, the editor's OWN UnsavedChanges dialog opens
// on top (the app-dialogs registry's recorded internal chain — the
// owner is this component, through the local useDialog primitive).
// "Keep editing" and the guard's own Esc keep the window open with
// the draft intact; "Discard" closes the editor with the origin's
// result. While a save is in flight the region is one guarded region
// (rule 7): Save and Cancel rest and Esc is held.
//
// The same confirmation covers the VARIANT SWITCH (T-420, D-372 — the
// owner's refinement of D-296's close-only literal): a row click
// against a dirty draft opens the same dialog with the target
// captured at ask time; "Discard" lands the switch (the drafts re-key
// through the selection watch), "Keep editing" stays and returns the
// focus to the text field. The PROGRAMMATIC switches never ask — the
// add moves to the created id and the confirmed deletion to the
// surviving main by writing the selection directly (the user decided
// each already), and make-main does not move the selection at all.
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
//
// The Delete flow (LIB-023/024/025, UI-010, T-194): the row's delete
// intent opens the editor's OWN VariantDeleteDialog (the same internal
// chain as the unsaved guard) with the stored name and the
// affected-projects count — the labels naming the deleted variant,
// plain targets and extend bases alike (DB-012 moves both; D-299
// reading 2). Confirming runs the store's deleteVariant (one command,
// the null-replacement default: the assignments move to the main in
// the transaction's own scope). The id-keyed selection (R5): deleting
// a non-selected variant leaves it untouched; deleting the SELECTED
// variant moves it to the surviving main's id — the assignments' own
// destination — the drafts re-keying through the selection watch
// (D-299 reading 3). Focus lands on the selected row's button (the
// deleted row's button unmounted — focus must not drop to body). A
// refusal surfaces in the error region (the envelope names no editor
// field, D-299 reading 5) and touches nothing.
//
// The History flow (LIB-026/027, UI-002/003, T-195): the History
// button opens the editor's OWN HistoryDialog (the same internal
// chain, the registry's recorded exclusion) over the payload's two
// ids — the instruction the panel reads and the name it titles with,
// both from the store row. The button rests while a save is in flight
// (rule 7's one guarded region). The panel is the restore flow's
// owner: a restored variant returns through the store's gated reload
// and simply appears in this editor's variant list — the selection is
// NEVER moved by it (R5: the selection moves only deliberately; a
// surprise re-key would kill the open draft's truth) and the drafts
// survive untouched: the editor stays mounted behind the panel, no
// close path runs while it is open, so the guarded-close flow is not
// engaged, and the reload re-keys nothing — the title and the
// selection are unchanged (D-303 reading 9; the live §6.9 verdicts
// recompute against the widened sibling set).
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryInstructionRow } from '../../stores/library/types'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, useDialog } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'
import EditorVariantList, { type VariantAddSource } from './EditorVariantList.vue'
import type { EditorVariantRow } from './EditorVariantList.vue'
import EditorFields from './EditorFields.vue'
import EditorTextTabs from './EditorTextTabs.vue'
import UnsavedChangesDialog, {
  type UnsavedChangesPayload,
  type UnsavedChangesResult,
} from './UnsavedChangesDialog.vue'
import VariantDeleteDialog, {
  type VariantDeletePayload,
  type VariantDeleteResult,
} from './VariantDeleteDialog.vue'
import HistoryDialog, { type HistoryPayload, type HistoryResult } from './HistoryDialog.vue'
import {
  refusalToFieldError,
  useInstructionDraft,
  type DraftField,
  type FieldMessage,
} from './useInstructionDraft'
import { firstFreeVariantName } from './variant-names'
import { outputsNoText } from './variant-text'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'library.editor'>
}>()

const { t } = useI18n()

const library = useLibraryStore()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['library.editor']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('InstructionEditorDialog mounted while not open')
  return value
})

// The custom mode's save target rides the payload (T-188): a custom
// opening without it is a wiring bug the same breath the window mounts
// — the earliest observable moment (the cell's own id-pair guards,
// D-314 reading 3). The instruction mode carries none.
if (props.dialog.payload?.mode === 'custom' && props.dialog.payload.projectId === undefined) {
  throw new Error(
    'InstructionEditorDialog: the custom mode carries no projectId — the custom save target',
  )
}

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

/**
 * The window-local draft (the R5 composable): the three fields, the
 * stored baselines, the unsaved-changes verdict and the §6.9 live
 * validation. The baselines re-key with the stored truth below — the
 * instruction name with every rename fold, the variant name on every
 * selection, the text with the selection fetch. The refs destructure
 * reactively (they ARE the composable's refs) — the template binds
 * them like any setup ref.
 */
const draft = useInstructionDraft()
const nameDraft = draft.instructionName
const variantNameDraft = draft.variantName
const textDraft = draft.text
const isDirty = draft.isDirty
const dirtyFields = draft.dirtyFields
const keyInstruction = draft.keyInstruction
const keyVariant = draft.keyVariant
const keyText = draft.keyText
const validateDraft = draft.validate

/** The write-path error (UI-011): the refused fetch's §7.10 envelope,
 * rendered by BaseModal's error region. Field-mapped save refusals go
 * to their fields instead (D-296 reading 3). */
const error = ref<AppErrorWire | null>(null)

/**
 * The selected variant's stored text, fetched per selection (the
 * editor's own variant_get read; §7.10) — the draft's seed on a
 * selection and the post-save re-key's source (the store serves no
 * content by design, D-187). Token-guarded: only the latest
 * selection's answer may land. The draft clears before the answer
 * arrives — another variant's text must never show under the new
 * selection — so the fill window briefly shows the empty state (the
 * recorded cost of the no-loading-surface posture; the read is a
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
  if (request === textRequest) keyText(answer.content)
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

/**
 * The last refused save's field errors (the mapped refusals, D-296
 * reading 3) — cleared by the next save attempt, the next selection's
 * re-key, and any draft edit (a refusal describes a send; the user
 * editing the form is the fix in motion).
 */
const refusals = ref<Partial<Record<DraftField, FieldMessage>>>({})

function clearFieldRefusals(): void {
  refusals.value = {}
}

/** Maps one refused write onto its field, or the error region when the
 * envelope names no editor field. A null error is the store's
 * non-envelope posture (a wiring bug folded away) — the landed T-193
 * treatment: nothing presentable to show. A text-mapped refusal also
 * brings the Edit panel back: its error paragraph lives there, and
 * Save is reachable while Preview is active — an error rendering into
 * a hidden panel is no display at all (round-1 review P2-1). */
function mapRefusal(failure: AppErrorWire | null): void {
  if (failure === null) return
  const mapped = refusalToFieldError(failure)
  if (mapped === null) {
    error.value = failure
    return
  }
  refusals.value = { [mapped.field]: { key: mapped.key, params: mapped.params } }
  if (mapped.field === 'text') textTabsRef.value?.showEdit()
}

/** Any draft edit invalidates the mapped refusals. */
watch([nameDraft, variantNameDraft, textDraft], () => {
  clearFieldRefusals()
})

/**
 * Seeds the drafts for a selection: the name from the row (served by
 * the tree), the text cleared until the fetch lands, the refusals and
 * the error region cleared. In the custom mode nothing mounts of the
 * selection machinery (the list and the fields are the instruction
 * mode's panes), so the custom mode returns before ANY draft moves —
 * the payload's stored custom text (MAIN-007) stays the field's
 * baseline.
 */
function seedDrafts(id: string): void {
  if (payload.value.mode === 'custom') return
  const variant = instructionRow.value.variants.find((candidate) => candidate.id === id)
  keyVariant(variant?.name ?? '')
  error.value = null
  clearFieldRefusals()
  void fetchSelectedText(id)
}

watch(selectedId, (id) => seedDrafts(id))

// The opening's keying: the instruction name from the store row (and
// from every rename fold — a fold replaces the row object, the watch
// keeps the baseline true); the variant drafts through seedDrafts, or
// the payload's custom text in the custom mode (MAIN-007).
keyInstruction(instructionRow.value.title)
watch(
  () => instructionRow.value.title,
  (title) => keyInstruction(title),
)
if (payload.value.mode === 'custom') {
  keyText(payload.value.customText ?? '')
  error.value = null
} else {
  seedDrafts(selectedId.value)
}

/**
 * The §6.9 live verdicts (LIB-002's "validation is inline and live"),
 * recomputed as the drafts type. The uniqueness clauses' contexts come
 * from the store row: the OTHER visible instructions' titles (§6.9's
 * "unique among visible instructions" — hidden rows do not count),
 * the selected variant's sibling names.
 */
const verdicts = computed(() =>
  validateDraft({
    instructionNames: library.rows
      .filter(
        (row): row is LibraryInstructionRow =>
          row.kind === 'instruction' &&
          row.state === 'active' &&
          row.id !== instructionRow.value.id,
      )
      .map((row) => row.title),
    variantNames: instructionRow.value.variants
      .filter((variant) => variant.id !== selectedId.value)
      .map((variant) => variant.name),
  }),
)

/** The fields' rendered errors: the mapped refusal (the authoritative
 * word on the last send) over the live verdict. */
const nameError = computed<FieldMessage | null>(
  () => refusals.value.instructionName ?? verdicts.value.instructionName,
)
const variantNameError = computed<FieldMessage | null>(
  () => refusals.value.variantName ?? verdicts.value.variantName,
)
const textError = computed<FieldMessage | null>(() => refusals.value.text ?? verdicts.value.text)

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
      name: selected ? variantNameDraft.value : variant.name,
      main: variant.isMain,
      isEmpty: selected ? outputsNoText(textDraft.value) : variant.isEmpty,
    }
  })
  return [...rows.filter((row) => row.main), ...rows.filter((row) => !row.main)]
})

const variantListRef = useTemplateRef<InstanceType<typeof EditorVariantList>>('variantList')
const fieldsRef = useTemplateRef<InstanceType<typeof EditorFields>>('fields')
const textTabsRef = useTemplateRef<InstanceType<typeof EditorTextTabs>>('textTabs')

/**
 * The Add flow (LIB-017): the first free "Variant N" against the
 * stored names (NOCASE — the command's uniqueness rule), the store
 * action with the chosen source, then the deliberate selection of the
 * created id (the answer's, never an index — R5) and the name field's
 * focus (the demo's flow: a variant is added to be edited). A refusal
 * surfaces in the error region and touches nothing.
 */
async function onAdd(source: VariantAddSource): Promise<void> {
  if (saving.value) return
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
  if (saving.value) return
  error.value = null
  const outcome = await library.setVariantMain(id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  variantListRef.value?.focusRow(id)
}

// --- The Delete flow (T-194; LIB-023/024/025, UI-010, D-299) -----------------

/**
 * The editor's OWN deletion confirmation (the app-dialogs registry's
 * recorded internal chain — the local useDialog primitive, the
 * UnsavedChangesDialog shape): the payload carries the display facts,
 * the flow owns the deleted id, captured at open (D-299 reading 8).
 */
const deleteConfirm = useDialog<VariantDeletePayload, VariantDeleteResult>()

/** The variant whose deletion the open confirmation covers. */
let pendingDeleteId: string | null = null

/**
 * Opens the confirmation (UI-010): the stored name and the
 * affected-projects count — the instruction's labels naming the
 * deleted variant, plain targets and extend bases alike (DB-012 moves
 * both; the count is computed once, one window one number, D-299
 * reading 2). The LIB-024/D-207 display gates live in the list — the
 * intent only fires for a deletable row.
 */
function onDelete(id: string): void {
  if (saving.value) return
  error.value = null
  const variant = instructionRow.value.variants.find((candidate) => candidate.id === id)
  if (variant === undefined) return
  pendingDeleteId = id
  deleteConfirm.show({
    variantName: variant.name,
    affectedProjects: instructionRow.value.labels.filter((label) => label.variantId === id).length,
  })
}

/**
 * The confirmation's typed verdicts: 'delete' runs the store action
 * with the captured id; 'cancel' and 'close' leave everything as it
 * stood. Every VERDICT drops the pending id — a re-open states it
 * afresh, and no stale identity can outlive its confirmation. The
 * `null` emission is NOT a verdict: `useDialog.show()` resets the
 * result to null on every open — a real reactive change after any
 * previous verdict — so treating it as one would wipe the id the
 * opening just captured and silently no-op the second delete of an
 * editor session (the round-2 P1; the two-cycle regression tests pin
 * it).
 */
watch(
  () => deleteConfirm.result,
  (verdict) => {
    if (verdict === null) return
    const id = pendingDeleteId
    pendingDeleteId = null
    if (verdict !== 'delete' || id === null) return
    void runConfirmedDelete(id)
  },
)

/**
 * The confirmed deletion: the store action (one command, the
 * null-replacement default). A refusal surfaces in the error region
 * (UI-011 — the envelope names no editor field, D-299 reading 5) and
 * touches nothing. A success keeps the selection id-keyed (R5): a
 * non-selected deletion leaves it untouched; deleting the SELECTED
 * variant moves it to the surviving main's id (D-299 reading 3), the
 * drafts re-keying through the selection watch — the deleted
 * variant's unsaved draft dies with the confirmed deletion (D-299
 * reading 4). Focus lands on the selected row's button either way
 * (the deleted row's button unmounted; focus must not drop to body,
 * D-299 reading 7) — the keyed reuse keeps the row element across the
 * re-render, the make-main seam's guarantee.
 */
async function runConfirmedDelete(id: string): Promise<void> {
  if (saving.value) return
  error.value = null
  const outcome = await library.deleteVariant(id)
  if (!outcome.ok) {
    error.value = outcome.error
    return
  }
  if (selectedId.value !== id) {
    variantListRef.value?.focusRow(selectedId.value)
    return
  }
  const row = instructionRow.value
  const main = row.variants.find((variant) => variant.isMain) ?? row.variants[0]
  if (main === undefined) return
  selectedId.value = main.id
  variantListRef.value?.focusRow(main.id)
}

// --- The History flow (T-195; LIB-026/027, UI-002/003, D-303 reading 5) ------

/**
 * The editor's OWN history panel (the app-dialogs registry's recorded
 * internal chain — the local useDialog primitive): the payload names
 * the instruction whose versions the panel lists and the name it
 * titles with, both read from the store row at the opening. The
 * result is the canonical 'close' only — the restore flow lives
 * inside the panel; this editor consumes no verdicts from it.
 */
const historyPanel = useDialog<HistoryPayload, HistoryResult>()

/** Opens the panel (rests while a save is in flight — rule 7). */
function onHistory(): void {
  if (saving.value) return
  historyPanel.show({
    instructionId: instructionRow.value.id,
    instructionName: instructionRow.value.title,
  })
}

// --- The save flow (T-192; D-296 readings 1–3) ------------------------------

/** A save is in flight — the whole region is one guarded region
 * (rule 7): the editable surface (the name fields, the text field,
 * the variant list's controls) rests with Save and Cancel, Esc is
 * held, and the intents are gated until the commands settle. */
const saving = ref(false)

/**
 * The selection intent — the user's row choice (EditorVariantList's
 * `@select`). A save in flight rests it first (rule 7: the drafts
 * must not re-key under a write); a click on the selected row re-keys
 * nothing and asks nothing. Dirty, the switch CONFIRMS (T-420,
 * D-372: UI-003's confirmation extends to the variant switch — the
 * owner's refinement of D-296's close-only literal): the same
 * UnsavedChanges dialog opens with the target captured at ask time.
 * The PROGRAMMATIC switches never reach this intent — the add moves
 * to the created id and the confirmed deletion to the surviving main
 * by writing `selectedId` directly, and make-main does not move the
 * selection at all (the user decided each of those already).
 */
function onSelect(id: string): void {
  if (saving.value) return
  if (id === selectedId.value) return
  if (!isDirty.value) {
    selectedId.value = id
    return
  }
  pendingSwitchId = id
  unsaved.show(undefined)
}

/**
 * Saves (D-296 reading 1 for the instruction mode; T-188/D-355 reading
 * 2 for the custom one). The INSTRUCTION mode sends the dirty fields
 * — `instruction_update` for the title draft when it differs from the
 * store row's title, `variant_update` for the selected variant's dirty
 * fields (the wire's `null` keeps a stored value), sequentially — a
 * refusal stops the sequence at its field (the typed
 * `E_VALIDATION`/`E_CONTENT_RESERVED` mapping; the unfielded one takes
 * the error region) and the other entity is not sent. A full success
 * re-keys the drafts to the stored truth and closes with 'save'. The
 * variant identity is captured ONCE before the awaits: the region is
 * frozen while saving, and the re-key must target the entity that was
 * saved even if a stale intent ever slipped through.
 *
 * The CUSTOM mode sends `assignment_set_custom` through the store —
 * the text draft stored in the assignment itself, no variant reference
 * (§6.2, replace mode; the mode pair is T-357's, D-355 reading 1) —
 * DIRTY-GATED: an untyped save sends nothing and closes (an existing
 * cell's stored text survives the open-and-close; there is no prefill
 * — the store serves no custom text — so an untyped draft IS the
 * stored text's silence, not an erasure). A refused send surfaces in
 * the error region (the `custom_text` vocabulary is unfielded at
 * `refusalToFieldError`, D-296 reading 3) and the window stays open;
 * a success closes with 'save'. (The payload's projectId is
 * mount-guarded above — this read cannot miss; the narrowing arm
 * stays defensive.)
 */
async function onSave(): Promise<void> {
  if (payload.value.mode === 'custom') {
    // The in-flight entry guard (rule 7's one guarded region): the
    // button rests, but the guard protects the whole region (the
    // round-1 P3-5 fix — the instruction branch's own posture).
    if (saving.value) return
    const projectId = payload.value.projectId
    if (projectId === undefined) {
      throw new Error('InstructionEditorDialog custom save: the payload carries no projectId')
    }
    if (!dirtyFields.value.text) {
      props.dialog.hide('save')
      return
    }
    saving.value = true
    try {
      error.value = null
      const outcome = await library.setAssignmentCustom(
        projectId,
        instructionRow.value.id,
        textDraft.value,
        'replace',
      )
      if (!outcome.ok) {
        mapRefusal(outcome.error)
        return
      }
      props.dialog.hide('save')
    } finally {
      saving.value = false
    }
    return
  }
  if (saving.value) return
  saving.value = true
  const savedVariantId = selectedId.value
  try {
    error.value = null
    clearFieldRefusals()
    const dirty = dirtyFields.value
    if (dirty.instructionName) {
      const outcome = await library.updateInstruction(instructionRow.value.id, nameDraft.value)
      if (!outcome.ok) {
        mapRefusal(outcome.error)
        return
      }
      // The fold replaced the row: the trimmed stored title is the
      // draft's new truth (a padded send converges to it).
      keyInstruction(instructionRow.value.title)
    }
    if (dirty.variantName || dirty.text) {
      const outcome = await library.updateVariant(
        savedVariantId,
        dirty.variantName ? variantNameDraft.value : null,
        dirty.text ? textDraft.value : null,
      )
      if (!outcome.ok) {
        mapRefusal(outcome.error)
        return
      }
      // The re-key to the stored truth: the folded name rides the
      // tree; the stored body re-reads through the editor's own
      // variant_get (the store serves no content, D-187) — the same
      // token-guarded fetch a selection uses.
      const stored = instructionRow.value.variants.find((variant) => variant.id === savedVariantId)
      keyVariant(stored?.name ?? '')
      await fetchSelectedText(savedVariantId)
    }
    props.dialog.hide('save')
  } finally {
    saving.value = false
  }
}

/** Enter in a one-line text field saves (LIB-002's own sentence; the
 * ProjectSettingsDialog precedent): the form-level keydown sees
 * bubbled events and filters the target — the textarea keeps its
 * newlines, the radios and select keep Enter. */
function onFormKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  const target = event.target
  if (!(target instanceof HTMLInputElement) || target.type !== 'text') return
  event.preventDefault()
  void onSave()
}

// --- The guarded close and the guarded switch (UI-003; D-296 reading
// --- 4, T-420/D-372) ---------------------------------------------------------

/**
 * The editor's OWN unsaved-changes dialog (the app-dialogs registry's
 * recorded internal chain — the owner is this component, through the
 * local useDialog primitive; the local owner reads the typed result
 * without a promise). Both guarded flows share it: the close paths
 * below and the dirty variant switch (T-420).
 */
const unsaved = useDialog<UnsavedChangesPayload, UnsavedChangesResult>()

/** The close path the guard was opened from — Discard closes the
 * editor with the origin's result. */
let closeOrigin: 'cancel' | 'close' = 'close'

/**
 * The switch flow's pending target (T-420): the row the open guard
 * would switch to — null while the guard covers a close path. Like
 * the deletion confirmation's pending id, the verdict watcher's drop
 * is its ONLY clearer — every verdict drops it (the round-1 P2
 * removed the redundant close-path clear so this property has one
 * owner): a stale target must never outlive its confirmation (a
 * later close's Discard would otherwise land the abandoned switch),
 * and the cross-flow pin is the proof — a skipped drop lands the
 * stale switch instead of closing.
 */
let pendingSwitchId: string | null = null

/** Opens the guard dialog for one close path. */
function openUnsavedGuard(origin: 'cancel' | 'close'): void {
  closeOrigin = origin
  unsaved.show(undefined)
}

/**
 * The Cancel button's close flow: clean → close with 'cancel' right
 * away; dirty → the guard opens. (Rests while a save is in flight —
 * the button is disabled with the same guard.)
 */
function closeFromCancel(): void {
  if (saving.value) return
  if (!isDirty.value) {
    props.dialog.hide('cancel')
    return
  }
  openUnsavedGuard('cancel')
}

/**
 * The Esc guard (BaseModal's beforeClose, the owned key flow): clean
 * → close (BaseModal closes; the '' result maps to 'close'); dirty →
 * the guard opens and the flow parks with the editor open; in flight
 * → held (rule 7). The native submit path is gone (all action buttons
 * are type="button"), so this guard covers every close but the
 * buttons' own.
 */
const beforeClose = (): boolean => {
  if (saving.value) return false
  if (!isDirty.value) return true
  openUnsavedGuard('close')
  return false
}

/**
 * The guard's typed verdicts, shared by both flows (one internal
 * chain, one owner). 'discard' either lands the pending switch (the
 * target the ask captured — the selection watch re-keys the drafts) —
 * or, when the guard covered a close path, closes the editor with the
 * ORIGIN's result (the owner sees the outcome the user asked for).
 * 'keep' and the guard's own Esc ('close') keep the editor open with
 * the draft intact — and after a switch guard the focus returns to
 * the text field: the guard's synchronous close path (BaseModal's
 * onDialogClose — the emit, then restoreFocus to the opener) has
 * already run by the time this pre-flush watcher reads the verdict,
 * so the field claims the focus back; the seam brings the Edit panel
 * with it when Preview held it.
 */
watch(
  () => unsaved.result,
  (verdict) => {
    if (verdict === null) return
    const switchTarget = pendingSwitchId
    pendingSwitchId = null
    if (verdict === 'discard') {
      if (switchTarget !== null) {
        selectedId.value = switchTarget
        return
      }
      props.dialog.hide(closeOrigin)
      return
    }
    if (switchTarget !== null) {
      textTabsRef.value?.focusText()
    }
  },
)

const title = computed(() =>
  payload.value.mode === 'custom'
    ? t('library.editor.titleCustom', {
        instruction: instructionRow.value.title,
        project: payload.value.projectName ?? '',
      })
    : t('library.editor.titleEdit', { name: instructionRow.value.title }),
)

/** The custom mode's .ie-custom class: the mock-up's one-column body
 * (the variant list and the name fields do not mount — the template's
 * v-if, the D-355 reading-1 shape; the class keeps the grid one-pane). */
const bodyClass = computed(() => (payload.value.mode === 'custom' ? 'ie-custom' : undefined))

/** MAIN-007's custom editor: the field's own wording (the extend arm
 *  is T-357's — the mode pair does not exist in this mode yet). */
const placeholder = computed(() =>
  payload.value.mode === 'custom'
    ? t('library.editor.placeholderCustom')
    : t('library.editor.placeholder'),
)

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
    :before-close="beforeClose"
    @close="onClose"
  >
    <form method="dialog" novalidate @keydown="onFormKeydown">
      <h2 :id="titleId">{{ title }}</h2>

      <div class="ie-body" :class="bodyClass">
        <!-- The instruction mode's two-pane window: the custom mode
             (T-188, D-355 reading 1) mounts neither pane — the
             TEXT-FIELD-ONLY shape MAIN-007 states, and the DOM says
             so (the battery pins it without the stylesheet). The
             selection machinery idles while the list is unmounted
             (seedDrafts returns before any draft moves). -->
        <EditorVariantList
          v-if="payload.mode !== 'custom'"
          ref="variantList"
          :variants="variantRows"
          :selected-id="selectedId"
          :disabled="saving"
          @select="onSelect"
          @make-main="onMakeMain"
          @delete="onDelete"
          @add="onAdd"
        />

        <div class="ie-main">
          <EditorFields
            v-if="payload.mode !== 'custom'"
            ref="fields"
            v-model:instruction-name="nameDraft"
            v-model:variant-name="variantNameDraft"
            :name-error="nameError"
            :variant-name-error="variantNameError"
            :disabled="saving"
          />

          <EditorTextTabs
            ref="textTabs"
            v-model:text="textDraft"
            :placeholder="placeholder"
            :text-error="textError"
            :field-disabled="saving"
          />
        </div>
      </div>

      <div class="modal-actions">
        <!-- The History flow (UI-003's action row; T-195): opens the
             editor's OWN HistoryDialog on the internal chain; rests
             while a save is in flight (rule 7's one guarded region,
             the Save/Cancel shape). -->
        <button type="button" class="btn btn-ghost" :disabled="saving" @click="onHistory">
          {{ t('library.editor.history') }}
        </button>
        <span class="spacer"></span>
        <!-- Both action buttons leave the native submit path (the
             ProjectSettingsDialog shape): the save is async and must
             keep the window open until the commands settle, and the
             close-with-unsaved-changes confirmation (UI-003) needs the
             guarded flow, not a native close. Both rest while a save
             is in flight (rule 7's one guarded region; Esc is held by
             the beforeClose prop). -->
        <button
          type="button"
          value="cancel"
          class="btn btn-ghost"
          :disabled="saving"
          @click="closeFromCancel"
        >
          {{ t('library.editor.cancel') }}
        </button>
        <button
          type="button"
          value="save"
          class="btn btn-primary"
          :disabled="saving"
          @click="onSave"
        >
          {{ t('library.editor.save') }}
        </button>
      </div>
    </form>
  </BaseModal>

  <!-- The editor's internal chain (the registry's recorded exclusion):
       the unsaved-changes guard opens on top of the editor while it
       stays mounted — over a close path or a dirty variant switch
       (T-420); the deletion confirmation rides the same chain
       (T-194); the History panel too (T-195) — its own restore
       confirmation chains one level deeper inside it. -->
  <UnsavedChangesDialog v-if="unsaved.open" :dialog="unsaved" />
  <VariantDeleteDialog v-if="deleteConfirm.open" :dialog="deleteConfirm" />
  <HistoryDialog v-if="historyPanel.open" :dialog="historyPanel" />
</template>
