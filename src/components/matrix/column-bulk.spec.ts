// The column bulk derivation's battery (T-184, D-324): the pure arms
// of the two facts the flow sends on — the visible walk (D-324
// reading 1: search / collapse / show-hidden over the SERVED field
// shapes, mirroring the frozen grid's `visibleRows` composition — the
// twin-test contract) and the affected set (reading 2: the backend's
// own bulk classification mirrored exactly; MAIN-007's custom cells
// excluded from BOTH arms — the card's AC, table-tested). The
// threshold's 9/10 boundary is pinned here as values, and in the
// component battery as behavior.
import { describe, expect, it } from 'vitest'
import {
  BULK_CONFIRM_THRESHOLD,
  bulkAffectedIds,
  visibleColumnInstructions,
  type ColumnBulkCell,
} from './column-bulk'
import { NONE_CELL } from '../../stores/library/types'
import type { AssignmentCell, LibraryTreeRow } from '../../stores/library/types'

// --- The served-world fixtures. Ids, never names (the R3 identity
// --- rule): the walk and the classification address rows by id.

const heading = (id: string, level: 2 | 3 | 4): LibraryTreeRow => ({
  kind: 'heading',
  id,
  title: `heading-${id}`,
  level,
  levelSkipped: false,
  fromLevel: null,
})

const instruction = (
  id: string,
  state: 'active' | 'hidden' = 'active',
  title = `instruction-${id}`,
): LibraryTreeRow => ({
  kind: 'instruction',
  id,
  title,
  state,
  createdAt: '2026-11-28T10:00:00.000Z',
  updatedAt: '2026-11-28T10:00:00.000Z',
  variantCount: 1,
  variants: [],
  labels: [],
})

const cell = (state: AssignmentCell['state']): AssignmentCell => {
  switch (state) {
    case 'none':
      return NONE_CELL
    case 'main':
      return { state: 'main', variantId: 'v-main', isEmpty: false }
    case 'variant':
      return { state: 'variant', variantId: 'v-2', isEmpty: false }
    case 'custom':
      return { state: 'custom', mode: 'replace' }
    default: {
      const exhaustive: never = state
      throw new Error(`uncovered cell state: ${String(exhaustive)}`)
    }
  }
}

const cellsOf = (states: readonly AssignmentCell['state'][]): ColumnBulkCell[] =>
  states.map((state, index) => ({ instructionId: `i-${index + 1}`, cell: cell(state) }))

describe('BULK_CONFIRM_THRESHOLD (UI-010: 10 or more confirm)', () => {
  it('the threshold is 10 — the literal the spec and the battery pin', () => {
    expect(BULK_CONFIRM_THRESHOLD).toBe(10)
  })
})

describe('bulkAffectedIds (the backend classification mirrored — reading 2)', () => {
  it('ASSIGN affects only none-cells — main, variant and custom stay', () => {
    const ids = bulkAffectedIds(cellsOf(['none', 'main', 'variant', 'custom', 'none']), 'assign')
    expect(ids).toEqual(['i-1', 'i-5'])
  })

  it('CLEAR affects main and variant cells — none stays, custom never (MAIN-007)', () => {
    const ids = bulkAffectedIds(cellsOf(['none', 'main', 'variant', 'custom', 'main']), 'clear')
    expect(ids).toEqual(['i-2', 'i-3', 'i-5'])
  })

  it('an EXTEND cell is a custom cell — excluded from both arms (MAIN-007/MAIN-034)', () => {
    const extend: ColumnBulkCell = {
      instructionId: 'i-ext',
      cell: { state: 'custom', mode: 'extend', baseVariantId: 'v-main', baseIsEmpty: false },
    }
    expect(bulkAffectedIds([extend], 'assign')).toEqual([])
    expect(bulkAffectedIds([extend], 'clear')).toEqual([])
  })

  it('an empty column has no affected ids — either arm', () => {
    expect(bulkAffectedIds([], 'assign')).toEqual([])
    expect(bulkAffectedIds([], 'clear')).toEqual([])
  })

  it('an all-custom column affects nothing — either arm (MAIN-007)', () => {
    const ids = cellsOf(['custom', 'custom']).map((entry) => bulkAffectedIds([entry], 'assign'))
    expect(ids).toEqual([[], []])
  })

  it('the ids keep the given order — the send mirrors the confirm count', () => {
    const ids = bulkAffectedIds(cellsOf(['variant', 'none', 'main']), 'clear')
    expect(ids).toEqual(['i-1', 'i-3'])
    expect(bulkAffectedIds(cellsOf(['none', 'none']), 'assign')).toEqual(['i-1', 'i-2'])
  })
})

// --- The visible walk (reading 1) — the grid's composition over the
// --- served shapes. The arms below mirror MatrixGrid.spec's search
// --- and collapse arms (the twin-test contract, D-324 reading 8).

const NO_UI = { searchQuery: '', showHidden: false, collapsedSectionIds: new Set<string>() }
const withUi = (over: Partial<typeof NO_UI>): typeof NO_UI => ({ ...NO_UI, ...over })

/** A section tree: `## a` > instruction, `### nested` > instruction. */
const TREE: LibraryTreeRow[] = [
  heading('h-a', 2),
  instruction('i-a1'),
  heading('h-n', 3),
  instruction('i-n1'),
  instruction('i-a2'),
]

describe('visibleColumnInstructions — the resting arm', () => {
  it('no ui state: every ACTIVE instruction row, document order, headings skipped', () => {
    expect(visibleColumnInstructions(TREE, NO_UI).map((row) => row.id)).toEqual([
      'i-a1',
      'i-n1',
      'i-a2',
    ])
  })

  it('a collapsed section conceals its descendants — the heading itself is no instruction', () => {
    const ui = withUi({ collapsedSectionIds: new Set(['h-a']) })
    expect(visibleColumnInstructions(TREE, ui).map((row) => row.id)).toEqual([])
  })

  it('a collapsed NESTED heading conceals its own descendants — ALG-021: the trailing instruction belongs to the nearest heading above', () => {
    // The served tree has no explicit instruction depth: i-a2 follows
    // h-n, so h-n is its section (the seed's explicit depths are the
    // demo's richer grammar — the served walk's truth is ALG-021's).
    const ui = withUi({ collapsedSectionIds: new Set(['h-n']) })
    expect(visibleColumnInstructions(TREE, ui).map((row) => row.id)).toEqual(['i-a1'])
  })

  it('a level gap (LIB-032: a deeper heading after a shallower one) nests the walk', () => {
    const skipped: LibraryTreeRow[] = [
      heading('h-2', 2),
      instruction('i-under-2'),
      heading('h-4', 4),
      instruction('i-under-4'),
    ]
    expect(visibleColumnInstructions(skipped, NO_UI).map((row) => row.id)).toEqual([
      'i-under-2',
      'i-under-4',
    ])
    // Collapsing the level-2 ancestor conceals both sections' rows.
    const ui = withUi({ collapsedSectionIds: new Set(['h-2']) })
    expect(visibleColumnInstructions(skipped, ui)).toEqual([])
  })

  it('a new section pops the deeper chain — the stack discipline (the F1 twin)', () => {
    const rows: LibraryTreeRow[] = [
      heading('h-1', 2),
      heading('h-2', 3),
      instruction('i-deep'),
      heading('h-3', 2),
      instruction('i-after'),
    ]
    const ui = withUi({ collapsedSectionIds: new Set(['h-2']) })
    expect(visibleColumnInstructions(rows, ui).map((row) => row.id)).toEqual(['i-after'])
  })

  it('hidden instructions are not part of the matrix while Show hidden is off (D-14)', () => {
    const rows: LibraryTreeRow[] = [instruction('i-live'), instruction('i-hidden', 'hidden')]
    expect(visibleColumnInstructions(rows, NO_UI).map((row) => row.id)).toEqual(['i-live'])
  })

  it('Show hidden on: hidden rows are presented (dimmed) and ride the bulk set', () => {
    const rows: LibraryTreeRow[] = [instruction('i-live'), instruction('i-hidden', 'hidden')]
    const ui = withUi({ showHidden: true })
    expect(visibleColumnInstructions(rows, ui).map((row) => row.id)).toEqual(['i-live', 'i-hidden'])
  })
})

describe('visibleColumnInstructions — the search arm (UI-004)', () => {
  it('collapse is ignored while searching — a match inside a collapsed section surfaces', () => {
    const ui = withUi({ searchQuery: 'Needle', collapsedSectionIds: new Set(['h-a']) })
    const rows: LibraryTreeRow[] = [
      heading('h-a', 2),
      instruction('i-other', 'active', 'No match here'),
      instruction('i-hit', 'active', 'The Needle row'),
    ]
    expect(visibleColumnInstructions(rows, ui).map((row) => row.id)).toEqual(['i-hit'])
  })

  it('the match is the trimmed lower-cased substring — the grid semantics', () => {
    const rows: LibraryTreeRow[] = [instruction('i-1', 'active', 'Run the Formatter')]
    expect(
      visibleColumnInstructions(rows, withUi({ searchQuery: '  FORMATTER ' })).map((row) => row.id),
    ).toEqual(['i-1'])
    expect(visibleColumnInstructions(rows, withUi({ searchQuery: 'formatter' }))).toHaveLength(1)
    expect(visibleColumnInstructions(rows, withUi({ searchQuery: 'missing' }))).toEqual([])
  })

  it('a hidden instruction never matches while Show hidden is off — both filters compose', () => {
    const rows: LibraryTreeRow[] = [
      instruction('i-hidden', 'hidden', 'The Needle row'),
      instruction('i-live', 'active', 'Another Needle'),
    ]
    expect(
      visibleColumnInstructions(rows, withUi({ searchQuery: 'needle' })).map((row) => row.id),
    ).toEqual(['i-live'])
    expect(
      visibleColumnInstructions(rows, withUi({ searchQuery: 'needle', showHidden: true })).map(
        (row) => row.id,
      ),
    ).toEqual(['i-hidden', 'i-live'])
  })

  it('a blank query is not a search — the resting arm applies', () => {
    const ui = withUi({ searchQuery: '   ', collapsedSectionIds: new Set(['h-a']) })
    expect(visibleColumnInstructions(TREE, ui)).toEqual([])
  })
})
