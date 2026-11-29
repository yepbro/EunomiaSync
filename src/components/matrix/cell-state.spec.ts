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
