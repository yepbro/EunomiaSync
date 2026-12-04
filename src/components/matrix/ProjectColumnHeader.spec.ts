// The column menu's bulk pair — the component battery (T-184, D-324).
// The AC's falsifiable oracles over the REAL mock IPC: the assign arm
// sends `assignments_bulk` with the right ids and the wire's
// active-main null and the fold answers in store.cellFor; the clear
// arm likewise; a custom cell — replace or extend — changes under
// NEITHER arm (MAIN-007, the card's own acceptance sentence); the 10+
// arm asks through the shared BulkConfirmDialog, the cancel sends
// nothing, the continue sends the confirmed snapshot (UI-010); the
// 9/10 boundary and the empty column arm exactly; the served seam is
// inert while unfed and loud when half-wired; the flow's refusals stay
// quiet (the family's recorded posture). The pure arms behind these
// pins are table-tested in column-bulk.spec.ts.
//
// The header states battery (T-176, D-338) rides in the same file —
// one header, one battery: the seed world's five states distinguish
// themselves without color (MAIN-028/NFR-020's acceptance), the dirty
// dot carries its fixed tooltip, the "⋮" is pinned to the cell's
// right edge at every label width (UI-023, the css fact source-pinned
// — happy-dom has no layout), and the served seam renders the
// projects store's live column (the store's Intl stamp, the raw
// instant's short date-time sub-line, the never-synced note, the
// live-wins rule, the stale-id fallback).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, TeleportStub } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick, provide } from 'vue'
import ProjectColumnHeader from './ProjectColumnHeader.vue'
import { createMatrixWarnFilter } from './warn-filter'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { formatDateTime, formatDayMonthTime } from '../../date'
import { appDialogComponents, appDialogsKey, type AppDialogs } from '../ui/app-dialogs'
import { useDialogs, type Dialogs } from '../ui/useDialogs'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { matrixUiKey, useMatrixUi, type MatrixUi } from '../../stores/matrix/ui'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import { useSyncStore } from '../../stores/sync/store'
import { mockEvents } from '../../ipc/mock/events'
import { rejectWith } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockAssignmentRow } from '../../ipc/mock/state'
import type { MockLibraryRow, MockProjectRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { Project } from '../../stores/projects/types'
import type { SyncRunOutcomeWire, SyncRunSummaryWire } from '../../ipc/contract'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the floating-owner.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'

/** The assignment target in the mock's own vocabulary — the seeded
 *  rows use the mock's shapes (the §5.7 posture). */
type SeedTarget = MockAssignmentRow['target']

// The two worlds. The wide one arms the 10+ dialog (12 instructions);
// the tiny one pins the below-threshold arms over the REAL mock. No
// pre-seeded assignments — every test states its own pairs (the §5.7
// posture, store.spec's).
const BULK_PROFILE: FixtureProfile = {
  seed: 184,
  projects: 2,
  instructions: 12,
  headings: 1,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 2,
  exclusions: 2,
}
const TINY_PROFILE: FixtureProfile = { ...BULK_PROFILE, seed: 1184, instructions: 3 }

// Each test's wrappers, unmounted in afterEach — a failed assertion
// must not leak live dismiss listeners into the next test (the
// floating-layers.spec discipline).
const mounted: VueWrapper[] = []
const track = (wrapper: VueWrapper): VueWrapper => {
  mounted.push(wrapper)
  return wrapper
}

/**
 * The bare-mount warning filter (the D-336/T-443 reading): the
 * header's floating-layer inject is the documented NULLABLE one —
 * bare mounts (this spec's harnesses and the DEV-showcase seed
 * posture) fall back to the module singleton and render their own
 * host, whose menu box the assertions read; providing the layer
 * through the mount options would need a host-rendering rig and
 * would move the tests off their subject. Vue warns "injection not
 * found" on that designed posture; the filter swallows only that one
 * warning class and re-emits every other diagnostic loudly (a
 * targeted filter, never blanket silence — the D-336 declined
 * direction; the mechanic is the shared createMatrixWarnFilter,
 * D-432).
 */
const bareFloatingWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
])

/** The wiring-loudness mounts carry a served id with exactly one of
 *  the two owners on purpose (the mount-time throw is the pin), so
 *  the missing owner's injection warning is the tested posture's
 *  by-product: each wiring filter is the bare-floating set plus that
 *  owner's class — an independent instance with its complete
 *  allowlist (D-432). */
const wiringActionsWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
  'injection "Symbol(eunomia.matrix-actions)" not found',
])
const wiringUiWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
  'injection "Symbol(eunomia.matrix-ui)" not found',
])

const project = (): Project => ({
  name: 'yepbro/site',
  label: 'YEPBRO',
  color: '#2563eb',
  description: '',
  path: '/srv/site',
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

/** The bulk-flow harness: the App.vue posture — the ONE actions owner,
 *  the ONE ui owner and the ONE app-dialogs owner provided (the
 *  registry owner rides the actions factory's input since T-478 — the
 *  missing-owner throw lives at the preview CALL, not at the mount),
 *  the header mounted with the served id, and
 *  the registry's render point below the header (App.vue's stack
 *  markup). The ui is exposed for the search/show-hidden arms, the
 *  dialogs owner for the preview-entry assertions. */
const BulkHarness = defineComponent({
  components: { ProjectColumnHeader },
  props: {
    project: { type: Object, required: true },
    projectId: { type: String, default: undefined },
  },
  setup(_, { expose }) {
    const ui = useMatrixUi()
    const dialogs = useDialogs<AppDialogs>(appDialogComponents)
    const openDialogs = dialogs.current
    provide(matrixActionsKey, createMatrixActions(dialogs))
    provide(matrixUiKey, ui)
    provide(appDialogsKey, dialogs)
    expose({ ui, dialogs })
    return { openDialogs }
  },
  template: `<div>
    <ProjectColumnHeader :project="project" :project-id="projectId" />
    <component
      :is="entry.component"
      v-for="entry in openDialogs"
      :key="entry.uid"
      :dialog="entry.dialog"
    />
  </div>`,
})

/** Half-wired mounts for the loudness pins: each provides exactly one
 *  of the two providers the carried id requires. */
const UiOnlyHarness = defineComponent({
  components: { ProjectColumnHeader },
  props: {
    project: { type: Object, required: true },
    projectId: { type: String, default: undefined },
  },
  setup() {
    provide(matrixUiKey, useMatrixUi())
    return {}
  },
  template: '<div><ProjectColumnHeader :project="project" :project-id="projectId" /></div>',
})
const ActionsOnlyHarness = defineComponent({
  components: { ProjectColumnHeader },
  props: {
    project: { type: Object, required: true },
    projectId: { type: String, default: undefined },
  },
  setup() {
    provide(matrixActionsKey, createMatrixActions())
    return {}
  },
  template: '<div><ProjectColumnHeader :project="project" :project-id="projectId" /></div>',
})

const mountHeader = (
  harness: typeof BulkHarness = BulkHarness,
  projectId?: string,
  stubTeleport = true,
): { wrapper: VueWrapper; ui: MatrixUi; dialogs: Dialogs<AppDialogs> } => {
  const wrapper = track(
    mount(harness, {
      props: { project: project(), projectId },
      global: {
        plugins: [i18n],
        config: { warnHandler: bareFloatingWarnHandler },
        // T-549/D-485 (review r1 P2-2): the asks anchor at document.body;
        // these flow pins render the teleport in place, and TeleportStub
        // (not the default stub) keeps the dialog subtree mounted across
        // owner re-renders. The anchor pins mount unstubbed.
        ...(stubTeleport ? { stubs: { Teleport: TeleportStub } } : {}),
      },
      attachTo: document.body,
    }),
  )
  // The harness exposes the ui owner it provides (the search and
  // Show-hidden arms write through it — the owner's refs, never a
  // fork) and the app-dialogs owner (the preview-entry assertions
  // read the registry's stack).
  const exposed = wrapper.vm as unknown as { ui: MatrixUi; dialogs: Dialogs<AppDialogs> }
  const ui = exposed.ui
  const dialogs = exposed.dialogs
  if (ui === undefined) throw new Error('the harness did not expose the ui owner')
  if (dialogs === undefined) throw new Error('the harness did not expose the dialogs owner')
  return { wrapper, ui, dialogs }
}

// --- The world's facts (ids, never names).

const instructionRows = (): (MockLibraryRow & { kind: 'instruction' })[] => {
  const rows = mockState().library.filter(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (rows.length === 0) throw new Error('world has no instruction rows')
  return rows
}

/** The fixture generator deterministically seeds ONE hidden
 *  instruction (the D-14 count fact) — the counting tests activate the
 *  whole set first, then state their own hidden rows. */
const activateAll = (): void => {
  for (const row of instructionRows()) row.state = 'active'
}

const projectIdOf = (): string => {
  const project = mockState().projects.find((candidate) => candidate.state === 'active')
  if (project === undefined) throw new Error('world has no active project')
  return project.id
}

const mainVariantIdOf = (row: MockLibraryRow & { kind: 'instruction' }): string => {
  const main = row.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (main === undefined) throw new Error('world instruction has no active main')
  return main.id
}

const alternativeVariantIdOf = (row: MockLibraryRow & { kind: 'instruction' }): string => {
  const alternative = row.variants.find((variant) => !variant.isMain && variant.state === 'active')
  if (alternative === undefined) throw new Error('world instruction has no active alternative')
  return alternative.id
}

/** Seeds one assignment row into the mock store (the tests state their
 *  own pairs — the §5.7 posture). */
const STAMP = '2026-11-29T00:00:00.000Z'
const seedAssignment = (projectId: string, instructionId: string, target: SeedTarget): void => {
  mockState().assignments.push({
    projectId,
    instructionId,
    target,
    createdAt: STAMP,
    updatedAt: STAMP,
  })
}

const settleUntil = async (predicate: () => boolean): Promise<void> => {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await flushPromises()
  }
  throw new Error('the bulk write did not settle within the drain bound')
}

// --- The menu drivers.

const menuButton = (wrapper: VueWrapper, label: string) => {
  const button = wrapper.findAll('.column-menu button').find((node) => node.text() === label)
  if (button === undefined) throw new Error(`the column menu has no "${label}" item`)
  return button
}

/** Opens the "⋮" menu and clicks one item by its label. */
const clickMenuItem = async (wrapper: VueWrapper, label: string): Promise<void> => {
  await wrapper.find('.col-menu-btn').trigger('click')
  await clickMenuItemOpen(wrapper, label)
}

/** Clicks one item of an already-open menu. */
const clickMenuItemOpen = async (wrapper: VueWrapper, label: string): Promise<void> => {
  await menuButton(wrapper, label).trigger('click')
  await nextTick()
}

const dialogText = (wrapper: VueWrapper): string => {
  const line = wrapper.find('.modal-text')
  if (!line.exists()) throw new Error('the confirmation dialog is not open')
  // The parity pair (D-492): the AT-read name span is the oracle — the
  // raw textContent doubles since the pair landed (the hidden span +
  // the aria-hidden twin). The span must stay visible to AT: a
  // doubly-hidden span would silence the ask while every text read
  // still passes (the r2 guard, mirroring AppErrorAlert's atText).
  const span = line.get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

const clickDialogButton = async (wrapper: VueWrapper, value: string): Promise<void> => {
  const button = wrapper.find(`button[value="${value}"]`)
  if (!button.exists()) throw new Error(`no ${value} button in the dialog`)
  ;(button.element as HTMLButtonElement).click()
  await nextTick()
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  // A spy on the facade or a store method restores (the per-test
  // hygiene; all spies here are call-through or store-level).
  vi.restoreAllMocks()
})

describe('the assign arm sends assignments_bulk over the REAL mock (the AC oracle)', () => {
  it('an all-none column sends every visible id, enabled true, the active-main null — and the fold lands them all', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    expect(ids).toHaveLength(3)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [pid], true, null])
    await settleUntil(() => ids.every((id) => store.cellFor(id, pid).state === 'main'))
    for (const id of ids) {
      expect(store.cellFor(id, pid).state).toBe('main')
    }
  })

  it('the ui search slice scopes the send — only matching instructions ride (the READ-ONLY consumption)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    // Known titles BEFORE the load: the mock rows are mutable (the
    // §5.7 posture), and the served tree carries the renamed facts.
    const rows = instructionRows()
    rows[0].title = 'Run the formatter'
    rows[1].title = 'Ship the release'
    rows[2].title = 'Write the docs'
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper, ui } = mountHeader(BulkHarness, pid)
    ui.searchQuery.value = '  FORMATTER '

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([[rows[0].id], [pid], true, null])
  })

  it('the ui collapse slice scopes the send — the SERVED heading id is the token (the wiring pin, round-1 P2-1)', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    // The world's one heading splits the document order: the rows
    // before it are its elders (no owner heading), the rows after it
    // are its section (ALG-021). The before rows are pre-assigned so
    // the assign arm's only candidates are the after rows — then the
    // token decides whether those candidates are visible at all.
    const served = store.rows
    const headingIndex = served.findIndex((row) => row.kind === 'heading')
    expect(headingIndex).toBeGreaterThan(0)
    const heading = served[headingIndex]
    if (heading.kind !== 'heading') throw new Error('unreachable')
    const before = served
      .slice(0, headingIndex)
      .filter((row) => row.kind === 'instruction')
      .map((row) => row.id)
    const after = served
      .slice(headingIndex + 1)
      .filter((row) => row.kind === 'instruction')
      .map((row) => row.id)
    expect(before.length).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(0)
    for (const id of before) {
      expect(await store.setAssignment(pid, id, true, null)).toEqual({ ok: true })
    }
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper, ui } = mountHeader(BulkHarness, pid)

    // The served id in the set conceals the section: the assign arm's
    // candidates are all hidden and the visible rows are already
    // assigned — nothing rides.
    ui.collapsedSectionIds.value = new Set([heading.id])
    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('.modal-text').exists()).toBe(false)

    // The TITLE token (the seed world's writer shape) matches no
    // heading id — nothing conceals, the section's none-cells ride.
    // The id token is this flow's contract, pinned at the header
    // boundary.
    ui.collapsedSectionIds.value = new Set([heading.title])
    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([after, [pid], true, null])
  })
})

describe('the clear arm sends assignments_bulk over the REAL mock', () => {
  it('variant-backed cells ride enabled false — the fold returns them to none', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    const rows = instructionRows()
    const mainId = mainVariantIdOf(rows[0])
    const altId = alternativeVariantIdOf(rows[1])
    seedAssignment(pid, rows[0].id, { kind: 'variant', value: mainId })
    seedAssignment(pid, rows[1].id, { kind: 'variant', value: altId })
    await store.load()
    expect(store.cellFor(rows[0].id, pid).state).toBe('main')
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Clear column')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([[rows[0].id, rows[1].id], [pid], false, null])
    await settleUntil(
      () =>
        store.cellFor(rows[0].id, pid).state === 'none' &&
        store.cellFor(rows[1].id, pid).state === 'none',
    )
  })

  it('an all-none column has nothing to clear — no send, no dialog', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Clear column')
    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })
})

describe('MAIN-007: a custom cell changes under NEITHER arm (the AC)', () => {
  /** none + main + custom-replace + custom-extend in one column; the
   *  world's remaining instructions are concealed (hidden) so the
   *  four seeded rows are the entire visible set. */
  const seedMixed = async (): Promise<{
    pid: string
    noneId: string
    mainId: string
    replaceId: string
    extendId: string
    extendBaseId: string
    extendSupplement: string
  }> => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    const pid = projectIdOf()
    const rows = instructionRows().slice(0, 4)
    for (const row of instructionRows().slice(4)) row.state = 'hidden'
    const mainVariant = mainVariantIdOf(rows[1])
    const extendBase = alternativeVariantIdOf(rows[3])
    const extendSupplement = ' the supplement'
    seedAssignment(pid, rows[1].id, { kind: 'variant', value: mainVariant })
    seedAssignment(pid, rows[2].id, { kind: 'custom', value: 'project-specific text' })
    seedAssignment(pid, rows[3].id, {
      kind: 'extend',
      value: { base: extendBase, supplement: extendSupplement },
    })
    await Promise.all([store.load(), projects.load()])
    return {
      pid,
      noneId: rows[0].id,
      mainId: rows[1].id,
      replaceId: rows[2].id,
      extendId: rows[3].id,
      extendBaseId: extendBase,
      extendSupplement,
    }
  }

  it('assign: only the none-cell rides the send — the custom texts and the main stay', async () => {
    const world = await seedMixed()
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, world.pid)

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([[world.noneId], [world.pid], true, null])
    await settleUntil(() => store.cellFor(world.noneId, world.pid).state === 'main')
    // The untouched cells hold their truth (MAIN-007): the main stays,
    // the replace cell keeps its text, the extend cell keeps its exact
    // base (round-1 P3-5: compared to the seeded id, not "non-empty").
    expect(store.cellFor(world.mainId, world.pid).state).toBe('main')
    expect(store.cellFor(world.replaceId, world.pid)).toEqual({ state: 'custom', mode: 'replace' })
    const extendCell = store.cellFor(world.extendId, world.pid)
    expect(extendCell.state).toBe('custom')
    expect(
      extendCell.state === 'custom' && extendCell.mode === 'extend' ? extendCell.baseVariantId : '',
    ).toBe(world.extendBaseId)
  })

  it('clear: only the variant-backed cell rides — the custom rows persist in the store', async () => {
    const world = await seedMixed()
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, world.pid)

    await clickMenuItem(wrapper, 'Clear column')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([[world.mainId], [world.pid], false, null])
    await settleUntil(() => store.cellFor(world.mainId, world.pid).state === 'none')
    // The custom rows survive the clear UNCHANGED — the raw stored
    // targets compared field for field (round-1 P3-5; MAIN-007's
    // belt: the mock keeps them, the backend answers them into
    // already_assigned).
    const raw = mockState().assignments.filter((row) => row.projectId === world.pid)
    const replaceRow = raw.find((row) => row.instructionId === world.replaceId)
    expect(replaceRow).toBeDefined()
    expect(replaceRow?.target).toEqual({ kind: 'custom', value: 'project-specific text' })
    const extendRow = raw.find((row) => row.instructionId === world.extendId)
    expect(extendRow?.target).toEqual({
      kind: 'extend',
      value: { base: world.extendBaseId, supplement: world.extendSupplement },
    })
    expect(store.cellFor(world.replaceId, world.pid).state).toBe('custom')
  })
})

describe('the 10+ confirmation (UI-010)', () => {
  it('the bulk confirm anchors at the document root (T-549/D-485): body holds the dialog, the header fragment does not', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const { wrapper } = mountHeader(BulkHarness, projectIdOf(), false)

    await clickMenuItem(wrapper, 'Assign all visible')

    const dialog = document.querySelector('body > dialog[open]')
    expect(dialog).not.toBeNull()
    expect(wrapper.element.contains(dialog)).toBe(false)
    expect(dialog!.querySelector('h2')?.textContent).toBe('Bulk change')
  })

  it('12 affected open the dialog with the count; cancel sends nothing; continue sends the snapshot', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const pid = projectIdOf()
    const ids = instructionRows().map((row) => row.id)
    expect(ids).toHaveLength(12)
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Assign all visible')
    // The ask: the count rides the payload text (the exact plural),
    // read through the parity pair (D-492): the AT-read name span
    // carries the composed question, the aria-hidden twin the same
    // string — a mutant stripping the span or un-hiding the twin reds
    // here.
    expect(wrapper.find('.modal-text').exists()).toBe(true)
    expect(dialogText(wrapper)).toBe('the main variant will be assigned in 12 assignments')
    expect(wrapper.get('.modal-text span[aria-hidden="true"]').text()).toBe(
      'the main variant will be assigned in 12 assignments',
    )
    expect(spy).not.toHaveBeenCalled()

    // Cancel: the arm drops, nothing sends.
    await clickDialogButton(wrapper, 'cancel')
    expect(wrapper.find('.modal-text').exists()).toBe(false)
    expect(spy).not.toHaveBeenCalled()

    // Re-arm and continue: the send carries the confirmed SNAPSHOT —
    // even after the world moved under the open ask (round-1 P3-3:
    // one cell assigned through another live path between the arm and
    // the continue; a re-derivation at continue time would send 11).
    await clickMenuItem(wrapper, 'Assign all visible')
    expect(dialogText(wrapper)).toBe('the main variant will be assigned in 12 assignments')
    const movedId = ids[0]
    expect(await store.setAssignment(pid, movedId, true, null)).toEqual({ ok: true })
    expect(store.cellFor(movedId, pid).state).toBe('main')
    await clickDialogButton(wrapper, 'continue')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, [pid], true, null])
    await settleUntil(() => ids.every((id) => store.cellFor(id, pid).state === 'main'))
  })

  it('9 affected stay under the threshold — the send is direct, no dialog', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    const pid = projectIdOf()
    // Exactly three instructions hidden while Show hidden is off —
    // 9 remain visible (the boundary below the threshold by the
    // settled visible-set semantics).
    const rows = instructionRows()
    for (const row of rows.slice(0, 3)) row.state = 'hidden'
    await Promise.all([store.load(), projects.load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(wrapper.find('.modal-text').exists()).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    const visibleIds = rows.slice(3).map((row) => row.id)
    expect(spy.mock.calls[0]).toEqual([visibleIds, [pid], true, null])
  })

  it('Show hidden on brings the hidden rows back — 12 affected arm the dialog again', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    const pid = projectIdOf()
    const rows = instructionRows()
    for (const row of rows.slice(0, 3)) row.state = 'hidden'
    await Promise.all([store.load(), projects.load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper, ui } = mountHeader(BulkHarness, pid)
    ui.showHidden.value = true

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(wrapper.find('.modal-text').exists()).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })

  it('the clear arm names its count the same way', async () => {
    resetMockState(BULK_PROFILE)
    activateAll()
    const store = useLibraryStore()
    const projects = useProjectsStore()
    const pid = projectIdOf()
    const rows = instructionRows()
    // Ten variant-backed cells — the clear arm's 10+ boundary.
    const seeded = rows.slice(0, 10)
    for (const row of seeded) {
      seedAssignment(pid, row.id, { kind: 'variant', value: mainVariantIdOf(row) })
    }
    await Promise.all([store.load(), projects.load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Clear column')
    expect(dialogText(wrapper)).toBe('10 assignments will be cleared')
    await clickDialogButton(wrapper, 'continue')
    expect(spy.mock.calls[0]).toEqual([seeded.map((row) => row.id), [pid], false, null])
  })
})

describe('an empty column sends nothing (the 0-affected boundary)', () => {
  it('assign over an all-assigned column — no send, no dialog', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    const pid = projectIdOf()
    for (const row of instructionRows()) {
      seedAssignment(pid, row.id, { kind: 'variant', value: mainVariantIdOf(row) })
    }
    await Promise.all([store.load(), projects.load()])
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, pid)

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })
})

describe('the refusal stays quiet (the family posture, D-314 P2-5)', () => {
  it('a stale projectId refuses on the wire — no crash, the store untouched', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const rowsBefore = store.rows
    const spy = vi.spyOn(store, 'assignmentsBulk')
    const { wrapper } = mountHeader(BulkHarness, 'no-such-project-id')

    await clickMenuItem(wrapper, 'Assign all visible')
    await flushPromises()
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.results[0]?.type).toBe('return')
    // The outcome resolved (never rejected — the store answers
    // WriteOutcome); the fold touched nothing.
    expect(store.rows).toBe(rowsBefore)
    const pid = projectIdOf()
    for (const row of instructionRows()) {
      expect(store.cellFor(row.id, pid).state).toBe('none')
    }
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })
})

describe('the served seam (D-324 reading 4)', () => {
  it('unfed (the demo world): the items close the menu and write nothing', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const bulk = vi.spyOn(store, 'assignmentsBulk')
    const reorder = vi.spyOn(ipc.commands, 'projectsReorder')
    const { wrapper } = mountHeader(BulkHarness, undefined)

    await clickMenuItem(wrapper, 'Assign all visible')
    expect(bulk).not.toHaveBeenCalled()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
    await clickMenuItem(wrapper, 'Clear column')
    expect(bulk).not.toHaveBeenCalled()
    // The column-order pair rides the same seam (T-179): unfed, the
    // items close the menu and write nothing.
    await clickMenuItem(wrapper, 'Move left')
    expect(reorder).not.toHaveBeenCalled()
    await clickMenuItem(wrapper, 'Move right')
    expect(reorder).not.toHaveBeenCalled()
    // The menu itself closed — the skeleton posture unchanged.
    expect(wrapper.find('.column-menu').exists()).toBe(false)
  })

  it('a carried id without the actions provider throws at mount (the wiring is loud)', () => {
    resetMockState(TINY_PROFILE)
    expect(() =>
      mount(UiOnlyHarness, {
        props: { project: project(), projectId: 'project-1' },
        global: {
          plugins: [i18n],
          // The loudness pin mounts OUTSIDE the actions provider on
          // purpose — the throw is the oracle; its injection warning
          // is the tested posture's by-product (the D-336/T-443
          // targeted-filter reading).
          config: { warnHandler: wiringActionsWarnHandler },
        },
      }),
    ).toThrow('outside the App-level matrix actions provider')
  })

  it('a carried id without the ui owner throws at mount (the wiring is loud)', () => {
    resetMockState(TINY_PROFILE)
    setActivePinia(createPinia())
    expect(() =>
      mount(ActionsOnlyHarness, {
        props: { project: project(), projectId: 'project-1' },
        global: {
          plugins: [i18n],
          config: { warnHandler: wiringUiWarnHandler },
        },
      }),
    ).toThrow('without the matrix UI provider')
  })
})

describe('the file-preview entry points (T-359, MAIN-033, UI-002, D-203)', () => {
  // The wire-as-oracle posture (the dialog battery's): the window's
  // path/content expectations are read from the mock commands BEFORE
  // the entry is driven, so the pin fails on either side's drift.
  const stageAssignedWorld = async (): Promise<{
    projectId: string
    targetPath: string
  }> => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const projectId = projectIdOf()
    const instruction = instructionRows()[0] as MockLibraryRow & { kind: 'instruction' }
    const main = instruction.variants.find(
      (variant) => variant.isMain && variant.state === 'active',
    )
    if (main === undefined) throw new Error('world instruction has no active main')
    const STAMP = '2026-11-29T00:00:00.000Z'
    mockState().assignments.push({
      projectId,
      instructionId: instruction.id,
      target: { kind: 'variant', value: main.id },
      createdAt: STAMP,
      updatedAt: STAMP,
    })
    const build = await ipc.commands.projectBuildPreview(projectId)
    expect(build.text).not.toBe('')
    return { projectId, targetPath: build.target_path }
  }

  it('the header icon opens the ONE preview window over the served id', async () => {
    const { projectId, targetPath } = await stageAssignedWorld()
    const { wrapper, dialogs } = mountHeader(BulkHarness, projectId)

    await wrapper.get('.proj-preview').trigger('click')
    await flushPromises()

    // The registry holds exactly the preview kind, addressed by the
    // carried id (D-203: the icon is one of the two entry points).
    expect(dialogs.current.value.map((entry) => entry.kind)).toEqual(['projects.preview'])
    expect(dialogs.current.value[0]?.dialog.payload).toEqual({ projectId })
    // The window rendered (the stack's render point in the harness,
    // App.vue's markup) and the path is the wire's own answer.
    expect(wrapper.get('.fp-path').text()).toBe(targetPath)
    expect(wrapper.find('.ie-preview').exists()).toBe(true)
  })

  it('the menu\'s FIRST item ("Preview file…") opens the same window', async () => {
    const { projectId, targetPath } = await stageAssignedWorld()
    const { wrapper, dialogs } = mountHeader(BulkHarness, projectId)
    // The replaced skeleton test's surviving intent (the round-2
    // P3-1): the preview entry must not ALSO drive the bulk flow —
    // the confirmation dialog and the send are the bulk items' own
    // path, never the preview's side effect.
    const bulkSpy = vi.spyOn(useLibraryStore(), 'assignmentsBulk')

    // The order pin (MAIN-033): the preview item is the menu's FIRST.
    await wrapper.find('.col-menu-btn').trigger('click')
    await nextTick()
    const menuButtons = wrapper.findAll('.column-menu button')
    expect(menuButtons[0]?.text()).toBe('Preview file…')
    await menuButtons[0]?.trigger('click')
    await nextTick()
    await flushPromises()

    expect(dialogs.current.value.map((entry) => entry.kind)).toEqual(['projects.preview'])
    expect(dialogs.current.value[0]?.dialog.payload).toEqual({ projectId })
    expect(wrapper.get('.fp-path').text()).toBe(targetPath)
    expect(bulkSpy).not.toHaveBeenCalled()
    // The menu closed with the select (the floating owner's flow).
    expect(wrapper.find('.column-menu').exists()).toBe(false)
  })

  it('unfed, neither entry opens anything — the demo world stays inert', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    // The inertness is pinned POSITIVELY and NEGATIVELY (the round-2
    // P3-2): the registry stays empty, AND no handler error escapes —
    // a removed guard would throw a TypeError inside the click
    // handlers (post-mount handler errors bypass VTU's mount-scoped
    // handler), so the collector is what reddens that mutant.
    const handled: string[] = []
    const wrapper = track(
      mount(BulkHarness, {
        props: { project: project(), projectId: undefined },
        global: {
          plugins: [i18n],
          config: {
            warnHandler: bareFloatingWarnHandler,
            errorHandler(_err: unknown, _instance: unknown, info: string) {
              handled.push(info)
            },
          },
        },
        attachTo: document.body,
      }),
    )

    // The icon: nothing opens.
    await wrapper.get('.proj-preview').trigger('click')
    await flushPromises()
    // The menu item: the menu closes, nothing opens.
    await wrapper.find('.col-menu-btn').trigger('click')
    await nextTick()
    await wrapper.findAll('.column-menu button')[0]?.trigger('click')
    await nextTick()
    await flushPromises()

    expect(wrapper.find('.column-menu').exists()).toBe(false)
    expect(handled).toEqual([])
    const dialogs = (wrapper.vm as unknown as { dialogs: Dialogs<AppDialogs> }).dialogs
    expect(dialogs?.current.value).toEqual([])
  })

  it('the preview rides the actions seam — the provider’s arm is the one call (T-478)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const projectId = projectIdOf()
    // The seam harness: the actions factory receives a registry
    // recorder — the header's call must LAND in it (the direct-call
    // mutation cannot: without the app-dialogs provider the header's
    // old path throws, and this pin reddens).
    const opened: Array<{ kind: string; payload: unknown }> = []
    const SeamHarness = defineComponent({
      components: { ProjectColumnHeader },
      props: {
        project: { type: Object, required: true },
        projectId: { type: String, default: undefined },
      },
      setup() {
        provide(
          matrixActionsKey,
          createMatrixActions({
            open: (kind: keyof AppDialogs, payload: unknown) => {
              opened.push({ kind, payload })
              return Promise.resolve(undefined as never)
            },
          }),
        )
        provide(matrixUiKey, useMatrixUi())
        return {}
      },
      template: '<div><ProjectColumnHeader :project="project" :project-id="projectId" /></div>',
    })
    const wrapper = track(
      mount(SeamHarness, {
        props: { project: project(), projectId },
        global: { plugins: [i18n], config: { warnHandler: bareFloatingWarnHandler } },
        attachTo: document.body,
      }),
    )

    await wrapper.get('.proj-preview').trigger('click')
    await flushPromises()

    expect(opened).toEqual([{ kind: 'projects.preview', payload: { projectId } }])
  })

  it('a carried id without the app-dialogs provider: the mount survives, the preview call throws at the seam (the loudness moved into the action, T-478)', async () => {
    // The full matrix wiring minus the registry — the registry owner
    // moved INTO the actions factory's input (T-478): the header
    // mounts, and the loudness fires at the CALL through the seam.
    resetMockState(TINY_PROFILE)
    const FullMinusDialogs = defineComponent({
      components: { ProjectColumnHeader },
      props: {
        project: { type: Object, required: true },
        projectId: { type: String, default: undefined },
      },
      setup() {
        provide(matrixActionsKey, createMatrixActions())
        provide(matrixUiKey, useMatrixUi())
        return {}
      },
      template: '<div><ProjectColumnHeader :project="project" :project-id="projectId" /></div>',
    })
    setActivePinia(createPinia())
    const handled: string[] = []
    const wrapper = mount(FullMinusDialogs, {
      props: { project: project(), projectId: 'project-1' },
      global: {
        plugins: [i18n],
        config: {
          warnHandler: bareFloatingWarnHandler,
          errorHandler(err: unknown) {
            handled.push(String(err))
          },
        },
      },
      attachTo: document.body,
    })
    try {
      // The loudness moved into the action (T-478): the click's
      // handler throws THROUGH the seam — the app's collector is what
      // sees it (the unfed test's own posture).
      await wrapper.get('.proj-preview').trigger('click')
      await flushPromises()
      expect(
        handled.some((line) => line.includes('MatrixActions.header.previewFile')),
        `the preview call must throw through the seam; got: ${handled.join(' | ')}`,
      ).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })
})

/* ------------------------------------------------------------------ *
 * The column order battery (T-179, PRJ-019/020, D-366): the menu     *
 * pair is the keyboard alternative, the drag the pointer arm — both  *
 * over the REAL mock IPC, both composing the COMPLETE active list    *
 * through the pure derivation (table-tested in projects/reorder).    *
 * ------------------------------------------------------------------ */

// Three ACTIVE columns — the order pins need at least two, the drag
// pins three (a middle source, a right target).
const REORDER_PROFILE: FixtureProfile = {
  seed: 185,
  projects: 3,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** Loads the projects store over the fresh world and answers the
 *  active ids in wire order — the pins' vocabulary is the world's own
 *  ids, never invented (rule 3). */
const stageReorder = async (): Promise<readonly string[]> => {
  resetMockState(REORDER_PROFILE)
  const projects = useProjectsStore()
  await projects.load()
  return projects.columns.map((column) => column.id)
}

/** Two served headers side by side (the drag needs a source and a
 *  target): the App.vue posture — the ONE actions owner and the ONE
 *  ui owner provided. */
const DragHarness = defineComponent({
  components: { ProjectColumnHeader },
  props: {
    project: { type: Object, required: true },
    sourceId: { type: String, default: undefined },
    targetId: { type: String, default: undefined },
  },
  setup() {
    // The registry owner rides the actions factory's input (T-478):
    // one owner, passed to the factory AND provided — the drag tests
    // never drive the preview arm, but the posture matches App.vue's.
    const dialogs = useDialogs<AppDialogs>(appDialogComponents)
    provide(matrixActionsKey, createMatrixActions(dialogs))
    provide(matrixUiKey, useMatrixUi())
    provide(appDialogsKey, dialogs)
    return {}
  },
  template:
    '<div><ProjectColumnHeader :project="project" :project-id="sourceId" />' +
    '<ProjectColumnHeader :project="project" :project-id="targetId" /></div>',
})

const mountDrag = (sourceId: string | undefined, targetId: string | undefined): VueWrapper =>
  track(
    mount(DragHarness, {
      props: { project: project(), sourceId, targetId },
      global: { plugins: [i18n], config: { warnHandler: bareFloatingWarnHandler } },
      attachTo: document.body,
    }),
  )

/**happy-dom has no layout: a header element's rect is stubbed where a
 * side pin needs the pointer's half to decide (the D-360 P3-2
 * readSource posture's geometry twin). */
const spanRect = (el: Element, left: number, width: number): void => {
  ;(el as HTMLElement).getBoundingClientRect = () =>
    ({
      left,
      width,
      top: 0,
      height: 40,
      right: left + width,
      bottom: 40,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
}

/** The dataTransfer fake carrying exactly what the drag module reads. */
const dragTransfer = (types: readonly string[] = ['application/x-eunomia-project-column']) => {
  const payload = new Map<string, string>()
  return {
    types: [...types],
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type: string, value: string) => {
      payload.set(type, value)
    },
    getData: (type: string) => payload.get(type) ?? '',
  }
}

describe('the menu pair sends projects_reorder over the REAL mock (the keyboard arm)', () => {
  it('"Move left" on the middle column sends the composed list and the reload reorders the store', async () => {
    const ids = await stageReorder()
    const [first, middle, last] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const { wrapper } = mountHeader(BulkHarness, middle)

    await clickMenuItem(wrapper, 'Move left')
    // The committed write reloaded the store: the fresh read serves
    // the new order — saved right away (the AC; the reload is the
    // truth, never an optimistic splice). The settle drains the
    // send → reload chain before the wire pins read.
    await settleUntil(() => projects.columns[0]?.id === middle)
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]?.[0]).toEqual([middle, first, last])
    expect(projects.columns.map((column) => column.id)).toEqual([middle, first, last])
    expect(projects.writeError).toBeNull()
    expect(wrapper.find('.column-menu').exists()).toBe(false)
  })

  it('"Move right" on the last column sends nothing — the boundary is refusal-inert by derivation', async () => {
    const ids = await stageReorder()
    const [, , last] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const { wrapper } = mountHeader(BulkHarness, last)

    await clickMenuItem(wrapper, 'Move right')
    await flushPromises()
    expect(wire).not.toHaveBeenCalled()
    expect(projects.columns.map((column) => column.id)).toEqual(ids)
    expect(projects.writeError).toBeNull()
  })

  it('"Move left" on the first column sends nothing — the other boundary arm', async () => {
    const ids = await stageReorder()
    const [first] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const { wrapper } = mountHeader(BulkHarness, first)

    await clickMenuItem(wrapper, 'Move left')
    await flushPromises()
    expect(wire).not.toHaveBeenCalled()
    expect(projects.columns.map((column) => column.id)).toEqual(ids)
  })
})

describe('the drag sends projects_reorder over the REAL mock (the pointer arm)', () => {
  it('dragstart → dragover (the target) → drop composes the placement; the reload reorders the store', async () => {
    const ids = await stageReorder()
    const [first, middle, last] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const wrapper = mountDrag(middle, last)
    const headers = wrapper.findAll('.c-proj')
    expect(headers).toHaveLength(2)
    // The served seam arms the attribute (the unfed arm pins false).
    // The property is unimplemented in happy-dom — the attribute is
    // the pinned fact.
    expect(headers[0]!.attributes('draggable')).toBe('true')

    const transfer = dragTransfer()
    await headers[0]!.trigger('dragstart', { dataTransfer: transfer })
    // The pointer half of the target decides the side: the RIGHT half
    // of the last column (rect 150..300, midpoint 225) inserts the
    // middle one AFTER it (the swap the ±1 step would also compose).
    spanRect(headers[1]!.element, 150, 150)
    await headers[1]!.trigger('dragover', { dataTransfer: transfer, clientX: 260 })
    await headers[1]!.trigger('drop', { dataTransfer: transfer, clientX: 260 })
    await settleUntil(() => projects.columns[2]?.id === middle)
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]?.[0]).toEqual([first, last, middle])
    expect(projects.columns.map((column) => column.id)).toEqual([first, last, middle])
    expect(projects.writeError).toBeNull()
  })

  it('the hover paints the side class; the dragend clears the source and the hover paint', async () => {
    const ids = await stageReorder()
    const [, middle, last] = ids
    const wrapper = mountDrag(middle, last)
    const headers = wrapper.findAll('.c-proj')
    const transfer = dragTransfer()
    await headers[0]!.trigger('dragstart', { dataTransfer: transfer })
    expect(headers[0]!.classes()).toContain('drag-source')
    spanRect(headers[1]!.element, 150, 150)
    await headers[1]!.trigger('dragover', { dataTransfer: transfer, clientX: 40 })
    expect(headers[1]!.classes()).toContain('drop-before')
    expect(headers[1]!.classes()).not.toContain('drop-after')
    await headers[1]!.trigger('dragleave', { dataTransfer: transfer })
    expect(headers[1]!.classes()).not.toContain('drop-before')
    await headers[0]!.trigger('dragend', { dataTransfer: transfer })
    expect(headers[0]!.classes()).not.toContain('drag-source')
  })

  it('a drop on the target half whose state is already asked sends nothing (the derived no-op)', async () => {
    const ids = await stageReorder()
    const [, middle, last] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const wrapper = mountDrag(middle, last)
    const headers = wrapper.findAll('.c-proj')
    const transfer = dragTransfer()
    await headers[0]!.trigger('dragstart', { dataTransfer: transfer })
    // The middle column dropped BEFORE the last one is already the
    // world's order — the derivation answers null, nothing sends.
    spanRect(headers[1]!.element, 150, 150)
    await headers[1]!.trigger('dragover', { dataTransfer: transfer, clientX: 40 })
    await headers[1]!.trigger('drop', { dataTransfer: transfer, clientX: 40 })
    await flushPromises()
    expect(wire).not.toHaveBeenCalled()
    expect(projects.columns.map((column) => column.id)).toEqual(ids)
    expect(projects.writeError).toBeNull()
  })

  it('an unfed header is no drag source and refuses hover-drops — the demo world stays inert', async () => {
    await stageReorder()
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const wrapper = mountDrag(undefined, undefined)
    const headers = wrapper.findAll('.c-proj')
    expect(headers).toHaveLength(2)
    // draggable is bound to the served seam: unfed, the attribute
    // reads false on both (the property is unimplemented in
    // happy-dom — the attribute is the pinned fact).
    expect(headers[0]!.attributes('draggable')).toBe('false')
    expect(headers[1]!.attributes('draggable')).toBe('false')
    const transfer = dragTransfer()
    await headers[0]!.trigger('dragstart', { dataTransfer: transfer })
    expect(headers[0]!.classes()).not.toContain('drag-source')
    await headers[1]!.trigger('dragover', { dataTransfer: transfer, clientX: 40 })
    expect(headers[1]!.classes()).not.toContain('drop-before')
    expect(headers[1]!.classes()).not.toContain('drop-after')
    await headers[1]!.trigger('drop', { dataTransfer: transfer })
    expect(wire).not.toHaveBeenCalled()
    expect(projects.writeError).toBeNull()
  })

  it('a FOREIGN drag (the private type absent) never arms a column drop', async () => {
    const ids = await stageReorder()
    const [, middle, last] = ids
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    const wrapper = mountDrag(middle, last)
    const headers = wrapper.findAll('.c-proj')
    const foreign = dragTransfer(['text/plain'])
    // No arming dragstart — a text selection drags INTO the header.
    await headers[1]!.trigger('dragover', { dataTransfer: foreign, clientX: 40 })
    expect(headers[1]!.classes()).not.toContain('drop-before')
    await headers[1]!.trigger('drop', { dataTransfer: foreign })
    expect(wire).not.toHaveBeenCalled()
    expect(projects.columns.map((column) => column.id)).toEqual(ids)
  })

  it('a drag whose press started on a BUTTON is cancelled — the real event shape (the round-1 P1)', async () => {
    const [, middle, last] = await stageReorder()
    const wrapper = mountDrag(middle, last)
    const headers = wrapper.findAll('.c-proj')
    const transfer = dragTransfer()
    // The REAL browser shape: the press lands on the menu button
    // (the pointerdown bubbles to the header, which stashes the
    // origin), then the dragstart fires on the SOURCE — the header
    // div, never the button. The cancelled dragstart must not arm.
    await headers[0]!.find('.col-menu-btn').trigger('pointerdown')
    await headers[0]!.trigger('dragstart', { dataTransfer: transfer })
    expect(headers[0]!.classes()).not.toContain('drag-source')
    // The positive control, same mount: the press on the header
    // itself arms the drag (the stash drives the cancel, not the
    // mount).
    await headers[1]!.trigger('pointerdown')
    await headers[1]!.trigger('dragstart', { dataTransfer: transfer })
    expect(headers[1]!.classes()).toContain('drag-source')
    await headers[1]!.trigger('dragend', { dataTransfer: transfer })
    expect(headers[1]!.classes()).not.toContain('drag-source')
  })
})

/* ------------------------------------------------------------------ *
 * The header states battery (T-176, D-338): MAIN-028's states and    *
 * UI-023's anatomy, seed world first, then the served store world.   *
 * ------------------------------------------------------------------ */

// The catalog is the oracle: the component must render exactly the
// spec's wording (MAIN-028: icon + visible short text), read through
// the same i18n the mounted component uses.
const headerText = (key: string, params: Record<string, unknown> = {}): string =>
  i18n.global.t(key, params)

/**
 * The seed world mount: no projectId, no providers, no Pinia — the
 * DEV-showcase posture (the floating layer falls back to the module
 * singleton; nothing opens here).
 */
const mountSeed = (project: Project): VueWrapper =>
  track(
    mount(ProjectColumnHeader, {
      props: { project },
      global: {
        plugins: [i18n],
        config: {
          // The DEV-showcase posture (both providers absent by
          // design): the floating-layer AND the ui inject are the
          // documented nullable ones — the served-id loudness guard
          // stays live (no id is carried here).
          warnHandler: wiringUiWarnHandler,
        },
      },
    }),
  )

const subLine = (wrapper: VueWrapper): string => wrapper.get('.proj-sub').text().trim()

// The raw instant the staged rows carry (DB-002 UTC ISO-8601).
const SYNCED_AT = '2026-11-19T06:14:00.000Z'

/**
 * Stages ONE active project row by direct mutation (the §5.7
 * posture — the mock rows are the tests' world), loads both stores,
 * and answers the row's identity and display facts. The row starts
 * from the clean-active base (the generator seeds the §5.7 flags
 * deterministically; each test states exactly the facts it pins),
 * then the test's mutate applies. Module-scope since T-177: the D-09
 * pair's battery stages the same way.
 */
const stageProject = async (
  mutate: (row: MockProjectRow) => void,
): Promise<{ readonly id: string; readonly name: string; readonly label: string }> => {
  resetMockState(TINY_PROFILE)
  const row = mockState().projects.find((candidate) => candidate.state === 'active')
  if (row === undefined) throw new Error('world has no active project row')
  row.available = true
  row.dirty = false
  row.externalChanged = false
  row.fileDeleted = false
  mutate(row)
  const store = useLibraryStore()
  const projects = useProjectsStore()
  await Promise.all([store.load(), projects.load()])
  return { id: row.id, name: row.name, label: row.label }
}

describe('the header states tell themselves apart without color (MAIN-028, NFR-020)', () => {
  it('a clean column shows the short last-sync stamp, no icon', () => {
    const wrapper = mountSeed(project())
    expect(subLine(wrapper)).toBe('19 Nov, 09:14')
    expect(wrapper.find('.proj-sub .dot').exists()).toBe(false)
    expect(wrapper.find('.proj-sub svg').exists()).toBe(false)
  })

  it('a dirty column shows the dot WITH the unsynced tooltip beside its text (DB-021)', () => {
    const wrapper = mountSeed({ ...project(), status: 'dirty' })
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
    const dot = wrapper.get('.proj-sub.st-dirty .dot')
    expect(dot.attributes('title')).toBe(headerText('matrix.header.dirtyHint'))
  })

  it('external and deleted columns show the warning triangle, each its own text', () => {
    const external = mountSeed({ ...project(), status: 'external' })
    expect(external.find('.proj-sub.st-warn svg').exists()).toBe(true)
    expect(subLine(external)).toBe(headerText('matrix.header.subExternal'))
    const deleted = mountSeed({ ...project(), status: 'deleted' })
    expect(deleted.find('.proj-sub.st-warn svg').exists()).toBe(true)
    expect(subLine(deleted)).toBe(headerText('matrix.header.subDeleted'))
  })

  it('an unavailable column shows the circle-slash with its own text (D-09)', () => {
    const wrapper = mountSeed({ ...project(), status: 'unavailable' })
    expect(wrapper.find('.proj-sub.st-off svg').exists()).toBe(true)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
  })

  it('the five state texts are pairwise distinct and non-empty — color is never the only signal', () => {
    const statuses = ['ok', 'dirty', 'external', 'unavailable', 'deleted'] as const
    const texts = statuses.map((status) => subLine(mountSeed({ ...project(), status })))
    for (const text of texts) expect(text.length).toBeGreaterThan(0)
    expect(new Set(texts).size).toBe(statuses.length)
  })
})

describe('the "⋮" anatomy (UI-023, the source-pinned layout facts)', () => {
  // The readSource indirection is load-bearing (the MatrixGrid.spec
  // pattern): vite statically rewrites a literal `new URL('<literal>',
  // import.meta.url)` into an asset reference.
  const readSource = (relative: string): string =>
    readFileSync(new URL(relative, import.meta.url), 'utf8')

  it('the "⋮" is the line\'s last element at a short and at the 6-character label', () => {
    for (const label of ['AB', 'ABCDEF']) {
      const wrapper = mountSeed({ ...project(), label })
      const children = Array.from(wrapper.get('.proj-line').element.children)
      const last = children[children.length - 1]
      expect(last?.classList.contains('col-menu-btn')).toBe(true)
    }
  })

  it('the right-edge rule and the header-row-only divider exist at the source', () => {
    // happy-dom has no layout: the "same spot in every column" fact is
    // the auto start margin inside the fixed-width cell, pinned where
    // the EFFECTIVE rule is declared — matrix-popover.css, the T-364
    // landing (round-1 P2-1: this card's matrix-columns.css copy was a
    // byte-identical duplicate and is withdrawn; a pin on the duplicate
    // guarded its own copy, not the behavior). The real geometry is the
    // e2e suite's.
    const css = readSource('./matrix-popover.css')
    expect(/\.proj-line \.col-menu-btn \{[^}]*margin-inline-start: auto/.test(css)).toBe(true)
    // The divider (UI-023's other half) landed in the grid scaffolding
    // css — scoped to .grid-head, so body cells stay borderless.
    const frameCss = readSource('../shell/matrix-frame.css')
    expect(
      /\.grid-head \.c-proj \+ \.c-proj \{[^}]*border-inline-start: 1px solid var\(--line\)/.test(
        frameCss,
      ),
    ).toBe(true)
  })
})

describe('the served column facts (T-176, D-338): the header renders the store', () => {
  // The T-542/D-478 pins wire the store's dirty seam to the module
  // bus; the stop is idempotent, so this runs after EVERY test of the
  // describe — a failed assertion must not leak a live listener into
  // the file's later pins (the round-1 P3-3).
  afterEach(() => {
    useSyncStore().stopDirtyWatching()
  })

  it("the tooltip names the served project and the store's Intl stamp — never the prop's demo string", async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.c-proj').attributes('title')).toBe(
      `${world.name} — last successful sync: ${formatDateTime(SYNCED_AT)}`,
    )
  })

  it("the served facts win over the seed prop: a dirty store row renders unsynced with the store's label", async () => {
    // This pin doubles as the T-542/D-478 hand-off pin: the harness
    // never loads the sync store, so the dot renders from the
    // read-derived flag — the pre-first-load half of the header's
    // live-verdict rule (the set alone would blink the dot off until
    // the sync store's first load).
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    // The prop carries a clean project with a different label — the
    // header must render the store's truth, not the prop's.
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(wrapper.get('.proj-label').text()).toBe(world.label)
  })

  it('a live fold outranks the read-derived flag — a clearing emission clears the dot and a re-dirtying one restores it, no read (T-542, D-478)', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    // The shell's own wiring shape, local: the real bus accessor feeds
    // the store's seam (the D-478 reading ii adds no listener of its
    // own — this IS the listener), subscribed BEFORE the load (the
    // D-348 reading-5 order). Stopped explicitly: the bus is a module
    // singleton and this spec's afterEach does not count listeners.
    const sync = useSyncStore()
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    // The before-slice: the read-derived flag and the joined set agree
    // — the dot stands.
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    // The read freeze across the emissions: the overlay must move the
    // marking WITHOUT a re-read (the S9 "between reads" letter).
    const statusSpy = vi.spyOn(ipc.commands, 'syncStatus')
    const lastResultSpy = vi.spyOn(ipc.commands, 'syncLastResult')
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')
    // The clearing emission: the set drops the id, and the OVERLAY —
    // not the flag, which still reads dirty from the read — clears the
    // marking (the overlay's own teeth: without it the flag keeps the
    // dot until the next read).
    mockEvents.stateDirty.emit({ changes: [{ project_id: world.id, dirty: false }] })
    await flushPromises()
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(false)
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
    // The re-dirtying emission: the marking returns live.
    mockEvents.stateDirty.emit({ changes: [{ project_id: world.id, dirty: true }] })
    await flushPromises()
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('a live dirty id does not promote an external served column — the marking hides below the precedence (T-542, D-478)', async () => {
    const world = await stageProject((row) => {
      row.externalChanged = true
      row.lastSyncedAt = SYNCED_AT
    })
    const sync = useSyncStore()
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    // A dirty verdict folding in for this id must NOT promote the
    // column to the dirty marking: unavailable/deleted/external
    // outrank dirty in MAIN-028's precedence, live verdict or not
    // (D-348 reading 3's independence sentence through the overlay).
    mockEvents.stateDirty.emit({ changes: [{ project_id: world.id, dirty: true }] })
    await flushPromises()
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(false)
  })

  it('a failed sync read leaves the dot with the read-derived flag — the set is unknown-claimed (T-542, D-478, round-1 P2)', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    // The sync read refuses: the sync load returns BEFORE re-deriving
    // the set — the set stays empty while `loaded` flips true (the
    // load's finally). Trusting the set alone in this world would hide
    // a dirty column the fresh read marks (the round-1 P2's cold
    // world); the pill hides its count in exactly this world
    // (showCounter's triple) — the dot falls back to the read-derived
    // flag instead.
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(() =>
      rejectWith('E_DB_LOCKED', 'errors.db_locked'),
    )
    const sync = useSyncStore()
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
  })

  it('a stood-down join leaves the dot with the read-derived flag — the warm columns are the truth the set never re-derived (T-542, D-478, round-1 P3)', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    // The projects read fails during the SYNC load: the warm list
    // stays (the projects store's own failure posture), the join
    // stands down (`joinFailed`) and the set is never re-derived — a
    // boundary dropping `!joinFailed` from the triple would trust the
    // empty set and hide the dot (the pin reddens under exactly that
    // mutation; the round-1 P3's falsifier).
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(() =>
      rejectWith('E_DB_LOCKED', 'errors.db_locked'),
    )
    const sync = useSyncStore()
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
  })

  it('a live dirty fold renders during a stood-down join — the folds keep working while the reads fail (T-542, D-478, round-2 P2)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    // The stood-down world again, but the column's read-derived flag
    // is CLEAN: the folds are the only dirty fact on the table. The
    // subscription is app-lifetime and independent of the reads, so
    // the emission folds into the set while `joinFailed` stands — and
    // the dot must follow it (the task's live-update letter does not
    // pause because a read failed). This pin is the falsifier of the
    // flag-alone fallback the round-2 review's P2 sketched: under it
    // the flag stays clean and the dot never lights.
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(() =>
      rejectWith('E_DB_LOCKED', 'errors.db_locked'),
    )
    const sync = useSyncStore()
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(false)
    mockEvents.stateDirty.emit({ changes: [{ project_id: world.id, dirty: true }] })
    await flushPromises()
    expect(wrapper.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
  })

  it('a clean served column shows the Intl short date-time form of the raw instant (MAIN-028, T-404)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
  })

  it('a served column that never synced renders "no sync yet" and the never-synced tooltip (OUT-020)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = null
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subNeverSynced'))
    expect(wrapper.find('.c-proj').attributes('title')).toBe(
      headerText('matrix.header.titleNeverSynced', { project: world.name }),
    )
  })

  it('a served target-deleted column renders the file-less sentence — the seed baseFile is demo data', async () => {
    const world = await stageProject((row) => {
      row.fileDeleted = true
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    const title = wrapper.find('.c-proj').attributes('title') ?? ''
    expect(title).toBe(
      `${world.name} — the target file was not found. Last successful sync: ${formatDateTime(SYNCED_AT)}`,
    )
    // The prop's demo file name must not leak into a live tooltip.
    expect(title).not.toContain('AGENTS.md')
  })

  it('a lookup miss renders the seed prop (the stale-id posture, D-324)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const { wrapper } = mountHeader(BulkHarness, 'no-such-project-id')
    expect(wrapper.get('.proj-label').text()).toBe(project().label)
    expect(subLine(wrapper)).toBe('19 Nov, 09:14')
  })

  // --- Round-1 fixes (P1-1, P3-1, P3-3). ---

  it('a served palette member crosses the isProjectColor boundary into its theme token; the seed hex stays raw (P1-1)', async () => {
    const world = await stageProject((row) => {
      row.color = 'red'
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    // The wire's stored spelling is the MEMBER string: a raw `--c: red`
    // would invalidate the declaration (amber/slate) or collide with
    // legacy named colors (red) — the DB-040 token is the only honest
    // binding.
    expect(wrapper.get('.proj-color').attributes('style')).toContain('var(--proj-red)')
    // The seed world speaks hex — untouched by the guard.
    const seed = mountSeed(project())
    expect(seed.get('.proj-color').attributes('style')).toContain('--c: #2563eb')
  })

  it('a served externally-modified column renders its own state (P3-3: the state set, served world)', async () => {
    const world = await stageProject((row) => {
      row.externalChanged = true
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subExternal'))
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    expect(wrapper.find('.c-proj').attributes('title')).toBe(
      `${world.name} — target file changed outside the app. Last successful sync: ${formatDateTime(SYNCED_AT)}`,
    )
  })

  it('a served unavailable column renders the circle-slash and its state (P3-3)', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
    expect(wrapper.find('.proj-sub.st-off svg').exists()).toBe(true)
    const title = wrapper.find('.c-proj').attributes('title') ?? ''
    expect(title).toContain('folder unavailable')
  })

  it('a never-synced UNAVAILABLE column keeps its state sentence — the never word rides as the stamp (P3-1, round-2 P3-2)', async () => {
    // The fixture gives every unavailable row a null stamp (the generator
    // syncs available rows only) — the tooltip must not shadow the
    // actionable state sentence behind the never-synced one, and the
    // stamp slot reads the catalog's never word (round-2 P3-2), not the
    // sub-line's "no sync yet" note.
    const world = await stageProject((row) => {
      row.available = false
      row.lastSyncedAt = null
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    const title = wrapper.find('.c-proj').attributes('title') ?? ''
    expect(title).toContain('folder unavailable')
    expect(title).toContain('never')
    expect(title).not.toContain('no sync yet')
  })

  it('an availability event folding AFTER mount re-renders the header — the store is the truth (P3-3: reactivity)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    const projects = useProjectsStore()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
    // The D-112 fold lands post-mount: the computed chain (byId → view →
    // sub-line) must re-render, not snapshot.
    projects.applyAvailability({
      changes: [{ project_id: world.id, available: false, unavailable_reason: 'missing' }],
    })
    await nextTick()
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
    expect(wrapper.find('.proj-sub.st-off svg').exists()).toBe(true)
  })

  it('a file-changed event folding AFTER mount re-renders the header through all three §5.7 arms (T-178, SYS-008)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    const projects = useProjectsStore()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
    // The watch delivery lands post-mount (T-102's event through the
    // store's fold): the warning triangle with its own text.
    projects.applyFileChange({
      changes: [{ project_id: world.id, external_changed: true, file_deleted: false }],
    })
    await nextTick()
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subExternal'))
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    // The file goes missing next: the SAME warning glyph, its OWN text
    // — the two states tell themselves apart by the words, never by
    // color (NFR-020, the card's AC).
    projects.applyFileChange({
      changes: [{ project_id: world.id, external_changed: false, file_deleted: true }],
    })
    await nextTick()
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDeleted'))
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    // The after-sync clearing lands last: the clean stamp returns.
    projects.applyFileChange({
      changes: [{ project_id: world.id, external_changed: false, file_deleted: false }],
    })
    await nextTick()
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
    expect(wrapper.find('.proj-sub svg').exists()).toBe(false)
  })

  it('a file-changed fold never mixes with dirty: external shows over it, and dirty re-surfaces after the clearing (SYS-008)', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    const projects = useProjectsStore()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
    projects.applyFileChange({
      changes: [{ project_id: world.id, external_changed: true, file_deleted: false }],
    })
    await nextTick()
    // The §5.7 state wins the header's ONE visible line; the dirty
    // line is gone, not blended.
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subExternal'))
    expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(false)
    expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
    projects.applyFileChange({
      changes: [{ project_id: world.id, external_changed: false, file_deleted: false }],
    })
    await nextTick()
    // The DB-021 truth survived the fold: dirty re-surfaces, never a
    // blind clean stamp.
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subDirty'))
    expect(wrapper.find('.proj-sub.st-warn').exists()).toBe(false)
  })
})

describe('the run marking (T-552, D-488): the column\u2019s in-run state', () => {
  // The store's seams ride the module bus; the stops are idempotent,
  // so this runs after EVERY test of the describe — a failed assertion
  // must not leak a live listener into the file's later pins (the
  // served-facts describe's round-1 P3-3 discipline).
  afterEach(() => {
    const sync = useSyncStore()
    sync.stopProgressWatching()
    sync.stopDirtyWatching()
  })

  /** Wires the seams the way the shell does and settles the reads. */
  const wireAndLoad = async (): Promise<void> => {
    const sync = useSyncStore()
    sync.watchProgress({ onProgress: mockEvents.syncProgress.on })
    sync.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    await sync.load()
  }

  /**
   * A hand-built aborted answer (the wire's own shape, the store.spec
   * `wireSummaryFor` posture): one `not_started` row — the undecided
   * rest a stop before the backups leaves — nothing written.
   */
  const wireSummary = (projectId: string): SyncRunSummaryWire => ({
    run_id: 'run-held',
    verdict: 'aborted',
    started_at: '2026-11-17T12:00:00.000Z',
    finished_at: '2026-11-17T12:00:09.000Z',
    projects_total: 1,
    projects_written: 0,
    projects_unchanged: 0,
    projects_skipped: 0,
    projects_failed: 0,
    details: 'cancelled by the user before the backups',
    projects: [
      {
        project_id: projectId,
        status: 'not_started',
        target_path: null,
        error_code: null,
        error_message: null,
      },
    ],
  })

  /** The fire-and-forget read's bounded drain (the settle idiom). */
  const drainUntil = async (until: () => boolean): Promise<void> => {
    for (let round = 0; round < 50; round += 1) {
      await flushPromises()
      if (until()) return
    }
    throw new Error('the post-run columns read did not settle within the drain bound')
  }

  it('a progress tick lights the in-run marking with NO re-read — and a second tick keeps it standing while the fold advances (the two-emission discriminator)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    await wireAndLoad()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-sub.st-run').exists()).toBe(false)

    // The read freeze across the emissions: the marking must move on
    // the EVENT fold alone (the S7 letter — the icon changes on the
    // phase emission without a re-read).
    const statusSpy = vi.spyOn(ipc.commands, 'syncStatus')
    const lastResultSpy = vi.spyOn(ipc.commands, 'syncLastResult')
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')

    mockEvents.syncProgress.emit({ phase: 'preflight', done: 0, total: 1 })
    await flushPromises()
    const mark = wrapper.get('.proj-sub.st-run')
    // The name for the tree (the D-475 lesson 7) and the visible short
    // text (MAIN-028's anatomy) — the project named per column.
    expect(mark.attributes('aria-label')).toBe(`${world.name} — sync in progress`)
    expect(mark.attributes('role')).toBe('img')
    expect(mark.text()).toContain('syncing…')
    expect(mark.find('.sync-spinner').exists()).toBe(true)
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()

    // The second emission: a one-shot listener dies here — the marking
    // itself cannot tell, but the fold's advance can (the store's
    // phase moved), and BOTH must hold. A mutant stopping the
    // listener after its first delivery reddens exactly this pair.
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 1 })
    await flushPromises()
    expect(wrapper.find('.proj-sub.st-run').exists()).toBe(true)
    expect(useSyncStore().progress?.phase).toBe('write')
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('the cancel arm: the marking replaces the dot while the run decides, and the aborted answer restores it — nothing was written', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    await wireAndLoad()
    // The held-run idiom: the answer is the test's to time, so the
    // mid-run world is observable (the mock's own run lives only in
    // microtasks — too fast for a render tick).
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    try {
      const { wrapper } = mountHeader(BulkHarness, world.id)
      expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(true)
      void useSyncStore().run()
      await flushPromises()
      // The optimistic flip lit the marking over the dot: the run is
      // deciding exactly this fact.
      expect(wrapper.find('.proj-sub.st-run').exists()).toBe(true)
      expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(false)
      // The cancel's answer: the run's OWN answer is the aborted stop
      // with the undecided rest (the wire's `not_started` spelling) —
      // nothing was written, no verdict row moved.
      release({ outcome: 'completed', summary: wireSummary(world.id) })
      await flushPromises()
      // MAIN-028's own rendering resumes: no run marking lingers over
      // a run that is no longer live, and the dirty verdict stands
      // (the partially-completed answer's column truth).
      expect(wrapper.find('.proj-sub.st-run').exists()).toBe(false)
      expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(true)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('the completion arm: at the answer the marking clears and the clean column shows the moved stamp — MAIN-028\u2019s letter holds (OUT-020, T-452)', async () => {
    const world = await stageProject((row) => {
      row.dirty = true
      row.targetMatchesBuild = false
      row.lastSyncedAt = SYNCED_AT
    })
    await wireAndLoad()
    const { wrapper } = mountHeader(BulkHarness, world.id)
    const outcome = await useSyncStore().run()
    expect(outcome.ok && outcome.kind === 'completed' && outcome.summary.verdict).toBe('success')
    // The post-run columns read (T-452/D-402) is fire-and-forget: the
    // bounded drain gives its install the window before the claim.
    const projects = useProjectsStore()
    await drainUntil(() => projects.byId.get(world.id)?.lastSyncedAt !== SYNCED_AT)
    await nextTick()
    expect(wrapper.find('.proj-sub.st-run').exists()).toBe(false)
    // The run cleaned the column: the short last-sync time is the
    // visible text again (MAIN-028), the fresh stamp the answer moved.
    expect(wrapper.find('.proj-sub.st-dirty').exists()).toBe(false)
    expect(subLine(wrapper)).toBe(
      formatDayMonthTime(projects.byId.get(world.id)?.lastSyncedAt as string),
    )
  })

  it('the hard states outrank the run — each of the three keeps its own marking while the run is live (the D-478 precedence mirror)', async () => {
    // The guard names three literals with three different markings
    // (st-warn twice, st-off once): the pin walks all three — dropping
    // any one literal from the guard leaves its arm red here.
    const arms: ReadonlyArray<{
      readonly name: string
      readonly stage: (row: MockProjectRow) => void
      readonly assert: (wrapper: VueWrapper) => void
    }> = [
      {
        name: 'external',
        stage: (row) => {
          row.externalChanged = true
        },
        assert: (wrapper) => {
          expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
          expect(wrapper.find('.proj-sub.st-off').exists()).toBe(false)
        },
      },
      {
        name: 'deleted',
        stage: (row) => {
          row.fileDeleted = true
        },
        assert: (wrapper) => {
          expect(wrapper.find('.proj-sub.st-warn svg').exists()).toBe(true)
          expect(wrapper.find('.proj-sub.st-off').exists()).toBe(false)
        },
      },
      {
        name: 'unavailable',
        stage: (row) => {
          row.available = false
          row.unavailableReason = 'missing'
        },
        assert: (wrapper) => {
          expect(wrapper.find('.proj-sub.st-off svg').exists()).toBe(true)
          expect(wrapper.find('.proj-sub.st-warn').exists()).toBe(false)
        },
      },
    ]
    for (const arm of arms) {
      const world = await stageProject((row) => {
        row.lastSyncedAt = SYNCED_AT
        arm.stage(row)
      })
      await wireAndLoad()
      const { wrapper } = mountHeader(BulkHarness, world.id)
      mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 1 })
      await flushPromises()
      // The §5.7/availability state is the header's ONE visible line
      // (D-348 reading 3's independence): no run marking demotes it.
      // The arm's name rides the failure message, so a red tells WHICH
      // literal's guard dropped.
      arm.assert(wrapper)
      expect(wrapper.find('.proj-sub.st-run').exists(), `${arm.name}: no run marking`).toBe(false)
    }
  })

  it('the seed world overlays nothing — an unfed header keeps its sub-line even with a run live', async () => {
    const sync = useSyncStore()
    sync.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 1 })
    await flushPromises()
    expect(sync.isRunning).toBe(true)
    const wrapper = mountSeed(project())
    expect(wrapper.find('.proj-sub.st-run').exists()).toBe(false)
    expect(subLine(wrapper)).toBe('19 Nov, 09:14')
  })

  it('the lookup-miss arm overlays nothing either — a carried id the projects store does not hold renders the prop world (the D-324 posture)', async () => {
    resetMockState(TINY_PROFILE)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const sync = useSyncStore()
    sync.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 1 })
    await flushPromises()
    expect(sync.isRunning).toBe(true)
    const { wrapper } = mountHeader(BulkHarness, 'no-such-project-id')
    expect(wrapper.find('.proj-sub.st-run').exists()).toBe(false)
    expect(subLine(wrapper)).toBe('19 Nov, 09:14')
  })
})

/* ------------------------------------------------------------------ *
 * The post-run stamp (T-452, OUT-020 at the header): a sync run      *
 * driven through the BARE sync store — no panel mounted — moves the  *
 * clean column's stamp (the store's completed-arm read, D-402), and  *
 * a failed column keeps its previous one.                            *
 * ------------------------------------------------------------------ */

describe('the post-run stamp follows the sync run (T-452, OUT-020)', () => {
  /**
   * Stages the two-active-project world with every run flag owned (the
   * cleanVerdicts posture — the generator seeds mixed §5.7 markings
   * and phase-3 flags by design): all writable, never-synced unless
   * the mutate says otherwise.
   */
  const stageRunWorld = async (
    mutate: (staged: MockProjectRow[]) => void,
  ): Promise<MockProjectRow[]> => {
    // TINY_PROFILE's project count includes the archived row (one
    // active) — this battery needs two columns, so the count widens.
    resetMockState({ ...TINY_PROFILE, projects: 3 })
    const staged = mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    if (staged.length < 2) throw new Error('world has fewer than two active projects')
    for (const row of staged) {
      row.available = true
      row.unavailableReason = null
      row.dirty = false
      row.externalChanged = false
      row.fileDeleted = false
      row.unwatchedReason = null
      row.lastSyncedAt = null
      row.targetMatchesBuild = false
      row.emptyBuildOverNonEmptyFile = false
      row.writeFails = false
    }
    mutate(staged)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    return staged
  }

  /** Settles the sync store's post-run columns read, bounded (the
   *  house settle-drain idiom, D-295/D-290). */
  const settleStamps = async (until: () => boolean): Promise<void> => {
    for (let round = 0; round < 50; round += 1) {
      await flushPromises()
      if (until()) return
    }
    throw new Error('the post-run columns read did not settle within the drain bound')
  }

  it('a completed run moves the clean column from "no sync yet" to the new stamp — no panel mounted', async () => {
    const rows = await stageRunWorld(() => {})
    const { wrapper } = mountHeader(BulkHarness, rows[0]!.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subNeverSynced'))

    const store = useSyncStore()
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    // The store's own post-run read (D-402) is what re-renders the
    // header: the drain gates on the STORE's columns (the read's
    // install — never on the mock rows, which the run stamps
    // synchronously; a mutant dropping the refresh leaves the
    // never-synced note and reddens here).
    const projects = useProjectsStore()
    await settleStamps(() => projects.columns.every((column) => column.lastSyncedAt !== null))
    await nextTick()
    expect(subLine(wrapper)).toBe(formatDayMonthTime(rows[0]!.lastSyncedAt as string))
    expect(wrapper.find('.proj-sub svg').exists()).toBe(false)
  })

  it('OUT-020 at the header: the failed column keeps its stamp while the written one moves', async () => {
    const OLD = '2026-11-01T09:00:00.000Z'
    const rows = await stageRunWorld((staged) => {
      staged[1]!.writeFails = true
      staged[1]!.lastSyncedAt = OLD
    })
    const written = mountHeader(BulkHarness, rows[0]!.id)
    const failed = mountHeader(BulkHarness, rows[1]!.id)
    expect(subLine(written.wrapper)).toBe(headerText('matrix.header.subNeverSynced'))
    expect(subLine(failed.wrapper)).toBe(formatDayMonthTime(OLD))

    const store = useSyncStore()
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    // One written row over one failed: §9.4's verdict is partial. The
    // drain gates on the STORE's column of the written row (the read's
    // install — never on the mock row, which the run stamps
    // synchronously).
    expect(outcome.summary.verdict).toBe('partial')
    const projects = useProjectsStore()
    await settleStamps(() => projects.byId.get(rows[0]!.id)?.lastSyncedAt != null)
    await nextTick()
    expect(subLine(written.wrapper)).toBe(formatDayMonthTime(rows[0]!.lastSyncedAt as string))
    // OUT-020: the failed column keeps the previous stamp — no
    // fabricated freshness on the row the run could not write.
    expect(subLine(failed.wrapper)).toBe(formatDayMonthTime(OLD))
  })
})

/* ------------------------------------------------------------------ *
 * The D-09 unavailable pair (T-177, D-360): Locate… / Archive under  *
 * the marking — the render guard, the inert demo world, and both     *
 * flows end-to-end over the REAL mock IPC (the AC oracle: "Locate…   *
 * вызывает project_relink").                                         *
 * ------------------------------------------------------------------ */

describe('the D-09 unavailable pair (T-177, D-360)', () => {
  /** The actions line's two buttons, found by their visible text. */
  const actionButton = (wrapper: VueWrapper, label: string) => {
    const button = wrapper.findAll('.proj-action-btn').find((node) => node.text() === label)
    if (button === undefined) throw new Error(`no "${label}" button on the header`)
    return button
  }

  it('an unavailable column renders the pair with the D-09 texts and the project-named accessible names', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-actions').exists()).toBe(true)
    expect(actionButton(wrapper, 'Locate…').text()).toBe('Locate…')
    expect(actionButton(wrapper, 'Archive').text()).toBe('Archive')
    // The accessible names carry the SERVED project (multiple columns
    // must not share a bare "Locate…").
    expect(actionButton(wrapper, 'Locate…').attributes('aria-label')).toBe(
      `Locate project folder — ${world.name}`,
    )
    expect(actionButton(wrapper, 'Archive').attributes('aria-label')).toBe(
      `Archive project — ${world.name}`,
    )
  })

  it('non-unavailable columns render no actions (the state guard)', async () => {
    const world = await stageProject((row) => {
      row.lastSyncedAt = SYNCED_AT
    })
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(wrapper.find('.proj-actions').exists()).toBe(false)
    // The dirty twin: the dot's own state, still no actions.
    const dirty = await stageProject((row) => {
      row.dirty = true
      row.lastSyncedAt = SYNCED_AT
    })
    const dirtyWrapper = mountHeader(BulkHarness, dirty.id).wrapper
    expect(dirtyWrapper.find('.proj-actions').exists()).toBe(false)
  })

  it('the demo world renders the pair on an unavailable seed column and the clicks write nothing', async () => {
    const pick = vi.spyOn(ipc.commands, 'dialogPickFolder')
    const wrapper = mountSeed({ ...project(), status: 'unavailable' })
    expect(wrapper.find('.proj-actions').exists()).toBe(true)
    await actionButton(wrapper, 'Locate…').trigger('click')
    await actionButton(wrapper, 'Archive').trigger('click')
    // The unfed guard: no pick ran, no ask opened.
    expect(pick).not.toHaveBeenCalled()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })

  it('Locate… end-to-end over the REAL mock: pick → project_relink → the reload re-renders clean (the AC oracle)', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
      row.lastSyncedAt = SYNCED_AT
    })
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectRelink')
    const { wrapper } = mountHeader(BulkHarness, world.id)
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))

    await actionButton(wrapper, 'Locate…').trigger('click')
    // The mock's canned pick rode the wire with the project id; the
    // committed relink reloaded the store, and the fresh per-read
    // availability column re-rendered the header clean — the D-09
    // DoD's visible half. The settle drains the whole pick → send →
    // reload chain before the wire pins read.
    await settleUntil(() => !wrapper.find('.proj-actions').exists())
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]?.[0]).toBe(world.id)
    expect(subLine(wrapper)).toBe(formatDayMonthTime(SYNCED_AT))
    expect(wrapper.find('.proj-sub.st-off').exists()).toBe(false)
    expect(projects.byId.get(world.id)?.status).toBe('ok')
  })

  it('a cancelled pick sends nothing — the column stays unavailable', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
    })
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectRelink')
    const realPick = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.resolve(null)
    try {
      const { wrapper } = mountHeader(BulkHarness, world.id)
      await actionButton(wrapper, 'Locate…').trigger('click')
      await flushPromises()
      expect(wire).not.toHaveBeenCalled()
      expect(projects.writeError).toBeNull()
      expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
    } finally {
      ipc.commands.dialogPickFolder = realPick
    }
  })

  it('a DB-015 active collision refuses per the contract — the quiet posture holds, the envelope reaches the region', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
    })
    // The TINY world's second row is archived; promoted to active it
    // becomes the collision's occupier (a fresh read serves it as an
    // active column — the relink's stale-id gate must not fire).
    const second = mockState().projects.find((candidate) => candidate.state === 'archived')
    if (second === undefined) throw new Error('world has no archived row')
    second.state = 'active'
    const projects = useProjectsStore()
    await projects.load()
    const realPick = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.resolve(second.path)
    try {
      const { wrapper } = mountHeader(BulkHarness, world.id)
      await actionButton(wrapper, 'Locate…').trigger('click')
      await settleUntil(() => projects.writeError !== null)
      // The refusal names the DB-015 field arm and carries no offer id
      // (the occupier is active) — the envelope the region alert
      // renders; the header stayed quiet and unavailable.
      expect(projects.writeError?.code).toBe('E_VALIDATION')
      expect(projects.writeError?.params.field).toBe('path')
      expect(projects.writeError?.params.existing_project_id).toBeUndefined()
      expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
    } finally {
      ipc.commands.dialogPickFolder = realPick
    }
  })

  it('the archive ask anchors at the document root (T-549/D-485): body holds the dialog, the header fragment does not', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
    })
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const { wrapper } = mountHeader(BulkHarness, world.id, false)

    await actionButton(wrapper, 'Archive').trigger('click')
    await flushPromises()

    const dialog = document.querySelector('body > dialog[open]')
    expect(dialog).not.toBeNull()
    expect(wrapper.element.contains(dialog)).toBe(false)
    expect(dialog!.querySelector('h2')?.textContent).toBe('Archive project')
  })

  it('Archive… asks through the landed dialog with the served name — a manual-born row states no exclusions clause', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
      // The fixture rows hydrate scan-born; the arm under pin is
      // explicit (the §5.7 posture).
      row.addedVia = 'manual'
    })
    const store = useProjectsStore()
    const archive = vi.spyOn(store, 'archiveProject')
    const { wrapper } = mountHeader(BulkHarness, world.id)

    await actionButton(wrapper, 'Archive').trigger('click')
    // The ask reads its own origin now (T-463): drain the settled
    // `project_get` answer so the pin covers the settled world, not
    // just the in-flight one.
    await flushPromises()
    const line = dialogText(wrapper)
    expect(line).toContain(`"${world.name}"`)
    // A manual-born answer states no PRJ-017 clause (the scan arm);
    // the seed prop's demo origin never leaks in either way.
    expect(line).not.toContain('exclusions')
    // The typed-name gate targets the SERVED name (the UI-010 gate).
    const confirm = wrapper.find('button[value="confirm"]')
    expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('input').setValue('not-the-name')
    expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('input').setValue(world.name)
    expect((confirm.element as HTMLButtonElement).disabled).toBe(false)

    // Cancel: the arm drops, nothing sends (the flush lets a broken
    // guard's late send surface).
    await clickDialogButton(wrapper, 'cancel')
    await flushPromises()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
    expect(archive).not.toHaveBeenCalled()
    expect(subLine(wrapper)).toBe(headerText('matrix.header.subUnavailable'))
  })

  it('the served ask reads its own origin — a scan-born row states the PRJ-017 clause once the read settles (T-463)', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
      row.addedVia = 'scan'
    })
    const read = vi.spyOn(ipc.commands, 'projectGet')
    const { wrapper } = mountHeader(BulkHarness, world.id)

    await actionButton(wrapper, 'Archive').trigger('click')
    // The reading pin: the ask reads the SERVED id — the dialog's
    // origin read rides the payload's address (confirm-what-you-saw's
    // ask-time snapshot, the pendingArchiveId discipline).
    await settleUntil(() => read.mock.calls.some((call) => call[0] === world.id))
    // The settled scan answer states the clause the upfront wire fact
    // could not (D-360 reading 5's honest gap, closed by the prefill).
    await settleUntil(() => dialogText(wrapper).includes('exclusions'))
    expect(dialogText(wrapper)).toContain('its path goes to the exclusions list')

    // Cancel: the arm drops (the ask stays the flow's own dialog).
    await clickDialogButton(wrapper, 'cancel')
    await flushPromises()
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })

  it('the tap-target and focus rules exist at the source (NFR-019, UI-021; the round-1 P3-2 pin)', () => {
    // happy-dom has no layout: the ≥24px tap target and the visible
    // focus are source-pinned where they are declared (the ⋮-anatomy
    // describe's readSource posture — a pin on the declaration guards
    // the rule itself; the real geometry is the e2e suite's). The
    // indirection is load-bearing (that describe's comment): a
    // literal new URL would be statically rewritten by vite.
    const readSource = (relative: string): string =>
      readFileSync(new URL(relative, import.meta.url), 'utf8')
    const css = readSource('./matrix-columns.css')
    expect(/\.proj-action-btn \{[^}]*min-height: 24px/.test(css)).toBe(true)
    expect(/\.proj-action-btn:focus-visible \{[^}]*outline: 2px solid currentColor/.test(css)).toBe(
      true,
    )
  })

  it('the confirmed archive sends project_archive and the reload drops the column — the header falls back to the prop', async () => {
    const world = await stageProject((row) => {
      row.available = false
      row.unavailableReason = 'missing'
    })
    const projects = useProjectsStore()
    const wire = vi.spyOn(ipc.commands, 'projectArchive')
    const { wrapper } = mountHeader(BulkHarness, world.id)

    await actionButton(wrapper, 'Archive').trigger('click')
    await wrapper.find('input').setValue(world.name)
    await clickDialogButton(wrapper, 'confirm')
    // The committed archive reloaded the store: the row left the
    // ACTIVE read, and the header re-renders the fallback arm (the
    // D-324 lookup-miss posture — the grid still feeds the id; since
    // T-511 the real column set IS the store's, and a committed
    // archive leaves the grid through the same fold). The settle
    // drains the send → reload chain before the wire pins read.
    await settleUntil(() => projects.byId.get(world.id) === undefined)
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]?.[0]).toBe(world.id)
    expect(wrapper.find('.proj-actions').exists()).toBe(false)
    expect(wrapper.get('.proj-label').text()).toBe(project().label)
    expect(subLine(wrapper)).toBe('19 Nov, 09:14')
  })
})

describe('the settings pencil (T-511, PRJ-008 — the served seam)', () => {
  /** The BulkHarness shape with the shell's settings opener spied —
   *  the delegation is the arm's whole observable here (the
   *  read-and-open behavior is the opener's own, App.spec's e2e). */
  const settingsHarness = (opened: string[]): typeof BulkHarness =>
    defineComponent({
      components: { ProjectColumnHeader },
      props: {
        project: { type: Object, required: true },
        projectId: { type: String, default: undefined },
      },
      setup(_, { expose }) {
        const ui = useMatrixUi()
        const dialogs = useDialogs<AppDialogs>(appDialogComponents)
        provide(matrixActionsKey, createMatrixActions(dialogs, { open: (pid) => opened.push(pid) }))
        provide(matrixUiKey, ui)
        expose({ ui, dialogs })
        return { openDialogs: dialogs.current }
      },
      template: '<div><ProjectColumnHeader :project="project" :project-id="projectId" /></div>',
    }) as unknown as typeof BulkHarness

  it('fed, the click delegates the served id to the shell opener — the arm is live', async () => {
    setActivePinia(createPinia())
    const opened: string[] = []
    const { wrapper } = mountHeader(settingsHarness(opened), 'col-id-1')
    await wrapper.get('.proj-edit').trigger('click')
    // The served id — never the display name.
    expect(opened).toEqual(['col-id-1'])
  })

  it('unfed, the click writes nothing (the T-184 posture)', async () => {
    setActivePinia(createPinia())
    const opened: string[] = []
    const { wrapper } = mountHeader(settingsHarness(opened))
    await wrapper.get('.proj-edit').trigger('click')
    expect(opened).toEqual([])
  })
})
