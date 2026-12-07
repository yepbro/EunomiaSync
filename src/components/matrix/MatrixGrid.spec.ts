// The virtualized matrix grid (T-169, MAIN-010, NFR-017/NFR-019/
// NFR-022, §12.2): the UI-012 empty states, the D-14 search slice and
// the persistent live region moved here from MatrixFrame.spec.ts (the
// container moved — the tests follow the owner), plus the
// virtualization battery: the §12.2 DOM budget on the L data set as a
// REAL DOM oracle, the row/column windows under scroll, the pinned
// first column and header row, the ARIA grid facts, the row-height
// floor, the unmeasured fallback and the D-294 layer-heal contract.
//
// The oracles are the spec literals and the real DOM, never the
// library's claims: the budget test mounts the L set (500 projects ×
// 1000 instructions + 100 headings, the §12.2 data set L) at the app's
// reference window (1280×800 — tauri.conf.json's default) and counts
// the grid's actual element subtree against the spec's 3000-node
// target. Virtualization is driven through real scroll events; sizes
// are stubbed on the scroll element because happy-dom has no layout
// (the floating-owner.spec.ts viewport-shadowing pattern).
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the project-palette.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'
import MatrixGrid from './MatrixGrid.vue'
import {
  CHIP_BORDER_W,
  CHIP_CHAR_W,
  CHIP_DOT_W,
  CHIP_GAP_W,
  CHIP_PAD_W,
  CHIP_STRIP_W,
  CHECK_W,
  NAME_W,
  PINNED_W,
  PROJ_W,
  colX,
  totalHeight,
  totalWidth,
} from './grid-metrics'
import type { MatrixInstructionTree, MatrixRow } from './tree'
import { i18n } from '../../i18n'
import { matrixUiKey, useMatrixUi, type MatrixUi } from '../../stores/matrix/ui'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

const project = (name: string, label = 'EUNOMI'): Project => ({
  name,
  label,
  color: '#2563eb',
  description: '',
  path: `/srv/${name}`,
  origin: 'manual',
  scheme: 'A',
  baseFile: 'AGENTS.md',
  extraLocal: false,
  extraLocalPos: 'end',
  extraProject: false,
  extraProjectPos: 'end',
  syncedAt: '19 Nov 2026, 09:14 (UTC+3)',
  runs: 3,
  status: 'ok',
})

/** A minimal controlled library: two top-level sections, one nested. */
const library: readonly LibraryRow[] = [
  { kind: 'heading', name: 'General', depth: 0 },
  { kind: 'heading', name: 'Communication', depth: 1 },
  {
    kind: 'instruction',
    name: 'Language of responses',
    depth: 2,
    text: 'English.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Response tone',
    depth: 2,
    text: 'Neutral.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Naming',
    depth: 2,
    text: 'camelCase.',
    hidden: false,
    variants: [],
  },
  { kind: 'heading', name: 'Git Workflow', depth: 0 },
  {
    kind: 'instruction',
    name: 'Commit messages',
    depth: 1,
    text: 'Imperative.',
    hidden: false,
    variants: [],
  },
]

/**
 * A "not assigned" cell for every seed instruction × seed project
 * pair, keyed by the pair's own token (the seed world's names). The
 * row fragment resolves via `cellFor` with the per-world NONE defaults
 * (T-512/D-458), so a missing cell is a rendered empty cell — the
 * fixture's totality is the seed matrix's own full-matrix posture,
 * not a crash guard. The kb battery's id-ROW fixtures pass seed
 * projects, so their lookups ride `selectionToken` and resolve
 * nothing — those mounts deliberately exercise the none default (the
 * cells stay inert there; the mounts' own comment at the helper
 * below). (The rows are read for kind/name only — the served-token
 * battery passes MatrixRow literals, not just the seed's LibraryRow.)
 */
const assignmentsFor = (
  rows: readonly { readonly kind: string; readonly name: string }[],
  projects: readonly Project[],
): AssignmentMatrix => {
  const matrix: Record<string, Record<string, Assignment>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    matrix[row.name] = {}
    for (const project of projects) {
      matrix[row.name][project.name] = { state: 'none', dirty: false }
    }
  }
  return matrix
}

const solo = project('EunomiaSync')

// ---------------------------------------------------------------------------
// The L data set (§12.2): 500 projects, 1000 instructions, 100 headings,
// 100,000 assignments (20% of the 500×1000 cells), 3 variants per
// instruction. Rows are plain data; the assignment matrix materializes
// cells on demand through a Proxy — the grid reads only the window's
// cells (point lookups), so a 500,000-entry literal would be dead weight
// in the fixture while testing nothing extra.
// ---------------------------------------------------------------------------

const L_PROJECTS: readonly Project[] = Array.from({ length: 500 }, (_, c) => project(`p${c}`))

// SINCE T-557/D-487 the L rows carry the SERVED labels fact — the
// D-483 follow-up's blindness fix: the budget test must measure the
// chip seam, not a structurally label-free world (that blindness was
// why the unit budget stayed green while the browser read 51 870
// nodes). The label shape here is the DOM-WORST CASE — the first 200
// instructions list EVERY project (one instruction assigned
// everywhere) — deliberately harder than the served generator's
// 2D-uniform spread (D-487's pair law: ~100 projects per
// instruction, spread across the whole column range), so the unit
// budget stays the conservative pin while the e2e gate measures the
// served world. The chip's identity is the fixture world's own key
// (the name — these Project fixtures carry no id); the label text
// rides the fixture project's own 6-char label, so the window
// arithmetic sees the widest honest chips. The rows stay
// `LibraryRow`-shaped plus the optional labels fact (the MatrixRow
// union's MatrixInstructionTree arm accepts the extra field — the
// seed rows without labels flow through unchanged).
const L_SERVED_LABEL_ROWS = 200

const L_ROWS: readonly (LibraryRow | MatrixInstructionTree)[] = (() => {
  const rows: (LibraryRow | MatrixInstructionTree)[] = []
  let i = 0
  for (let h = 0; h < 100; h++) {
    const headingDepth = (h % 2) as 0 | 1
    rows.push({ kind: 'heading', name: `h${h}`, depth: headingDepth })
    for (let k = 0; k < 10; k++, i++) {
      rows.push({
        kind: 'instruction',
        name: `i${i}`,
        depth: (headingDepth === 0 ? 1 : 2) as 1 | 2,
        text: `Instruction ${i}.`,
        hidden: false,
        variants: [
          { name: `v${i}-1`, text: `First variant of instruction ${i}.` },
          { name: `v${i}-2`, text: `Second variant of instruction ${i}.` },
          { name: `v${i}-3`, text: `Third variant of instruction ${i}.` },
        ],
        ...(i < L_SERVED_LABEL_ROWS
          ? {
              labels: L_PROJECTS.map((p) => ({
                projectId: p.name,
                name: p.name,
                label: p.label,
                color: p.color,
              })),
            }
          : {}),
      })
    }
  }
  return rows
})()

/** Deterministic ~20% assignment pattern (100,000 of the 500,000 cells). */
const lCellAssigned = (row: number, col: number): boolean => (row * 31 + col * 17) % 5 === 0

const L_ASSIGNMENTS = new Proxy(
  {},
  {
    get: (_target, rowKey: unknown) => {
      if (typeof rowKey !== 'string' || !rowKey.startsWith('i')) return undefined
      const row = Number(rowKey.slice(1))
      return new Proxy(
        {},
        {
          get: (_target2, colKey: unknown) => {
            if (typeof colKey !== 'string' || !colKey.startsWith('p')) return undefined
            const col = Number(colKey.slice(1))
            return lCellAssigned(row, Number.isNaN(col) ? 0 : col)
              ? { state: 'variant', variant: `v${row}-1`, dirty: false }
              : { state: 'none', dirty: false }
          },
        },
      )
    },
  },
) as unknown as AssignmentMatrix

// ---------------------------------------------------------------------------
// Mounting helpers (the floating-owner.spec.ts discipline: every wrapper
// unmounted in afterEach — a failed assertion must not leak mounted
// components into the next test).
// ---------------------------------------------------------------------------

const mounted: VueWrapper[] = []

// The matrix's UI-state owner (T-153's, D-316): the grid injects it —
// every mount provides a fresh owner through the mount options (VTU
// hands symbol keys to app.provide), and the helper holds the very
// instance so the tests drive the refs exactly the way the toolbar
// and the caret do.
let ui: MatrixUi | null = null

const mountGrid = (props: {
  projects: readonly Project[]
  // The MatrixRow union: the seed fixtures stay assignable (D-403's
  // own posture) and the served-token battery passes id-carrying rows.
  rows: readonly MatrixRow[]
  assignments: AssignmentMatrix
}): VueWrapper => {
  const owner = useMatrixUi()
  ui = owner
  // Attached to the document: the heal watcher (and the owner's own
  // visibility rule) key on the trigger's isConnected — a detached
  // tree would close every layer at once (the floating-owner.spec.ts
  // frame-mount pattern).
  // The actions owner rides the mount options too (the
  // MatrixTreeRows.spec mountFlowGrid posture): the grid's actions
  // inject is the deliberately NULLABLE one (MatrixGrid.vue — the
  // showcase posture), so a bare mount works but warns
  // "injection not found" per rendered cell — the flood that drowned
  // CI (D-336). No test here dispatches (the drag/dispatch seams
  // have their own specs) and these mounts feed no served CELL ID
  // PAIR — since T-512/D-458 the pair rides only when BOTH halves are
  // served (a served column carries the project id; the seed `Project`
  // fixtures here carry none, so the kb battery's id-ROW fixtures stay
  // inert at the cells); note
  // the owner is mostly LIVE — its sends run through the real stores
  // and only the unwired shapes throw — which is exactly why nothing
  // in this file may reach it.
  const wrapper = mount(MatrixGrid, {
    global: {
      plugins: [i18n],
      provide: { [matrixUiKey]: owner, [matrixActionsKey]: createMatrixActions() },
    },
    props,
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/**
 * Stubs the grid scroller's client sizes (happy-dom has no layout: the
 * instance properties shadow the accessors — the frozen spec's
 * viewport pattern) and lets the virtualizers measure. Must be called
 * between mount() and the first nextTick: the template refs bind
 * synchronously during the mount patch, the virtualizer's watchers
 * flush after — the sizes are read exactly once in between.
 */
const measureGrid = async (wrapper: VueWrapper, width: number, height: number): Promise<void> => {
  const scroller = wrapper.get('[role="grid"]').element as HTMLElement
  Object.defineProperty(scroller, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { value: height, configurable: true })
  await nextTick()
  await nextTick()
}

/** Scrolls the grid for real (set offset, dispatch scroll, settle). */
const scrollGrid = async (wrapper: VueWrapper, top: number, left = 0): Promise<void> => {
  const scroller = wrapper.get('[role="grid"]').element as HTMLElement
  scroller.scrollTop = top
  scroller.scrollLeft = left
  scroller.dispatchEvent(new Event('scroll'))
  await nextTick()
  await nextTick()
}

/** The body rows' aria-rowindex values, in DOM order. */
const renderedRowIndexes = (wrapper: VueWrapper): number[] =>
  wrapper.findAll('.grid-body [role="row"]').map((row) => Number(row.attributes('aria-rowindex')))

/**
 * The eye button of the grid's first variant-assigned cell, with a
 * stable visible rect (happy-dom rects are all zero, and the owner's
 * visibility rule would close a layer anchored to a zero rect — the
 * frozen spec's stubTriggerRect pattern).
 */
const stubTriggerRect = (element: Element, top: number): void => {
  Object.defineProperty(element, 'getBoundingClientRect', {
    value: () => ({
      left: 300,
      right: 320,
      top,
      bottom: top + 20,
      x: 300,
      y: top,
      width: 20,
      height: 20,
    }),
    configurable: true,
  })
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const visibleRowNames = (wrapper: VueWrapper): string[] =>
  wrapper.findAll('.grid-body [role="row"]').map((row) => row.text())

describe('MatrixGrid: the DOM budget on the L set (§12.2, the card’s AC)', () => {
  it(
    'holds ≤ 3000 matrix DOM nodes on the L mocks at the reference window',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      const grid = wrapper.get('[role="grid"]').element
      // The oracle: the REAL element subtree of the grid (the spec's
      // "no more than 3000 matrix DOM nodes", §12.2), counted, not
      // derived from the library's claims. SINCE T-557/D-487 the L
      // rows carry the served labels fact (the first 200 instructions
      // list every project — the DOM-worst-case label world), so
      // this budget measures the CHIP SEAM the served world loads:
      // the windowed chips must fit inside the same 3000 the
      // chip-free grid held (D-483's 51 870-node world was exactly
      // this seam unwindowed).
      const nodes = grid.querySelectorAll('*').length
      expect(nodes).toBeLessThanOrEqual(3000)
      // The premise guard (the blindness lesson): the rest window
      // MUST actually carry chips — a fixture regression that
      // silently dropped the labels fact would green this budget on
      // a chip-free world again. The served window rows carry the
      // widest honest chips (6-char labels), windowed by the
      // D-487 clip arithmetic.
      const chips = wrapper.findAll('.grid-body .proj-chip')
      expect(chips.length).toBeGreaterThan(0)
      // And the window shape holds under the L spread: every
      // chip-carrying row renders the same bounded window (≤ the
      // ceiling's chip capacity at 6-char labels: 5), never the
      // 500-label model.
      const firstLabels = wrapper
        .findAll('.grid-body .row-labels')
        .map((strip) => strip.findAll('.proj-chip').length)
      expect(firstLabels.length).toBeGreaterThan(0)
      for (const count of firstLabels) expect(count).toBeLessThanOrEqual(5)
      // And the small DOM is the VIRTUAL WINDOW, not an empty grid:
      // the body renders a bounded slice of the 1100 rows, starting
      // at the first one (aria-rowindex 2 = the first data row; the
      // header row is aria-rowindex 1).
      const bodyRows = wrapper.findAll('.grid-body [role="row"]')
      expect(bodyRows.length).toBeGreaterThan(10)
      expect(bodyRows.length).toBeLessThan(200)
      expect(renderedRowIndexes(wrapper)[0]).toBe(2)
      // The columns are a window too: fewer project header cells than
      // the 500 projects, starting at the first column.
      const headers = wrapper.findAll('.grid-head [role="columnheader"][aria-colindex]')
      expect(headers.length).toBeGreaterThan(2)
      expect(headers.length).toBeLessThan(100)
    },
  )

  it(
    'renders the far end of the L set virtually — the window claim needs the far rows',
    { timeout: 30_000 },
    async () => {
      // The budget is meaningless if the grid quietly renders
      // everything: the window's existence is pinned by scrolling to
      // the FAR end — the last row's content must appear while the DOM
      // stays window-sized.
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 1099 * 28)
      const rows = wrapper.findAll('.grid-body [role="row"]')
      expect(rows.length).toBeLessThan(200)
      const indexes = renderedRowIndexes(wrapper)
      expect(indexes[0]).toBeGreaterThan(1000)
      expect(indexes[indexes.length - 1]).toBe(1101) // aria-rowindex = row + 2
      // The 1100th row (aria-rowindex 1101) is the set's last
      // instruction, i999 — the far row's CONTENT is in the DOM.
      expect(rows[rows.length - 1]!.text()).toContain('i999')
    },
  )
})

describe('MatrixGrid: virtual windows under scroll (MAIN-010)', () => {
  it(
    'the row window follows a vertical scroll; the body size stays put',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 14_000) // 500 rows down
      const indexes = renderedRowIndexes(wrapper)
      // The window's start sits a few rows above the exact offset — the
      // straddling row plus the overscan rows rendered beyond the edges.
      expect(indexes[0]).toBeGreaterThan(450)
      expect(indexes[0]).toBeLessThan(505)
      expect(indexes[indexes.length - 1]).toBeLessThan(1101)
      // The logical size did not change with the window (uniform rows).
      const body = wrapper.get('[role="rowgroup"].grid-body')
      expect(body.attributes('style')).toContain('block-size: 30800px')
    },
  )

  it(
    'the column window follows a horizontal scroll; the header follows it',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 0, 15_000) // 100 columns right
      // Body cells now carry the far columns' aria-colindex (column c is
      // aria-colindex c + 3): the first virtualized cell of the first
      // row sits past column 100.
      const windowIndexes = wrapper
        .findAll('.grid-body .matrix-row.row-instruction .c-cell')
        .map((cell) => Number(cell.attributes('aria-colindex')))
      // The window's start sits a few rows above the exact offset — the
      // straddling column plus the overscan column rendered beyond the
      // edges; the near columns are gone either way.
      expect(windowIndexes.length).toBeGreaterThan(0)
      expect(Math.min(...windowIndexes)).toBeGreaterThan(90)
      // The header shows the same window: a far project header exists.
      const headerIndexes = wrapper
        .findAll('.grid-head .c-proj')
        .map((header) => Number(header.attributes('aria-colindex')))
      expect(headerIndexes.length).toBeGreaterThan(0)
      expect(Math.min(...headerIndexes)).toBeGreaterThan(90)
      // The assertion pins the column virtualizer's margin ARITHMETIC
      // against the pinned strip: a correct `scrollMargin: PINNED_W`
      // starts the window at/before the strip's right edge (col 99
      // aria 100..101 here), a misaligned margin shifts the window
      // past it (col 102 with margin 0 — verified against the
      // installed virtual-core's binary search). With OVERSCAN_COLS 1
      // even the misaligned window still renders the straddling
      // column, so this pins the arithmetic, not a visible-coverage
      // guarantee.
      expect(Math.min(...windowIndexes)).toBeLessThanOrEqual(101)
    },
  )

  it(
    'the pinned pair is carried by every rendered row, not virtualized away',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 14_000, 15_000)
      for (const row of wrapper.findAll('.grid-body [role="row"]')) {
        // Every row — heading and instruction alike — keeps its pinned
        // pair; the instruction rows' pair carries the grid roles.
        expect(row.find('.c-check').exists()).toBe(true)
        expect(row.find('.c-name').exists()).toBe(true)
        if (row.classes().includes('row-instruction')) {
          expect(row.find('[role="gridcell"][aria-colindex="1"]').exists()).toBe(true)
          expect(row.find('[role="rowheader"][aria-colindex="2"]').exists()).toBe(true)
        }
      }
      // The corner headers are pinned in the header row too.
      expect(wrapper.find('.grid-head [role="columnheader"][aria-colindex="1"]').exists()).toBe(
        true,
      )
      expect(wrapper.find('.grid-head [role="columnheader"][aria-colindex="2"]').exists()).toBe(
        true,
      )
    },
  )

  // FORCED DEVIATION (rule 10, T-170/D-305) — recorded as
  // PRECAUTIONARY after the round-1 P3-4: the explicit timeout is the
  // file's own idiom (ten siblings carry it) — this test mounts the L
  // set on the vitest-default 5000 ms ceiling, and ONE full-suite run
  // observed it exceed that ceiling (6172 ms — a pure wall-clock
  // timeout, never an assertion failure; the run's own log line).
  // Not reproduced since (the file 4/4 isolated, the base tree 3/3
  // sampled full runs, three independent full-suite greens on the
  // fixed tree), so the causal attribution to this card's suite
  // growth is likely-but-unproven; the raise matches the siblings and
  // cannot mask an assertion — only a hang. The grid owner may
  // re-tune (the underlying L-set mount cost is the grid's perf
  // item).
  it(
    'the header row is flow-placed: the window’s first column carries the strip offset as its flex margin',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 0, 15_000) // 100 columns right
      const margins = wrapper.findAll('.grid-head .c-proj').map((header) => {
        const match = /margin-inline-start: (\d+(?:\.\d+)?)px/.exec(
          header.attributes('style') ?? '',
        )
        return match === null ? null : Number(match[1])
      })
      expect(margins.length).toBeGreaterThan(0)
      // The first rendered header carries the pinned-strip offset (the
      // corner pair consumed 340px of the flex line); the rest sit
      // adjacent at one column width apart, margin 0.
      expect(margins[0]).not.toBeNull()
      expect(margins[0]!).toBeGreaterThan(14_000)
      expect(margins[0]! % 150).toBe(0)
      for (const margin of margins.slice(1)) {
        expect(margin).toBe(0)
      }
    },
  )

  it(
    'the header row is still rendered after a vertical scroll (the stickiness rides the css pin and the e2e geometry)',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await scrollGrid(wrapper, 14_000)
      const headerRow = wrapper.get('.grid-head [role="row"]')
      expect(headerRow.attributes('aria-rowindex')).toBe('1')
      expect(headerRow.find('#instruction-header').exists()).toBe(true)
      expect(headerRow.find('input[type="checkbox"]').exists()).toBe(true)
    },
  )
})

describe('MatrixGrid: the ARIA grid facts (NFR-022)', () => {
  it(
    'declares role=grid with the full logical row/column counts',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      const grid = wrapper.get('[role="grid"]')
      expect(grid.attributes('role')).toBe('grid')
      expect(grid.attributes('aria-rowcount')).toBe('1101') // 1100 rows + the header
      expect(grid.attributes('aria-colcount')).toBe('502') // 500 columns + the pinned pair
      expect(grid.attributes('tabindex')).toBe('0')
      // The named grid: the old table's visually-hidden caption.
      expect(grid.attributes('aria-label')).toBe('Assignment matrix: instructions by project')
    },
  )

  it(
    'every rendered row carries aria-rowindex and every cell aria-colindex',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      const indexes = renderedRowIndexes(wrapper)
      expect(indexes.length).toBeGreaterThan(10)
      for (const index of indexes) {
        expect(index).toBeGreaterThanOrEqual(2)
        expect(index).toBeLessThanOrEqual(1101)
      }
      const row = wrapper.get('.grid-body .matrix-row.row-instruction')
      expect(row.find('[role="gridcell"][aria-colindex="1"]').exists()).toBe(true)
      expect(row.find('[role="rowheader"][aria-colindex="2"]').exists()).toBe(true)
      expect(row.find('[role="gridcell"][aria-colindex="3"]').exists()).toBe(true)
    },
  )

  it(
    'a heading row announces its fill cell as spanning all project columns',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      const fill = wrapper.get('.grid-body .row-heading .c-fill')
      expect(fill.attributes('role')).toBe('gridcell')
      expect(fill.attributes('aria-colindex')).toBe('3')
      expect(fill.attributes('aria-colspan')).toBe('500')
    },
  )

  it('renders every row at exactly the 28 px floor (MAIN-010)', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    await measureGrid(wrapper, 1280, 800)
    const rows = wrapper.findAll('.grid-body [role="row"]')
    expect(rows.length).toBe(library.length)
    for (const row of rows) {
      expect(row.attributes('style')).toContain('block-size: 28px')
    }
  })
})

describe('MatrixGrid: the unmeasured fallback (no layout facts)', () => {
  it(
    'renders the bounded conservative window, not nothing and not everything',
    { timeout: 30_000 },
    async () => {
      // No viewport stub: the virtualizers cannot know what is visible
      // (virtual-core returns no items for a zero-size viewport). The
      // grid must still show its top rows — the bare-mounted frames of
      // the component specs and the DEV gallery depend on it — bounded,
      // so a detached container cannot mount the whole matrix.
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await nextTick()
      await nextTick()
      const indexes = renderedRowIndexes(wrapper)
      expect(indexes.length).toBe(50) // FALLBACK_ROWS, from the 1100-row set
      expect(indexes[0]).toBe(2)
      expect(indexes[49]).toBe(51)
      // The columns fall back bounded too.
      const headerCount = wrapper.findAll('.grid-head [role="columnheader"][aria-colindex]').length
      expect(headerCount).toBe(22) // FALLBACK_COLS + the pinned pair
    },
  )
})

describe('MatrixGrid: the floating-layer contract (T-368/D-294 in the virtualized container)', () => {
  const withEye = (wrapper: VueWrapper, top = 200): Element => {
    const eye = wrapper.get('.cell-icon--eye').element
    stubTriggerRect(eye, top)
    return eye
  }

  it('a scroll that keeps the trigger leaves the layer open — the host is not virtualized away', async () => {
    const rowsPlus: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: 'Filler one',
        depth: 1,
        text: 'F.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Language of responses',
        depth: 1,
        text: 'English.',
        hidden: false,
        variants: [{ name: 'Strict', text: 'Run the strict formatter.' }],
      },
      {
        kind: 'instruction',
        name: 'Filler two',
        depth: 1,
        text: 'F.',
        hidden: false,
        variants: [],
      },
    ]
    const assignments: AssignmentMatrix = {
      'Language of responses': {
        [solo.name]: { state: 'variant', variant: 'Strict', dirty: false },
      },
      'Filler one': { [solo.name]: { state: 'none', dirty: false } },
      'Filler two': { [solo.name]: { state: 'none', dirty: false } },
    }
    const wrapper = mountGrid({
      projects: [solo],
      rows: rowsPlus,
      assignments,
    })
    await measureGrid(wrapper, 1280, 800)
    withEye(wrapper, 200)
    await wrapper.get('.cell-icon--eye').trigger('click')
    expect(wrapper.find('.variants-popover').exists()).toBe(true)
    // The grid scrolls by one row: the trigger's row stays in the
    // window (the eye element persists), the owner follows — the
    // layer is NOT unmounted by the container (the T-368 contract).
    await scrollGrid(wrapper, 28)
    expect(wrapper.find('.variants-popover').exists()).toBe(true)
    expect(wrapper.get('.cell-icon--eye').attributes('aria-expanded')).toBe('true')
  })

  it('a re-render that unmounts the trigger heals the open layer closed (D-294 reading 6)', async () => {
    // The eye needs an assigned variant cell: rebuild the fixture's
    // first instruction with a variant and assign it.
    const withVariants: readonly LibraryRow[] = library.map((row) =>
      row.kind === 'instruction' && row.name === 'Language of responses'
        ? { ...row, variants: [{ name: 'Strict', text: 'Run the strict formatter.' }] }
        : row,
    )
    const assigned: Record<string, Record<string, Assignment>> = {
      ...assignmentsFor(withVariants, [solo]),
    }
    assigned['Language of responses'] = {
      [solo.name]: { state: 'variant', variant: 'Strict', dirty: false },
    }
    const grid = mountGrid({
      projects: [solo],
      rows: withVariants,
      assignments: assigned,
    })
    await measureGrid(grid, 1280, 800)
    withEye(grid, 200)
    await grid.get('.cell-icon--eye').trigger('click')
    expect(grid.find('.variants-popover').exists()).toBe(true)
    // The search shrink unmounts the trigger's row WITHOUT a scroll
    // event: the container-side heal closes the layer immediately
    // instead of stranding it until the next scroll. The query rides
    // the UI-state owner (D-316) — the toolbar's write path.
    ui!.searchQuery.value = 'zzz nothing matches'
    await nextTick()
    await nextTick()
    expect(grid.find('.variants-popover').exists()).toBe(false)
  })

  it('a filter change that conceals the trigger’s column heals the layer closed (round-1 P3-4)', async () => {
    // The same container-side heal, the COLUMN edge: the trigger lives
    // in a cell of a project column, and the filter (the owner's
    // conceal set — the toolbar's write path) removes that column from
    // the visible list. The colWindow shrinks, the cell unmounts, and
    // the layer must close at once — no scroll event fires here either.
    const first = project('alpha')
    const second = project('beta')
    const withVariants: readonly LibraryRow[] = library.map((row) =>
      row.kind === 'instruction' && row.name === 'Language of responses'
        ? { ...row, variants: [{ name: 'Strict', text: 'Run the strict formatter.' }] }
        : row,
    )
    const assigned: Record<string, Record<string, Assignment>> = {
      ...assignmentsFor(withVariants, [first, second]),
    }
    assigned['Language of responses'] = {
      ...assigned['Language of responses'],
      [first.name]: { state: 'variant', variant: 'Strict', dirty: false },
    }
    const grid = mountGrid({
      projects: [first, second],
      rows: withVariants,
      assignments: assigned,
    })
    await measureGrid(grid, 1280, 800)
    withEye(grid, 200)
    await grid.get('.cell-icon--eye').trigger('click')
    expect(grid.find('.variants-popover').exists()).toBe(true)
    // Conceal the FIRST project — the one holding the open layer's
    // trigger. The layer closes immediately; the grid keeps rendering.
    ui!.hiddenProjectIds.value = new Set([first.name])
    await nextTick()
    await nextTick()
    expect(grid.find('.variants-popover').exists()).toBe(false)
    expect(grid.get('[role="grid"]').attributes('aria-colcount')).toBe('3')
  })
})

describe('MatrixGrid: the grid is measured from base.css (the metric pin)', () => {
  // The readSource indirection is load-bearing: vite statically
  // rewrites `new URL('<literal>', import.meta.url)` into an asset
  // reference (the floating-owner.spec.ts pattern passes a variable
  // for the same reason).
  const readSource = (relative: string): string =>
    readFileSync(new URL(relative, import.meta.url), 'utf8')

  it('the grid-metrics constants equal the theme tokens they position against', () => {
    const baseCss = readSource('../../styles/base.css')
    const token = (name: string): string => {
      const match = new RegExp(`--${name}:\\s*(\\d+)px`).exec(baseCss)
      if (match === null) throw new Error(`fixture drift: --${name} not found in base.css`)
      return match[1]!
    }
    expect(token('w-check')).toBe(String(CHECK_W))
    expect(token('w-name')).toBe(String(NAME_W))
    expect(token('w-proj')).toBe(String(PROJ_W))
    // The row-height floor lives in the grid scaffolding css, and the
    // pinning with it: the sticky header rowgroup, the sticky pinned
    // body cells, the body spacer's containing block (without it the
    // absolute rows resolve against the page — the round-1 review's
    // P1-1) and the header's own opaque background on the full-width
    // row plus its pinned corners (P2-2) are css facts the DOM
    // assertions cannot see (happy-dom has no layout) — pinned at the
    // source. The real geometry is the e2e suite's (matrix-grid.spec).
    const frameCss = readSource('../shell/matrix-frame.css')
    expect(frameCss).toContain('min-block-size: 28px')
    expect(/\.grid-head \{[^}]*position: sticky/.test(frameCss)).toBe(true)
    expect(/\.grid-body \.c-check,[^}]*position: sticky/.test(frameCss)).toBe(true)
    expect(/\.grid-body \{[^}]*position: relative/.test(frameCss)).toBe(true)
    expect(/\.grid-headrow \{[^}]*background: var\(--surface-2\)/.test(frameCss)).toBe(true)
    expect(/\.grid-head \.c-check \{[^}]*background: var\(--surface-2\)/.test(frameCss)).toBe(true)
    // The spill-ownership css premises (T-587, D-528): the rows isolate
    // their stacking (the lifted content's z cannot leak across rows or
    // above the header/float layers), and the pinned strip's z stays
    // above the lifted content's (z-2) so horizontal scroll keeps
    // covering the sliding cells. happy-dom has no stacking to assert —
    // pinned at the source, selector-anchored.
    expect(/\.matrix-row \{[^}]*isolation: isolate/.test(frameCss)).toBe(true)
    expect(/\.grid-body \.c-check,[^}]*z-index: 10/.test(frameCss)).toBe(true)
    // The lift lives with the cells (matrix-cells.css): the content's
    // z-2 stacking context — inside the row's isolated stacking — is
    // what carries the cell's subtree above the z-auto boxes whose
    // paint order the spill crosses.
    const cellsCss = readSource('./matrix-cells.css')
    expect(/\.grid-body \.matrix-row \.cell-assign \{[^}]*z-index: 2/.test(cellsCss)).toBe(true)
  })

  it('the chip-window constants equal the chip css they estimate against (T-557, D-487)', () => {
    // The clip-window arithmetic (grid-metrics chipWidth) must never
    // drift from the rendered chip (matrix-rows.css): a css change
    // that widens the real chip past the estimate would eventually
    // UNDER-render — the estimate's whole safety argument (render
    // more, never fewer) rests on the estimate staying at or below
    // the real advance. Pinned at the source, the base.css-token
    // precedent — happy-dom has no layout to measure.
    const rowsCss = readSource('./matrix-rows.css')
    // The chrome: inline padding 4 + 6, the two 1 px borders, the
    // 3 px gap, the 8 px ::before dot.
    expect(/\.proj-chip \{[^}]*padding: 2px 6px 2px 4px;/.test(rowsCss)).toBe(true)
    expect(/\.proj-chip \{[^}]*border: 1px solid var\(--border\);/.test(rowsCss)).toBe(true)
    expect(/\.proj-chip \{[^}]*gap: 3px;/.test(rowsCss)).toBe(true)
    expect(/\.proj-chip::before \{[^}]*inline-size: 8px;/.test(rowsCss)).toBe(true)
    expect(CHIP_GAP_W).toBe(3)
    expect(CHIP_PAD_W).toBe(10)
    expect(CHIP_BORDER_W).toBe(2)
    expect(CHIP_DOT_W).toBe(8)
    // And the omission guarantee's input: 2.5 px per char is the
    // STRICT per-char floor (the round-1 review measured the narrowest
    // glyphs — J, I — at ~2.9 px), so each chip's estimate is at or
    // above its real width and the window can never drop a chip whose
    // left edge is inside the ceiling. The font-size pin holds the
    // floor's scaling input: the estimate and the real advance both
    // scale off the chip font — a font-stack change re-opens the
    // floor's question knowingly.
    expect(/\.proj-chip \{[^}]*font-size: 10\.5px;/.test(rowsCss)).toBe(true)
    expect(CHIP_CHAR_W).toBe(2.5)
    expect(CHIP_STRIP_W).toBe(NAME_W - 2 * 10 - 1 - 4 * 24)
    // The one-node shape is total: the old dot/label child rules are
    // GONE from the stylesheet (dead css would render nothing but
    // keep the drift alive).
    expect(rowsCss).not.toMatch(/\.proj-chip-dot/)
    expect(rowsCss).not.toMatch(/\.proj-chip-label/)
    // THE CEILING'S BUFFER (the omission guarantee, CHIP_STRIP_W's
    // comment): the window's safety rests on the strip being smaller
    // than the ceiling by the ignored siblings' width — the cell
    // padding, the name-cell border, the three 24 px button rules and
    // the name-wrap gap chain. Any of these shrinking reddens HERE,
    // before an estimate error can drop a visible chip.
    const frameCss = readSource('../shell/matrix-frame.css')
    expect(/\[role='row'\] > \* \{[^}]*padding: 3px 10px;/.test(frameCss)).toBe(true)
    expect(/border-inline-end: 1px solid var\(--border\);/.test(frameCss)).toBe(true)
    expect(/\.edit-btn \{[^}]*inline-size: 24px;/.test(rowsCss)).toBe(true)
    expect(/\.hide-btn \{[^}]*inline-size: 24px;/.test(rowsCss)).toBe(true)
    expect(/\.move-btn \{[^}]*inline-size: 24px;/.test(rowsCss)).toBe(true)
    expect(/\.name-wrap \{[^}]*gap: 7px;/.test(rowsCss)).toBe(true)
  })
})

describe('MatrixGrid: the UI-012 empty states (T-152, MAIN-010)', () => {
  it('shows the no-projects state with the "Add project" and "Scan folder" buttons', () => {
    const wrapper = mountGrid({ projects: [], rows: [], assignments: {} })
    const state = wrapper.find('.empty-state')
    expect(state.exists()).toBe(true)
    expect(state.text()).toContain('No projects yet.')
    // UI-012's literal pair, in the spec's order.
    expect(state.findAll('button').map((button) => button.text())).toEqual([
      'Add project',
      'Scan folder',
    ])
    expect(state.text()).not.toContain('New instruction')
  })

  it('emits add-project and scan-folder from the empty-state pair (T-157, T-158)', async () => {
    // The shell owns both flows (T-157's manual add, T-158's scan):
    // the emit contract is what the shell binds to (MatrixFrame
    // re-emits both). The pin tells the buttons APART: each emits
    // exactly its own event.
    const wrapper = mountGrid({ projects: [], rows: [], assignments: {} })
    const grid = wrapper.findComponent(MatrixGrid)
    const buttons = wrapper.findAll('.empty-actions button')
    await buttons[0]!.trigger('click')
    // The harness is the mount root; the emits ride the GRID component
    // (MatrixFrame re-emits both to the shell).
    expect(grid.emitted('add-project')).toHaveLength(1)
    expect(grid.emitted('scan-folder')).toBeUndefined()
    await buttons[1]!.trigger('click')
    expect(grid.emitted('scan-folder')).toHaveLength(1)
    expect(grid.emitted('add-project')).toHaveLength(1)
  })

  it('keeps the no-projects state over a non-empty library — no rows without columns', () => {
    // D-259's precedence reading: a matrix without project columns
    // cannot render, whatever the library holds; the onboarding pair
    // is the only way out.
    const wrapper = mountGrid({ projects: [], rows: library, assignments: {} })
    expect(wrapper.find('.empty-state').text()).toContain('No projects yet.')
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(0)
  })

  it('shows the no-instructions state with the "New instruction" button', () => {
    const wrapper = mountGrid({ projects: [solo], rows: [], assignments: {} })
    const state = wrapper.find('.empty-state')
    expect(state.exists()).toBe(true)
    expect(state.text()).toContain('No instructions yet.')
    expect(state.findAll('button').map((button) => button.text())).toEqual(['New instruction'])
    expect(state.text()).not.toContain('Add project')
  })

  it('keeps the no-instructions state over an active search — nothing to search yet', async () => {
    // D-259's precedence reading: an empty library is the
    // no-instructions state even mid-search; "no match" would lie
    // about a library that cannot match anything.
    const wrapper = mountGrid({ projects: [solo], rows: [], assignments: {} })
    ui!.searchQuery.value = 'x'
    await nextTick()
    expect(wrapper.find('.empty-state').text()).toContain('No instructions yet.')
    expect(wrapper.find('.empty-state').text()).not.toContain('match the current search')
  })

  it('keys "no instructions" on instruction rows — a headings-only library shows it', () => {
    // UI-012's literal ("no instructions"), D-259's reading taken on
    // review: a library of bare sections has no instructions to offer
    // and the state owns the region.
    const headingsOnly: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Git Workflow', depth: 0 },
    ]
    const wrapper = mountGrid({ projects: [solo], rows: headingsOnly, assignments: {} })
    expect(wrapper.find('.empty-state').text()).toContain('No instructions yet.')
    expect(wrapper.findAll('.empty-state button').map((button) => button.text())).toEqual([
      'New instruction',
    ])
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(0)
  })

  it('shows the empty-search state — message only, no rows, no action buttons', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = 'zzz nothing matches this'
    await nextTick()
    const state = wrapper.find('.empty-state')
    expect(state.exists()).toBe(true)
    // The reference's literal (docs/prototype/index.html #empty-state).
    expect(state.text()).toContain('No instructions match the current search.')
    expect(state.findAll('button')).toHaveLength(0)
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(0)
  })

  it('the search keeps a heading only while a descendant instruction matches (D-14)', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = 'response tone'
    await nextTick()
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Communication', 'Response tone'])
  })

  it('matches instruction names partially and case-insensitively', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = 'COMMIT'
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['Git Workflow', 'Commit messages'])
  })

  it('assigns an instruction to its nearest preceding shallower heading (D-14)', async () => {
    // The row list violates the depth grammar the seed follows (the
    // "Naming" instruction sits at depth 1 after a depth-1 heading):
    // the walk must still keep the D-14 iff — "Communication" has no
    // matching descendant and hides, "Naming" belongs to "General".
    const depthViolating: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Communication', depth: 1 },
      {
        kind: 'instruction',
        name: 'Response tone',
        depth: 2,
        text: 'Neutral.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Naming',
        depth: 1,
        text: 'camelCase.',
        hidden: false,
        variants: [],
      },
    ]
    const wrapper = mountGrid({
      projects: [solo],
      rows: depthViolating,
      assignments: assignmentsFor(depthViolating, [solo]),
    })
    ui!.searchQuery.value = 'naming'
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Naming'])
  })

  it('treats a blank query as no search — every row renders, no state', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = '   '
    await nextTick()
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(library.length)
  })

  it('renders no state while the library and the projects are present', () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(library.length)
  })

  it('keeps one persistent live region — empty at rest, the state message while a state shows', async () => {
    // The house pattern (SyncPanel's progress hint): the region mounts
    // for the grid's whole life — a region inserted together with its
    // message is not a reliable announcement (D-259). At rest it is
    // empty; each state fills it with that state's message — all four
    // fillings pinned (the T-152 review round 2, P3-2).
    const steady = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    const region = steady.find('p[aria-live="polite"]')
    expect(region.exists()).toBe(true)
    expect(region.text()).toBe('')

    const noProjects = mountGrid({ projects: [], rows: [], assignments: {} })
    expect(noProjects.find('p[aria-live="polite"]').text()).toBe('No projects yet.')

    const noInstructions = mountGrid({ projects: [solo], rows: [], assignments: {} })
    expect(noInstructions.find('p[aria-live="polite"]').text()).toBe('No instructions yet.')

    const searching = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = 'zzz nothing matches this'
    await nextTick()
    expect(searching.find('p[aria-live="polite"]').text()).toBe(
      'No instructions match the current search.',
    )
    // The visible copy carries no live role of its own — the region
    // is the announcement, the box is the sighted text.
    expect(searching.find('.empty-state p').attributes('aria-live')).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// The section collapse (UI-004, D-316): the owner's collapsedSectionIds
// conceals a collapsed section's descendants; the heading row itself
// stays visible with aria-expanded=false. The caret (MatrixHeadingRow,
// injected owner) is the writer; the grid's visibleRows walk is the
// reader.
// ---------------------------------------------------------------------------

/** The caret button of the first rendered heading row. */
const caretOf = (wrapper: VueWrapper, name: string): ReturnType<VueWrapper['find']> =>
  wrapper
    .findAll('.grid-body .row-heading')
    .find((row) => row.text().includes(name))!
    .find('.caret-btn')

describe('MatrixGrid: the section collapse (UI-004, D-316)', () => {
  it('a collapsed section conceals its descendants; the heading row stays, aria-expanded=false', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    // "General"'s whole subtree is gone — the nested heading and the
    // three instructions under it — while the sibling section stays.
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Git Workflow', 'Commit messages'])
    // The heading row is the toggle: visible and announced collapsed.
    expect(caretOf(wrapper, 'General').attributes('aria-expanded')).toBe('false')
    expect(caretOf(wrapper, 'Git Workflow').attributes('aria-expanded')).toBe('true')
  })

  it('a heading inside a collapsed parent conceals with its subtree', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    // "Communication" (depth 1) sits INSIDE "General" (depth 0):
    // collapsing the parent hides the child heading too, even though
    // the child itself is not in the set.
    ui!.collapsedSectionIds.value = new Set(['General', 'Communication'])
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Git Workflow', 'Commit messages'])
    // Collapsing ONLY the child hides its instructions but keeps both
    // heading rows (a strict ancestor check, never the heading's own
    // collapsedness).
    ui!.collapsedSectionIds.value = new Set(['Communication'])
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual([
      'General',
      'Communication',
      'Git Workflow',
      'Commit messages',
    ])
  })

  it('the caret toggles the set wholesale — collapsed, then expanded again', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    const caret = caretOf(wrapper, 'Git Workflow')
    await caret.trigger('click')
    expect(ui!.collapsedSectionIds.value.has('Git Workflow')).toBe(true)
    await nextTick()
    expect(caretOf(wrapper, 'Git Workflow').attributes('aria-expanded')).toBe('false')
    expect(visibleRowNames(wrapper)).toEqual([
      'General',
      'Communication',
      'Language of responses',
      'Response tone',
      'Naming',
      'Git Workflow',
    ])
    await caretOf(wrapper, 'Git Workflow').trigger('click')
    expect(ui!.collapsedSectionIds.value.has('Git Workflow')).toBe(false)
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(library.map((row) => row.name))
  })

  it('attributes a depth-grammar-violating list by the nearest shallower heading', async () => {
    // The same world the search walk pins: "Naming" (depth 1) follows
    // "Communication" (depth 1) — its owner chain holds "General"
    // (depth 0) alone, so collapsing "Communication" keeps "Naming".
    const depthViolating: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Communication', depth: 1 },
      {
        kind: 'instruction',
        name: 'Response tone',
        depth: 2,
        text: 'Neutral.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Naming',
        depth: 1,
        text: 'camelCase.',
        hidden: false,
        variants: [],
      },
    ]
    const wrapper = mountGrid({
      projects: [solo],
      rows: depthViolating,
      assignments: assignmentsFor(depthViolating, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['Communication'])
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Communication', 'Naming'])
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['General'])
  })

  it('a file-start instruction (before the first heading) survives any collapse (round-1 P3-4)', async () => {
    // ALG-021's file-start case: the empty-stack path of the walk —
    // the instruction's owner chain is EMPTY, no collapse can reach
    // it, however much is folded. The served world renders depth 0
    // here (tree.ts's written contract); the seed type's 1|2 ceiling
    // is the demo model's, so the fixture carries the cast the
    // depth-violating test established.
    const fileStart = [
      {
        kind: 'instruction',
        name: 'Preamble',
        depth: 0,
        text: 'Top of file.',
        hidden: false,
        variants: [],
      },
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: 'Response tone',
        depth: 1,
        text: 'Neutral.',
        hidden: false,
        variants: [],
      },
    ] as unknown as readonly LibraryRow[]
    const wrapper = mountGrid({
      projects: [solo],
      rows: fileStart,
      assignments: assignmentsFor(fileStart, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    // Document order: the file-start row precedes the heading; both
    // survive, the heading's own subtree is hidden.
    expect(visibleRowNames(wrapper)).toEqual(['Preamble', 'General'])
  })

  it('a same-depth instruction never ends a section for the rows after it — the collapse walk (round-2 F1)', async () => {
    // The round-2 P1's inconsistency class, on the COLLAPSE side: an
    // instruction (even at a heading's own depth) is not a heading and
    // never ends a section (ALG-021's literal law — the nearest
    // HEADING above it). "target" (depth 1) follows "Interstitial"
    // (depth 0), which follows "General" (depth 0): target's owner
    // chain holds General, so collapsing General conceals target even
    // though the stack-mutating walk would have dropped General off
    // the chain at Interstitial. (The reviewer's proposed reading —
    // instructions ending sections — is the demo's quirk, ruled out
    // by tree.ts's written contract; the pin pins the LAW.)
    const violating = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: 'Interstitial',
        depth: 0,
        text: 'Between sections.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'target',
        depth: 1,
        text: 'Owned by General.',
        hidden: false,
        variants: [],
      },
    ] as unknown as readonly LibraryRow[]
    const wrapper = mountGrid({
      projects: [solo],
      rows: violating,
      assignments: assignmentsFor(violating, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Interstitial'])
  })

  it('a matching instruction marks its chain without stripping a later one — the search walk (round-2 F1)', async () => {
    // The round-2 P1's SEARCH side: the stack mutation inside the
    // match arm would let a shallower match pop a heading the NEXT
    // deeper match still owns — "Communication" here owns "Beta match"
    // (the nearest heading above it) even after "Alpha match" (depth 1)
    // matched; both headings must render.
    const stacked = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Communication', depth: 1 },
      {
        kind: 'instruction',
        name: 'Alpha match',
        depth: 1,
        text: 'A.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Beta match',
        depth: 2,
        text: 'B.',
        hidden: false,
        variants: [],
      },
    ] as unknown as readonly LibraryRow[]
    const wrapper = mountGrid({
      projects: [solo],
      rows: stacked,
      assignments: assignmentsFor(stacked, [solo]),
    })
    ui!.searchQuery.value = 'match'
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual([
      'General',
      'Communication',
      'Alpha match',
      'Beta match',
    ])
  })

  it('collapsing to zero visible instructions leaves the live region empty (round-1 P3-4)', async () => {
    // Only the SEARCH state may fire the empty message (the landed
    // emptyKind precedence) — a collapse that hides every instruction
    // announces nothing.
    const single: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: 'Response tone',
        depth: 1,
        text: 'Neutral.',
        hidden: false,
        variants: [],
      },
    ]
    const wrapper = mountGrid({
      projects: [solo],
      rows: single,
      assignments: assignmentsFor(single, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    expect(wrapper.findAll('.grid-body .row-instruction')).toHaveLength(0)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('p[aria-live="polite"]').text()).toBe('')
  })
})

// ---------------------------------------------------------------------------
// The search bypass (UI-004/D-14, D-316): while the search is active the
// collapse state is NOT CONSULTED — a heading is visible iff a
// descendant matches, a matching instruction shows even inside a
// collapsed section. Clearing the query returns to the collapse walk
// with the set untouched — the restore.
// ---------------------------------------------------------------------------

describe('MatrixGrid: the search bypasses the collapse (UI-004/D-14, D-316)', () => {
  it('a matching instruction inside a COLLAPSED section shows; its heading chain shows', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    expect(visibleRowNames(wrapper)).not.toContain('Naming')
    ui!.searchQuery.value = 'naming'
    await nextTick()
    // The collapse set holds "General" — ignored: the match's whole
    // heading chain renders.
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Communication', 'Naming'])
    // The announced state follows the EXPOSURE under the bypass
    // (round-1 P2-2): the subtree is on screen, so the caret announces
    // expanded even though the set holds the heading; the set itself
    // is untouched (the restore pin below proves it).
    expect(caretOf(wrapper, 'General').attributes('aria-expanded')).toBe('true')
  })

  it('an EXPANDED heading with no matching descendant hides while searching', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.searchQuery.value = 'naming'
    await nextTick()
    // "Git Workflow" stands expanded and uncollapsed, but the D-14 iff
    // hides it: no descendant matches.
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Communication', 'Naming'])
  })

  it('clearing the search restores the prior collapsing — the set survived the bypass', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['General'])
    await nextTick()
    ui!.searchQuery.value = 'naming'
    await nextTick()
    expect(visibleRowNames(wrapper)).toContain('Naming')
    ui!.searchQuery.value = ''
    await nextTick()
    // The bypass never destroyed the state: "General" is collapsed
    // again, its subtree hidden, the sibling section intact.
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Git Workflow', 'Commit messages'])
    expect(caretOf(wrapper, 'General').attributes('aria-expanded')).toBe('false')
  })

  it('a blank query counts as clear — the collapse walk resumes', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.collapsedSectionIds.value = new Set(['Git Workflow'])
    ui!.searchQuery.value = '   '
    await nextTick()
    expect(visibleRowNames(wrapper)).toEqual([
      'General',
      'Communication',
      'Language of responses',
      'Response tone',
      'Naming',
      'Git Workflow',
    ])
  })
})

// ---------------------------------------------------------------------------
// The project filter (D-14, D-316): the owner's hiddenProjectIds
// conceals columns — a READ-ONLY derivation over the served list (the
// AC: no data change, no command). The header, the cells, the grid
// width and the ARIA counts all follow the visible set.
// ---------------------------------------------------------------------------

describe('MatrixGrid: the project filter conceals columns (D-14, D-316)', () => {
  const trio = [project('alpha'), project('beta'), project('gamma')]

  it('the concealed project loses its column — header and cells; the others stay', async () => {
    const wrapper = mountGrid({
      projects: trio,
      rows: library,
      assignments: assignmentsFor(library, trio),
    })
    ui!.hiddenProjectIds.value = new Set(['beta'])
    await nextTick()
    const headers = wrapper.findAll('.grid-head [role="columnheader"]')
    // The two pinned corner headers + the visible project columns;
    // each project header's text carries label, name and the short
    // stamp (MAIN-028's cluster) — assert by membership.
    const headerTexts = headers.map((header) => header.text())
    expect(headers).toHaveLength(4)
    expect(headerTexts.some((text) => text.includes('beta'))).toBe(false)
    expect(headerTexts.filter((text) => text.includes('alpha'))).toHaveLength(1)
    expect(headerTexts.filter((text) => text.includes('gamma'))).toHaveLength(1)
    const cells = wrapper.get('.grid-body .row-instruction').findAll('.c-cell')
    expect(cells.map((cell) => cell.attributes('aria-colindex'))).toEqual(['3', '4'])
  })

  it('aria-colcount and the heading fill-cell span follow the visible columns', async () => {
    const wrapper = mountGrid({
      projects: trio,
      rows: library,
      assignments: assignmentsFor(library, trio),
    })
    expect(wrapper.get('[role="grid"]').attributes('aria-colcount')).toBe('5')
    ui!.hiddenProjectIds.value = new Set(['alpha', 'gamma'])
    await nextTick()
    expect(wrapper.get('[role="grid"]').attributes('aria-colcount')).toBe('3')
    expect(wrapper.get('.grid-body .row-heading .c-fill').attributes('aria-colspan')).toBe('1')
  })

  it('the scroll range shrinks with the visible columns and restores with the empty set', async () => {
    const wrapper = mountGrid({
      projects: trio,
      rows: library,
      assignments: assignmentsFor(library, trio),
    })
    const bodyWidth = (): string => wrapper.get('.grid-body').attributes('style') ?? ''
    expect(bodyWidth()).toContain(`${PINNED_W + 3 * PROJ_W}px`)
    ui!.hiddenProjectIds.value = new Set(['beta'])
    await nextTick()
    expect(bodyWidth()).toContain(`${PINNED_W + 2 * PROJ_W}px`)
    ui!.hiddenProjectIds.value = new Set()
    await nextTick()
    expect(bodyWidth()).toContain(`${PINNED_W + 3 * PROJ_W}px`)
  })

  it('a set naming none of the served projects conceals nothing (the honest miss)', async () => {
    const wrapper = mountGrid({
      projects: trio,
      rows: library,
      assignments: assignmentsFor(library, trio),
    })
    ui!.hiddenProjectIds.value = new Set(['delta', 'omega'])
    await nextTick()
    expect(wrapper.get('[role="grid"]').attributes('aria-colcount')).toBe('5')
    expect(wrapper.findAll('.grid-head [role="columnheader"]')).toHaveLength(5)
  })

  it('every column concealed renders no fill cell — never an invalid aria-colspan=0 (round-1 P3-3)', async () => {
    // Unreachable through the toolbar select (it always leaves the
    // chosen column), reachable through out-of-band owner writes: the
    // honest arm is the ABSENT cell — a span of 0 would be invalid
    // ARIA, a defaulted 1 a lie.
    const wrapper = mountGrid({
      projects: trio,
      rows: library,
      assignments: assignmentsFor(library, trio),
    })
    ui!.hiddenProjectIds.value = new Set(['alpha', 'beta', 'gamma'])
    await nextTick()
    expect(wrapper.get('[role="grid"]').attributes('aria-colcount')).toBe('2')
    expect(wrapper.find('.grid-body .c-fill').exists()).toBe(false)
    expect(wrapper.find('[aria-colspan]').exists()).toBe(false)
    // No per-column cells either — the window is empty.
    expect(wrapper.get('.grid-body .row-instruction').findAll('.c-cell')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// The DEV showcase's write path (round-1 P2-1, D-316): the gallery has
// no component test of its own — the source pin carries the contract.
// The empty-states showcase must feed its third frame's search state
// through a LOCAL injected owner; the retired `search-query`
// attribute must never come back (it falls through to <main> and
// reaches nothing — the state silently disappeared once already).
// ---------------------------------------------------------------------------

describe('MatrixGrid: the DEV showcase rides the injected owner (round-1 P2-1)', () => {
  // The variable indirection is load-bearing (the metric-pin describe's
  // readSource pattern): vite statically rewrites a `new URL('<literal>',
  // import.meta.url)` into an asset reference, which at runtime is not
  // a file: URL — the variable escapes the rewrite.
  const showcaseRelative = '../../dev/showcases/MatrixEmptyStates.vue'
  const showcaseSource = (): string =>
    readFileSync(new URL(showcaseRelative, import.meta.url), 'utf8')

  it('the empty-states showcase passes no search-query prop and provides a local owner', () => {
    const source = showcaseSource()
    expect(source).not.toMatch(/search-query=/)
    expect(source).toContain('useMatrixUi()')
    expect(source).toContain('provide(matrixUiKey')
    expect(source).toMatch(/searchQuery\.value =/)
  })
})

// ---------------------------------------------------------------------------
// The Show hidden gate (T-181/D-321, LIB-005…007, D-14): the owner's
// `showHidden` off conceals every hidden instruction in BOTH walks —
// the collapse walk's instruction branch and the search match set —
// never bypassed by the search (D-321 reading 1: the demo composes
// byHidden into the match set; the spec bypasses collapse only); on,
// the rows render like any row with the MAIN-013 marking. The
// attribution walks themselves are the landed D-316 machinery — the
// gate adds one AND-arm, the stack law untouched.
// ---------------------------------------------------------------------------

const hiddenLibrary: readonly LibraryRow[] = [
  { kind: 'heading', name: 'General', depth: 0 },
  { kind: 'heading', name: 'Sub', depth: 1 },
  {
    kind: 'instruction',
    name: 'Visible one',
    depth: 2,
    text: 'a.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Hidden one',
    depth: 2,
    text: 'b.',
    hidden: true,
    variants: [],
  },
  { kind: 'heading', name: 'Only Hidden', depth: 0 },
  {
    kind: 'instruction',
    name: 'Concealed A',
    depth: 1,
    text: 'c.',
    hidden: true,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Concealed B',
    depth: 1,
    text: 'd.',
    hidden: true,
    variants: [],
  },
]

describe('MatrixGrid: the Show hidden gate (T-181/D-321, LIB-005…007)', () => {
  it('hidden rows stay concealed while Show hidden is off — an all-hidden section still shows its heading', () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: hiddenLibrary,
      assignments: assignmentsFor(hiddenLibrary, [solo]),
    })
    // The demo's at-rest arm: the three hidden instructions are gone,
    // the visible row and BOTH headings stay (the heading rule is the
    // collapse's alone — an all-hidden expanded section keeps its
    // heading). aria-rowcount states the rendered slice (4 + header).
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Sub', 'Visible one', 'Only Hidden'])
    expect(wrapper.get('[role="grid"]').attributes('aria-rowcount')).toBe('5')
    expect(wrapper.findAll('.grid-body .row-hidden')).toHaveLength(0)
  })

  it('Show hidden reveals the hidden rows with their dashed marking; off conceals again', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: hiddenLibrary,
      assignments: assignmentsFor(hiddenLibrary, [solo]),
    })
    ui!.showHidden.value = true
    await nextTick()
    // Every row renders, in document order; the hidden ones carry the
    // grid's row-hidden class (the dimmed-name hook) and each renders
    // exactly one dashed chip whose text is the marking (MAIN-013 —
    // the text mark is the signal, NFR-020).
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(hiddenLibrary.length)
    const hiddenRows = wrapper.findAll('.grid-body .matrix-row.row-hidden')
    expect(hiddenRows).toHaveLength(3)
    const hiddenTexts = hiddenRows.map((row) => row.text())
    expect(hiddenTexts.some((text) => text.includes('Hidden one'))).toBe(true)
    expect(hiddenTexts.some((text) => text.includes('Concealed A'))).toBe(true)
    expect(hiddenTexts.some((text) => text.includes('Concealed B'))).toBe(true)
    const chips = wrapper.findAll('.grid-body .row-hidden .hidden-chip')
    expect(chips).toHaveLength(3)
    for (const chip of chips) expect(chip.text()).toBe('hidden')
    // The visible rows carry no hidden marking.
    expect(wrapper.findAll('.grid-body .matrix-row:not(.row-hidden) .hidden-chip')).toHaveLength(0)
    // The second arm: off conceals again — the toggle switches both ways.
    ui!.showHidden.value = false
    await nextTick()
    expect(wrapper.findAll('.grid-body .row-hidden')).toHaveLength(0)
    expect(visibleRowNames(wrapper)).toEqual(['General', 'Sub', 'Visible one', 'Only Hidden'])
  })

  it('the search does not bypass the hidden gate — a match that is only hidden rows shows the empty search state', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: hiddenLibrary,
      assignments: assignmentsFor(hiddenLibrary, [solo]),
    })
    // "Hidden one" matches by name; the gate keeps it out of the match
    // set while the toggle is off — and "General", whose only matching
    // descendant it is, stays concealed with it: the whole slice is
    // empty and the UI-012 search state shows (the demo's matches map
    // composes byHidden before the search arm reads it).
    ui!.searchQuery.value = 'hidden one'
    await nextTick()
    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(0)
    // The toggle on: the same search reveals the row and its heading
    // chain (the match set is gated, not the search).
    ui!.showHidden.value = true
    await nextTick()
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    // The row texts carry the chip's word too ("Hidden one" renders
    // with its dashed chip), so the assertions are membership-based.
    const revealed = visibleRowNames(wrapper)
    expect(revealed).toHaveLength(3)
    expect(revealed[0]).toContain('General')
    expect(revealed[1]).toContain('Sub')
    expect(revealed[2]).toContain('Hidden one')
    // The chip rides the revealed match (the marking, MAIN-013).
    expect(wrapper.findAll('.grid-body .row-hidden .hidden-chip')).toHaveLength(1)
  })

  it('the collapse walk still applies while Show hidden is on — the bypass stays the search’s alone', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: hiddenLibrary,
      assignments: assignmentsFor(hiddenLibrary, [solo]),
    })
    ui!.showHidden.value = true
    await nextTick()
    // A collapsed section conceals its subtree even with the toggle
    // on (the hidden gate is one AND-arm beside the collapse walk —
    // no bypass): "Sub" and both its instructions go, including the
    // hidden one; the heading row stays, announced collapsed.
    ui!.collapsedSectionIds.value = new Set(['Sub'])
    await nextTick()
    // The collapsed heading itself stays (its own collapsedness never
    // conceals it — the strict-ancestor rule); the row texts carry the
    // chip's word, so the hidden rows assert by membership.
    const collapsedWorld = visibleRowNames(wrapper)
    expect(collapsedWorld).toHaveLength(5)
    expect(collapsedWorld[0]).toContain('General')
    expect(collapsedWorld[1]).toContain('Sub')
    expect(collapsedWorld[2]).toContain('Only Hidden')
    expect(collapsedWorld[3]).toContain('Concealed A')
    expect(collapsedWorld[4]).toContain('Concealed B')
    expect(caretOf(wrapper, 'Sub').attributes('aria-expanded')).toBe('false')
    // And the landed search bypass is intact beside the gate: with the
    // toggle on and the section still collapsed, a matching hidden
    // instruction inside it shows anyway (UI-004 — the search ignores
    // collapse; the gate rides the match set, not the walk's bypass).
    ui!.searchQuery.value = 'hidden one'
    await nextTick()
    const bypassed = visibleRowNames(wrapper)
    expect(bypassed).toHaveLength(3)
    expect(bypassed[2]).toContain('Hidden one')
    // Clearing hands the visibility back to the collapse walk — the
    // section is still collapsed, the subtree (hidden row included)
    // conceals again; the restore survives the gate untouched.
    ui!.searchQuery.value = ''
    await nextTick()
    const restored = visibleRowNames(wrapper)
    expect(restored).toHaveLength(5)
    expect(restored[1]).toContain('Sub')
    expect(restored.join(' ')).not.toContain('Hidden one')
  })

  it('a library whose only instructions are hidden shows headings, never the no-instructions state', async () => {
    // The whole-library-hidden boundary (round-1 P3-6a): the UI-012
    // "no instructions" state keys on the library's instruction rows
    // (the D-259 precedence), not on the VISIBLE ones — a fully
    // concealed library renders its headings and NO empty state; a
    // later refactor keying the state on visible instructions flips
    // here, and this pin holds it.
    const onlyHidden: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: 'Hidden one',
        depth: 1,
        text: 'a.',
        hidden: true,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Hidden two',
        depth: 1,
        text: 'b.',
        hidden: true,
        variants: [],
      },
    ]
    const wrapper = mountGrid({
      projects: [solo],
      rows: onlyHidden,
      assignments: assignmentsFor(onlyHidden, [solo]),
    })
    expect(visibleRowNames(wrapper)).toEqual(['General'])
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    // The toggle on: the whole library renders.
    ui!.showHidden.value = true
    await nextTick()
    expect(wrapper.findAll('.grid-body [role="row"]')).toHaveLength(3)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
  })

  it('the marking is distinguishable without color — the dashed chip and the dimmed name live in the css (NFR-020)', () => {
    // The readSource indirection is load-bearing (the metric-pin
    // describe's pattern): vite rewrites a literal-URL new URL() into
    // an asset reference, so the relative path rides a variable.
    const cssRelative = './matrix-states.css'
    const css = readFileSync(new URL(cssRelative, import.meta.url), 'utf8')
    // The chip is a TEXT mark with a dashed border — the non-color
    // signal a hidden row always carries; the dimming (a color) is
    // supported by it, never the only difference.
    expect(css).toMatch(/\.hidden-chip \{[^}]*border: 1px dashed var\(--ink-muted\);/)
    expect(css).toMatch(/\.row-hidden \.name \{\s*color: var\(--ink-muted\);/)
    // And the stylesheet must stay IMPORTED for those rules to reach
    // the grid at all (round-1 P3-6b): main.css pulls the states css
    // in — dropping the import would leave the two rules green in the
    // file while the marking disappears from the app.
    const mainCssRelative = '../../assets/main.css'
    const mainCss = readFileSync(new URL(mainCssRelative, import.meta.url), 'utf8')
    expect(mainCss).toMatch(/@import '\.\.\/components\/matrix\/matrix-states\.css';/)
  })
})

// ---------------------------------------------------------------------------
// The keyboard battery (T-175, §11.3, MAIN-010, D-329). The AC's
// oracles: navigation AT THE EDGES (the arrow that would leave the
// grid does not — the focus and the roving tabindex stay, the press
// is consumed, no wrap) and UNDER SCROLL (a far-row or far-column
// jump lands the virtual window so the focused cell stays rendered
// with document.activeElement on it). Plus the skip laws (headings
// and filtered rows by construction, unavailable columns through the
// derived row-8 fact — skipped, never stopped), the Shift+↑/↓ range
// over the owner's selectedRowIds with the demo's anchor law, and
// the composition with the landed cell rules: Enter opens the picker
// on the FOCUSED cell, the select's arrows stay native, Escape
// returns to the checkbox, the region's arrows navigate after a
// plain Tab into the grid. Every press is a REAL cancelable keydown
// at document.activeElement — the tests focus the region first (the
// Tab-into-grid flow); the scroll loops dispatch the scroll event
// after each press, the event happy-dom skips on a programmatic
// scroll write and the exact one the browser fires.
// ---------------------------------------------------------------------------

const kbRows: readonly LibraryRow[] = [
  { kind: 'heading', name: 'KbA', depth: 0 },
  { kind: 'instruction', name: 'kb-1', depth: 1, text: 'One.', hidden: false, variants: [] },
  { kind: 'instruction', name: 'kb-2', depth: 1, text: 'Two.', hidden: false, variants: [] },
  { kind: 'heading', name: 'KbB', depth: 0 },
  { kind: 'instruction', name: 'kb-3', depth: 1, text: 'Three.', hidden: false, variants: [] },
  { kind: 'instruction', name: 'kb-4', depth: 1, text: 'Four.', hidden: false, variants: [] },
]

const kbTrio = [project('p0'), project('p1'), project('p2')]

/** The served twins of the kb rows — the same shapes carrying the
 *  DB-002 ids (T-453/D-428's range-walk pin world). */
const kbServedRows: readonly MatrixRow[] = [
  { kind: 'heading', id: 'kbh-a', name: 'KbA', depth: 0 },
  {
    kind: 'instruction',
    id: 'kb-srv-1',
    name: 'kb-1',
    depth: 1,
    text: 'One.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    id: 'kb-srv-2',
    name: 'kb-2',
    depth: 1,
    text: 'Two.',
    hidden: false,
    variants: [],
  },
  { kind: 'heading', id: 'kbh-b', name: 'KbB', depth: 0 },
  {
    kind: 'instruction',
    id: 'kb-srv-3',
    name: 'kb-3',
    depth: 1,
    text: 'Three.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    id: 'kb-srv-4',
    name: 'kb-4',
    depth: 1,
    text: 'Four.',
    hidden: false,
    variants: [],
  },
]

/** The row-8 world's column: the derived unavailable fact (D-311). */
const unavailable = (name: string): Project => ({ ...project(name), status: 'unavailable' })

/** Dispatches a REAL cancelable keydown at the focused element. */
const pressKey = (key: string, shift = false): KeyboardEvent => {
  const target = document.activeElement ?? document.body
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    shiftKey: shift,
  })
  target.dispatchEvent(event)
  return event
}

/** The focus watcher's post-flush window (its own nextTick included). */
const settleKeys = async (): Promise<void> => {
  await nextTick()
  await nextTick()
  await nextTick()
}

/** The grid region, focused — the Tab-into-grid flow every press ride
 *  starts from. The region takeover (the demo's law, D-329 reading 7)
 *  forwards keyboard focus to the roving cell, so after the settle the
 *  FOCUSED CELL holds focus — the same state a real Tab user lands
 *  in. */
const focusedRegion = async (wrapper: VueWrapper): Promise<void> => {
  const scroller = wrapper.get('[role="grid"]').element as HTMLElement
  scroller.focus()
  await settleKeys()
  expect(document.activeElement).toBe(roving(wrapper).el)
}

/**
 * The ONE roving cell (§11.3: exactly one tabindex=0), read as the
 * pair of the grid's own rendered aria indices.
 */
const roving = (wrapper: VueWrapper): { row: string; col: string; el: Element } => {
  const cells = wrapper.findAll('.c-cell[tabindex="0"]')
  expect(cells).toHaveLength(1)
  const cell = cells[0]!
  return {
    col: cell.attributes('aria-colindex') ?? '',
    row: cell.element.closest('[role="row"]')?.getAttribute('aria-rowindex') ?? '',
    el: cell.element,
  }
}

/** The duplicate-name twin world (the round-1 P2-3 / round-2 P2-1
 *  pins): two rendered instruction rows share the display name, only
 *  the tokens tell them apart. */
const kbTwinRows: readonly MatrixRow[] = [
  { kind: 'heading', id: 'kbh-t', name: 'KbT', depth: 0 },
  {
    kind: 'instruction',
    id: 'twin-a',
    name: 'Twin',
    depth: 1,
    text: 'First twin.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    id: 'twin-b',
    name: 'Twin',
    depth: 1,
    text: 'Second twin.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    id: 'tail-1',
    name: 'Tail',
    depth: 1,
    text: 'Tail row.',
    hidden: false,
    variants: [],
  },
]

describe('MatrixGrid: the keyboard navigation (§11.3, MAIN-010, T-175)', () => {
  it('the roving tabindex at mount: exactly one 0 — the first navigable cell — the rest −1', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    // kb-1's row is the first instruction row (aria 3; the heading
    // row is aria 2), the first column is aria 3 (the pinned pair).
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
    const cells = wrapper.findAll('.c-cell')
    expect(cells).toHaveLength(3 * 4) // three columns × four instruction rows
    for (const cell of cells) {
      const value = cell.attributes('tabindex')
      expect(value === '0' || value === '-1').toBe(true)
    }
    // Headings carry no cells at all.
    expect(wrapper.findAll('.row-heading .c-cell')).toHaveLength(0)
    // The mount-time measurement moves the window — and the
    // restoration watcher is gated on the explicit identity (the
    // round-1 P2-1 fix): a bare mount with nothing focused grabs
    // nothing (the matrix never takes focus on app load).
    expect(document.activeElement).toBe(document.body)
  })

  it('the four arrows walk; the edge presses are consumed without wrapping', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    // Right to the last column.
    for (const expected of ['4', '5']) {
      expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
      await settleKeys()
      expect(roving(wrapper)).toMatchObject({ row: '3', col: expected })
    }
    // The right edge: consumed, no wrap.
    expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '5' })
    // Down twice crosses the second heading row (aria 5 has no cells).
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '5' })
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '6', col: '5' })
    // Down to the last row; the bottom edge stays.
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '7', col: '5' })
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '7', col: '5' })
    // Up twice back across the heading; the top edge stays.
    expect(pressKey('ArrowUp').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '6', col: '5' })
    expect(pressKey('ArrowUp').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '5' })
    expect(pressKey('ArrowUp').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '5' })
    expect(pressKey('ArrowUp').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '5' })
    // Left to the first column; the left edge stays.
    expect(pressKey('ArrowLeft').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '4' })
    expect(pressKey('ArrowLeft').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
    expect(pressKey('ArrowLeft').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
  })

  it('an unavailable column is skipped — not stopped — and never focused', async () => {
    const trio = [project('p0'), unavailable('p1'), project('p2')]
    const wrapper = mountGrid({
      projects: trio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, trio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
    // Right walks p0 → p2, the unavailable middle never holds the
    // roving tabindex (the row-8 cells stay inert).
    expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '5' })
    expect(wrapper.find('.c-cell[aria-colindex="4"][tabindex="0"]').exists()).toBe(false)
    // And the edge beyond p2 clamps.
    expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '5' })
    // Left skips the unavailable middle again.
    expect(pressKey('ArrowLeft').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
  })

  it('the walks compose: a hidden row (gate off) and search-filtered rows are skipped', async () => {
    const rows: readonly LibraryRow[] = kbRows.map((row) =>
      row.kind === 'instruction' && row.name === 'kb-2' ? { ...row, hidden: true } : row,
    )
    const wrapper = mountGrid({
      projects: kbTrio,
      rows,
      assignments: assignmentsFor(rows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
    // Show hidden off: kb-2 is concealed — Down lands on kb-3 directly.
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '5', col: '3' })
    // A search keeps only kb-4 (plus its owner heading): the walk's
    // instruction list is one row — Down clamps on it, and the
    // filtered-away focus identity re-anchors at the first cell.
    ui!.searchQuery.value = 'kb-4'
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })
  })

  it('Shift+Down/Up grows and shrinks the owner row range; plain arrows never touch it', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    const selected = (): string[] => [...(ui!.selectedRowIds.value ?? [])].sort()
    expect(selected()).toEqual([])

    pressKey('ArrowDown', true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '3' })
    expect(selected()).toEqual(['kb-1', 'kb-2'])

    pressKey('ArrowDown', true)
    await settleKeys()
    expect(selected()).toEqual(['kb-1', 'kb-2', 'kb-3'])
    expect(roving(wrapper)).toMatchObject({ row: '6', col: '3' })

    pressKey('ArrowUp', true)
    await settleKeys()
    expect(selected()).toEqual(['kb-1', 'kb-2'])
    pressKey('ArrowUp', true)
    await settleKeys()
    expect(selected()).toEqual(['kb-1'])
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' })

    // Plain arrows: the focus moves, the selection never changes.
    pressKey('ArrowDown')
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '3' })
    expect(selected()).toEqual(['kb-1'])
    // Shift+Left/Right are plain arrows (the prose narrows the range
    // gesture to ↑/↓): the focus walks, the selection stays.
    pressKey('ArrowRight', true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '4' })
    expect(selected()).toEqual(['kb-1'])
    pressKey('ArrowRight', true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '5' })
    expect(selected()).toEqual(['kb-1'])
  })

  it('the served rows’ Shift+↓ range writes the SERVED ids — never the names (T-453/D-428)', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbServedRows,
      assignments: assignmentsFor(kbServedRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    const selected = (): string[] => [...(ui!.selectedRowIds.value ?? [])].sort()

    pressKey('ArrowDown', true)
    await settleKeys()
    // The span kb-1..kb-2 in the sets' vocabulary: the DB-002 ids the
    // bulk flow's seam resolves. A name-token write here would leave
    // the real app's flow inert (the mutation oracle — the range
    // writer is its own site in extendRangeSelection).
    expect(selected()).toEqual(['kb-srv-1', 'kb-srv-2'])
    expect(selected()).not.toContain('kb-1')

    pressKey('ArrowDown', true)
    await settleKeys()
    expect(selected()).toEqual(['kb-srv-1', 'kb-srv-2', 'kb-srv-3'])
  })

  it('a duplicate display name re-anchors the range at the CLICKED twin’s token — not the first name-match (round-1 P2-3)', async () => {
    // Duplicate names are reachable in the live world (LIB-002's
    // uniqueness is scoped to the visible; a name taken while its twin
    // is hidden is a legal create). The anchor decides which rows the
    // bulk flow can receive — it keys on the token, so the clicked
    // twin's id, never the first name-match, spans the range.
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbTwinRows,
      assignments: assignmentsFor(kbTwinRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    // Twin-b's cell root focused DIRECTLY — the roving contract's own
    // assertions stay out of this pin: duplicate display names trip the
    // grid's name-keyed row :key (a pre-existing rendering nuance, not
    // what's under test). The anchor machinery is the subject.
    const twinBCell = wrapper
      .findAll('.c-cell')
      .find(
        (cell) =>
          cell.attributes('aria-colindex') === '3' &&
          cell.element.closest('[role="row"]')?.getAttribute('aria-rowindex') === '4',
      )
    if (twinBCell === undefined) throw new Error('the twin-b cell did not render')
    ;(twinBCell.element as HTMLElement).focus()
    await settleKeys()
    const selected = (): string[] => [...(ui!.selectedRowIds.value ?? [])].sort()

    // Click the SECOND twin's row checkbox (row-sel 1 of 3): the write
    // lands its id, the click re-anchors at its token.
    const boxes = wrapper.findAll('input.row-sel')
    expect(boxes).toHaveLength(3)
    const secondTwin = boxes[1]!
    await secondTwin.setValue(true)
    secondTwin.element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
    await settleKeys()
    expect(selected()).toEqual(['twin-b'])

    // Shift+↓ from the anchor: the span starts at the CLICKED twin's
    // position and advances to the moved-to row. A name-keyed anchor
    // (or a name-resolved fromRow) would write twin-a into the span —
    // rows the user did not click.
    pressKey('ArrowDown', true)
    await settleKeys()
    expect(selected()).toEqual(['tail-1', 'twin-b'])
    expect(selected()).not.toContain('twin-a')
  })

  it('a Shift+↓ from a focused twin’s CELL (no checkbox click) spans from the TRUE twin — the focus row’s token, not the first name-match (round-2 P2-1)', async () => {
    // The round-1 anchor fix covered the click arm; the keyboard arm
    // resolves its FROM position through the focused row's token
    // (onGridFocusin holds the real row). Without it the walk starts
    // at the first name-match and the lazy anchor inherits the wrong
    // twin — the span the bulk flow would send.
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbTwinRows,
      assignments: assignmentsFor(kbTwinRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    // Focus twin-b's CELL directly — no checkbox click, anchorRow
    // stays null; the focusin adoption is the only writer.
    const twinBCell = wrapper
      .findAll('.c-cell')
      .find(
        (cell) =>
          cell.attributes('aria-colindex') === '3' &&
          cell.element.closest('[role="row"]')?.getAttribute('aria-rowindex') === '4',
      )
    if (twinBCell === undefined) throw new Error('the twin-b cell did not render')
    ;(twinBCell.element as HTMLElement).focus()
    await settleKeys()
    const selected = (): string[] => [...(ui!.selectedRowIds.value ?? [])].sort()
    expect(selected()).toEqual([])

    pressKey('ArrowDown', true)
    await settleKeys()
    // The span from twin-b (the true focused twin) to the moved-to
    // row — never twin-a. A name-resolved fromRow would span
    // twin-a..twin-b (the lazy anchor inheriting the wrong twin).
    expect(selected()).toEqual(['tail-1', 'twin-b'])
    expect(selected()).not.toContain('twin-a')
  })

  it('a checkbox click re-anchors at the clicked row; the next Shift+arrow spans from it', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    const selected = (): string[] => [...(ui!.selectedRowIds.value ?? [])].sort()
    pressKey('ArrowDown', true)
    await settleKeys()
    pressKey('ArrowDown', true)
    await settleKeys()
    expect(selected()).toEqual(['kb-1', 'kb-2', 'kb-3'])
    // Any checkbox click RE-ANCHORS at the clicked row (the demo's
    // exact law — the round-1 P3-1 correction; the real click bubbles
    // — a keyboard Space rides the synthesized click).
    const kb2cell = wrapper
      .findAll('.c-cell')
      .find(
        (cell) =>
          cell.attributes('aria-colindex') === '3' &&
          cell.element.closest('[role="row"]')?.getAttribute('aria-rowindex') === '4',
      )
    expect(kb2cell).toBeDefined()
    kb2cell!
      .find('input.assign')
      .element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
    await settleKeys()
    // Shift+Down from kb-3: the anchor is the CLICKED row (kb-2), not
    // the stale kb-1 and not the focus row — the span is kb-2..kb-4.
    pressKey('ArrowDown', true)
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '7', col: '3' })
    expect(selected()).toEqual(['kb-2', 'kb-3', 'kb-4'])
  })

  it(
    'a far-row jump scrolls the window so the focused cell stays visible (MAIN-010)',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await focusedRegion(wrapper)
      expect(roving(wrapper)).toMatchObject({ row: '3', col: '3' }) // i0
      // happy-dom reports NO layout at all — scrollHeight is the
      // constant 0 (Element.js), so the virtualizer's max-scroll clamp
      // would turn every focus-scroll write into 0. The harness stubs
      // the two remaining scroll extents the way it stubs the client
      // sizes; the writes then ride the REAL pipeline: scrollToIndex →
      // the element write → the dispatched scroll event → the window
      // moves → the focus lands on the materialized cell.
      const scroller = wrapper.get('[role="grid"]').element as HTMLElement
      Object.defineProperty(scroller, 'scrollHeight', {
        value: totalHeight(L_ROWS.length) + 800,
        configurable: true,
      })
      Object.defineProperty(scroller, 'scrollWidth', {
        value: totalWidth(L_PROJECTS.length),
        configurable: true,
      })
      // Thirty Downs: i30 lives at visibleRows 34 (aria 36) — far
      // past the ~28-row window. Each press re-dispatches the scroll
      // at the written offset: the event happy-dom skips and the
      // browser fires, and the one the window's re-render rides.
      for (let i = 0; i < 30; i += 1) {
        expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
        await settleKeys()
        await scrollGrid(wrapper, scroller.scrollTop)
      }
      expect(scroller.scrollTop).toBeGreaterThan(0)
      const focus = roving(wrapper)
      expect(focus).toMatchObject({ row: '36', col: '3' })
      expect(document.activeElement).toBe(focus.el)
      // The focused cell is IN the rendered window (its row is a real
      // body row, not a stale identity).
      expect(renderedRowIndexes(wrapper)).toContain(36)
    },
  )

  it(
    'an in-window move writes no scroll and lands focus on the new cell',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await focusedRegion(wrapper)
      pressKey('ArrowDown')
      await settleKeys()
      const scroller = wrapper.get('[role="grid"]').element as HTMLElement
      expect(scroller.scrollTop).toBe(0)
      expect(scroller.scrollLeft).toBe(0)
      const focus = roving(wrapper)
      expect(focus).toMatchObject({ row: '4', col: '3' })
      expect(document.activeElement).toBe(focus.el)
    },
  )

  it(
    'a far-column jump scrolls horizontally the same way (MAIN-010)',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await focusedRegion(wrapper)
      // The same happy-dom scroll-extent stub as the row test (the
      // horizontal virtualizer clamps against scrollWidth − clientWidth).
      const scroller = wrapper.get('[role="grid"]').element as HTMLElement
      Object.defineProperty(scroller, 'scrollHeight', {
        value: totalHeight(L_ROWS.length) + 800,
        configurable: true,
      })
      Object.defineProperty(scroller, 'scrollWidth', {
        value: totalWidth(L_PROJECTS.length),
        configurable: true,
      })
      for (let i = 0; i < 12; i += 1) {
        expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
        await settleKeys()
        await scrollGrid(wrapper, 0, scroller.scrollLeft)
      }
      expect(scroller.scrollLeft).toBeGreaterThan(0)
      const focus = roving(wrapper)
      expect(focus).toMatchObject({ col: '15' }) // column 12 → aria 15
      expect(document.activeElement).toBe(focus.el)
    },
  )

  it(
    'a leftward column jump lands its column right of the pinned strip (round-1 P1-1)',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await focusedRegion(wrapper)
      const scroller = wrapper.get('[role="grid"]').element as HTMLElement
      Object.defineProperty(scroller, 'scrollHeight', {
        value: totalHeight(L_ROWS.length) + 800,
        configurable: true,
      })
      Object.defineProperty(scroller, 'scrollWidth', {
        value: totalWidth(L_PROJECTS.length),
        configurable: true,
      })
      // Walk right past the window edge, then LEFT until the target's
      // start crosses the viewport's left edge: the column
      // virtualizer's scrollPaddingStart (PINNED_W — the round-1 P1-1
      // fix) must land the focused column right of the sticky pair.
      // Without the padding the 'start' alignment writes the column's
      // content x verbatim — viewport x 0, under the strip (occluded
      // while rendered). The oracle is the grid-metrics geometry,
      // never the implementation's own read-back: colX(c) − scrollLeft
      // ≥ PINNED_W and the column's right edge inside the viewport.
      for (let i = 0; i < 12; i += 1) {
        pressKey('ArrowRight')
        await settleKeys()
        await scrollGrid(wrapper, 0, scroller.scrollLeft)
      }
      for (let i = 0; i < 8; i += 1) {
        pressKey('ArrowLeft')
        await settleKeys()
        await scrollGrid(wrapper, 0, scroller.scrollLeft)
      }
      const focus = roving(wrapper)
      const col = Number(focus.col) - 3 // the visible-list index
      expect(col).toBe(4)
      const contentX = colX(col)
      expect(scroller.scrollLeft).toBe(contentX - PINNED_W)
      expect(contentX - scroller.scrollLeft).toBeGreaterThanOrEqual(PINNED_W)
      expect(contentX + PROJ_W - scroller.scrollLeft).toBeLessThanOrEqual(1280)
    },
  )

  it(
    'Enter opens the picker on the FOCUSED cell; the select keeps its own keys (T-172/D-318)',
    { timeout: 30_000 },
    async () => {
      const wrapper = mountGrid({
        projects: L_PROJECTS,
        rows: L_ROWS,
        assignments: L_ASSIGNMENTS,
      })
      await measureGrid(wrapper, 1280, 800)
      await focusedRegion(wrapper)
      // Five Rights walk to column 5 — lCellAssigned(0, 5) is true, so
      // the focused cell is a variant cell with an active select (the
      // Enter arm's world); the walk stays in-window.
      for (let i = 0; i < 5; i += 1) {
        expect(pressKey('ArrowRight').defaultPrevented).toBe(true)
        await settleKeys()
      }
      const focus = roving(wrapper)
      expect(focus).toMatchObject({ row: '3', col: '8' })
      expect(document.activeElement).toBe(focus.el)
      const enter = pressKey('Enter')
      await settleKeys()
      expect(enter.defaultPrevented).toBe(true)
      const select = focus.el.querySelector('select.variant-select')
      expect(select).not.toBeNull()
      expect(document.activeElement).toBe(select)
      // The focused select's arrows stay native (D-318 reading 1: never
      // claimed by the cell, never claimed by the grid).
      const arrow = pressKey('ArrowDown')
      expect(arrow.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(select)
      // Escape from the select returns focus to the cell's checkbox —
      // the grid does not eat it.
      pressKey('Escape')
      await settleKeys()
      const checkbox = focus.el.querySelector('input.assign')
      expect(checkbox).not.toBeNull()
      expect(document.activeElement).toBe(checkbox)
    },
  )

  it('a Tab into the region forwards to the roving cell (the takeover); a pointer press does not steal', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    // THE TAKEOVER (the demo's law, the round-1 P2-3 fix): keyboard
    // focus into the region forwards to the roving cell — focusedRegion
    // itself pins the forwarded state; the presses then ride the cell.
    await focusedRegion(wrapper)
    // Space at the cell root in the seed world stays unarmed
    // (T-172/D-314: no served ids — no claim, no default).
    const space = pressKey(' ')
    await settleKeys()
    expect(space.defaultPrevented).toBe(false)
    expect(ui!.selectedRowIds.value?.size ?? 0).toBe(0)
    // The Space left the roving cell where the takeover put it.
    expect(document.activeElement).toBe(roving(wrapper).el)
  })

  it('a pointer-initiated region focus skips the takeover; the region claim still navigates', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    const scroller = wrapper.get('[role="grid"]').element as HTMLElement
    // A pointerdown immediately before the focus (a blank-space
    // click): the takeover must NOT steal focus mid-gesture (the
    // demo's pointerdown guard).
    scroller.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
    scroller.focus()
    await settleKeys()
    expect(document.activeElement).toBe(scroller)
    // The region-claim fallback (reading 7) still navigates from the
    // region itself.
    const arrow = pressKey('ArrowRight')
    await settleKeys()
    expect(arrow.defaultPrevented).toBe(true)
    expect(roving(wrapper)).toMatchObject({ row: '3', col: '4' })
    expect(document.activeElement).toBe(roving(wrapper).el)
  })

  it('a checkbox focus adopts its cell as the roving one (the focusin law)', async () => {
    const wrapper = mountGrid({
      projects: kbTrio,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, kbTrio),
    })
    await measureGrid(wrapper, 1280, 800)
    const kb2cell = wrapper
      .findAll('.c-cell')
      .find(
        (cell) =>
          cell.attributes('aria-colindex') === '4' &&
          cell.element.closest('[role="row"]')?.getAttribute('aria-rowindex') === '4',
      )
    expect(kb2cell).toBeDefined()
    const checkbox = kb2cell!.find('input.assign').element as HTMLElement
    checkbox.focus()
    await settleKeys()
    expect(roving(wrapper)).toMatchObject({ row: '4', col: '4' })
  })

  it('a single-cell world (1×1): every arrow is consumed, the roving stays, no crash', async () => {
    const rows: readonly LibraryRow[] = [
      { kind: 'instruction', name: 'only', depth: 1, text: 'One.', hidden: false, variants: [] },
    ]
    const soloProject = [project('p0')]
    const wrapper = mountGrid({
      projects: soloProject,
      rows,
      assignments: assignmentsFor(rows, soloProject),
    })
    await measureGrid(wrapper, 1280, 800)
    await focusedRegion(wrapper)
    expect(roving(wrapper)).toMatchObject({ row: '2', col: '3' })
    // Both axes clamp at the only cell (the round-2 P3-3 boundary):
    // every press is consumed, nothing wraps, nothing crashes.
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      expect(pressKey(key).defaultPrevented).toBe(true)
      await settleKeys()
      expect(roving(wrapper)).toMatchObject({ row: '2', col: '3' })
    }
    expect(ui!.selectedRowIds.value?.size ?? 0).toBe(0)
  })

  it('a world with no navigable cell: no tabindex=0 anywhere, arrows inert, no crash', async () => {
    const dead = [unavailable('p0'), unavailable('p1')]
    const wrapper = mountGrid({
      projects: dead,
      rows: kbRows,
      assignments: assignmentsFor(kbRows, dead),
    })
    await measureGrid(wrapper, 1280, 800)
    expect(wrapper.findAll('.c-cell[tabindex="0"]')).toHaveLength(0)
    // Every rendered cell still carries the rest −1 (§11.3).
    for (const cell of wrapper.findAll('.c-cell')) {
      expect(cell.attributes('tabindex')).toBe('-1')
    }
    // The region focus with NO navigable cell: the takeover has
    // nothing to forward to — the region keeps the focus.
    const scroller = wrapper.get('[role="grid"]').element as HTMLElement
    scroller.focus()
    await settleKeys()
    expect(document.activeElement).toBe(scroller)
    expect(pressKey('ArrowDown').defaultPrevented).toBe(true)
    await settleKeys()
    expect(document.activeElement).toBe(scroller)
    expect(wrapper.findAll('.c-cell[tabindex="0"]')).toHaveLength(0)
  })
})

describe('MatrixGrid: the row selection (T-183, §7.4, D-347 readings 1–2)', () => {
  /** The checkbox facts of one rendered instruction row, by name. */
  const rowCheck = (wrapper: VueWrapper, name: string) => {
    const row = wrapper.findAll('[role="row"]').find((node) => node.text().includes(name))
    if (row === undefined) throw new Error(`no rendered row for ${name}`)
    return row.get<HTMLInputElement>('input.row-sel')
  }
  const selectAll = (wrapper: VueWrapper) =>
    wrapper.get<HTMLInputElement>('input[aria-label="Select all rows"]')

  it('renders the checked fact from the owner set — the token, never the name lookup beyond it', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.selectedRowIds.value = new Set(['Language of responses'])
    await nextTick()
    expect(rowCheck(wrapper, 'Language of responses').element.checked).toBe(true)
    expect(rowCheck(wrapper, 'Response tone').element.checked).toBe(false)
    // Headings render no checkbox at all.
    const heading = wrapper.findAll('[role="row"]').find((node) => node.text().includes('General'))
    expect(heading?.find('input.row-sel').exists()).toBe(false)
  })

  it('a row toggle joins and leaves the set — wholesale writes, the header follows', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    await rowCheck(wrapper, 'Language of responses').setValue(true)
    expect([...ui!.selectedRowIds.value]).toEqual(['Language of responses'])
    // One of four visible instruction rows selected — the partial arm.
    expect(selectAll(wrapper).element.checked).toBe(false)
    expect(selectAll(wrapper).element.indeterminate).toBe(true)

    await rowCheck(wrapper, 'Response tone').setValue(true)
    expect(ui!.selectedRowIds.value.has('Response tone')).toBe(true)

    await rowCheck(wrapper, 'Language of responses').setValue(false)
    expect(ui!.selectedRowIds.value.has('Language of responses')).toBe(false)
    expect(ui!.selectedRowIds.value.has('Response tone')).toBe(true)
  })

  it('the select-all click on an unchecked header replaces the set with the VISIBLE instruction ids — document order', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    // A pre-existing selection the click REPLACES (wholesale — the
    // reading-2 law, not a union).
    ui!.selectedRowIds.value = new Set(['Commit messages'])
    const box = selectAll(wrapper).element as HTMLInputElement
    box.checked = true
    await selectAll(wrapper).trigger('change')

    const names = library.filter((row) => row.kind === 'instruction').map((row) => row.name)
    expect([...ui!.selectedRowIds.value]).toEqual(names)
    for (const name of names) {
      expect(rowCheck(wrapper, name).element.checked).toBe(true)
    }
    expect(selectAll(wrapper).element.indeterminate).toBe(false)
    expect(selectAll(wrapper).element.checked).toBe(true)
  })

  it('the select-all click on a checked header clears the whole set', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.selectedRowIds.value = new Set(
      library.filter((row) => row.kind === 'instruction').map((row) => row.name),
    )
    await nextTick()
    const box = selectAll(wrapper).element as HTMLInputElement
    expect(box.checked).toBe(true)
    box.checked = false
    await selectAll(wrapper).trigger('change')

    expect(ui!.selectedRowIds.value.size).toBe(0)
    expect(box.indeterminate).toBe(false)
    expect(box.checked).toBe(false)
  })

  it('the indeterminate click resolves the partial to ALL (the DOM flips checked to true)', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.selectedRowIds.value = new Set(['Naming'])
    await nextTick()
    const box = selectAll(wrapper).element as HTMLInputElement
    expect(box.indeterminate).toBe(true)
    expect(box.checked).toBe(false)
    // The UA's own indeterminate-click flip: checked becomes true.
    box.checked = true
    await selectAll(wrapper).trigger('change')

    const names = library.filter((row) => row.kind === 'instruction').map((row) => row.name)
    expect([...ui!.selectedRowIds.value]).toEqual(names)
  })

  it('no selection and an empty visible window keep both arms false', () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    expect(selectAll(wrapper).element.checked).toBe(false)
    expect(selectAll(wrapper).element.indeterminate).toBe(false)
  })

  it('rows filtered away keep their tokens — the selection persists (reading 1); the select-all speaks for the visible window', async () => {
    const wrapper = mountGrid({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    ui!.selectedRowIds.value = new Set(['Language of responses', 'Response tone'])
    ui!.searchQuery.value = 'language'
    await nextTick()
    await nextTick()

    // The invisible row's token survives; the visible selected row
    // makes the header checked — the all-of-visible law, not the
    // all-of-set law.
    expect([...ui!.selectedRowIds.value]).toEqual(['Language of responses', 'Response tone'])
    expect(rowCheck(wrapper, 'Language of responses').element.checked).toBe(true)
    expect(selectAll(wrapper).element.checked).toBe(true)
    expect(selectAll(wrapper).element.indeterminate).toBe(false)

    // Rows filtered away keep their tokens while the FILTER holds
    // (reading 1: search never clears) — asserted above. The
    // select-all click is a different act: a wholesale replacement
    // (reading 2). The checked header (every VISIBLE row selected)
    // clears the WHOLE set — the invisible token included; that is
    // the one-lever law, never a partial visible clear.
    const box = selectAll(wrapper).element as HTMLInputElement
    box.checked = false
    await selectAll(wrapper).trigger('change')
    expect(ui!.selectedRowIds.value.size).toBe(0)

    ui!.searchQuery.value = ''
    await nextTick()
    expect(rowCheck(wrapper, 'Response tone').element.checked).toBe(false)
    expect(rowCheck(wrapper, 'Language of responses').element.checked).toBe(false)
  })
})
