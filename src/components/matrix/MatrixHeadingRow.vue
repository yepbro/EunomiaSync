<script setup lang="ts">
// One heading row of the matrix (T-364, MAIN-015…023): the mock-up's
// `tr.row-heading` markup (docs/prototype/index.html 369–383) as a
// component — the caret button, live since T-180/D-316 (UI-004's
// collapse toggle: the button flips the heading's membership in the
// owner's `collapsedSectionIds`, replacing the set wholesale, and
// `aria-expanded` derives from it — the skeleton's static "true" is
// gone; the rotation rule lives in matrix-states.css), the section
// name and the fill cell. SINCE T-169 (the virtualized grid) the row
// renders its CELLS — a fragment of `div` ARIA-grid twins of the old
// `td`/`th` (the grid's row element is the grid's; the cells position
// themselves from the grid-metrics constants: the pinned pair in
// flow, the fill cell absolutely placed across every project column,
// announced to screen readers with aria-colspan since the virtual
// window renders only the visible columns). SINCE T-170 the row
// renders the LIB-032 level-skip warning icon when the row carries
// the wire-served skip fact (tree.ts / D-305): the glyph is
// aria-hidden, the info rides the visually-hidden label — the same
// computed string the tooltip carries (the served fromLevel
// interpolated; the round-1 P2-1) — the marking is the mock-up-less
// spec literal "skipping a level … is allowed and marked with a
// warning icon". CONTAINER-AGNOSTIC: props in, one row's cells out —
// the script never touches the DOM order.
//
// SINCE T-196 (MAIN-015…023, LIB-030/031/033/037, UI-010, D-341) the
// row carries the demo's three action buttons — initHeadingTools'
// append order, .name-wrap after the name/skip facts (app.js
// attachHeadingButtons): "+" (a child section, level + 1 — disabled
// at level 6 with the demo's explanation), pencil (rename,
// prefilled) and trash (delete). The flows live exactly when the row
// carries the served id (the T-171 facts posture — the seed rows
// omit it and the buttons render inert; the disable STATES are
// id-independent rendering facts and render in the demo world). The
// add and rename arms open the row-owned HeadingDialog (the payload
// snapshots the row's facts at ask time — the dialog itself sends,
// the CreateInstructionDialog posture, D-341 reading 1); the delete
// arm opens the row-owned HeadingDeleteDialog and only the confirmed
// result sends — `heading_delete` through the ONE MatrixActions
// object (`heading.deleteHeading`, the stub dead in the change that
// first calls it — the module's recorded rule), the id the ask-time
// snapshot (confirm-what-you-saw, the D-334 posture). A carried id
// without the actions provider is a mount-time wiring error (the
// inject throws — the T-173 loudness). The trash's disable is
// LIB-037: a top-level (level-2) section that still holds an item
// cannot be deleted — LIB-033 moves the items to the previous
// section, and a root has none (D-203). The membership fact arrives
// as a PROP (the grid derives it over the full ordered list —
// tree.ts's headingSectionsWithItems, D-341 reading 2); the row
// combines it with its own level. The disabled button's tooltip
// names the reason; the DISABLED ATTRIBUTE is the whole stale-click
// guard (the user's seat cannot click a disabled control, and the
// demo's JS re-check was examined and rejected — unobservable dead
// code; see onDeleteClick's doc and D-341's battery record). The
// outcome is fire-and-forget at the store layer (the family's quiet
// posture, D-314 P2-5): a wire refusal — a stale id, the LIB-037
// refusal — leaves the tree untouched, the state re-trues on the
// next read, and the refusal records for the grid's region alert
// (D-439).
//
// SINCE T-197 (LIB-032/ALG-062; the DECISIONS record of this card)
// the row also carries the two
// manual re-leveling command pairs the spec names: "Change level"
// (promote/demote — this heading's level ± 1) and "Shift branch
// level ±1" (the WHOLE ALG-060 branch's levels ± 1). Both send
// `heading_update` through the ONE MatrixActions object
// (`heading.changeLevel`/`heading.shiftBranch` — the wire's mutually
// exclusive operations, D-191) DIRECTLY, no confirmation: a level
// change discards no stored content — the section record and its
// items survive (NFR-021's own rename/move class) — and the outcome
// is the same quiet posture. The disable STATES are computed from
// the row/branch facts BEFORE the send: a heading tops out at level
// 6 and bottoms at level 2 (LIB-032), and the branch arms read the
// branch's depth bounds (the grid's walk over the full list,
// tree.ts's headingBranchLevelBounds — the D-341 reading-2 posture:
// tree facts arrive as props). The ceiling half is the independent
// fact — a branch holding a level-6 heading cannot shift deeper,
// whatever the row's own level; the floor half coincides with the
// row's own level (ALG-060 keeps every branch member strictly
// deeper than its root), so branch-promote's disable mirrors
// promote's. The backend's E_VALIDATION stays the defensive backstop
// for stale data; a refusal folds nothing and never rejects.
import { computed, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import HeadingDialog from '../library/HeadingDialog.vue'
import type { HeadingPayload, HeadingResult } from '../library/HeadingDialog.vue'
import HeadingDeleteDialog from '../library/HeadingDeleteDialog.vue'
import type { HeadingDeleteResult } from '../library/HeadingDeleteDialog.vue'
import { PINNED_W, PROJ_W } from './grid-metrics'
import { collapseToken, headingLevel, type MatrixHeadingTree } from './tree'
import { injectMatrixActions } from '../../stores/matrix/actions'
import { injectMatrixUi } from '../../stores/matrix/ui'
import { useDialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The heading row: the tree facts (name, depth, the optional
   *  LIB-032 skip pair, the optional served id). */
  readonly heading: MatrixHeadingTree
  /** The visible project column count: the fill cell spans them. Zero
   *  visible columns (reachable only through out-of-band state — the
   *  select always leaves one) renders NO fill cell: an
   *  aria-colspan="0" would be invalid ARIA, a defaulted span of 1 a
   *  lie — the absent cell is the honest arm (round-1 P3-3, D-316). */
  readonly columnCount: number
  /**
   * LIB-037's membership fact (D-341 reading 2): true when THIS
   * heading's section holds at least one row — the grid's walk over
   * the FULL ordered list (tree.ts's headingSectionsWithItems;
   * hidden and collapsed rows count, never a visibility filter). The
   * trash combines it with the row's own level: a non-empty ROOT
   * (level 2) is undeletable, every nested heading and every empty
   * root stays deletable.
   */
  readonly sectionHasItems: boolean
  /**
   * The branch's shallowest tree depth (T-197, LIB-032/ALG-062): the
   * minimum depth among the heading rows of THIS heading's ALG-060
   * branch (the grid's walk over the full list — tree.ts's
   * headingBranchLevelBounds, the D-341 reading-2 posture). The
   * "Shift branch level −1" arm combines it with the 2–6 range: a
   * branch whose shallowest heading sits at level 2 (depth 0) cannot
   * shift shallower. The shallowest heading IS this row itself
   * (ALG-060 closes a branch at the first same-or-shallower heading,
   * so every member is strictly deeper than its root) — the floor
   * coincides with the row's own level in every reachable tree; the
   * min-form stays for the card's min/max wording and the walk's
   * symmetric shape.
   */
  readonly branchMinDepth: number
  /** The branch's deepest tree depth — the "Shift branch level +1"
   *  arm's ceiling fact: a branch whose deepest heading sits at
   *  level 6 (depth 4) cannot shift deeper (ALG-062). The
   *  load-bearing half: any member — however deeply nested — can
   *  put it at the ceiling. */
  readonly branchMaxDepth: number
  /**
   * The keyboard move pair's disable facts (T-495, LIB-003/004,
   * D-441): the grid's per-row plan facts (row-move.ts) — a direction
   * with no plan (the parent scope's first/last child, the list's
   * edges, the seed world's missing ids) renders disabled, the
   * structural-deadness class (D-437 reading 1); the send itself is
   * the GRID's dispatch (the lists live there), not this fragment's.
   * Absent on bare mounts — both directions disabled (the honest
   * default: no plan facts, no act).
   */
  readonly moveUpDisabled?: boolean
  readonly moveDownDisabled?: boolean
}>()

/**
 * The row's events: the keyboard move pair's requests (T-495, D-441
 * reading 4 — the grid dispatches; this fragment stays
 * container-agnostic: props in, events out).
 */
const emit = defineEmits<{ 'move-up': []; 'move-down': [] }>()

const { t } = useI18n()

// The UI-state owner (T-153's, injected from below — never a second
// owner): the collapse set is THIS row's writer (the caret) and the
// grid's reader; the search query feeds the bypass arm of the
// announced state. The key is tree.ts's collapseToken — the heading's
// identity token in the serving layer's own vocabulary: the served id
// in the live world (the mapped rows all carry it), the demo model's
// name in the seed world (ui.ts's identity note; the D-394 meaning
// change of the stored `ui.tree_collapse` tokens is T-444/D-403's —
// stale name-tokens match no id and are inert). The toggle's write
// persists through App.vue's collapse bridge (the §6.5
// `ui.tree_collapse` key — UI-004's between-launches half,
// T-430/D-394); this row's own contract is unchanged: a wholesale set
// replacement, never an in-place mutation.
const ui = injectMatrixUi()

/** The search bypass is in force while the query is non-blank (the
 *  grid's own definition — the same trim, the same blank rule). */
const bypassActive = computed(() => ui.searchQuery.value.trim() !== '')

/**
 * The announced state (round-1 P2-2): what the caret announces must
 * match what the user can observe (NFR-019/022's name/role/value
 * rule). While the BYPASS is active every rendered heading's subtree
 * is exposed to the search — a heading with no matching descendant is
 * not rendered at all — so the control announces EXPANDED regardless
 * of the set (the toggle still writes it; the flip becomes visible
 * the moment the search clears). At rest the set alone rules, as
 * before.
 */
const expanded = computed(
  () => bypassActive.value || !ui.collapsedSectionIds.value.has(collapseToken(props.heading)),
)

/** The toggle: wholesale set replacement (the owner's posture — a
 *  new Set, never an in-place mutation). */
const toggleCollapsed = (): void => {
  const previous = ui.collapsedSectionIds.value
  const next = new Set(previous)
  const token = collapseToken(props.heading)
  if (next.has(token)) {
    next.delete(token)
  } else {
    next.add(token)
  }
  ui.collapsedSectionIds.value = next
}

/**
 * The warning icon's text (LIB-032/D-305): ONE computed string for
 * the visually-hidden label AND the sighted tooltip — interpolating
 * the served `fromLevel` (D-199's "which level is skipped" answer)
 * and falling back to the fact-free string when the pair's other half
 * is absent. The round-1 P2-1: a title-only fact is mouse-only; the
 * label carries it to screen-reader users too.
 */
const skipTitle = computed(() =>
  props.heading.fromLevel != null
    ? t('matrix.row.levelSkippedFrom', { from: props.heading.fromLevel })
    : t('matrix.row.levelSkipped'),
)

// --- The heading lifecycle flows (T-196, D-341): live exactly when
// --- the row carries the served id; the wiring loudness mirrors the
// --- instruction row's (a carried id without a provider is a
// --- mount-time error).
const headingActions = props.heading.id === undefined ? undefined : injectMatrixActions()

/** The row's markdown level (tree.ts's own mapping — depth 0 is a
 *  level-2 heading). */
const level = computed(() => headingLevel(props.heading.depth))

/** LIB-037's disable: a root (level 2) whose section holds an item. */
const deleteDisabled = computed(() => level.value === 2 && props.sectionHasItems)

/** LIB-030's "+" disable: the domain tops out at level 6. */
const addDisabled = computed(() => level.value >= 6)

/**
 * The level commands' disables (T-197, LIB-032/ALG-062): computed
 * from the row/branch facts BEFORE the send — the backend's
 * E_VALIDATION is the defensive backstop for stale data only. The
 * "Change level" pair reads the row's own level (bottom 2, top 6);
 * the "Shift branch level ±1" pair reads the BRANCH's bounds — a
 * branch holding a level-6 heading cannot shift deeper, whatever
 * the row's own level is (the whole-branch all-or-nothing rule).
 * On the floor side the branch minimum IS the row's own level
 * (ALG-060: every branch member is strictly deeper than its root —
 * only the root can sit at the branch's floor, which is why core's
 * floor rejection names the root alone and its ceiling rejection
 * any member), so the branch-promote disable coincides with
 * promote's in every reachable tree — the min-form stays for the
 * card's min/max wording, the walk's symmetric shape.
 */
const branchMinLevel = computed(() => headingLevel(props.branchMinDepth))
const branchMaxLevel = computed(() => headingLevel(props.branchMaxDepth))
const promoteDisabled = computed(() => level.value <= 2)
const demoteDisabled = computed(() => level.value >= 6)
const branchPromoteDisabled = computed(() => branchMinLevel.value <= 2)
const branchDemoteDisabled = computed(() => branchMaxLevel.value >= 6)

/**
 * The add/rename dialog (the T-149 owner rule — the row is the
 * component the flow starts from): the component instance mounts
 * `v-if` at this row while open, and its DOM anchor is document.body
 * via the dialog's own Teleport (T-549/D-485). One window, the
 * payload decides the arm — the demo's shared #heading-dialog.
 */
const flowAsk = useDialog<HeadingPayload, HeadingResult>()

/**
 * The delete confirmation (the T-149 owner rule; the HideInstruction
 * ask's exact shape — a void-payload window, the row snapshots the
 * id at ask time).
 */
const deleteAsk = useDialog<void, HeadingDeleteResult>()

/** The pending flow's facts — the ASK-TIME snapshots (nothing here
 *  needs reactivity; the header's pendingBulk posture). */
let pendingDeleteId: string | null = null

/**
 * The "+" arm: opens the add dialog with the child facts — the
 * payload's level is THIS row's level + 1 (the disable at level 6
 * keeps it within 2–6; no extra clamp — D-341 reading 3) and the
 * parent id/name are this row's. Unfed (the seed world: no id) the
 * click writes nothing and opens nothing.
 */
function onAddClick(): void {
  const id = props.heading.id
  if (id === undefined) return
  flowAsk.show({
    mode: 'add',
    level: level.value + 1,
    parentId: id,
    parentName: props.heading.name,
  })
}

/** The pencil arm: opens the rename dialog prefilled with the row's
 *  current name (the demo's openHeadingDialog). Unfed: inert. */
function onRenameClick(): void {
  const id = props.heading.id
  if (id === undefined) return
  flowAsk.show({ mode: 'rename', headingId: id, initialName: props.heading.name })
}

/**
 * The level commands' arms (T-197, LIB-032/ALG-062): direct sends —
 * no confirmation window (NFR-021's own class: a level change keeps
 * the section record and its items, only the level value moves) —
 * through the ONE MatrixActions object (`heading.changeLevel` with
 * the new level, `heading.shiftBranch` with the closed −1|+1 delta;
 * D-191's mutually exclusive operations). Fire-and-forget (the
 * quiet posture, D-314 P2-5): the store answers WriteOutcome, a
 * refusal folds nothing and never rejects. The disable computeds
 * keep every enabled arm within the wire's closed value sets — the
 * backend's E_VALIDATION is the backstop for stale data. Unfed
 * (the seed world: no id) the click is inert. The second guard arm
 * (`headingActions === undefined`) is TS's narrowing, not a
 * behavioral claim: the actions exist whenever the id does (the
 * mount-time inject contract).
 */
function onPromoteClick(): void {
  const id = props.heading.id
  if (id === undefined || headingActions === undefined) return
  fireAndForget(headingActions.heading.changeLevel(id, level.value - 1))
}

function onDemoteClick(): void {
  const id = props.heading.id
  if (id === undefined || headingActions === undefined) return
  fireAndForget(headingActions.heading.changeLevel(id, level.value + 1))
}

function onBranchPromoteClick(): void {
  const id = props.heading.id
  if (id === undefined || headingActions === undefined) return
  fireAndForget(headingActions.heading.shiftBranch(id, -1))
}

function onBranchDemoteClick(): void {
  const id = props.heading.id
  if (id === undefined || headingActions === undefined) return
  fireAndForget(headingActions.heading.shiftBranch(id, 1))
}

/**
 * The trash arm: the DISABLED ATTRIBUTE is the whole guard — the
 * user's seat cannot click a disabled control (the browser blocks
 * the UA activation path; `element.click()` on a disabled button
 * does nothing), and happy-dom swallows both `trigger()` and a
 * forced `dispatchEvent` on the disabled element (probed during the
 * T-196 battery: neither path fires the handler). Real browsers DO
 * deliver a programmatic `dispatchEvent` to a disabled button's
 * listeners — only the activation path is blocked — but no app path
 * dispatches on a disabled button, so the demo's
 * `if (btn.disabled) return` re-check was examined and REJECTED
 * (D-341's battery record): it re-tests a fact no reachable path
 * violates, and no test can drive it without reaching past the
 * component's interface — unobservable dead code. Unfed (the seed
 * world: no id) the click is inert.
 */
function onDeleteClick(): void {
  const id = props.heading.id
  if (id === undefined) return
  pendingDeleteId = id
  deleteAsk.show()
}

// The confirmation's answer (the T-149 contract: the owner inspects
// the typed result after the close). 'delete' sends the snapshot;
// 'cancel'/'close' drop it and clear the arm.
watch(
  () => deleteAsk.open,
  (open) => {
    if (open) return
    const id = pendingDeleteId
    pendingDeleteId = null
    if (id === null || deleteAsk.result !== 'delete' || headingActions === undefined) return
    fireAndForget(headingActions.heading.deleteHeading(id))
  },
)

/** The prototype's per-button tooltip/label (the demo sets title AND
 *  aria-label to the same string — the parity pattern): the "+" names
 *  the child it adds, or the LIB-030 reason at level 6; the trash
 *  names the delete, or the LIB-037 reason on a non-empty root. The
 *  level pair names the command ("Change level — …") with the exact
 *  from → to levels, or the boundary reason; the branch pair names
 *  "Shift branch level ±1" with its direction, or the whole-branch
 *  boundary reason (ALG-062). */
const addTitle = computed(() =>
  addDisabled.value
    ? t('library.headingActions.addAtLimit')
    : t('library.heading.titleAddUnder', { name: props.heading.name }),
)
const deleteTitle = computed(() =>
  deleteDisabled.value
    ? t('library.headingActions.removeBlocked')
    : t('library.headingActions.remove', { name: props.heading.name }),
)
const promoteTitle = computed(() =>
  promoteDisabled.value
    ? t('library.headingActions.promoteBlocked', { name: props.heading.name })
    : t('library.headingActions.promote', {
        name: props.heading.name,
        from: level.value,
        to: level.value - 1,
      }),
)
const demoteTitle = computed(() =>
  demoteDisabled.value
    ? t('library.headingActions.demoteBlocked', { name: props.heading.name })
    : t('library.headingActions.demote', {
        name: props.heading.name,
        from: level.value,
        to: level.value + 1,
      }),
)
const branchPromoteTitle = computed(() =>
  branchPromoteDisabled.value
    ? t('library.headingActions.branchPromoteBlocked')
    : t('library.headingActions.branchPromote', { name: props.heading.name }),
)
const branchDemoteTitle = computed(() =>
  branchDemoteDisabled.value
    ? t('library.headingActions.branchDemoteBlocked')
    : t('library.headingActions.branchDemote', { name: props.heading.name }),
)

/**
 * The keyboard move pair's labels (T-495, D-441): the disabled
 * direction's accessible name states the boundary reason (the
 * disable-with-reason parity pattern this cluster already follows);
 * the enabled one names the command.
 */
const moveUpTitle = computed(() =>
  props.moveUpDisabled === true
    ? t('library.headingActions.moveUpBlocked', { name: props.heading.name })
    : t('library.headingActions.moveUp', { name: props.heading.name }),
)
const moveDownTitle = computed(() =>
  props.moveDownDisabled === true
    ? t('library.headingActions.moveDownBlocked', { name: props.heading.name })
    : t('library.headingActions.moveDown', { name: props.heading.name }),
)

/** The fill cell's inline style (the same contract as the
 *  instruction row's cells). */
const fillStyle = computed((): CSSProperties => ({
  position: 'absolute',
  insetBlockStart: '0',
  insetInlineStart: `${PINNED_W}px`,
  inlineSize: `${props.columnCount * PROJ_W}px`,
  blockSize: '100%',
}))
</script>

<template>
  <!-- The pinned check cell (empty, decorative — the mock-up's
       aria-hidden fill). -->
  <div class="c-check" aria-hidden="true"></div>
  <!-- data-level is the demo's markup fact (the section's `##`/`###`
       depth: tree depth 0 is a level-2 heading, 1 a level-3 one) —
       rendered through tree.ts's level↔depth mapping (T-170). -->
  <div
    role="rowheader"
    class="c-name"
    aria-colindex="2"
    :data-level="headingLevel(heading.depth)"
    :style="{ '--depth': heading.depth }"
  >
    <span class="name-wrap"
      ><button
        type="button"
        class="caret-btn"
        :aria-expanded="expanded"
        :aria-label="t('matrix.row.toggleSection', { name: heading.name })"
        @click="toggleCollapsed"
      ></button
      ><span class="hname">{{ heading.name }}</span
      ><!-- LIB-032: the level-skip warning icon — on exactly the rows
           the wire-served flag marks (D-199; never recomputed). The
           glyph is decorative; the info is the visually-hidden label —
           the SAME computed string the tooltip carries, so the served
           fromLevel reaches screen-reader users too (the round-1
           P2-1; the title alone was mouse-only) — and the title stays
           the sighted hover. -->
      <span v-if="heading.levelSkipped" class="skip-warn" :title="skipTitle">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-6h2v6z" />
        </svg>
        <span class="visually-hidden">{{ skipTitle }}</span> </span
      ><!-- The demo's three heading action buttons (T-196, D-341):
           initHeadingTools' append order — "+" (a child, level + 1),
           pencil (rename), trash (delete); the glyphs are the
           prototype's ICONS.add/edit/delete paths verbatim. Each
           button's title AND aria-label carry the same string (the
           demo's parity): the "+" names the child it adds — or the
           LIB-030 reason at level 6 (disabled) —, the pencil names
           the rename, the trash names the delete — or the LIB-037
           reason on a non-empty root (disabled — the attribute is
           the whole stale-click guard: a disabled control never
           dispatches click, natively). Inert without the served id
           (the seed world; the unfed-seam posture). -->
      <button
        type="button"
        class="hbtn hbtn--add"
        :disabled="addDisabled"
        :title="addTitle"
        :aria-label="addTitle"
        @click="onAddClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z" />
        </svg>
      </button>
      <button
        type="button"
        class="hbtn hbtn--rename"
        :title="t('library.headingActions.rename', { name: heading.name })"
        :aria-label="t('library.headingActions.rename', { name: heading.name })"
        @click="onRenameClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
          />
        </svg>
      </button>
      <button
        type="button"
        class="hbtn hbtn--delete"
        :disabled="deleteDisabled"
        :title="deleteTitle"
        :aria-label="deleteTitle"
        @click="onDeleteClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
        </svg></button
      ><!-- The manual re-leveling command pairs (T-197, LIB-032/
           ALG-062), appended after the demo's trio: "Change level"
           (single chevrons — this heading's level − 1 / + 1) and
           "Shift branch level ±1" (double chevrons — the whole
           ALG-060 branch ± 1). Same parity pattern (title AND
           aria-label), same disabled-attribute guard, same
           seed-world inertia: the sends are direct (no confirmation
           — NFR-021's rename/move class), fire-and-forget. -->
      <button
        type="button"
        class="hbtn hbtn--promote"
        :disabled="promoteDisabled"
        :title="promoteTitle"
        :aria-label="promoteTitle"
        @click="onPromoteClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z" />
        </svg>
      </button>
      <button
        type="button"
        class="hbtn hbtn--demote"
        :disabled="demoteDisabled"
        :title="demoteTitle"
        :aria-label="demoteTitle"
        @click="onDemoteClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z" />
        </svg>
      </button>
      <button
        type="button"
        class="hbtn hbtn--branch-promote"
        :disabled="branchPromoteDisabled"
        :title="branchPromoteTitle"
        :aria-label="branchPromoteTitle"
        @click="onBranchPromoteClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M7.41 9.41 12 4.83l4.59 4.58L18 8l-6-6-6 6zM7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z"
          />
        </svg>
      </button>
      <button
        type="button"
        class="hbtn hbtn--branch-demote"
        :disabled="branchDemoteDisabled"
        :title="branchDemoteTitle"
        :aria-label="branchDemoteTitle"
        @click="onBranchDemoteClick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6zM7.41 14.59 12 19.17l4.59-4.58L18 16l-6 6-6-6z"
          />
        </svg></button
      ><!-- The keyboard move pair (T-495, LIB-003/004, D-441),
           appended after the re-leveling pairs: "Move up / Move down"
           — one sibling step per press, the branch's levels never
           moving (a swap re-parents nothing; re-parenting stays the
           drag's). The DISABLED ATTRIBUTE is the whole guard (the
           boundary or the seed world's missing ids make the command
           structurally dead — the D-341 posture); the send is the
           grid's dispatch (the direction event out, the lists live
           there). The arrow-with-stem glyphs are distinct from the
           level pairs' bare chevrons on purpose — a different command
           never shares its neighbor's glyph. -->
      <button
        type="button"
        class="hbtn hbtn--move-up move-btn--up"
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
        class="hbtn hbtn--move-down move-btn--down"
        :disabled="moveDownDisabled ?? true"
        :title="moveDownTitle"
        :aria-label="moveDownTitle"
        @click="emit('move-down')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z" />
        </svg></button
    ></span>
  </div>
  <!-- The fill cell: one cell spanning every project column — the
       virtual window renders no per-column cells here, so the span is
       announced with aria-colspan (aria-colindex of the FIRST spanned
       column) and positioned across the full columns' width. With NO
       visible column the cell is absent (the honest arm — a span of 0
       would be invalid ARIA, P3-3/D-316). -->
  <div
    v-if="columnCount > 0"
    role="gridcell"
    class="c-fill"
    aria-colindex="3"
    :aria-colspan="columnCount"
    :style="fillStyle"
  ></div>
  <!-- The row's add/rename dialog (T-196, LIB-030/031): one window,
       the payload decides the arm — mounted while open (the T-149
       owner rule; the header's exact posture). The dialog anchors at
       the document root (its own Teleport, T-549/D-485): a top-layer
       dialog is position-safe at any anchor, but WebKitGTK's aria-modal
       pruning dropped the fragment-anchored dialogs in the live walk
       (app-level anchors exposed; nested anchors untested). -->
  <HeadingDialog v-if="flowAsk.open" :dialog="flowAsk" />
  <!-- The row's delete confirmation (T-196, LIB-033, UI-010): the
       ask over the ask-time id snapshot; only the confirmed result
       sends (the D-334 posture). Root anchor: see the T-549 note above. -->
  <HeadingDeleteDialog v-if="deleteAsk.open" :dialog="deleteAsk" />
</template>
