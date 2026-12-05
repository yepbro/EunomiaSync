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
//   4. THE INSTRUCTION ROW'S OWN FACTS (T-171, LIB-001/008, D-307,
//      virtualized since T-557/D-487): the card's AC — the row's
//      labels MODEL matches the assignments (the expected set derived
//      from the rowAssignments fixture, the projects whose cell is
//      not `none` — never echoed from the labels the row carries),
//      each chip with its palette color, the dates rendering through
//      the `<time datetime>` attribute (the exact served ISO — the
//      deterministic oracle; the full UI-020 string rides the tooltip
//      and the sr label alike, the parity pattern), the served count
//      fact winning over the seed's variants.length, and the whole
//      facts group absent on the seed rows (byte-compatible demo —
//      D-307 reading 1). SINCE T-557 the chips DOM-render the facts
//      strip's clip-window over the served labels (the owner ruling:
//      full delivery, no cap, no counter): the rendered set is
//      exactly the served-order prefix inside the window (identity —
//      not a count), the model stays full, and no overflow marker
//      exists; the window arithmetic itself is pinned against
//      hand-computed vectors in this file's clip-window describe plus
//      the chip-css source pin in MatrixGrid.spec.ts, and the
//      model-level AC (the served labels equal the assignment set)
//      stays pinned mock-side (commands.spec.ts's project_labels
//      battery).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, TeleportStub } from '@vue/test-utils'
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
import { createMatrixWarnFilter } from './warn-filter'
import { i18n } from '../../i18n'
import { formatDateTime } from '../../date'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { useLibraryStore } from '../../stores/library/store'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { useFloatingLayer } from './floating'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import { chipWindow, chipWidth, CHIP_STRIP_W } from './grid-metrics'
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
// options (VTU hands symbol keys to app.provide). The INSTRUCTION
// rows also inject the floating-layer owner through the documented
// NULLABLE inject (T-368): bare row mounts fall back to the module
// singleton and render their own host, whose tooltip box these tests
// read — so the layer stays bare and the warning rides out through
// the filter below. The heading row has no floating inject
// (MatrixHeadingRow renders no layer consumer and no host), so its
// mounts need no filter (round-1 review P3-1).
const uiProvided = (): Record<symbol, unknown> => ({ [matrixUiKey]: useMatrixUi() })

/**
 * The bare-mount warning filter (the D-336/T-443 reading): the row's
 * floating-layer inject is the documented nullable one
 * (MatrixInstructionRow.vue's bare-mount posture) and the bare host's
 * box is what the tooltip assertions read, so the row mounts cannot
 * take the layer through the mount options. Vue warns "injection not
 * found" on that designed posture; the filter swallows only that one
 * warning class and re-emits every other diagnostic loudly (a
 * targeted filter, never blanket silence — the D-336 declined
 * direction; the mechanic is the shared createMatrixWarnFilter,
 * D-432).
 */
const bareFloatingWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
])

/** The wiring-loudness mount carries a served id OUTSIDE the provider
 *  on purpose (the throw is the pin), so its injection warnings are
 *  the tested posture's by-product: an independent instance with the
 *  complete allowlist — the bare-floating set plus the actions class
 *  (D-432). */
const bareWiringWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
  'injection "Symbol(eunomia.matrix-actions)" not found',
])

const mountHeading = (
  heading: MatrixHeadingTree,
  columnCount = 3,
  sectionHasItems = false,
  branchMinDepth = 0,
  branchMaxDepth = 4,
): VueWrapper => {
  const wrapper = mount(MatrixHeadingRow, {
    global: { plugins: [i18n], provide: uiProvided() },
    props: { heading, columnCount, sectionHasItems, branchMinDepth, branchMaxDepth },
  })
  mounted.push(wrapper)
  return wrapper
}

const mountInstruction = (
  row: MatrixInstructionTree,
  columns: 0 | 1 | 2 | 3 | 4 = 3,
  rowAssignments?: Readonly<Record<string, Assignment>>,
  extraProps: { moveUpDisabled?: boolean; moveDownDisabled?: boolean } = {},
): VueWrapper => {
  const projects = Array.from({ length: columns }, (_, i) => project(`p${i}`))
  const wrapper = mount(MatrixInstructionRow, {
    global: {
      plugins: [i18n],
      // The cells inside the row inject the actions owner too (the
      // nullable MatrixCell inject) — the id-less cells never reach
      // it, and the provided owner keeps the per-cell warning out of
      // the console (the D-336 flood's source).
      provide: { [matrixActionsKey]: createMatrixActions() },
      config: { warnHandler: bareFloatingWarnHandler },
    },
    props: {
      row,
      columns: projects.map((projectRow, index) => ({
        project: projectRow,
        index,
        x: 340 + index * 150,
      })),
      rowAssignments:
        rowAssignments ?? assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
      ...extraProps,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

/** The grid over the tree fixtures, the UI-state provider included —
 *  and the actions owner (the MatrixGrid.spec mountGrid posture): the
 *  grid's actions inject is deliberately nullable, so a bare mount
 *  works but warns per rendered cell (the D-336 flood's source). No
 *  grid pin here dispatches and the mounts carry no served ids; the
 *  owner is mostly LIVE (its sends run through the real stores; only
 *  the unwired shapes throw), which is why nothing here may reach it. */
const mountTreeGrid = (props: {
  projects: readonly Project[]
  rows: readonly LibraryRow[]
  assignments: AssignmentMatrix
}): VueWrapper => {
  const wrapper = mount(MatrixGrid, {
    global: {
      plugins: [i18n],
      provide: { ...uiProvided(), [matrixActionsKey]: createMatrixActions() },
    },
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

describe("MatrixTreeRows: the row's labels match the assignments — the DOM renders the strip's window (LIB-001 AC, T-171, T-557)", () => {
  it('the model matches the assignments — and the window renders exactly that set on an unsaturated strip: no more, no fewer, served order, full names', () => {
    const wrapper = mountInstruction(instructionWithFacts(), 4, AC_ASSIGNMENTS)
    const chips = wrapper.findAll('.proj-chip')
    // THE ORACLE derives from the ASSIGNMENTS (the projects whose cell
    // is not `none`) — never from the labels the row carries (the
    // rule-4 independence: echo the labels and the assertion proves
    // nothing). The fixture documents one consistent read, so the two
    // agree; the rendering must too. The three chips fit the strip's
    // window by a wide margin (3 × ~31 px against the 183 px ceiling —
    // the T-557 arithmetic), so the rendered set here IS the model
    // set: the AC's no-more-no-fewer claim stays checkable in the DOM
    // on every honest (unsaturated) strip.
    const assigned = Object.entries(AC_ASSIGNMENTS)
      .filter(([, cell]) => cell.state !== 'none')
      .map(([name]) => name)
    const rendered = chips.map((c) => c.attributes('aria-label'))
    expect(rendered).toEqual(assigned)
    // And each rendered chip resolves its own palette member through
    // the D-258 tokens (the round-1 P3-5: the AC comment claims the
    // colors — the mount asserts them; written out, not the fixture
    // echoed). SINCE T-557 the --proj var rides the chip span (the
    // dot is the css ::before — not a DOM node).
    const dots = wrapper.findAll('.proj-chip')
    expect(dots).toHaveLength(3)
    expect(dots[0].attributes('style')).toMatch(/--c:\s*var\(--proj-red\)/)
    expect(dots[1].attributes('style')).toMatch(/--c:\s*var\(--proj-blue\)/)
    expect(dots[2].attributes('style')).toMatch(/--c:\s*var\(--proj-amber\)/)
  })

  it('each chip shows the short label, the full name in the tooltip and as its accessible name alike (the parity pattern)', () => {
    const wrapper = mountInstruction(instructionWithFacts(), 4, AC_ASSIGNMENTS)
    const chips = wrapper.findAll('.proj-chip')
    expect(chips).toHaveLength(3)
    // The visible short labels (DB-042) and the full names behind them,
    // paired by position — written out, not the fixture echoed (the
    // round-1 P2-2 oracle-table discipline). The full name is the
    // chip's aria-label (T-557: one node per chip — it overrides the
    // visible text for the accessible name, the same override the old
    // aria-hidden sr pair performed).
    expect(chips[0].text()).toBe('EUNO')
    expect(chips[1].text()).toBe('YPS')
    expect(chips[2].text()).toBe('QTM')
    // The NAME-exposing role: a generic span would not expose the
    // aria-label as an accessible name — role="img" is what makes the
    // chip a named leaf (P3, round 2). Pinned alongside the string.
    expect(chips[0].attributes('role')).toBe('img')
    expect(chips[1].attributes('role')).toBe('img')
    expect(chips[2].attributes('role')).toBe('img')
    expect(chips[0].attributes('aria-label')).toBe('p0')
    expect(chips[1].attributes('aria-label')).toBe('p1')
    expect(chips[2].attributes('aria-label')).toBe('p2')
    // The tooltip carries the SAME string the accessible name does (a
    // title alone is mouse-only — the D-305 round-1 P2-1 pattern).
    expect(chips[0].attributes('title')).toBe('p0')
    expect(chips[1].attributes('title')).toBe('p1')
    expect(chips[2].attributes('title')).toBe('p2')
  })

  it('the dot resolves the palette member through the guarded --proj token on the chip; an unknown member falls back silently', () => {
    const wrapper = mountInstruction(
      {
        ...instructionWithFacts(),
        labels: [chip('p0', 'p0', 'EUNO', 'red'), chip('pX', 'pX', 'STR', 'chartreuse')],
      },
      2,
      { p0: { state: 'main', dirty: false }, p1: { state: 'none', dirty: false } },
    )
    const chips = wrapper.findAll('.proj-chip')
    expect(chips).toHaveLength(2)
    // A DB-040 member → the token reference on the chip's inline
    // style (the ::before css resolves it theme-adaptively; the
    // inline style carries the var, not a hex).
    expect(chips[0].attributes('style')).toMatch(/--c:\s*var\(--proj-red\)/)
    // A miss → NO --c at all: the ::before rule's own fallback
    // (var(--c, var(--ink-muted))) renders the muted gray.
    expect(chips[1].attributes('style') ?? '').not.toMatch(/--c/)
    // The dot itself is the pseudo-element — no dot element exists
    // (the T-557 one-node shape; pinned by source in MatrixGrid.spec).
    expect(wrapper.findAll('.proj-chip-dot')).toHaveLength(0)
  })

  it('a row with no labels fact renders no chips (the seed posture)', () => {
    const wrapper = mountInstruction({ ...instructionWithFacts(), labels: undefined })
    expect(wrapper.find('.row-labels').exists()).toBe(false)
    expect(wrapper.findAll('.proj-chip')).toHaveLength(0)
  })

  it("a dense served row renders the strip's window — the served-order PREFIX, the model full, no counter (the ruled volume arm, T-557/D-487)", () => {
    // The ruled volume arm (the owner ruling on D-307 reading 7's
    // recorded seam): the wire still serves one label per assignment
    // with no cap, and the MODEL keeps every one of them — but the
    // DOM renders the facts strip's clip-window, which drops only
    // what the strip's own overflow clip already hid. 100 labels of
    // 2-char short labels ('00'…'99'): chipWidth = 4+6 padding + 2
    // border + 3 gap + 8 dot + 2×2.5 chars = 28 px (the css-literal
    // arithmetic the source pin holds to matrix-rows.css), left edges
    // 0, 28, …, 168 all inside the 183 px ceiling, the 8th at 196
    // outside — a hand-derived window of SEVEN, independent of
    // the implementation's own constant.
    const labels = Array.from({ length: 100 }, (_, i) =>
      chip(`proj-${i}`, `project ${i}`, String(i).padStart(2, '0'), 'red'),
    )
    const dense = mountInstruction({ ...instructionAt(2), labels }, 0)
    const chips = dense.findAll('.proj-chip')
    expect(chips).toHaveLength(7)
    // PREFIX IDENTITY — the discriminator: the rendered seven are
    // exactly the served order's first seven (names AND short labels
    // paired), so a wholesale window swap (a suffix, an every-Nth, a
    // reorder) reddens here.
    expect(chips.map((c) => c.attributes('aria-label'))).toEqual(
      Array.from({ length: 7 }, (_, i) => `project ${i}`),
    )
    expect(chips.map((c) => c.text())).toEqual(
      Array.from({ length: 7 }, (_, i) => String(i).padStart(2, '0')),
    )
    // THE MODEL IS FULL: the row's own labels fact carries all 100 —
    // the window truncates only the render, never the served fact
    // (the ruling's "full delivery" half). This pin proves the
    // component does not mutate its prop; the model-level AC itself
    // (the served labels equal the assignment set) is pinned
    // mock-side, in commands.spec.ts's project_labels battery.
    const rowModel = (dense.props() as { row: MatrixInstructionTree }).row
    expect(rowModel.labels).toHaveLength(100)
    // NO COUNTER, NO OVERFLOW MARKER (the ruling): the facts group's
    // children are EXACTLY the labels strip — a "+N" span placed as a
    // sibling of the chips (the natural spot for the rejected marker)
    // or any other extra node reddens here — and no +N text exists
    // anywhere in the facts. The dense fixture carries no dates, so
    // the facts' whole text is the chips' own text.
    const factsChildren = Array.from(dense.get('.row-facts').element.children) as HTMLElement[]
    expect(factsChildren.map((c) => c.className)).toEqual(['row-labels'])
    expect(dense.get('.row-facts').text()).not.toMatch(/\+\d/)
    expect(dense.findAll('[data-overflow], .proj-chip-more, .row-labels-more')).toHaveLength(0)
  })

  it('the window breathes with the label widths — wider chips, smaller window (the L-distribution pin)', () => {
    // The served L world (rows 0–199 carry every project's label)
    // with 1-char short labels: chipWidth = 23 + 2.5 = 25.5 px, left
    // edges 0…178.5 inside the 183 px ceiling, the 9th at 204 outside
    // — a hand-derived window of EIGHT where the 2-char rows above
    // render seven. A window that ignored the widths (a fixed-count
    // slice) would render the same number for both — this pin
    // discriminates it. The one-node-per-chip shape holds: the strip's
    // DOM is exactly the window's chips and nothing else.
    const labels = Array.from({ length: 480 }, (_, i) =>
      chip(`proj-${i}`, `project ${i}`, String(i % 10), 'red'),
    )
    const dense = mountInstruction({ ...instructionAt(2), labels }, 0)
    const chips = dense.findAll('.proj-chip')
    expect(chips).toHaveLength(8)
    expect(chips.map((c) => c.attributes('aria-label'))).toEqual(
      Array.from({ length: 8 }, (_, i) => `project ${i}`),
    )
    // The model stays the full L-shaped set.
    const rowModel = (dense.props() as { row: MatrixInstructionTree }).row
    expect(rowModel.labels).toHaveLength(480)
    // One DOM node per chip: the strip's descendants are the eight
    // chips themselves (the ::before dot and the aria name cost no
    // node — the §12.2 counter's scope).
    expect(dense.findAll('.row-labels *')).toHaveLength(8)
  })

  it('a chip whose left edge sits inside the ceiling renders even when its right edge clips (the partial-visibility arm)', () => {
    // 16-char labels: chipWidth = 23 + 40 = 63 px. Left edges 0, 63
    // and 126 are inside the 183 px ceiling — the THIRD chip spans
    // 126…189 and its right half clips, yet its left half is visible
    // and it MUST render (a chip starting inside the strip is at
    // least partly visible; omitting it would hide a half-shown
    // chip). The fourth chip's left edge (189) is outside — dropped.
    const labels = Array.from({ length: 4 }, (_, i) =>
      chip(`proj-${i}`, `project ${i}`, 'x'.repeat(16), 'red'),
    )
    const dense = mountInstruction({ ...instructionAt(2), labels }, 0)
    const chips = dense.findAll('.proj-chip')
    expect(chips).toHaveLength(3)
    expect(chips[2].attributes('aria-label')).toBe('project 2')
  })

  it('the mounted row carries exactly the four 24 px action buttons the ceiling subtracts (the DOM pin)', () => {
    // CHIP_STRIP_W's derivation (grid-metrics.ts) subtracts four 24 px
    // buttons from the name cell — a css or template change that
    // removes or adds one silently shrinks or widens the real strip
    // against the ceiling. The rule-level inputs are source-pinned in
    // MatrixGrid.spec; THIS pin holds the mounted DOM to the same
    // count.
    const wrapper = mountInstruction(instructionAt(2), 2)
    const buttons = wrapper.findAll('.name-wrap button')
    expect(buttons.map((b) => b.classes())).toEqual([
      ['edit-btn'],
      ['hide-btn'],
      ['move-btn', 'move-btn--up'],
      ['move-btn', 'move-btn--down'],
    ])
  })
})

describe('MatrixTreeRows: the clip-window arithmetic (T-557, D-487 — the chipWindow vectors)', () => {
  // The pure function against HAND-COMPUTED vectors (the rule-4
  // external oracle — never the implementation's own constants
  // echoed): chipWidth = 10 padding + 2 border + 3 gap + 8 dot +
  // 2.5·len chars (the strict per-char floor the omission guarantee
  // rests on), CHIP_STRIP_W = 300 − 20 − 1 − 96 = 183 (NAME_W less
  // the cell's inline padding/border less the four 24 px buttons).
  it('chipWidth computes the hand arithmetic at the DB-042 bounds', () => {
    expect(chipWidth('0')).toBe(25.5) // 23 chrome + 2.5·1
    expect(chipWidth('00')).toBe(28) // 23 chrome + 2.5·2
    expect(chipWidth('EUNOMI')).toBe(38) // 23 chrome + 2.5·6 — the widest honest label
    expect(chipWidth('')).toBe(23) // the chrome alone
  })
  it('chipWindow keeps the maximal in-ceiling prefix — the boundary chip included, the first outside dropped', () => {
    // Widths of 63 px each ('x'×16): left edges 0, 63, 126 — three
    // inside the 183 ceiling, the fourth at 189 outside. The THIRD
    // chip spans 126…189 and its right half clips, yet it renders: a
    // chip whose LEFT edge is inside is at least partly visible.
    const wide = ['x'.repeat(16), 'x'.repeat(16), 'x'.repeat(16)].map((label, i) => ({
      label,
      projectId: `p${i}`,
    }))
    expect(chipWindow(wide).map((c) => c.projectId)).toEqual(['p0', 'p1', 'p2'])
    // A saturated 28 px-chip strip (2-char labels): left edges
    // 0, 28, …, 168 inside, 196 outside — exactly seven of the ten.
    const exact = Array.from({ length: 10 }, (_, i) => ({ label: '00', projectId: `p${i}` }))
    expect(chipWindow(exact)).toHaveLength(7)
    // An empty fact and a degenerate width are the honest empty
    // window; a single chip always renders.
    expect(chipWindow([])).toEqual([])
    expect(chipWindow(exact, 0)).toEqual([])
    expect(chipWindow(exact, 1)).toHaveLength(1)
    expect(chipWindow(exact, CHIP_STRIP_W)).toHaveLength(7)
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
    // The T-557 one-node chip: the muted fallback dot lives on the
    // ::before pseudo-element (not a DOM node — the §12.2 counter's
    // own scope).
    expect(css).toMatch(/\.proj-chip::before \{[^}]*background: var\(--c, var\(--ink-muted\)\);/)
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
    expect(chips.map((c) => c.attributes('aria-label'))).toEqual(['p0', 'p1', 'p2'])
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
 *  shape gains the served identity — the T-444 adoption's world in
 *  miniature; D-399's re-pointing). */
const servedRow = (id: string, hidden: boolean): MatrixInstructionTree => ({
  ...instructionAt(1),
  id,
  hidden,
})

const mountEyeRow = (row: MatrixInstructionTree, stubTeleport = true): VueWrapper => {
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
    global: {
      plugins: [eyePinia, i18n],
      config: { warnHandler: bareFloatingWarnHandler },
      // T-549/D-485 (review r1 P2-2): the asks anchor at document.body;
      // these flow pins render the teleport in place, and TeleportStub
      // (not the default stub) keeps the dialog subtree mounted across
      // owner re-renders. The anchor pins mount unstubbed.
      ...(stubTeleport ? { stubs: { Teleport: TeleportStub } } : {}),
    },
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
  // SINCE T-433 (D-437) the describe also pins the family's in-flight
  // ruling at the row's scale: the send window holds the button
  // focusable (never natively disabled, no invented aria-disabled —
  // the silent latch), the keyboard position survives it, and the
  // stale-read re-send dies on both arms (the direct restore and the
  // confirmed hide).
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

  it('the hide ask anchors at the document root (T-549/D-485): body holds the dialog, the row fragment does not', async () => {
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const wrapper = mountEyeRow(servedRow(eyeInstruction().id, false), false)

    wrapper.get('button.hide-btn').trigger('click')
    await nextTick()

    const dialog = document.querySelector('body > dialog[open]')
    expect(dialog).not.toBeNull()
    expect(wrapper.element.contains(dialog)).toBe(false)
    expect(dialog!.querySelector('h2')?.textContent).toBe('Hide instruction')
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

  it('the eye keeps the keyboard position across an in-flight restore, and the latch drops a mid-flight re-activation (T-433)', async () => {
    // The ruling's own pins (D-437) at the row's scale: the send is
    // held on the wire so the in-flight window is observable. The
    // button NEVER enters the native disabled state (the
    // focusability fact per HTML: a disabled control is barred from
    // focus, and the browser drops the focused position to body;
    // happy-dom does not simulate the move — verified by probe — so
    // the property/attribute pair is the oracle where the platform
    // defines it), the silent latch invents no aria-disabled (the
    // family's quiet posture), the position stands from before the
    // send through the settle, and the stale-read double-send dies.
    // The stub gates the REAL command: on release the truthful
    // answer folds (the hold answers nothing itself — the store's
    // fold reads the record).
    const store = useLibraryStore()
    const row = eyeInstruction()
    row.state = 'hidden'
    await store.load()
    const id = row.id
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.instructionRestore
    let calls = 0
    ipc.commands.instructionRestore = async (restoredId: string) => {
      calls += 1
      await gate
      return real(restoredId)
    }
    try {
      const wrapper = mountEyeRow(servedRow(id, true))
      const eye = wrapper.get('button.hide-btn')
      const el = eye.element as HTMLButtonElement
      el.focus()
      expect(document.activeElement).toBe(el)

      await eye.trigger('click')
      await vi.waitFor(() => expect(calls).toBe(1))
      // Mid-flight: focusable, unannounced, position held.
      expect(el.disabled).toBe(false)
      expect(eye.attributes('aria-disabled')).toBeUndefined()
      expect(document.activeElement).toBe(el)

      // The stale-read re-send dies (the cell's latch posture,
      // D-314 P2-4): a second activation while the send is out sends
      // nothing.
      await eye.trigger('click')
      expect(calls).toBe(1)

      // Releasing settles THE one send: the truthful fold lands (the
      // row leaves the hidden set), the latch cleared, the position
      // still where the user left it.
      release()
      await settleEye(() => storeInstructionOf(store, id).state === 'active')
      expect(calls).toBe(1)
      expect(store.hiddenCount).toBe(0)
      expect(el.disabled).toBe(false)
      expect(document.activeElement).toBe(el)
    } finally {
      ipc.commands.instructionRestore = real
    }
  })

  it('the confirmed hide send arms the same latch: no second ask can open while the send is out (T-433)', async () => {
    // The hide arm's half of the whole-region latch (D-437): the send
    // starts at the confirmation's close, so the latch arms THERE —
    // with the modal gone, a second eye click would reach the button
    // and re-open the ask over the stale (visible) read; the latch
    // drops it. The stub gates the REAL command (the fold's record).
    const store = useLibraryStore()
    await store.load()
    const id = eyeInstruction().id
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.instructionHide
    let calls = 0
    ipc.commands.instructionHide = async (hiddenId: string) => {
      calls += 1
      await gate
      return real(hiddenId)
    }
    try {
      const wrapper = mountEyeRow(servedRow(id, false))
      const eye = wrapper.get('button.hide-btn')

      await eye.trigger('click')
      await nextTick()
      ;(wrapper.get('button[value="confirm"]').element as HTMLButtonElement).click()
      // The confirmed send is OUT and held: the ask window closed
      // behind the send (the T-182 posture) and the latch is armed.
      await vi.waitFor(() => expect(calls).toBe(1))
      expect(wrapper.find('h2').exists()).toBe(false)

      // A second activation mid-send: no second ask opens (the
      // stale visible row would have offered the hide again).
      await eye.trigger('click')
      await nextTick()
      expect(wrapper.find('h2').exists()).toBe(false)
      expect(calls).toBe(1)

      // Releasing settles THE one send: the fold lands.
      release()
      await settleEye(() => storeInstructionOf(store, id).state === 'hidden')
      expect(calls).toBe(1)
      expect(store.hiddenCount).toBe(1)
    } finally {
      ipc.commands.instructionHide = real
    }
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
        global: {
          plugins: [i18n],
          config: { warnHandler: bareWiringWarnHandler },
        },
      }),
    ).toThrow(/matrix actions provider/)
  })

  it('the restore-into-taken-name refusal folds nothing — the row stays hidden, the refusal surfaces (the recorded posture, D-439)', async () => {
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

    // The quiet store posture (D-314 P2-5): the envelope came back, the
    // tree is untouched (the row stays hidden), no error region was
    // invented into the row, and the ask window never opened. SINCE
    // T-434/D-439 the refusal is not SURFACE-silent: it records into
    // the store's writeError and the grid's region alert presents it
    // (the display battery is MatrixRegionError.spec's).
    expect(spy).toHaveBeenCalledTimes(1)
    const hiddenAfter = store.byId.get(id)
    expect(hiddenAfter?.kind === 'instruction' && hiddenAfter.state).toBe('hidden')
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(store.hiddenCount).toBe(1)
    expect(store.writeError?.code).toBe('E_VALIDATION')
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

// ---------------------------------------------------------------------------
// The heading lifecycle flows (T-196, MAIN-015…023, LIB-030/031/033/
// 037, UI-010, D-341) — the card's AC: the delete CONFIRMATION is a
// component test (the ask carries the UI-010 copy; the confirm sends
// `heading_delete` with exactly the ask-time id; the cancel and the
// Escape send nothing); the trash is DISABLED on a non-empty root and
// enabled on an empty and a nested one (the state follows membership —
// the grid's walk over the full list — and a stale click on the
// disabled button never opens the dialog); the "+" and the pencil
// flows send over the REAL mock. Over the REAL mock IPC: the actions
// owner is the app's own createMatrixActions, the store is the real
// Pinia store over the mock world, and the spies only observe (every
// spy calls through — the D-272 trap rule).
// ---------------------------------------------------------------------------

/** The prototype's own glyph bytes (docs/prototype/app.js ICONS
 *  add/edit/delete, verbatim — the three buttons' `d` pins). */
const ADD_GLYPH_PATH = 'M11 3h2v8h8v2h-8v8h-2v-8H3v-2h8V3z'
const EDIT_GLYPH_PATH =
  'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z'
const TRASH_GLYPH_PATH =
  'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z'

/** A served heading row fixture: the tree facts plus the id seam (the
 *  seed shape gains the served identity — the T-444 adoption's world
 *  in miniature; the served view-model is not directly assignable, the
 *  mapping supplies name and depth — D-341 reading 4, D-399's
 *  re-pointing). */
const servedHeading = (id: string, depth: number, name = 'General'): MatrixHeadingTree => ({
  kind: 'heading',
  id,
  name,
  depth,
})

/** An instruction fixture with a chosen name (the grid rows need the
 *  full instruction shape — the seed row cast is the file's
 *  established test seam, the servedRow helper's twin: the structural
 *  member with the domain's full depth range). */
const namedInstruction = (name: string, depth: number, hidden = false): LibraryRow =>
  ({
    kind: 'instruction',
    name,
    depth,
    text: 'Body text.',
    hidden,
    variants: [],
  }) as unknown as LibraryRow

/** The flow world's small profile: one project, no rows — every test
 *  seeds its own library rows by hand (the §5.7 posture; the
 *  create-dialog spec's twin). */
const FLOW_PROFILE: FixtureProfile = {
  seed: 31,
  projects: 1,
  instructions: 0,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

const TS = '2026-11-20T09:00:00.000Z'

/** One hand-built mock heading row (the HeadingDialog.spec twin). */
function flowHeadingRow(id: string, position: number, level: 2 | 3, title: string): MockLibraryRow {
  return {
    kind: 'heading',
    id,
    position,
    headingLevel: level,
    title,
    state: 'active',
    createdAt: TS,
    updatedAt: TS,
  }
}

/** The flow tests' pinia — per test (the eye describe's posture). */
let flowPinia: ReturnType<typeof createPinia>

/**
 * The heading row's harness (the EyeHarness posture): the ONE actions
 * owner created exactly like App.vue does, the row mounted inside its
 * scope — the dialogs (HeadingDialog sends through the store; the
 * delete ask sends through the actions) need it.
 */
const HeadingHarness = defineComponent({
  components: { MatrixHeadingRow },
  props: {
    heading: { type: Object, required: true },
    sectionHasItems: { type: Boolean, default: false },
    branchMinDepth: { type: Number, default: 0 },
    branchMaxDepth: { type: Number, default: 4 },
  },
  setup() {
    provide(matrixActionsKey, createMatrixActions())
    return {}
  },
  template:
    '<div><MatrixHeadingRow :heading="heading" :column-count="1" ' +
    ':section-has-items="sectionHasItems" :branch-min-depth="branchMinDepth" ' +
    ':branch-max-depth="branchMaxDepth" /></div>',
})

const mountFlowHeading = (
  heading: MatrixHeadingTree,
  sectionHasItems = false,
  branchMinDepth = 0,
  branchMaxDepth = 4,
  stubTeleport = true,
): VueWrapper => {
  const wrapper = mount(HeadingHarness, {
    props: { heading, sectionHasItems, branchMinDepth, branchMaxDepth },
    global: {
      plugins: [flowPinia, i18n],
      provide: uiProvided(),
      // T-549/D-485 (review r1 P2-2): the asks anchor at document.body;
      // these flow pins render the teleport in place, and TeleportStub
      // (not the default stub) keeps the dialog subtree mounted across
      // owner re-renders. The anchor pins mount unstubbed.
      ...(stubTeleport ? { stubs: { Teleport: TeleportStub } } : {}),
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/**
 * The grid over hand-built rows, both providers present (a served id
 * without the actions provider is the wiring error pinned below) —
 * attached, because the header "+" and the row flows open dialogs.
 * The UI-state owner can be handed in (the collapse pin creates its
 * own so a test can fold a section before the mount).
 */
const mountFlowGrid = (rows: readonly LibraryRow[], ownerUi = useMatrixUi()): VueWrapper => {
  const wrapper = mount(MatrixGrid, {
    global: {
      plugins: [flowPinia, i18n],
      provide: { [matrixUiKey]: ownerUi, [matrixActionsKey]: createMatrixActions() },
      // T-549/D-485 (review r1 P2-2): the asks anchor at document.body;
      // these flow pins render the teleport in place, and TeleportStub
      // (not the default stub) keeps the dialog subtree mounted across
      // owner re-renders. The anchor pins mount unstubbed.
      stubs: { Teleport: TeleportStub },
    },
    props: {
      projects: [project('p0')],
      rows,
      assignments: assignmentsFor(rows, [project('p0')]),
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

describe("the heading row's action buttons (T-196, LIB-030/031/037; the level pairs T-197)", () => {
  beforeEach(() => {
    // The harness plugins' pinia (the LIB-037 describe's posture):
    // without it flowPinia is undefined at the first mount — Vue
    // warned "A plugin must either be a function…" per mount and the
    // row's dialog sends would have no store (the D-336 volume's
    // tail; the render pins here never reach a send, which is why
    // the suite stayed green under the bug).
    flowPinia = createPinia()
    setActivePinia(flowPinia)
  })

  it("the nine buttons render in order — the demo's trio, the level pairs, the move pair", () => {
    const wrapper = mountFlowHeading(servedHeading('h-1', 0))
    const order = wrapper.findAll('.name-wrap .hbtn').map((button) => button.classes()[1])
    expect(order).toEqual([
      'hbtn--add',
      'hbtn--rename',
      'hbtn--delete',
      'hbtn--promote',
      'hbtn--demote',
      'hbtn--branch-promote',
      'hbtn--branch-demote',
      // The keyboard move pair (T-495/D-441) appends after the
      // re-leveling pairs — the cluster's append order.
      'hbtn--move-up',
      'hbtn--move-down',
    ])
    expect(wrapper.get('.hbtn--add svg path').attributes('d')).toBe(ADD_GLYPH_PATH)
    expect(wrapper.get('.hbtn--rename svg path').attributes('d')).toBe(EDIT_GLYPH_PATH)
    expect(wrapper.get('.hbtn--delete svg path').attributes('d')).toBe(TRASH_GLYPH_PATH)
    // The level pairs' glyphs: single chevrons for the row's own
    // level, double chevrons for the whole branch (the two-subpath
    // composition — one path element per button).
    const promotePath = wrapper.get('.hbtn--promote svg path').attributes('d')
    const demotePath = wrapper.get('.hbtn--demote svg path').attributes('d')
    expect(promotePath).not.toBe(demotePath)
    expect(wrapper.get('.hbtn--branch-promote svg path').attributes('d')).toContain(promotePath)
    expect(wrapper.get('.hbtn--branch-demote svg path').attributes('d')).toContain(demotePath)
  })

  it('the "+" names the child it adds (the demo tooltip, title AND aria-label)', () => {
    const wrapper = mountFlowHeading(servedHeading('h-1', 0, 'General'))
    const add = wrapper.get('button.hbtn--add')
    expect(add.attributes('title')).toBe('Add sub-section under General')
    expect(add.attributes('aria-label')).toBe('Add sub-section under General')
    expect(add.attributes('disabled')).toBeUndefined()
  })

  it('the "+" is disabled at level 6 with the LIB-030 explanation (depth 4 = level 6)', () => {
    const wrapper = mountFlowHeading(servedHeading('h-6', 4, 'Deep'))
    const add = wrapper.get('button.hbtn--add')
    expect(add.attributes('disabled')).toBeDefined()
    // The demo's own string, on BOTH the tooltip and the label (the
    // parity pattern — the reason reaches screen readers too).
    const reason = 'Headings go up to level 6 — a deeper sub-section cannot be added'
    expect(add.attributes('title')).toBe(reason)
    expect(add.attributes('aria-label')).toBe(reason)
    // The threshold is the level itself: depth 3 (level 5) stays open.
    const level5 = mountFlowHeading(servedHeading('h-5', 3, 'Fifth'))
    expect(level5.get('button.hbtn--add').attributes('disabled')).toBeUndefined()
  })

  it('the trash names the delete, or the LIB-037 reason on a non-empty root', () => {
    const empty = mountFlowHeading(servedHeading('h-1', 0, 'General'), false)
    const trash = empty.get('button.hbtn--delete')
    expect(trash.attributes('disabled')).toBeUndefined()
    expect(trash.attributes('title')).toBe('Delete section General')
    expect(trash.attributes('aria-label')).toBe('Delete section General')

    const blocked = mountFlowHeading(servedHeading('h-1', 0, 'General'), true)
    const blockedTrash = blocked.get('button.hbtn--delete')
    expect(blockedTrash.attributes('disabled')).toBeDefined()
    const reason =
      'A top-level section with content cannot be deleted — there is no previous section to move the items to'
    expect(blockedTrash.attributes('title')).toBe(reason)
    expect(blockedTrash.attributes('aria-label')).toBe(reason)
  })

  it('a nested heading with items keeps its trash enabled (LIB-037 roots only)', () => {
    // The membership fact alone does not disable: the row combines it
    // with its own level (a level-3 heading is never LIB-037-blocked).
    const wrapper = mountFlowHeading(servedHeading('h-n', 1, 'Nested'), true)
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeUndefined()
  })

  it('the seed world (no served id) renders the buttons and the disable states, inertly', async () => {
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const addSpy = vi.spyOn(ipc.commands, 'headingCreate')
    const updateSpy = vi.spyOn(ipc.commands, 'headingUpdate')
    // The disable STATE renders id-independently (the enabled world:
    // an empty section) — pinned on the first mount.
    const wrapper = mountFlowHeading({ ...servedHeading('unused', 0), id: undefined }, true)
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeDefined()
    // The delete arm's id-guard needs an ENABLED trash (the round-1
    // P3-2: with the section holding items the disabled attribute is
    // the barrier and the guard is unexercised) — a fresh mount over
    // the empty section. The level arms ride a level-3 heading with
    // permissive branch bounds (levels 3–5): all four enabled.
    const enabled = mountFlowHeading({ ...servedHeading('unused', 1), id: undefined }, false, 1, 3)

    await enabled.get('button.hbtn--add').trigger('click')
    await nextTick()
    await enabled.get('button.hbtn--rename').trigger('click')
    await nextTick()
    await enabled.get('button.hbtn--delete').trigger('click')
    await nextTick()
    for (const arm of ['promote', 'demote', 'branch-promote', 'branch-demote']) {
      await enabled.get(`button.hbtn--${arm}`).trigger('click')
      await nextTick()
    }

    // The buttons render, the clicks write nothing and open nothing
    // (the unfed-seam posture, D-334's eye twin).
    expect(spy).not.toHaveBeenCalled()
    expect(addSpy).not.toHaveBeenCalled()
    expect(updateSpy).not.toHaveBeenCalled()
    expect(enabled.find('dialog').exists()).toBe(false)
    expect(enabled.find('h2').exists()).toBe(false)
    expect(wrapper.find('dialog').exists()).toBe(false)
  })
})

describe('the LIB-037 disable follows section membership (the grid walk, D-341 reading 2)', () => {
  /** A heading row of the seed model (the grid renders these through
   *  the structural shapes — depth 0|1). */
  const seedHeading = (name: string, depth: 0 | 1): LibraryRow => ({
    kind: 'heading',
    name,
    depth,
  })

  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
  })

  /** A file-start instruction row (ALG-021: before the first heading
   *  it opens the file, no heading — depth 0, OUTSIDE every section:
   *  the walk credits a row to a section only when the section's
   *  depth is strictly shallower). It renders the grid's rows (the
   *  landed UI-012 law: a library without instructions shows the
   *  empty state, no rows) without polluting the membership facts
   *  under test. */
  const fileStart = namedInstruction('FileStart', 0)

  it('an empty root is deletable; a root holding an instruction is not', () => {
    const root = seedHeading('General', 0)
    const empty = mountFlowGrid([fileStart, root])
    expect(empty.get('button.hbtn--delete').attributes('disabled')).toBeUndefined()

    const holding = mountFlowGrid([fileStart, root, namedInstruction('Alpha', 1)])
    expect(holding.get('button.hbtn--delete').attributes('disabled')).toBeDefined()
  })

  it('a root whose only item is HIDDEN still blocks — the walk reads the full list, not the window', () => {
    // The D-14 hidden gate is OFF (the default): the grid conceals the
    // hidden instruction, yet the root's trash stays disabled — the
    // membership walk never consults a visibility filter (the spec's
    // "hidden rows included"; the prototype's own counting).
    const wrapper = mountFlowGrid([
      fileStart,
      seedHeading('General', 0),
      namedInstruction('Secret', 1, true),
    ])
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeDefined()
  })

  it('a root whose only item is a bare nested heading still blocks (any row counts)', () => {
    const wrapper = mountFlowGrid([fileStart, seedHeading('General', 0), seedHeading('Nested', 1)])
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeDefined()
  })

  it('nested sections stay deletable whether or not they hold items', () => {
    // H2 A / I a1 / H3 B / H2 C: A holds a1 and B (blocked); B holds
    // nothing (nested, empty — deletable); C is an empty root
    // (deletable). The expected set derives from the LIST GEOMETRY,
    // not from the rows the walk collects. The file-start row opens
    // the list so the grid renders rows at all (the UI-012 law).
    const a = seedHeading('A', 0)
    const b = seedHeading('B', 1)
    const c = seedHeading('C', 0)
    const rows = [fileStart, a, namedInstruction('a1', 1), b, c]
    const wrapper = mountFlowGrid(rows)
    const trashes = wrapper.findAll('button.hbtn--delete')
    expect(trashes).toHaveLength(3)
    expect(trashes[0]!.attributes('disabled')).toBeDefined()
    expect(trashes[1]!.attributes('disabled')).toBeUndefined()
    expect(trashes[2]!.attributes('disabled')).toBeUndefined()
  })

  it('the disable state flips with membership — create fills the section, delete empties it (the AC)', async () => {
    const root = seedHeading('General', 0)
    const wrapper = mountFlowGrid([fileStart, root])
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeUndefined()

    // The mutation replaces the list (create — the same replacement a
    // drag or a section add performs): the fresh empty root flips to
    // disabled the moment an instruction stands in it. The cell
    // matrix travels with it (a missing row cell is a crash — the
    // grid's contract).
    await wrapper.setProps({
      rows: [fileStart, root, namedInstruction('Alpha', 1)],
      assignments: assignmentsFor([fileStart, root, namedInstruction('Alpha', 1)], [project('p0')]),
    })
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeDefined()

    // The list replacement back (delete / drag away) re-enables.
    await wrapper.setProps({
      rows: [fileStart, root],
      assignments: assignmentsFor([fileStart, root], [project('p0')]),
    })
    expect(wrapper.get('button.hbtn--delete').attributes('disabled')).toBeUndefined()
  })

  it('a stale click on the disabled trash never opens the confirm dialog (the AC)', async () => {
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const wrapper = mountFlowGrid([
      fileStart,
      seedHeading('General', 0),
      namedInstruction('Alpha', 1),
    ])
    const trash = wrapper.get('button.hbtn--delete')
    expect(trash.attributes('disabled')).toBeDefined()

    // The click on the DISABLED element must not open the ask. The
    // testable mechanism is the attribute plus the platform: the
    // user's seat cannot click a disabled control (the UA activation
    // path is blocked), and happy-dom swallows both trigger() and a
    // forced dispatchEvent on the disabled element, so this pin
    // drives the user's seat honestly. The D-341 battery's probe
    // (the guard mutant surviving BOTH dispatch forms) is the
    // recorded proof that no JS re-check is even reachable here.
    await trash.trigger('click')
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.find('h2').exists()).toBe(false)

    // The stronger arm (the round-1 P3-3): the same click over a
    // SERVED row — the id present, the section holding items — where
    // the disabled attribute is the ONLY thing between the click and
    // a live handler (the grid fixture above used id-less seed rows,
    // whose inertia would mask a dropped disable). No store read:
    // the disabled state forbids the ask, so no send can be loaded
    // or fired — the pin needs only the actions provider.
    const served = mountFlowHeading(servedHeading('h-root', 0), true)
    const servedTrash = served.get('button.hbtn--delete')
    expect(servedTrash.attributes('disabled')).toBeDefined()
    await servedTrash.trigger('click')
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(served.find('dialog').exists()).toBe(false)
    expect(served.find('h2').exists()).toBe(false)
  })
})

describe("the row's delete flow asks, then sends (T-196, UI-010, over the REAL mock)", () => {
  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
    resetMockState(FLOW_PROFILE)
  })

  it('the ask carries the UI-010 copy and sends nothing yet', async () => {
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const wrapper = mountFlowHeading(servedHeading('h-root', 0))

    await wrapper.get('button.hbtn--delete').trigger('click')
    await nextTick()

    // The window stands (the row-owned dialog, mounted v-if): the
    // title and the exact UI-010 line, read through the message's
    // parity name span (the textContent carries the pair twice —
    // D-492/T-571).
    expect(wrapper.find('h2').text()).toBe('Delete section')
    expect(wrapper.get('.modal-text .visually-hidden').text()).toBe(
      "The section's instructions stay in place and become part of the previous section.",
    )
    // UI-010's arms: Delete (the danger tone) and Cancel.
    expect(wrapper.get('button[value="delete"]').text()).toBe('Delete')
    expect(wrapper.get('button[value="cancel"]').text()).toBe('Cancel')
    // The ask is not the send.
    expect(spy).not.toHaveBeenCalled()
  })

  it('the delete ask anchors at the document root (T-549/D-485): body holds the dialog, the row fragment does not', async () => {
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const store = useLibraryStore()
    await store.load()
    const wrapper = mountFlowHeading(servedHeading('h-root', 0), false, 0, 4, false)

    await wrapper.get('button.hbtn--delete').trigger('click')
    await nextTick()

    const dialog = document.querySelector('body > dialog[open]')
    expect(dialog).not.toBeNull()
    expect(wrapper.element.contains(dialog)).toBe(false)
    expect(dialog!.querySelector('h2')?.textContent).toBe('Delete section')
  })

  it('the confirmed ask sends heading_delete with EXACTLY the ask-time id — the reload lands', async () => {
    const id = 'h-root'
    mockState().library = [flowHeadingRow(id, 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const wrapper = mountFlowHeading(servedHeading(id, 0))

    await wrapper.get('button.hbtn--delete').trigger('click')
    await nextTick()
    // The confirm-what-you-saw law: the prop's identity changes while
    // the ask stands (a fold re-render mid-ask), the confirmed send
    // still carries the id the trash named.
    await wrapper.setProps({ heading: servedHeading('h-swap', 0) })
    ;(wrapper.get('button[value="delete"]').element as HTMLButtonElement).click()
    await settleEye(() => store.byId.get(id) === undefined)

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([id])
    // The gated reload re-trued the tree: the heading is gone.
    expect(store.rows).toHaveLength(0)
    // The window closed behind the send.
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the cancel sends nothing — the row stands', async () => {
    const id = 'h-root'
    mockState().library = [flowHeadingRow(id, 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const wrapper = mountFlowHeading(servedHeading(id, 0))

    await wrapper.get('button.hbtn--delete').trigger('click')
    await nextTick()
    ;(wrapper.get('button[value="cancel"]').element as HTMLButtonElement).click()
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(store.byId.get(id)).toBeDefined()
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the Escape close sends nothing either (the canonical close arm)', async () => {
    const id = 'h-root'
    mockState().library = [flowHeadingRow(id, 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingDelete')
    const wrapper = mountFlowHeading(servedHeading(id, 0))

    await wrapper.get('button.hbtn--delete').trigger('click')
    await nextTick()
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(store.byId.get(id)).toBeDefined()
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('a carried id without the actions provider is a mount-time wiring error (the T-173 loudness)', () => {
    // The row injects the UI owner first (the caret), so the bare
    // mount carries it; the ACTIONS provider is the one absent — the
    // mount throws at setup (the D-334 loudness shape).
    expect(() =>
      mount(MatrixHeadingRow, {
        props: {
          heading: servedHeading('some-served-id', 0),
          columnCount: 1,
          sectionHasItems: false,
          branchMinDepth: 0,
          branchMaxDepth: 4,
        },
        global: {
          plugins: [i18n],
          provide: uiProvided(),
          config: { warnHandler: bareWiringWarnHandler },
        },
      }),
    ).toThrow(/matrix actions provider/)
  })
})

describe("the row's add-child and rename flows (T-196, over the REAL mock)", () => {
  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
    resetMockState(FLOW_PROFILE)
  })

  it('the "+" opens the dialog over the child payload — the save sends (name, level + 1, parentId)', async () => {
    const id = 'h-nested'
    mockState().library = [
      flowHeadingRow('h-root', 1, 2, 'General'),
      flowHeadingRow(id, 2, 3, 'Nested'),
    ]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const wrapper = mountFlowHeading(servedHeading(id, 1, 'Nested'))

    await wrapper.get('button.hbtn--add').trigger('click')
    await nextTick()
    // The demo's parent-context title; the field starts empty.
    expect(wrapper.find('h2').text()).toBe('Add sub-section under Nested')
    await wrapper.get('input[type="text"]').setValue('Deep')
    ;(wrapper.get('button.btn-primary').element as HTMLButtonElement).click()
    await settleEye(() => store.rows.some((row) => row.kind === 'heading' && row.title === 'Deep'))

    // The child's level is this row's level + 1 (level 3 → 4); the
    // parent id is this row's id.
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['Deep', 4, id])
    // The reload re-trued the tree: the created heading sits at the
    // parent branch's end (the table end here — the last heading).
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'heading:Nested',
      'heading:Deep',
    ])
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the pencil opens the dialog prefilled — the save sends the rename with exactly the id', async () => {
    const id = 'h-root'
    mockState().library = [flowHeadingRow(id, 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountFlowHeading(servedHeading(id, 0, 'General'))

    await wrapper.get('button.hbtn--rename').trigger('click')
    await nextTick()
    // The rename title; the field prefilled with the row's name.
    expect(wrapper.find('h2').text()).toBe('Rename section')
    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe('General')
    await wrapper.get('input[type="text"]').setValue('Renamed')
    ;(wrapper.get('button.btn-primary').element as HTMLButtonElement).click()
    await settleEye(() => {
      const row = store.byId.get(id)
      return row !== undefined && row.kind === 'heading' && row.title === 'Renamed'
    })

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([id, { mode: 'rename', value: 'Renamed' }])
    // The fold landed AT POSITION (the store's own action — the
    // window's battery pins the fold's shape in store.spec).
    expect(store.rows.map((row) => row.title)).toEqual(['Renamed'])
    expect(wrapper.find('h2').exists()).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// The manual re-leveling commands (T-197, LIB-032/ALG-062). The
// card's AC — a component test of the boundary blocking: the
// disables are computed from the row/branch facts BEFORE the send
// ("Change level" against the row's own 2–6 bounds, "Shift branch
// level ±1" against the BRANCH's — a branch holding a level-2
// heading cannot shift shallower and one holding a level-6 cannot
// shift deeper, whatever the row's own level). The oracle is the
// spec's range, never the implementation's constants; the sends ride
// heading_update's operations over the REAL mock; the backend's
// E_VALIDATION is the defensive backstop, met here only stale.
// ---------------------------------------------------------------------------

describe("the level commands' boundary blocking (T-197, LIB-032/ALG-062)", () => {
  beforeEach(() => {
    // The harness plugins' pinia (the first describe's posture): an
    // isolated run (-t, a .only, a future shuffle) starts HERE —
    // without the assignment flowPinia is undefined and the mount
    // warns "A plugin must either be a function…" (round-1 review
    // P2-1: the hole the first fix left in a second describe).
    flowPinia = createPinia()
    setActivePinia(flowPinia)
  })

  it('the "Change level" pair blocks on the row\'s own 2–6 bounds', () => {
    // Level 2 (depth 0): the up arm cannot go shallower — disabled
    // with the LIB-032 reason on BOTH the tooltip and the label;
    // the down arm stands. Level 6 (depth 4): the mirror. Level 3:
    // both stand (the interior point, pinned so the disable is the
    // boundary and not the arm's mere existence).
    const top = mountFlowHeading(servedHeading('h-top', 0, 'Top'))
    const topPromote = top.get('button.hbtn--promote')
    expect(topPromote.attributes('disabled')).toBeDefined()
    const topReason = 'Level 2 is the top of the range — Top cannot move up'
    expect(topPromote.attributes('title')).toBe(topReason)
    expect(topPromote.attributes('aria-label')).toBe(topReason)
    expect(top.get('button.hbtn--demote').attributes('disabled')).toBeUndefined()

    const deep = mountFlowHeading(servedHeading('h-deep', 4, 'Deep'))
    const deepDemote = deep.get('button.hbtn--demote')
    expect(deepDemote.attributes('disabled')).toBeDefined()
    const deepReason = 'Level 6 is the deepest — Deep cannot move down'
    expect(deepDemote.attributes('title')).toBe(deepReason)
    expect(deepDemote.attributes('aria-label')).toBe(deepReason)
    expect(deep.get('button.hbtn--promote').attributes('disabled')).toBeUndefined()

    const mid = mountFlowHeading(servedHeading('h-mid', 1, 'Mid'))
    expect(mid.get('button.hbtn--promote').attributes('disabled')).toBeUndefined()
    expect(mid.get('button.hbtn--demote').attributes('disabled')).toBeUndefined()
    // The enabled tooltip names the command with the exact from → to
    // levels (the parity pattern: title AND aria-label).
    const up = 'Change level — move Mid up one level (3 → 2)'
    expect(mid.get('button.hbtn--promote').attributes('title')).toBe(up)
    expect(mid.get('button.hbtn--promote').attributes('aria-label')).toBe(up)
    const down = 'Change level — move Mid down one level (3 → 4)'
    expect(mid.get('button.hbtn--demote').attributes('title')).toBe(down)
    expect(mid.get('button.hbtn--demote').attributes('aria-label')).toBe(down)
  })

  it('the "Shift branch level ±1" pair blocks within reachable trees only', () => {
    // ALG-060 keeps every branch member strictly deeper than its
    // root, so the branch floor IS the root's own level — the
    // reachable blocking cases are: a level-2 root (its floor sits
    // at 2; the ceiling may join through a deep descendant), and a
    // deeper root holding a level-6 descendant (the ceiling alone).
    // A level-3 branch with a level-2 "member" is unreachable — the
    // same-or-shallower heading would have closed the branch — and
    // is deliberately NOT mounted (a pin on an unreachable prop
    // combination proves nothing, the round-1 P2-1).
    const root = mountFlowHeading(servedHeading('h-root', 0, 'Root'), false, 0, 4)
    expect(root.get('button.hbtn--promote').attributes('disabled')).toBeDefined()
    // The floor coincidence, pinned on the reachable form: the
    // branch-promote arm blocks exactly where promote does.
    const shallowPromote = root.get('button.hbtn--branch-promote')
    expect(shallowPromote.attributes('disabled')).toBeDefined()
    const shallowReason = 'A heading of this branch sits at level 2 — the branch cannot move up'
    expect(shallowPromote.attributes('title')).toBe(shallowReason)
    expect(shallowPromote.attributes('aria-label')).toBe(shallowReason)
    // The ceiling through the descendant: the level-6 member blocks
    // the deeper shift while the root itself (level 2) could move.
    expect(root.get('button.hbtn--branch-demote').attributes('disabled')).toBeDefined()
    expect(root.get('button.hbtn--demote').attributes('disabled')).toBeUndefined()

    // A level-3 root holding a level-6 descendant (bounds depths
    // 1–4): both of its own arms stand, the deeper shift refuses
    // (the descendant would leave 6), the shallower stands
    // (3 − 1 = 2 stays legal).
    const mid = mountFlowHeading(servedHeading('h-root', 1, 'Root'), false, 1, 4)
    expect(mid.get('button.hbtn--promote').attributes('disabled')).toBeUndefined()
    expect(mid.get('button.hbtn--demote').attributes('disabled')).toBeUndefined()
    expect(mid.get('button.hbtn--branch-promote').attributes('disabled')).toBeUndefined()
    const midDemote = mid.get('button.hbtn--branch-demote')
    expect(midDemote.attributes('disabled')).toBeDefined()
    const midReason = 'A heading of this branch sits at level 6 — the branch cannot move down'
    expect(midDemote.attributes('title')).toBe(midReason)
    expect(midDemote.attributes('aria-label')).toBe(midReason)

    // The interior branch (levels 3–5): both shifts stand.
    const interior = mountFlowHeading(servedHeading('h-root', 1, 'Root'), false, 1, 3)
    expect(interior.get('button.hbtn--branch-promote').attributes('disabled')).toBeUndefined()
    expect(interior.get('button.hbtn--branch-demote').attributes('disabled')).toBeUndefined()
    const shift = "Shift branch level −1 — move Root's whole branch up one level"
    expect(interior.get('button.hbtn--branch-promote').attributes('title')).toBe(shift)
    expect(interior.get('button.hbtn--branch-promote').attributes('aria-label')).toBe(shift)
  })

  it('a click on a blocked arm never sends — the attribute is the guard over a served row', async () => {
    // The disable states computed above are the first line; this pin
    // drives the user's seat over a SERVED row (an id present — the
    // seed world's inertia could mask a dropped disable, the D-341
    // P3-3 posture): a level-2 root with a level-6 descendant has
    // three blocked arms (promote, branch-promote, branch-demote);
    // none sends.
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountFlowHeading(servedHeading('h-root', 0), false, 0, 4)
    for (const arm of ['promote', 'branch-promote', 'branch-demote']) {
      const button = wrapper.get(`button.hbtn--${arm}`)
      expect(button.attributes('disabled')).toBeDefined()
      await button.trigger('click')
    }
    await nextTick()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('the grid derives the branch bounds (T-197, the walk over the full list)', () => {
  /** The seed row shapes carry depth 0|1 typed; the cast documents
   *  the type as the ceiling, not the pipeline (the deep-tree leg's
   *  own posture) — the walk and the disables must read the deeper
   *  served rows as they are. */
  const gridHeading = (name: string, depth: number): LibraryRow =>
    ({ kind: 'heading', name, depth }) as unknown as LibraryRow
  /** The file-start instruction row (the UI-012 law: the grid shows
   *  rows only over a list holding an instruction). */
  const fileStart = { ...namedInstruction('FileStart', 0) }

  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
  })

  /** The four arm states of one heading row, by index. */
  const armStates = (wrapper: VueWrapper, index: number): string[] => {
    const rows = wrapper.findAll('.grid-body [role="row"]')
    const row = rows[index]!
    return (['promote', 'demote', 'branch-promote', 'branch-demote'] as const).map((arm) =>
      row.get(`button.hbtn--${arm}`).attributes('disabled') !== undefined
        ? `${arm}:blocked`
        : `${arm}:open`,
    )
  }

  it('a heading inside a level-2-rooted branch cannot shift the branch shallower', () => {
    // A(2) holds B(4); C(2) closes A; D(6) sits inside C's branch.
    // A's branch bounds: levels 2–4 → shallower shift blocked,
    // deeper open — and the CLOSING SIBLING must end the range
    // exactly there: D's level 6 (C's child) must NOT bleed into
    // A's bounds, or A's deeper shift would wrongly block. B's
    // branch is B alone (4–4) → both open; C's branch is C + D
    // (2–6) → both blocked; D's is itself (6) → shallower open,
    // deeper blocked. The expected states derive from the LIST
    // GEOMETRY and the spec range, not from the walk's output.
    const wrapper = mountFlowGrid([
      fileStart,
      gridHeading('A', 0),
      gridHeading('B', 2),
      gridHeading('C', 0),
      gridHeading('D', 4),
    ])
    expect(armStates(wrapper, 1)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:open',
    ])
    expect(armStates(wrapper, 2)).toEqual([
      'promote:open',
      'demote:open',
      'branch-promote:open',
      'branch-demote:open',
    ])
    expect(armStates(wrapper, 3)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:blocked',
    ])
    expect(armStates(wrapper, 4)).toEqual([
      'promote:open',
      'demote:blocked',
      'branch-promote:open',
      'branch-demote:blocked',
    ])
  })

  it('a branch holding a level-6 heading cannot shift deeper — either arm can block alone', () => {
    // P(2) holds Q(6); R(2) closes P. P's own level blocks only the
    // shallower arm (2 → 3 stays legal); its BRANCH bounds (2–6)
    // block BOTH shifts — the floor and the ceiling at once. Q's
    // own branch (6) → shallower open, deeper blocked; R's (2) →
    // shallower blocked, deeper open.
    const wrapper = mountFlowGrid([
      fileStart,
      gridHeading('P', 0),
      gridHeading('Q', 4),
      gridHeading('R', 0),
    ])
    expect(armStates(wrapper, 1)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:blocked',
    ])
    expect(armStates(wrapper, 2)).toEqual([
      'promote:open',
      'demote:blocked',
      'branch-promote:open',
      'branch-demote:blocked',
    ])
    expect(armStates(wrapper, 3)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:open',
    ])
  })

  it('the bounds credit through GRANDCHILDREN — a level-6 leaf blocks its two-deep root', () => {
    // A(2) holds B(3) holds C(6): A's ceiling arrives from a member
    // two levels down — the credit must reach every open branch, not
    // only the innermost one (the round-1 P2-3's top-only mutant
    // leaves A's max at B's depth and wrongly opens A's deeper
    // shift).
    const wrapper = mountFlowGrid([
      fileStart,
      gridHeading('A', 0),
      gridHeading('B', 1),
      gridHeading('C', 4),
    ])
    expect(armStates(wrapper, 1)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:blocked',
    ])
    expect(armStates(wrapper, 2)).toEqual([
      'promote:open',
      'demote:open',
      'branch-promote:open',
      'branch-demote:blocked',
    ])
    expect(armStates(wrapper, 3)).toEqual([
      'promote:open',
      'demote:blocked',
      'branch-promote:open',
      'branch-demote:blocked',
    ])
  })

  it('the bounds read heading rows alone — an instruction never poses as a level', () => {
    // A(2) holds B(5), which holds an INSTRUCTION at depth 4: the
    // instruction carries no level, so A's bounds stay 2–3 and the
    // deeper shift stays open (the round-1 P2-3's skip mutant would
    // credit the depth-4 row as if it were a heading and wrongly
    // block A).
    const wrapper = mountFlowGrid([
      fileStart,
      gridHeading('A', 0),
      gridHeading('B', 3),
      namedInstruction('Deep', 4),
      gridHeading('C', 0),
    ])
    expect(armStates(wrapper, 1)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:open',
    ])
    expect(armStates(wrapper, 2)).toEqual([
      'promote:open',
      'demote:open',
      'branch-promote:open',
      'branch-demote:open',
    ])
    expect(armStates(wrapper, 4)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:open',
    ])
  })

  it('the bounds come from the FULL list — a collapsed level-6 leaf still blocks its root', () => {
    // The round-1 P2-2: the walk reads `props.rows`, never the
    // search/collapse window. Folding A hides B and C from the
    // WINDOW (B's row vanishes; only A's own row renders) while the
    // bounds must still see C's level 6 — a window-sourced mutant
    // would answer A's bounds as its bare level and wrongly open
    // the deeper shift.
    const ownerUi = useMatrixUi()
    ownerUi.collapsedSectionIds.value = new Set(['A'])
    const wrapper = mountFlowGrid(
      [fileStart, gridHeading('A', 0), gridHeading('B', 1), gridHeading('C', 4)],
      ownerUi,
    )
    // The collapse took effect in the window: only the file-start
    // instruction and A's own row render.
    const rows = wrapper.findAll('.grid-body [role="row"]')
    expect(rows).toHaveLength(2)
    expect(armStates(wrapper, 1)).toEqual([
      'promote:blocked',
      'demote:open',
      'branch-promote:blocked',
      'branch-demote:blocked',
    ])
  })
})

describe("the level commands' sends (T-197, over the REAL mock)", () => {
  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
    resetMockState(FLOW_PROFILE)
  })

  /** The world behind the props: the row mounts with the bounds the
   *  list geometry serves — A(3) at depth 1 holding B(4) at depth 2,
   *  so A's branch bounds are levels 3–5 and every arm is enabled.
   *  The hand builder (the store spec's twin) — the mock row union
   *  takes the wider levels no other flow needs. */
  function levelRow(
    id: string,
    position: number,
    level: 2 | 3 | 4 | 5 | 6,
    title: string,
  ): MockLibraryRow {
    return {
      kind: 'heading',
      id,
      position,
      headingLevel: level,
      title,
      state: 'active',
      createdAt: TS,
      updatedAt: TS,
    }
  }

  async function mountedWorld(): Promise<{ store: ReturnType<typeof useLibraryStore> }> {
    mockState().library = [levelRow('h-a', 1, 3, 'General'), levelRow('h-b', 2, 4, 'Nested')]
    const store = useLibraryStore()
    await store.load()
    return { store }
  }

  const mountA = (bounds: readonly [number, number] = [1, 2]): VueWrapper =>
    mountFlowHeading(servedHeading('h-a', 1, 'General'), false, bounds[0], bounds[1])

  it('promote sends change_level with level − 1 and the reload re-trues the row', async () => {
    const { store } = await mountedWorld()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountA()

    await wrapper.get('button.hbtn--promote').trigger('click')
    await settleEye(() => {
      const row = store.byId.get('h-a')
      return row !== undefined && row.kind === 'heading' && row.level === 2
    })

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['h-a', { mode: 'change_level', value: 2 }])
    // The neighbor kept its level (the record's scope is one heading;
    // the reload re-served it unchanged).
    const root = store.byId.get('h-a')
    expect(root?.kind === 'heading' && root.level).toBe(2)
    const nested = store.byId.get('h-b')
    expect(nested?.kind === 'heading' && nested.level).toBe(4)
  })

  it('demote sends change_level with level + 1', async () => {
    const { store } = await mountedWorld()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountA()

    await wrapper.get('button.hbtn--demote').trigger('click')
    await settleEye(() => {
      const row = store.byId.get('h-a')
      return row !== undefined && row.kind === 'heading' && row.level === 4
    })

    expect(spy.mock.calls[0]).toEqual(['h-a', { mode: 'change_level', value: 4 }])
  })

  it('branch-demote sends shift_branch +1 and the WHOLE branch lands shifted', async () => {
    const { store } = await mountedWorld()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountA()

    await wrapper.get('button.hbtn--branch-demote').trigger('click')
    await settleEye(() => {
      const nested = store.byId.get('h-b')
      return nested !== undefined && nested.kind === 'heading' && nested.level === 5
    })

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['h-a', { mode: 'shift_branch', value: 1 }])
    // ALG-062's whole-branch shape: the root AND the nested heading
    // moved one level; the sibling-less world holds nothing else.
    const root = store.byId.get('h-a')
    expect(root?.kind === 'heading' && root.level).toBe(4)
    const nested = store.byId.get('h-b')
    expect(nested?.kind === 'heading' && nested.level).toBe(5)
  })

  it('branch-promote sends shift_branch −1 — the branch shifts shallower together', async () => {
    const { store } = await mountedWorld()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const wrapper = mountA()

    await wrapper.get('button.hbtn--branch-promote').trigger('click')
    await settleEye(() => {
      const root = store.byId.get('h-a')
      return root !== undefined && root.kind === 'heading' && root.level === 2
    })

    expect(spy.mock.calls[0]).toEqual(['h-a', { mode: 'shift_branch', value: -1 }])
    const nested = store.byId.get('h-b')
    expect(nested?.kind === 'heading' && nested.level).toBe(3)
  })

  it('a wire refusal (the stale-data backstop) never rejects and touches the tree', async () => {
    const { store } = await mountedWorld()
    const before = JSON.stringify(store.rows)
    // The disable computeds keep every live arm inside the 2–6
    // range; a refusal reaches the send only through stale data —
    // simulated here by a wire that refuses (the mock's own
    // E_VALIDATION shape), the defensive surface the spec keeps.
    vi.spyOn(ipc.commands, 'headingUpdate').mockRejectedValue(
      mockAppError('E_VALIDATION', 'errors.validation', {
        field: 'level',
        reason: 'heading levels must stay within 2 to 6',
        level: '4',
        index: '0',
      }),
    )
    const wrapper = mountA()

    await wrapper.get('button.hbtn--demote').trigger('click')
    await nextTick()

    // The quiet posture (D-314 P2-5): the send resolved without an
    // unhandled rejection and the tree stands as it was — the next
    // read re-trues it.
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(wrapper.find('dialog').exists()).toBe(false)
  })
})

describe("the header '+' adds a root section (T-196, MAIN-015, over the REAL mock)", () => {
  beforeEach(() => {
    flowPinia = createPinia()
    setActivePinia(flowPinia)
    resetMockState(FLOW_PROFILE)
  })

  it('the click opens the dialog and the save sends heading_create(name, 2, null) — the row lands at the table end', async () => {
    mockState().library = [flowHeadingRow('h-1', 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const wrapper = mountFlowGrid([seedHeadingRow('General', 0)])

    await wrapper.get('#instruction-header button.hbtn--add').trigger('click')
    await nextTick()
    // The root arm's title (no parent context).
    expect(wrapper.find('h2').text()).toBe('Add section')
    await wrapper.get('input[type="text"]').setValue('Ops')
    ;(wrapper.get('button.btn-primary').element as HTMLButtonElement).click()
    await settleEye(() => store.rows.some((row) => row.kind === 'heading' && row.title === 'Ops'))

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['Ops', 2, null])
    // The root lands at the TABLE END (the mock's own placement).
    expect(store.rows.map((row) => row.title)).toEqual(['General', 'Ops'])
    expect(wrapper.find('h2').exists()).toBe(false)
  })
})

/** A seed-model heading row for the grid fixtures (the grid renders
 *  these through the structural shapes). */
function seedHeadingRow(name: string, depth: 0 | 1): LibraryRow {
  return { kind: 'heading', name, depth }
}

// ---------------------------------------------------------------------------
// The name tooltip (T-187, MAIN-006/008/009): the request arm's own
// battery — the 400 ms delay (the literal, pinned at the boundary:
// nothing at 399 ms, the box at the 400th), the mouse and the
// keyboard triggers (hover on the name span; a non-button focus
// entering the name cell — the cell-root arm, kept as the rule's
// seat and exercised here synthetically: nothing in the served row
// can produce a non-button focusin today, D-467; the row's action
// cluster is EXCLUDED: a command button's focus arms nothing, its
// own pin below), the hides (mouse leave, focus leave,
// Escape, and one scroll integration through the ONE floating-layer
// owner — whose scroll/resize POLICIES the floating-owner.spec pins
// at the owner level), the empty instruction's no-tooltip arm
// (MAIN-009 — the dashed mark, the dimmed name and the sr text are
// the T-364 pins above), the pencil opening the editor (the
// row.openEditor send; the seed rows' pencil stays inert — the D-334
// unfed-seam posture), and the served row reading the MAIN variant
// through `variant_get` (the T-355 posture; the answer's content
// renders). Over the REAL mock IPC where a read runs.
// ---------------------------------------------------------------------------

/** A small world: two variants per instruction (the main plus one
 *  alternative) — the fetch test stages its own content. */
const TOOLTIP_PROFILE: FixtureProfile = {
  seed: 35,
  projects: 2,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 2,
  exclusions: 0,
}

/** The staged world's fact: the first instruction's active main id. */
function tooltipMainVariantId(): string {
  const row = mockState().library.find((item) => item.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('the tooltip world has no instruction row')
  }
  const main = row.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (main === undefined) throw new Error('the tooltip world has no active main')
  return main.id
}

/** Stage the main variant's stored content (the in-memory mock state
 *  mutates directly, the REAL commands run over it). */
function stageTooltipContent(id: string, content: string): void {
  const state = mockState()
  for (const item of state.library) {
    if (item.kind !== 'instruction') continue
    const variant = item.variants.find((candidate) => candidate.id === id)
    if (variant !== undefined) {
      variant.content = content
      return
    }
  }
  throw new Error(`staging missed the variant ${id}`)
}

describe('the row name tooltip: the delay and the triggers (T-187, MAIN-006/008)', () => {
  beforeEach(() => {
    resetMockState(TOOLTIP_PROFILE)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hover arms a request: nothing at 399 ms, the box with the row text at the 400th', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(399)
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
    const box = wrapper.get('.text-tooltip')
    expect(box.attributes('role')).toBe('tooltip')
    expect(box.text()).toBe("Always answer in the user's language.")
  })

  it('a re-request reschedules — one timer per row (the demo clears before setting)', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(250)
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(250)
    // 250 + 250 = 500 since the FIRST hover, but only 250 since the
    // second — the box must not be there yet.
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(150)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(true)
  })

  it('the mouse leaving the name span cancels a pending request', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await wrapper.find('.name').trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(400)
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('the mouse leaving the name span hides the open box (MAIN-006\u2019s literal)', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(true)
    await wrapper.find('.name').trigger('mouseleave')
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('keyboard focus entering the name cell opens it; focus leaving hides (MAIN-006\u2019s literal)', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.c-name').trigger('focusin')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(true)
    await wrapper.find('.c-name').trigger('focusout')
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('focus landing on a command button arms nothing — the action cluster exception (MAIN-006, D-467)', async () => {
    // The reading (D-467): the name cell's focusin never arms the
    // tooltip when its target is one of the row's command buttons —
    // the edit pencil, the hide/restore eye, the Move up / Move down
    // pair — whether the focus is a first Tab entry or the move
    // settle's own return. Each button gets the bubbling focusin a
    // real focus entry dispatches (the settle's `.focus()` shape);
    // a mutant without the target filter arms the box on the FIRST
    // button and this pin reddens. The move directions are enabled
    // so the buttons are the real Tab stops (a bare mount's honest
    // default is disabled — the no-plan world). The owner closes
    // first: the null assertion must read THIS row's silence, not a
    // previous test's surviving layer (the D-294 trade-off 6
    // posture).
    useFloatingLayer().close()
    const wrapper = mountInstruction(instructionAt(0), 3, undefined, {
      moveUpDisabled: false,
      moveDownDisabled: false,
    })
    for (const selector of ['.edit-btn', '.hide-btn', '.move-btn--up', '.move-btn--down']) {
      await wrapper.find(selector).trigger('focusin')
    }
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    expect(useFloatingLayer().state.value).toBeNull()
  })

  it('Escape cancels a pending request — no box ever appears', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.advanceTimersByTimeAsync(400)
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('Escape hides the open box (MAIN-006\u2019s literal)', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('a scroll reaches the ONE owner and closes the open box (the integration leg — the close POLICY itself is pinned at the owner level, whose zero-rect caveat this bare row shares)', async () => {
    const wrapper = mountInstruction(instructionAt(0))
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(true)
    document.body.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('the empty instruction never requests a tooltip (MAIN-009\u2019s literal)', async () => {
    // The bare rows share the module-singleton owner across this
    // file's tests (D-294 reading 3) and a previous test's open
    // layer survives its unmount (the D-294 trade-off 6) — the pin
    // starts from a closed owner so its null assertion reads THIS
    // row's behavior only.
    useFloatingLayer().close()
    const wrapper = mountInstruction({ ...instructionAt(0), text: null })
    await wrapper.find('.name').trigger('mouseenter')
    await wrapper.find('.c-name').trigger('focusin')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    expect(document.querySelector('.text-tooltip')).toBeNull()
    // The stronger half of the literal: no LAYER opens at all — the
    // invisible occupant would hold the owner's one-open slot (the
    // D-294 invariant) behind a box that never renders. The bare
    // row's owner IS the module singleton (D-294 reading 3).
    expect(useFloatingLayer().state.value).toBeNull()
  })

  it('the truncation rides the box: 700 characters render the first 600 plus an ellipsis', async () => {
    const wrapper = mountInstruction({ ...instructionAt(0), text: 'x'.repeat(700) })
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    const rendered = wrapper.get('.text-tooltip').text()
    expect(rendered).toBe(`${'x'.repeat(600)}\u2026`)
    expect(rendered).toHaveLength(601)
  })
})

describe('the row name tooltip: the served row reads the MAIN variant (T-187, §7.10)', () => {
  beforeEach(() => {
    resetMockState(TOOLTIP_PROFILE)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('the payload carries the row\u2019s mainVariantId and the box renders variant_get\u2019s answer', async () => {
    const id = tooltipMainVariantId()
    stageTooltipContent(id, 'The fetched main body.')
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const wire = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((called, options) => real(called, options))
    // The served row in miniature: the id seam plus the optional
    // main fact the conversion mapping supplies (MatrixCell's own
    // in-narrowing; a typed variable defeats the excess property
    // check without a cast — the MatrixCell.spec posture). The id
    // seam turns the row's actions inject live — the provider rides
    // the mount (the eye battery's loudness posture).
    const row = { ...instructionAt(0), id: 'row-1', mainVariantId: id }
    const projects = [project('p0')]
    const wrapper = mount(MatrixInstructionRow, {
      global: {
        plugins: [i18n],
        provide: { [matrixActionsKey]: createMatrixActions() },
        config: { warnHandler: bareFloatingWarnHandler },
      },
      props: {
        row,
        columns: projects.map((column, index) => ({ project: column, index, x: 340 })),
        rowAssignments: assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
      },
    })
    mounted.push(wrapper)
    await wrapper.find('.name').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire).toHaveBeenCalledWith(id)
    // The ANSWER's content renders — the snapshot text never does.
    const box = wrapper.get('.text-tooltip')
    expect(box.text()).toBe('The fetched main body.')
    expect(box.text()).not.toContain('Always answer')
  })
})

// ---------------------------------------------------------------------------
// The edit pencil (T-187, MAIN-006): the row.openEditor send — live
// exactly when the row carries the served id (the eye's exact seam;
// the harness provides the app's own actions owner and the spy only
// observes, the D-272 trap rule).
// ---------------------------------------------------------------------------

describe('the row edit pencil opens the editor (T-187, MAIN-006)', () => {
  beforeEach(() => {
    resetMockState(TOOLTIP_PROFILE)
  })

  it('a served row\u2019s click sends openEditor with exactly the row\u2019s id', async () => {
    const actions = createMatrixActions()
    const spy = vi.spyOn(actions.row, 'openEditor').mockImplementation(() => {})
    const row = { ...instructionAt(0), id: 'row-1' }
    const wrapper = mount(MatrixInstructionRow, {
      global: {
        plugins: [i18n],
        provide: { [matrixActionsKey]: actions },
        config: { warnHandler: bareFloatingWarnHandler },
      },
      props: {
        row,
        columns: [project('p0')].map((column, index) => ({
          project: column,
          index,
          x: 340,
        })),
        rowAssignments:
          assignmentsFor([row as unknown as LibraryRow], [project('p0')])[row.name] ?? {},
      },
    })
    mounted.push(wrapper)
    await wrapper.get('button.edit-btn').trigger('click')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('row-1')
  })

  it('a seed row\u2019s pencil stays inert — no send without the served id', async () => {
    const actions = createMatrixActions()
    const spy = vi.spyOn(actions.row, 'openEditor').mockImplementation(() => {})
    const row = instructionAt(0)
    const projects = [project('p0')]
    const wrapper = mount(MatrixInstructionRow, {
      global: {
        plugins: [i18n],
        provide: { [matrixActionsKey]: actions },
        config: { warnHandler: bareFloatingWarnHandler },
      },
      props: {
        row,
        columns: projects.map((column, index) => ({ project: column, index, x: 340 })),
        rowAssignments: assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
      },
    })
    mounted.push(wrapper)
    await wrapper.get('button.edit-btn').trigger('click')
    expect(spy).not.toHaveBeenCalled()
  })
})
