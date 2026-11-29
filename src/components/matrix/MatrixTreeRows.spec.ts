// The matrix's first-column tree rendering (T-170, MAIN-001…005,
// MAIN-015…023, LIB-032, ALG-021): the row fragments' own battery —
// the card's AC (a component test of the indentation and the icon).
//
// Three behaviors, each pinned against its spec literal through the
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
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the project-palette.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'
import MatrixHeadingRow from './MatrixHeadingRow.vue'
import MatrixInstructionRow from './MatrixInstructionRow.vue'
import MatrixGrid from './MatrixGrid.vue'
import MatrixCell from './MatrixCell.vue'
import { i18n } from '../../i18n'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { MatrixHeadingTree, MatrixInstructionTree } from './tree'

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

const mountHeading = (heading: MatrixHeadingTree, columnCount = 3): VueWrapper => {
  const wrapper = mount(MatrixHeadingRow, {
    global: { plugins: [i18n] },
    props: { heading, columnCount },
  })
  mounted.push(wrapper)
  return wrapper
}

const mountInstruction = (row: MatrixInstructionTree, columns: 0 | 1 | 2 | 3 = 3): VueWrapper => {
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
      rowAssignments: assignmentsFor([row as unknown as LibraryRow], projects)[row.name] ?? {},
    },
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
    const wrapper = mount(MatrixGrid, {
      global: { plugins: [i18n] },
      props: { projects, rows, assignments: assignmentsFor(rows, projects) },
    })
    mounted.push(wrapper)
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
    const grid = mount(MatrixGrid, {
      global: { plugins: [i18n] },
      props: { projects, rows, assignments: assignmentsFor(rows, projects) },
    })
    mounted.push(grid)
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
