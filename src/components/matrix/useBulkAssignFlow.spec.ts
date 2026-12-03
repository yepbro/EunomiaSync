// The toolbar bulk-assignment flow — the component battery (T-183,
// D-347). The AC’s falsifiable oracles over the REAL mock IPC: the
// served seam is inert while the selection resolves to nothing (the
// seed world’s posture, reading 4); a live start opens the dialog with
// the served columns and — for exactly one row — the main-first
// variant choices carrying the wire’s null; the apply arm derives at
// fire time and sends ONE `assignments_bulk` call carrying the WHOLE
// selection (the cross product — reading 6’s recorded deviation) with
// enabled true and the wire’s variant null/id; the 10+ arm asks through
// the shared BulkConfirmDialog with the exact count line, the cancel
// sends nothing, the continue sends the SNAPSHOT (confirm-what-you-saw
// — the selection mutated mid-ask does not leak into the send); the 9
// boundary sends directly; a variant-backed existing pair rides the
// answer back as the already-assigned notice naming the PROJECT (S6’s
// Alt — not duplicated, the variant not replaced); a custom pair is
// never named (MAIN-007’s own story) and its cell stays custom; the
// unavailable column is excluded from the send (the row-8 law, end to
// end); the 0-affected apply hits no wire and still settles the notice;
// the notice clears at the next start, and a settle landing after it is
// dropped — the epoch gate's interleaving pin (T-451). The pure
// classification behind these pins is table-tested in row-bulk.spec.ts.
// The WRITER side of the feed (the grid writing the served tokens the
// start() resolution consumes) is pinned in served-tree.spec.ts and —
// end to end, the real markup included — in App.spec.ts (T-453).
//
// Reachability note: no ORGANIC refusal arm exists in this battery — the
// flow’s shapes cannot compose a wire refusal (the variant rides only when
// exactly one row is selected, the guard guarantees served ids at
// start, and the ids cannot go stale between the fire-time derivation
// and the send without a store fold the mock cannot produce here). The
// store’s quiet-refusal posture itself is the store’s contract
// (store.spec’s envelope pins, D-314 P2-5); SINCE T-434/D-439 the
// send’s recording arm is pinned with a spied refused outcome (the
// D-09 battery’s shape) — the envelope lands in the store’s writeError
// for the grid’s region alert, and the next apply clears it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { useBulkAssignFlow, type BulkAssignFlow } from './useBulkAssignFlow'
import { i18n } from '../../i18n'
import { useMatrixUi, type MatrixUi } from '../../stores/matrix/ui'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import { mockState, resetMockState, type MockAssignmentRow } from '../../ipc/mock/state'
import { mockAppError } from '../../ipc/mock/errors'
import type { MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** The assignment target in the mock’s own vocabulary — the seeded
 *  rows use the mock’s shapes (the §5.7 posture). */
type SeedTarget = MockAssignmentRow['target']

// The two worlds. The wide one arms the 10+ dialog (12 instructions ×
// one project); the tiny one pins the below-threshold arms. Both keep
// TWO ACTIVE project columns (projects 3 − archived 1) — the two-
// project arms need both. No pre-seeded assignments — every test
// states its own pairs (the §5.7 posture).
const BULK_PROFILE: FixtureProfile = {
  seed: 1183,
  projects: 3,
  instructions: 12,
  headings: 1,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 2,
  exclusions: 2,
}
const TINY_PROFILE: FixtureProfile = { ...BULK_PROFILE, seed: 2183, instructions: 3 }
// The variant line’s world: ONE instruction row over ELEVEN projects —
// the only composition where the single-row variant pick reaches the
// 10+ threshold (one row × ten available none pairs: the generator’s
// every-11th project is unavailable, and the threshold arm excludes
// it — the row-8 law composing with the confirmation).
const VARIANT_PROFILE: FixtureProfile = {
  ...BULK_PROFILE,
  seed: 3183,
  projects: 11,
  archivedProjects: 0,
  instructions: 1,
}

const mounted: VueWrapper[] = []
const track = (wrapper: VueWrapper): VueWrapper => {
  mounted.push(wrapper)
  return wrapper
}

/** The flow harness: App.vue's posture minus the shell — the ui owner
 *  rides in as the dependency (the T-153/T-155 idiom) and the flow's
 *  surface is exposed for the arms' drivers. The notice's RENDERED
 *  markup left with T-453: the real app became drivable in tests (the
 *  served tokens feed the flow), so the status-line pin lives in
 *  App.spec.ts over App.vue's own markup — this harness's mirror
 *  shrank away exactly as its old comment's promise recorded. The
 *  battery below pins the notice through the flow's ref surface. */
const FlowHarness = defineComponent({
  setup(_, { expose }) {
    const ui = useMatrixUi()
    const flow = useBulkAssignFlow({ ui })
    expose({ ui, flow })
    return {}
  },
  template: '<div></div>',
})

const mountFlow = (): { wrapper: VueWrapper; ui: MatrixUi; flow: BulkAssignFlow } => {
  const wrapper = track(
    mount(FlowHarness, {
      global: { plugins: [i18n] },
    }),
  )
  const exposed = wrapper.vm as unknown as { ui: MatrixUi; flow: BulkAssignFlow }
  return { wrapper, ui: exposed.ui, flow: exposed.flow }
}

// --- The world’s facts (ids, never names).

const instructionRows = (): (MockLibraryRow & { kind: 'instruction' })[] => {
  const rows = mockState().library.filter(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (rows.length === 0) throw new Error('world has no instruction rows')
  return rows
}

const projectIdOf = (index = 0): string => {
  const active = mockState().projects.filter((candidate) => candidate.state === 'active')
  const project = active[index]
  if (project === undefined) throw new Error(`world has no active project at ${index}`)
  return project.id
}

const alternativeVariantIdOf = (row: MockLibraryRow & { kind: 'instruction' }): string => {
  const alternative = row.variants.find((variant) => !variant.isMain && variant.state === 'active')
  if (alternative === undefined) throw new Error('world instruction has no active alternative')
  return alternative.id
}

/** Seeds one assignment row into the mock store (the tests state their
 *  own pairs — the §5.7 posture). */
const STAMP = '2026-11-30T00:00:00.000Z'
const seedAssignment = (projectId: string, instructionId: string, target: SeedTarget): void => {
  mockState().assignments.push({
    projectId,
    instructionId,
    target,
    createdAt: STAMP,
    updatedAt: STAMP,
  })
}

/** Marks one project’s column unavailable (the row-8 fact, end to end). */
const markUnavailable = (projectId: string): void => {
  useProjectsStore().applyAvailability({
    changes: [{ project_id: projectId, available: false, unavailable_reason: 'missing' }],
  })
}

const settleUntil = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await flushPromises()
  }
  throw new Error('the bulk write did not settle within the drain bound')
}

/** Starts the flow over the caller’s selection tokens, checks the
 *  projects in the open dialog’s models and closes with 'apply' — the
 *  dialog’s own terminal act. The nextTick between the open and the
 *  close is the real UI’s frame (a window is never closed in the same
 *  tick it opened; the pre-flush watchers need the flush). */
const applySelection = async (flow: BulkAssignFlow, projectIds: string[]) => {
  flow.start()
  if (!flow.dialog.open) throw new Error('the flow did not open the assign dialog')
  await nextTick()
  flow.selection.value = projectIds
  flow.dialog.hide('apply')
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('the served seam (D-347 reading 4)', () => {
  it('a selection of unresolved tokens — the seed world’s names — opens nothing and sends nothing', async () => {
    resetMockState(TINY_PROFILE)
    await Promise.all([useLibraryStore().load(), useProjectsStore().load()])
    const spy = vi.spyOn(useLibraryStore(), 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    // The seed world’s writer shape: the DISPLAY NAMES as tokens. None
    // resolves in byId (the ids are UUIDs) — the resolution guard’s own
    // arm, distinct from the empty-selection arm below.
    ui.selectedRowIds.value = new Set(['Language of responses', 'Response tone'])

    flow.start()
    await flushPromises()

    expect(flow.dialog.open).toBe(false)
    expect(flow.confirmDialog.open).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('the seam is all-or-nothing: one resolving id beside an unresolved token opens nothing', async () => {
    resetMockState(TINY_PROFILE)
    await Promise.all([useLibraryStore().load(), useProjectsStore().load()])
    const spy = vi.spyOn(useLibraryStore(), 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    const id = instructionRows()[0]!.id
    ui.selectedRowIds.value = new Set([id, 'a seed world name'])

    flow.start()
    await flushPromises()

    // No partial payload over a half-mixed selection: the guard refuses
    // the whole start (a mixed send could double-assign the resolving
    // half under a payload the derivation cannot classify).
    expect(flow.dialog.open).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('an empty selection opens nothing', async () => {
    resetMockState(TINY_PROFILE)
    await Promise.all([useLibraryStore().load(), useProjectsStore().load()])
    const spy = vi.spyOn(useLibraryStore(), 'assignmentsBulk')
    const { flow } = mountFlow()

    flow.start()
    await flushPromises()

    expect(flow.dialog.open).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('the live start’s payload (the served columns, the main-first variants)', () => {
  it('the projects ride the served columns in order — id, name, color, the availability fact', async () => {
    resetMockState(TINY_PROFILE)
    // One unavailable column in the world (a row whose folder the read
    // serves unavailable): the payload's marking fact (T-450) must ride
    // the same derivation the apply-time plan uses — a hardcoded false
    // would redden here.
    mockState().projects[0]!.available = false
    const projects = useProjectsStore()
    await Promise.all([useLibraryStore().load(), projects.load()])
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([instructionRows()[0]!.id])

    flow.start()

    expect(flow.dialog.open).toBe(true)
    const columns = projects.columns
    // The literal per-column expectation (the staged fact: the first
    // world row is unavailable, the rest available) — no mirror of the
    // implementation's expression (rule 4).
    const [first, ...rest] = columns
    expect(flow.dialog.payload?.projects).toEqual([
      {
        id: first!.id,
        name: first!.name,
        color: first!.color,
        unavailable: true,
      },
      ...rest.map((column) => ({
        id: column.id,
        name: column.name,
        color: column.color,
        unavailable: false,
      })),
    ])
  })

  it('several selected rows carry no variant block', async () => {
    resetMockState(TINY_PROFILE)
    await Promise.all([useLibraryStore().load(), useProjectsStore().load()])
    const { ui, flow } = mountFlow()
    const ids = instructionRows().map((row) => row.id)
    ui.selectedRowIds.value = new Set(ids.slice(0, 2))

    flow.start()

    expect(flow.dialog.open).toBe(true)
    expect(flow.dialog.payload?.variants).toBeUndefined()
  })

  it('one selected row carries the main-first choices — the main as the wire’s null', async () => {
    resetMockState(TINY_PROFILE)
    await Promise.all([useLibraryStore().load(), useProjectsStore().load()])
    const { ui, flow } = mountFlow()
    const row = instructionRows()[0]!
    ui.selectedRowIds.value = new Set([row.id])

    flow.start()

    const variants = flow.dialog.payload?.variants
    expect(variants).toBeDefined()
    expect(variants?.[0]).toEqual({ id: null, name: row.variants.find((v) => v.isMain)?.name })
    const alternative = row.variants.find((v) => !v.isMain)
    expect(variants?.[1]).toEqual({ id: alternative?.id, name: alternative?.name })
  })
})

describe('the apply arm below the threshold (the REAL mock IPC)', () => {
  it('one all-none project sends the whole selection × the checked project, enabled, the wire’s null — and the fold lands', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [pid], true, null])
    await settleUntil(() => ids.every((id) => store.cellFor(id, pid).state === 'main'))
    for (const id of ids) {
      expect(store.cellFor(id, pid).state).toBe('main')
    }
  })

  it('a spied refusal records the envelope for the region alert and sends nothing further (D-439)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    // The mock cannot compose a wire refusal organically (the
    // reachability note); the SPIED outcome is the D-09 battery's
    // shape — the recording is the flow send's own observable.
    const envelope = mockAppError('E_VALIDATION', 'errors.validation')
    vi.spyOn(store, 'assignmentsBulk').mockResolvedValueOnce({ ok: false, error: envelope })
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])

    expect(store.writeError).toStrictEqual(envelope)
    // The next start clears the fact at its own send (the D-360 rule —
    // pin the lifecycle here: a second apply with a success answer
    // leaves the region clean).
    vi.spyOn(store, 'assignmentsBulk').mockResolvedValueOnce({
      ok: true,
      result: { changed: 0, alreadyAssigned: [] },
    })
    ui.selectedRowIds.value = new Set(ids)
    await applySelection(flow, [pid])
    expect(store.writeError).toBeNull()
  })

  it('a notice settling after the next start never buries the fresh start (the epoch gate, T-451)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const rowA = instructionRows()[0]!
    const rowB = instructionRows()[1]!
    // The mixed plan: row A already holds its main at BOTH projects
    // (the notice's already arm), row B is none at both (the send's
    // affected arm) — the two runs' notices then name DIFFERENT
    // project sets, so the pins read exact sentences.
    seedAssignment(first, rowA.id, {
      kind: 'variant',
      value: rowA.variants.find((v) => v.isMain)!.id,
    })
    seedAssignment(second, rowA.id, {
      kind: 'variant',
      value: rowA.variants.find((v) => v.isMain)!.id,
    })
    await Promise.all([store.load(), useProjectsStore().load()])
    // Run #1 checks the first project only: affected = row B @ first
    // (row A is already there) — its send parks in flight (the gate),
    // its notice unsettled while the world moves on.
    const real = store.assignmentsBulk.bind(store)
    let release: (() => void) | undefined
    vi.spyOn(store, 'assignmentsBulk').mockImplementationOnce(
      (ids, pids, enabled, variantId) =>
        new Promise((resolve) => {
          release = () => resolve(real(ids, pids, enabled, variantId))
        }),
    )
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([rowA.id, rowB.id])

    await applySelection(flow, [first])
    expect(flow.notice.value).toBeNull()

    // Run #2: a fresh start — the epoch moves, the notice area is
    // clean; the dialog reopens over both projects.
    ui.selectedRowIds.value = new Set([rowA.id, rowB.id])
    flow.start()
    await nextTick()
    expect(flow.notice.value).toBeNull()

    // The late answer lands — into the OLD epoch: dropped. Its text
    // would have named the first project only; the fresh start stays
    // clean.
    release?.()
    await flushPromises()
    expect(flow.notice.value).toBeNull()

    // Run #2 completes: after run #1's fold row B @ first is main, so
    // run #2's affected set is row B @ second only — the send runs for
    // real, and ITS notice settles in the CURRENT epoch with the
    // two-project already set (the literal, not a null-ness guess).
    flow.selection.value = [first, second]
    flow.dialog.hide('apply')
    await flushPromises()
    const firstName = useProjectsStore().byId.get(first)!.name
    const secondName = useProjectsStore().byId.get(second)!.name
    expect(flow.notice.value).toBe(
      i18n.global.t('shell.bulk.alreadyNotice', { names: `${firstName}, ${secondName}` }),
    )
  })

  it('the send carries the WHOLE selection even when a checked project already holds the row (reading 6 — the backend classifies the cross product)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const row = instructionRows()[0]!
    // The seed precedes the load: the read’s labels fold the stored row.
    // The row already holds its main variant in the FIRST project; the
    // second is none. The flow checks both.
    seedAssignment(first, row.id, {
      kind: 'variant',
      value: row.variants.find((v) => v.isMain)!.id,
    })
    await Promise.all([store.load(), useProjectsStore().load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first, second])

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([[row.id], [first, second], true, null])
    // The first project was not duplicated; the second took the main.
    await settleUntil(() => store.cellFor(row.id, second).state === 'main')
    expect(store.cellFor(row.id, first).state).toBe('main')
  })

  it('the 9 boundary sends directly — no confirmation opens', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    // Exactly 9 none pairs: 9 rows × 1 project.
    const ids = instructionRows()
      .slice(0, 9)
      .map((row) => row.id)
    expect(ids).toHaveLength(9)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])

    expect(flow.confirmDialog.open).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [pid], true, null])
  })
})

describe('the assign window’s cancel and close (P2-3, round 1)', () => {
  it('the cancel drops the flow — no send, no confirmation, no notice', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    flow.start()
    await nextTick()
    flow.selection.value = [pid]
    flow.dialog.hide('cancel')
    await flushPromises()

    expect(spy).not.toHaveBeenCalled()
    expect(flow.confirmDialog.open).toBe(false)
    expect(flow.notice.value).toBeNull()
  })

  it('the close (Esc) drops the flow the same way', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    flow.start()
    await nextTick()
    flow.selection.value = [pid]
    flow.dialog.hide('close')
    await flushPromises()

    expect(spy).not.toHaveBeenCalled()
    expect(flow.confirmDialog.open).toBe(false)
    expect(flow.notice.value).toBeNull()
  })
})

describe('the 10+ arm (UI-010, the confirmation and the snapshot)', () => {
  it('12 affected pairs open the confirmation with the exact count line; the cancel sends nothing', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    expect(ids).toHaveLength(12)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])

    expect(flow.confirmDialog.open).toBe(true)
    expect(flow.confirmDialog.payload?.text).toBe(
      'the main variant will be assigned in 12 assignments',
    )
    expect(spy).not.toHaveBeenCalled()

    flow.confirmDialog.hide('cancel')
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('the continue sends the SNAPSHOT — a selection folded in between does not leak into the send', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])
    expect(flow.confirmDialog.open).toBe(true)

    // The user’s selection changes while the confirmation stands: the
    // confirmed send must carry exactly the plan the count stated.
    ui.selectedRowIds.value = new Set([ids[0]!])
    flow.confirmDialog.hide('continue')
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [pid], true, null])
  })

  it('the confirmation’s close (Esc) drops the arm — nothing sends', async () => {
    resetMockState(BULK_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [pid])
    flow.confirmDialog.hide('close')
    await flushPromises()

    expect(spy).not.toHaveBeenCalled()
  })
})

describe('the variant arm (the single-row pick)', () => {
  it('the picked alternative rides its id; the default main rides the wire’s null', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const pid = projectIdOf()
    const row = instructionRows()[0]!
    const alternative = alternativeVariantIdOf(row)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    flow.start()
    await nextTick()
    flow.selection.value = [pid]
    flow.variantId.value = alternative
    flow.dialog.hide('apply')
    await flushPromises()
    expect(spy.mock.calls[0]).toEqual([[row.id], [pid], true, alternative])

    // The main choice (the radio default) travels as the wire’s own
    // null — never a main id that could go stale (D-314’s posture).
    // A different row: the first one’s pair is now the fold’s main
    // (the first send wrote it) and would be the no-op arm.
    const secondRow = instructionRows()[1]!
    ui.selectedRowIds.value = new Set([secondRow.id])
    spy.mockClear()
    flow.start()
    await nextTick()
    flow.selection.value = [pid]
    flow.variantId.value = null
    flow.dialog.hide('apply')
    await flushPromises()
    expect(spy.mock.calls[0]).toEqual([[secondRow.id], [pid], true, null])
  })

  it('the 10+ count line names the picked variant — one row over many checked projects (the variant line’s arm, reading 7)', async () => {
    resetMockState(VARIANT_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const projectIds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((index) => projectIdOf(index))
    expect(projectIds).toHaveLength(11)
    const row = instructionRows()[0]!
    const alternativeId = alternativeVariantIdOf(row)
    const alternativeName = row.variants.find((variant) => variant.id === alternativeId)!.name
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    flow.start()
    if (!flow.dialog.open) throw new Error('the flow did not open the assign dialog')
    await nextTick()
    flow.selection.value = projectIds
    flow.variantId.value = alternativeId
    flow.dialog.hide('apply')
    await flushPromises()

    // The variant block exists (one selected row); TEN available none
    // pairs arm the confirmation (the generator’s every-11th project is
    // unavailable and the row-8 law excludes it from the count) — and
    // the line names the picked variant, not "the main variant" (a
    // lying line is NFR-021’s failure).
    expect(flow.confirmDialog.open).toBe(true)
    expect(flow.confirmDialog.payload?.text).toBe(
      `"${alternativeName}" will be assigned in 10 assignments`,
    )
  })
})

describe('the answer’s changed equals the derived count (P2-4, round 1)', () => {
  /** A call-through spy: the flow runs the REAL store write; the test
   *  reads the very outcome the flow consumed (the ok gate's input). */
  const spyThrough = (store: ReturnType<typeof useLibraryStore>) => {
    const real = store.assignmentsBulk.bind(store)
    return vi
      .spyOn(store, 'assignmentsBulk')
      .mockImplementation((ids, pids, enabled, variantId) => real(ids, pids, enabled, variantId))
  }

  it('an all-none world: changed equals the whole selection x checked product', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    await Promise.all([store.load(), useProjectsStore().load()])
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const ids = instructionRows().map((row) => row.id)
    const spy = spyThrough(store)
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [first, second])

    expect(spy).toHaveBeenCalledTimes(1)
    const outcome = await spy.mock.results[0]!.value
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      // 3 instructions x 2 projects, every cell none — the derived
      // affectedCount (reading 2's classification) IS the backend's
      // changed count.
      expect(outcome.result.changed).toBe(6)
      expect(outcome.result.alreadyAssigned).toEqual([])
    }
  })

  it('a mixed world: changed counts only the none pairs — the variant-backed and custom pairs ride back untouched', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const rowA = instructionRows()[0]!
    const rowB = instructionRows()[1]!
    // The seeds precede the load: the read's labels fold the stored rows.
    // rowA holds a variant in the first project and a CUSTOM text in the
    // second (MAIN-007's own shapes); rowB is none everywhere.
    seedAssignment(first, rowA.id, {
      kind: 'variant',
      value: rowA.variants.find((v) => v.isMain)!.id,
    })
    seedAssignment(second, rowA.id, { kind: 'custom', value: 'Local override' })
    await Promise.all([store.load(), useProjectsStore().load()])
    const spy = spyThrough(store)
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([rowA.id, rowB.id])

    await applySelection(flow, [first, second])

    expect(spy).toHaveBeenCalledTimes(1)
    const outcome = await spy.mock.results[0]!.value
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      // Two rows x two checked projects: only rowB's two none pairs
      // change — rowA's variant pair and rowA's custom pair ride back
      // in already_assigned (the backend's belt; MAIN-007 included),
      // mapped to the store's camelCase view-model (the raw wire never
      // crosses out of the store). The derived affectedCount (2) IS
      // the backend's changed (2).
      expect(outcome.result.changed).toBe(2)
      expect(outcome.result.alreadyAssigned).toEqual([
        { projectId: first, instructionId: rowA.id },
        { projectId: second, instructionId: rowA.id },
      ])
    }
  })
})

describe('the already-assigned notice (S6’s Alt, D-347 reading 8)', () => {
  it('a variant-backed existing pair answers back as the notice naming the project — the pair is not duplicated', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const row = instructionRows()[0]!
    const alternative = row.variants.find((v) => !v.isMain)!.id
    // The seed precedes the load: the read’s labels fold the stored row.
    seedAssignment(first, row.id, { kind: 'variant', value: alternative })
    await Promise.all([store.load(), useProjectsStore().load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first, second])

    expect(spy).toHaveBeenCalledTimes(1)
    await settleUntil(() => flow.notice.value !== null)
    const firstName = useProjectsStore().byId.get(first)?.name
    expect(flow.notice.value).toBe(`Already assigned (left unchanged): ${firstName}`)
    // The variant was not replaced (S6’s Alt) — the cell’s exact stored
    // shape (the served union: the variant id plus the emptiness flag).
    expect(store.cellFor(row.id, first).state).toBe('variant')
    expect(store.cellFor(row.id, first)).toEqual({
      state: 'variant',
      variantId: alternative,
      isEmpty: false,
    })
  })

  it('a custom-only pair is NEVER named — MAIN-007’s exclusion keeps its own story', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const row = instructionRows()[0]!
    // The seed precedes the load: the read’s labels fold the stored row.
    seedAssignment(first, row.id, { kind: 'custom', value: 'Local override' })
    await Promise.all([store.load(), useProjectsStore().load()])
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first, second])

    // The custom cell stays custom, byte for byte of its stored shape
    // (the served union’s replace arm carries the mode).
    await settleUntil(() => store.cellFor(row.id, second).state === 'main')
    expect(store.cellFor(row.id, first)).toEqual({ state: 'custom', mode: 'replace' })
    // The second project took the main — no already-assigned pair
    // anywhere, so no notice.
    expect(flow.notice.value).toBeNull()
  })

  it('a custom pair beside a variant pair warns only for the variant-backed project', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const row = instructionRows()[0]!
    // The seeds precede the load: the read’s labels fold the stored rows.
    seedAssignment(first, row.id, {
      kind: 'variant',
      value: row.variants.find((v) => v.isMain)!.id,
    })
    seedAssignment(second, row.id, { kind: 'custom', value: 'Other override' })
    await Promise.all([store.load(), useProjectsStore().load()])
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first, second])

    await settleUntil(() => flow.notice.value !== null)
    const firstName = useProjectsStore().byId.get(first)?.name
    const secondName = useProjectsStore().byId.get(second)?.name
    expect(flow.notice.value).toBe(`Already assigned (left unchanged): ${firstName}`)
    expect(flow.notice.value).not.toContain(secondName ?? '')
    expect(store.cellFor(row.id, second).state).toBe('custom')
  })

  it('the 0-affected apply (all already assigned) hits no wire and still settles the notice', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const row = instructionRows()[0]!
    // The seed precedes the load: the read’s labels fold the stored row.
    seedAssignment(first, row.id, {
      kind: 'variant',
      value: row.variants.find((v) => v.isMain)!.id,
    })
    await Promise.all([store.load(), useProjectsStore().load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first])

    expect(spy).not.toHaveBeenCalled()
    const firstName = useProjectsStore().byId.get(first)?.name
    expect(flow.notice.value).toBe(`Already assigned (left unchanged): ${firstName}`)
  })

  it('the notice clears at the next start', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const first = projectIdOf(0)
    const row = instructionRows()[0]!
    // The seed precedes the load: the read’s labels fold the stored row.
    seedAssignment(first, row.id, {
      kind: 'variant',
      value: row.variants.find((v) => v.isMain)!.id,
    })
    await Promise.all([store.load(), useProjectsStore().load()])
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set([row.id])

    await applySelection(flow, [first])
    await settleUntil(() => flow.notice.value !== null)

    ui.selectedRowIds.value = new Set([row.id])
    flow.start()
    expect(flow.notice.value).toBeNull()
    expect(flow.dialog.open).toBe(true)
  })
})

describe('the unavailable column (the row-8 law, end to end)', () => {
  it('a checked-but-unavailable project is excluded from the send', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const first = projectIdOf(0)
    const second = projectIdOf(1)
    const ids = instructionRows().map((row) => row.id)
    markUnavailable(first)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { ui, flow } = mountFlow()
    ui.selectedRowIds.value = new Set(ids)

    await applySelection(flow, [first, second])

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [second], true, null])
  })
})
