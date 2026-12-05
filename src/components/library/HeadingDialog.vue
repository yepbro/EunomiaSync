<script lang="ts">
// The dialog's contract types (T-149): a DISCRIMINATED payload — the
// flow's own facts riding the open (T-196, D-341 reading 1) — and the
// canonical 'close' plus the form's submit values as the result. The
// add arm carries the level and the parent id the send addresses
// (`heading_create`'s `level`/`parent`; `parentName` is the demo's
// parent-context title fact only — "Add sub-section under X"). The
// rename arm carries the heading id (`heading_update`'s rename) and
// the field's prefill.
export type HeadingPayload =
  | {
      readonly mode: 'add'
      /** The created heading's level: 2 for the header "+" (root), the
       *  row "+"'s level + 1 (the disable at level 6 keeps it ≤ 6). */
      readonly level: number
      /** `null` — the root arm (the table end); a heading id — the
       *  child arm (the parent branch's end, D-188). */
      readonly parentId: string | null
      /** The parent heading's name, when the flow is a row's "+" — the
       *  title interpolates it (the demo's openHeadingDialog). */
      readonly parentName?: string
    }
  | {
      readonly mode: 'rename'
      /** The renamed heading's row id — the send addresses the row,
       *  never the display name (R3). */
      readonly headingId: string
      /** The field's prefill (the rename flow's current name). */
      readonly initialName: string
    }
export type HeadingResult = 'cancel' | 'save' | 'close'
</script>

<script setup lang="ts">
// The add/rename section dialog (T-365's skeleton → T-196's live flow,
// MAIN-015…023, LIB-030/031): the mock-up's #heading-dialog
// (docs/prototype/index.html 2829–2855) on the T-149 dialog contract —
// shared by the header "+" (a root `##` at the tree's end), a heading's
// "+" (a child, level + 1) and the heading's pencil (rename,
// prefilled). The title follows the payload the way the demo's
// openHeadingDialog sets it (app.js ~840–845): add → "Add section" or
// "Add sub-section under X" (the payload's `parentName`), rename →
// "Rename section" with the field prefilled through `initialName`.
//
// THE SEND IS THE DIALOG'S OWN (the CreateInstructionDialog posture,
// T-185/D-309 — D-341 reading 1): the confirmed save validates the
// §6.9 name rule client-side (trimmed 1–200 characters, one line, no
// NUL — one catalog message, the demo's save-time check), sends
// `heading_create`/`heading_update` through the store, closes with
// 'save' on success (the tree re-trued by the store action's reload or
// fold) and maps a refusal to the field (the §6.9 `name` arm renders
// the same inline message) or the UI-011 error region ('level',
// 'parent', 'id' name no dialog field) — the window stays open, nothing
// stored. The saving latch rests the fields and the buttons and holds
// Esc (rule 7's one guarded region). Enter in the name field saves
// (the demo's own Enter handler).
//
// The .ps-field/.ps-input/.ps-error/.ps-hint styles live in
// src/styles/form.css (the shared form primitives).
import { computed, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import { useLibraryStore } from '../../stores/library/store'
import type { AppErrorWire } from '../../ipc'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<HeadingPayload, HeadingResult>
}>()

const { t } = useI18n()

const library = useLibraryStore()

const titleId = useId()
const nameId = useId()
const nameErrorId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): HeadingPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('HeadingDialog mounted while not open')
  return value
})

const title = computed(() => {
  const value = payload.value
  if (value.mode === 'rename') return t('library.heading.titleRename')
  return value.parentName === undefined
    ? t('library.heading.titleAdd')
    : t('library.heading.titleAddUnder', { name: value.parentName })
})

/** The rename arm's prefill; the add arm starts empty. */
const initialName = computed(() =>
  payload.value.mode === 'rename' ? payload.value.initialName : '',
)

/** The name field's live draft (the rename prefill lands at mount). */
const nameDraft = ref(initialName.value)

/** The name field's element — the rename arm's select-on-open (the
 *  demo's openHeadingDialog focus+select: renaming starts with the
 *  current name SELECTED, so typing replaces it — the round-1 P3-5
 *  prototype-parity fix). */
const nameField = useTemplateRef<HTMLInputElement>('nameField')
onMounted(() => {
  if (payload.value.mode === 'rename') {
    nameField.value?.select()
  }
})

/** True while the confirmed save is in flight — the whole window is
 *  one guarded region (rule 7): the fields rest with Save and Cancel,
 *  Esc is held. */
const saving = ref(false)

/** The refused send's unfielded envelope (the UI-011 region's). */
const unsentError = ref<AppErrorWire | null>(null)

/**
 * The §6.9 heading-name verdict for the draft (D-341 reading 7):
 * non-null — the catalog message key for the inline field error;
 * null — the draft is sendable. The rules are the table 6.9 row plus
 * its NUL extension: trimmed length 1–200, one line, no NUL. The
 * backend stays the authority — this gate only keeps an invalid send
 * from leaving the window.
 */
const nameVerdict = computed((): string | null => {
  const trimmed = nameDraft.value.trim()
  if (trimmed.length < 1 || trimmed.length > 200) return 'library.heading.errName'
  if (trimmed.includes('\n')) return 'library.heading.errName'
  if (trimmed.includes('\0')) return 'library.heading.errName'
  return null
})

/** The rendered field error: a refused send's `name` arm maps onto the
 *  same message; cleared by the next save attempt and by any edit (a
 *  refusal describes a send — the user editing is the fix in motion). */
const fieldError = ref(false)
watch(nameDraft, () => {
  fieldError.value = false
})
const nameError = computed((): string | null =>
  fieldError.value ? (nameVerdict.value ?? 'library.heading.errName') : null,
)

/** The window's error region: the refused send's envelope when it
 *  names no dialog field (UI-011). */
const regionError = computed((): AppErrorWire | null => unsentError.value)

/**
 * Maps one refused send onto the window's surfaces: the §6.9 `name`
 * arm renders the inline field error; anything else ('level',
 * 'parent', 'id' — no dialog field of this window) lands in the
 * error region. A null envelope (a non-contract rejection) shows
 * nothing presentable — the landed T-193 treatment.
 */
function mapRefusal(failure: AppErrorWire | null): void {
  if (failure === null) return
  if (failure.code === 'E_VALIDATION' && failure.params['field'] === 'name') {
    fieldError.value = true
    return
  }
  unsentError.value = failure
}

/**
 * The confirmed save (the demo's save-click validation — preventing
 * it keeps the dialog open with the inline error): the §6.9 gate
 * first, then the payload's arm — `heading_create` (name, level,
 * parent) or `heading_update`'s rename (the trimmed name; the
 * backend trims and folds, the §6.9 authority is its own, D-296
 * reading 3). A success closes with 'save' — the tree is already
 * re-trued by the store action's reload/fold; a refusal maps and
 * stays.
 */
async function onSave(): Promise<void> {
  if (saving.value) return
  if (nameVerdict.value !== null) {
    fieldError.value = true
    return
  }
  saving.value = true
  try {
    unsentError.value = null
    fieldError.value = false
    const value = payload.value
    const name = nameDraft.value
    const outcome =
      value.mode === 'add'
        ? await library.createHeading(name, value.level, value.parentId)
        : await library.renameHeading(value.headingId, name)
    if (!outcome.ok) {
      mapRefusal(outcome.error)
      return
    }
    props.dialog.hide('save')
  } finally {
    saving.value = false
  }
}

/** Enter in a one-line input saves (the demo's own Enter handler —
 *  the implicit submitter would be Cancel). The form-level keydown
 *  sees bubbled events and filters the target. */
function onFormKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'text') return
  event.preventDefault()
  fireAndForget(onSave())
}

/** The Esc guard: holds only while a save is in flight (rule 7). */
const beforeClose = (): boolean => !saving.value

/** The Cancel button's close path (rests while a save is in flight —
 *  the same guarded region). */
function closeFromCancel(): void {
  if (saving.value) return
  props.dialog.hide('cancel')
}

/** The close event's raw result mapped onto the typed union (Esc and
 *  programmatic closes arrive as ''). */
const onClose = (raw: string): void => props.dialog.hide(toResult<HeadingResult>(raw))
</script>

<template>
  <!-- T-549/D-485: anchor at the document root — WebKitGTK's aria-modal
       pruning drops a top-layer dialog whose DOM anchor sits inside the
       grid's subtree (the live-desktop walk; app-level anchors expose). -->
  <Teleport to="body">
    <BaseModal
      :open="props.dialog.open"
      :labelled-by="titleId"
      :error="regionError"
      :before-close="beforeClose"
      @close="onClose"
    >
      <form method="dialog" novalidate @keydown="onFormKeydown">
        <h2 :id="titleId">{{ title }}</h2>
        <div class="ps-field">
          <label class="field-label" :for="nameId">{{ t('library.heading.nameLabel') }}</label>
          <!-- The save-in-flight freeze (T-507/D-447): `readonly`, not a
               native disable — the form's Enter-save path keeps the
               focus IN this input while `saving` flips, and a disabled
               input would drop it to body; the input stays focusable,
               edits blocked natively, the rest announced. -->
          <input
            :id="nameId"
            ref="nameField"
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
            <span class="visually-hidden">{{ t(nameError) }}</span>
            <span aria-hidden="true">{{ t(nameError) }}</span>
          </p>
        </div>
        <p class="ps-hint">
          <span class="visually-hidden">{{ t('library.heading.hint') }}</span>
          <span aria-hidden="true">{{ t('library.heading.hint') }}</span>
        </p>
        <div class="modal-actions">
          <!-- Both action buttons rest while a save is in flight (rule
               7's one guarded region) — the announced rest (T-507/D-447,
               the D-437 idiom): the handlers' own guards block, the
               focusable element is the same element before, during and
               after the send. -->
          <button
            type="button"
            class="btn btn-ghost"
            :class="{ 'btn-resting': saving }"
            :aria-disabled="saving || undefined"
            @click="closeFromCancel"
          >
            {{ t('library.heading.cancel') }}
          </button>
          <button
            type="button"
            class="btn btn-primary"
            :class="{ 'btn-resting': saving }"
            :aria-disabled="saving || undefined"
            @click="onSave"
          >
            {{ t('library.heading.save') }}
          </button>
        </div>
      </form>
    </BaseModal>
  </Teleport>
</template>
