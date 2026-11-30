// The matrix's first-column tree rendering (T-170, MAIN-001…005,
// MAIN-015…023, LIB-032, ALG-021): the row fragments' own battery —
// the card's AC (a component test of the indentation and the icon).
//
// Four behaviors, each pinned against its spec literal through the
// real DOM (happy-dom, no layout — the assertions read attributes and
// inline styles, never geometry):
//   1. THE TREE INDENT (MAIN-015…023 "the tree shows nesting with
//      indents"): a row's name cell carries the `--depth` custom
//      property the rows css turns into 10px + depth·18px of leading
//      padding — asserted across the domain's FULL level range
//      (headings level 2–6 → depth 0–4; the mock-up's `data-level`
//      markup fact riding tree.ts's level↔depth mapping), and the css
//      arithmetic itself pinned by source (the readFileSync pin
//      pattern — the rule lives in the css, not re-implemented here).
//      The grid-level leg proves the pipeline is depth-agnostic: a
//      depth-4/5 tree flows through the frozen MatrixGrid unclamped
//      (the seed prop type's two-level ceiling never clamps the
//      rendering).
//   2. HEADINGS HAVE NO CELLS (MAIN-001's literal): a heading row
//      mounts no MatrixCell and exactly one role=gridcell — the fill
//      cell spanning every column with aria-colspan — and its check
//      cell stays aria-hidden.
//   3. THE LEVEL-SKIP WARNING ICON (LIB-032 "skipping a level … is
//      allowed and marked with a warning icon"): rendered on exactly
//      the rows carrying the wire-served fact (D-199 — the UI never
//      recomputes the skip), the visually-hidden label AND the
//      tooltip carrying the same served-fromLevel string (the round-1
//      P2-1's information parity), the glyph aria-hidden (D-305
//      reading 5), the color the theme's contrast-pinned --warning
//      token (pinned by source).
//   4. THE INSTRUCTION ROW'S OWN FACTS (T-171, LIB-001/008, D-307):
//      the card's AC — the project chips match the assignments (the
//      expected set derived from the rowAssignments fixture, the
//      projects whose cell is not `none` — never echoed from the
//      labels the row carries), each chip with its palette color, the
//      dates rendering through the `<time datetime>` attribute (the
//      exact served ISO — the deterministic oracle; the full
//      UI-020 string rides the tooltip and the sr label alike, the
//      parity pattern), the served count fact winning over the seed's
//      variants.length, and the whole facts group absent on the seed
//      rows (byte-compatible demo — D-307 reading 1).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the project-palette.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'
import { defineComponent, nextTick, provide } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import MatrixHeadingRow from './MatrixHeadingRow.vue'
import MatrixInstructionRow from './MatrixInstructionRow.vue'
import MatrixGrid from './MatrixGrid.vue'
import MatrixCell from './MatrixCell.vue'
import { i18n } from '../../i18n'
import { formatDateTime } from '../../date'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { useLibraryStore } from '../../stores/library/store'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { MatrixHeadingTree, MatrixInstructionTree, MatrixProjectChip } from './tree'

// ---------------------------------------------------------------------------
// Fixtures. The tree facts come straight from tree.ts's structural
// shapes: the seed rows are the degenerate members of the same shapes
// (depth 0|1, no skip facts), these fixtures exercise the full domain
// range the fragments must render.
// ---------------------------------------------------------------------------

/** A heading row at an arbitrary tree depth, optionally with the
 *  LIB-032 skip pair (the wire's `levelSkipped`/`fromLevel`). */
const headingAt = (depth: number, fromLevel?: number): MatrixHeadingTree => ({
  kind: 'heading',
  name: 'General',
  depth,
  ...(fromLevel === undefined ? {} : { levelSkipped: true, fromLevel }),
})

/** An instruction row at an arbitrary tree depth (the owning
 *  heading's depth + 1 — ALG-021's attribution, precomputed). */
const instructionAt = (depth: number): MatrixInstructionTree => ({
  kind: 'instruction',
  name: 'Language of responses',
  depth,
  text: "Always answer in the user's language.",
  hidden: false,
  variants: [],
})

const project = (name: string): Project => ({
  name,
  label: 'EUNOMI',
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

/** A "not assigned" cell for every instruction × project pair (the
 *  row components read the matrix directly — a missing cell is a
 *  crash, not a rendered empty cell; the MatrixGrid.spec pattern). */
const assignmentsFor = (
  rows: readonly LibraryRow[],
  projects: readonly Project[],
): AssignmentMatrix => {
  const matrix: Record<string, Record<string, Assignment>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    matrix[row.name] = {}
    for (const projectRow of projects) {
      matrix[row.name][projectRow.name] = { state: 'none', dirty: false }
    }
  }
  return matrix
}

// ---------------------------------------------------------------------------
// Mounting (the house discipline: every wrapper unmounted in
// afterEach, so a failed assertion cannot leak components into the
// next test).
// ---------------------------------------------------------------------------

const mounted: VueWrapper[] = []

// The heading row (and the grid) inject the matrix's UI-state owner
// (T-180/D-316) — these mounts carry the fresh owner in the mount
// options (VTU hands symbol keys to app.provide); the instruction row
// injects nothing and mounts bare.
const uiProvided = (): Record<symbol, unknown> => ({ [matrixUiKey]: useMatrixUi() })

const mountHeading = (heading: MatrixHeadingTree, columnCount = 3): VueWrapper => {
  const wrapper = mount(MatrixHeadingRow, {
    global: { plugins: [i18n], provide: uiProvided() },
    props: { heading, columnCount },
  })
  mounted.push(wrapper)
  return wrapper
}

const mountInstruction = (
  row: MatrixInstructionTree,
  columns: 0 | 1 | 2 | 3 | 4 = 3,
  rowAssignments?: Readonly<Record<string, Assignment>>,
): VueWrapper => {
  const projects = Array.from({ length: columns }, (_, i) => project(`p${i}`))
  const wrapper = mount(MatrixInstructionRow, {
    global: { plugins: [i18n] },
    props: {
      row,
      columns: projects.map((projectRow, index) => ({
        project: projectRow,
        index,
        x: 340 + index * 150,
      })),
      rowAssignments:
        rowAssignments ?? assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
    },
  })
  mounted.push(wrapper)
  return wrapper
}

/** The grid over the tree fixtures, the UI-state provider included. */
const mountTreeGrid = (props: {
  projects: readonly Project[]
  rows: readonly LibraryRow[]
  assignments: AssignmentMatrix
}): VueWrapper => {
  const wrapper = mount(MatrixGrid, {
    global: { plugins: [i18n], provide: uiProvided() },
    props,
  })
  mounted.push(wrapper)
  return wrapper
}

/** The heading name cell's `--depth` custom property, as the DOM
 *  carries it (the rows css multiplies it into the indent). Accepts
 *  either wrapper kind — a component wrapper or a row DOMWrapper from
 *  `findAll` (both expose attributes/get). */
const depthOf = (row: {
  attributes: (name: string) => string | undefined
  get: (selector: string) => { attributes: (name: string) => string | undefined }
}): string | undefined => {
  const match = /--depth:\s*(\d+)/.exec(row.get('.c-name').attributes('style') ?? '')
  return match?.[1]
}

/** The matrix css source reader for the source pins (the
 *  project-palette.spec pattern). The indirection is load-bearing
 *  (the MatrixGrid.spec note): vite statically rewrites
 *  `new URL('<literal>', import.meta.url)` into an asset reference —
 *  the literal must never appear inline, the path rides the argument. */
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  // A spy on the facade restores (vitest's per-test hygiene — the
  // D-272 trap rule); the eye battery's wire spies must not leak
  // their call records into the next test.
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 1. The tree indent (MAIN-015…023).
// ---------------------------------------------------------------------------

describe('MatrixTreeRows: the tree indent (MAIN-015…023: nesting via indents)', () => {
  it('a heading row indents by its level: depth 0–4 (levels 2–6) land on --depth 0–4', () => {
    // The oracle table is the CONTRACT written literally (the round-1
    // P2-2: an expected value must not be the loop variable echoed
    // back) — the depth facts the fragment must carry, paired with
    // the exact custom-property values the css consumes.
    const contract: readonly (readonly [number, string])[] = [
      [0, '0'],
      [1, '1'],
      [2, '2'],
      [3, '3'],
      [4, '4'],
    ]
    for (const [depth, expected] of contract) {
      const wrapper = mountHeading(headingAt(depth))
      expect(depthOf(wrapper), `depth ${depth}`).toBe(expected)
    }
  })

  it('a heading row states its markdown level: data-level is depth + 2 (tree.ts mapping)', () => {
    // The spec's own level range written out (§2: heading levels
    // 2–6) — an independent table, not the formula echoed (the
    // round-1 P2-2).
    const levels: readonly (readonly [number, string])[] = [
      [0, '2'],
      [1, '3'],
      [2, '4'],
      [3, '5'],
      [4, '6'],
    ]
    for (const [depth, level] of levels) {
      const wrapper = mountHeading(headingAt(depth))
      expect(wrapper.get('.c-name').attributes('data-level'), `depth ${depth}`).toBe(level)
    }
  })

  it('an instruction row renders its given depth with no ceiling', () => {
    // The attribution itself (which heading owns the row) lives in
    // the data model above — ALG-021's nearest-heading walk — what
    // this layer must prove is the render: any depth passes through
    // unclamped (the seed's 1|2, a nested one, and the file-start
    // contract's 0 from tree.ts's doc).
    for (const [depth, expected] of [
      [1, '1'],
      [2, '2'],
      [5, '5'],
      [0, '0'],
    ] as readonly (readonly [number, string])[]) {
      const wrapper = mountInstruction(instructionAt(depth))
      expect(depthOf(wrapper), `depth ${depth}`).toBe(expected)
    }
  })

  it('the indent arithmetic stays in the rows css: 10px + depth·18px on the body name cells', () => {
    const css = readSource('./matrix-rows.css')
    expect(css).toMatch(
      /\.grid-body \.matrix-row \.c-name \{\s*padding-inline-start: calc\(10px \+ var\(--depth, 0\) \* 18px\);/,
    )
  })

  it('a long heading name squeezes (the .name treatment) so the skip icon stays inside the pinned strip', () => {
    // The .hname squeeze is the css fact that makes the icon's
    // flex: none rationale true (the round-1 P3-3) — pinned by
    // source like every css fact (happy-dom has no layout).
    const css = readSource('./matrix-rows.css')
    expect(css).toMatch(
      /\.row-heading \.hname \{[^}]*min-inline-size: 0;[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/,
    )
  })

  it('the grid renders a deep tree unclamped: depth 4/5 rows flow through MatrixGrid as they are', async () => {
    // The seed's row type caps depth at the demo's two levels; the
    // cast documents that the TYPE is the ceiling, not the pipeline —
    // the grid must pass the tree facts through untouched (the
    // adoption card's served rows will be deeper than the seed's).
    const rows = [headingAt(4), instructionAt(5)] as unknown as readonly LibraryRow[]
    const projects = [project('EunomiaSync')]
    const wrapper = mountTreeGrid({
      projects,
      rows,
      assignments: assignmentsFor(rows, projects),
    })
    await wrapper.vm.$nextTick()
    const rows0 = wrapper.findAll('.grid-body [role="row"]')
    expect(rows0).toHaveLength(2)
    expect(depthOf(rows0[0])).toBe('4')
    expect(depthOf(rows0[1])).toBe('5')
  })
})

// ---------------------------------------------------------------------------
// 2. Headings have no cells (MAIN-001).
// ---------------------------------------------------------------------------

describe('MatrixTreeRows: headings have no cells (MAIN-001)', () => {
  it('a heading row mounts no MatrixCell — the only gridcell is the fill cell spanning the columns', () => {
    const wrapper = mountHeading(headingAt(0), 3)
    expect(wrapper.findAllComponents(MatrixCell)).toHaveLength(0)
    const cells = wrapper.findAll('[role="gridcell"]')
    expect(cells).toHaveLength(1)
    expect(cells[0].classes()).toContain('c-fill')
    expect(cells[0].attributes('aria-colspan')).toBe('3')
    expect(cells[0].attributes('aria-colindex')).toBe('3')
  })

  it('the heading check cell is decorative (aria-hidden) — no per-column cells through the grid either', async () => {
    const wrapper = mountHeading(headingAt(1), 2)
    expect(wrapper.get('.c-check').attributes('aria-hidden')).toBe('true')
    // The grid-level leg: a heading row in the rendered window holds
    // no project cells (the window's columns belong to instructions).
    const rows = [headingAt(1), instructionAt(2)] as unknown as readonly LibraryRow[]
    const projects = [project('EunomiaSync'), project('Second')]
    const grid = mountTreeGrid({
      projects,
      rows,
      assignments: assignmentsFor(rows, projects),
    })
    await grid.vm.$nextTick()
    const headingRows = grid.findAll('.grid-body .row-heading')
    expect(headingRows).toHaveLength(1)
    expect(headingRows[0].findAll('.c-cell')).toHaveLength(0)
    // …while the instruction row on the same grid renders one per column.
    const instructionRows = grid.findAll('.grid-body .row-instruction')
    expect(instructionRows).toHaveLength(1)
    expect(instructionRows[0].findAll('.c-cell')).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// 3. The level-skip warning icon (LIB-032, D-199's served pair).
// ---------------------------------------------------------------------------

describe('MatrixTreeRows: the level-skip warning icon (LIB-032)', () => {
  it('renders on exactly the rows the served flag marks — glyph, label and tooltip carry the served fromLevel alike', () => {
    const wrapper = mountHeading(headingAt(2, 2))
    const icon = wrapper.get('.skip-warn')
    expect(icon.get('svg').attributes('aria-hidden')).toBe('true')
    // The round-1 P2-1: the visually-hidden label is the SAME computed
    // string the tooltip carries — the served fromLevel reaches
    // screen-reader users, not only the mouse.
    expect(icon.get('.visually-hidden').text()).toBe('Section skips a level — arrives from level 2')
    expect(icon.attributes('title')).toBe('Section skips a level — arrives from level 2')
  })

  it('the tooltip interpolates the served fromLevel (D-199: WHICH level is skipped)', () => {
    const wrapper = mountHeading(headingAt(4, 2))
    expect(wrapper.get('.skip-warn').attributes('title')).toBe(
      'Section skips a level — arrives from level 2',
    )
  })

  it('an absent fromLevel half falls back to the fact-free string — in the label and the title alike', () => {
    const wrapper = mountHeading({ ...headingAt(3, 3), fromLevel: null })
    const icon = wrapper.get('.skip-warn')
    expect(icon.attributes('title')).toBe('Section skips a level')
    expect(icon.get('.visually-hidden').text()).toBe('Section skips a level')
  })

  it('no flag, no icon — absent and explicit false alike', () => {
    const absent = mountHeading(headingAt(2))
    expect(absent.find('.skip-warn').exists()).toBe(false)
    const negative = mountHeading({ ...headingAt(2), levelSkipped: false })
    expect(negative.find('.skip-warn').exists()).toBe(false)
  })

  it('the marking color is the theme token, pinned by source (contrast-pinned in theme.css)', () => {
    const css = readSource('./matrix-rows.css')
    expect(css).toMatch(/\.skip-warn \{[^}]*color: var\(--warning\);/)
  })
})

// ---------------------------------------------------------------------------
// 4. The instruction row's own facts (T-171, LIB-001/008, D-307).
// ---------------------------------------------------------------------------

/** A project chip fact (the structural MatrixProjectChip). */
const chip = (
  projectId: string,
  name: string,
  label: string,
  color: string,
): MatrixProjectChip => ({
  projectId,
  name,
  label,
  color,
})

/** The AC fixture (D-307 reading 2): ONE consistent read — the row's
 *  labels and the assignment matrix agree, the way one `library_get`
 *  answer and its matrix do. Four projects: a main assignment, a
 *  variant one, a replace-mode custom one and a row with no
 *  assignment; the labels carry exactly the assigned three, in the
 *  projects' own order. The projectId is deliberately DISTINCT from
 *  the display name (the round-1 P2-2: the wire's id is the R3 key,
 *  `name` the display fact — an aliased fixture could not see a
 *  regression that renders the id where the name belongs). */
const AC_LABELS: readonly MatrixProjectChip[] = [
  chip('proj-0', 'p0', 'EUNO', 'red'),
  chip('proj-1', 'p1', 'YPS', 'blue'),
  chip('proj-2', 'p2', 'QTM', 'amber'),
]

/** The same read's assignment cells, keyed by project name — the
 *  oracle side the expected chip set derives from. */
const AC_ASSIGNMENTS: Readonly<Record<string, Assignment>> = {
  p0: { state: 'main', dirty: false },
  p1: { state: 'variant', variant: 'Spanish', dirty: false },
  p2: { state: 'custom', mode: 'replace', dirty: false },
  p3: { state: 'none', dirty: false },
}

/** An instruction row with the LIB-001 facts (served-shaped). */
const instructionWithFacts = (): MatrixInstructionTree => ({
  ...instructionAt(2),
  variantCount: 3,
  createdAt: '2026-11-12T14:03:22.123Z',
  updatedAt: '2026-11-14T09:30:00.000Z',
  labels: AC_LABELS,
})

describe('MatrixTreeRows: the project chips match the assignments (LIB-001 AC, T-171)', () => {
  it('the chips are exactly the assigned projects — no more, no fewer, served order, full names', () => {
    const wrapper = mountInstruction(instructionWithFacts(), 4, AC_ASSIGNMENTS)
    const chips = wrapper.findAll('.proj-chip')
    // THE ORACLE derives from the ASSIGNMENTS (the projects whose cell
    // is not `none`) — never from the labels the row carries (the
    // rule-4 independence: echo the labels and the assertion proves
    // nothing). The fixture documents one consistent read, so the two
    // agree; the rendering must too.
    const assigned = Object.entries(AC_ASSIGNMENTS)
      .filter(([, cell]) => cell.state !== 'none')
      .map(([name]) => name)
    const rendered = chips.map((c) => c.get('.visually-hidden').text())
    expect(rendered).toEqual(assigned)
    // And each rendered chip resolves its own palette member through
    // the D-258 tokens (the round-1 P3-5: the AC comment claims the
    // colors — the mount asserts them; written out, not the fixture
    // echoed).
    const dots = wrapper.findAll('.proj-chip-dot')
    expect(dots).toHaveLength(3)
    expect(dots[0].attributes('style')).toMatch(/--c:\s*var\(--proj-red\)/)
    expect(dots[1].attributes('style')).toMatch(/--c:\s*var\(--proj-blue\)/)
    expect(dots[2].attributes('style')).toMatch(/--c:\s*var\(--proj-amber\)/)
  })

  it('each chip shows the short label, the full name in the tooltip and the sr text alike (the parity pattern)', () => {
    const wrapper = mountInstruction(instructionWithFacts(), 4, AC_ASSIGNMENTS)
    const chips = wrapper.findAll('.proj-chip')
    expect(chips).toHaveLength(3)
    // The visible short labels (DB-042) and the full names behind them,
    // paired by position — written out, not the fixture echoed (the
    // round-1 P2-2 oracle-table discipline).
    expect(chips[0].get('.proj-chip-label').text()).toBe('EUNO')
    expect(chips[1].get('.proj-chip-label').text()).toBe('YPS')
    expect(chips[2].get('.proj-chip-label').text()).toBe('QTM')
    expect(chips[0].get('.visually-hidden').text()).toBe('p0')
    expect(chips[1].get('.visually-hidden').text()).toBe('p1')
    expect(chips[2].get('.visually-hidden').text()).toBe('p2')
    // The tooltip carries the SAME string the sr text does (a title
    // alone is mouse-only — the D-305 round-1 P2-1 pattern).
    expect(chips[0].attributes('title')).toBe('p0')
    expect(chips[1].attributes('title')).toBe('p1')
    expect(chips[2].attributes('title')).toBe('p2')
  })

  it('the dot resolves the palette member through the guarded --proj token; an unknown member falls back silently', () => {
    const wrapper = mountInstruction(
      {
        ...instructionWithFacts(),
        labels: [chip('p0', 'p0', 'EUNO', 'red'), chip('pX', 'pX', 'STR', 'chartreuse')],
      },
      2,
      { p0: { state: 'main', dirty: false }, p1: { state: 'none', dirty: false } },
    )
    const dots = wrapper.findAll('.proj-chip-dot')
    expect(dots).toHaveLength(2)
    // A DB-040 member → the token reference (the css resolves it
    // theme-adaptively; the inline style carries the var, not a hex).
    expect(dots[0].attributes('style')).toMatch(/--c:\s*var\(--proj-red\)/)
    // A miss → NO --c at all: the css rule's own fallback
    // (var(--c, var(--ink-muted))) renders the muted gray.
    expect(dots[1].attributes('style') ?? '').not.toMatch(/--c/)
  })

  it('a row with no labels fact renders no chips (the seed posture)', () => {
    const wrapper = mountInstruction({ ...instructionWithFacts(), labels: undefined })
    expect(wrapper.find('.row-labels').exists()).toBe(false)
    expect(wrapper.findAll('.proj-chip')).toHaveLength(0)
  })

  it('a dense served row renders EVERY served chip — no silent client-side cap (the rule-6 volume arm)', () => {
    // The rule-6 large-input arm (the round-1 P2-3): the wire serves
    // one label per assignment with no cap, and the rendering is
    // fact-faithful — a chip dropped client-side would break the AC's
    // exact match on a densely assigned row. 100 labels render 100
    // chips, first and last included; the volume POLICY (what happens
    // when the served labels exceed the pinned strip) is the adoption
    // card's recorded seam (D-307 reading 7) — when an owner rules a
    // cap with the honest "+N" indicator (the D-302 truncation-notice
    // precedent), this pin changes with it, knowingly.
    const labels = Array.from({ length: 100 }, (_, i) =>
      chip(`proj-${i}`, `project ${i}`, String(i).padStart(2, '0'), 'red'),
    )
    const dense = mountInstruction({ ...instructionAt(2), labels }, 0)
    const chips = dense.findAll('.proj-chip')
    expect(chips).toHaveLength(100)
    expect(chips[0].get('.visually-hidden').text()).toBe('project 0')
    expect(chips[99].get('.visually-hidden').text()).toBe('project 99')
    expect(chips[99].get('.proj-chip-label').text()).toBe('99')
  })
})

describe('MatrixTreeRows: the creation and change dates (LIB-001, T-171)', () => {
  it('renders two <time> facts whose datetime attributes carry the exact served stamps', () => {
    const wrapper = mountInstruction(instructionWithFacts())
    const times = wrapper.findAll('.fact-date')
    expect(times).toHaveLength(2)
    // The deterministic oracle: the attribute IS the served DB-002
    // string (the component-level date assertions read the attribute,
    // never a locale-default string — the HistoryDialog precedent).
    expect(times[0].attributes('datetime')).toBe('2026-11-12T14:03:22.123Z')
    expect(times[1].attributes('datetime')).toBe('2026-11-14T09:30:00.000Z')
  })

  it('creation comes before change; each fact carries the full UI-020 string in the tooltip AND the sr label', () => {
    const wrapper = mountInstruction(instructionWithFacts())
    const times = wrapper.findAll('.fact-date')
    // The order is the LIB-001 sentence's (creation, then change) — a
    // swapped rendering reddens here.
    expect(times[0].attributes('datetime')).toBe('2026-11-12T14:03:22.123Z')
    expect(times[1].attributes('datetime')).toBe('2026-11-14T09:30:00.000Z')
    // The full strings are pinned per fact: WHICH i18n key belongs to
    // WHICH stamp, and that the FULL formatter (formatDateTime, with
    // the year, time and zone) feeds it — the round-1 P2-1: a
    // parity-only check could not see a compact-form or key-swap
    // regression. Both sides of each equality read the same system
    // locale/zone, so the pin holds on any runner by construction
    // (the date suite's default-equivalence discipline); the
    // formatter's exact output is src/date's own battery's subject.
    expect(times[0].attributes('title')).toBe(
      i18n.global.t('matrix.row.createdFull', {
        date: formatDateTime('2026-11-12T14:03:22.123Z'),
      }),
    )
    expect(times[1].attributes('title')).toBe(
      i18n.global.t('matrix.row.changedFull', {
        date: formatDateTime('2026-11-14T09:30:00.000Z'),
      }),
    )
    for (const time of times) {
      const title = time.attributes('title')
      expect(title).toBeTruthy()
      // The parity pattern: the sr text is the SAME computed string
      // the tooltip carries (the D-305 round-1 P2-1 lesson).
      expect(time.get('.visually-hidden').text()).toBe(title)
    }
  })

  it('the visible compact form is a day-month shorthand: no year, no zone, never the raw stamp', () => {
    const wrapper = mountInstruction(instructionWithFacts())
    const times = wrapper.findAll('.fact-date')
    for (const time of times) {
      const visible = time.get('[aria-hidden="true"]').text()
      expect(visible).toBeTruthy()
      expect(visible).not.toMatch(/\d{4}/) // no year — the tooltip carries it
      expect(visible).not.toContain('GMT') // no zone — the tooltip carries it
      expect(visible).not.toBe(time.attributes('datetime')) // never the raw ISO
    }
  })

  it('absent stamps render no date facts; dates and chips render independently', () => {
    const datesOnly = mountInstruction({ ...instructionWithFacts(), labels: undefined })
    expect(datesOnly.findAll('.fact-date')).toHaveLength(2)
    expect(datesOnly.find('.row-labels').exists()).toBe(false)
    const none = mountInstruction({
      ...instructionWithFacts(),
      createdAt: undefined,
      updatedAt: undefined,
      labels: undefined,
    })
    expect(none.find('.row-facts').exists()).toBe(false)
  })
})

describe('MatrixTreeRows: the variant count (LIB-001, T-171)', () => {
  it('the served count fact wins over variants.length', () => {
    // variants: [] with variantCount: 3 — the served arm; a chip
    // reading the list length reddens here (the seed fallback).
    const wrapper = mountInstruction({
      ...instructionAt(2),
      text: 'Some text',
      variants: [],
      variantCount: 3,
    })
    const chipEl = wrapper.get('.chip')
    expect(chipEl.text()).toBe('3')
    expect(chipEl.attributes('title')).toBe('3 variants')
  })

  it('the seed rows fall back to variants.length; zero renders no chip', () => {
    const seeded = mountInstruction({
      ...instructionAt(2),
      text: 'Some text',
      variants: [
        { name: 'Spanish', text: '…' },
        { name: 'Mandarin', text: '…' },
      ],
    })
    expect(seeded.get('.chip').text()).toBe('2')
    const zero = mountInstruction({ ...instructionAt(2), text: 'Some text', variants: [] })
    expect(zero.find('.chip').exists()).toBe(false)
  })

  it('the count renders on the empty-instruction arm too (D-307 reading 4)', () => {
    const wrapper = mountInstruction({
      ...instructionAt(2),
      text: null,
      variants: [],
      variantCount: 1,
    })
    // The empty arm's own pieces stay: the mark, the dimmed name, the
    // sr empty text — and the count chip joins them (LIB-001 covers
    // every row; the seed's empty rows carry no count fact and still
    // render no chip).
    expect(wrapper.get('.chip').text()).toBe('1')
    expect(wrapper.find('.empty-mark').exists()).toBe(true)
    expect(wrapper.get('.name').classes()).toContain('name-empty')
    expect(wrapper.get('.name-wrap .visually-hidden').text()).toBe('(empty instruction)')
    const seededEmpty = mountInstruction({ ...instructionAt(2), text: null })
    expect(seededEmpty.find('.chip').exists()).toBe(false)
  })
})

describe('MatrixTreeRows: the facts layout and the grid flow (T-171)', () => {
  it('the facts line clips inside the pinned strip: shrinkable group, muted fallback dot — pinned by source', () => {
    // happy-dom has no layout — the containment claim is a css fact,
    // pinned by source like every css fact (the D-300 precedent; the
    // D-305 P3-3 lesson: never claim containment without the rule).
    const css = readSource('./matrix-rows.css')
    expect(css).toMatch(
      /\.row-facts \{[^}]*flex: 0 1 auto;[^}]*min-inline-size: 0;[^}]*overflow: hidden;[^}]*white-space: nowrap;/,
    )
    expect(css).toMatch(/\.proj-chip-dot \{[^}]*background: var\(--c, var\(--ink-muted\)\);/)
  })

  it('a served-shaped row flows through the frozen grid with its facts intact', async () => {
    // The grid passes the row through unmodified — the optional facts
    // ride the same pipeline (the adoption mapping will feed these).
    const served = instructionWithFacts()
    const rows = [served] as unknown as readonly LibraryRow[]
    const projects = [project('p0'), project('p1'), project('p2'), project('p3')]
    const assignments: AssignmentMatrix = {
      [served.name]: {
        p0: { state: 'main', dirty: false },
        p1: { state: 'variant', variant: 'Spanish', dirty: false },
        p2: { state: 'custom', mode: 'replace', dirty: false },
        p3: { state: 'none', dirty: false },
      },
    }
    const wrapper = mountTreeGrid({ projects, rows, assignments })
    await wrapper.vm.$nextTick()
    const gridRow = wrapper.get('.grid-body .row-instruction')
    const chips = gridRow.findAll('.proj-chip')
    expect(chips).toHaveLength(3)
    expect(chips.map((c) => c.get('.visually-hidden').text())).toEqual(['p0', 'p1', 'p2'])
    const times = gridRow.findAll('.fact-date')
    expect(times.map((t) => t.attributes('datetime'))).toEqual([
      '2026-11-12T14:03:22.123Z',
      '2026-11-14T09:30:00.000Z',
    ])
  })
})

// ---------------------------------------------------------------------------
// The eye's hide/restore flow (T-182, MAIN-012…014, LIB-005…007,
// UI-010, D-334) — the card's AC: a component test of the
// CONFIRMATION (the hide asks; the confirm sends `instruction_hide`
// with exactly the row's id; the cancel sends nothing) and the
// COMMAND CALLS (the restore sends `instruction_restore` directly,
// the row fold lands, the seed world stays inert). Over the REAL
// mock IPC: the actions owner is the app's own createMatrixActions,
// the store is the real Pinia store over the mock world, and the
// spies only observe (every spy calls through — the D-272 trap rule).
// ---------------------------------------------------------------------------

/** A small world: two projects, two instructions, no assignments —
 *  every test states what it needs beyond that. */
const EYE_PROFILE: FixtureProfile = {
  seed: 22,
  projects: 2,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The world's first instruction row (the mock's own). */
function eyeInstruction(): Extract<MockLibraryRow, { kind: 'instruction' }> {
  const row = mockState().library.find((item) => item.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('the eye world has no instruction row')
  }
  return row
}

/** The test's pinia — per test (the toggle describe's posture); the
 *  same instance the harness's actions resolve at fire time. */
let eyePinia: ReturnType<typeof createPinia>

/**
 * The actions provider harness (the MatrixCell ToggleHarness
 * posture): the ONE actions owner created exactly like App.vue does,
 * the row mounted inside its scope.
 */
const EyeHarness = defineComponent({
  components: { MatrixInstructionRow },
  props: {
    row: { type: Object, required: true },
    columns: { type: Array, required: true },
    rowAssignments: { type: Object, required: true },
  },
  setup() {
    provide(matrixActionsKey, createMatrixActions())
    return {}
  },
  template:
    '<div><MatrixInstructionRow :row="row" :columns="columns" ' +
    ':row-assignments="rowAssignments" /></div>',
})

/** The prototype's own glyph bytes (docs/prototype/app.js ICONS.hide /
 *  ICONS.eye, verbatim — the flip's two halves; the posture tests pin
 *  the rendered `d` attributes against these exact strings). */
const HIDE_GLYPH_PATH =
  'M12 6.5c2.76 0 5 2.24 5 5 0 .51-.1 1-.24 1.46l3.06 3.06c1.39-1.23 2.49-2.77 3.18-4.53C21.27 7.11 17 4 12 4c-1.27 0-2.49.2-3.64.57l2.17 2.17c.47-.14.96-.24 1.47-.24zM2.71 3.16c-.39.39-.39 1.02 0 1.41l1.97 1.97C3.06 7.83 1.77 9.53 1 11.5 2.73 15.89 7 19 12 19c1.52 0 2.97-.3 4.31-.82l2.72 2.72c.39.39 1.02.39 1.41 0 .39-.39.39-1.02 0-1.41L4.13 3.16c-.39-.39-1.03-.39-1.42 0zM12 16.5c-2.76 0-5-2.24-5-5 0-.77.18-1.5.49-2.14l1.57 1.57c-.03.18-.06.37-.06.57 0 1.66 1.34 3 3 3 .2 0 .38-.03.57-.07L14.14 16c-.65.32-1.37.5-2.14.5zm2.97-5.33c-.15-1.4-1.25-2.49-2.64-2.64l2.64 2.64z'
const EYE_GLYPH_PATH =
  'M12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z'

/** The served row fixture: the tree facts plus the id seam (the seed
 *  shape gains the served identity — the T-212 world in miniature). */
const servedRow = (id: string, hidden: boolean): MatrixInstructionTree => ({
  ...instructionAt(1),
  id,
  hidden,
})

const mountEyeRow = (row: MatrixInstructionTree): VueWrapper => {
  const projects = [project('p0'), project('p1')]
  const wrapper = mount(EyeHarness, {
    props: {
      row,
      columns: projects.map((column, index) => ({
        project: column,
        index,
        x: 340 + index * 150,
      })),
      rowAssignments: assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
    },
    global: { plugins: [eyePinia, i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** Drain the send to ground — a REAL-TIME poll (the round-1 P2-1
 *  fix): VTU's flushPromises is one setImmediate turn, while the
 *  mock's revision record awaits `crypto.subtle.digest` (an external
 *  task) that can land after fifty cheap turns under load — the
 *  observed flake. vi.waitFor polls in wall-clock time (the App.spec
 *  precedent), so the digest always has its window. */
async function settleEye(predicate: () => boolean): Promise<void> {
  try {
    await vi.waitFor(
      () => {
        expect(predicate()).toBe(true)
      },
      { timeout: 1000, interval: 10 },
    )
  } catch {
    throw new Error('the eye send did not settle within the drain bound')
  }
}

describe('the row eye asks, then sends (T-182, over the REAL mock)', () => {
  beforeEach(() => {
    eyePinia = createPinia()
    setActivePinia(eyePinia)
    resetMockState(EYE_PROFILE)
  })

  it('a visible row carries the ask posture: the eye-off button names the hide', () => {
    const row = servedRow(eyeInstruction().id, false)
    const wrapper = mountEyeRow(row)
    const eye = wrapper.get('button.hide-btn')
    expect(eye.attributes('aria-label')).toBe(`Hide instruction: ${row.name}`)
    // The glyph flip is part of MAIN-012's behavior (the demo's
    // refreshRowHiddenState): the visible row carries the prototype's
    // ICONS.hide path bytes — the restore posture's own pin below
    // carries the ICONS.eye bytes (the flip asserted on BOTH arms).
    expect(eye.get('svg path').attributes('d')).toBe(HIDE_GLYPH_PATH)
  })

  it('a hidden row carries the restore posture: the eye button names the restore', () => {
    const row = servedRow(eyeInstruction().id, true)
    const wrapper = mountEyeRow(row)
    const eye = wrapper.get('button.hide-btn')
    expect(eye.attributes('aria-label')).toBe(`Restore instruction: ${row.name}`)
    // The flip's other half: the hidden row renders the prototype's
    // ICONS.eye bytes (docs/prototype/app.js ICONS, verbatim).
    expect(eye.get('svg path').attributes('d')).toBe(EYE_GLYPH_PATH)
  })

  it('the hide click opens the confirmation with MAIN-012 copy — and sends nothing yet', async () => {
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'instructionHide')
    const wrapper = mountEyeRow(servedRow(eyeInstruction().id, false))

    wrapper.get('button.hide-btn').trigger('click')
    await nextTick()

    // The window stands (the row-owned dialog, mounted v-if): the
    // title and MAIN-012's three facts.
    expect(wrapper.find('h2').text()).toBe('Hide instruction')
    const line = wrapper.find('.modal-text').text()
    expect(line).toContain('excluded from built files')
    expect(line).toContain('Assignments are kept')
    expect(line).toContain('after the next sync')
    // UI-010's plain arm: the actions are Hide (primary) and Cancel —
    // no typed-name gate on this dialog.
    expect(wrapper.get('button[value="confirm"]').text()).toBe('Hide')
    expect(wrapper.get('button[value="cancel"]').text()).toBe('Cancel')
    // The ask is not the send.
    expect(spy).not.toHaveBeenCalled()
  })

  it('the confirmed ask sends instruction_hide with EXACTLY the row id — the fold lands', async () => {
    const store = useLibraryStore()
    await store.load()
    const id = eyeInstruction().id
    const spy = vi.spyOn(ipc.commands, 'instructionHide')
    const wrapper = mountEyeRow(servedRow(id, false))

    wrapper.get('button.hide-btn').trigger('click')
    await nextTick()
    ;(wrapper.get('button[value="confirm"]').element as HTMLButtonElement).click()
    await settleEye(() => storeInstructionOf(store, id).state === 'hidden')

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([id])
    // The store fold: the row is hidden, the served count moved +1.
    expect(storeInstructionOf(store, id).state).toBe('hidden')
    expect(store.hiddenCount).toBe(1)
    // The window closed behind the send.
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the cancel sends nothing — the row and the count stand', async () => {
    const store = useLibraryStore()
    await store.load()
    const id = eyeInstruction().id
    const spy = vi.spyOn(ipc.commands, 'instructionHide')
    const wrapper = mountEyeRow(servedRow(id, false))

    wrapper.get('button.hide-btn').trigger('click')
    await nextTick()
    ;(wrapper.get('button[value="cancel"]').element as HTMLButtonElement).click()
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(storeInstructionOf(store, id).state).toBe('active')
    expect(store.hiddenCount).toBe(0)
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the Escape close sends nothing either (the canonical close arm)', async () => {
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'instructionHide')
    const wrapper = mountEyeRow(servedRow(eyeInstruction().id, false))

    wrapper.get('button.hide-btn').trigger('click')
    await nextTick()
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(store.hiddenCount).toBe(0)
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the restore arm sends instruction_restore DIRECTLY — no dialog ever mounts', async () => {
    const store = useLibraryStore()
    // The stated world: the row stands hidden (the §5.7 posture).
    const row = eyeInstruction()
    row.state = 'hidden'
    await store.load()
    const id = row.id
    const spy = vi.spyOn(ipc.commands, 'instructionRestore')
    const wrapper = mountEyeRow(servedRow(id, true))

    wrapper.get('button.hide-btn').trigger('click')
    await settleEye(() => storeInstructionOf(store, id).state === 'active')

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([id])
    // MAIN-013's own sentence: restore asks nothing. No dialog
    // element ever stood — the fold already landed.
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.find('h2').exists()).toBe(false)
    // The row left the hidden set; the served count followed.
    expect(storeInstructionOf(store, id).state).toBe('active')
    expect(store.hiddenCount).toBe(0)
  })

  it('the seed world (no served id) stays inert in both postures', async () => {
    const store = useLibraryStore()
    await store.load()
    const hideSpy = vi.spyOn(ipc.commands, 'instructionHide')
    const restoreSpy = vi.spyOn(ipc.commands, 'instructionRestore')
    const visible = mountEyeRow({ ...instructionAt(1), hidden: false })
    const hidden = mountEyeRow({ ...instructionAt(1), hidden: true })

    visible.get('button.hide-btn').trigger('click')
    await nextTick()
    hidden.get('button.hide-btn').trigger('click')
    await nextTick()

    // No send, no ask — the demo world renders the button, the
    // click writes nothing (the unfed-seam posture, D-334).
    expect(hideSpy).not.toHaveBeenCalled()
    expect(restoreSpy).not.toHaveBeenCalled()
    expect(visible.find('h2').exists()).toBe(false)
    expect(store.hiddenCount).toBe(0)
  })

  it('a carried id without the actions provider is a mount-time wiring error (the T-173 loudness)', () => {
    expect(() =>
      mount(MatrixInstructionRow, {
        props: {
          row: servedRow('some-served-id', false),
          columns: [{ project: project('p0'), index: 0, x: 340 }],
          rowAssignments: {},
        },
        global: { plugins: [i18n] },
      }),
    ).toThrow(/matrix actions provider/)
  })

  it('the restore-into-taken-name refusal folds nothing and stays quiet (the recorded posture)', async () => {
    const store = useLibraryStore()
    // The stated world: the row hidden, a visible NOCASE twin took
    // its name while it stood hidden (§7.10's refusal arm).
    const row = eyeInstruction()
    row.state = 'hidden'
    mockState().library.push({
      ...row,
      id: 'eye-twin-1',
      title: row.title.toUpperCase(),
      state: 'active',
      position: 99,
      variants: row.variants.map((variant) => ({ ...variant })),
    })
    await store.load()
    const id = row.id
    const spy = vi.spyOn(ipc.commands, 'instructionRestore')
    const before = JSON.stringify(store.rows)
    const wrapper = mountEyeRow(servedRow(id, true))

    wrapper.get('button.hide-btn').trigger('click')
    // The send is fire-and-forget; drain the microtask chain (the
    // click → the actions → the wire → the refused outcome) to ground.
    await flushPromises()

    // The quiet posture (D-314 P2-5): the envelope came back, the
    // tree is untouched (the row stays hidden), no error region was
    // invented into the row, and the ask window never opened.
    expect(spy).toHaveBeenCalledTimes(1)
    const hiddenAfter = store.byId.get(id)
    expect(hiddenAfter?.kind === 'instruction' && hiddenAfter.state).toBe('hidden')
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(store.hiddenCount).toBe(1)
  })

  it('the served hidden row flows through the frozen grid with its restore eye (the T-181 composition)', async () => {
    // The grid passes the served row through unmodified (the
    // structural shapes); the hidden gate (T-181) shows it with its
    // marking behind the toggle, and the eye inside carries the
    // RESTORE posture — the marking and the affordance land on the
    // same row. Both providers present (a served id without the
    // actions provider is the wiring error pinned above).
    const row = servedRow('grid-served-id', true)
    // The gate's own posture: the toggle ON is what reveals hidden
    // rows (the owner's member, flipped before the mount).
    const ui = useMatrixUi()
    ui.showHidden.value = true
    const wrapper = mount(MatrixGrid, {
      global: {
        plugins: [i18n],
        provide: { [matrixUiKey]: ui, [matrixActionsKey]: createMatrixActions() },
      },
      props: {
        projects: [project('p0')],
        rows: [row as unknown as LibraryRow],
        assignments: { [row.name]: { p0: { state: 'none', dirty: false } } },
      },
    })
    mounted.push(wrapper)
    await wrapper.vm.$nextTick()
    const gridRow = wrapper.get('.grid-body .row-hidden')
    expect(gridRow.get('button.hide-btn').attributes('aria-label')).toBe(
      `Restore instruction: ${row.name}`,
    )
    // The T-181 marking rides the same row (the dashed chip).
    expect(gridRow.get('.hidden-chip').text()).toBe('hidden')
  })
})

/** The tree row's instruction view, narrowed (the spec's own cast). */
function storeInstructionOf(store: ReturnType<typeof useLibraryStore>, id: string) {
  const row = store.byId.get(id)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left the tree')
  return row
}
