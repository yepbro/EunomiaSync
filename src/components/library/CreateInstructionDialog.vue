<script lang="ts">
// The dialog's contract types (the T-149 shape, the HeadingDialog
// form): the create window carries no payload (everything it shows
// derives from the library store) and closes with the canonical trio.
export type CreateInstructionResult = 'save' | 'cancel' | 'close'
</script>

<script setup lang="ts">
// The create-instruction dialog (T-185, LIB-002's create mode, S3,
// §11.3's New instruction row): the window the toolbar's
// "+ New instruction" and the Ctrl/Cmd+N shortcut open through the
// shell's owner (App.vue, the T-214 posture — not a registry kind).
// It creates the instruction WITH its `Main` variant (LIB-002's pair)
// through the library store's `createInstruction` — the picked
// heading id rides `instruction_create`'s `section` parameter and the
// row lands at that section's end (D-188); with no headings the
// select is disabled ("(no sections)") and the send is `null` — the
// table end (D-188's root arm).
//
// The surface is the create-mode facts, not the mock-up's one-form
// editor (the recorded deviation, D-309 reading 1): the section
// select, the instruction-name field and the Edit/Preview text pane
// (EditorTextTabs reused — the same monospace field, the code-point
// counter, the non-blocking Markdown warnings). The variant list, the
// variant-name field and the History row have no create behavior on
// this card and stay out.
//
// The live §6.9 verdicts are the editor family's own arms (D-309
// reading 3): `instructionNameVerdict` over the name draft against
// EVERY visible instruction's title (a create collides with all of
// them — no self-exclusion), `variantTextVerdict` over the text
// draft. They mark as the user types (`aria-invalid` + the field
// paragraph) and never gate the send — the backend remains the save
// authority (D-296 reading 3), and a refusal maps back to the field
// its envelope names through the CREATE command's own vocabulary
// (D-309 reading 4: `name`/`text`/`E_CONTENT_RESERVED`; the section
// refusal and unknown literals surface in BaseModal's error region,
// UI-011). While a create is in flight the region is one guarded
// region (rule 7): Save and Cancel rest, the fields rest, Esc is
// held. Closing with a typed draft confirms (UI-003, T-431 — the
// owner's ruling lifting D-309 reading 7's recorded scope line): the
// editor's own UnsavedChangesDialog opens over the dirty close, the
// same internal chain the editor runs (D-387).
//
// The window ensures the store read on open (D-309 reading 6 — the
// Activity-window posture): the production shell loads no library
// store today, so the select fills only when the read lands; a failed
// read leaves the disabled arm standing and the envelope in the error
// region, and the SEND is gated on the read's success — before it the
// tree is unknown, and the null send would be D-188's root arm (the
// table TOP), not the promised table end (round-1 review P2-1). The preselection re-derives whenever the served options
// cannot hold the current pick — the first level-2 heading, else the
// first heading, else none — and never clobbers a live pick (a warm
// store's mount read lands the same options; the pick stands).
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppErrorWire } from '../../ipc'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryHeadingRow, LibraryInstructionRow } from '../../stores/library/types'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, useDialog, type Dialog } from '../ui/useDialog'
import EditorTextTabs from './EditorTextTabs.vue'
import UnsavedChangesDialog, {
  type UnsavedChangesPayload,
  type UnsavedChangesResult,
} from './UnsavedChangesDialog.vue'
import {
  instructionNameVerdict,
  variantTextVerdict,
  type FieldMessage,
} from './useInstructionDraft'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, hide(). */
  readonly dialog: Dialog<void, CreateInstructionResult>
}>()

const { t } = useI18n()

const library = useLibraryStore()

const titleId = useId()
const sectionSelectId = useId()
const nameId = useId()
const nameErrorId = useId()

/** The name field's live draft. */
const nameDraft = ref('')
/** The main variant's text draft (the variant is `Main`, LIB-002). */
const textDraft = ref('')
/**
 * The picked section: the heading row's id, or the empty-string
 * sentinel when no heading stands (the demo's
 * `new Option('(no sections)', '')` value — the send maps it to
 * `section: null`, D-188's root arm).
 */
const pickedSection = ref('')

// The window's own data read (D-309 reading 6): the served tree the
// select's options and the uniqueness context read. Idempotent and
// generation-gated; a failure keeps the last good tree and records
// the envelope this component surfaces in the error region.
fireAndForget(library.load())

/** The served headings, in wire order (headings have no hidden
 * state — no filter). */
const headings = computed<readonly LibraryHeadingRow[]>(() =>
  library.rows.filter((row): row is LibraryHeadingRow => row.kind === 'heading'),
)

/**
 * The preselection (D-309 reading 2): the FIRST level-2 heading, the
 * first heading when no top-level one exists (a level-skip tree's
 * honest default — the demo's `!picked → options[0]` arm), the
 * disabled sentinel when none stand. Re-derived only when the served
 * options cannot hold the current pick: the mount read of a warm
 * store lands the same options and must not clobber a pick the user
 * already made.
 */
watch(
  headings,
  (list) => {
    if (list.some((heading) => heading.id === pickedSection.value)) return
    pickedSection.value = list.find((heading) => heading.level === 2)?.id ?? list[0]?.id ?? ''
  },
  { immediate: true },
)

/** One option's label: the heading's title indented by its level —
 * NBSP × (level−2)×2, the demo's `fillSectionPicker` oracle (depth =
 * level−2, the T-170 headingLevel mapping's inverse). */
function sectionOptionLabel(heading: LibraryHeadingRow): string {
  return '\u00A0'.repeat((heading.level - 2) * 2) + heading.title
}

/** The uniqueness context: every VISIBLE instruction's title — no
 * self-exclusion, a create collides with all of them (§6.9; D-309
 * reading 3). */
const visibleNames = computed<readonly string[]>(() =>
  library.rows
    .filter(
      (row): row is LibraryInstructionRow => row.kind === 'instruction' && row.state === 'active',
    )
    .map((row) => row.title),
)

/** The live §6.9 verdicts (the editor family's shared arms), recomputed
 * as the drafts type. */
const verdicts = computed(() => ({
  name: instructionNameVerdict(nameDraft.value, visibleNames.value),
  text: variantTextVerdict(textDraft.value),
}))

/** The write-path error (UI-011): the refused create's §7.10 envelope
 * when it names no dialog field — or the store's failed-read envelope
 * (the window's own read on open; current by construction, since a
 * successful read clears the store's failure flags). */
const error = computed<AppErrorWire | null>(
  () => unsentError.value ?? (library.loadFailed ? library.loadError : null),
)

/** The refused send's unfielded envelope (distinct from the read's). */
const unsentError = ref<AppErrorWire | null>(null)

/** The last refused create's field errors — cleared by the next save
 * attempt and by any draft edit (a refusal describes a send; the user
 * editing the form is the fix in motion, D-296's posture). */
const refusals = ref<Partial<Record<'name' | 'text', FieldMessage>>>({})

function clearFieldRefusals(): void {
  refusals.value = {}
}

watch([nameDraft, textDraft], () => clearFieldRefusals())

/** A create can be refused at two fields. */
type CreateField = 'name' | 'text'

/**
 * The CREATE command's own field vocabulary (D-309 reading 4 —
 * verified against the installed sources: `rejected_title_field`
 * names `name`, `rejected_text_field` names `text`, and the DB-016
 * marker line is `E_CONTENT_RESERVED` with the same `text` field,
 * the D-19 literal and the built form's 1-based line). The editor's
 * `refusalToFieldError` maps the variant commands' vocabulary and is
 * deliberately not forked to absorb these. null = this refusal names
 * no dialog field (`section`, an unknown literal): the error region
 * surfaces it (UI-011).
 */
function mapCreateRefusal(failure: AppErrorWire): (FieldMessage & { field: CreateField }) | null {
  const field = failure.params['field']
  if (failure.code === 'E_CONTENT_RESERVED') {
    if (field !== 'text') return null
    return {
      field: 'text',
      key: 'library.editor.errTextReserved',
      params: { line: failure.params['line'] ?? '' },
    }
  }
  if (failure.code !== 'E_VALIDATION') return null
  if (field === 'name') {
    return { field: 'name', key: 'library.editor.errInstructionName', params: {} }
  }
  if (field === 'text') {
    return { field: 'text', key: 'library.editor.errVariantText', params: {} }
  }
  return null
}

const textTabsRef = useTemplateRef<InstanceType<typeof EditorTextTabs>>('textTabs')

/** Maps one refused create onto its field, or the error region when
 * the envelope names no dialog field. A null error is the store's
 * non-envelope posture (a wiring bug folded away) — nothing
 * presentable to show (the landed T-193 treatment). A text-mapped
 * refusal also brings the Edit panel back: its error paragraph lives
 * there, and Save is reachable while Preview is active (the editor's
 * round-1 P2-1 lesson). */
function mapRefusal(failure: AppErrorWire | null): void {
  if (failure === null) return
  const mapped = mapCreateRefusal(failure)
  if (mapped === null) {
    unsentError.value = failure
    return
  }
  refusals.value = { [mapped.field]: { key: mapped.key, params: mapped.params } }
  if (mapped.field === 'text') textTabsRef.value?.showEdit()
}

/** The fields' rendered errors: the mapped refusal (the authoritative
 * word on the last send) over the live verdict. */
const nameError = computed<FieldMessage | null>(() => refusals.value.name ?? verdicts.value.name)
const textError = computed<FieldMessage | null>(() => refusals.value.text ?? verdicts.value.text)

/** A create is in flight — the whole region is one guarded region
 * (rule 7): the fields rest with Save and Cancel, Esc is held. */
const saving = ref(false)

/**
 * Creates the pair through the store (the picked heading id riding
 * `section`; the sentinel maps to `null` — the table end). The
 * drafts send as typed: the backend trims and folds, and the §6.9
 * authority is its own (D-296 reading 3). THE READ GATE (round-1
 * review P2-1): the send runs only over a SUCCESSFUL read — the
 * disabled "(no sections)" arm otherwise means "the tree is
 * unknown" (the read in flight, or failed), and `section: null` in
 * that state is D-188's ROOT arm (the end of the prefix BEFORE the
 * first heading — the table TOP), not the card's promised table
 * end. A success closes the window with 'save' — the tree is
 * already re-trued by the store action's reload; a refusal maps to
 * its field (or the region) and the window stays open, nothing
 * stored.
 */
async function onSave(): Promise<void> {
  if (saving.value || !library.loaded || library.loadFailed) return
  saving.value = true
  try {
    unsentError.value = null
    clearFieldRefusals()
    const outcome = await library.createInstruction(
      nameDraft.value,
      textDraft.value,
      pickedSection.value === '' ? null : pickedSection.value,
    )
    if (!outcome.ok) {
      mapRefusal(outcome.error)
      return
    }
    props.dialog.hide('save')
  } finally {
    saving.value = false
  }
}

/** Enter in a one-line input saves (LIB-002's sentence family, the
 * editor's landed reading — D-296 reading 8): the form-level keydown
 * sees bubbled events and filters the target — the textarea keeps its
 * newlines, the select keeps Enter. No native submit path exists
 * (both action buttons are type="button"), so without this handler
 * Enter would do nothing. */
function onFormKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  const target = event.target
  if (!(target instanceof HTMLInputElement) || target.type !== 'text') return
  event.preventDefault()
  fireAndForget(onSave())
}

// --- The guarded close (UI-003; T-431, D-387) -------------------------------

/**
 * The create window's OWN unsaved-changes dialog — the editor's
 * internal chain adopted (the owner is this component, through the
 * local useDialog primitive; `UnsavedChangesDialog` reused as is,
 * keys and all): the close paths below open it over a dirty draft
 * and read the typed verdict.
 */
const unsaved = useDialog<UnsavedChangesPayload, UnsavedChangesResult>()

/**
 * The dirty verdict over a create (D-387 reading 1): the typed drafts
 * themselves — no stored truth exists to diff against (D-309 reading
 * 3), so the empty draft is the only clean state. The section pick is
 * the reading-2 preselection (a derived default, never typed
 * content) and does not enter the verdict; the §6.9 live verdicts
 * and the refused-send refusals never do either (reading 2 — the
 * editor composable's own shape).
 */
const isDirty = computed(() => nameDraft.value !== '' || textDraft.value !== '')

/** The close path the guard was opened from — Discard closes the
 * window with the origin's result. */
let closeOrigin: 'cancel' | 'close' = 'close'

/** Opens the guard dialog for one close path. */
function openUnsavedGuard(origin: 'cancel' | 'close'): void {
  closeOrigin = origin
  unsaved.show(undefined)
}

/**
 * The Esc guard (BaseModal's beforeClose, the owned key flow): in
 * flight → held (rule 7); clean → close (the '' result maps to
 * 'close'); dirty → the guard opens and the flow parks with the
 * window open. The native submit path is gone (all action buttons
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
 * The Cancel button's close flow: clean → close with 'cancel' right
 * away; dirty → the guard opens. (Rests while a create is in
 * flight — the same guarded region.)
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
 * The guard's typed verdicts (D-387 readings 3–4): 'discard' closes
 * the window with the ORIGIN's result — the user asked to cancel, or
 * to close-by-Esc — and the typed draft dies with it; 'keep' and the
 * guard's own Esc ('close') keep the window open with the draft
 * intact, the focus returning to the text field (the T-420 keep arm:
 * the guard's synchronous close path — BaseModal's restoreFocus to
 * the opener — has already run by the time this pre-flush watcher
 * reads the verdict, so the field claims the focus back; the seam
 * brings the Edit panel with it when Preview held it).
 */
watch(
  () => unsaved.result,
  (verdict) => {
    if (verdict === null) return
    if (verdict === 'discard') {
      props.dialog.hide(closeOrigin)
      return
    }
    textTabsRef.value?.focusText()
  },
)

/** The close event's raw result mapped onto the typed union (Esc and
 * programmatic closes arrive as ''). */
const onClose = (raw: string): void => props.dialog.hide(toResult<CreateInstructionResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    :labelled-by="titleId"
    :error="error"
    :before-close="beforeClose"
    @close="onClose"
  >
    <form method="dialog" novalidate @keydown="onFormKeydown">
      <h2 :id="titleId">{{ t('library.create.title') }}</h2>

      <!-- The section select (S3 "pick a section"): the library's
           headings indented by level, the first top-level one
           preselected; with no headings the disabled "(no sections)"
           arm and the send's null — the table end (D-188). -->
      <div class="ps-field">
        <label class="field-label" :for="sectionSelectId">
          {{ t('library.create.sectionLabel') }}
        </label>
        <!-- The recorded deviation (T-507/D-447 reading 3): the
             in-flight member of this arm stays inside the native
             disable — a send starts only from the buttons or the
             text-input Enter path, so no focused select ever
             transitions into the state, and a mid-save revert guard
             would be new machinery against no reachable defect. -->
        <select
          :id="sectionSelectId"
          v-model="pickedSection"
          class="ps-select"
          :disabled="headings.length === 0 || saving"
        >
          <option v-if="headings.length === 0" value="">
            {{ t('library.create.noSections') }}
          </option>
          <option v-for="heading in headings" :key="heading.id" :value="heading.id">
            {{ sectionOptionLabel(heading) }}
          </option>
        </select>
      </div>

      <div class="ps-field">
        <label class="field-label" :for="nameId">{{ t('library.editor.nameLabel') }}</label>
        <!-- The save-in-flight freeze (T-507/D-447): `readonly`, not a
             native disable — the form's Enter-save path keeps the
             focus IN this input while `saving` flips, and a disabled
             input would drop it to body. -->
        <input
          :id="nameId"
          v-model="nameDraft"
          class="ps-input"
          type="text"
          autocomplete="off"
          maxlength="200"
          :aria-invalid="nameError !== null"
          :aria-describedby="nameError !== null ? nameErrorId : undefined"
          :readonly="saving"
          :aria-disabled="saving || undefined"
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

      <EditorTextTabs
        ref="textTabs"
        v-model:text="textDraft"
        :placeholder="t('library.editor.placeholder')"
        :text-error="textError"
        :field-resting="saving"
      />

      <div class="modal-actions">
        <span class="spacer"></span>
        <!-- Both action buttons leave the native submit path (the
             editor's shape): the save is async and must keep the
             window open until the command settles, and with a native
             Cancel, Enter's implicit submission would close the
             window instead of saving (the demo's own hazard note).
             Both rest while a create is in flight (rule 7's one
             guarded region; Esc is held by the beforeClose prop) —
             the announced rest (T-507/D-447): the handlers' own
             guards block, focusability survives. Save additionally
             rests until the window's own read has landed successfully
             — the tree is unknown before it, and the null send would
             be D-188's root arm (round-1 review P2-1); THAT arm is
             the structural disable and stays native. -->
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': saving }"
          :aria-disabled="saving || undefined"
          @click="closeFromCancel"
        >
          {{ t('library.create.cancel') }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :class="{ 'btn-resting': saving }"
          :disabled="!library.loaded || library.loadFailed"
          :aria-disabled="saving || undefined"
          @click="onSave"
        >
          {{ t('library.create.save') }}
        </button>
      </div>
    </form>
  </BaseModal>

  <!-- The window's internal chain (the editor's T-192 shape): the
       unsaved-changes guard opens on top of the create window while
       it stays mounted — over a dirty close path (T-431, D-387). -->
  <UnsavedChangesDialog v-if="unsaved.open" :dialog="unsaved" />
</template>
