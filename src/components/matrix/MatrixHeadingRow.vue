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
// outcome is fire-and-forget (the family's quiet posture, D-314
// P2-5): a wire refusal — a stale id, the LIB-037 refusal — leaves
// the tree untouched; the state re-trues on the next read.
import { computed, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import HeadingDialog from '../library/HeadingDialog.vue'
import type { HeadingPayload, HeadingResult } from '../library/HeadingDialog.vue'
import HeadingDeleteDialog from '../library/HeadingDeleteDialog.vue'
import type { HeadingDeleteResult } from '../library/HeadingDeleteDialog.vue'
import { PINNED_W, PROJ_W } from './grid-metrics'
import { headingLevel, type MatrixHeadingTree } from './tree'
import { injectMatrixActions } from '../../stores/matrix/actions'
import { injectMatrixUi } from '../../stores/matrix/ui'
import { useDialog } from '../ui/useDialog'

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
}>()

const { t } = useI18n()

// The UI-state owner (T-153's, injected from below — never a second
// owner): the collapse set is THIS row's writer (the caret) and the
// grid's reader; the search query feeds the bypass arm of the
// announced state. The key is the heading's identity token in the
// serving layer's own vocabulary — the demo model's name today, the
// DB-002 id when the conversion card serves the tree (ui.ts's
// identity note, D-316).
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
  () => bypassActive.value || !ui.collapsedSectionIds.value.has(props.heading.name),
)

/** The toggle: wholesale set replacement (the owner's posture — a
 *  new Set, never an in-place mutation). */
const toggleCollapsed = (): void => {
  const previous = ui.collapsedSectionIds.value
  const next = new Set(previous)
  if (next.has(props.heading.name)) {
    next.delete(props.heading.name)
  } else {
    next.add(props.heading.name)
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
 * The add/rename dialog (the T-149 owner rule — the row is the
 * component the flow starts from): mounted `v-if` at this row's
 * fragment while open. BaseModal is a native top-layer `<dialog>`, so
 * the row-fragment mount point is position-safe (the header's
 * recorded reasoning, T-184). One window, the payload decides the
 * arm — the demo's shared #heading-dialog.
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
    void headingActions.heading.deleteHeading(id)
  },
)

/** The prototype's per-button tooltip/label (the demo sets title AND
 *  aria-label to the same string — the parity pattern): the "+" names
 *  the child it adds, or the LIB-030 reason at level 6; the trash
 *  names the delete, or the LIB-037 reason on a non-empty root. */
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
       owner rule; the header's exact posture). BaseModal is a native
       top-layer <dialog> — the row-fragment mount point is
       position-safe. -->
  <HeadingDialog v-if="flowAsk.open" :dialog="flowAsk" />
  <!-- The row's delete confirmation (T-196, LIB-033, UI-010): the
       ask over the ask-time id snapshot; only the confirmed result
       sends (the D-334 posture). -->
  <HeadingDeleteDialog v-if="deleteAsk.open" :dialog="deleteAsk" />
</template>
