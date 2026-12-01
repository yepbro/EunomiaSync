// The library store's unit spec (T-154; the card's done-when: "юнит-
// тесты store на моках"). Vitest runs against the mock IPC backend
// (vite.config.ts's env), so `ipc.commands` IS the mock here; the
// world is stated per test through the mock state's rows (the §5.7
// posture: the test owns the facts, no fixture baseline leaks in).
//
// The oracles: the seed's own cell-state names (§11.2), the flags the
// wire serves (LIB-014's `is_empty` computed by the mock's ALG-002
// twin — the store never derives emptiness itself), MAIN-007's
// clearing rule, DB-014's never-label rule, and the D-272 spy-trap
// rule (every mockImplementation here returns canned values or a
// captured-before-spy original — a mockImplementation that re-enters
// its own spy is an endless microtask chain; none of these do).
//
// This domain has NO events seam (the store's own reading, recorded in
// DECISIONS.md): library and assignment state changes only through
// this store's write commands, so there is no bus to wire and the
// load machinery is the generation gate alone — pinned with canned
// answers, not world timing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ipc } from '../../ipc'
import type { LibraryGetResultWire, ProjectLabelEntry } from '../../ipc/contract'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import { FIXTURE_PROFILE_M, type FixtureProfile } from '../../ipc/fixtures/generator'
import { useProjectsStore } from '../projects/store'
import { useLibraryStore } from './store'
import type { LibraryInstructionRow } from './types'

/** A small pinned world: 4 projects (last one archived), 3
 * instructions with two variants each, NO pre-seeded assignments —
 * every test states its own pairs (the §5.7 posture). */
const PROFILE: FixtureProfile = {
  seed: 22,
  projects: 4,
  instructions: 3,
  headings: 1,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 2,
  exclusions: 2,
}

/** The mock's active projects, in `sort_order` — the column order. */
function activeProjectsInOrder() {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** The first instruction row of the world. */
function someInstruction() {
  const row = mockState().library.find((item) => item.kind === 'instruction')
  if (!row || row.kind !== 'instruction') throw new Error('world has no instruction row')
  return row
}

/** The world's first heading row. */
function someHeading() {
  const row = mockState().library.find((item) => item.kind === 'heading')
  if (!row || row.kind !== 'heading') throw new Error('world has no heading row')
  return row
}

/** The id of the world's first active project. */
function someProjectId(): string {
  const row = activeProjectsInOrder()[0]
  if (!row) throw new Error('world has no active project')
  return row.id
}

/**
 * A canned `library_get` answer with one instruction row — the
 * generation-gate tests' driver (canned answers, not world timing;
 * the labels parameter lets a test state the label set).
 */
function cannedInstructionAnswer(
  title: string,
  labels: ProjectLabelEntry[] = [],
): LibraryGetResultWire {
  return {
    tree: [
      {
        kind: 'instruction',
        id: '0197c0b3-0000-7000-8000-000000000001',
        title,
        state: 'active',
        variant_count: 1,
        created_at: '2026-11-28T10:00:00.000Z',
        updated_at: '2026-11-28T10:00:00.000Z',
        variants: [
          {
            id: '0197c0b2-0000-7000-8000-000000000001',
            name: 'Main',
            is_main: true,
            is_empty: false,
          },
        ],
        project_labels: labels,
      },
    ],
    hidden_count: 0,
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  // A spy on the facade restores (vitest's per-test hygiene).
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// load — the widened read, the failure arms, the generation gate
// ---------------------------------------------------------------------------

describe('useLibraryStore.load', () => {
  it('serves the tree in wire order, mapped to view-models, hidden rows included', async () => {
    const store = useLibraryStore()
    expect(store.loaded).toBe(false)

    // The stated world: one instruction hidden, one variant empty.
    const instruction = someInstruction()
    instruction.state = 'hidden'
    instruction.variants[0]!.content = '   '
    const heading = someHeading()

    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    // The wire order IS the contract (§7.3) — position order here.
    const expectedIds = [...mockState().library]
      .sort((a, b) => a.position - b.position)
      .map((row) => row.id)
    expect(store.rows.map((row) => row.id)).toEqual(expectedIds)
    // The view-model, not the wire row: the widening serves the hidden
    // row (the D-14 toggle filters client-side), and the answer's
    // hidden_count rides along — never recounted.
    expect(store.hiddenCount).toBe(1)
    const hiddenRow = store.byId.get(instruction.id)
    if (hiddenRow?.kind !== 'instruction') throw new Error('expected the instruction row')
    expect(hiddenRow.state).toBe('hidden')
    expect(heading.title.length).toBeGreaterThan(0)
    // The emptiness FLAG through the real mock read (ALG-002's twin
    // decided it; the store repeats the verdict).
    expect(hiddenRow.variants[0]?.isEmpty).toBe(true)
    expect(hiddenRow.variants[1]?.isEmpty).toBe(false)
  })

  it('a failed read keeps the last good tree and records the envelope', async () => {
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    vi.spyOn(ipc.commands, 'libraryGet').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'errors.db_corrupt', { detail: 'db read failed' }),
    )
    await store.load()

    expect(JSON.stringify(store.rows)).toBe(before)
    expect(store.loadFailed).toBe(true)
    expect(store.loaded).toBe(true)
    expect(store.loadError?.code).toBe('E_DB_CORRUPT')
    expect(store.loadError?.params).toEqual({ detail: 'db read failed' })
  })

  it('a rejection that is not an envelope marks the failure without pretending', async () => {
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    vi.spyOn(ipc.commands, 'libraryGet').mockRejectedValueOnce({ not: 'an envelope' })
    await store.load()

    expect(JSON.stringify(store.rows)).toBe(before)
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('the newest generation installs — a superseded read never buries it', async () => {
    // Canned answers, not world timing: read A answers the stale tree
    // and settles LAST; read B answers the fresh one and settles
    // first. Without the generation gate, A's late install would bury
    // B's newer one.
    const stale: LibraryGetResultWire = cannedInstructionAnswer('Old title')
    const fresh: LibraryGetResultWire = cannedInstructionAnswer('New title')
    let releaseStale!: (value: LibraryGetResultWire) => void
    const staleGate = new Promise<LibraryGetResultWire>((resolve) => {
      releaseStale = resolve
    })
    let call = 0
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation(() => {
      call++
      return call === 1 ? staleGate : Promise.resolve(fresh)
    })

    const store = useLibraryStore()
    const first = store.load()
    const second = store.load()
    await second
    expect(store.rows[0]?.title).toBe('New title')
    releaseStale(stale)
    await first

    expect(store.rows[0]?.title).toBe('New title')
  })

  it('a committed write is newer than an in-flight read — the fold survives', async () => {
    // A read that took its picture BEFORE the write sits in flight
    // while the write commits and folds. When it settles LAST, its
    // install must skip — a pre-write snapshot reverting the fold is
    // the round-1 P2 bug. The stale payload is a REAL pre-write answer
    // (captured before the spy; the spy's chained calls go through the
    // original too — D-272's self-re-entry trap).
    const real = ipc.commands.libraryGet
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])

    const instruction = someInstruction()
    const projectId = someProjectId()
    const mainCell = {
      state: 'main',
      variantId: instruction.variants[0]!.id,
      isEmpty: false,
    }

    const preWrite = await real(true)
    let releasePreWrite!: (value: LibraryGetResultWire) => void
    const gate = new Promise<LibraryGetResultWire>((resolve) => {
      releasePreWrite = resolve
    })
    let gated = true
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      if (gated) {
        gated = false
        return gate
      }
      return real(includeHidden)
    })

    const inFlight = store.load() // holds the pre-write picture
    const outcome = await store.setAssignment(projectId, instruction.id, true, null)
    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual(mainCell)

    releasePreWrite(preWrite)
    await inFlight

    expect(store.cellFor(instruction.id, projectId)).toEqual(mainCell)
    // The stale install skipped: the row still carries the folded label.
    const row = store.byId.get(instruction.id)
    const labels = row?.kind === 'instruction' ? row.labels : []
    expect(labels.some((label) => label.projectId === projectId)).toBe(true)
  })

  it("a superseded failure cannot overwrite a newer success's flags", async () => {
    // The generation gate covers the FLAGS too, not just the rows: an
    // older read that fails after a newer read succeeded must not
    // paint loadFailed/loadError over the good state.
    const store = useLibraryStore()
    await store.load() // a good state stands first

    const real = ipc.commands.libraryGet
    let call = 0
    let releaseFailure!: (reason?: unknown) => void
    const failureGate = new Promise<LibraryGetResultWire>((_resolve, reject) => {
      releaseFailure = reject
    })
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      call++
      return call === 1 ? failureGate : real(includeHidden)
    })

    const failing = store.load() // the older generation, holds the gate
    const success = store.load() // the newer generation, real answer
    await success
    expect(store.loadFailed).toBe(false)

    releaseFailure(mockAppError('E_DB_CORRUPT', 'errors.db_corrupt', { detail: 'late failure' }))
    await failing

    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.rows.length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// setAssignment — the single-cell write and its fold
// ---------------------------------------------------------------------------

describe('useLibraryStore.setAssignment', () => {
  it('creates the main cell through the fold, at the column order position', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()

    // The oracle must discriminate sort_order from id order: reorder
    // the world's columns BEFORE either store reads (LIB-001 follows
    // sort_order, never the id sort; the fixture's id order would
    // otherwise coincide with it).
    const worldColumns = activeProjectsInOrder()
    worldColumns[2]!.sortOrder = 1
    worldColumns[0]!.sortOrder = 2
    worldColumns[1]!.sortOrder = 3

    await Promise.all([store.load(), projects.load()])

    const instruction = someInstruction()
    const columns = activeProjectsInOrder()
    const [first, middle, last] = columns
    const mainId = instruction.variants[0]!.id

    // Assign in SHUFFLED column order: the fold must keep the labels
    // in the projects' own sort_order whatever the write order was.
    const outcome = await store.setAssignment(middle!.id, instruction.id, true, null)
    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, middle!.id)).toEqual({
      state: 'main',
      variantId: mainId,
      isEmpty: false,
    })
    await store.setAssignment(last!.id, instruction.id, true, null)
    await store.setAssignment(first!.id, instruction.id, true, null)

    // The label sits on the instruction row with the chip facts the
    // projects store serves, at the projects' own column order — which
    // is the REORDERED one, not the id order.
    const row = store.byId.get(instruction.id)
    expect(row?.kind).toBe('instruction')
    const labels = row?.kind === 'instruction' ? row.labels : []
    expect(labels.map((label) => label.projectId)).toEqual([
      worldColumns[2]!.id,
      worldColumns[0]!.id,
      worldColumns[1]!.id,
    ])
    const placed = labels.find((label) => label.projectId === middle!.id)
    expect(placed?.name).toBe(middle!.name)
    expect(placed?.label).toBe(middle!.label)
    expect(placed?.color).toBe(middle!.color)
    expect(placed?.mode).toBe('variant')
    expect(placed?.variantId).toBe(mainId)
  })

  it('re-points to a named variant (main → variant)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()
    const otherId = instruction.variants[1]!.id

    await store.setAssignment(projectId, instruction.id, true, null)
    const outcome = await store.setAssignment(projectId, instruction.id, true, otherId)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'variant',
      variantId: otherId,
      isEmpty: false,
    })
  })

  it('carries the emptiness flag of the assigned variant through the FOLD (LIB-014)', async () => {
    // The world is stated BEFORE the read (the store's row variants
    // must already carry the flag) and the projects store is warm —
    // the fold places the label itself; the read-count pin proves no
    // fallback reload supplied the answer. The chained call goes
    // through the ORIGINAL captured before the spy (D-272's trap).
    const instruction = someInstruction()
    instruction.variants[1]!.content = ''
    const projectId = someProjectId()
    const emptyId = instruction.variants[1]!.id

    const real = ipc.commands.libraryGet
    let reads = 0
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      reads++
      return real(includeHidden)
    })
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    expect(reads).toBe(1)

    const outcome = await store.setAssignment(projectId, instruction.id, true, emptyId)

    expect(outcome).toEqual({ ok: true })
    expect(reads).toBe(1)
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'variant',
      variantId: emptyId,
      isEmpty: true,
    })
  })

  it('clears the cell — a null record removes the label', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()

    await store.setAssignment(projectId, instruction.id, true, null)
    expect(store.cellFor(instruction.id, projectId)).not.toEqual({ state: 'none' })

    const outcome = await store.setAssignment(projectId, instruction.id, false, null)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({ state: 'none' })
    const row = store.byId.get(instruction.id)
    const labels = row?.kind === 'instruction' ? row.labels : []
    expect(labels.some((label) => label.projectId === projectId)).toBe(false)
  })

  it('a custom cell is a no-op without an explicit variant id', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()

    await store.setAssignmentCustom(projectId, instruction.id, 'custom text', 'replace')
    expect(store.cellFor(instruction.id, projectId)).toEqual({ state: 'custom', mode: 'replace' })

    const outcome = await store.setAssignment(projectId, instruction.id, true, null)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({ state: 'custom', mode: 'replace' })
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.rows)

    const outcome = await store.setAssignment('no-such-project', instruction.id, true, null)

    expect(outcome.ok).toBe(false)
    expect(outcome.ok ? null : outcome.error?.code).toBe('E_VALIDATION')
    expect(JSON.stringify(store.rows)).toBe(before)
  })

  it('a fold the projects store cannot place falls back to a reload', async () => {
    // The projects store stays cold: the fold has no chip facts, so
    // the store reloads — and the read's labels are already correct.
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()
    const world = activeProjectsInOrder().find((row) => row.id === projectId)

    const outcome = await store.setAssignment(projectId, instruction.id, true, null)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'main',
      variantId: instruction.variants[0]!.id,
      isEmpty: false,
    })
    const row = store.byId.get(instruction.id)
    const labels = row?.kind === 'instruction' ? row.labels : []
    const placed = labels.find((label) => label.projectId === projectId)
    expect(placed?.name).toBe(world?.name)
  })

  it('a write to an archived project never labels (DB-014) — the reload trues it', async () => {
    const store = useLibraryStore()
    await store.load()
    const archived = mockState().projects.find((row) => row.state === 'archived')
    if (!archived) throw new Error('world has no archived project')
    const instruction = someInstruction()

    const outcome = await store.setAssignment(archived.id, instruction.id, true, null)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, archived.id)).toEqual({ state: 'none' })
  })
})

// ---------------------------------------------------------------------------
// setAssignmentCustom — the custom-text write (MAIN-007 / MAIN-034)
// ---------------------------------------------------------------------------

describe('useLibraryStore.setAssignmentCustom', () => {
  it('sets a replace cell', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()

    const outcome = await store.setAssignmentCustom(
      projectId,
      instruction.id,
      'the text',
      'replace',
    )

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({ state: 'custom', mode: 'replace' })
  })

  it('sets an extend cell with its base variant (MAIN-034)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()
    const mainId = instruction.variants[0]!.id

    const outcome = await store.setAssignmentCustom(
      projectId,
      instruction.id,
      'plus this',
      'extend',
    )

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'custom',
      mode: 'extend',
      baseVariantId: mainId,
      baseIsEmpty: false,
    })
  })

  it('folds a custom write through the warm projects store (no second read)', async () => {
    // With the projects store warm the fold can place the label — the
    // round-1 P3 gap: every arm, not only the variant one, must fold
    // without falling back to a reload. The chained call goes through
    // the ORIGINAL captured before the spy (D-272's trap rule); the
    // count pins the fold path against the fallback.
    const real = ipc.commands.libraryGet
    let reads = 0
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      reads++
      return real(includeHidden)
    })
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    expect(reads).toBe(1)

    const instruction = someInstruction()
    const projectId = someProjectId()
    const mainId = instruction.variants[0]!.id

    const outcome = await store.setAssignmentCustom(
      projectId,
      instruction.id,
      'plus this',
      'extend',
    )

    expect(outcome).toEqual({ ok: true })
    expect(reads).toBe(1)
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'custom',
      mode: 'extend',
      baseVariantId: mainId,
      baseIsEmpty: false,
    })
    const row = store.byId.get(instruction.id)
    const labels = row?.kind === 'instruction' ? row.labels : []
    const placed = labels.find((label) => label.projectId === projectId)
    expect(placed?.mode).toBe('extend')
    expect(placed?.variantId).toBe(mainId)
  })

  it('clearing assigns the main variant back (MAIN-007)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()
    const mainId = instruction.variants[0]!.id

    await store.setAssignmentCustom(projectId, instruction.id, 'the text', 'replace')
    const outcome = await store.setAssignmentCustom(projectId, instruction.id, null, null)

    expect(outcome).toEqual({ ok: true })
    expect(store.cellFor(instruction.id, projectId)).toEqual({
      state: 'main',
      variantId: mainId,
      isEmpty: false,
    })
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.rows)

    const outcome = await store.setAssignmentCustom(
      'no-such-project',
      instruction.id,
      'x',
      'replace',
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.ok ? null : outcome.error?.code).toBe('E_VALIDATION')
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// assignmentsBulk — the bulk write reloads (the answer names no records)
// ---------------------------------------------------------------------------

describe('useLibraryStore.assignmentsBulk', () => {
  it("creates the selection's cells through the reload and carries the answer", async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const columns = activeProjectsInOrder()
    const first = columns[0]!
    const second = columns[1]!

    const outcome = await store.assignmentsBulk([instruction.id], [first.id, second.id], true, null)

    expect(outcome.ok).toBe(true)
    expect(outcome.ok ? outcome.result.changed : 0).toBe(2)
    expect(outcome.ok ? outcome.result.alreadyAssigned : []).toEqual([])
    expect(store.cellFor(instruction.id, first.id)).toEqual({
      state: 'main',
      variantId: instruction.variants[0]!.id,
      isEmpty: false,
    })
    expect(store.cellFor(instruction.id, second.id)).toEqual({
      state: 'main',
      variantId: instruction.variants[0]!.id,
      isEmpty: false,
    })
  })

  it('a bulk clear never rewrites a custom cell (MAIN-007/MAIN-034)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const projectId = someProjectId()

    await store.setAssignmentCustom(projectId, instruction.id, 'keep me', 'replace')
    const outcome = await store.assignmentsBulk([instruction.id], [projectId], false, null)

    expect(outcome.ok).toBe(true)
    const already = outcome.ok ? outcome.result.alreadyAssigned : []
    expect(already).toContainEqual({ projectId: projectId, instructionId: instruction.id })
    expect(store.cellFor(instruction.id, projectId)).toEqual({ state: 'custom', mode: 'replace' })
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.rows)

    const outcome = await store.assignmentsBulk([instruction.id], ['no-such-project'], true, null)

    expect(outcome.ok).toBe(false)
    expect(outcome.ok ? null : outcome.error?.code).toBe('E_VALIDATION')
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// createVariant / setVariantMain — the variant commands and their folds
// (T-193; the family answers its own records, D-283's triage, and the
// store folds them per the D-277 posture)
// ---------------------------------------------------------------------------

/** The instruction's first non-main variant row (the mock world's). */
function someAlternative(instruction: ReturnType<typeof someInstruction>) {
  const variant = instruction.variants.find((candidate) => !candidate.isMain)
  if (variant === undefined) throw new Error('world instruction has no alternative variant')
  return variant
}

/** The store's view-model row of the instruction (mapped, by id). */
function storeInstruction(store: ReturnType<typeof useLibraryStore>, id: string) {
  const row = store.byId.get(id)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left the tree')
  return row
}

describe('useLibraryStore.createVariant', () => {
  it('the empty arm folds the created row into the tree — the answer id, not main, empty', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = storeInstruction(store, instruction.id).variants.length

    const outcome = await store.createVariant(instruction.id, 'Variant 9', 'empty')

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const row = storeInstruction(store, instruction.id)
    expect(row.variants.length).toBe(before + 1)
    expect(row.variantCount).toBe(row.variants.length)
    const created = row.variants[row.variants.length - 1]
    expect(created?.id).toBe(outcome.variantId)
    expect(created?.name).toBe('Variant 9')
    expect(created?.isMain).toBe(false)
    // The empty arm stores '' — the trivially-empty verdict.
    expect(created?.isEmpty).toBe(true)
  })

  it('the copy_main arm inherits the CURRENT main emptiness flag — both crossings', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()

    // Arm 1: the world's mains are filled — the copy is not empty.
    const filled = await store.createVariant(instruction.id, 'Copy of filled', 'copy_main')
    expect(filled.ok).toBe(true)
    expect(storeInstruction(store, instruction.id).variants.slice(-1)[0]?.isEmpty).toBe(false)

    // Arm 2: the main emptied behind the last read (through the mock's
    // own update — an empty variant is a legal stored state), the
    // copy inherits the EMPTY verdict.
    const main = instruction.variants[0]!
    await ipc.commands.variantUpdate(main.id, null, '')
    await store.load()
    const emptied = await store.createVariant(instruction.id, 'Copy of empty', 'copy_main')
    expect(emptied.ok).toBe(true)
    expect(storeInstruction(store, instruction.id).variants.slice(-1)[0]?.isEmpty).toBe(true)
  })

  it('a committed create is newer than an in-flight read — the fold survives', async () => {
    // The setAssignment generation pin's variant twin: a read holding
    // a pre-write snapshot must not bury the created row when it
    // settles last (the stale payload is a REAL pre-write answer,
    // captured before the spy — D-272's trap).
    const real = ipc.commands.libraryGet
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()

    const preWrite = await real(true)
    let releasePreWrite!: (value: LibraryGetResultWire) => void
    const gate = new Promise<LibraryGetResultWire>((resolve) => {
      releasePreWrite = resolve
    })
    let gated = true
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      if (gated) {
        gated = false
        return gate
      }
      return real(includeHidden)
    })

    const inFlight = store.load() // holds the pre-write picture
    const outcome = await store.createVariant(instruction.id, 'Late add', 'empty')
    expect(outcome.ok).toBe(true)
    expect(storeInstruction(store, instruction.id).variants.slice(-1)[0]?.name).toBe('Late add')

    releasePreWrite(preWrite)
    await inFlight

    // The stale install skipped: the created row still stands.
    expect(storeInstruction(store, instruction.id).variants.slice(-1)[0]?.name).toBe('Late add')
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.rows)

    // 'Main' is taken (NOCASE): the command's own uniqueness refusal.
    const outcome = await store.createVariant(instruction.id, 'Main', 'empty')

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.message_key).toBe('errors.validation')
    expect(error?.params['field']).toBe('variant_name')
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

describe('useLibraryStore.setVariantMain', () => {
  it('the fold moves the flag — the promoted row up, every sibling down (DB-010)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const promoted = someAlternative(instruction)
    const oldMain = instruction.variants[0]!

    const outcome = await store.setVariantMain(promoted.id)

    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id)
    const mainFlags = row.variants.filter((variant) => variant.isMain)
    expect(mainFlags).toHaveLength(1)
    expect(mainFlags[0]?.id).toBe(promoted.id)
    expect(row.variants.find((variant) => variant.id === oldMain.id)?.isMain).toBe(false)
  })

  it('re-promoting the current main is the wire no-op — the fold is idempotent', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const main = instruction.variants[0]!
    const before = JSON.stringify(store.byId.get(instruction.id))

    const outcome = await store.setVariantMain(main.id)

    expect(outcome).toEqual({ ok: true })
    expect(JSON.stringify(store.byId.get(instruction.id))).toBe(before)
  })

  it('the LIB-036 refusal surfaces as the typed envelope naming id — nothing written', async () => {
    // The defensive surface behind the editor's disabled star (the
    // D-237 shape): an empty variant cannot be promoted; the envelope
    // names `id`, and the tree keeps its flags.
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.byId.get(instruction.id))
    const created = await ipc.commands.variantCreate(instruction.id, 'Blank', 'empty')

    const outcome = await store.setVariantMain(created.id)

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.message_key).toBe('errors.validation')
    expect(error?.params['field']).toBe('id')
    expect(error?.params['value']).toBe(created.id)
    expect(error?.params['reason']).toBe('an empty variant cannot be made the main variant')
    expect(JSON.stringify(store.byId.get(instruction.id))).toBe(before)
  })
})

describe('useLibraryStore.deleteVariant (T-194)', () => {
  /** Seeds one plain assignment on the given variant (the mock's own
   * command — the labels the fold moves are real served facts). */
  async function assign(projectId: string, instructionId: string, variantId: string | null) {
    await ipc.commands.assignmentSet(projectId, instructionId, true, variantId)
  }

  it('the send carries the null replacement; the fold removes the row, keeps the count in step, and re-points the moved labels to the main', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const main = instruction.variants.find((variant) => variant.isMain)!
    const alt = someAlternative(instruction)
    const projects = activeProjectsInOrder()
    await assign(projects[0]!.id, instruction.id, alt.id)
    await assign(projects[1]!.id, instruction.id, alt.id)
    await assign(projects[2]!.id, instruction.id, main.id) // the untouched control
    await store.load()

    // D-272: the spy records the wire call and delegates to the
    // captured original — the fold consumes the REAL answer.
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    const outcome = await store.deleteVariant(alt.id)

    // LIB-023/D-125-C3: the UI's null replacement — the main is the
    // destination (the read lines' oracle, the bindings contract).
    expect(calls).toEqual([{ id: alt.id, replacement: null }])
    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id)
    expect(row.variants.map((variant) => variant.id)).toEqual([main.id])
    expect(row.variantCount).toBe(1)
    // The moved labels re-point to the main; the control label is
    // untouched; the chip facts ride through.
    const moved = row.labels.filter(
      (label) => label.projectId === projects[0]!.id || label.projectId === projects[1]!.id,
    )
    expect(moved.map((label) => label.variantId)).toEqual([main.id, main.id])
    expect(moved.map((label) => label.projectId)).toEqual([projects[0]!.id, projects[1]!.id])
    expect(row.labels.find((label) => label.projectId === projects[2]!.id)?.variantId).toBe(main.id)
    // The matrix derivation follows: a moved plain target reads as the
    // main state (cellFromLabel over the re-pointed label). The flag is
    // the store row's own view-model fact.
    const servedMain = row.variants.find((variant) => variant.id === main.id)!
    expect(store.cellFor(instruction.id, projects[0]!.id)).toEqual({
      state: 'main',
      variantId: main.id,
      isEmpty: servedMain.isEmpty,
    })
  })

  it("an extend cell's base moves with the deletion — the mode and the supplement stay (DB-012/MAIN-034)", async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const main = instruction.variants.find((variant) => variant.isMain)!
    const alt = someAlternative(instruction)
    const project = activeProjectsInOrder()[0]!
    // The extend cell's base is the variant the cell holds when "+"
    // was pressed (MAIN-034) — assign first, then setCustom extend.
    await assign(project.id, instruction.id, alt.id)
    await ipc.commands.assignmentSetCustom(project.id, instruction.id, 'supplement text', 'extend')
    await store.load()
    expect(
      storeInstruction(store, instruction.id).labels.find((label) => label.projectId === project.id)
        ?.mode,
    ).toBe('extend')

    const outcome = await store.deleteVariant(alt.id)

    expect(outcome).toEqual({ ok: true })
    const label = storeInstruction(store, instruction.id).labels.find(
      (label) => label.projectId === project.id,
    )
    expect(label?.variantId).toBe(main.id)
    expect(label?.mode).toBe('extend')
    // The cell keeps the extend shape over the new base; the flag is
    // the store row's own view-model fact.
    const servedMain = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === main.id,
    )!
    expect(store.cellFor(instruction.id, project.id)).toEqual({
      state: 'custom',
      mode: 'extend',
      baseVariantId: main.id,
      baseIsEmpty: servedMain.isEmpty,
    })
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    // The real command's own unknown-id refusal (the defensive surface
    // behind the disabled button; the LIB-025 shape reads the same).
    const outcome = await store.deleteVariant('no-such-variant-id')

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.message_key).toBe('errors.validation')
    expect(error?.params['field']).toBe('id')
    expect(JSON.stringify(store.rows)).toBe(before)
  })

  it('a record the tree cannot place takes the gated reload — the read is the truth', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    // A variant added behind the tree's back: only a reload can serve it.
    await ipc.commands.variantCreate(instruction.id, 'Behind the back', 'empty')

    const record = {
      id: 'no-such-variant-id',
      instruction_id: instruction.id,
      name: 'Ghost',
      content: '',
      is_main: false,
      state: 'deleted',
      created_at: '2026-11-28T10:00:00.000Z',
      updated_at: '2026-11-28T10:00:00.000Z',
      deleted_at: null,
    }
    vi.spyOn(ipc.commands, 'variantDelete').mockResolvedValueOnce(record)

    const outcome = await store.deleteVariant(record.id)

    expect(outcome).toEqual({ ok: true })
    // The reload ran: the behind-the-back row is served.
    expect(
      storeInstruction(store, instruction.id).variants.some(
        (variant) => variant.name === 'Behind the back',
      ),
    ).toBe(true)
  })

  it('a committed delete is newer than an in-flight read — the fold survives', async () => {
    // The createVariant generation pin's twin: a read holding a
    // pre-write snapshot must not resurrect the deleted row when it
    // settles last (the stale payload is a REAL pre-write answer,
    // captured before the spy — D-272's trap).
    const real = ipc.commands.libraryGet
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const alt = someAlternative(instruction)

    const preWrite = await real(true)
    let releasePreWrite!: (value: LibraryGetResultWire) => void
    const gate = new Promise<LibraryGetResultWire>((resolve) => {
      releasePreWrite = resolve
    })
    let gated = true
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      if (gated) {
        gated = false
        return gate
      }
      return real(includeHidden)
    })

    const inFlight = store.load() // holds the pre-write picture
    const outcome = await store.deleteVariant(alt.id)
    expect(outcome).toEqual({ ok: true })
    expect(storeInstruction(store, instruction.id).variants.some((v) => v.id === alt.id)).toBe(
      false,
    )

    releasePreWrite(preWrite)
    await inFlight

    // The stale install skipped: the row stays gone.
    expect(storeInstruction(store, instruction.id).variants.some((v) => v.id === alt.id)).toBe(
      false,
    )
  })
})

describe('useLibraryStore.updateInstruction (T-192)', () => {
  it('the rename folds the answered row at its position — title, variants and labels kept', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const index = store.rows.findIndex((row) => row.id === instruction.id)
    const before = storeInstruction(store, instruction.id)
    const variants = JSON.stringify(before.variants)
    const labels = JSON.stringify(before.labels)

    const outcome = await store.updateInstruction(instruction.id, '  Renamed rule  ')

    expect(outcome).toEqual({ ok: true })
    const rows = store.rows
    expect(rows.findIndex((row) => row.id === instruction.id)).toBe(index)
    const after = storeInstruction(store, instruction.id)
    // The stored (trimmed) name — the command's own trim, folded back.
    expect(after.title).toBe('Renamed rule')
    expect(JSON.stringify(after.variants)).toBe(variants)
    expect(JSON.stringify(after.labels)).toBe(labels)
  })

  it('the verified no-op answers the unchanged row — the fold converges to the same bytes', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.byId.get(instruction.id))

    const outcome = await store.updateInstruction(instruction.id, instruction.title)

    expect(outcome).toEqual({ ok: true })
    expect(JSON.stringify(store.byId.get(instruction.id))).toBe(before)
  })

  it('a committed rename is newer than an in-flight read — the fold survives', async () => {
    // The generation pin's instruction_update twin (the D-272 trap):
    // a read holding a pre-write snapshot must not bury the rename
    // when it settles last. The stale payload is a REAL pre-write
    // answer captured before the spy.
    const real = ipc.commands.libraryGet
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()

    const preWrite = await real(true)
    let releasePreWrite!: (value: LibraryGetResultWire) => void
    const gate = new Promise<LibraryGetResultWire>((resolve) => {
      releasePreWrite = resolve
    })
    let gated = true
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      if (gated) {
        gated = false
        return gate
      }
      return real(includeHidden)
    })

    const inFlight = store.load() // holds the pre-write picture
    const outcome = await store.updateInstruction(instruction.id, 'Late rename')
    expect(outcome).toEqual({ ok: true })
    expect(storeInstruction(store, instruction.id).title).toBe('Late rename')

    releasePreWrite(preWrite)
    await inFlight

    // The stale install skipped: the renamed title still stands.
    expect(storeInstruction(store, instruction.id).title).toBe('Late rename')
  })

  it('a refusal returns the envelope naming the field and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const before = JSON.stringify(store.rows)

    // A NOCASE twin among the visible instructions: the command's own
    // uniqueness refusal.
    const first = store.rows.find(
      (row): row is LibraryInstructionRow =>
        row.kind === 'instruction' && row.id !== instruction.id,
    )
    if (first === undefined) throw new Error('world has one instruction row only')
    const outcome = await store.updateInstruction(instruction.id, first.title.toUpperCase())

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.params['field']).toBe('name')
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

describe('useLibraryStore.hideInstruction / restoreInstruction (T-182)', () => {
  it('the hide folds the answered row at its position — state hidden, facts kept, the served count +1', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const index = store.rows.findIndex((row) => row.id === instruction.id)
    const before = storeInstruction(store, instruction.id)
    const variants = JSON.stringify(before.variants)
    // The stated world gains one real assignment (the review r1 P3-3
    // fix: the DB-013 keep must be EXERCISED, not vacuous — the
    // default PROFILE seeds none): the label rides the hidden row.
    const project = activeProjectsInOrder()[0]
    mockState().assignments.push({
      projectId: project.id,
      instructionId: instruction.id,
      target: { kind: 'variant', value: instruction.variants[0]?.id ?? '' },
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    })
    await store.load()
    expect(storeInstruction(store, instruction.id).labels).toHaveLength(1)
    // The stated base: the default world serves no hidden rows
    // (the generator's every-13th rule needs 13 instructions).
    expect(store.hiddenCount).toBe(0)

    const outcome = await store.hideInstruction(instruction.id)

    expect(outcome).toEqual({ ok: true })
    const rows = store.rows
    expect(rows.findIndex((row) => row.id === instruction.id)).toBe(index)
    const after = storeInstruction(store, instruction.id)
    expect(after.state).toBe('hidden')
    // DB-013's keep: the variants AND the assignment label ride the
    // hidden row (a fold that dropped labels cannot pass this).
    expect(after.title).toBe(before.title)
    expect(JSON.stringify(after.variants)).toBe(variants)
    expect(after.labels).toHaveLength(1)
    expect(after.labels[0]?.projectId).toBe(project.id)
    // The count fold (D-334): the record's own flip moves the SERVED
    // number — +1 — never a client recount of the rows.
    expect(store.hiddenCount).toBe(1)
  })

  it('the restore folds the row back — state active, labels riding, the served count −1', async () => {
    const store = useLibraryStore()
    await store.load()
    // The stated world: the row stands hidden (the §5.7 posture —
    // the test owns the facts) WITH one real assignment (the r1 P3-3
    // fix — the riding label must be exercised), so the store serves
    // it hidden and labeled.
    const instruction = someInstruction()
    instruction.state = 'hidden'
    const project = activeProjectsInOrder()[0]
    mockState().assignments.push({
      projectId: project.id,
      instructionId: instruction.id,
      target: { kind: 'variant', value: instruction.variants[0]?.id ?? '' },
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    })
    await store.load()
    const before = storeInstruction(store, instruction.id)
    expect(before.state).toBe('hidden')
    expect(before.labels).toHaveLength(1)
    expect(store.hiddenCount).toBe(1)

    const outcome = await store.restoreInstruction(instruction.id)

    expect(outcome).toEqual({ ok: true })
    const after = storeInstruction(store, instruction.id)
    expect(after.state).toBe('active')
    // DB-013's keep rides the restore too: the label comes back with
    // the row (a fold that dropped it cannot pass this).
    expect(after.labels).toHaveLength(1)
    expect(after.labels[0]?.projectId).toBe(project.id)
    expect(store.hiddenCount).toBe(0)
  })

  it('the shared fold keeps the count on the state-preserving arm — renaming a HIDDEN row (review r1 P3-4)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    instruction.state = 'hidden'
    await store.load()
    expect(store.hiddenCount).toBe(1)

    const outcome = await store.updateInstruction(instruction.id, '  Renamed while hidden  ')

    expect(outcome).toEqual({ ok: true })
    const after = storeInstruction(store, instruction.id)
    expect(after.title).toBe('Renamed while hidden')
    expect(after.state).toBe('hidden')
    // The count fold's ±0 arm: the shared fold's flip derivation
    // moves the served number by 0 when the state does not change.
    expect(store.hiddenCount).toBe(1)
  })

  it('the verified no-op (a repeated hide) writes nothing — the answer never restamps, the count stands', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    expect(await store.hideInstruction(instruction.id)).toEqual({ ok: true })
    const hidden = storeInstruction(store, instruction.id)
    const wireStamp = mockState().library.find((row) => row.id === instruction.id)?.updatedAt
    const treeBytes = JSON.stringify(hidden)
    const count = store.hiddenCount

    const outcome = await store.hideInstruction(instruction.id)

    // The no-op arm answers ok and folds harmlessly — the tree
    // converges to the same bytes, the served count moves by 0.
    expect(outcome).toEqual({ ok: true })
    expect(JSON.stringify(storeInstruction(store, instruction.id))).toBe(treeBytes)
    expect(store.hiddenCount).toBe(count)
    // "Nothing written" made observable through the mock's own law:
    // a real transition restamps `updated_at`; the no-op does not.
    expect(mockState().library.find((row) => row.id === instruction.id)?.updatedAt).toBe(wireStamp)
  })

  it('the restore-into-taken-name refusal names the field, carries no stored title, touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    // The stated world: the row stands hidden; a visible NOCASE twin
    // took its name while it was hidden (§7.10's refusal arm).
    const hidden = someInstruction()
    hidden.state = 'hidden'
    const rows = mockState().library
    const twin: MockLibraryRow = {
      ...hidden,
      id: 'twin-row-1',
      title: hidden.title.toUpperCase(),
      state: 'active',
      position: (rows[rows.length - 1]?.position ?? 0) + 1,
      // The variant list must not alias the hidden row's (a spread is
      // shallow; the rows are otherwise independent).
      variants: hidden.variants.map((variant) => ({ ...variant })),
    }
    mockState().library.push(twin)
    await store.load()
    const treeBytes = JSON.stringify(store.rows)
    const count = store.hiddenCount
    expect(storeInstruction(store, hidden.id).state).toBe('hidden')
    expect(store.hiddenCount).toBe(1)

    const outcome = await store.restoreInstruction(hidden.id)

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.params['field']).toBe('name')
    // SEC-008: the stored title never travels — the envelope names
    // the field class, the refused row's own name is absent.
    expect(JSON.stringify(error?.params)).not.toContain(hidden.title)
    // The quiet posture (D-314 P2-5): the row stays hidden, the
    // count stands.
    expect(storeInstruction(store, hidden.id).state).toBe('hidden')
    expect(store.hiddenCount).toBe(count)
    expect(JSON.stringify(store.rows)).toBe(treeBytes)
  })

  it('an unknown id refuses naming id and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const treeBytes = JSON.stringify(store.rows)

    const outcome = await store.hideInstruction('no-such-row')

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.params['field']).toBe('id')
    expect(JSON.stringify(store.rows)).toBe(treeBytes)
  })

  it('a fold that cannot place the answer falls back to the gated reload — the read is the truth', async () => {
    const real = ipc.commands.instructionHide
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    // Capture a REAL answer, then re-id it: the fold will find no
    // such row in the tree. The captured call really hid the row;
    // the world goes back to active before the reload can happen.
    const captured = await real(instruction.id)
    instruction.state = 'active'
    instruction.updatedAt = captured.updated_at
    const misfiled = { ...captured, id: 'row-the-tree-does-not-hold' }
    const reloadSpy = vi.spyOn(ipc.commands, 'libraryGet')
    vi.spyOn(ipc.commands, 'instructionHide').mockResolvedValue(misfiled)

    const outcome = await store.hideInstruction(instruction.id)

    expect(outcome).toEqual({ ok: true })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    // The reload re-served the world — the row stands active, the
    // count is the re-read's number.
    expect(storeInstruction(store, instruction.id).state).toBe('active')
    expect(store.hiddenCount).toBe(0)
  })

  it('the fold lands WITHOUT a re-read — the answer row is the one truth (the D-283 atomic-fold law)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    // The no-re-read pin: the fold consumes the command's own answer;
    // a reload-outright posture would re-read the tree here (the
    // read-is-the-truth fallback is for the UNFOLDABLE fold only —
    // the pin above).
    const reloadSpy = vi.spyOn(ipc.commands, 'libraryGet')

    const outcome = await store.hideInstruction(instruction.id)

    expect(outcome).toEqual({ ok: true })
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(storeInstruction(store, instruction.id).state).toBe('hidden')
    expect(store.hiddenCount).toBe(1)
  })

  it('the count fold applies the record delta to the SERVED number — never a recount (the D-321 law at the fold)', async () => {
    // The stated world: the served count disagrees with any client
    // recount of the tree — the canned answer states 5 hidden
    // instructions while its served tree holds one ACTIVE row. A fold
    // that recounted the rows would answer 1 after the hide; the law
    // keeps the served 5 + the record's own +1. The whole world is
    // the canned answer (the mock's row store stays out of it).
    const canned = cannedInstructionAnswer('Only row')
    canned.hidden_count = 5
    vi.spyOn(ipc.commands, 'libraryGet').mockResolvedValue(canned)
    const store = useLibraryStore()
    await store.load()
    expect(store.hiddenCount).toBe(5)
    const item = canned.tree[0]
    if (item.kind !== 'instruction') throw new Error('the canned tree holds no instruction')
    const bare: Awaited<ReturnType<typeof ipc.commands.instructionHide>> = {
      id: item.id,
      title: item.title,
      state: 'hidden',
      variant_count: item.variant_count,
      created_at: item.created_at,
      updated_at: item.updated_at,
      variants: item.variants,
      project_labels: item.project_labels,
    }
    vi.spyOn(ipc.commands, 'instructionHide').mockResolvedValue(bare)

    await store.hideInstruction(item.id)

    expect(storeInstruction(store, item.id).state).toBe('hidden')
    // 5 (the served number) + 1 (the record's own flip) — a recount
    // of the folded tree would have answered 1 here.
    expect(store.hiddenCount).toBe(6)
  })

  it('a committed hide is newer than an in-flight read — the fold survives', async () => {
    // The generation pin's hide twin (the D-272 trap): a read holding
    // a pre-write snapshot must not bury the hide when it settles
    // last. The stale payload is a REAL pre-write answer captured
    // before the spy.
    const real = ipc.commands.libraryGet
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()

    const preWrite = await real(true)
    let releasePreWrite!: (value: LibraryGetResultWire) => void
    const gate = new Promise<LibraryGetResultWire>((resolve) => {
      releasePreWrite = resolve
    })
    let gated = true
    vi.spyOn(ipc.commands, 'libraryGet').mockImplementation((includeHidden) => {
      if (gated) {
        gated = false
        return gate
      }
      return real(includeHidden)
    })

    const inFlight = store.load() // holds the pre-write picture
    const outcome = await store.hideInstruction(instruction.id)
    expect(outcome).toEqual({ ok: true })
    expect(storeInstruction(store, instruction.id).state).toBe('hidden')

    releasePreWrite(preWrite)
    await inFlight

    // The stale install skipped: the hidden state still stands.
    expect(storeInstruction(store, instruction.id).state).toBe('hidden')
    expect(store.hiddenCount).toBe(1)
  })
})

describe('useLibraryStore.updateVariant (T-192)', () => {
  it('the name fold lands, and the isEmpty flag re-trues from the wire verdict (D-290 obligation)', async () => {
    // D-290 reading 7's forward obligation: the record serves no flag,
    // so the fold re-trues `isEmpty` from `variant_get`'s own
    // `is_empty` — both crossings, the one the copy arm's inheritance
    // goes stale without.
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()

    // Crossing 1: a filled copy (inherited not-empty) emptied through
    // this action — the flag must go TRUE with the stored bytes.
    const copy = await ipc.commands.variantCreate(instruction.id, 'Copy', 'copy_main')
    await store.load()
    const emptied = await store.updateVariant(copy.id, null, '')
    expect(emptied).toEqual({ ok: true })
    const afterEmpty = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === copy.id,
    )
    expect(afterEmpty?.isEmpty).toBe(true)
    expect(afterEmpty?.name).toBe('Copy')

    // Crossing 2: an empty variant filled through this action — the
    // flag must go FALSE.
    const filled = await store.updateVariant(copy.id, null, 'Now it has a body.')
    expect(filled).toEqual({ ok: true })
    const afterFill = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === copy.id,
    )
    expect(afterFill?.isEmpty).toBe(false)
  })

  it('the flag comes from the WIRE verdict, not a local derivation (D-296 reading 7)', async () => {
    // The obligation's justification: the lifted outputsNoText mirror
    // disagrees with the backend on one built-form edge, so the fold
    // consumes variant_get's own answer. The spy stages a flag that
    // CONTRADICTS the stored body's derivable emptiness — a derivation
    // refactor (or a stale mirror) would fold `false`; the wire value
    // must win. The staged answer is a REAL pre-spy capture (the
    // D-272 trap rule: no mockImplementation re-enters its own spy).
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const alternative = someAlternative(instruction)
    await store.updateVariant(alternative.id, null, 'A body with content.')
    const real = await ipc.commands.variantGet(alternative.id)

    vi.spyOn(ipc.commands, 'variantGet').mockResolvedValueOnce({ ...real, is_empty: true })
    const outcome = await store.updateVariant(alternative.id, null, 'A body with content.')

    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    // The wire's verdict folded, not the derivable one.
    expect(row?.isEmpty).toBe(true)
  })

  it('a padded name send folds to the stored trimmed name', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const alternative = someAlternative(instruction)

    const outcome = await store.updateVariant(alternative.id, '  Padded  ', null)

    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    expect(row?.name).toBe('Padded')
  })

  it('a text-only send keeps the name (the wire patch semantics)', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const alternative = someAlternative(instruction)

    const outcome = await store.updateVariant(alternative.id, null, 'A fresh body.')

    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    expect(row?.name).toBe(alternative.name)
  })

  it('a refusal returns the envelope naming the field and touches nothing', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const alternative = someAlternative(instruction)
    const before = JSON.stringify(store.rows)

    const outcome = await store.updateVariant(alternative.id, '   ', null)

    expect(outcome.ok).toBe(false)
    const error = outcome.ok ? null : outcome.error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.params['field']).toBe('variant_name')
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// Identity (R3): everything keys by id, never by a display name
// ---------------------------------------------------------------------------

describe('identity by id (R3)', () => {
  it('two same-titled instructions hold distinct cells', async () => {
    const store = useLibraryStore()
    const rows = mockState().library.filter((row) => row.kind === 'instruction')
    const first = rows[0]!
    const second = rows[1]!
    if (first.kind !== 'instruction' || second.kind !== 'instruction') {
      throw new Error('world needs two instruction rows')
    }
    first.title = 'Same title'
    second.title = 'Same title'

    await store.load()
    const projectId = someProjectId()
    const secondProject = activeProjectsInOrder()[1]!.id

    await store.setAssignment(projectId, first.id, true, null)
    await store.setAssignment(secondProject, second.id, true, null)

    expect(store.cellFor(first.id, projectId)).toEqual({
      state: 'main',
      variantId: first.variants[0]!.id,
      isEmpty: false,
    })
    expect(store.cellFor(first.id, secondProject)).toEqual({ state: 'none' })
    expect(store.cellFor(second.id, projectId)).toEqual({ state: 'none' })
    expect(store.cellFor(second.id, secondProject)).toEqual({
      state: 'main',
      variantId: second.variants[0]!.id,
      isEmpty: false,
    })
  })

  it('two same-named projects hold distinct cells', async () => {
    const store = useLibraryStore()
    const columns = activeProjectsInOrder()
    columns[0]!.name = 'Same name'
    columns[1]!.name = 'Same name'

    await store.load()
    const instruction = someInstruction()
    const mainCell = {
      state: 'main',
      variantId: instruction.variants[0]!.id,
      isEmpty: false,
    }

    await store.setAssignment(columns[0]!.id, instruction.id, true, null)
    await store.setAssignment(columns[1]!.id, instruction.id, true, null)

    expect(store.cellFor(instruction.id, columns[0]!.id)).toEqual(mainCell)
    expect(store.cellFor(instruction.id, columns[1]!.id)).toEqual(mainCell)

    // Clearing ONE must not touch the other — name-keyed state would
    // clear both through the shared key.
    await store.setAssignment(columns[0]!.id, instruction.id, false, null)

    expect(store.cellFor(instruction.id, columns[0]!.id)).toEqual({ state: 'none' })
    expect(store.cellFor(instruction.id, columns[1]!.id)).toEqual(mainCell)
  })

  it('byId keys rows by id — a title resolves nothing', async () => {
    const store = useLibraryStore()
    const rows = mockState().library.filter((row) => row.kind === 'instruction')
    const first = rows[0]!
    const second = rows[1]!
    if (first.kind !== 'instruction' || second.kind !== 'instruction') {
      throw new Error('world needs two instruction rows')
    }
    first.title = 'Same title'
    second.title = 'Same title'

    await store.load()

    expect(store.byId.get(first.id)).toBeDefined()
    expect(store.byId.get(second.id)).toBeDefined()
    expect(store.byId.get('Same title')).toBeUndefined()
    expect(store.byId.get(first.id)).not.toBe(store.byId.get(second.id))
  })
})

// ---------------------------------------------------------------------------
// Scale (repo rule 6): the derivation over the large fixture world
// ---------------------------------------------------------------------------

describe('the large fixture world (rule 6: a stated-complexity edge)', () => {
  it('derives the tree and the sparse matrix over set M', async () => {
    resetMockState(FIXTURE_PROFILE_M)
    const store = useLibraryStore()
    await store.load()

    // 200 instructions + 20 headings served; the archived tail's
    // assignments never label (DB-014), the rest all do.
    expect(store.rows).toHaveLength(220)
    let labeledPairs = 0
    for (const row of store.rows) {
      if (row.kind === 'instruction') labeledPairs += row.labels.length
    }
    const activeProjects = mockState().projects.filter((row) => row.state === 'active').length
    const assignmentsPerProject = FIXTURE_PROFILE_M.assignments / FIXTURE_PROFILE_M.projects
    expect(labeledPairs).toBe(activeProjects * assignmentsPerProject)

    // A known pair answers through the matrix (the fixture's i = 0
    // picks the main variant: variantsPerInstruction 2, i % 3 !== 2).
    const pair = mockState().assignments[0]!
    if (pair.target.kind !== 'variant') throw new Error('expected the variant arm')
    expect(store.cellFor(pair.instructionId, pair.projectId)).toEqual({
      state: 'main',
      variantId: pair.target.value,
      isEmpty: false,
    })
  })
})

// ---------------------------------------------------------------------------
// T-195: the History panel's reads and the restore (D-303)
// ---------------------------------------------------------------------------

describe('useLibraryStore.loadRevisions (T-195)', () => {
  it('returns the mapped rows over the real mock — newest first, names resolved against the tree', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    // Stage real revisions through the mock's own commands: the
    // alternative is created (the fixture's rows carry none), renamed
    // and deleted — three variant rows plus the instruction's rename.
    const created = await ipc.commands.variantCreate(instruction.id, 'Scratch', 'empty')
    await ipc.commands.variantUpdate(created.id, 'Scratch renamed', null)
    await ipc.commands.instructionUpdate(instruction.id, 'Commit messages renamed')
    await store.load()

    const outcome = await store.loadRevisions(instruction.id)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const rows = outcome.revisions
    // The staged facts all landed, each named from the CURRENT tree.
    const staged = [
      { op: 'update', entityId: instruction.id, name: 'Commit messages renamed' },
      { op: 'update', entityId: created.id, name: 'Scratch renamed' },
      { op: 'create', entityId: created.id, name: 'Scratch renamed' },
    ]
    for (const fact of staged) {
      expect(
        rows.find((row) => row.op === fact.op && row.entityId === fact.entityId),
      ).toMatchObject({ entityName: fact.name })
    }
    // Newest first (D-192's literal, the independent oracle): the
    // stamps run non-increasing down the mapped list — same-ms writes
    // are the command's own tiebreak (rev_no/id), the mapping re-sorts
    // nothing either way.
    for (let index = 1; index < rows.length; index += 1) {
      expect(
        rows[index - 1]!.createdAt.localeCompare(rows[index]!.createdAt),
      ).toBeGreaterThanOrEqual(0)
    }
    // Nothing landed in state — the panel owns its fetch lifecycle
    // (the store exposes no revisions container at all).
    expect(Object.keys(store).includes('revisions')).toBe(false)
  })

  it('a deleted variant maps entityDeleted — the name the panel fills from the snapshot', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const created = await ipc.commands.variantCreate(instruction.id, 'Doomed', 'empty')
    await ipc.commands.variantDelete(created.id, null)
    await store.load()

    const outcome = await store.loadRevisions(instruction.id)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const deletedRows = outcome.revisions.filter((row) => row.entityId === created.id)
    expect(deletedRows.length).toBeGreaterThanOrEqual(2)
    for (const row of deletedRows) {
      expect(row.entityName).toBeNull()
      expect(row.entityDeleted).toBe(true)
    }
  })

  it('a heading id is the typed refusal (LIB-026: a heading has no history)', async () => {
    const store = useLibraryStore()
    await store.load()
    const heading = someHeading()

    const outcome = await store.loadRevisions(heading.id)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'instruction_id' }),
    })
  })

  it('an unknown id is the typed refusal', async () => {
    const store = useLibraryStore()
    await store.load()
    const outcome = await store.loadRevisions('no-such-instruction-id')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'instruction_id' }),
    })
  })
})

describe('useLibraryStore.loadRevision (T-195)', () => {
  it('the version view reads the parsed §9.8 snapshot through the real mock', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const created = await ipc.commands.variantCreate(instruction.id, 'Versioned', 'empty')
    await ipc.commands.variantUpdate(created.id, null, 'The versioned body.')
    const list = await store.loadRevisions(instruction.id)
    if (!list.ok) throw new Error('the list read refused')
    const updateRow = list.revisions.find(
      (row) => row.entityId === created.id && row.op === 'update',
    )
    if (updateRow === undefined) throw new Error('the staged update revision is missing')

    const outcome = await store.loadRevision(updateRow.id)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.snapshot).toEqual({
      kind: 'variant',
      name: 'Versioned',
      text: 'The versioned body.',
    })
  })

  it('an unknown revision id is the typed refusal', async () => {
    const store = useLibraryStore()
    await store.load()
    const outcome = await store.loadRevision('no-such-revision-id')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'id' }),
    })
  })
})

describe('useLibraryStore.restoreVariant (T-195)', () => {
  it('the restore returns through the gated reload — the row at its SERVED position, the count in step', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const main = instruction.variants.find((variant) => variant.isMain)!
    const middle = instruction.variants.find((variant) => !variant.isMain)!
    // The order that a real read answers after the restore: the mock
    // keeps soft-deleted rows in place and filters them at serve time,
    // so [Main, middle, created] must come back — an append fold would
    // land [Main, created, middle] and disagree with the next read.
    const created = await ipc.commands.variantCreate(instruction.id, 'Latecomer', 'empty')
    await store.load()
    expect(storeInstruction(store, instruction.id).variants.map((variant) => variant.id)).toEqual([
      main.id,
      middle.id,
      created.id,
    ])
    await ipc.commands.variantDelete(middle.id, null)
    await store.load()
    expect(storeInstruction(store, instruction.id).variants.map((variant) => variant.id)).toEqual([
      main.id,
      created.id,
    ])

    const outcome = await store.restoreVariant(middle.id)

    expect(outcome).toEqual({ ok: true })
    const row = storeInstruction(store, instruction.id)
    // The SERVED order, not the append order — the reload is the truth
    // (D-303 reading 6).
    expect(row.variants.map((variant) => variant.id)).toEqual([main.id, middle.id, created.id])
    expect(row.variantCount).toBe(3)
  })

  it('a name an active twin took while the variant was deleted is the refusal naming variant_name — nothing changes', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const servedBefore = storeInstruction(store, instruction.id).variants.map(
      (variant) => variant.id,
    )
    // The collision: the variant is deleted, its name is reused.
    const doomed = await ipc.commands.variantCreate(instruction.id, 'Twin name', 'empty')
    await ipc.commands.variantDelete(doomed.id, null)
    const twin = await ipc.commands.variantCreate(instruction.id, 'Twin name', 'empty')
    await store.load()

    const outcome = await store.restoreVariant(doomed.id)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'variant_name' }),
    })
    // The refusal touches nothing: the tree still serves the pre-restore
    // active list (the doomed variant stays gone, the twin stays sole).
    expect(storeInstruction(store, instruction.id).variants.map((variant) => variant.id)).toEqual([
      ...servedBefore,
      twin.id,
    ])
  })

  it('restoring an already-active variant is the verified no-op — ok, the tree converges', async () => {
    const store = useLibraryStore()
    await store.load()
    const instruction = someInstruction()
    const main = instruction.variants.find((variant) => variant.isMain)!
    const before = JSON.stringify(store.rows)

    const outcome = await store.restoreVariant(main.id)

    expect(outcome).toEqual({ ok: true })
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// createInstruction — the create dialog's save (T-185/D-309)
// ---------------------------------------------------------------------------

describe('useLibraryStore.createInstruction (T-185)', () => {
  const TS = '2026-11-20T09:00:00.000Z'

  /** One hand-built heading row (the mock layer's own builder twin —
   * ids, positions and levels chosen by the test). */
  function headingRow(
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

  /** One hand-built instruction row with its active `Main` variant. */
  function instructionRow(id: string, position: number, title: string): MockLibraryRow {
    return {
      kind: 'instruction',
      id,
      position,
      title,
      state: 'active',
      variants: [
        {
          id: `${id}-main`,
          name: 'Main',
          content: `${title} body.`,
          isMain: true,
          state: 'active',
          createdAt: TS,
          updatedAt: TS,
          deletedAt: null,
        },
      ],
      createdAt: TS,
      updatedAt: TS,
    }
  }

  it("sends (name, text, section) through the real mock; the reload lands the row at the section's END", async () => {
    const h2 = 'h-2'
    mockState().library = [
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow(h2, 3, 3, 'Nested'),
      instructionRow('a-2', 4, 'Beta'),
      headingRow('h-3', 5, 2, 'Ops'),
      instructionRow('a-3', 6, 'Gamma'),
    ]
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.createInstruction('New kid', 'Body text.', h2)

    expect(outcome).toEqual({ ok: true })
    // The picked section's END (D-188's ALG-060 rule): after the last
    // item of the heading's range (Beta), before the next heading of
    // level ≤ its own (Ops) — the served order the reload re-trues
    // (the receipt names no row facts; there is no fold to place it).
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Nested',
      'instruction:Beta',
      'instruction:New kid',
      'heading:Ops',
      'instruction:Gamma',
    ])
    // The created pair, mapped (LIB-002: the instruction WITH its
    // `Main` variant).
    const created = store.rows.find(
      (row): row is LibraryInstructionRow => row.kind === 'instruction' && row.title === 'New kid',
    )
    expect(created?.state).toBe('active')
    expect(created?.variantCount).toBe(1)
    expect(created?.variants[0]).toMatchObject({ name: 'Main', isMain: true, isEmpty: false })
  })

  it('the null section with no headings lands the row at the table end (the root arm)', async () => {
    mockState().library = [instructionRow('a-1', 1, 'Alpha')]
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.createInstruction('Solo', '', null)

    expect(outcome).toEqual({ ok: true })
    // With no headings the whole table is root (D-188): the LAST row.
    expect(store.rows.map((row) => row.title)).toEqual(['Alpha', 'Solo'])
  })

  it('a refusal returns the envelope and touches nothing (the duplicate name)', async () => {
    mockState().library = [instructionRow('a-1', 1, 'Alpha')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.createInstruction('alpha', '', null)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'name' }),
    })
    // The tree untouched — the refusal is the caller's surface.
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// The heading trio — `heading_create` / `heading_update`'s rename /
// `heading_delete` (T-196/D-341 reading 5): the create and the delete
// gate RELOAD outright (the record serves no LIB-032 skip facts /
// nothing at all — a fold would fabricate them; the createInstruction
// and assignmentsBulk twins), the rename FOLDS the answered record's
// stored title at position (the D-283 family ruling). Over the REAL
// mock: the spies only observe.
// ---------------------------------------------------------------------------

const TS = '2026-11-20T09:00:00.000Z'

/** One hand-built instruction row for the trio's worlds (the
 *  createInstruction describe's builder is its own — module scope
 *  here keeps the trio's fixtures self-contained). */
function trioInstructionRow(id: string, position: number, title: string): MockLibraryRow {
  return {
    kind: 'instruction',
    id,
    position,
    title,
    state: 'active',
    variants: [
      {
        id: `${id}-main`,
        name: 'Main',
        content: `${title} body.`,
        isMain: true,
        state: 'active',
        createdAt: TS,
        updatedAt: TS,
        deletedAt: null,
      },
    ],
    createdAt: TS,
    updatedAt: TS,
  }
}

describe('useLibraryStore.createHeading (T-196)', () => {
  /** One hand-built heading row (the mock layer's builder twin). */
  function headRow(id: string, position: number, level: 2 | 3, title: string): MockLibraryRow {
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

  it('the root arm lands the created heading at the table END (the gated reload re-trues)', async () => {
    mockState().library = [
      headRow('h-1', 1, 2, 'General'),
      trioInstructionRow('a-1', 2, 'Alpha'),
      headRow('h-2', 3, 2, 'Ops'),
    ]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingCreate')

    const outcome = await store.createHeading('New root', 2, null)

    expect(outcome).toEqual({ ok: true })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['New root', 2, null])
    // The placement is the mock's own (the table end); the reload —
    // not a fold — re-trued the tree (the receipt names no LIB-032
    // skip facts, the D-341 reading 5).
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Ops',
      'heading:New root',
    ])
    const created = store.rows[store.rows.length - 1]
    expect(created?.kind).toBe('heading')
    expect(created?.kind === 'heading' && created.level).toBe(2)
  })

  it('the child arm lands the created heading at the parent branch END', async () => {
    const h2 = 'h-2'
    mockState().library = [
      headRow('h-1', 1, 2, 'General'),
      trioInstructionRow('a-1', 2, 'Alpha'),
      headRow(h2, 3, 3, 'Nested'),
      trioInstructionRow('a-2', 4, 'Beta'),
      headRow('h-3', 5, 2, 'Ops'),
    ]
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.createHeading('Deep', 4, h2)

    expect(outcome).toEqual({ ok: true })
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Nested',
      'instruction:Beta',
      'heading:Deep',
      'heading:Ops',
    ])
  })

  it('a refusal returns the envelope and touches nothing (a level outside 2–6)', async () => {
    mockState().library = [headRow('h-1', 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.createHeading('Bad', 7, null)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'level' }),
    })
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

describe('useLibraryStore.renameHeading (T-196)', () => {
  /** One hand-built heading row with the LIB-032 skip pair the fold
   *  must keep (the served view-model's optional facts — the mapper
   *  derives them from the mock's gap walk; the hand-built row states
   *  them through the served shape instead). */
  function headRow(id: string, position: number, level: 2 | 3 | 4, title: string): MockLibraryRow {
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

  it('the fold lands at position: the title changes, the level and the LIB-032 skip facts ride through, no re-read', async () => {
    // The skip half is IN the fixture (the round-1 P2-3): h-2 arrives
    // at level 4 straight after a level-2 heading — the mock's gap
    // walk serves levelSkipped=true with fromLevel=2, and the fold
    // must keep both (the rename arm mutates the title alone).
    mockState().library = [
      headRow('h-1', 1, 2, 'General'),
      headRow('h-2', 2, 4, 'Skipped'),
      trioInstructionRow('a-1', 3, 'Alpha'),
    ]
    const store = useLibraryStore()
    await store.load()
    const skippedBefore = store.byId.get('h-2')
    expect(skippedBefore?.kind === 'heading' && skippedBefore.levelSkipped).toBe(true)
    expect(skippedBefore?.kind === 'heading' && skippedBefore.fromLevel).toBe(2)
    const readSpy = vi.spyOn(ipc.commands, 'libraryGet')
    const sendSpy = vi.spyOn(ipc.commands, 'headingUpdate')

    const outcome = await store.renameHeading('h-2', '  Renamed  ')

    expect(outcome).toEqual({ ok: true })
    // The REAL contract's arm rode the wire.
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(sendSpy.mock.calls[0]).toEqual(['h-2', { mode: 'rename', value: '  Renamed  ' }])
    // The D-283 atomic fold: NO re-read on the happy path — the read
    // spy never called (the store re-trued from the record alone).
    expect(readSpy).not.toHaveBeenCalled()
    // The row AT ITS POSITION carries the stored (trimmed) title; the
    // level and the served skip facts ride through untouched.
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'heading:Renamed',
      'instruction:Alpha',
    ])
    const renamed = store.byId.get('h-2')
    expect(renamed?.kind === 'heading' && renamed.level).toBe(4)
    expect(renamed?.kind === 'heading' && renamed.levelSkipped).toBe(true)
    expect(renamed?.kind === 'heading' && renamed.fromLevel).toBe(2)
  })

  it('the verified no-op (the same name after trimming) folds harmlessly — the row stands', async () => {
    mockState().library = [headRow('h-1', 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.renameHeading('h-1', 'General')

    // D-188: nothing written, the unchanged record answered — folding
    // it re-trues the same tree.
    expect(outcome).toEqual({ ok: true })
    expect(JSON.stringify(store.rows)).toBe(before)
  })

  it('an id the tree does not hold falls back to the gated reload (the defensive shape)', async () => {
    mockState().library = [headRow('h-1', 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    // The stale-tree shape: the wire answers a record the tree cannot
    // place (the mock world holds no such id — the real refusal arm
    // would reject instead; here the ANSWER arrives for a dropped
    // row). The canned record drives the fold's false arm.
    vi.spyOn(ipc.commands, 'headingUpdate').mockResolvedValue({
      id: 'h-ghost',
      title: 'Ghost',
      level: 2,
      position: 9,
      created_at: TS,
      updated_at: TS,
    })
    const readSpy = vi.spyOn(ipc.commands, 'libraryGet')

    const outcome = await store.renameHeading('h-ghost', 'Ghost')

    expect(outcome).toEqual({ ok: true })
    // The reload re-trued (the read happened — the fold could not
    // place the row).
    expect(readSpy).toHaveBeenCalledTimes(1)
    expect(store.byId.get('h-ghost')).toBeUndefined()
  })

  it('a refusal returns the envelope and touches nothing', async () => {
    mockState().library = [headRow('h-1', 1, 2, 'General')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.renameHeading('h-unknown', 'Whatever')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'id' }),
    })
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

describe('useLibraryStore.deleteHeading (T-196)', () => {
  it('the reload lands: the heading leaves, the instructions stay, positions dense', async () => {
    const h2 = 'h-2'
    mockState().library = [
      headRow3('h-1', 1, 2, 'General'),
      trioInstructionRow('a-1', 2, 'Alpha'),
      headRow3(h2, 3, 3, 'Nested'),
      trioInstructionRow('a-2', 4, 'Beta'),
      headRow3('h-3', 5, 2, 'Ops'),
      trioInstructionRow('a-3', 6, 'Gamma'),
    ]
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.deleteHeading(h2)

    expect(outcome).toEqual({ ok: true })
    // LIB-033's fact: only the heading row goes — its instructions
    // stay in their relative order and the deleted heading's items
    // join the PREVIOUS section (Beta keeps its place before Ops).
    expect(store.rows.map((row) => `${row.kind}:${row.title}`)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'instruction:Beta',
      'heading:Ops',
      'instruction:Gamma',
    ])
  })

  it('a refusal returns the envelope and touches nothing (the LIB-037 shape, canned)', async () => {
    // The mock layer's headingDelete does not yet mirror the LIB-037
    // refusal (the recorded D-231 follow-up, the ipc layer's file) —
    // the refusal arm is canned here: the REAL backend's typed
    // E_VALIDATION naming `id` (T-360/D-231), the envelope the UI
    // meets stale through the disabled button.
    mockState().library = [headRow3('h-1', 1, 2, 'General'), trioInstructionRow('a-1', 2, 'Alpha')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)
    vi.spyOn(ipc.commands, 'headingDelete').mockRejectedValue(
      mockAppError('E_VALIDATION', 'errors.validation', {
        field: 'id',
        reason: 'the root section still holds 1 item',
        items: '1',
      }),
    )

    const outcome = await store.deleteHeading('h-1')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'id' }),
    })
    // The tree untouched — the refusal is the caller's surface.
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

describe('useLibraryStore.changeHeadingLevel / shiftHeadingBranch (T-197)', () => {
  /** One hand-built heading row — the level unions the branch
   *  worlds need (the trio's builders stay their own). */
  function headRow(id: string, position: number, level: 2 | 3 | 4 | 5 | 6, title: string) {
    return {
      kind: 'heading',
      id,
      position,
      headingLevel: level,
      title,
      state: 'active',
      createdAt: TS,
      updatedAt: TS,
    } as unknown as MockLibraryRow
  }

  it('change_level sends the wire operation and the gated reload re-trues the row', async () => {
    mockState().library = [headRow('h-1', 1, 3, 'General'), headRow('h-2', 2, 2, 'Ops')]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')

    const outcome = await store.changeHeadingLevel('h-1', 2)

    expect(outcome).toEqual({ ok: true })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['h-1', { mode: 'change_level', value: 2 }])
    // The reload — not a fold — re-trued the tree: the row's level
    // moved 3 → 2 and the neighbor stood untouched.
    const moved = store.byId.get('h-1')
    expect(moved?.kind === 'heading' && moved.level).toBe(2)
    const still = store.byId.get('h-2')
    expect(still?.kind === 'heading' && still.level).toBe(2)
  })

  it('the reload re-serves the LIB-032 skip facts — a fold would keep them stale', async () => {
    // A level-4 heading after a level-2 one IS the legal skip (true,
    // from 2); moving it to level 2 un-skips the row — the facts
    // flip false/null only through the fresh read (the createHeading
    // posture: the record serves no gap report).
    mockState().library = [headRow('h-1', 1, 2, 'General'), headRow('h-2', 2, 4, 'Nested')]
    const store = useLibraryStore()
    await store.load()
    const before = store.byId.get('h-2')
    expect(before?.kind === 'heading' && before.levelSkipped && before.fromLevel).toBe(2)

    await store.changeHeadingLevel('h-2', 2)

    const after = store.byId.get('h-2')
    expect(after?.kind === 'heading' && after.level).toBe(2)
    expect(after?.kind === 'heading' && after.levelSkipped).toBe(false)
    expect(after?.kind === 'heading' && after.fromLevel).toBeNull()
  })

  it('a change_level refusal returns the envelope and touches nothing (the 2–6 backstop)', async () => {
    // The row's disable computeds keep every enabled arm inside 2–6;
    // the wire refusal is the defensive backstop a stale caller
    // meets — pinned here through the real mock's own rule.
    mockState().library = [headRow('h-1', 1, 3, 'General')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.changeHeadingLevel('h-1', 7)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'level' }),
    })
    expect(JSON.stringify(store.rows)).toBe(before)
  })

  it('shift_branch moves EVERY heading of the branch — the sibling stands', async () => {
    // A(3) holds B(4); C(3) is the closing sibling: the +1 shift
    // lands A4 B5, C3 — ALG-062's whole-branch shape.
    mockState().library = [
      headRow('h-a', 1, 3, 'Alpha'),
      headRow('h-b', 2, 4, 'Beta'),
      headRow('h-c', 3, 3, 'Gamma'),
    ]
    const store = useLibraryStore()
    await store.load()
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')

    const outcome = await store.shiftHeadingBranch('h-a', 1)

    expect(outcome).toEqual({ ok: true })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['h-a', { mode: 'shift_branch', value: 1 }])
    const levelOf = (id: string): number => {
      const row = store.byId.get(id)
      expect(row?.kind).toBe('heading')
      return row?.kind === 'heading' ? row.level : -1
    }
    expect([levelOf('h-a'), levelOf('h-b'), levelOf('h-c')]).toEqual([4, 5, 3])
  })

  it('a shift refusal returns the envelope and touches nothing (the whole-branch 2–6 rule)', async () => {
    // The root sits at level 2 — the −1 shift would take it to 1 and
    // the wire refuses the WHOLE operation (ALG-062). The row's
    // branch-bounds disable is the first line; the refusal is the
    // backstop.
    mockState().library = [headRow('h-a', 1, 2, 'Alpha'), headRow('h-b', 2, 3, 'Beta')]
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.shiftHeadingBranch('h-a', -1)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'branch_shift' }),
    })
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// items_move (T-198, §7.10, LIB-003/004, LIB-032/034, MAIN-018/019,
// ALG-060…062, D-398 reading 5): the rows' drag send — the semantic
// MoveTarget (bindings.ts, T-330/D-191), the gated reload (the command
// answers nothing and a move re-serves order, levels and skip facts),
// and the refusal envelope with the tree untouched. The auto-shift AC
// (a section dropped on a heading and on the header re-serves with the
// whole branch's levels shifted) is proven HERE through the REAL
// mock's `items_move` — the frontend never applies the shift itself
// (D-398 reading 3).
// ---------------------------------------------------------------------------
describe('useLibraryStore.moveItems (T-198)', () => {
  /** The move world: H_A(2) ⊃ I_A; H_B(3) ⊃ I_B; H_C(2) ⊃ I_C — the
   *  commands.spec seed's shape (T-330's battery drives the same
   *  union). */
  const seedMoveLibrary = (): void => {
    const instructionRow = (id: string, position: number): MockLibraryRow => ({
      kind: 'instruction',
      id,
      position,
      title: id.toUpperCase(),
      state: 'active',
      variants: [
        {
          id: `${id}-main`,
          name: 'Main',
          content: `${id} text`,
          isMain: true,
          state: 'active',
          createdAt: TS,
          updatedAt: TS,
          deletedAt: null,
        },
      ],
      createdAt: TS,
      updatedAt: TS,
    })
    mockState().library = [
      {
        kind: 'heading',
        id: 'h-a',
        position: 1,
        headingLevel: 2 as const,
        title: 'Alpha',
        state: 'active',
        createdAt: TS,
        updatedAt: TS,
      },
      instructionRow('i-a', 2),
      {
        kind: 'heading',
        id: 'h-b',
        position: 3,
        headingLevel: 3 as const,
        title: 'Beta',
        state: 'active',
        createdAt: TS,
        updatedAt: TS,
      },
      instructionRow('i-b', 4),
      {
        kind: 'heading',
        id: 'h-c',
        position: 5,
        headingLevel: 2 as const,
        title: 'Gamma',
        state: 'active',
        createdAt: TS,
        updatedAt: TS,
      },
      instructionRow('i-c', 6),
    ]
  }

  it('an instruction drop on a row sends the semantic target and the reload re-serves the order', async () => {
    seedMoveLibrary()
    const store = useLibraryStore()
    await store.load()
    const wire = vi.spyOn(ipc.commands, 'itemsMove')

    const outcome = await store.moveItems('i-c', { mode: 'after_item', id: 'i-a' })

    // The REAL contract's literal shape — the wire call the AC pins.
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]).toEqual(['i-c', { mode: 'after_item', id: 'i-a' }])
    expect(outcome).toEqual({ ok: true })
    // The read is the truth: the mock applied ALG-061's move (the
    // instruction right after the target) and the reload serves it.
    expect(store.rows.map((row) => row.id)).toEqual(['h-a', 'i-a', 'i-c', 'h-b', 'i-b', 'h-c'])
  })

  it('a section dropped on a heading re-serves with the WHOLE branch shifted (ALG-062)', async () => {
    seedMoveLibrary()
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.moveItems('h-c', { mode: 'into_heading', id: 'h-a' })

    expect(outcome).toEqual({ ok: true })
    // H_C's branch [H_C, I_C] became H_A's last child: the order
    // keeps the nested items' relative order (the AC) and the branch
    // root aligned to H_A's level + 1 (3) — the shift is the wire's,
    // served by the reload.
    expect(store.rows.map((row) => row.id)).toEqual(['h-a', 'i-a', 'h-b', 'i-b', 'h-c', 'i-c'])
    const moved = store.byId.get('h-c')
    expect(moved?.kind === 'heading' && moved.level).toBe(3)
  })

  it('a section dropped on the header re-serves as the FIRST root at level 2', async () => {
    seedMoveLibrary()
    const store = useLibraryStore()
    await store.load()

    const outcome = await store.moveItems('h-b', { mode: 'root' })

    expect(outcome).toEqual({ ok: true })
    // H_B's branch [H_B, I_B] (H_C at level 2 closes it) moved to the
    // first root position and aligned to level 2 (ALG-062's header
    // arm; the −1 delta).
    expect(store.rows.map((row) => row.id)).toEqual(['h-b', 'i-b', 'h-a', 'i-a', 'h-c', 'i-c'])
    const moved = store.byId.get('h-b')
    expect(moved?.kind === 'heading' && moved.level).toBe(2)
  })

  it('an invalid target — the branch into its own range — refuses with the wire envelope and touches nothing', async () => {
    seedMoveLibrary()
    const store = useLibraryStore()
    await store.load()
    const before = JSON.stringify(store.rows)

    const outcome = await store.moveItems('h-a', { mode: 'into_heading', id: 'h-b' })

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    // The ALG-060 self-range refusal — the typed E_VALIDATION naming
    // `target` (the mock twin of the Rust battery's arm).
    expect(outcome.error).toMatchObject({
      code: 'E_VALIDATION',
      params: expect.objectContaining({ field: 'target' }),
    })
    expect(JSON.stringify(store.rows)).toBe(before)
  })
})

/** One hand-built heading row for the trio's worlds (module scope —
 *  the describe-local builders above shadow it where they need
 *  narrower level unions). */
function headRow3(id: string, position: number, level: 2 | 3, title: string): MockLibraryRow {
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
