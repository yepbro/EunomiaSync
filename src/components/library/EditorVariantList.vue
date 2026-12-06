<script setup lang="ts">
// The instruction editor's left pane (T-365, UI-003, LIB-009…016; the
// Add/Make-main actions are T-193's): the mock-up's #ie-variants aside
// (docs/prototype/index.html 2557–2586) with the variant rows app.js
// builds in renderVariantList (app.js ~1785–1860). Every row state is
// data-derived: the main variant first with its badge (LIB-021), an
// empty body marked with the matrix's dashed .empty-mark and a dimmed
// name (LIB-014/D-13, T-191) whose state also rides the accessibility
// tree — the mark is aria-hidden decoration and a title attribute
// alone is not a reliable announcement, so the empty row's button
// carries a visually-hidden "(empty variant)" suffix (the MAIN-006
// matrix-row idiom); the row itself stays enabled — an empty variant
// can be assigned (LIB-015, D-13: it counts as assigned); the "Make
// main" star is disabled for the current main and for a variant with
// no name or no body — the body emptiness consumed from the row's own
// flag, never re-derived from the text (LIB-036's UI gate); Delete is
// disabled for the main variant with the "Make another variant main
// first" hint (LIB-024) — and that hint is NOT rendered when the
// instruction has only the main variant (the owner ruling D-207: no
// alternative text, the button stays disabled all the same).
//
// The rows key by the variant ID (R5, the 2026-11-26 review): the
// selection the dialog holds is the id, so adding and removing
// variants cannot shift it — the row's `aria-pressed` compares ids,
// and the v-for's key is the id (a display name is not an identity,
// the R3 rule). The component is behavior-free: it emits the row's
// select, make-main, delete intents and the Add pair's source, and the
// dialog owns the writes (the store's variant commands). The Delete
// button emits the row's delete intent (T-194): the dialog owns the
// confirmation and the store's deleteVariant; the button's disabled
// gates are the landed LIB-024/D-207 display rules.
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

/** One derived row of the variant list (the dialog derives the rows
 * from the store's instruction row, the selected row's live draft
 * overlaid). No text field: emptiness is the row's flag — a text
 * re-derivation here is unconstructible by type (the T-191 split made
 * structural). */
export type EditorVariantRow = {
  /** The variant's row id — the selection's identity (R5) and the
   * make-main intent's address. */
  readonly id: string
  readonly name: string
  readonly main: boolean
  /** No body (LIB-014/D-13): the wire's own verdict for a stored row;
   * the selected row's live draft overlays it in the dialog. */
  readonly isEmpty: boolean
}

/** The Add pair's source (LIB-017: a copy of the main one or empty) —
 * the wire's own `VariantSource` vocabulary. */
export type VariantAddSource = 'copy_main' | 'empty'

const props = defineProps<{
  /** The rows in display order — the main variant is always first. */
  readonly variants: readonly EditorVariantRow[]
  /** The selected row's id (the dialog's local state — R5). */
  readonly selectedId: string
  /** Rests the rows' controls while the dialog's save is in flight
   * (the rule 7 region: a click here would re-key the drafts under a
   * write, and a make-main fold could order against it). SINCE
   * T-507/D-447 the rest is the ANNOUNCED state — the controls keep
   * focusability (`aria-disabled`), the dialog's own emit guards
   * block the action; only the STRUCTURAL star/delete arms stay
   * natively disabled. */
  readonly saving?: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  makeMain: [id: string]
  delete: [id: string]
  add: [source: VariantAddSource]
}>()

const { t } = useI18n()

const listLabelId = useId()
const addLabelId = useId()

/** LIB-036: a variant with no name or no body cannot become main.
 * The body emptiness is the row's D-13 flag — the same fact the row
 * displays — so the gate consumes the flag and cannot drift from it
 * into a second local derivation (round-1 review: `row.text === ''`
 * here would fork the emptiness semantics; the flag is the one source
 * the dialog derives). The name arm reads the row's name — for the
 * selected row that is the dialog-overlaid live draft, so the gate
 * follows typing (LIB-036's "live"); stored names are never empty
 * (§6.9), so the arm bites only on the draft. */
const isStarBlocked = (row: EditorVariantRow): boolean =>
  row.main || row.name.trim() === '' || row.isEmpty

/** The star's tooltip/accessible name: the current main keeps its
 * badge (the demo's "Already the main variant"), an empty variant
 * names the reason, a filled one offers the action. */
const starTitle = (row: EditorVariantRow): string => {
  if (row.main) return t('library.editor.makeMainAlready')
  if (isStarBlocked(row)) return t('library.editor.makeMainEmpty')
  return t('library.editor.makeMain', { name: row.name })
}

/** LIB-024: the main variant's Delete is disabled with the hint —
 * except when it is the only variant, where D-207 hides the hint
 * entirely (no alternative text; the action name stays for screen
 * readers, the reason does not). */
const deleteTitle = (row: EditorVariantRow): string | undefined => {
  if (props.variants.length === 1) return undefined
  if (row.main) return t('library.editor.deleteMainHint')
  return t('library.editor.deleteVariant', { name: row.name })
}

/** The Delete button's accessible name: the hint when it is the
 * disabled main's tooltip, the action name otherwise. */
const deleteLabel = (row: EditorVariantRow): string =>
  row.main && props.variants.length > 1
    ? t('library.editor.deleteMainHint')
    : t('library.editor.deleteVariant', { name: row.name })

const isDeleteDisabled = (row: EditorVariantRow): boolean => row.main || props.variants.length === 1

/** The row select buttons' list element (the expose queries it live —
 * a cached button array would go stale on the next fold's re-render,
 * and a miss would drop focus to body). */
const listEl = useTemplateRef<HTMLDivElement>('listEl')

/**
 * Moves focus to a row's select button — the seam the dialog uses
 * after a make-main fold: the star that launched the action becomes
 * disabled by it, and focus must not drop to body (the demo's own
 * refocus of the now-disabled star is a browser no-op). The query is
 * live: the rows the fold just replaced are the ones searched.
 */
function focusRow(id: string): void {
  const buttons = listEl.value?.querySelectorAll<HTMLButtonElement>('.ie-variant-item')
  if (buttons === undefined) return
  for (const button of buttons) {
    if (button.dataset.variantId === id) {
      button.focus()
      return
    }
  }
}

defineExpose({ focusRow })
</script>

<template>
  <aside class="ie-variants" :aria-label="t('library.editor.variantsLabel')">
    <span :id="listLabelId" class="field-label">{{ t('library.editor.variantsLabel') }}</span>
    <div ref="listEl" class="ie-variant-list" role="group" :aria-labelledby="listLabelId">
      <div v-for="row in variants" :key="row.id" class="ie-variant-row">
        <!-- The row select (T-507/D-447): the in-flight rest is the
             announced state, never a native disable — the select kept
             no disabled dim before, so no class rides the rest; the
             dialog's onSelect guard blocks the activation. -->
        <button
          type="button"
          :data-variant-id="row.id"
          :class="row.isEmpty ? 'ie-variant-item ie-variant-empty' : 'ie-variant-item'"
          :aria-pressed="row.id === props.selectedId"
          :title="row.isEmpty ? t('library.editor.variantEmptyTitle') : row.name"
          :aria-disabled="props.saving || undefined"
          @click="emit('select', row.id)"
        >
          <span v-if="row.isEmpty" class="empty-mark" aria-hidden="true"></span>
          <span class="ie-variant-label">{{ row.name }}</span>
          <!-- The badge's text duplicates the main row's fixed "Main"
               label in the accessibility tree ("Main Main"); the name
               is the accessible fact, the badge the visual one. -->
          <span v-if="row.main" class="ie-main-badge" aria-hidden="true">{{
            t('library.editor.mainVariantName')
          }}</span>
          <span v-if="row.isEmpty" class="visually-hidden">{{
            t('library.editor.variantEmptyMark')
          }}</span>
        </button>
        <!-- The star and delete split their arms honestly (T-507/D-447):
             the STRUCTURAL block (LIB-036's star gate, LIB-024's main
             delete) stays the native disable with its hint copy, the
             in-flight rest is the announced state with the dim class. -->
        <button
          type="button"
          class="cell-icon cell-icon--main"
          :class="{ 'cell-icon-resting': props.saving }"
          :disabled="isStarBlocked(row)"
          :title="starTitle(row)"
          :aria-label="starTitle(row)"
          :aria-disabled="props.saving || undefined"
          @click="emit('makeMain', row.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"
            />
          </svg>
        </button>
        <button
          type="button"
          class="cell-icon cell-icon--delete"
          :class="{ 'cell-icon-resting': props.saving }"
          :disabled="isDeleteDisabled(row)"
          :title="deleteTitle(row)"
          :aria-label="deleteLabel(row)"
          :aria-disabled="props.saving || undefined"
          @click="emit('delete', row.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
            />
          </svg>
        </button>
      </div>
    </div>
    <div class="ie-add-variant">
      <span :id="addLabelId" class="field-label">{{ t('library.editor.addLabel') }}</span>
      <div class="ie-add-row" role="group" :aria-labelledby="addLabelId">
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': props.saving }"
          :title="t('library.editor.addCopyTitle')"
          :aria-disabled="props.saving || undefined"
          @click="emit('add', 'copy_main')"
        >
          {{ t('library.editor.addCopy') }}
        </button>
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': props.saving }"
          :title="t('library.editor.addEmptyTitle')"
          :aria-disabled="props.saving || undefined"
          @click="emit('add', 'empty')"
        >
          {{ t('library.editor.addEmpty') }}
        </button>
      </div>
    </div>
  </aside>
</template>
