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
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { PINNED_W, PROJ_W } from './grid-metrics'
import { headingLevel, type MatrixHeadingTree } from './tree'
import { injectMatrixUi } from '../../stores/matrix/ui'

const props = defineProps<{
  /** The heading row: the tree facts (name, depth, the optional
   *  LIB-032 skip pair). */
  readonly heading: MatrixHeadingTree
  /** The visible project column count: the fill cell spans them. Zero
   *  visible columns (reachable only through out-of-band state — the
   *  select always leaves one) renders NO fill cell: an
   *  aria-colspan="0" would be invalid ARIA, a defaulted span of 1 a
   *  lie — the absent cell is the honest arm (round-1 P3-3, D-316). */
  readonly columnCount: number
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
        <span class="visually-hidden">{{ skipTitle }}</span>
      </span></span
    >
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
    :style="{
      position: 'absolute',
      insetBlockStart: '0',
      insetInlineStart: `${PINNED_W}px`,
      inlineSize: `${columnCount * PROJ_W}px`,
      blockSize: '100%',
    }"
  ></div>
</template>
