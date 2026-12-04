<script lang="ts">
// The shared confirmation renderer's contract (T-150, UI-010, NFR-021).
// The architectural review (2026-11-26, M1) ruled ONE component instead
// of nearly identical confirm dialogs (UnsavedChanges, HideInstruction,
// HeadingDelete, RestoreVariant, VariantDelete, BulkConfirm, ArchiveProject,
// RestoreProject, RemoveExclusion, and the matrix cell's
// CustomDeleteDialog since T-188); this file is that renderer. The
// wrappers stay the call sites with their own dialog contracts (the T-149
// owner rule keeps every confirm window local to its owner — none of the
// nine is a useDialogs kind today, so nothing enters AppDialogs); their
// adoption cards map each wrapper's payload onto this one through a thin
// wrapper that composes its catalog strings into a ConfirmPayload. The
// wrappers' domain results ('archive', 'delete', 'hide', 'keep'…) map onto
// the canonical arms at the same seam: the wrapper keeps its owner-facing
// Dialog<OwnPayload, OwnResult> contract and translates hide(toResult(raw))
// — the canonical union below stays the renderer's own.
//
// The payload carries the finished copy (title, message, labels — the
// caller's `t()` results; the renderer owns no catalog copy of its own)
// plus the confirm button's tone. The name-confirmation mode (UI-010's
// "typing the name" archive dialog — the type-to-confirm gate is T-165's
// card) is payload-driven: `confirmName` — the exact string to match —
// with `nameLabel` for the field (the two travel together; the union
// below makes a half-specified mode a compile error at the call site).
// The field itself and its disabled-until-match gate live HERE, not in
// a slot: the acceptance pins the gate on this component, and a slot-
// supplied field would move it into the consumer's markup (the reading
// is recorded in DECISIONS.md; the #name-field slot below still allows
// a consumer to replace the field while the gate stays here).
//
// Results are the canonical forms (T-149 point 5): 'confirm' | 'cancel'
// plus 'close' for Esc (toResult maps BaseModal's raw '' onto it).
export type ConfirmTone = 'danger' | 'primary'
export type ConfirmResult = 'confirm' | 'cancel' | 'close'
export type ConfirmPayload = {
  /** The window's title (the accessible name, via labelledBy). */
  readonly title: string
  /**
   * The explanation line (NFR-021: the dialog explains what will
   * happen). The #message slot replaces it when a call site composes
   * richer content (VariantDelete's question + count line); the slot
   * arm renders in a div — block content must not nest in a <p>.
   */
  readonly message?: string
  /** The confirming action's label. */
  readonly confirmLabel: string
  /** The second button's label (usually Cancel; UnsavedChanges shows
   * "Keep editing" — the renderer owns no fixed copy). */
  readonly cancelLabel: string
  /** The confirm button's tone: destructive (btn-danger) or the
   * primary-action arm (btn-primary). */
  readonly tone: ConfirmTone
} & (
  | { readonly confirmName: string; readonly nameLabel: string }
  | { readonly confirmName?: undefined; readonly nameLabel?: undefined }
)
</script>

<script setup lang="ts">
// The renderer's body (T-150) on the T-149 dialog contract: BaseModal
// driven by the owner's Dialog object, exactly like the nine wrappers —
// the wrappers' markup minus the per-dialog copy, which arrives through
// the payload. The name-confirmation arm adds the demo's own behaviors
// the wrappers' skeleton stage left out: the typed-name gate (the demo
// compares trimmed: app.js ~3292 — made symmetric here for a shared
// renderer) and Enter-in-the-field confirming through the confirm
// button (a form's implicit submission picks the FIRST submit button —
// Cancel; HTML Standard §4.10.21.2 — so the keydown is preventDefaulted
// and forwarded, the demo's own Enter handling, app.js ~3295).
import { computed, ref, useId, useSlots, useTemplateRef, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import { toResult, type Dialog } from './useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<ConfirmPayload, ConfirmResult>
}>()

defineSlots<{
  /** Replaces the payload's message line with composed content. */
  message?: () => unknown
  /** Replaces the name field's input. The consumer MUST bind
   * `inputId` onto its input (the visible label's for/id pair), bind
   * `value` as the field's value (it tracks the gate's state), call
   * `update` on every input event, and route Enter through `onEnter`
   * (the gated confirm path — an unhandled Enter would submit through
   * the Cancel button). */
  'name-field'?: (slotProps: {
    readonly value: string
    readonly update: (value: string) => void
    readonly inputId: string
    readonly onEnter: (event: KeyboardEvent) => void
  }) => unknown
}>()

const slots = useSlots()

const titleId = useId()
const nameFieldId = useId()

const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton')

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): ConfirmPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ConfirmDialog mounted while not open')
  return value
})

/** The name-confirmation arm: the payload names the exact string. */
const nameMode = computed(() => payload.value.confirmName !== undefined)

/** The name field's value (each opening starts empty — see the watch). */
const typed = ref('')

const setTyped = (value: string): void => {
  typed.value = value
}

// Every opening starts from an empty field and a disabled confirm (the
// demo resets on open, app.js ~3285). A show() flips open and replaces
// the payload, so the reset keys on BOTH: the open flip covers a
// re-show of the SAME payload object (a reference change alone fires
// nothing), the payload change covers a re-show while open — a fresh
// question restarts the gate either way. (A re-show with the identical
// payload object while staying open produces no reactive signal at
// all; every caller constructs its payload inline, so the case has no
// owner — recorded here rather than smothered.) The owners
// mount-on-demand, so a fresh mount usually provides this anyway.
watch(
  () => [props.dialog.open, props.dialog.payload] as const,
  ([open, payloadNow], previous) => {
    if (!open || previous === undefined) return
    const [wasOpen, previousPayload] = previous
    if (!wasOpen || payloadNow !== previousPayload) setTyped('')
  },
)

/** The acceptance gate (UI-010): the confirm stays disabled until the
 * typed name matches. Both sides compare trimmed (the demo's trimmed
 * input, made symmetric so a padded target stays matchable), and the
 * gate FAILS CLOSED: an empty target would otherwise open the confirm
 * at rest, with nothing typed. */
const confirmDisabled = computed(() => {
  const exact = payload.value.confirmName
  if (exact === undefined) return false
  const target = exact.trim()
  return target === '' || typed.value.trim() !== target
})

/** The confirm button's tone class (btn-danger / btn-primary). */
const toneClass = computed(() => (payload.value.tone === 'danger' ? 'btn-danger' : 'btn-primary'))

/** Enter in the name field confirms (only when the gate allows): the
 * submission rides the confirm button, whose method="dialog" submit
 * closes the dialog natively with value="confirm". The keydown is
 * preventDefaulted here (not by a template modifier) so the same
 * handler serves the #name-field slot's consumer — an unhandled Enter
 * would submit through the form's first submit button, Cancel. */
const onNameEnter = (event: KeyboardEvent): void => {
  event.preventDefault()
  if (!confirmDisabled.value) confirmButton.value?.click()
}

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<ConfirmResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ payload.title }}</h2>
      <p v-if="payload.message !== undefined && slots.message === undefined" class="modal-text">
        <!-- The message's parity pair (D-492, the `<time>`-fact
             shape): the visually-hidden span carries the full text —
             the bridge's name for this block — and the visible twin is
             aria-hidden so a healthy engine reads the line exactly
             once. A bare paragraph here exposes empty on WebKitGTK
             (D-485 fact 3). -->
        <span class="visually-hidden">{{ payload.message }}</span>
        <span aria-hidden="true">{{ payload.message }}</span>
      </p>
      <div v-else-if="slots.message !== undefined" class="modal-text">
        <slot name="message" />
      </div>
      <div v-if="nameMode" class="ps-field">
        <label class="field-label" :for="nameFieldId">{{ payload.nameLabel }}</label>
        <slot
          name="name-field"
          :value="typed"
          :update="setTyped"
          :input-id="nameFieldId"
          :on-enter="onNameEnter"
        >
          <input
            :id="nameFieldId"
            v-model="typed"
            class="ps-input"
            type="text"
            autocomplete="off"
            @keydown.enter="onNameEnter"
          />
        </slot>
      </div>
      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ payload.cancelLabel }}</button>
        <button
          ref="confirmButton"
          value="confirm"
          class="btn"
          :class="toneClass"
          :disabled="confirmDisabled"
        >
          {{ payload.confirmLabel }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
