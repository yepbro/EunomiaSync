<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
// SINCE T-183 (D-347 reading 10) the contract is the served world's:
// the project options are the identity trio plus the availability fact
// (T-450; the identity rides the id, never the display name —
// actions.ts's identity rule), the
// variant choices carry the wire's id with `null` = the main row (the
// wire's own active-main selector, D-314's posture — one field for one
// fact), and the two answers the flow needs — the checked project ids
// and the picked variant — ride v-model (the ScanDialog posture). The
// dialog stays presentational: no sends inside, the flow's composable
// derives and sends at close.

/** One variant choice of the single-instruction block. */
export type BulkVariantChoice = {
  /** The wire's variant id; `null` names the main variant (the
   *  active-main selector — the flow sends the wire's null, never a
   *  main id that could go stale). */
  readonly id: string | null
  /** The option's display name. */
  readonly name: string
}

/** One project option of the multi-select: the column's identity trio
 *  plus the availability fact (T-450) — the marking explains why a
 *  checked row will not enter the send; the derivation stays the
 *  flow's own truth at apply time. */
export type BulkProjectOption = {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly unavailable: boolean
}

export type BulkAssignPayload = {
  /** The projects to multi-select, the column order. */
  readonly projects: readonly BulkProjectOption[]
  /** The variant choices; rendered only for one selected row (the main
   *  choice rides first — the demo's display shape). */
  readonly variants?: readonly BulkVariantChoice[]
}
export type BulkAssignResult = 'cancel' | 'apply' | 'close'
</script>

<script setup lang="ts">
// The bulk-assign dialog (T-364, §7.4 bulk operations, UI-002): the
// mock-up's #bulk-dialog (docs/prototype/index.html 2770–2790) on the
// T-149 dialog contract — BaseModal driven by the owner's Dialog
// object. The project multi-select rows (label.ps-check-row.bulk-row
// with the color dot) and the single-row variant radio block are the
// mock-up's markup facts (the rows app.js builds in openBulkDialog,
// app.js 979–1019). All data arrives through the payload: `projects`
// (the column order) and `variants` (shown only when exactly one
// instruction row is selected — absent hides the block). SINCE T-183
// the two answers ride v-model: `selection` holds the checked project
// ids (the owner reads them at the close — the ScanDialog posture),
// `variantId` the picked radio with the MAIN choice as the default
// (`null` — the wire's own selector; the demo's "first radio checked"
// becomes "the main checked", the same visual fact). The Apply/Cancel
// buttons remain the dialog's own method="dialog" return values,
// re-emitted as the typed result; the assignment flow is the shell
// composable's (useBulkAssignFlow, T-183). The .ps-field/.ps-check-row
// styles live in src/styles/form.css (the shared form primitives).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<BulkAssignPayload, BulkAssignResult>
}>()

/** The checked projects' ids (the owner's model, the ScanDialog posture). */
const selection = defineModel<readonly string[]>('selection', { required: true })

/** The picked variant's wire id; `null` = the main (the default). */
const variantId = defineModel<string | null>('variantId', { required: true })

const { t } = useI18n()

const titleId = useId()
const variantGroupName = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): BulkAssignPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('BulkAssignDialog mounted while not open')
  return value
})

const hasVariants = computed(() => (payload.value.variants?.length ?? 0) > 0)

/** The selection's membership set — the checkbox render reads it O(1)
 *  (the ScanDialog idiom). */
const selectionSet = computed(() => new Set(selection.value))

const optionLabel = (choice: BulkVariantChoice): string =>
  choice.id === null ? t('matrix.bulk.mainVariantLabel') : choice.name

/** Toggles one project in the selection model (the checkbox's change). */
const onProjectToggle = (id: string, event: Event): void => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  selection.value = target.checked
    ? [...selection.value, id]
    : selection.value.filter((member) => member !== id)
}

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<BulkAssignResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" :labelled-by="titleId" @close="onClose">
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('matrix.bulk.title') }}</h2>
      <p class="modal-text">{{ t('matrix.bulk.text') }}</p>

      <fieldset class="ps-field">
        <legend class="field-label">{{ t('matrix.bulk.projectsLegend') }}</legend>
        <div class="bulk-projects">
          <label
            v-for="project in payload.projects"
            :key="project.id"
            class="ps-check-row bulk-row"
            :class="{ 'bulk-row--unavailable': project.unavailable }"
          >
            <input
              type="checkbox"
              :value="project.id"
              :checked="selectionSet.has(project.id)"
              @change="onProjectToggle(project.id, $event)"
            />
            <span class="proj-color" :style="{ '--c': project.color }" aria-hidden="true"></span>
            <span>{{ project.name }}</span>
            <!-- The unavailable marking (T-450): the column header's own
                 circle-slash and sr text (the same `subUnavailable` key)
                 explain why a checked row will not enter the send — the
                 checkbox stays live, the apply-time derivation is the
                 truth. -->
            <svg
              v-if="project.unavailable"
              class="ic bulk-off-icon"
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5" />
              <path
                d="M4.6 11.4l6.8-6.8"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
              />
            </svg>
            <span v-if="project.unavailable" class="visually-hidden">{{
              t('matrix.header.subUnavailable')
            }}</span>
          </label>
        </div>
      </fieldset>

      <div v-if="hasVariants" class="ps-field">
        <span class="field-label">{{ t('matrix.bulk.variantLabel') }}</span>
        <div class="bulk-variants">
          <label
            v-for="choice in payload.variants"
            :key="choice.id ?? 'main'"
            class="ps-check-row bulk-row"
          >
            <!-- v-model rides the wire id: `null` (the main row) is the
                 model's default, so the main renders checked — the
                 demo's "first radio checked" fact with the served
                 semantics (the wire's own selector). -->
            <input v-model="variantId" type="radio" :name="variantGroupName" :value="choice.id" />
            <span>{{ optionLabel(choice) }}</span>
          </label>
        </div>
      </div>

      <div class="modal-actions">
        <button value="cancel" class="btn btn-ghost">{{ t('matrix.bulk.cancel') }}</button>
        <button value="apply" class="btn btn-primary">{{ t('matrix.bulk.apply') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
