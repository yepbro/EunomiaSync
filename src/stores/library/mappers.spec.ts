// The wire → view-model mapper spec of the library and assignments
// domain (T-154; R3's named mappings, table-tested per T-153's style).
// The oracle is independent everywhere: the cell-state table's
// expectations are the seed's own state names and §11.2's rendering
// rules, the mode/variant pair is D-268's documented one-match
// derivation, the emptiness is LIB-014/D-13's "outputs no text" as the
// wire's `is_empty` flag carries it (never re-derived here), and the
// order pin is §7.3's one-flat-structure rule — none of them mirror
// the code.
//
// The identity rule's negative is pinned here too: the record→label
// mapping keys by the record's ids and the fold's insert index reads
// column positions — nothing in this module ever compares display
// names.

import { describe, expect, it } from 'vitest'
import type {
  AssignmentRecordWire,
  LibraryTreeItemWire,
  LibraryVariantEntry,
  ProjectLabelEntry,
  VariantRecordWire,
} from '../../ipc/contract'
import {
  cellFromLabel,
  insertLabelIndex,
  labelFromRecord,
  toBulkWriteResult,
  toInstructionState,
  toProjectLabel,
  toTreeRow,
  toTreeRows,
  variantRowFromRecord,
} from './mappers'
import type { LibraryVariantRow, ProjectLabel } from './types'

/** A wire variant entry with every field stated. */
function wireVariant(overrides: Partial<LibraryVariantEntry>): LibraryVariantEntry {
  return {
    id: '0197c0b2-0000-7000-8000-000000000001',
    name: 'Main',
    is_main: true,
    is_empty: false,
    ...overrides,
  }
}

/** A wire label entry with every field stated (D-268's pair). */
function wireLabel(overrides: Partial<ProjectLabelEntry>): ProjectLabelEntry {
  return {
    project_id: '0197c0b1-0000-7000-8000-000000000001',
    name: 'frontend',
    label: 'FE',
    color: '#1e6b52',
    variant_id: null,
    mode: 'replace',
    ...overrides,
  }
}

/** Two variants — the main one and one alternative — as the row
 * serves them (the table's lookup list). */
function twoVariants(
  main: Partial<LibraryVariantEntry>,
  other: Partial<LibraryVariantEntry>,
): readonly LibraryVariantRow[] {
  const list = [
    wireVariant(main),
    wireVariant({
      id: '0197c0b2-0000-7000-8000-000000000002',
      name: 'Strict',
      is_main: false,
      ...other,
    }),
  ]
  return list.map((entry) => ({
    id: entry.id,
    name: entry.name,
    isMain: entry.is_main,
    isEmpty: entry.is_empty,
  }))
}

const MAIN_ID = '0197c0b2-0000-7000-8000-000000000001'
const OTHER_ID = '0197c0b2-0000-7000-8000-000000000002'
const UNKNOWN_ID = '0197c0b2-0000-7000-8000-00000000dead'

// ---------------------------------------------------------------------------
// cellFromLabel — the cell-state table (R3's read mapping)
// ---------------------------------------------------------------------------

describe('cellFromLabel (the label + the variant flags decide the cell)', () => {
  const cases: readonly {
    readonly label: ProjectLabelEntry
    readonly expected: unknown
    readonly because: string
  }[] = [
    {
      label: wireLabel({ variant_id: MAIN_ID, mode: 'variant' }),
      expected: { state: 'main', variantId: MAIN_ID, isEmpty: false },
      because: 'the named variant is the main one (DB-010) — MAIN-001 click-assign default',
    },
    {
      label: wireLabel({ variant_id: OTHER_ID, mode: 'variant' }),
      expected: { state: 'variant', variantId: OTHER_ID, isEmpty: false },
      because: 'a non-main variant target — the §11.2 select',
    },
    {
      label: wireLabel({ variant_id: null, mode: 'replace' }),
      expected: { state: 'custom', mode: 'replace' },
      because: 'MAIN-007: replace-mode custom text names no variant',
    },
    {
      label: wireLabel({ variant_id: OTHER_ID, mode: 'extend' }),
      expected: { state: 'custom', mode: 'extend', baseVariantId: OTHER_ID, baseIsEmpty: false },
      because: 'MAIN-034: the extend cell keeps its base variant',
    },
  ]
  const variants = twoVariants({}, {})

  for (const { label, expected, because } of cases) {
    it(`maps ${because}`, () => {
      expect(cellFromLabel(toProjectLabel(label), variants)).toEqual(expected)
    })
  }

  it('carries the emptiness FLAG (LIB-014/D-13), not a text derivation', () => {
    // The backend's ALG-002 oracle decided it; the view-model repeats
    // the verdict — a whitespace-only stored body arrives as
    // `is_empty: true` and must map as exactly that.
    const empties = twoVariants({ is_empty: true }, { is_empty: true })
    expect(
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: MAIN_ID, mode: 'variant' })), empties),
    ).toEqual({
      state: 'main',
      variantId: MAIN_ID,
      isEmpty: true,
    })
    expect(
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: OTHER_ID, mode: 'variant' })), empties),
    ).toEqual({
      state: 'variant',
      variantId: OTHER_ID,
      isEmpty: true,
    })
    expect(
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: OTHER_ID, mode: 'extend' })), empties),
    ).toEqual({
      state: 'custom',
      mode: 'extend',
      baseVariantId: OTHER_ID,
      baseIsEmpty: true,
    })
  })

  it('throws on a variant-mode label naming no variant (the D-268 pair broken)', () => {
    expect(() =>
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: null, mode: 'variant' })), variants),
    ).toThrow(/names no variant/)
  })

  it('throws on an extend-mode label naming no variant (the pair broken)', () => {
    expect(() =>
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: null, mode: 'extend' })), variants),
    ).toThrow(/names no variant/)
  })

  it('throws on a replace-mode label naming a variant (the pair broken)', () => {
    expect(() =>
      cellFromLabel(toProjectLabel(wireLabel({ variant_id: MAIN_ID, mode: 'replace' })), variants),
    ).toThrow(/D-268 pair is broken/)
  })

  it('throws when a variant-mode label names a variant the served list does not hold', () => {
    // Unreachable through the command family: variant_delete moves the
    // assignments of the deleted variant to the successor (LIB-023).
    expect(() =>
      cellFromLabel(
        toProjectLabel(wireLabel({ variant_id: UNKNOWN_ID, mode: 'variant' })),
        variants,
      ),
    ).toThrow(/does not hold/)
  })

  it('throws when an extend base names a variant the served list does not hold', () => {
    expect(() =>
      cellFromLabel(
        toProjectLabel(wireLabel({ variant_id: UNKNOWN_ID, mode: 'extend' })),
        variants,
      ),
    ).toThrow(/does not hold/)
  })
})

// ---------------------------------------------------------------------------
// labelFromRecord — the write mapping (R3's "записи назначений → матрица")
// ---------------------------------------------------------------------------

describe("labelFromRecord (a write command's record maps back into the label fact)", () => {
  const chip = {
    id: '0197c0b1-0000-7000-8000-000000000001',
    name: 'frontend',
    label: 'FE',
    color: '#1e6b52',
  }

  const cases: readonly {
    readonly record: AssignmentRecordWire
    readonly expected: Pick<ProjectLabel, 'variantId' | 'mode'>
    readonly because: string
  }[] = [
    {
      record: recordOf({ kind: 'variant', value: OTHER_ID }),
      expected: { variantId: OTHER_ID, mode: 'variant' },
      because: 'a variant target names its variant (MAIN-001)',
    },
    {
      record: recordOf({ kind: 'custom', value: 'the whole cell output' }),
      expected: { variantId: null, mode: 'replace' },
      because: 'a custom target is replace mode and names no variant (MAIN-007)',
    },
    {
      record: recordOf({ kind: 'extend', value: { base: OTHER_ID, supplement: 'plus this' } }),
      expected: { variantId: OTHER_ID, mode: 'extend' },
      because: 'an extend target names its base (MAIN-034)',
    },
  ]

  for (const { record, expected, because } of cases) {
    it(`maps ${because}`, () => {
      expect(labelFromRecord(record, chip)).toEqual({
        projectId: chip.id,
        name: chip.name,
        label: chip.label,
        color: chip.color,
        ...expected,
      })
    })
  }

  it('never surfaces the supplement text (the D-238/D-268 defer narrows to the TEXT)', () => {
    const label = labelFromRecord(
      recordOf({ kind: 'extend', value: { base: OTHER_ID, supplement: 'secret body' } }),
      chip,
    )
    expect(JSON.stringify(label)).not.toContain('secret body')
  })
})

/** A wire record as it stands after the command. */
function recordOf(target: AssignmentRecordWire['target']): AssignmentRecordWire {
  return {
    project_id: '0197c0b1-0000-7000-8000-000000000001',
    instruction_id: '0197c0b3-0000-7000-8000-000000000001',
    target,
    created_at: '2026-11-28T10:00:00.000Z',
    updated_at: '2026-11-28T10:00:00.000Z',
  }
}

// ---------------------------------------------------------------------------
// insertLabelIndex — the column-order fold table (LIB-001)
// ---------------------------------------------------------------------------

describe("insertLabelIndex (labels render in the projects' own sort_order)", () => {
  const labelFor = (projectId: string): ProjectLabel => ({
    projectId,
    name: `project ${projectId}`,
    label: 'P',
    color: '#111111',
    variantId: null,
    mode: 'replace',
  })
  // The findIndex-shaped lookup the store passes: -1 when the order
  // does not hold the project.
  const order = (positions: Record<string, number>) => (projectId: string) =>
    positions[projectId] ?? -1

  const A = '0197c0b1-0000-7000-8000-00000000000a'
  const B = '0197c0b1-0000-7000-8000-00000000000b'
  const C = '0197c0b1-0000-7000-8000-00000000000c'
  const X = '0197c0b1-0000-7000-8000-00000000000x'

  const cases: readonly {
    readonly labels: readonly ProjectLabel[]
    readonly projectId: string
    readonly expected: number
    readonly because: string
  }[] = [
    { labels: [], projectId: A, expected: 0, because: 'an empty list takes the first slot' },
    {
      labels: [labelFor(B), labelFor(C)],
      projectId: A,
      expected: 0,
      because: 'before every column comes first',
    },
    {
      labels: [labelFor(A), labelFor(B)],
      projectId: C,
      expected: 2,
      because: 'after every column comes last',
    },
    {
      labels: [labelFor(A), labelFor(C)],
      projectId: B,
      expected: 1,
      because: 'between two columns lands between',
    },
    {
      labels: [labelFor(A), labelFor(X), labelFor(C)],
      projectId: B,
      expected: 1,
      because: 'a label the order does not hold never advances the index',
    },
  ]

  for (const { labels, projectId, expected, because } of cases) {
    it(`inserts ${because}`, () => {
      expect(insertLabelIndex(labels, projectId, order({ [A]: 0, [B]: 1, [C]: 2 }))).toBe(expected)
    })
  }
})

// ---------------------------------------------------------------------------
// toTreeRow / toTreeRows — the tree mapping (§7.3's one flat structure)
// ---------------------------------------------------------------------------

describe('toTreeRow (the wire item → the row view-model)', () => {
  it('maps a heading row with both LIB-032 skip facts', () => {
    const row = toTreeRow({
      kind: 'heading',
      id: '0197c0b4-0000-7000-8000-000000000001',
      title: 'General',
      level: 3,
      level_skipped: true,
      from_level: 2,
    })
    expect(row).toEqual({
      kind: 'heading',
      id: '0197c0b4-0000-7000-8000-000000000001',
      title: 'General',
      level: 3,
      levelSkipped: true,
      fromLevel: 2,
    })
  })

  it('maps a plain heading with a null fromLevel', () => {
    const row = toTreeRow({
      kind: 'heading',
      id: '0197c0b4-0000-7000-8000-000000000001',
      title: 'Testing',
      level: 2,
      level_skipped: false,
      from_level: null,
    })
    expect(row).toEqual({
      kind: 'heading',
      id: '0197c0b4-0000-7000-8000-000000000001',
      title: 'Testing',
      level: 2,
      levelSkipped: false,
      fromLevel: null,
    })
  })

  it('maps an instruction row: state narrowed, variants and labels in camelCase', () => {
    const row = toTreeRow({
      kind: 'instruction',
      id: '0197c0b3-0000-7000-8000-000000000001',
      title: 'Commit messages',
      state: 'active',
      variant_count: 1,
      created_at: '2026-11-28T10:00:00.000Z',
      updated_at: '2026-11-28T10:00:00.000Z',
      variants: [wireVariant({})],
      project_labels: [wireLabel({ variant_id: MAIN_ID, mode: 'variant' })],
    })
    if (row.kind !== 'instruction') throw new Error('expected the instruction arm')
    expect(row.state).toBe('active')
    expect(row.variantCount).toBe(1)
    expect(row.variants).toEqual([{ id: MAIN_ID, name: 'Main', isMain: true, isEmpty: false }])
    expect(row.labels).toEqual([
      {
        projectId: '0197c0b1-0000-7000-8000-000000000001',
        name: 'frontend',
        label: 'FE',
        color: '#1e6b52',
        variantId: MAIN_ID,
        mode: 'variant',
      },
    ])
  })

  it('maps a hidden instruction row (the widened read serves it)', () => {
    const row = toTreeRow({
      kind: 'instruction',
      id: '0197c0b3-0000-7000-8000-000000000001',
      title: 'Docstring format',
      state: 'hidden',
      variant_count: 0,
      created_at: '2026-11-28T10:00:00.000Z',
      updated_at: '2026-11-28T10:00:00.000Z',
      variants: [],
      project_labels: [],
    })
    if (row.kind !== 'instruction') throw new Error('expected the instruction arm')
    expect(row.state).toBe('hidden')
  })

  it('throws on a state literal outside the §6.4 vocabulary', () => {
    expect(() =>
      toTreeRow({
        kind: 'instruction',
        id: '0197c0b3-0000-7000-8000-000000000001',
        title: 'x',
        state: 'archived',
        variant_count: 0,
        created_at: '2026-11-28T10:00:00.000Z',
        updated_at: '2026-11-28T10:00:00.000Z',
        variants: [],
        project_labels: [],
      }),
    ).toThrow(/state literal/)
  })

  it('preserves the wire order and never re-sorts (§7.3)', () => {
    // Three DISTINCT rows: a reversal or any permutation must redden
    // (a kind-only sequence over a symmetric input could not).
    const heading = (id: string, title: string): LibraryTreeItemWire => ({
      kind: 'heading',
      id,
      title,
      level: 2,
      level_skipped: false,
      from_level: null,
    })
    const instruction: LibraryTreeItemWire = {
      kind: 'instruction',
      id: '0197c0b3-0000-7000-8000-000000000002',
      title: 'Commit messages',
      state: 'active',
      variant_count: 0,
      created_at: '2026-11-28T10:00:00.000Z',
      updated_at: '2026-11-28T10:00:00.000Z',
      variants: [],
      project_labels: [],
    }
    const rows = toTreeRows([
      heading('0197c0b4-0000-7000-8000-000000000001', 'General'),
      instruction,
      heading('0197c0b4-0000-7000-8000-000000000003', 'Testing'),
    ])
    expect(rows.map((row) => row.id)).toEqual([
      '0197c0b4-0000-7000-8000-000000000001',
      '0197c0b3-0000-7000-8000-000000000002',
      '0197c0b4-0000-7000-8000-000000000003',
    ])
  })
})

describe('toBulkWriteResult (the bulk answer crosses back mapped)', () => {
  it('maps the changed count and the untouched pairs to the id vocabulary', () => {
    expect(
      toBulkWriteResult({
        changed: 2,
        already_assigned: [
          {
            project_id: '0197c0b1-0000-7000-8000-000000000001',
            instruction_id: '0197c0b3-0000-7000-8000-000000000001',
          },
        ],
      }),
    ).toEqual({
      changed: 2,
      alreadyAssigned: [
        {
          projectId: '0197c0b1-0000-7000-8000-000000000001',
          instructionId: '0197c0b3-0000-7000-8000-000000000001',
        },
      ],
    })
  })

  it('maps the empty answer (nothing changed, nothing untouched)', () => {
    expect(toBulkWriteResult({ changed: 0, already_assigned: [] })).toEqual({
      changed: 0,
      alreadyAssigned: [],
    })
  })
})

describe('toInstructionState (the §6.4 vocabulary, narrowed)', () => {
  it('passes both literals', () => {
    expect(toInstructionState('active')).toBe('active')
    expect(toInstructionState('hidden')).toBe('hidden')
  })

  it('throws on anything else', () => {
    expect(() => toInstructionState('deleted')).toThrow(/state literal/)
    expect(() => toInstructionState('')).toThrow(/state literal/)
  })
})

describe("variantRowFromRecord (a variant command's record maps into the tree row)", () => {
  // The record shape is the family's own answer (D-283's triage): the
  // row as it stands after the command, snake_case on the wire. The
  // emptiness flag is the CALLER's wire-served fact — the record
  // serves none (only variant_get answers is_empty), so the mapper
  // takes it as an argument and never derives it (the LIB-014/D-13
  // split; the store feeds the copy arm's main-row flag or the empty
  // arm's trivial truth, D-290 reading 7).
  const record: VariantRecordWire = {
    id: '0197c0b2-0000-7000-8000-000000000009',
    instruction_id: '0197c0b3-0000-7000-8000-000000000001',
    name: 'Variant 2',
    content: 'Copied body.',
    is_main: false,
    state: 'active',
    created_at: '2026-11-28T10:00:00.000Z',
    updated_at: '2026-11-28T10:00:00.000Z',
    deleted_at: null,
  }

  it('maps the row identity, name and main flag to the view-model', () => {
    expect(variantRowFromRecord(record, false)).toEqual({
      id: '0197c0b2-0000-7000-8000-000000000009',
      name: 'Variant 2',
      isMain: false,
      isEmpty: false,
    })
  })

  it('carries the caller-supplied flag verbatim, both values', () => {
    expect(variantRowFromRecord(record, true).isEmpty).toBe(true)
    expect(variantRowFromRecord(record, false).isEmpty).toBe(false)
  })

  it("keeps a promoted record's main flag (the set_main fold maps its rows from the record)", () => {
    expect(variantRowFromRecord({ ...record, is_main: true }, false).isMain).toBe(true)
  })
})
