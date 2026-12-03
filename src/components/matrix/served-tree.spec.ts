// The served-tree → matrix-rows mapping (T-444, D-403): the adoption
// battery. The unit half pins every fact the mapping must supply
// (tree.ts's adoption note): the depth derivation (level − 2 across
// the full 2–6 range), the D-199 skip pair verbatim, the ALG-021 walk
// (the nearest heading above; the file-start 0), the verbatim
// identity/LIB-001/dates facts and the two documented non-facts (the
// MAIN-009 empty marker off the wire's `isEmpty`, the `''` text
// marker nothing renders), plus the contract-bug throws. The
// adoption-oracle half mounts the REAL grid over the mapped rows: the
// LIB-032 warning icon renders on exactly the flagged heading (the
// card's oracle), the LIB-001 chips/count/dates light up, and the
// collapse token is the DB-002 id (the D-394 meaning change — the
// caret writes the id, the walk conceals by it).
//
// The oracles are literal tables and the real DOM, never the
// implementation's own arithmetic echoed (rule 4): the depth
// expectations are written out per level, the served ISO stamps ride
// the `<time datetime>` attributes verbatim.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import MatrixGrid from './MatrixGrid.vue'
import { mapServedTreeRows, noneAssignmentMatrix } from './served-tree'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { matrixUiKey, useMatrixUi, type MatrixUi } from '../../stores/matrix/ui'
import { i18n } from '../../i18n'
import type { LibraryTreeRow } from '../../stores/library/types'
import type { ProjectColumn } from '../../stores/projects/types'

// --- The served world the unit battery reads. Titles are distinct so
// --- a per-row read is unambiguous; the facts are the wire's own
// --- shapes (snake_case is behind the store's mapper — this module
// --- consumes the store's view-models, the camelCase twins).

const heading = (
  id: string,
  title: string,
  level: number,
  levelSkipped = false,
  fromLevel: number | null = null,
): LibraryTreeRow => ({ kind: 'heading', id, title, level, levelSkipped, fromLevel })

const instruction = (overrides: {
  id: string
  title: string
  state?: 'active' | 'hidden'
  mainIsEmpty?: boolean
  variantCount?: number
  labels?: { projectId: string; name: string; label: string; color: string }[]
}): LibraryTreeRow => ({
  kind: 'instruction',
  id: overrides.id,
  title: overrides.title,
  state: overrides.state ?? 'active',
  createdAt: '2026-11-20T00:00:01.000Z',
  updatedAt: '2026-11-21T00:00:02.000Z',
  variantCount: overrides.variantCount ?? 2,
  variants: [
    {
      id: `${overrides.id}-main`,
      name: 'Main',
      isMain: true,
      isEmpty: overrides.mainIsEmpty ?? false,
    },
    {
      id: `${overrides.id}-alt`,
      name: 'Strict',
      isMain: false,
      isEmpty: false,
    },
  ],
  labels: (overrides.labels ?? []).map((label) => ({
    ...label,
    variantId: `${overrides.id}-main`,
    mode: 'variant' as const,
  })),
})

const FILE_START: readonly LibraryTreeRow[] = [
  instruction({ id: 'i-0', title: 'Opens the file' }),
  heading('h-2', 'General', 2),
  instruction({ id: 'i-1', title: 'Under the top section' }),
  heading('h-3', 'Communication', 3),
  instruction({ id: 'i-2', title: 'Under the nested section' }),
]

// --- The unit battery ---

describe('mapServedTreeRows (T-444/D-403)', () => {
  it('derives the heading depth as level − 2 across the whole 2–6 range', () => {
    // The literal oracle table (§2's levels, the depths written out —
    // never the formula echoed): level 2→0, 3→1, 4→2, 5→3, 6→4.
    const world: readonly LibraryTreeRow[] = [
      heading('h-a', 'Two', 2),
      heading('h-b', 'Three', 3),
      heading('h-c', 'Four', 4),
      heading('h-d', 'Five', 5),
      heading('h-e', 'Six', 6),
    ]
    const rows = mapServedTreeRows(world)
    expect(rows.map((row) => (row.kind === 'heading' ? row.depth : null))).toEqual([0, 1, 2, 3, 4])
  })

  it('passes the D-199 skip pair verbatim — exactly the flagged rows carry it', () => {
    const world: readonly LibraryTreeRow[] = [
      heading('h-a', 'Two', 2),
      heading('h-b', 'Four', 4, true, 2),
      heading('h-c', 'Three', 3),
      heading('h-d', 'Six', 6, true, 3),
    ]
    const rows = mapServedTreeRows(world)
    const pairs = rows.map((row) =>
      row.kind === 'heading' ? ([row.levelSkipped === true, row.fromLevel ?? null] as const) : null,
    )
    expect(pairs).toEqual([
      [false, null],
      [true, 2],
      [false, null],
      [true, 3],
    ])
  })

  it('indents an instruction one step under its owner — the file-start case renders depth 0 (ALG-021)', () => {
    const rows = mapServedTreeRows(FILE_START)
    const depths = rows.map((row) => (row.kind === 'instruction' ? row.depth : null))
    // The written contract: the file-start instruction (before any
    // heading) renders 0; each following instruction is its nearest
    // heading above + 1 (0+1 under h-2, 1+1 under h-3).
    expect(depths).toEqual([0, null, 1, null, 2])
  })

  it('attributes an instruction to the NEAREST heading above it — a deeper heading re-owns without skipping', () => {
    // The ownership never skips over a nearer heading: after the
    // level-6 heading (depth 4) the instruction sits at 5 — even
    // though the whole chain above is shallower. The next file-start
    // analogy: a heading does not own backwards.
    const world: readonly LibraryTreeRow[] = [
      heading('h-a', 'Two', 2),
      heading('h-b', 'Six', 6),
      instruction({ id: 'i-a', title: 'Deep child' }),
      instruction({ id: 'i-b', title: 'Still its child' }),
    ]
    const rows = mapServedTreeRows(world)
    expect(rows.map((row) => (row.kind === 'instruction' ? row.depth : null))).toEqual([
      null,
      null,
      5,
      5,
    ])
  })

  it('carries the row ids verbatim — heading and instruction alike', () => {
    const rows = mapServedTreeRows(FILE_START)
    expect(rows.map((row) => row.id)).toEqual(['i-0', 'h-2', 'i-1', 'h-3', 'i-2'])
  })

  it('passes the LIB-001 facts verbatim — count, dates, and the labels with their projectId intact', () => {
    const rows = mapServedTreeRows([
      instruction({
        id: 'i-1',
        title: 'Chipped',
        variantCount: 7,
        labels: [{ projectId: 'p-1', name: 'parser-core', label: 'PARSER', color: 'red' }],
      }),
    ])
    const row = rows[0]!
    if (row.kind !== 'instruction') throw new Error('expected the instruction row')
    expect(row.variantCount).toBe(7)
    expect(row.createdAt).toBe('2026-11-20T00:00:01.000Z')
    expect(row.updatedAt).toBe('2026-11-21T00:00:02.000Z')
    // The chips pass structurally: the entry-point family's projectId
    // rides, and the label's own variant/mode facts stay on.
    expect(row.labels).toEqual([
      {
        projectId: 'p-1',
        name: 'parser-core',
        label: 'PARSER',
        color: 'red',
        variantId: 'i-1-main',
        mode: 'variant',
      },
    ])
    expect(row.mainVariantId).toBe('i-1-main')
  })

  it('marks the empty instruction off the wire isEmpty oracle and never renders text content (D-187)', () => {
    const rows = mapServedTreeRows([
      instruction({ id: 'i-full', title: 'Full' }),
      instruction({ id: 'i-empty', title: 'Empty main', mainIsEmpty: true }),
    ])
    const full = rows[0]!
    const empty = rows[1]!
    if (full.kind !== 'instruction' || empty.kind !== 'instruction') {
      throw new Error('expected instruction rows')
    }
    // The non-empty marker: `''` — nothing renders it (the tooltip's
    // mounted box fetches its own text by the id); the names ride.
    expect(full.text).toBe('')
    expect(full.mainVariantId).toBe('i-full-main')
    // The MAIN-009 arm: null dims the name and skips the tooltip
    // request — the wire's own D-13 verdict, never a client-side
    // content read.
    expect(empty.text).toBeNull()
    expect(empty.mainVariantId).toBe('i-empty-main')
  })

  it('maps the served state to the hidden flag and preserves the wire order', () => {
    const world: readonly LibraryTreeRow[] = [
      instruction({ id: 'i-a', title: 'First', state: 'active' }),
      instruction({ id: 'i-b', title: 'Second', state: 'hidden' }),
      heading('h-x', 'Between', 2),
      instruction({ id: 'i-c', title: 'Third', state: 'active' }),
    ]
    const rows = mapServedTreeRows(world)
    expect(rows.map((row) => (row.kind === 'instruction' ? row.hidden : null))).toEqual([
      false,
      true,
      null,
      false,
    ])
    expect(rows.map((row) => row.name)).toEqual(['First', 'Second', 'Between', 'Third'])
  })

  it('throws on a heading level outside the domain 2–6 (contract corruption)', () => {
    expect(() => mapServedTreeRows([heading('h-x', 'One', 1)])).toThrow(/2–6/)
    expect(() => mapServedTreeRows([heading('h-x', 'Seven', 7)])).toThrow(/2–6/)
  })

  it('throws on an instruction with no active main variant (DB-010 broken)', () => {
    const broken: LibraryTreeRow = {
      kind: 'instruction',
      id: 'i-x',
      title: 'No main',
      state: 'active',
      createdAt: '2026-11-20T00:00:01.000Z',
      updatedAt: '2026-11-20T00:00:01.000Z',
      variantCount: 0,
      variants: [],
      labels: [],
    }
    expect(() => mapServedTreeRows([broken])).toThrow(/no active main variant/)
  })
})

// --- The adoption oracle: the mapped rows through the REAL grid ---

/** The served column fixture (T-511): the store's ProjectColumn
 *  shape — the adoption world's columns are the SERVED feed, never a
 *  seed prop. */
const project = (id: string, name: string, label: string): ProjectColumn => ({
  id,
  name,
  label,
  color: 'red',
  status: 'ok',
  unavailableReason: null,
  dirty: false,
  externalChanged: false,
  fileDeleted: false,
  unwatchedReason: null,
  lastSyncedAt: null,
  syncedAt: null,
})

/** The served world the grid mounts: a skip-flagged nested heading
 *  and two instructions (one chipped and dated, one with an empty
 *  main — the MAIN-009 arm). */
const SERVED_WORLD: readonly LibraryTreeRow[] = [
  heading('h-root', 'General', 2),
  instruction({ id: 'i-named', title: 'Naming', variantCount: 3 }),
  heading('h-deep', 'Deep', 4, true, 2),
  instruction({
    id: 'i-chipped',
    title: 'Chipped',
    variantCount: 3,
    labels: [{ projectId: 'p-1', name: 'parser-core', label: 'PARSER', color: 'red' }],
  }),
  instruction({ id: 'i-empty', title: 'Empty main', mainIsEmpty: true, variantCount: 1 }),
]

const GRID_PROJECTS = [project('col-id-1', 'parser-core', 'PARSER')]

/** The served grid mount, shared by both grid describes (the selection
 *  battery reuses the adoption oracle's exact fixture). */
const mountedGrids: VueWrapper[] = []
afterEach(() => {
  for (const wrapper of mountedGrids.splice(0)) wrapper.unmount()
})

const mountServedGrid = (): { wrapper: VueWrapper; ui: MatrixUi } => {
  const owner = useMatrixUi()
  const rows = mapServedTreeRows(SERVED_WORLD)
  const wrapper = mount(MatrixGrid, {
    global: {
      plugins: [i18n, createPinia()],
      provide: {
        [matrixUiKey]: owner,
        // The rows carry ids: the fragments' mount contract demands
        // the actions provider (the T-173 loudness).
        [matrixActionsKey]: createMatrixActions(),
      },
    },
    props: {
      projects: GRID_PROJECTS,
      rows,
      assignments: noneAssignmentMatrix(
        rows,
        GRID_PROJECTS.map((p) => p.name),
      ),
    },
    attachTo: document.body,
  })
  mountedGrids.push(wrapper)
  return { wrapper, ui: owner }
}

describe('the served tree through the grid (the adoption oracle)', () => {
  it('renders the LIB-032 warning icon on exactly the skip-flagged heading (the card oracle)', () => {
    const { wrapper } = mountServedGrid()
    const warns = wrapper.findAll('.skip-warn')
    expect(warns).toHaveLength(1)
    // The served fromLevel interpolates into the parity string (the
    // label AND the title — the round-1 P2-1 pattern).
    expect(warns[0]!.attributes('title')).toContain('2')
    expect(warns[0]!.find('.visually-hidden').text()).toContain('2')
    // The unflagged heading renders none — the flag decides, never a
    // client-side gap walk (D-305 reading 2).
    const rootRow = wrapper.findAll('.grid-body .row-heading')[0]!
    expect(rootRow.find('.skip-warn').exists()).toBe(false)
  })

  it('renders the LIB-001 facts on the served instruction rows — count chip, dates, project chip, empty mark', () => {
    const { wrapper } = mountServedGrid()
    const rows = wrapper.findAll('.grid-body .row-instruction')
    const byName = (name: string): DOMWrapper<Element> =>
      rows.find((row) => row.text().includes(name))!
    // The count chip: the served variantCount (3 — the fallback list
    // never decides it).
    expect(byName('Chipped').find('.chip').text()).toBe('3')
    // The dates: `<time datetime>` IS the served ISO (the
    // deterministic oracle).
    const times = byName('Chipped').findAll('time.fact-date')
    expect(times.map((time: DOMWrapper<Element>) => time.attributes('datetime'))).toEqual([
      '2026-11-20T00:00:01.000Z',
      '2026-11-21T00:00:02.000Z',
    ])
    // The project chip: the served label verbatim (sr text = the
    // project name).
    const chip = byName('Chipped').find('.proj-chip')!
    expect(chip.find('.visually-hidden').text()).toBe('parser-core')
    // The MAIN-009 arm: the empty-mark and the dimmed name render on
    // the empty-main row; the chipped row renders neither.
    expect(byName('Empty main').find('.empty-mark').exists()).toBe(true)
    expect(byName('Empty main').find('.name-empty').exists()).toBe(true)
    expect(byName('Chipped').find('.empty-mark').exists()).toBe(false)
  })

  it('the collapse token is the served id — the caret writes it, the walk conceals by it (D-394)', async () => {
    const { wrapper, ui } = mountServedGrid()
    const deepCaret = wrapper
      .findAll('.grid-body .row-heading')
      .find((row) => row.text().includes('Deep'))!
      .find('.caret-btn')
    // The write: the set takes the DB-002 id — never the display name.
    await deepCaret.trigger('click')
    expect(ui.collapsedSectionIds.value.has('h-deep')).toBe(true)
    expect(ui.collapsedSectionIds.value.has('Deep')).toBe(false)
    // The read: the same token conceals the section's instructions.
    await deepCaret.trigger('click') // expand back
    expect(ui.collapsedSectionIds.value.has('h-deep')).toBe(false)
    ui.collapsedSectionIds.value = new Set(['h-deep'])
    await nextTick()
    await nextTick()
    const names = wrapper.findAll('.grid-body [role="row"]').map((row) => row.text())
    expect(names.some((text) => text.includes('Chipped'))).toBe(false)
    expect(names.some((text) => text.includes('General'))).toBe(true)
  })
})

describe('the row selection over the served tokens (T-453/D-428 — the bulk flow’s feed)', () => {
  const rowCheck = (wrapper: VueWrapper, name: string) => {
    const row = wrapper.findAll('[role="row"]').find((node) => node.text().includes(name))
    if (row === undefined) throw new Error(`no rendered row for ${name}`)
    return row.get<HTMLInputElement>('input.row-sel')
  }

  it('the checkbox writes the SERVED id — never the display name (the mutation pin)', async () => {
    const { wrapper, ui } = mountServedGrid()
    await rowCheck(wrapper, 'Naming').setValue(true)
    // The write lands the DB-002 id: the token the bulk flow's seam
    // resolves through byId. The display name must NOT be the token —
    // a name-token write would leave the real app's flow inert.
    expect(ui.selectedRowIds.value.has('i-named')).toBe(true)
    expect(ui.selectedRowIds.value.has('Naming')).toBe(false)
    expect([...ui.selectedRowIds.value]).toEqual(['i-named'])
    // Unchecking removes the id again.
    await rowCheck(wrapper, 'Naming').setValue(false)
    expect(ui.selectedRowIds.value.size).toBe(0)
  })

  it('the checked fact renders FROM the id — a name in the set checks no row', async () => {
    const { wrapper, ui } = mountServedGrid()
    ui.selectedRowIds.value = new Set(['i-chipped'])
    await nextTick()
    expect(rowCheck(wrapper, 'Chipped').element.checked).toBe(true)
    expect(rowCheck(wrapper, 'Naming').element.checked).toBe(false)
    // The vocabulary pin: the display name is not a token in the
    // served world — the same string that selected a seed row
    // selects nothing here.
    ui.selectedRowIds.value = new Set(['Chipped'])
    await nextTick()
    expect(rowCheck(wrapper, 'Chipped').element.checked).toBe(false)
  })

  it('select-all replaces the set with the VISIBLE rows’ served ids', async () => {
    const { wrapper, ui } = mountServedGrid()
    const box = wrapper.get<HTMLInputElement>('input[aria-label="Select all rows"]')
    // The header's own derivations over the tokens (the round-1 P2-1
    // pin): one id in the set → unchecked + indeterminate; the full
    // visible set → checked; empty → both false. A name-keyed
    // regression of either derivation leaves the header dead although
    // rows are selected.
    ui.selectedRowIds.value = new Set(['i-named'])
    await nextTick()
    expect(box.element.checked).toBe(false)
    expect(box.element.indeterminate).toBe(true)
    box.element.checked = true
    await box.trigger('change')
    // Every mapped instruction row's id, wholesale — never a name.
    expect([...ui.selectedRowIds.value]).toEqual(['i-named', 'i-chipped', 'i-empty'])
    for (const name of ['Naming', 'Chipped', 'Empty main']) {
      expect(rowCheck(wrapper, name).element.checked).toBe(true)
    }
    expect(box.element.indeterminate).toBe(false)
    expect(box.element.checked).toBe(true)
    // The clear arm empties the set and the header follows.
    box.element.checked = false
    await box.trigger('change')
    expect(ui.selectedRowIds.value.size).toBe(0)
    expect(box.element.checked).toBe(false)
    expect(box.element.indeterminate).toBe(false)
  })
})

describe('the served columns through the grid (T-511 — the column adoption oracle)', () => {
  it('the header renders the served column’s facts — label, name, and the never-synced sub-line', () => {
    const { wrapper } = mountServedGrid()
    const header = wrapper.get('.grid-head .c-proj')
    // The short label and the sr-only full name ride the column.
    expect(header.find('.proj-label').text()).toBe('PARSER')
    expect(header.find('.proj-name').text()).toBe('parser-core')
    // The fixture carries `lastSyncedAt: null` — OUT-020's no-fabricated
    // date: the clean column's sub-line is the fixed never-synced note.
    expect(header.find('.proj-sub').text()).toContain('no sync yet')
  })

  it('the header cell is draggable — the served id prop arms the column-drag seam (T-179)', () => {
    // The drag arm gates on the served id EXACTLY like the flows do:
    // an unfed header (the seed demo) renders draggable=false; the
    // store-fed column carries the id, so the attribute reads true.
    const header = mountServedGrid().wrapper.get('.grid-head .c-proj')
    expect(header.attributes('draggable')).toBe('true')
  })

  it('the filter conceals by the SERVED id — a display name conceals nothing (the mutation pin)', async () => {
    const { wrapper, ui } = mountServedGrid()
    ui.hiddenProjectIds.value = new Set(['col-id-1'])
    await nextTick()
    await nextTick()
    expect(wrapper.findAll('.grid-head .c-proj')).toHaveLength(0)
    // The vocabulary pin: the display name is not a token in the
    // served world — the string the seed world filtered by hides
    // nothing here.
    ui.hiddenProjectIds.value = new Set(['parser-core'])
    await nextTick()
    await nextTick()
    expect(wrapper.findAll('.grid-head .c-proj')).toHaveLength(1)
  })
})
