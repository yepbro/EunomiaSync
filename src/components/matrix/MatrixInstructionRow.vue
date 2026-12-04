<script setup lang="ts">
// One instruction row of the matrix (T-364, MAIN-001/MAIN-006…009,
// MAIN-015…023, LIB-005…007): the mock-up's instruction-row markup
// (docs/prototype/index.html, e.g. 401–488 for a plain row, 1101–1121
// for a hidden one, 1375–1391 for an empty instruction) as a component
// — the row-selection checkbox, the name cell (edit pencil, hide/
// restore eye, empty mark, variant chip, hidden chip) and one
// MatrixCell per project column; the eye's flow is the SINCE T-182
// paragraph below. SINCE T-169 (the virtualized grid) the row renders
// its CELLS — a fragment of `div` ARIA-grid twins of the old `td`/`th`;
// the grid's row element owns the positioned row box, the row-level
// classes (row-hidden) and the aria-rowindex, so this component
// receives the project COLUMN WINDOW (only the visible columns, each
// with its absolute index and content x) instead of the whole project
// list.
// SINCE T-170 the row's facts are the structural MatrixInstructionTree
// (tree.ts): the depth ceiling is lifted to the domain's full range —
// the indent is the owning heading's depth + 1 (ALG-021) whatever the
// data model above serves.
// SINCE T-171 (LIB-001/008, D-307) the row renders its OWN FACTS when
// the row carries them — the variant count (the served `variantCount`
// fact, falling back to `variants.length` on the seed rows — equal on
// the wire's read), the creation/change dates (compact day-month
// visible, the full UI-020 form in the tooltip AND the sr label — the
// D-305 round-1 P2-1 parity pattern; the `<time datetime>` attribute
// carries the served ISO verbatim) and the colored project chips (the
// served labels verbatim — backend-derived, never recomputed here; the
// dot resolves the DB-040 member through the `--proj-<member>` tokens).
// The seed rows carry none of the optional facts, so the demo renders
// byte-compatibly (the T-170 icon precedent; D-307 reading 1). The two
// name-wrap arms merged into one so the chip and the facts render on
// the empty-instruction arm too (D-307 reading 4 — LIB-001's sentence
// covers every row; the seed's empty rows carry `variants: []`, so the
// demo shows no chip there either way).
// The `row-hidden` styling keys on the row's own flag the grid puts
// on the row element. CONTAINER-AGNOSTIC: props in, one row's cells
// out — the script never touches the DOM order.
// SINCE T-182 (MAIN-012…014, LIB-005…007, UI-010, D-334) the row
// carries the hide/restore eye button — the demo's own slot, .name-wrap
// immediately after the edit pencil (docs/prototype/app.js
// initHideButtons) — and its flow: a visible row's eye asks through the
// shared renderer behind HideInstructionDialog (the row is the flow's
// owner, the T-149 rule as T-184 applied it to the header; the window
// mounts v-if and anchors at the document root — its own Teleport,
// T-549/D-485), the confirmed result sends instruction_hide through
// the ONE MatrixActions object; a hidden row's eye sends
// instruction_restore DIRECTLY (MAIN-013's own sentence: "without
// confirmation"). The sends are live exactly when the row carries the
// served id (the T-171 facts posture — the seed rows omit it and the
// button renders inert); a carried id without the actions provider is
// a mount-time wiring error (the inject throws — the T-173 loudness).
// The outcome is fire-and-forget at the store layer (the family's
// quiet posture, D-314 P2-5): a wire refusal — the
// restore-into-taken-name arm, a stale id — leaves the row and the
// count untouched, and SINCE T-434/D-439 the refusal RECORDS into the
// store's writeError for the grid's region alert (the family's
// UI-011 surface). The confirmed id snapshots at ask time
// (confirm-what-you-saw — the header's pendingBulk posture). SINCE
// T-433 (D-437) the sends carry the family's silent re-entry latch
// (the cell's toggleInFlight shape, D-314 P2-4, at the row's scale):
// a second activation while a send is out re-opens nothing and
// re-sends nothing — and the button NEVER goes disabled on the send,
// the focus stays where the keyboard user left it (the ruling).
import {
  computed,
  inject,
  onBeforeUnmount,
  ref,
  watch,
  type CSSProperties,
  useTemplateRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixCell from './MatrixCell.vue'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import HideInstructionDialog from './HideInstructionDialog.vue'
import type { HideInstructionResult } from './HideInstructionDialog.vue'
import { injectMatrixActions } from '../../stores/matrix/actions'
import { FloatingLayerKey, useFloatingLayer } from './floating'
import { useDialog } from '../ui/useDialog'
import { NONE_CELL } from '../../stores/library/types'
import type { Assignment, AssignmentCell } from '../../stores/library/types'
import type { MatrixProject } from '../../stores/projects/types'
import { projectToken } from '../../stores/matrix/ui'
import { isProjectColor } from '../../lib/project-colors'
import { fireAndForget } from '../../lib/fire-and-forget'
import { formatDateTime, formatDayMonth } from '../../date'
import { chipWindow as stripWindow } from './grid-metrics'
import type { MatrixInstructionTree } from './tree'

/** One visible project column as the grid hands it to the row. */
export type GridColumn = {
  /** The column's project — the served `ProjectColumn` in the live
   *  app (the store feed since T-511), the seed demo's `Project` in
   *  the gallery and the specs (the MatrixProject union). */
  readonly project: MatrixProject
  /** The column's index in the VISIBLE list (0-based, after the
   *  pinned pair) — absolute only while no project is filtered away
   *  (since T-180/D-316 the filter shortens the list; the ARIA
   *  numbering stays truthful because aria-colindex is the
   *  visible-list position and aria-colcount the visible count). */
  readonly index: number
  /** The column's content x (the absolute-positioned cell's left). */
  readonly x: number
}

const props = defineProps<{
  /** The instruction row: the tree facts (name, indent depth, the
   *  empty/hidden/variants facts the name cell renders) plus the
   *  optional LIB-001 facts (the count, the dates, the chips). */
  readonly row: MatrixInstructionTree
  /** The visible project columns (the grid's window), in column
   *  order — one MatrixCell each. */
  readonly columns: readonly GridColumn[]
  /** This row's cells keyed by the serving world's own token — the
   *  served world's ids (the library store's sparse `AssignmentCell`
   *  matrix, resolved per column through `projectToken`), the seed
   *  demo's names (its full `Assignment` matrix). Both cell shapes
   *  ride the union; a pair no cell holds renders the world's honest
   *  none (the store's `NONE_CELL` in the served world, the demo's
   *  none cell in its own — the seed matrix is full by posture, so
   *  that default is defensive). */
  readonly rowAssignments: Readonly<Record<string, Assignment | AssignmentCell>>
  /**
   * The grid's roving-focus identity (T-175, D-329 reading 2): the
   * ONE focused cell as { row, column } name tokens, passed by the
   * grid to EVERY row it renders. Absent on bare mounts (the specs,
   * the DEV showcases) — the cells then get no focus fact at all (no
   * tabindex attribute, the pre-T-175 markup). Present, each cell of
   * this row learns true (this row + this column) or false.
   */
  readonly focusCell?: { readonly row: string; readonly column: string }
  /**
   * The row-selection fact (T-183, §7.4 bulk operations, D-347
   * reading 3): true while the row's token is in the ui owner's
   * `selectedRowIds`. Absent on bare mounts (the T-171 optional-facts
   * posture) — the checkbox then renders unchecked and dead, the
   * pre-T-183 markup. The grid owns the set (it holds the ui owner);
   * this row stays container-agnostic: props in, the toggle event out.
   */
  readonly selected?: boolean
  /**
   * The keyboard move pair's disable facts (T-495, LIB-003/004,
   * D-441): the grid's per-row plan facts (row-move.ts) — a direction
   * with no plan (a structural boundary, or the seed world's missing
   * ids) renders disabled, the structural-deadness class (D-437
   * reading 1); the send itself is the GRID's dispatch (the lists
   * live there), not this fragment's. Absent on bare mounts — both
   * directions disabled (the honest default: no plan facts, no act).
   */
  readonly moveUpDisabled?: boolean
  readonly moveDownDisabled?: boolean
}>()

/**
 * The row's events: the selection checkbox's toggle (the grid writes
 * the ui owner's set — the wholesale-replacement rule, a new Set per
 * write) and the keyboard move pair's requests (the grid dispatches —
 * the D-441 reading-4 posture). No listener on a bare mount is the
 * dead-markup posture (the optional prop's reading above).
 */
const emit = defineEmits<{
  'toggle-select': [selected: boolean]
  'move-up': []
  'move-down': []
}>()

/** The checkbox's change (the DOM's own guard — the input event). */
const onSelectChange = (event: Event): void => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  emit('toggle-select', target.checked)
}

const { t } = useI18n()

/**
 * LIB-001's count fact (D-307 reading 1): the served `variantCount`
 * wins when the row carries it; the seed rows fall back to
 * `variants.length` — the store types' own contract keeps them equal
 * on the wire's read ("equals `variants.length` on the wire's read").
 */
const variantCount = computed(() => props.row.variantCount ?? props.row.variants.length)

/**
 * The date facts (D-307 reading 3), computed once per fact: the exact
 * served ISO (the `<time datetime>` attribute — the deterministic test
 * oracle), the compact visible form (day-month through src/date) and
 * the full UI-020 string ("Created …" / "Changed …") that rides BOTH
 * the sighted tooltip and the visually-hidden label — the parity
 * pattern (a title alone is mouse-only). `null` — the fact is absent
 * (the seed rows; the served rows carry both stamps since T-444/D-403's
 * store widening and mapping): nothing renders. Formatting goes
 * through src/date with
 * its system defaults (UI-020: the system locale, local time with the
 * zone) — never hand-rolled here.
 */
const created = computed(() => {
  if (props.row.createdAt === undefined) return null
  return {
    iso: props.row.createdAt,
    compact: formatDayMonth(props.row.createdAt),
    full: t('matrix.row.createdFull', { date: formatDateTime(props.row.createdAt) }),
  }
})

/** The change-date fact — the same contract as `created`. */
const changed = computed(() => {
  if (props.row.updatedAt === undefined) return null
  return {
    iso: props.row.updatedAt,
    compact: formatDayMonth(props.row.updatedAt),
    full: t('matrix.row.changedFull', { date: formatDateTime(props.row.updatedAt) }),
  }
})

/** True while the row carries at least one optional fact — the facts
 *  group renders only then (the seed rows render none). */
const hasFacts = computed(
  () => created.value !== null || changed.value !== null || props.row.labels !== undefined,
)

/**
 * The chips' clip-window (T-557, D-487): the facts strip is a
 * non-scrollable clip (`overflow: hidden`, no wrap), so its visible
 * chips are exactly a PREFIX of the served order — the renderer
 * windows the served labels to that prefix and the strip's own clip
 * stays the boundary of record. The MODEL keeps the full served set:
 * `props.row.labels` passes the mapping verbatim and is never
 * truncated here (the owner ruling — full assignment delivery, no
 * cap, no counter); the window drops only what the strip already hid.
 */
const chips = computed(() => (props.row.labels === undefined ? [] : stripWindow(props.row.labels)))

/**
 * The chip dot's inline style: the DB-040 member resolved through the
 * `--proj-<member>` token. The wire's `color` is a plain string —
 * isProjectColor guards it; a miss sets no `--c` and the css rule's
 * own fallback (`var(--c, var(--ink-muted))` — the `.proj-color`
 * idiom) renders the muted gray (D-307 reading 5).
 */
const dotStyle = (color: string): CSSProperties | undefined =>
  isProjectColor(color) ? { '--c': `var(--proj-${color})` } : undefined

/**
 * The roving-focus fact for ONE of this row's cells (D-329 reading 2):
 * true when the grid's focused identity names this row and that
 * column; false for the row's other cells. Undefined on bare mounts
 * (no focus fact at all) — the undefined-vs-false split is what keeps
 * the bare cell's DOM attribute-free.
 */
const cellFocus = (columnName: string): boolean | undefined => {
  const focus = props.focusCell
  if (focus === undefined) return undefined
  return focus.row === props.row.name && focus.column === columnName
}

// --- The cell resolution (T-512/D-458): the served world's sparse
// --- id-keyed store matrix and the seed demo's full name-keyed one. ---

/** The seed world's defensive none cell (the demo matrix is FULL by
 *  posture — D-403 reading 4 — so this default never fires on a fed
 *  fixture; the shape must still be total). */
const SEED_NONE: Assignment = { state: 'none', dirty: false }

/**
 * The column's cell (the MatrixCell `assignment` prop): resolved by
 * the token law's own derivation — `projectToken` (ui.ts) keys the
 * record (`project.id ?? project.name`), and the same `'id' in
 * project` discrimination decides the world's default: a served
 * column's cell reads the id-keyed record (sparse: an absent pair is
 * the store's `NONE_CELL`); a seed project's cell reads the name-keyed
 * demo record (full by posture — the `SEED_NONE` default is
 * defensive). The two worlds never mix (App.vue feeds one matrix at a
 * time — the identity note's single-source law).
 */
const cellFor = (project: MatrixProject): Assignment | AssignmentCell => {
  const cell = props.rowAssignments[projectToken(project)]
  if ('id' in project) return cell ?? NONE_CELL
  return cell ?? SEED_NONE
}

/**
 * The cell's served id pair (the T-173/D-314 seam, fed since
 * T-512/D-458): the pair the cell's sends address the wire by, riding
 * BOTH props or NEITHER — a served row × a served column feeds both
 * (the mapping guarantees the row id, `ProjectColumn` always carries
 * one); any seed participant leaves the cell unfed and inert (the
 * T-173 unfed-seam posture), which is exactly the galleries' and the
 * mixed-fixture mounts' world. A REAL half feed inside the served
 * world stays MatrixCell's mount-time throw (the wiring-bug loudness).
 */
const cellIds = (
  project: MatrixProject,
): { instructionId: string; projectId: string } | undefined => {
  const instructionId = props.row.id
  const projectId = 'id' in project ? project.id : undefined
  if (instructionId === undefined || projectId === undefined) return undefined
  return { instructionId, projectId }
}

// --- The hide/restore flow (T-182, D-334): live exactly when the row
// --- carries the served id; the wiring loudness mirrors the cell's
// --- (a carried id without a provider is a mount-time error).
const rowActions = props.row.id === undefined ? undefined : injectMatrixActions()

/**
 * The flow's confirmation dialog (the T-149 owner rule — the row is
 * the component the flow starts from): mounted `v-if` while open.
 * The dialog anchors at the document root (its own Teleport,
 * T-549/D-485) — a top-layer dialog is position-safe at any anchor,
 * but WebKitGTK's aria-modal pruning exposes only the root-anchored
 * ones (the observed contrast; nested anchors untested).
 */
const hideAsk = useDialog<void, HideInstructionResult>()

/**
 * The arm the open ask stands over — the row id snapshot taken at
 * ask time (confirm-what-you-saw: the confirmed send carries exactly
 * the row the eye named, even if the store folds in between). A plain
 * variable on purpose — nothing here needs reactivity (the header's
 * `pendingBulk` posture).
 */
let pendingHideId: string | null = null

/**
 * The eye send's re-entry latch (T-433/D-437 — the family's silent
 * in-flight posture: the cell's toggleInFlight shape, D-314 P2-4, at
 * the row's one-send scale). Armed across BOTH send arms — the direct
 * restore below and the confirmed hide's watch send — and read first
 * by the click, so the stale-read double-send dies: a second
 * activation while a send is out re-opens no dialog and re-sends
 * nothing. A plain variable on purpose (the header's `locateInFlight`
 * posture): no template fact rides it, so no re-render belongs to it —
 * the floating-owner needle's recorded plain-mutable class. The button
 * itself never gains `disabled` on this state — the ruling keeps the
 * control focusable from before the send through the settle.
 */
let eyeInFlight = false

/**
 * The eye's arm (MAIN-012…013): a visible row asks (the send only
 * follows the confirmed result, the watch below); a hidden row sends
 * `instruction_restore` DIRECTLY — MAIN-013's own sentence ("Restore
 * is the same button, without confirmation"), UI-010's confirmed list
 * names hiding only. Unfed (the seed world: no id) the button stays
 * inert — the demo's native posture, the click writes nothing. The
 * latch is read before the seam so an in-flight send blocks the whole
 * arm, both postures (rule 7's whole-region shape).
 */
const onEyeClick = (): void => {
  if (eyeInFlight) return
  const id = props.row.id
  if (id === undefined || rowActions === undefined) return
  if (props.row.hidden) {
    eyeInFlight = true
    fireAndForget(
      rowActions.row.restore(id).finally(() => {
        eyeInFlight = false
      }),
    )
    return
  }
  pendingHideId = id
  hideAsk.show()
}

// The confirmation's answer (the T-149 contract: the owner inspects
// the typed result after the close). 'hide' sends the snapshot;
// 'cancel'/'close' drop it and clear the arm. The send arms the same
// latch the direct restore arms — a second ask cannot open while the
// confirmed send is out (the latch's whole-region read).
watch(
  () => hideAsk.open,
  (open) => {
    if (open) return
    const id = pendingHideId
    pendingHideId = null
    if (id === null || hideAsk.result !== 'hide' || rowActions === undefined) return
    eyeInFlight = true
    fireAndForget(
      rowActions.row.hide(id).finally(() => {
        eyeInFlight = false
      }),
    )
  },
)

// --- The edit pencil (T-187, MAIN-006 "the icon next to the name
// --- opens the editor"): the row.openEditor send through the ONE
// --- actions object — live exactly when the row carries the served
// --- id (the eye's exact T-182 seam; the seed rows' pencil renders
// --- but stays inert — the D-334 unfed-seam posture, the demo
// --- world's markup unchanged).
const onEditClick = (): void => {
  // The reading posture ends at the click on EVERY arm: a pending
  // request dies and an open tooltip closes — the editor opening
  // over a live tooltip would keep a key listener armed behind the
  // modal (a hover-armed box can still stand when the pencil takes
  // the click). The pencil's own focus no longer arms the tooltip —
  // the cluster exception (D-467) — but the close stays: it is the
  // editor's guard, not the pencil's arm. The seam guard comes after
  // the hide.
  hideTooltip()
  const id = props.row.id
  if (id === undefined || rowActions === undefined) return
  rowActions.row.openEditor(id)
}

// --- The keyboard move pair's labels (T-495, D-441): the disabled
// --- direction's accessible name states the boundary reason (the
// --- LIB-024 disable-with-reason parity pattern); the enabled one
// --- names the command. The buttons render AFTER the eye (the
// --- cluster's order), one shared marker class each for the grid's
// --- focus-restore query.
const moveUpTitle = computed(() =>
  props.moveUpDisabled === true
    ? t('matrix.row.moveUpBlocked', { name: props.row.name })
    : t('matrix.row.moveUp', { name: props.row.name }),
)
const moveDownTitle = computed(() =>
  props.moveDownDisabled === true
    ? t('matrix.row.moveDownBlocked', { name: props.row.name })
    : t('matrix.row.moveDown', { name: props.row.name }),
)

// --- The name tooltip's request arm (T-187, MAIN-006/008): the
// --- layer rides the ONE floating-layer owner (the cell's exact
// --- posture — the row holds the REQUEST state only, never layer
// --- state); the box renders through the single host. ---
// Bare mounts (no provider — the showcases, the component specs) fall
// back to the same module singleton and render their own host
// instance; provided rows render nothing here (the frame's host does).
const providedLayer = inject(FloatingLayerKey)
const layer = providedLayer ?? useFloatingLayer()
const bareHost = providedLayer === undefined

/**
 * The name cell element — the tooltip layer's trigger. The demo
 * positions at the CELL's rect (app.js 540–548: the cell's left
 * edge, below its bottom) and identifies the row by it, so the
 * anchor fact and the stale-dismiss identity are one element.
 */
const nameCell = useTemplateRef<Element>('nameCell')

/** True while THIS row's name cell is the open tooltip's trigger. */
const tooltipOpen = computed(
  () =>
    layer.state.value !== null &&
    layer.state.value.kind === 'tooltip' &&
    layer.state.value.trigger === nameCell.value,
)

/**
 * The row's main variant id — the served mapping's optional
 * `mainVariantId` fact, read structurally like MatrixCell's own
 * in-narrowing (the seed rows carry none; the served rows all do
 * since T-444/D-403 — the payload's variantId is what makes the
 * mounted box read the main variant's text through `variant_get`,
 * §7.10).
 */
const mainVariantId = computed(() =>
  'mainVariantId' in props.row && typeof props.row.mainVariantId === 'string'
    ? props.row.mainVariantId
    : undefined,
)

/** MAIN-006's literal delay (the demo's TOOLTIP_DELAY_MS, app.js 526). */
const TOOLTIP_DELAY_MS = 400

/** The pending request's timer — one per row, a re-request
 *  reschedules (the demo clears before setting, app.js 555–556). */
let tooltipTimer: ReturnType<typeof setTimeout> | null = null
const tooltipPending = ref(false)

/** Cancels the pending request (the demo's hideTextTooltip clear half). */
const cancelTooltipRequest = (): void => {
  if (tooltipTimer !== null) {
    clearTimeout(tooltipTimer)
    tooltipTimer = null
  }
  tooltipPending.value = false
}

/**
 * Arms the request (mouseenter on the name span, focusin in the name
 * cell — the demo's two triggers, app.js 549–570). An empty
 * instruction (the text fact null — the demo's missing data-text,
 * app.js 1964–1968) never requests: MAIN-009 gives it no text
 * tooltip, and the layer's is_empty arm holds the same verdict
 * served-side.
 */
const requestTooltip = (): void => {
  const text = props.row.text
  if (text === null) return
  cancelTooltipRequest()
  tooltipPending.value = true
  tooltipTimer = setTimeout(() => {
    tooltipTimer = null
    tooltipPending.value = false
    const cell = nameCell.value
    if (cell === null) return
    layer.open({ kind: 'tooltip', text, variantId: mainVariantId.value }, cell)
  }, TOOLTIP_DELAY_MS)
}

/**
 * The name cell's focusin arm with the cluster exception (MAIN-006's
 * keyboard half as revised by D-467): a focus whose target lies on a
 * command button — the row's action cluster (the edit pencil, the
 * hide/restore eye, the move pair; the cell's only tabbable
 * descendants) — never arms the reading tooltip, whether it is a
 * first Tab entry or the move settle's own focus return (the grid
 * re-focuses the pressed button after a committed move; a reading
 * box over the reorder flow serves nothing). The arm stays for a
 * non-button focus into the cell — the cell-root seat the pin
 * battery exercises; the hover arm on the name span is untouched.
 */
const onNameCellFocusin = (event: FocusEvent): void => {
  const target = event.target
  if (target instanceof Element && target.closest('button') !== null) return
  requestTooltip()
}

/**
 * Hides (MAIN-006's literal pair — mouse leaving the name span,
 * focus leaving the name cell): cancels a pending request and closes
 * the layer this row opened. The close names the layer's trigger —
 * the owner's stale-dismiss guard ignores it when a later open
 * already replaced this row's layer (D-294 reading 5).
 */
const hideTooltip = (): void => {
  cancelTooltipRequest()
  if (tooltipOpen.value) layer.close(nameCell.value)
}

/**
 * Escape (MAIN-006's literal): cancels a pending request and closes
 * the open tooltip layer — WHOSEVER it is, the demo's one global
 * handler (app.js 576–578): a request armed on this row while
 * another row's tooltip stands open must not keep that box alive
 * past the key. Only tooltip layers answer here — a popover or a
 * menu carries its own Escape dismissal wiring (the shared
 * dismissal helper).
 */
const onTooltipEscape = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape') return
  cancelTooltipRequest()
  const s = layer.state.value
  if (s !== null && s.kind === 'tooltip') layer.close(s.trigger)
}

/**
 * The Escape listener lives exactly while this row holds a stake — a
 * pending request or its own open layer — so the virtualized window
 * carries a one-key listener only for the rows with a live stake
 * (none otherwise; the demo's one global listener, spread per armed
 * row). A close through the owner's guard stays safe after another
 * cause closed the layer — the extra removeEventListener is the
 * no-op tail.
 */
const tooltipStake = computed(() => tooltipPending.value || tooltipOpen.value)
watch(tooltipStake, (stake) => {
  if (stake) document.addEventListener('keydown', onTooltipEscape)
  else document.removeEventListener('keydown', onTooltipEscape)
})
onBeforeUnmount(() => {
  cancelTooltipRequest()
  document.removeEventListener('keydown', onTooltipEscape)
})
</script>

<template>
  <!-- The pinned check cell: the row-selection checkbox (§7.4 bulk
       operations). SINCE T-183 (D-347 reading 3) the state and the
       toggle are live through the OPTIONAL `selected` fact and the
       `toggle-select` event — the grid owns the ui owner's set, this
       fragment stays container-agnostic; bare mounts (no fact) render
       the pre-T-183 dead markup. -->
  <div role="gridcell" class="c-check" aria-colindex="1">
    <input
      type="checkbox"
      class="row-sel"
      :checked="props.selected ?? false"
      :aria-label="t('matrix.row.selectRow', { name: row.name })"
      @change="onSelectChange"
    />
  </div>
  <div
    ref="nameCell"
    role="rowheader"
    class="c-name"
    aria-colindex="2"
    :style="{ '--depth': row.depth }"
    @focusin="onNameCellFocusin"
    @focusout="hideTooltip"
  >
    <!-- The merged name-wrap (D-307 reading 4): the empty arm's title,
         mark and sr text ride their own conditional pieces; the count
         chip and the LIB-001 facts render on both arms. -->
    <span class="name-wrap" :title="row.text === null ? t('matrix.row.emptyTitle') : undefined">
      <button
        type="button"
        class="edit-btn"
        :aria-label="t('matrix.row.editInstruction', { name: row.name })"
        @click="onEditClick"
      ></button>
      <!-- The hide/restore eye (T-182, MAIN-012…014): the demo's own
           slot — immediately after the edit pencil — with the glyph
           and the name flipping on the row's hidden fact (the demo's
           refreshRowHiddenState): eye-off + "Hide instruction: X" on
           a visible row (the click ASKS through HideInstructionDialog,
           UI-010), eye + "Restore instruction: X" on a hidden one
           (the click sends directly — MAIN-013). Inert without the
           served id (the seed world; the unfed-seam posture). -->
      <button
        type="button"
        class="hide-btn"
        :aria-label="
          row.hidden
            ? t('matrix.row.restoreInstruction', { name: row.name })
            : t('matrix.row.hideInstruction', { name: row.name })
        "
        @click="onEyeClick"
      >
        <svg v-if="row.hidden" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
          />
        </svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 6.5c2.76 0 5 2.24 5 5 0 .51-.1 1-.24 1.46l3.06 3.06c1.39-1.23 2.49-2.77 3.18-4.53C21.27 7.11 17 4 12 4c-1.27 0-2.49.2-3.64.57l2.17 2.17c.47-.14.96-.24 1.47-.24zM2.71 3.16c-.39.39-.39 1.02 0 1.41l1.97 1.97C3.06 7.83 1.77 9.53 1 11.5 2.73 15.89 7 19 12 19c1.52 0 2.97-.3 4.31-.82l2.72 2.72c.39.39 1.02.39 1.41 0 .39-.39.39-1.02 0-1.41L4.13 3.16c-.39-.39-1.03-.39-1.42 0zM12 16.5c-2.76 0-5-2.24-5-5 0-.77.18-1.5.49-2.14l1.57 1.57c-.03.18-.06.37-.06.57 0 1.66 1.34 3 3 3 .2 0 .38-.03.57-.07L14.14 16c-.65.32-1.37.5-2.14.5zm2.97-5.33c-.15-1.4-1.25-2.49-2.64-2.64l2.64 2.64z"
          />
        </svg>
      </button>
      <!-- The keyboard move pair (T-495, LIB-003/004, D-441): the
           instruction row's "Move up / Move down" — the columns'
           PRJ-019/020 model at the row scale. The DISABLED ATTRIBUTE
           is the whole guard (the boundary or the seed world's
           missing ids make the command structurally dead — the
           trash's D-341 posture); the send is the grid's dispatch
           (the direction event out, the lists live there). The
           arrow-with-stem glyphs are distinct from the heading
           levels' bare chevrons on purpose — a different command
           never shares its neighbor's glyph. -->
      <button
        type="button"
        class="move-btn move-btn--up"
        :disabled="moveUpDisabled ?? true"
        :title="moveUpTitle"
        :aria-label="moveUpTitle"
        @click="emit('move-up')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z" />
        </svg>
      </button>
      <button
        type="button"
        class="move-btn move-btn--down"
        :disabled="moveDownDisabled ?? true"
        :title="moveDownTitle"
        :aria-label="moveDownTitle"
        @click="emit('move-down')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z" />
        </svg>
      </button>
      <span v-if="row.text === null" class="empty-mark" aria-hidden="true"></span>
      <span
        class="name"
        :class="{ 'name-empty': row.text === null }"
        @mouseenter="requestTooltip"
        @mouseleave="hideTooltip"
        >{{ row.name }}</span
      >
      <span v-if="row.text === null" class="visually-hidden">{{ t('matrix.row.emptyMark') }}</span>
      <span
        v-if="variantCount > 0"
        class="chip"
        :title="t('matrix.row.variantChipTitle', { count: variantCount }, variantCount)"
      >
        {{ variantCount }}
      </span>
      <span v-if="row.hidden" class="hidden-chip">{{ t('matrix.row.hiddenChip') }}</span>
      <!-- The row's own facts (T-171, LIB-001/008): the two dates and
           the project chips, only when the row carries them. Each date
           is a <time> whose datetime attribute IS the served ISO (the
           deterministic oracle); the visible compact form is
           aria-hidden shorthand — the full string lives in the title
           and the visually-hidden label alike (the parity pattern).
           A chip's accessible name is the project NAME (aria-label on
           the role=img chip — T-557's one-node shape) — the same
           string its tooltip carries; the dot (::before) and the short
           visible label are presentational, the color never the only
           signal. -->
      <span v-if="hasFacts" class="row-facts">
        <time
          v-if="created !== null"
          class="fact-date"
          :datetime="created.iso"
          :title="created.full"
        >
          <span class="visually-hidden">{{ created.full }}</span>
          <span aria-hidden="true">{{ created.compact }}</span>
        </time>
        <time
          v-if="changed !== null"
          class="fact-date"
          :datetime="changed.iso"
          :title="changed.full"
        >
          <span class="visually-hidden">{{ changed.full }}</span>
          <span aria-hidden="true">{{ changed.compact }}</span>
        </time>
        <!-- The project chips (T-171, LIB-001), virtualized since
             T-557/D-487: the clip-window prefix of the served labels
             (grid-metrics chipWindow — the strip's own overflow clip
             is the boundary of record; the served labels fact stays
             the full assignment set). ONE node per chip: the colored
             dot is the css ::before (the --proj-<member> var rides
             the chip span), the accessible name is the project NAME
             (role="img" — the badge pattern; it overrides the short
             visible label for AT exactly as the old aria-hidden pair
             did), the title carries the same string. No counter, no
             "+N" marker exists — the ruling forbids one; the window's
             honesty is pinned by the MatrixTreeRows battery. -->
        <span v-if="row.labels !== undefined" class="row-labels">
          <span
            v-for="label in chips"
            :key="label.projectId"
            class="proj-chip"
            role="img"
            :title="label.name"
            :aria-label="label.name"
            :style="dotStyle(label.color)"
            >{{ label.label }}</span
          >
        </span>
      </span>
    </span>
  </div>
  <!-- One cell per VISIBLE column (the grid's window); each MatrixCell
       carries its own absolute aria-colindex and content x. SINCE
       T-512/D-458 the cell is LIVE on a served pair: the row/column
       identities feed its served id props (both halves or none — the
       cellIds gate), and the assignment resolves from the serving
       world's matrix by projectToken (the store's sparse id-keyed
       cells in the live app, the seed demo's names in its own); the
       row prop is the MatrixRow instruction shape itself (the seed's
       depth ceiling lifted with the T-512 widening — the cell family's
       own move, the T-170/D-305 minimal-seam note retired). -->
  <MatrixCell
    v-for="column in columns"
    :key="projectToken(column.project)"
    :row="row"
    :project="column.project"
    :assignment="cellFor(column.project)"
    :instruction-id="cellIds(column.project)?.instructionId"
    :project-id="cellIds(column.project)?.projectId"
    :grid-column="{ index: column.index, x: column.x }"
    :grid-focus="cellFocus(column.project.name)"
  />
  <!-- The row's hide confirmation (T-182, UI-010): the flow's own
       dialog state, mounted while open (the T-149 owner rule; the
       header's exact posture). The dialog anchors at the document
       root (its own Teleport, T-549/D-485) — see the script note. -->
  <HideInstructionDialog v-if="hideAsk.open" :dialog="hideAsk" />
  <!-- The name tooltip's bare-mount host (T-187, D-294 reading 3):
       without a provider this row renders its own host instance for
       ITS open tooltip (the cell's exact posture); provided rows
       render nothing — the frame's single host does. -->
  <MatrixFloatingLayer v-if="bareHost && tooltipOpen" />
</template>
