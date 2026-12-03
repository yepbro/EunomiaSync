// The cell-state derivation's table test (T-172, the R4 ruling,
// D-311): §11.2's eight-row table IS the oracle, verbatim. Each row
// pins two facts against literals written here, never derived from
// the code under test:
//   1. the FULL CellState deep-equal — the discriminated value the
//      template, the accessible name and the future keyboard/bulk
//      rules read;
//   2. the screen-reader label through the REAL catalog
//      (i18n.global.t) against §11.2's column-3 literal — the spec
//      table's own words ("Assigned, main variant", "Project
//      unavailable", …), so a label drift reddens even when the kind
//      is right.
// The eight rows are the table's completeness: rows 1–6 as the
// CellState arms, row 7 as the changed flag ("dimmed cell of ANY
// state above"), row 8 as the unavailable flag. The defensive arms
// the seed cannot produce live in the characterization describe
// below the table, clearly separated from §11.2's oracle.
import { describe, expect, it } from 'vitest'
import { deriveCellState, cellStateLabel } from './cell-state'
import type { CellState, CellStateInstruction } from './cell-state'
import { i18n } from '../../i18n'
import type { Assignment } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

const t = i18n.global.t

/** A written instruction with one alternative variant. */
const written: CellStateInstruction = {
  text: 'Run the formatter.',
  variants: [{ name: 'Spanish', text: 'Responde en español.' }],
}

/** An instruction whose alternative variant outputs no text (D-13). */
const withEmptyVariant: CellStateInstruction = {
  text: 'Run the formatter.',
  variants: [
    { name: 'Spanish', text: 'Responde en español.' },
    { name: 'Silent', text: '' },
  ],
}

const okProject: Pick<Project, 'status'> = { status: 'ok' }
const unavailableProject: Pick<Project, 'status'> = { status: 'unavailable' }

/** The §11.2 table, one entry per row, in the spec's own order. */
const TABLE: readonly {
  readonly name: string
  readonly assignment: Assignment
  readonly instruction: CellStateInstruction
  readonly project: Pick<Project, 'status'>
  readonly expected: CellState
  /** §11.2's column-3 literal. */
  readonly label: string
}[] = [
  {
    name: 'row 1 — not assigned: empty square',
    assignment: { state: 'none', dirty: false },
    instruction: written,
    project: okProject,
    expected: { kind: 'none', changed: false, unavailable: false },
    label: 'Not assigned',
  },
  {
    name: 'row 2 — main variant: check mark + inline select showing Main',
    assignment: { state: 'main', dirty: false },
    instruction: written,
    project: okProject,
    expected: { kind: 'main', changed: false, unavailable: false },
    label: 'Assigned, main variant',
  },
  {
    name: 'row 3 — alternative variant: check mark + select with the name',
    assignment: { state: 'variant', variant: 'Spanish', dirty: false },
    instruction: written,
    project: okProject,
    expected: { kind: 'variant', variant: 'Spanish', changed: false, unavailable: false },
    label: 'Assigned, variant Spanish',
  },
  {
    name: 'row 4 — custom text: disabled select "Custom", edit/delete',
    assignment: { state: 'custom', mode: 'replace', dirty: false },
    instruction: written,
    project: okProject,
    expected: { kind: 'custom', changed: false, unavailable: false },
    label: 'Assigned, custom text',
  },
  {
    name: 'row 5 — extend custom: the same plus the "+" chip',
    assignment: { state: 'custom', mode: 'extend', base: 'Spanish', dirty: false },
    instruction: written,
    project: okProject,
    expected: { kind: 'extend', base: 'Spanish', changed: false, unavailable: false },
    label: 'Assigned, custom text extending a variant',
  },
  {
    name: 'row 6 — empty variant: check mark, dashed border, the name',
    assignment: { state: 'variant', variant: 'Silent', dirty: false },
    instruction: withEmptyVariant,
    project: okProject,
    expected: { kind: 'empty', variant: 'Silent', changed: false, unavailable: false },
    label: 'Assigned, empty variant',
  },
  {
    name: 'row 7 — changed: dimmed cell of any state, "(changed)"',
    assignment: { state: 'main', dirty: true },
    instruction: written,
    project: okProject,
    expected: { kind: 'main', changed: true, unavailable: false },
    label: 'Assigned, main variant (changed)',
  },
  {
    name: 'row 8 — unavailable project: the column status names the cell',
    assignment: { state: 'none', dirty: false },
    instruction: written,
    project: unavailableProject,
    expected: { kind: 'none', changed: false, unavailable: true },
    label: 'Project unavailable',
  },
]

describe('the §11.2 table (eight rows, the derivation oracle)', () => {
  it('carries exactly the eight spec rows — no dropped, no invented state', () => {
    expect(TABLE).toHaveLength(8)
  })

  for (const row of TABLE) {
    it(row.name, () => {
      const derived = deriveCellState(row.assignment, row.instruction, row.project)
      expect(derived).toEqual(row.expected)
      expect(cellStateLabel(derived, t)).toBe(row.label)
    })
  }
})

describe('characterization: the defensive arms (the seed cannot produce these)', () => {
  it('the empty main: an instruction with text null assigns as the empty arm', () => {
    const emptyMain: CellStateInstruction = { text: null, variants: [] }
    expect(deriveCellState({ state: 'main', dirty: false }, emptyMain, okProject)).toEqual({
      kind: 'empty',
      variant: null,
      changed: false,
      unavailable: false,
    })
  })

  it('an extend cell without a base derives base null (the main fallback)', () => {
    expect(
      deriveCellState({ state: 'custom', mode: 'extend', dirty: false }, written, okProject),
    ).toEqual({ kind: 'extend', base: null, changed: false, unavailable: false })
  })

  it('a variant assignment naming an unknown variant stays the alternative arm', () => {
    const state = deriveCellState(
      { state: 'variant', variant: 'Ghost', dirty: false },
      written,
      okProject,
    )
    expect(state).toEqual({
      kind: 'variant',
      variant: 'Ghost',
      changed: false,
      unavailable: false,
    })
    expect(cellStateLabel(state, t)).toBe('Assigned, variant Ghost')
  })

  it('the unavailable label replaces the state label, and the changed suffix still appends', () => {
    const state = deriveCellState({ state: 'main', dirty: true }, written, unavailableProject)
    expect(cellStateLabel(state, t)).toBe('Project unavailable (changed)')
  })

  it('a changed not-assigned cell keeps its own label plus the suffix', () => {
    const state = deriveCellState({ state: 'none', dirty: true }, written, okProject)
    expect(cellStateLabel(state, t)).toBe('Not assigned (changed)')
  })
})

// ---------------------------------------------------------------------------
// The SERVED world's arms (T-512/D-458): the store's id-keyed
// `AssignmentCell` through the same ONE derivation. The oracle is the
// store types' own contract (library/types.ts) read against the wire's
// facts: the CELL's `isEmpty`/`baseIsEmpty` flags decide emptiness
// (ALG-002's verdict — never re-derived from the row's texts, whose
// served values are `''` markers), the display names resolve from the
// row's variants by the served ids, and a label naming no active
// variant is a contract bug — thrown, the store's `variantOf`
// posture. The extend base spells `null` when its id names the row's
// main (the view contract's main-variant spelling; the editor's
// fresh-"+" extend arm stores the ACTIVE MAIN's id).
// ---------------------------------------------------------------------------

/** A served instruction row slice: the ids and names the served arms
 *  resolve through (the mapped rows' exact shape — tree.ts's T-512
 *  widening). */
const servedRow: CellStateInstruction = {
  text: '',
  mainVariantId: 'v-main',
  variants: [
    { name: 'Main', text: '', id: 'v-main' },
    { name: 'Spanish', text: '', id: 'v-alt' },
    { name: 'Silent', text: '', id: 'v-empty' },
  ],
}

describe('the served cells through the same derivation (T-512/D-458)', () => {
  it('a none cell derives the unassigned square', () => {
    expect(deriveCellState({ state: 'none' }, servedRow, okProject)).toEqual({
      kind: 'none',
      changed: false,
      unavailable: false,
    })
  })

  it('a main cell keeps the main arm; the served isEmpty flag alone decides the empty main', () => {
    expect(
      deriveCellState({ state: 'main', variantId: 'v-main', isEmpty: false }, servedRow, okProject),
    ).toEqual({
      kind: 'main',
      changed: false,
      unavailable: false,
    })
    // The emptiness reads the CELL's flag — the row's texts are the
    // `''` markers here (a seed-shaped text derivation would mark
    // EVERY variant empty; the reading-2 lie this widening exists to
    // prevent).
    expect(
      deriveCellState({ state: 'main', variantId: 'v-main', isEmpty: true }, servedRow, okProject),
    ).toEqual({
      kind: 'empty',
      variant: null,
      changed: false,
      unavailable: false,
    })
  })

  it('a variant cell resolves its display name by the served id and splits on the served flag', () => {
    expect(
      deriveCellState(
        { state: 'variant', variantId: 'v-alt', isEmpty: false },
        servedRow,
        okProject,
      ),
    ).toEqual({
      kind: 'variant',
      variant: 'Spanish',
      changed: false,
      unavailable: false,
    })
    expect(
      deriveCellState(
        { state: 'variant', variantId: 'v-empty', isEmpty: true },
        servedRow,
        okProject,
      ),
    ).toEqual({
      kind: 'empty',
      variant: 'Silent',
      changed: false,
      unavailable: false,
    })
    expect(
      cellStateLabel(
        deriveCellState(
          { state: 'variant', variantId: 'v-alt', isEmpty: false },
          servedRow,
          okProject,
        ),
        t,
      ),
    ).toBe('Assigned, variant Spanish')
  })

  it('a replace-mode custom cell derives the custom arm', () => {
    expect(deriveCellState({ state: 'custom', mode: 'replace' }, servedRow, okProject)).toEqual({
      kind: 'custom',
      changed: false,
      unavailable: false,
    })
  })

  it('an extend cell resolves its base name; the MAIN’s id spells null', () => {
    // An alternative base keeps its name (the MAIN-034 tooltip's
    // "Extends: Spanish" fact).
    expect(
      deriveCellState(
        { state: 'custom', mode: 'extend', baseVariantId: 'v-alt', baseIsEmpty: false },
        servedRow,
        okProject,
      ),
    ).toEqual({ kind: 'extend', base: 'Spanish', changed: false, unavailable: false })
    // The main-variant base (the editor's fresh-"+" arm stores the
    // ACTIVE MAIN's id): the view contract's `null` spelling — the
    // tooltip names "Main", never the variant's current display name.
    expect(
      deriveCellState(
        { state: 'custom', mode: 'extend', baseVariantId: 'v-main', baseIsEmpty: false },
        servedRow,
        okProject,
      ),
    ).toEqual({ kind: 'extend', base: null, changed: false, unavailable: false })
  })

  it('a label naming no variant of the row is a contract bug — thrown, never degraded', () => {
    expect(() =>
      deriveCellState(
        { state: 'variant', variantId: 'v-gone', isEmpty: false },
        servedRow,
        okProject,
      ),
    ).toThrow(/names a variant the row does not carry/)
    expect(() =>
      deriveCellState(
        { state: 'custom', mode: 'extend', baseVariantId: 'v-gone', baseIsEmpty: false },
        servedRow,
        okProject,
      ),
    ).toThrow(/names a variant the row does not carry/)
  })

  it('the served arms carry no changed fact — the wire serves none (the store types’ own note)', () => {
    // Every served arm derives changed: false; the seed's `dirty` hint
    // never leaks onto a served cell (the discrimination itself).
    const states = [
      deriveCellState({ state: 'none' }, servedRow, okProject),
      deriveCellState({ state: 'main', variantId: 'v-main', isEmpty: false }, servedRow, okProject),
      deriveCellState(
        { state: 'variant', variantId: 'v-alt', isEmpty: false },
        servedRow,
        okProject,
      ),
      deriveCellState({ state: 'custom', mode: 'replace' }, servedRow, okProject),
    ]
    for (const state of states) expect(state.changed).toBe(false)
  })

  it('the unavailable project replaces the served label, the seed arms stay byte-true', () => {
    expect(
      cellStateLabel(deriveCellState({ state: 'none' }, servedRow, unavailableProject), t),
    ).toBe('Project unavailable')
    // The seed world's own table ran above; one discrimination probe:
    // a seed main on the same row slice still reads the SEED's text
    // fact (text null → the empty main), not the served flags.
    expect(
      deriveCellState({ state: 'main', dirty: false }, { text: null, variants: [] }, okProject),
    ).toEqual({ kind: 'empty', variant: null, changed: false, unavailable: false })
  })
})
