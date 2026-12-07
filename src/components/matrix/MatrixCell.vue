<script setup lang="ts">
// One assignment cell (T-364, MAIN-001…005, MAIN-007, MAIN-032, §11.2,
// NFR-019/020): the mock-up's `td.c-cell` (docs/prototype/index.html
// 425–487; the select/id/icon structure app.js builds in
// buildVariantSelects and refreshCellIcons) as a component. SINCE
// T-172 (the R4 ruling, D-311) the eight §11.2 states are derived in
// ONE place — the pure `deriveCellState` in ./cell-state.ts — and
// this component is the VIEW over the discriminated `CellState`: the
// template switches on `cell.kind` (rows 1–6) and the two modifiers
// (`cell.changed` — row 7's dimmed cell with its visible "(changed)"
// suffix and tooltip; `cell.unavailable` — row 8's disabled controls,
// the header carrying the warning icon), and the accessible name
// composes "instruction — project: state" through `cellStateLabel`
// (NFR-019). Told apart by SHAPE, not color (NFR-020). Every cell
// carries the "+" affordance (MAIN-007) on ALL SIX arms — §11.2 line
// 812's sentence after the table is explicitly additive ("Every
// cell, assigned or not, ALSO carries it"), the round-1 review's
// P1-1 (the demo hides it on custom and unchecked cells; the spec
// wins, the D-212 precedent), and the two custom arms additionally
// carry their edit/delete pair (rows 4–5). The eye button opens the
// read-only variant
// popover (MAIN-032) through the matrix's ONE floating-layer owner
// (T-368, useFloatingLayer via provide/inject): the cell holds NO
// layer state — the owner's aria-expanded fact derives from the
// state's trigger, and the open call snapshots the entries. ENTER
// (§11.3, MAIN-001's "the select's variant picker"; D-311 reading 3):
// the cell claims Enter from itself or its assign checkbox only (a
// button's Enter keeps its native activation) and only when the state
// carries an ACTIVE select (the main/variant/empty arms on an
// available column), then focuses the select and calls its picker —
// demo mechanics (app.js 1443–1456): `showPicker()` when the UA has
// it, `click()` otherwise; no floating layer, no per-cell layer state.
// THE MAIN-VARIANT TOGGLE (T-173, MAIN-001/MAIN-011, D-314): the
// assign checkbox's click — and Space, native on the checkbox, claimed
// by the cell from itself like the T-172 Enter rule — turns the
// assignment on and off through the ONE MatrixActions object (T-153):
// ON sends assignment_set with the wire's null = the active main, OFF
// removes the row; the change lands in the DB right away, no file is
// touched (MAIN-011/MAIN-029/OUT-010). The toggle is live exactly
// when the cell carries the served id pair (optional props — the
// T-171 facts posture; the grid feeds the pair since T-512/D-458, the
// row fragment's both-or-none gate), the
// custom arms are excluded (UI-010's confirmed deletion; D-314
// reading 4), a half id pair is a mount-time wiring error, a write in
// flight latches the armed read (a double-click cannot re-send the
// stale arm), and the DOM flip is always suppressed in the live world
// so the checkbox never runs ahead of the store fold — the VISUAL
// adoption (the checked binding following the fold) rides the same
// feed: the binding reads the assignment prop, which is the store's
// served cell since the grid fed the id pair.
// THE PER-PROJECT CUSTOM FLOW (T-188, MAIN-007, UI-010, D-355): the
// "+" affordance on every arm and the edit icon on the custom pair
// open the app-level `library.editor` dialog's custom mode through
// the ONE MatrixActions object (`openCustomEditor` — the dialog owns
// its save flow, the custom Send carries the `assignment_set_custom`);
// the delete icon asks (the cell's own CustomDeleteDialog, the T-182
// shape) and the confirmed result sends `clearCustomText` — the wire
// assigns the ACTIVE main back. Live exactly when the cell carries
// the served id pair; the seed world's buttons stay inert.
// THE VARIANT PICKER'S SEND (T-174, MAIN-001…005, S4, D-318): the
// active select's change sends assignment_set through the ONE
// MatrixActions object — the synthetic main option (value "") sends
// the wire's null active-main selector, a named variant sends its
// SERVED id (the row's variants carry it once the served rows do —
// structural subtyping, no new prop). The send is live exactly when
// the cell carries the served id pair; the seed demo world returns
// first (its select keeps the native visual behavior). A change while
// a write is out is dropped — the cell's ONE write-in-flight latch
// guards the whole write path. Unassigning is NOT this select's arm:
// §11.2 row 1 gives an unassigned cell NO select — removal is the
// assign checkbox's (LIB-019), and this card pins it WITHOUT
// deletion: the variant stays served, re-choosing works. The option
// list is the served row's own facts: a variant deleted by another
// action leaves the list in the same store fold that follows the cell
// to main (LIB-023's successor move). The card claims NO arrow key:
// §11.3 assigns arrows to the grid navigation (T-175); the focused
// select's arrow handling is the UA's own native list behavior.
// BARE-MOUNT FALLBACK (D-294 reading 3): without a provider this cell
// falls back to the same module singleton and renders its own
// MatrixFloatingLayer instance (the DEV showcases and the component
// specs mount cells bare); under the grid's provider the fallback
// stays dormant and the grid's single host renders the layer.
// CONTAINER-AGNOSTIC: props in, one cell's content out; the popover
// positioning computes from anchor data (floating.ts). SINCE T-169
// (the virtualized grid) the cell renders the grid's cell element — a
// `div[role="gridcell"]`, the ARIA-grid twin of the old `<td>`
// (MAIN-010/NFR-022: the virtualized grid speaks aria-rowindex/
// aria-colindex, and a real `<table>` cannot carry the
// absolutely-positioned virtual window) — and takes the OPTIONAL
// `gridColumn` fact from the grid; without it (the bare-mounted
// showcases and specs) the cell renders the pre-T-169 static markup.
import { computed, inject, nextTick, ref, useTemplateRef, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import CustomDeleteDialog, { type CustomDeleteResult } from './CustomDeleteDialog.vue'
import { FloatingLayerKey, useFloatingLayer, type VariantEntry } from './floating'
import { PROJ_W, ROW_H } from './grid-metrics'
import { deriveCellState, cellStateLabel } from './cell-state'
import { matrixActionsKey } from '../../stores/matrix/actions'
import { useDialog } from '../ui/useDialog'
import type { Assignment, AssignmentCell, Variant } from '../../stores/library/types'
import type { MatrixProject } from '../../stores/projects/types'
import type { MatrixInstructionTree } from './tree'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = withDefaults(
  defineProps<{
    /** The instruction row: its variants (with the served ids since
     *  T-512/D-458) and main text feed the select and the popover —
     *  the MatrixRow instruction shape itself since the T-512
     *  widening (the seed rows stay assignable; the depth ceiling the
     *  old cast implied retired with it). */
    readonly row: MatrixInstructionTree
    /** The column's project — the served `ProjectColumn` in the live
     *  app, the seed demo's `Project` in its own (the MatrixProject
     *  union; the cell reads name and status only, both worlds carry
     *  them — the T-511 widening, the cell's own wiring untouched). */
    readonly project: MatrixProject
    /**
     * This cell's assignment, both serving worlds (T-512/D-458): the
     * store's id-keyed `AssignmentCell` in the live app (the grid
     * resolves it by projectToken from the sparse store matrix) or the
     * seed demo's name-keyed `Assignment` in its own; the view
     * derivation (cell-state.ts) reads each world's own facts.
     */
    readonly assignment: Assignment | AssignmentCell
    /**
     * The served ids (T-173, D-314 reading 3 — the T-171 optional-facts
     * posture): the pair the toggle addresses the wire by (ids, never
     * names). The GRID feeds them since T-512/D-458 — both halves or
     * none (the row fragment's cellIds gate: a served row × a served
     * column feeds both, any seed participant leaves the cell unfed),
     * so the seed demo's checkbox keeps its native visual flip and a
     * mixed-world mount stays inert; a REAL half pair inside a
     * provider still throws at mount. With the pair fed the assign
     * checkbox and the cell's own Space send the toggle through
     * MatrixActions, and the checked/select bindings render from the
     * served facts the grid resolves. BOTH ids ride together — a half
     * pair inside a provider throws at mount.
     */
    readonly instructionId?: string
    readonly projectId?: string
    /**
     * The column's grid fact (T-169): the ABSOLUTE column index (for
     * aria-colindex; 0-based, the grid adds the two pinned columns) and
     * the content x of the column's left edge. Present for every
     * grid-rendered cell; absent on bare mounts — the cell then renders
     * unpositioned, exactly the pre-T-169 markup.
     */
    readonly gridColumn?: { readonly index: number; readonly x: number }
    /**
     * The grid's roving-focus fact (T-175, D-329 reading 2): true — this
     * cell is the grid's ONE roving cell (§11.3: exactly one assignment
     * cell carries tabindex=0); false — a rest cell (tabindex −1).
     * Absent on bare mounts (the T-172 battery, the DEV showcases): no
     * tabindex attribute renders at all — the pre-T-175 markup. The
     * grid decides; the cell never manages focus on its own.
     */
    readonly gridFocus?: boolean
  }>(),
  // The optional facts' explicit zero defaults: for these props the
  // absent value is `undefined` and the explicit entry keeps it so —
  // on a Boolean prop it is the declared default that keeps absence
  // as absence (an undeclared absent Boolean casts to `false`; the
  // gridFocus case, spec-pinned) — so these entries change no
  // behavior; they state the optionality as deliberate (each prop's
  // JSDoc, or the props block header, carries its posture).
  {
    instructionId: undefined,
    projectId: undefined,
    gridColumn: undefined,
    gridFocus: undefined,
  },
)

const { t } = useI18n()

/**
 * The actions owner (optional inject — the floating-layer fallback
 * posture): bare mounts (the T-172 battery, the DEV showcases) carry
 * no ids and never reach it; a cell carrying ids without a provider
 * is a wiring bug and fails loudly here, at the earliest observable
 * moment (the actions module's own outside-the-provider ruling).
 */
const actions = inject(matrixActionsKey)
if ((props.instructionId !== undefined || props.projectId !== undefined) && actions === undefined) {
  throw new Error('MatrixCell carries served ids but sits outside the matrix actions provider')
}
if (
  actions !== undefined &&
  (props.instructionId === undefined) !== (props.projectId === undefined)
) {
  // The round-1 P2-3 fix: a half pair inside a provider is a wiring
  // slip the next card can make — silent demo-world degradation (a
  // native flip with no write) is exactly the inert-click posture the
  // actions module forbids; fail at the earliest observable moment.
  throw new Error('MatrixCell carries half the served id pair — both ids ride together')
}

/**
 * The ONE derived state (D-311): everything below reads it — the
 * template's shape switch, the modifiers, the accessible name and the
 * Enter guard alike. The derivation is pure and table-tested against
 * §11.2's eight rows (cell-state.spec.ts).
 */
const cell = computed(() => deriveCellState(props.assignment, props.row, props.project))

/** The state's screen-reader label (§11.2 column 3, then "(changed)"). */
const stateLabel = computed(() => cellStateLabel(cell.value, t))

/** The cell's accessible name: "instruction — project: state" (NFR-019). */
const accessibleName = computed(() =>
  t('matrix.cell.name', {
    instruction: props.row.name,
    project: props.project.name,
    state: stateLabel.value,
  }),
)

/**
 * The arms with an ACTIVE inline select (§11.2 rows 2/3/6 — main,
 * alternative, empty variant): the select renders, and it is also the
 * eye's arm set (MAIN-032: an assigned cell with a variant select
 * carries the eye). The custom arms render the DISABLED "Custom"
 * select instead (rows 4/5); row 1 renders no select at all.
 */
const activeSelect = computed(
  () => cell.value.kind === 'main' || cell.value.kind === 'variant' || cell.value.kind === 'empty',
)

/** The two custom-text arms (rows 4/5): edit/delete icons ride
 *  BESIDE the "+" affordance (§11.2 line 812 is additive; the
 *  pre-round-1 "replace" reading is overturned — D-311's round-1
 *  P1-1 disposition). */
const customText = computed(() => cell.value.kind === 'custom' || cell.value.kind === 'extend')

/**
 * The active select's selected option: `null` = the "Main" option
 * (the main arm, and the empty main's `variant: null`); otherwise the
 * named variant's option.
 */
const selectedName = computed<string | null>(() => {
  switch (cell.value.kind) {
    case 'variant':
    case 'empty':
      return cell.value.variant
    default:
      return null
  }
})

/** The extend chip's tooltip (MAIN-034): the base variant's name —
 *  `null` resolving to the localized "Main" (the settled fallback). */
const extendMarkTitle = computed(() => {
  const state = cell.value
  if (state.kind !== 'extend') return ''
  const base = state.base === null ? t('matrix.cell.mainVariant') : state.base
  return t('matrix.custom.extendMarkTitle', { variant: base })
})

/** The select's own label (the demo's aria-label fact, app.js ~267). */
const selectLabel = computed(() => t('matrix.cell.assignedText', { instruction: props.row.name }))

/**
 * The popover's entries (MAIN-032): every variant of the row, the main
 * variant first, with the identity the popover's own variant_get
 * fetch addresses (T-355 — the fetch resolves in the mounted popover,
 * not here; D-187: no wire content rides the tree). The ids derive
 * structurally when the row carries them — the alternatives through
 * the same `'id' in v` narrowing the T-174 send uses (no new prop;
 * the seed's demo rows carry none and keep their snapshot texts),
 * the main through the optional `mainVariantId` row fact the served
 * mapping supplies (in-narrowing; absent in the seed world — the
 * seed's main text is the row's own fact). The snapshot texts and
 * emptiness flags ride along as the popover's pre-fetch placeholders.
 *
 * A LIVE cell (the served id pair present) demands the ids outright —
 * the T-174 loudness contract (`servedVariantId` below): a live cell
 * whose row lost the served identity is a mapping bug (the served
 * mapping's projection — the ids the mapping carries since T-512/D-458),
 * and the id-less snapshot fallback would render a box
 * of empty texts and false D-13 notes for facts the wire never served
 * (D-187) — it throws at the eye click instead of going inert. The
 * seed world (no ids) is the demo's own shape and fetches nothing.
 */
const popoverEntries = computed<readonly VariantEntry[]>(() => {
  const live = props.instructionId !== undefined && props.projectId !== undefined
  const mainId =
    'mainVariantId' in props.row && typeof props.row.mainVariantId === 'string'
      ? props.row.mainVariantId
      : undefined
  if (live && mainId === undefined) {
    throw new Error(
      'MatrixCell popover entries: the live cell’s row carries no served mainVariantId',
    )
  }
  const entries: readonly VariantEntry[] = props.row.variants.map((v: Variant) => {
    const id = 'id' in v && typeof v.id === 'string' ? v.id : undefined
    if (live && id === undefined) {
      throw new Error(
        'MatrixCell popover entries: the live cell’s row carries a variant without the served id',
      )
    }
    return {
      name: v.name,
      text: v.text,
      isEmpty: v.text === '',
      current: selectedName.value === v.name,
      variantId: id,
    }
  })
  return [
    {
      name: t('matrix.popover.mainVariantLabel'),
      text: props.row.text ?? '',
      isEmpty: props.row.text === null,
      current: selectedName.value === null,
      variantId: mainId,
    },
    ...entries,
  ]
})

// --- The popover rides the ONE floating-layer owner (T-368): the
// --- cell holds no layer state — the eye toggles through the owner. ---
// Bare mounts (no provider — the showcases, the specs) fall back to
// the same module singleton and render their own host instance;
// provided cells render nothing here (the frame's host does).
const provided = inject(FloatingLayerKey)
const layer = provided ?? useFloatingLayer()
const bareHost = provided === undefined

/** The eye element — the trigger the owner's state names when open. */
const eye = useTemplateRef<Element>('eye')

/** The assign checkbox — the settle re-true's element (the live
 *  checkedness follows the served fold, never the click's ghost). */
const assignBox = useTemplateRef<HTMLInputElement>('assignBox')

/** True while THIS cell's eye is the open layer's trigger. */
const popoverOpen = computed(
  () =>
    layer.state.value !== null &&
    layer.state.value.kind === 'popover' &&
    layer.state.value.trigger === eye.value,
)

const togglePopover = (): void => {
  if (popoverOpen.value) {
    layer.close()
    return
  }
  if (eye.value === null) return
  layer.open({ kind: 'popover', entries: popoverEntries.value }, eye.value)
}

/**
 * The write-in-flight latch (the round-1 P2-4 fix — the one-cell form
 * of the flow layer's inFlight idiom): the toggle reads pre-fold props,
 * so a click dispatched while a write is out would re-send the STALE
 * arm (a double-click's undo lands as a duplicate of the first send).
 * The latch skips armed reads until the send settles — both arms: the
 * fold and the quiet refusal alike.
 */
const toggleInFlight = ref(false)

/**
 * The toggle's armed read (D-314 reading 4): BOTH served ids present,
 * an available column (row 8's cells are inert by their own shape),
 * no write in flight, and a toggleable arm — `none` (click assigns
 * the ACTIVE main) or the main/variant/empty arms (click clears the
 * cell). The custom pair (rows 4/5) is out of the toggle's reach:
 * unchecking would remove the whole assignment row — per-project
 * custom text included — and UI-010 reserves that deletion for the
 * cell's own confirmed flow below (the CustomDeleteDialog; the
 * confirmed result sends `clearCustomText`). The dead-lookout fix
 * (T-357, the owner triage ruling of 2026-11-30, the T-173 P3-5
 * follow-up): the custom arms' checkbox stays visually enabled (the
 * `disabled` attribute would grey a cell the user can still act on)
 * but announces `aria-disabled` and carries the fixed catalog tooltip
 * naming WHY the toggle will not fire and that the delete icon's
 * confirmed flow is the removal path (the DB-021/D-338 reading-4
 * precedent: a fixed catalog text as the title tooltip).
 */
const toggleArmed = computed(
  () =>
    props.instructionId !== undefined &&
    props.projectId !== undefined &&
    !cell.value.unavailable &&
    !toggleInFlight.value &&
    (cell.value.kind === 'none' ||
      cell.value.kind === 'main' ||
      cell.value.kind === 'variant' ||
      cell.value.kind === 'empty'),
)

/**
 * The toggle's send (MAIN-001/MAIN-011): through the ONE MatrixActions
 * object — ON assigns the wire's active main (`assignVariant` with
 * null; the backend resolves the current main in its own transaction),
 * OFF removes the assignment. The ids are non-null by `toggleArmed`'s
 * own shape; the defensive provider branch keeps the wiring contract
 * loud if the setup guard above ever moves. SINCE T-434/D-439 a wire
 * refusal records into the store's `writeError` and the grid's region
 * alert renders it — the cell stays quiet at its own layer (no fold,
 * the visual re-trues).
 */
const toggleAssignment = (): void => {
  const instructionId = props.instructionId
  const projectId = props.projectId
  if (instructionId === undefined || projectId === undefined) return
  if (actions === undefined) {
    throw new Error('MatrixCell toggle outside the matrix actions provider')
  }
  toggleInFlight.value = true
  const write =
    cell.value.kind === 'none'
      ? actions.cell.assignVariant(instructionId, projectId, null)
      : actions.cell.removeAssignment(instructionId, projectId)
  // The latch clears on BOTH arms. A rejection here is a mapper or
  // contract bug (the store answers WriteOutcome for every wire
  // refusal) — it lands on the fire-and-forget seam's console.error
  // (D-435/D-464), loud in the console, and the latch still clears.
  fireAndForget(
    write.finally(() => {
      toggleInFlight.value = false
    }),
  )
  // THE SETTLE RE-TRUE (the select's landed settle shape — the same
  // round-1 P2-1 lesson, checkbox edition): a checkbox click toggles
  // its checkedness BEFORE the event dispatches, and a canceled click
  // is REVERTED by the browser's canceled-activation handling —
  // measured in real Chrome (the T-225 probe): that revert lands AFTER
  // the dispatch's microtask checkpoint, so it overwrites everything
  // the fold patches into the property meanwhile, and the visible
  // truth — the `checked` property, what the rendered checkmark and
  // the `:checked` selector follow — ends up the click's ghost, both
  // arms. The re-true therefore rides a MACROTASK (the house settle
  // idiom: the event's default-action tail is done before the first
  // timer), after the fold's re-render (nextTick first), re-truing the
  // live checkedness from the derived state. A rejection (a mapper or
  // contract bug) stays loud on the fire-and-forget seam and skips the
  // re-true — the select's posture. happy-dom's unit battery cannot
  // see the revert; the e2e scenarios (T-225) pin the real-browser
  // fact.
  fireAndForget(
    write.then(async () => {
      await nextTick()
      await new Promise((resolve) => setTimeout(resolve, 0))
      const box = assignBox.value
      if (box === null || !box.isConnected) return
      box.checked = cell.value.kind !== 'none'
    }),
  )
}

/**
 * The assign checkbox's click (MAIN-001; Space rides the same click —
 * the checkbox's native activation synthesizes it, §11.3's "Space
 * toggles the checkbox natively"). The demo world (no served ids)
 * returns before touching the event: the seed's native visual flip
 * stays exactly what it was. The live world owns the DOM flip —
 * preventDefault keeps the checkbox from running ahead of the store:
 * the checked binding re-renders from the assignment prop once the
 * conversion card maps served facts into it (the round-1 P2-1
 * qualification — until then the write's visible truth is the store,
 * and the store's fold/refusal contract is what this component
 * promises), a refusal leaves the visual where it was (the checkbox
 * never lies). A disarmed arm (custom, row 8, in flight) is captured
 * the same way and does nothing.
 */
const onAssignClick = (event: Event): void => {
  if (props.instructionId === undefined || props.projectId === undefined) return
  event.preventDefault()
  if (!toggleArmed.value) return
  toggleAssignment()
}

// --- The custom-text flow (T-188, MAIN-007, UI-010; D-355 reading 3):
// --- the editor entry and the confirmed deletion, live exactly when
// --- the cell carries the served id pair (the seed world's three
// --- buttons stay inert — the T-173 posture). ---

/**
 * The editor entry ("+" on EVERY arm, the edit icon on the custom
 * pair — §11.2 line 812 is additive): opens the app-level
 * `library.editor` dialog's custom mode through the ONE actions
 * object. Unavailable columns carry no icon cluster at all (the
 * template's own shape), so no guard rides here beyond the id seam.
 */
const openCustomEditor = (): void => {
  const instructionId = props.instructionId
  const projectId = props.projectId
  if (instructionId === undefined || projectId === undefined) return
  if (actions === undefined) {
    throw new Error('MatrixCell custom editor outside the matrix actions provider')
  }
  actions.cell.openCustomEditor(instructionId, projectId)
}

/**
 * The deletion confirmation (UI-010): the cell fragment's own dialog
 * on the T-149 owner rule — the component instance mounts `v-if` at
 * this cell while open, and its DOM anchor is document.body via the
 * dialog's own Teleport (T-549/D-485).
 */
const deleteAsk = useDialog<void, CustomDeleteResult>()

/**
 * The pair the open ask stands over — the id snapshot taken at ask
 * time (confirm-what-you-saw: the confirmed send carries exactly the
 * cell the delete icon named, even if the store folds in between). A
 * plain variable on purpose — nothing here needs reactivity (the
 * header's `pendingBulk` posture).
 */
let pendingDeleteIds: { instructionId: string; projectId: string } | null = null

/** The delete icon's arm: snapshots the ids and asks. */
const askDelete = (): void => {
  const instructionId = props.instructionId
  const projectId = props.projectId
  if (instructionId === undefined || projectId === undefined) return
  if (actions === undefined) {
    throw new Error('MatrixCell custom delete outside the matrix actions provider')
  }
  pendingDeleteIds = { instructionId, projectId }
  deleteAsk.show()
}

// The confirmation's answer (the T-149 contract: the owner inspects
// the typed result after the close). 'delete' sends the snapshot
// through `clearCustomText` — the wire assigns the ACTIVE main back
// (MAIN-007); 'cancel'/'close' drop it and clear the arm.
watch(
  () => deleteAsk.open,
  (open) => {
    if (open) return
    const ids = pendingDeleteIds
    pendingDeleteIds = null
    if (ids === null || deleteAsk.result !== 'delete' || actions === undefined) return
    fireAndForget(actions.cell.clearCustomText(ids.instructionId, ids.projectId))
  },
)

/**
 * The chosen option's wire target (T-174, D-318 readings 2–3): the
 * EMPTY value is the synthetic main option — the wire's null
 * active-main selector. The sentinel is the empty string because §6.9
 * variant names are 1–100 characters after trimming (never empty; the
 * D-076 one-line rule): a variant can legally be NAMED "main" once the
 * main variant itself is renamed, and the literal 'main' would collide
 * with that option's name value — silently sending the main selector
 * for a named variant. A variant option carries its NAME (the landed
 * scheme; display-unique NOCASE among the row's active variants) and
 * resolves to its SERVED id — a live cell whose row lost the id is a
 * mapping bug (the served mapping's projection — the ids ride the
 * mapped rows since T-512/D-458) and throws instead of going inert
 * (the actions module's loudness contract); the id claim is narrowed
 * by the `in` step of the narrowing hierarchy, no cast. Class-only
 * diagnostics: the stored name never travels (house rule 8). The
 * chosen-option-names-no-variant arm is unreachable through the
 * rendered select (the options derive from the same row the lookup
 * reads) — the defensive shape, never pinned through the component.
 */
const servedVariantId = (optionValue: string): string | null => {
  if (optionValue === '') return null
  const named = props.row.variants.find((candidate) => candidate.name === optionValue)
  if (named === undefined) {
    throw new Error('MatrixCell variant change: the chosen option names no variant of the row')
  }
  if (!('id' in named) || typeof named.id !== 'string') {
    throw new Error('MatrixCell variant change: the served variant id is missing on a live cell')
  }
  return named.id
}

/**
 * The variant picker's choose-send (T-174, MAIN-001…005, S4, D-318):
 * the active select's change sends assignment_set through the ONE
 * MatrixActions object — the synthetic main option sends the wire's
 * null active-main selector (the backend resolves the current main in
 * its own transaction, D-314 reading 1's posture), a named variant
 * sends its served id. The send is live exactly when the cell carries
 * the served id pair (the T-173 seam posture): the seed demo world
 * returns before reading the event, the demo select keeps its native
 * visual behavior. The guards mirror the toggle's: an unavailable
 * column stays inert through the guard (not only the disabled
 * attribute), and a change while a write is out is DROPPED — the same
 * latch the toggle's double-click pin proves; the user re-chooses
 * after the settle (one guarded region for the whole write path,
 * house rule 7). The id resolves BEFORE the latch shuts, so a
 * resolution throw cannot strand it.
 */
const onVariantChange = (event: Event): void => {
  const instructionId = props.instructionId
  const projectId = props.projectId
  if (instructionId === undefined || projectId === undefined) return
  if (actions === undefined) {
    throw new Error('MatrixCell variant change outside the matrix actions provider')
  }
  if (cell.value.unavailable || toggleInFlight.value) return
  const select = event.target
  if (!(select instanceof HTMLSelectElement)) return
  const variantId = servedVariantId(select.value)
  toggleInFlight.value = true
  const write = actions.cell.assignVariant(instructionId, projectId, variantId)
  // The latch clears on BOTH arms — the fold and the quiet refusal
  // alike (the toggle's posture); a rejection here is a mapper or
  // contract bug and stays loud on the fire-and-forget seam
  // (D-435/D-464), the latch still clearing.
  fireAndForget(
    write.finally(() => {
      toggleInFlight.value = false
    }),
  )
  // The DOM re-trues on BOTH arms (the round-1 P2-1 fix): the change
  // already ran ahead of the store (a change is not cancelable), and a
  // refusal schedules no re-render — the fold's own re-render re-trues
  // through the :selected/:value patches, but without this settle
  // re-true the refusal would leave the user's choice shown against
  // the store's truth. After the settle (nextTick-awaited, so a
  // successful fold's re-render has applied first) the value re-trues
  // from the served props. A mapper or contract bug (a rejection)
  // stays loud on the fire-and-forget seam (D-435/D-464) and skips
  // the re-true — the console carries the truth (the toggle's
  // posture).
  fireAndForget(
    write.then(async () => {
      await nextTick()
      if (!select.isConnected) return
      select.value = selectedName.value ?? ''
    }),
  )
}

/**
 * Enter opens the select's variant picker (§11.3; D-311 reading 3).
 * The cell claims the key only from ITSELF or its assign checkbox —
 * the demo's guard (app.js 1431–1432): a button's Enter keeps its
 * native activation — and only when the state carries an ACTIVE
 * select on an available column (the custom arms' select is disabled
 * on purpose; focusing it would trip the picker's refusal). Demo
 * mechanics: focus the select, then `showPicker()` when the UA has
 * it, `click()` otherwise.
 *
 * SPACE (§11.3 "Turn an assignment on or off"; D-314 reading 3): the
 * cell claims it from ITSELF only — the assign checkbox's own Space
 * keeps its native activation (the synthesized click carries the
 * toggle through `onAssignClick` exactly once), a button's or the
 * select's Space keeps its native behavior. SINCE T-175 (D-329
 * reading 2) the roving tabindex rides these CELL ROOTS — the
 * cell-root Space rule is the armed world's toggle path exactly as
 * D-314 landed it (auto-repeat guarded so a held Space stays one
 * write); the arrows are the grid's (the delegated scroller handler,
 * D-329 reading 7) and Escape has its own arm above.
 */
const onCellKeydown = (event: KeyboardEvent): void => {
  // ESCAPE (§11.3 "Escape from an open variant select returns focus to
  // the cell's checkbox"; T-175/D-329 reading 8 — the recorded
  // obligation this card owns): claimed ONLY from the cell's variant
  // select — focus moves to the assign checkbox, no preventDefault
  // (the demo's law: the native Esc closes an open picker; the
  // window-Esc is another surface's). A focused disabled select is
  // unreachable, so the custom arms cannot trip the arm; Escape at
  // the cell root, the checkbox or a button falls through untouched.
  if (event.key === 'Escape') {
    const target = event.target
    const cellEl = event.currentTarget
    if (!(target instanceof HTMLElement) || !(cellEl instanceof HTMLElement)) return
    if (!target.classList.contains('variant-select')) return
    const checkbox = cellEl.querySelector('.assign')
    if (checkbox instanceof HTMLElement) checkbox.focus()
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') return
  const target = event.target
  const cellEl = event.currentTarget
  if (!(target instanceof HTMLElement) || !(cellEl instanceof HTMLElement)) return
  if (event.key === ' ') {
    if (event.repeat) return
    if (target !== cellEl) return
    if (!toggleArmed.value) return
    event.preventDefault()
    toggleAssignment()
    return
  }
  if (target !== cellEl && !target.classList.contains('assign')) return
  if (!activeSelect.value || cell.value.unavailable) return
  const select = cellEl.querySelector('.variant-select')
  if (!(select instanceof HTMLSelectElement)) return
  event.preventDefault()
  select.focus()
  // `showPicker` is missing on older UAs (and in happy-dom); the
  // demo's fallback click keeps the focus-at-least behavior. The cast
  // keeps the module compiling against older lib.dom too.
  const picker = select as HTMLSelectElement & { showPicker?: () => void }
  try {
    if (typeof picker.showPicker === 'function') picker.showPicker()
    else select.click()
  } catch {
    select.click()
  }
}

/**
 * The grid cell's positioning (T-169): absolutely placed at the
 * column's content x, the column width and the row height inlined —
 * the virtualized row's window cannot express column offsets in flow.
 * Undefined on bare mounts (no grid fact): the cell keeps the
 * pre-T-169 static flow.
 */
const gridStyle = computed<CSSProperties | undefined>(() => {
  const col = props.gridColumn
  if (col === undefined) return undefined
  return {
    position: 'absolute',
    insetBlockStart: '0',
    insetInlineStart: `${col.x}px`,
    inlineSize: `${PROJ_W}px`,
    blockSize: `${ROW_H}px`,
  }
})

/**
 * The roving tabindex (T-175, D-329 reading 2): the grid rides the
 * CELL ROOTS — §11.3's "exactly one cell has tabindex=0, the rest
 * −1" — so the fact renders as this root's tabindex. Undefined on
 * bare mounts (no grid fact): the attribute stays absent, the
 * pre-T-175 markup byte-identical (the T-171 optional-facts
 * posture).
 */
const cellTabindex = computed<number | undefined>(() => {
  if (props.gridFocus === undefined) return undefined
  return props.gridFocus ? 0 : -1
})
</script>

<template>
  <!-- The grid's cell element (T-169): the ARIA-grid twin of the old
       <td> — role=gridcell, aria-colindex only under the grid (the
       grid fact), absolutely positioned by the inline style there. -->
  <div
    role="gridcell"
    class="c-cell"
    :class="{ 'cell-changed': cell.changed }"
    :aria-colindex="gridColumn === undefined ? undefined : gridColumn.index + 3"
    :tabindex="cellTabindex"
    :style="gridStyle"
    :title="cell.changed ? t('matrix.cell.changedTitle') : undefined"
    @keydown="onCellKeydown"
  >
    <span class="cell-assign">
      <input
        ref="assignBox"
        type="checkbox"
        class="assign"
        :checked="cell.kind !== 'none'"
        :disabled="cell.unavailable"
        :aria-disabled="customText || undefined"
        :title="customText ? t('matrix.cell.customToggleTitle') : undefined"
        :aria-label="accessibleName"
        @click="onAssignClick"
      />
      <!-- Inline variant select on an assigned cell (MAIN-001); a
           custom cell shows the DISABLED "Custom" select (§11.2 rows
           4/5), an empty variant adds the dashed border (§11.2 row 6).
           The change sends the choice (T-174). The DOM value is
           re-trued from the served facts on BOTH paths: the :value
           binding on every re-render the fold triggers, and the
           handler's settle re-true for the refusal arm (which
           schedules no re-render — the round-1 P2-1 fix). The binding
           itself is explicit belt-and-braces: the :selected patches
           already carry a re-true (Vue writes the option's IDL
           `selected` property, which moves a real select's value, and
           mirrors the attribute — happy-dom re-trues the same way,
           M7's masking); what neither reaches alone is the refusal. -->
      <select
        v-if="activeSelect"
        class="variant-select"
        :class="{ 'variant-select--empty': cell.kind === 'empty' }"
        :disabled="cell.unavailable"
        :aria-label="selectLabel"
        :value="selectedName ?? ''"
        @change="onVariantChange"
      >
        <option value="" :selected="selectedName === null">
          {{ t('matrix.cell.mainVariant') }}
        </option>
        <option
          v-for="v in row.variants"
          :key="v.name"
          :value="v.name"
          :selected="selectedName === v.name"
        >
          {{ v.name }}
        </option>
      </select>
      <select v-else-if="customText" class="variant-select" disabled :aria-label="selectLabel">
        <option value="custom" selected>{{ t('matrix.cell.customLabel') }}</option>
      </select>
      <!-- Extend-mode marker chip (MAIN-034): the dashed "+" — the
           custom text supplements the named base variant. -->
      <span v-if="cell.kind === 'extend'" class="extend-mark" :title="extendMarkTitle">+</span>
      <!-- Per-cell icon cluster; an unavailable column carries none
           (the demo removes the box, app.js ~2610). -->
      <span v-if="!cell.unavailable" class="cell-icons">
        <button
          v-if="customText"
          type="button"
          class="cell-icon cell-icon--edit"
          :title="
            cell.kind === 'extend'
              ? t('matrix.custom.editExtend', {
                  variant: cell.base === null ? t('matrix.cell.mainVariant') : cell.base,
                  instruction: row.name,
                  project: project.name,
                })
              : t('matrix.custom.edit', { instruction: row.name, project: project.name })
          "
          :aria-label="
            cell.kind === 'extend'
              ? t('matrix.custom.editExtend', {
                  variant: cell.base === null ? t('matrix.cell.mainVariant') : cell.base,
                  instruction: row.name,
                  project: project.name,
                })
              : t('matrix.custom.edit', { instruction: row.name, project: project.name })
          "
          @click="openCustomEditor"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
            />
          </svg>
        </button>
        <button
          v-if="customText"
          type="button"
          class="cell-icon cell-icon--delete"
          :title="t('matrix.custom.delete', { instruction: row.name, project: project.name })"
          :aria-label="t('matrix.custom.delete', { instruction: row.name, project: project.name })"
          @click="askDelete"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
            />
          </svg>
        </button>
        <button
          v-if="activeSelect"
          ref="eye"
          type="button"
          class="cell-icon cell-icon--eye"
          :aria-expanded="popoverOpen"
          :title="t('matrix.popover.showTexts', { instruction: row.name })"
          :aria-label="t('matrix.popover.showTexts', { instruction: row.name })"
          @click="togglePopover()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
            />
          </svg>
        </button>
        <!-- The "+" affordance on EVERY cell (MAIN-007; §11.2 line
             812's sentence after the table is explicitly additive —
             "Every cell, assigned or not, also carries it", and
             MAIN-001 repeats it), the two custom arms included (their
             editor entry point — the same per-project editor the edit
             icon opens): opens the per-project custom editor through
             the ONE actions object (T-188; live over the served id
             pair — the seed world stays inert). -->
        <button
          type="button"
          class="cell-icon cell-icon--add"
          :title="t('matrix.custom.add', { instruction: row.name, project: project.name })"
          :aria-label="t('matrix.custom.add', { instruction: row.name, project: project.name })"
          @click="openCustomEditor"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z" />
          </svg>
        </button>
      </span>
    </span>
    <!-- The visible "(changed)" suffix (§11.2 row 7): color is not the
         only signal (NFR-020). -->
    <span v-if="cell.changed" class="cell-changed-mark">
      {{ t('matrix.cell.changedSuffix') }}
    </span>
    <!-- The cell's own deletion confirmation (T-188, UI-010): mounted
         while open — and anchored at the document root (its own
         Teleport, T-549/D-485): a top-layer dialog is position-safe at
         any anchor, but WebKitGTK's aria-modal pruning exposes only
         the root-anchored ones (the observed contrast; nested anchors
         untested). The confirmed result sends the ask-time snapshot
         through `clearCustomText` (the watch above). -->
    <CustomDeleteDialog v-if="deleteAsk.open" :dialog="deleteAsk" />
    <!-- Bare-mount fallback (D-294 reading 3, the script comment): a
         provided cell renders nothing here — the grid's host does. -->
    <MatrixFloatingLayer v-if="bareHost && popoverOpen" />
  </div>
</template>
