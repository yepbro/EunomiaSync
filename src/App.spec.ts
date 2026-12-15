import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mountApp, unmountAllAppShells } from './mount-app'
import { ipc } from './ipc'
import { formatDateTime } from './date'
import { mockState, resetMockState } from './ipc/mock/state'
import { FIXTURE_PROFILE_S } from './ipc/fixtures/generator'
import { mockAppError } from './ipc/mock/errors'
import { useProjectsStore } from './stores/projects/store'
import { useLibraryStore } from './stores/library/store'
import { useAnyDialogOpen } from './components/ui/BaseModal.vue'
import RecoveryScreen from './components/recovery/RecoveryScreen.vue'
import SyncSummaryDialog from './components/sync/SyncSummaryDialog.vue'
import type { SyncRunOutcomeWire, SyncRunSummaryWire } from './ipc/contract'

// The file's timeout ceiling (T-430/D-394's harness note): the two
// heavy mounted-shell pins (the D-14 battery, the T-181 toggle) swing
// with machine load — measured 1–9 s in this window against the 5 s
// default — so the file sets 15 s instead of re-rolling the flake
// lottery. A ceiling, not an oracle: no assertion is touched.
vi.setConfig({ testTimeout: 15000 })

// The file-level shell teardown (the round-1 review P3-3): every
// wrapper mountApp creates is per-test, so nothing may outlive its
// test — the stale wrappers carried live §11.3 layers (and
// broadcast-open windows) into later pins and made the shortcut pins
// vacuous file-wide (the T-220 battery's finding, DECISIONS.md
// D-332). Registered FIRST so it runs LAST (vitest runs afterEach
// hooks LIFO) — after any describe-local attached-cleanup, this
// unmounts whatever that describe left behind.
afterEach(() => {
  unmountAllAppShells()
})

// The shell contract (T-363): the main window renders the root warning
// banner (T-168), the toolbar, the matrix frame and the sync panel.
// The banner's fact is the ONE landed IPC consumption: App.vue reads
// app_info's `running_as_root` once on mount (NFR-023; the backend
// owns the Linux-only gate — D-266 reading 1). The matrix's FIRST
// column rides the library store since T-444 (D-403: the mapped
// served tree) and the project COLUMNS the projects store's served
// list since T-511; the seed stays the gallery's and these specs'
// fixture data only. The mount
// itself (the D-218 seed-timing harness, shared with theme.spec.ts)
// lives in ./mount-app.

// The .vue raw-source scan (the i18n.spec.ts pattern): App.vue must
// not import the generated bindings — components reach the backend
// only through the ipc facade (D-003, the durable rule; the old
// provisional "no IPC at all" pin retired when T-168 landed the
// app_info consumption). The import-statement shape keeps the check
// off App.vue's comments, which talk ABOUT the IPC handover.
const APP_SOURCES: Record<string, string> = import.meta.glob('./App.vue', {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('App (the main-window shell, T-363)', () => {
  it('renders the toolbar, the matrix frame and the sync panel', async () => {
    const wrapper = await mountApp()
    expect(wrapper.find('header.toolbar').exists()).toBe(true)
    expect(wrapper.find('main.matrix-wrap').exists()).toBe(true)
    expect(wrapper.find('footer.syncbar').exists()).toBe(true)
  })

  it('renders the localized level-1 window heading', async () => {
    const wrapper = await mountApp()
    const heading = wrapper.find('h1')
    expect(heading.exists()).toBe(true)
    expect(heading.text()).toBe('EunomiaSync')
  })

  it('feeds the project filter from the projects store (T-511: the served columns)', async () => {
    // The live feed is the projects store's served columns (T-511: the
    // seed's demo projects left with the gallery). This world is the
    // pristine Set S default — two active columns and one archived row
    // the active read never serves.
    resetMockState(FIXTURE_PROFILE_S)
    const wrapper = await mountApp()
    const options = wrapper.findAll('select.filter option')
    expect(options.length).toBe(3)
    expect(options[0]?.text()).toBe('All projects')
    // The option VALUES are the projectToken vocabulary — the served
    // DB-002 ids, never the display names (the AppToolbar writer and
    // the grid reader share it, ui.ts's identity note).
    const values = options.slice(1).map((option) => (option.element as HTMLOptionElement).value)
    const served = mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    expect(values).toEqual(served.map((row) => row.id))
    // The visible texts stay the served names.
    expect(options.slice(1).map((option) => option.text())).toEqual(served.map((row) => row.name))
  })

  it('renders the served hidden-instruction count next to "Show hidden" (T-444: the store feed)', async () => {
    // The live feed is the library store's D-14 number (T-444/D-403:
    // the seed's hidden count left with the gallery). This world is
    // the pristine Set S default — the fixture's own arithmetic puts
    // exactly one hidden instruction in the default dev world (the
    // generator's every-13th rule over 12 instructions).
    resetMockState(FIXTURE_PROFILE_S)
    const wrapper = await mountApp()
    expect(wrapper.find('.toggle-count').text()).toBe('1')
  })

  it('renders the sync facts from the sync store, not the seed (T-199)', async () => {
    // The live panel (T-199): the stamp and the counter are the sync
    // store's facts over the mock IPC, no longer the seed's display
    // strings. This world (mountApp resets no mock state — the file's
    // tests own their facts): one dirty active project, one recorded
    // success — the panel renders exactly those, with the plural
    // catalog wording; the mock-up's 4-dirty/19-Nov seed figures
    // belonged to the skeleton wiring.
    resetMockState({
      seed: 199,
      projects: 3,
      instructions: 2,
      headings: 0,
      assignments: 2,
      archivedProjects: 1,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
    const actives = mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    actives.forEach((row, index) => {
      row.dirty = index === 0
    })
    mockState().lastSyncSuccessAt = '2026-11-19T11:32:22.000Z'
    const wrapper = await mountApp()
    // The display form rides the store's mapper (src/date) with the
    // environment's own locale/zone — the mirror of the mapper call,
    // the same oracle shape the matrix row specs pin.
    expect(wrapper.find('.sync-last strong').text()).toBe(
      formatDateTime('2026-11-19T11:32:22.000Z'),
    )
    expect(wrapper.find('.sync-counter .badge').text()).toBe('1')
    expect(wrapper.find('.sync-counter').text()).toContain('1 project with unsynced changes')
  })

  it('keeps the selection cluster hidden while no rows are selected', async () => {
    const wrapper = await mountApp()
    // The owner's set starts empty (no selection in the served grid;
    // the chip and the button hide at 0 — UI-010's visibility rule).
    expect(wrapper.find('.selected-chip').attributes('hidden')).toBeDefined()
    expect(wrapper.find('header.toolbar .btn-ghost[hidden]').exists()).toBe(true)
  })

  it('a row checkbox writes the owner set and the chip follows (the composition pin, round-1 P3-2)', async () => {
    const wrapper = await mountApp()
    // The served grid renders its instruction rows; one checkbox click
    // is the grid's real write path into the ui owner (the toggle
    // event -> the wholesale set replacement).
    const box = wrapper
      .findAll('input.row-sel')
      .find((node) => !(node.element as HTMLInputElement).checked)
    if (box === undefined) throw new Error('the served grid rendered no row checkbox')
    await box.setValue(true)
    expect(wrapper.find('.selected-chip').text()).toBe('1 row selected')
    expect(wrapper.find('.selected-chip').attributes('hidden')).toBeUndefined()
    const button = wrapper.find('#bulk-assign-btn')
    expect(button.attributes('hidden')).toBeUndefined()
    // Unchecking clears the chip back (the controlled round trip).
    await box.setValue(false)
    expect(wrapper.find('.selected-chip').attributes('hidden')).toBeDefined()
    expect(wrapper.find('#bulk-assign-btn').attributes('hidden')).toBeDefined()
  })

  it('the served selection drives the bulk flow end to end — checkbox, chip, dialog, send, notice (T-453)', async () => {
    // Two variants per instruction: the S6 Alt's kept-shape oracle
    // needs an ALTERNATIVE to seed with (Set S's single variant would
    // make the seeded pair indistinguishable from a main assignment).
    resetMockState({ ...FIXTURE_PROFILE_S, variantsPerInstruction: 2 })
    // The S6 Alt's world: one clean instruction (no pre-seeded pair in
    // ANY active project — the fixture's own six assignments touch
    // other rows) already holds its main variant in the FIRST active
    // project. The seed precedes the mount so the read folds the
    // stored pair.
    const state = mockState()
    const seeded = new Set(state.assignments.map((a) => `${a.projectId}:${a.instructionId}`))
    const activeProjects = state.projects
      .filter((project) => project.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    const instruction = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' &&
        row.state === 'active' &&
        activeProjects.every((project) => !seeded.has(`${project.id}:${row.id}`)),
    )
    if (instruction === undefined) throw new Error('the world has no clean active instruction')
    // The seeded pair carries the ALTERNATIVE variant (the S6 Alt's
    // "a different variant is not replaced" — a main-variant pair is
    // indistinguishable from a plain main assignment in the store's
    // view-model, so it would not pin the kept-shape oracle).
    const alternative = instruction.variants.find(
      (variant) => !variant.isMain && variant.state === 'active',
    )
    if (alternative === undefined) throw new Error('the instruction has no active alternative')
    const firstProject = activeProjects[0]!
    const STAMP = '2026-11-30T00:00:00.000Z'
    state.assignments.push({
      projectId: firstProject.id,
      instructionId: instruction.id,
      target: { kind: 'variant', value: alternative.id },
      createdAt: STAMP,
      updatedAt: STAMP,
    })

    // The app's own pinia (the T-177 posture): the test's store handles
    // are the mounted shell's stores.
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountApp({ attach: true, pinia })
    const store = useLibraryStore()
    // The call-through spy (the flow battery's posture): the REAL
    // write runs — the fold and the notice's answer both settle.
    const spy = vi.spyOn(store, 'assignmentsBulk')

    // 1. The grid's real write path: the row checkbox.
    const rowNode = wrapper
      .findAll('[role="row"]')
      .find((node) => node.text().includes(instruction.title))
    if (rowNode === undefined) throw new Error('the served grid rendered no row for the target')
    await rowNode.get('input.row-sel').setValue(true)
    expect(wrapper.find('.selected-chip').text()).toBe('1 row selected')

    // 2. The chip's button opens the flow's window over the served
    //    columns — the served seam RESOLVED the token (a name-token
    //    regression leaves this dialog unopened and the test red).
    await wrapper.find('#bulk-assign-btn').trigger('click')
    await flushPromises()
    const projectBoxes = wrapper.findAll('.bulk-projects input[type="checkbox"]')
    // Three projects minus the archived one — the active columns.
    expect(projectBoxes).toHaveLength(activeProjects.length)
    const checkedIds: string[] = []
    for (const box of projectBoxes) {
      await box.setValue(true)
      checkedIds.push((box.element as HTMLInputElement).value)
    }

    // 3. The apply: the flow derives at fire time and sends ONE
    //    transaction below the threshold. happy-dom does not implement
    //    dialog form submission (the BaseModal.spec header), so the
    //    Chromium submit-close is replayed — the UA shape every native
    //    dialog spec uses (AboutDialog.spec's posture): the typed
    //    result is exercised, not assumed from the markup.
    const apply = wrapper.get('.modal-actions button.btn-primary')
    expect(apply.attributes('value')).toBe('apply')
    const dialogEl = apply.element.closest('dialog')
    if (!(dialogEl instanceof HTMLDialogElement)) throw new Error('no dialog element')
    dialogEl.returnValue = 'apply'
    dialogEl.open = false
    dialogEl.dispatchEvent(new Event('close'))
    // The drain (the sync predicate — the flow's send fires from a
    // pre-flush watcher, so at least one flush must always run).
    for (let i = 0; i < 50 && spy.mock.calls.length === 0; i += 1) await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    // The whole selection rides: the row id (the served vocabulary) ×
    // the checked columns in their order, enabled, the wire's null.
    expect(spy.mock.calls[0]).toEqual([[instruction.id], checkedIds, true, null])

    // 4. The S6 Alt notice renders in the REAL markup: the variant
    //    pair's project named, the role=status line under the shell.
    for (let i = 0; i < 50; i += 1) {
      if (wrapper.find('p[role="status"]').exists()) break
      await flushPromises()
    }
    const line = wrapper.find('p[role="status"]')
    expect(line.exists()).toBe(true)
    const firstName = useProjectsStore().byId.get(checkedIds[0]!)!.name
    expect(line.text()).toContain('Already assigned')
    expect(line.text()).toContain(firstName)
    // The variant was not replaced (S6's Alt): the seeded cell keeps
    // the alternative variant's exact stored shape.
    expect(store.cellFor(instruction.id, firstProject.id)).toEqual({
      state: 'variant',
      variantId: alternative.id,
      isEmpty: false,
    })

    // The next start clears the notice IN THE MARKUP (the round-1
    // P3-3 pin — the removed harness mirror's third fact): the
    // selection survives the apply, so the restart is drivable here.
    await wrapper.find('#bulk-assign-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('p[role="status"]').exists()).toBe(false)
  })

  it('the reconcile watch drops a selected token when a store fold removes the row (T-453: live data)', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const state = mockState()
    const victim = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' && row.state === 'active',
    )
    if (victim === undefined) throw new Error('the world has no active instruction')

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountApp({ attach: true, pinia })
    const store = useLibraryStore()
    const rowNode = wrapper
      .findAll('[role="row"]')
      .find((node) => node.text().includes(victim.title))
    if (rowNode === undefined) throw new Error('the served grid rendered no row for the victim')
    await rowNode.get('input.row-sel').setValue(true)
    expect(wrapper.find('.selected-chip').text()).toBe('1 row selected')

    // The fold: the row leaves the served world (the delete's next
    // read posture) and the store reloads — App.vue's watch must drop
    // the stale token (a stale chip is a lie, D-347 reading 9).
    state.library = state.library.filter((row) => row !== victim)
    await store.load()
    for (let i = 0; i < 50; i += 1) {
      if (wrapper.find('.selected-chip').attributes('hidden') !== undefined) break
      await flushPromises()
    }
    expect(wrapper.find('.selected-chip').attributes('hidden')).toBeDefined()
    expect(wrapper.find('#bulk-assign-btn').attributes('hidden')).toBeDefined()
  })

  it('renders the served library rows — no empty state once rows exist (T-444: the mapped store tree)', async () => {
    // The live feed is the mapped served tree (T-444/D-403). Set S:
    // 13 items — 4 file-start instructions, one level-6 heading ("Project
    // rules"), 8 instructions under it, the last one hidden — so the
    // at-rest grid renders 12 rows (the hidden gate conceals the
    // served hidden row; the 13-row world fits the unmeasured top
    // window). The file-start instructions render BEFORE the heading
    // (ALG-021: they open the file, depth 0 — the mapping's walk).
    resetMockState(FIXTURE_PROFILE_S)
    const wrapper = await mountApp()
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('.grid-body .matrix-row')).toHaveLength(12)
    expect(wrapper.find('.grid-body .matrix-row').text()).toContain('Document public APIs 0')
    // The concealed row is out of the body entirely — not rendered
    // unmarked.
    expect(wrapper.findAll('.grid-body .matrix-row.row-hidden')).toHaveLength(0)
  })

  it('imports no bindings module', () => {
    for (const [file, source] of Object.entries(APP_SOURCES)) {
      // The static import, the re-export and the dynamic-import shapes
      // all violate D-003 (review r1 F6); the global enforcement is the
      // facade's own future ESLint line — this pin is App.vue's charter.
      expect(
        source,
        `${file} must import no generated bindings (D-003: the facade is the access point)`,
      ).not.toMatch(/(from|import)\s*\(?\s*['"][^'"]*bindings[^'"]*['"]/)
    }
    expect(Object.keys(APP_SOURCES).length).toBeGreaterThan(0)
  })

  it('keeps the root warning hidden on the mock app_info arm (not root)', async () => {
    // The mock serves a fixed running_as_root: false (the frozen layer,
    // T-372) — the dev-mock posture never shows the banner.
    const wrapper = await mountApp()
    expect(wrapper.find('.root-warning').exists()).toBe(false)
  })

  it('shows the root warning above the toolbar when app_info reports root', async () => {
    // The true arm through the facade's own seam: a runtime stub of
    // the commands object (no module mocks — D-266 reading 3). The
    // stub's payload is the mock's canned shape with only the flag
    // flipped, so the test isolates exactly the fact under test.
    // The seam's two invariants (review r1 F9): Vitest runs this
    // file's tests sequentially — a concurrent describe would leak the
    // stub into the false arm; and the captured method is called
    // unbound (`real()`), sound because the mock's appInfo reads no
    // `this`.
    const real = ipc.commands.appInfo
    const rootInfo = { ...(await real()), running_as_root: true }
    ipc.commands.appInfo = async () => rootInfo
    try {
      const wrapper = await mountApp()
      const banner = wrapper.find('.root-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toMatch(/owned by root/)
      // The placement: the shell column's first visible row, above
      // the toolbar (NFR-023's standing warning posture, D-266).
      const after = banner.element.nextElementSibling
      expect(after?.classList.contains('toolbar')).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('keeps the shell whole when app_info fails: no banner, the regions intact', async () => {
    // The rejection arm (review r1 F1): D-266 reading 2's "a failed
    // fetch leaves the banner hidden" is behavior — the shell must not
    // break over a warning's fact, so this arm pins both halves: the
    // banner stays hidden AND the shell's three regions still render.
    const real = ipc.commands.appInfo
    ipc.commands.appInfo = async () => {
      throw new Error('app_info failed')
    }
    try {
      const wrapper = await mountApp()
      expect(wrapper.find('.root-warning').exists()).toBe(false)
      expect(wrapper.find('header.toolbar').exists()).toBe(true)
      expect(wrapper.find('main.matrix-wrap').exists()).toBe(true)
      expect(wrapper.find('footer.syncbar').exists()).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })
})

describe('App: the assignment cells ride the served facts (T-512/D-458 — the cell family’s feed)', () => {
  /** The grid's real column order: the ACTIVE projects in `sort_order`
   *  (ALG-001) — the cell at index i of a row belongs to that column. */
  const activeColumns = () =>
    mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)

  const rowOf = (wrapper: VueWrapper, title: string) => {
    const row = wrapper.findAll('[role="row"]').find((node) => node.text().includes(title))
    if (row === undefined) throw new Error(`the served grid rendered no row for ${title}`)
    return row
  }

  it('the fixture’s assigned pairs render checked through the real shell; clean pairs stay none', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const state = mockState()
    // The fixture's own six assignments: take ONE pair's facts as the
    // oracle (the store serves them through `cellFromLabel` — the grid
    // renders the served cell, the seed prop is gone).
    const pair = state.assignments[0]!
    const instruction = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> => row.id === pair.instructionId,
    )
    if (instruction === undefined) throw new Error('the world lost the paired instruction')
    const wrapper = await mountApp()
    const columns = activeColumns()
    const colIndex = columns.findIndex((column) => column.id === pair.projectId)
    if (colIndex < 0) throw new Error('the paired project is not an active column')
    const boxes = rowOf(wrapper, instruction.title).findAll<HTMLInputElement>('.c-cell .assign')
    expect(boxes).toHaveLength(columns.length)
    expect(boxes[colIndex]!.element.checked).toBe(true)
    // A pair the fixture never wrote (the first free instruction ×
    // column slot): the sparse store matrix holds no cell — the honest
    // none renders.
    const clean = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' &&
        row.state === 'active' &&
        row.id !== pair.instructionId &&
        !state.assignments.some(
          (a) => a.instructionId === row.id && a.projectId === pair.projectId,
        ),
    )
    if (clean === undefined) throw new Error('the world has no clean instruction for the column')
    const cleanBoxes = rowOf(wrapper, clean.title).findAll<HTMLInputElement>('.c-cell .assign')
    expect(cleanBoxes[colIndex]!.element.checked).toBe(false)
  })

  it('a grid-cell toggle round-trips the store ON — the served ids on the wire, the fold re-renders', async () => {
    resetMockState({ ...FIXTURE_PROFILE_S, assignments: 0 })
    const state = mockState()
    const instruction = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' && row.state === 'active',
    )
    if (instruction === undefined) throw new Error('the world has no active instruction')
    const firstColumn = activeColumns()[0]!

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountApp({ attach: true, pinia })
    const store = useLibraryStore()
    // The call-through spy (the T-453 posture): the REAL write runs,
    // the fold lands, the checkbox re-renders from the store.
    const spy = vi.spyOn(store, 'setAssignment')

    const cell = rowOf(wrapper, instruction.title).findAll<HTMLInputElement>('.c-cell .assign')[0]!
    // The click arrives as a click (the cell's handler arm) and sends
    // assignment_set with the SERVED id pair — never the display names.
    await cell.trigger('click')
    for (let i = 0; i < 50 && spy.mock.calls.length === 0; i += 1) await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([firstColumn.id, instruction.id, true, null])
    // The fold: the mock wrote the row, the store's cell follows, and
    // the checkbox renders FROM the served fact (the checked binding's
    // round trip — the T-173 "DOM flip suppressed" posture made
    // visible through the real grid).
    const folded = rowOf(wrapper, instruction.title).findAll<HTMLInputElement>(
      '.c-cell .assign',
    )[0]!
    for (let i = 0; i < 50 && !folded.element.checked; i += 1) await flushPromises()
    expect(folded.element.checked).toBe(true)
    expect(store.cellFor(instruction.id, firstColumn.id).state).toBe('main')
    expect(state.assignments).toHaveLength(1)
  })

  it('a grid-cell toggle rounds OFF — the removal drops the stored pair and re-renders none', async () => {
    // The OFF world pre-seeds one variant-target pair (the test owns
    // its data, the T-177 posture): the cell renders the assignment
    // FROM the store, and the first click removes it — the second arm
    // of the wire round trip, driven as its own first click (the
    // write-in-flight latch is the cell battery's own pin, not this
    // grid-level oracle's).
    resetMockState({ ...FIXTURE_PROFILE_S, assignments: 0 })
    const state = mockState()
    const instruction = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' && row.state === 'active',
    )
    if (instruction === undefined) throw new Error('the world has no active instruction')
    const firstColumn = activeColumns()[0]!
    const STAMP = '2026-11-30T00:00:00.000Z'
    state.assignments.push({
      projectId: firstColumn.id,
      instructionId: instruction.id,
      target: { kind: 'variant', value: instruction.variants.find((v) => v.isMain)!.id },
      createdAt: STAMP,
      updatedAt: STAMP,
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = await mountApp({ attach: true, pinia })
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'setAssignment')

    const cell = rowOf(wrapper, instruction.title).findAll<HTMLInputElement>('.c-cell .assign')[0]!
    expect(cell.element.checked).toBe(true)
    await cell.trigger('click')
    for (let i = 0; i < 50 && spy.mock.calls.length === 0; i += 1) await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    // The removal: enabled false with the wire's null (the wire refuses
    // a variant on a disable).
    expect(spy.mock.calls[0]).toEqual([firstColumn.id, instruction.id, false, null])
    const cleared = rowOf(wrapper, instruction.title).findAll<HTMLInputElement>(
      '.c-cell .assign',
    )[0]!
    for (let i = 0; i < 50 && cleared.element.checked; i += 1) await flushPromises()
    expect(cleared.element.checked).toBe(false)
    expect(store.cellFor(instruction.id, firstColumn.id).state).toBe('none')
    expect(state.assignments).toHaveLength(0)
  })

  it('a staged custom-text label renders the disabled Custom cell in the real shell (the S6 Prepare arm)', async () => {
    resetMockState({ ...FIXTURE_PROFILE_S, assignments: 0 })
    const state = mockState()
    const instruction = state.library.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' && row.state === 'active',
    )
    if (instruction === undefined) throw new Error('the world has no active instruction')
    const firstColumn = activeColumns()[0]!
    // The S6/S5 Prepare's world: project 3 carrying per-project custom
    // text — staged through the mock's own row shape (a replace-mode
    // target, MAIN-007), served by `library_get`'s label join.
    const STAMP = '2026-11-30T00:00:00.000Z'
    state.assignments.push({
      projectId: firstColumn.id,
      instructionId: instruction.id,
      target: { kind: 'custom', value: 'Parser-only wording.' },
      createdAt: STAMP,
      updatedAt: STAMP,
    })
    const wrapper = await mountApp()
    const cell = rowOf(wrapper, instruction.title).findAll('.c-cell')[0]!
    const select = cell.get<HTMLSelectElement>('.variant-select')
    expect(select.element.disabled).toBe(true)
    expect(select.text()).toContain('Custom')
    expect(cell.find('.cell-icon--edit').exists()).toBe(true)
    expect(cell.find('.cell-icon--delete').exists()).toBe(true)
    expect(cell.get('.assign').attributes('aria-disabled')).toBe('true')
  })
})

// The §5.5 fresh-database notice (T-221, D-335): the healthy shell's
// informational strip for a launch that created the database from
// scratch — the flag's third fact of the ONE app_info mount read (the
// composition reading: no second read, no mock driver — the T-168
// frozen-mock posture extends). The mock serves a fixed
// db_created_fresh: false, so the true arm rides the facade's runtime
// stub seam (the banner-pin posture), and the mode-screen composition
// pin proves the notice rides ONLY the healthy branch (the startup
// refusals replace the shell, notice included).
describe('App — the §5.5 fresh-database notice (T-221)', () => {
  it('shows no notice on the mock app_info arm (an existing database)', async () => {
    // The mock serves a fixed db_created_fresh: false (the frozen
    // layer, the D-335 posture) — the dev-mock world never shows the
    // notice.
    const wrapper = await mountApp()
    expect(wrapper.find('.fresh-db-notice').exists()).toBe(false)
  })

  it('shows the notice between the root warning and the toolbar when app_info reports a fresh database', async () => {
    // The true arm through the facade's own seam (the banner-pin
    // posture: a runtime stub of the commands object, both flags
    // flipped, restored in finally — the mock's canned shape keeps
    // every other field).
    const real = ipc.commands.appInfo
    const freshInfo = { ...(await real()), db_created_fresh: true, running_as_root: true }
    ipc.commands.appInfo = async () => freshInfo
    try {
      const wrapper = await mountApp()
      const notice = wrapper.find('.fresh-db-notice')
      expect(notice.exists()).toBe(true)
      // §5.5's tip substance, on the rendered text (the catalog keys
      // serve it; the i18n coverage test pins the keys' existence).
      const text = notice.text()
      expect(text).toMatch(/created from scratch/i)
      expect(text).toMatch(/starts with an empty database/i)
      expect(text).toMatch(/backups are not picked up without the database/i)
      // The data-folder line interpolates the mock's own data_dir (the
      // same read serves it — one answer, the facts compose).
      expect(wrapper.find('.fresh-db-notice-path').text()).toBe(
        `Data folder: ${freshInfo.data_dir}`,
      )
      // The banner-region composition: the notice stands between the
      // root warning (this stub's launch runs as root too) and the
      // toolbar — the family DOM order of the healthy branch.
      const before = notice.element.previousElementSibling
      expect(before?.classList.contains('root-warning')).toBe(true)
      const after = notice.element.nextElementSibling
      expect(after?.classList.contains('toolbar')).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('keeps the notice hidden when app_info fails: the third fact joins the hidden pair', async () => {
    // The failed read hides ALL its facts (the T-168 posture's third
    // member): no notice, and the shell's three regions still render.
    const real = ipc.commands.appInfo
    ipc.commands.appInfo = async () => {
      throw new Error('app_info failed')
    }
    try {
      const wrapper = await mountApp()
      expect(wrapper.find('.fresh-db-notice').exists()).toBe(false)
      expect(wrapper.find('header.toolbar').exists()).toBe(true)
      expect(wrapper.find('main.matrix-wrap').exists()).toBe(true)
      expect(wrapper.find('footer.syncbar').exists()).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('never rides a startup-refusal mode screen even with the flag true', async () => {
    // The composition reading's falsifiable half (D-335): the mode
    // screens REPLACE the shell — the notice lives in the healthy
    // branch alone, so a fresh-database flag beside a refusing probe
    // renders the screen, not the strip (and the real backend agrees:
    // the flag degrades to false without a managed database).
    const realInfo = ipc.commands.appInfo
    const realList = ipc.commands.projectsList
    ipc.commands.appInfo = async () => {
      return { ...(await realInfo()), db_created_fresh: true }
    }
    ipc.commands.projectsList = async () => {
      throw {
        code: 'E_DB_TOO_NEW',
        message_key: 'errors.db_too_new',
        params: {
          path: '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3',
          database_schema_version: '7',
          app_schema_version: '6',
        },
        details: null,
      }
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.startup-error').exists()).toBe(true)
      expect(shell.find('.fresh-db-notice').exists()).toBe(false)
    } finally {
      ipc.commands.appInfo = realInfo
      ipc.commands.projectsList = realList
    }
  })
})

// The column pencil's end-to-end chain (T-511, PRJ-008 — the card's
// "flow live" oracle over the mock IPC): the served column's pencil
// click → ONE `project_get` carrying the served DB-002 id → the
// settings window opens on the MAPPED facts (the read-only path row
// carries the served row's path — a fact the seed demo never held),
// and the stale arms keep the window shut (a refused read; a
// non-active answer — the column archived between render and click).
describe('App: the column pencil opens the settings over the served read (T-511)', () => {
  it('a pencil click reads project_get once and opens the window on the mapped facts', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const spy = vi.spyOn(ipc.commands, 'projectGet')
    try {
      const shell = await mountApp()
      const pencil = shell.get('.grid-head .c-proj .proj-edit')
      await pencil.trigger('click')
      await flushPromises()
      // ONE read, the served column's id — never a name.
      expect(spy.mock.calls).toHaveLength(1)
      const served = mockState()
        .projects.filter((row) => row.state === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder)[0]!
      expect(spy.mock.calls[0]).toEqual([served.id])
      // The window opens on the mapped facts: the name draft carries
      // the served row's name, and the read-only path row carries the
      // served row's path — the `project_get`-mapped payload (the
      // seed's demo paths never looked like this).
      expect(useAnyDialogOpen().value).toBe(true)
      expect((shell.get('input.ps-input').element as HTMLInputElement).value).toBe(served.name)
      expect(shell.get('code.ps-path').text()).toBe(served.path)
    } finally {
      spy.mockRestore()
    }
  })

  it('the stale arms keep the window shut — a refused read, a non-active answer, a wire lie', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const real = ipc.commands.projectGet
    try {
      // The refused read (a stale id answers the typed E_VALIDATION):
      // the window does not open.
      ipc.commands.projectGet = () =>
        Promise.reject({
          code: 'E_VALIDATION',
          message_key: 'errors.validation',
          params: { field: 'project_id' },
          details: null,
        })
      const shell = await mountApp()
      await shell.get('.grid-head .c-proj .proj-edit').trigger('click')
      await flushPromises()
      expect(useAnyDialogOpen().value).toBe(false)

      // The non-active answer (the column was archived between render
      // and click): the settings window edits an ACTIVE row — the arm
      // opens nothing.
      const archivedId = mockState().projects.find((row) => row.state === 'archived')!.id
      ipc.commands.projectGet = async () => real(archivedId)
      await shell.get('.grid-head .c-proj .proj-edit').trigger('click')
      await flushPromises()
      expect(useAnyDialogOpen().value).toBe(false)

      // The wire lie (the round-2 P3-3 arm): an otherwise-valid answer
      // carrying an out-of-vocabulary color — the mapper throws, the
      // same catch keeps the window shut (and a throw escaping the arm
      // would surface as the unhandled rejection this suite fails on).
      const activeId = mockState().projects.find((row) => row.state === 'active')!.id
      const truthful = await real(activeId)
      ipc.commands.projectGet = async () =>
        ({ ...truthful, color: '#ef4444' }) as unknown as typeof truthful
      await shell.get('.grid-head .c-proj .proj-edit').trigger('click')
      await flushPromises()
      expect(useAnyDialogOpen().value).toBe(false)
    } finally {
      ipc.commands.projectGet = real
    }
  })
})

// The flows' region (T-157/T-158, UI-011) — the cross-flow precedence
// pins (review r1 P2): the facts are per-flow but the region is ONE,
// so EITHER flow's start clears BOTH facts — a stale refusal can
// neither hide the new attempt's own nor resurrect under it. The
// refusals are synthesized at the facade seam (the AddProjectFlow
// idiom: each original is captured before the assignment and the
// replaced command never re-enters itself); the two envelopes render
// DISTINCT catalog copy ("cannot be reached" vs "already running"),
// so the region's text tells them apart. The pick resolves a canned
// path for both flows; the add refuses at `project_add_manual`, the
// scan at `scan_start`. The scan entry is driven through the
// MatrixFrame emit (the empty state never shows while the served
// world holds projects — the emit IS the shell's binding).
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import MatrixFrame from './components/shell/MatrixFrame.vue'

describe("App — the flows' region precedence (one region, both facts cleared per start)", () => {
  const attached: VueWrapper[] = []
  const envelope = (code: string, messageKey: string) => ({
    code,
    message_key: messageKey,
    params: {},
    details: null,
  })

  const refuseVia = (code: string, messageKey: string) => () =>
    Promise.reject(envelope(code, messageKey))

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('a scan start clears a stale add error: the scan refusal shows, not the add one', async () => {
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    const realStart = ipc.commands.scanStart
    ipc.commands.dialogPickFolder = () => Promise.resolve('/home/dev/repos/region-pin')
    ipc.commands.projectAddManual = refuseVia('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable')
    ipc.commands.scanStart = refuseVia('E_SYNC_RUNNING', 'errors.sync_running')
    try {
      const shell = await mountApp({ attach: true })
      attached.push(shell)
      // The add attempt refuses: the region carries the add error.
      const add = shell.findAll('header.toolbar button').find((b) => b.text() === '+ Add project')
      expect(add, 'the toolbar Add-project button must exist').toBeDefined()
      await add!.trigger('click')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('cannot be reached')
      // The scan attempt refuses too: the region must flip to the
      // SCAN refusal — the stale add error neither hides it nor
      // survives beside it.
      shell.getComponent(MatrixFrame).vm.$emit('scan-folder')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('already running')
      expect(shell.get('.add-flow-region').text()).not.toContain('cannot be reached')
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
      ipc.commands.scanStart = realStart
    }
  })

  it('an add start clears a stale scan error: the add refusal shows, then a successful scan leaves the region EMPTY', async () => {
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    const realStart = ipc.commands.scanStart
    ipc.commands.dialogPickFolder = () => Promise.resolve('/home/dev/repos/region-pin')
    let addCalls = 0
    ipc.commands.projectAddManual = () => {
      addCalls += 1
      if (addCalls === 1)
        return Promise.reject(envelope('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable'))
      // The second add SUCCEEDS — a quiet outcome that writes no
      // region fact of its own (a writable added row: no warning, no
      // error) — so whatever the region renders next is a STALE
      // fact that survived when it should not have. (Since T-632
      // the added arm always carries its row; this payload keeps
      // every vocabulary field inside its closed list so the
      // settings opener's narrowing accepts it.)
      return Promise.resolve({
        outcome: 'added',
        project: {
          id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4ff0',
          name: 'region-pin',
          label: 'REGION',
          color: 'teal',
          description: '',
          path: '/home/dev/repos/region-pin',
          added_via: 'manual',
          scheme: 'A',
          base_name: 'AGENTS.md',
          extra_local: { enabled: false, position: 'end' },
          extra_project: { enabled: false, position: 'end' },
          state: 'active',
          archived_at: null,
          last_synced_at: null,
          sort_order: 99,
          write_access_warning: null,
        },
      })
    }
    let scanCalls = 0
    ipc.commands.scanStart = () => {
      scanCalls += 1
      if (scanCalls === 1) return Promise.reject(envelope('E_SYNC_RUNNING', 'errors.sync_running'))
      return Promise.resolve({
        outcome: 'completed',
        checked: 1,
        found: 1,
        repositories: [{ path: '/root/one', path_key: '/root/one', class: 'new' }],
        skipped: [],
      })
    }
    try {
      const shell = await mountApp({ attach: true })
      attached.push(shell)
      // The scan attempt refuses first.
      shell.getComponent(MatrixFrame).vm.$emit('scan-folder')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('already running')
      // The add attempt refuses second: the region must flip to the
      // ADD refusal.
      const add = shell.findAll('header.toolbar button').find((b) => b.text() === '+ Add project')
      expect(add, 'the toolbar Add-project button must exist').toBeDefined()
      await add!.trigger('click')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('cannot be reached')
      expect(shell.get('.add-flow-region').text()).not.toContain('already running')
      // The resurrection arm: the add attempt succeeds quietly (no
      // new fact) — the region goes EMPTY. A stale refusal that hid
      // behind the v-if chain would reappear the moment the newer
      // fact cleared.
      await add!.trigger('click')
      await flushPromises()
      expect(shell.find('.add-flow-region').exists(), 'a stale refusal resurrected').toBe(false)
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
      ipc.commands.scanStart = realStart
    }
  })

  it('a matrix-header project-write refusal shows in the region, and an add start clears it (T-177, D-360)', async () => {
    // The header's flow layer is inert in this shell (the column
    // headers' project writes are T-452's wiring — the served ROWS
    // carry ids since T-444/D-403, but the column headers are not
    // their surface), so the pin drives the
    // store's region fact directly (the mount's own pinia instance —
    // the harness's T-177 option) and asserts the ARM: the store's
    // writeError renders through the ONE region alert, and a flow
    // start clears it like every other region fact. The add attempt
    // itself refuses deterministically, so the region's flip is
    // pinned regardless of the accumulated mock state.
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    ipc.commands.dialogPickFolder = () => Promise.resolve('/home/dev/repos/region-pin')
    ipc.commands.projectAddManual = () =>
      Promise.reject(envelope('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable'))
    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const projects = useProjectsStore()
      const shell = await mountApp({ attach: true, pinia })
      attached.push(shell)
      projects.writeError = mockAppError('E_NOT_A_REPO', 'errors.not_a_repo')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('not a Git repository')
      // An add start clears the stale matrix refusal (the region is
      // ONE): the region flips to the add attempt's own refusal —
      // never the matrix envelope beside or under it.
      const add = shell.findAll('header.toolbar button').find((b) => b.text() === '+ Add project')
      expect(add, 'the toolbar Add-project button must exist').toBeDefined()
      await add!.trigger('click')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('cannot be reached')
      expect(shell.get('.add-flow-region').text()).not.toContain('not a Git repository')
      expect(projects.writeError).toBeNull()
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })

  it('a fresh matrix refusal reads FIRST: it is not masked behind a stale add refusal (round-1 P2-1, T-177)', async () => {
    // The crossing arm of the region rule: an add refusal is on
    // screen (it clears only at the next add start), the user then
    // runs a matrix write and it refuses — the region must flip to
    // the NEWER fact. The writeError arm reads first in the chain,
    // and every flow start clears writeError, so the order cannot
    // strand the fresh refusal behind the stale one.
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    ipc.commands.dialogPickFolder = () => Promise.resolve('/home/dev/repos/region-pin')
    ipc.commands.projectAddManual = () =>
      Promise.reject(envelope('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable'))
    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const projects = useProjectsStore()
      const shell = await mountApp({ attach: true, pinia })
      attached.push(shell)
      const add = shell.findAll('header.toolbar button').find((b) => b.text() === '+ Add project')
      expect(add, 'the toolbar Add-project button must exist').toBeDefined()
      await add!.trigger('click')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('cannot be reached')
      // The matrix write refuses afterwards: the fresh envelope wins
      // the region — the stale add error hides behind it, never the
      // reverse.
      projects.writeError = mockAppError('E_NOT_A_REPO', 'errors.not_a_repo')
      await flushPromises()
      expect(shell.get('.add-flow-region').text()).toContain('not a Git repository')
      expect(shell.get('.add-flow-region').text()).not.toContain('cannot be reached')
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })
})

describe("App — the matrix region's error fact (T-434, D-439)", () => {
  it('a recorded library write refusal renders in the matrix region and clears when the fact clears', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ pinia })
    const store = useLibraryStore()
    // At rest: no alert in the region.
    expect(shell.find('main.matrix-wrap .app-error').exists()).toBe(false)
    // The recorded refusal (the actions layer's display fact) flows
    // the shell's resolution into the grid's region alert.
    store.writeError = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: {},
      details: null,
    }
    await flushPromises()
    const alert = shell.get('main.matrix-wrap .app-error')
    expect(alert.find('[role="alert"]').exists()).toBe(true)
    expect(alert.text()).toContain('E_VALIDATION')
    expect(alert.get('.context .visually-hidden').text()).toBe('A matrix action')
    // The fact's lifecycle owns the display: clearing it (the next
    // attempt's start — the actions layer's act) unmounts the alert.
    store.writeError = null
    await flushPromises()
    expect(shell.find('main.matrix-wrap .app-error').exists()).toBe(false)
  })

  it('the library read refusal renders with its context (the startup-load surface, the shell wiring)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ pinia })
    const store = useLibraryStore()
    store.loadFailed = true
    store.loadError = {
      code: 'E_DB_LOCKED',
      message_key: 'errors.db_locked',
      params: {},
      details: null,
    }
    await flushPromises()
    const alert = shell.get('main.matrix-wrap .app-error')
    expect(alert.text()).toContain('E_DB_LOCKED')
    expect(alert.get('.context .visually-hidden').text()).toBe('Loading the library')
  })
})

// The Activity window's shell seam (T-213, round-1 review P2-5): the
// toolbar's `open-activity` emit and the owner binding are compile-
// checked (the typed emits), but the mounted-shell path — click the
// entry, the window mounts, its fetch runs — is the feature's only
// road to the user, so it gets the house shell-level pin (the
// region-precedence pattern above).
describe('App — the Activity window opens from the toolbar (T-213)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('the Activity button opens the live window and its fetch lands', async () => {
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    expect(
      shell.find('.act-filters').exists(),
      'the window must not be open before the click',
    ).toBe(false)
    const activity = shell
      .findAll('header.toolbar button')
      .find((b) => b.attributes('aria-label') === 'Activity')
    expect(activity, 'the toolbar Activity button must exist').toBeDefined()
    await activity!.trigger('click')
    await flushPromises()
    await flushPromises()
    // The window mounted and served its page over the mock fixtures.
    expect(shell.get('h2').text()).toBe('Activity')
    expect(shell.findAll('.act-filters select').length).toBe(4)
    expect(shell.findAll('.act-body tbody tr').length).toBeGreaterThan(0)
    // The at-rest query the window sent (the D-302 reading 7 shape).
    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query).toBeDefined()
    expect(query?.include_diagnostic).toBe(false)
    expect(query?.limit).toBe(500)
    expect(query?.offset).toBe(0)
  })
})

describe('App — the Help window opens from F1 and the toolbar (T-214)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  async function openAndSettled(shell: VueWrapper): Promise<void> {
    await flushPromises()
    await flushPromises()
    // The corpus's render batch: the search gate lifts when the
    // articles have landed (the settled window is the pin). The
    // selector is the WINDOW's input — the toolbar's search input is
    // a different element that never disables (round-1 P3-1).
    await vi.waitFor(() => {
      const input = shell.get('.help-body input[type="search"]')
      if (input.attributes('disabled') !== undefined) throw new Error('batch in flight')
    })
  }

  it('F1 opens the live window over the real corpus', async () => {
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    expect(shell.find('.help-body').exists(), 'the window must not be open before F1').toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))
    await openAndSettled(shell)
    expect(shell.get('h2').text()).toBe('Help')
    // The app-resources registry: the HLP-001 set opens on its first
    // article, rendered through the mock's markdown_preview.
    const titles = shell.findAll('.help-item .help-item-label').map((item) => item.text())
    expect(titles[0]).toBe('Quick start')
    expect(titles.length).toBe(8)
    expect(shell.get('.help-article-pane h3').text()).toBe('Quick start')
    expect(shell.get('.help-article-host .ie-preview').text()).toContain('local library')
    expect(shell.get('.help-hint').text()).toBe('All 8 articles')
  })

  it('the toolbar "?" opens the same window', async () => {
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    const help = shell
      .findAll('header.toolbar button')
      .find((button) => button.attributes('aria-label') === 'Help (?)')
    expect(help, 'the toolbar Help button must exist').toBeDefined()
    await help!.trigger('click')
    await openAndSettled(shell)
    expect(shell.get('h2').text()).toBe('Help')
    expect(shell.get('.help-article-pane h3').text()).toBe('Quick start')
  })
})

// The Settings window's toolbar seam (T-435, the D-317 forced-
// deviation follow-up): the §11.3 Ctrl/Cmd+, row's dispatch is
// useShortcuts.spec.ts's pin (the table's home); the SHELL wiring —
// the toolbar button's emit reaches the same openSettings handler and
// the window mounts with its opening read — is the feature's only
// road to the user (the T-213 shell-pin idiom).
describe('App — the Settings window opens from the toolbar (T-435)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('the Settings button opens the live window and its read lands', async () => {
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    expect(shell.find('.set-body').exists(), 'the window must not be open before the click').toBe(
      false,
    )
    const settings = shell
      .findAll('header.toolbar button')
      .find((button) => button.attributes('aria-label') === 'Settings')
    expect(settings, 'the toolbar Settings button must exist').toBeDefined()
    await settings!.trigger('click')
    await flushPromises()
    await flushPromises()
    // The window mounted and served its opening read over the mock:
    // the envelope is up and the drafts seeded (the loading hint
    // retired — the D-317 self-contained posture's read-on-mount).
    expect(shell.get('h2').text()).toBe('Settings')
    expect(shell.find('.set-body').exists()).toBe(true)
    // The drafts seeded: the window's sections render over the
    // opening read (the settings spec's own idiom — round-1 P3-4).
    expect(shell.find('.set-body > .ps-section').exists()).toBe(true)
    expect(shell.get('.set-loading').attributes('hidden')).toBeDefined()
    expect(shell.get('.set-status').text()).toContain('applied immediately')
  })

  it('the toolbar wire is the ONE shared openSettings seam (the source pin, round-1 P3-3)', () => {
    const source = APP_SOURCES['./App.vue']
    expect(source, 'App.vue must be in the raw scan').toBeDefined()
    // Exactly one binding, and it names the shared handler — a forked
    // second settings seam or a renamed handler reddens this.
    const hits = source!.match(/@open-settings="openSettings"/g) ?? []
    expect(hits).toHaveLength(1)
  })
})

// The §11.3 Run sync row's shell seam (T-199): the row's combo-table
// pin lives in useShortcuts.spec.ts (the table's home); the SHELL
// wiring — the dispatch reaches the sync panel's exposed `run()` and a
// real mock run lands — is the feature's only road to the user (the
// T-213 shell-pin idiom).
describe('App — the §11.3 Run sync row reaches the panel (T-199)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('Ctrl+Shift+Enter starts a sync through the panel', async () => {
    // A pinned world (mountApp resets no mock state — the file's
    // tests own their facts): every active row writable, so the run
    // completes. The deterministic oracle is the stand-in's run-row
    // memory — every terminal arm writes it (completed, partial,
    // even the D-25 gate stop), and no arm runs without the dispatch
    // reaching the panel.
    resetMockState({
      seed: 199,
      projects: 2,
      instructions: 2,
      headings: 0,
      assignments: 2,
      archivedProjects: 0,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
    for (const row of mockState().projects) {
      if (row.state === 'active') {
        row.available = true
        row.unavailableReason = null
        row.targetMatchesBuild = false
        row.emptyBuildOverNonEmptyFile = false
        row.writeFails = false
      }
    }
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    expect(mockState().lastSyncRun, 'no run may exist before the combo').toBeNull()
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        shiftKey: true,
        cancelable: true,
      }),
    )
    await flushPromises()
    expect(mockState().lastSyncRun).not.toBeNull()
  })
})

describe('App — the mid-run Cancel control reaches sync_cancel (T-552, §9.4 phase 2 step 3)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
    // The facade spies restore explicitly: this file sets no global
    // restoreMocks config — a leaked syncCancel spy would poison a
    // later describe's count assertions (the events-wiring describe's
    // own documented convention).
    vi.restoreAllMocks()
  })

  /**
   * A hand-built aborted answer (the wire's own shape): every active
   * row `not_started` — the undecided rest a stop before the backups
   * leaves.
   */
  const abortedSummary = (): SyncRunSummaryWire => {
    const actives = mockState().projects.filter((row) => row.state === 'active')
    return {
      run_id: 'run-held',
      verdict: 'aborted',
      started_at: '2026-11-17T12:00:00.000Z',
      finished_at: '2026-11-17T12:00:09.000Z',
      projects_total: actives.length,
      projects_written: 0,
      projects_unchanged: 0,
      projects_skipped: 0,
      projects_failed: 0,
      details: 'cancelled by the user before the backups',
      projects: actives.map((row) => ({
        project_id: row.id,
        status: 'not_started' as const,
        target_path: null,
        error_code: null,
        error_message: null,
      })),
    }
  }

  it("the panel's Cancel click sends sync_cancel ONCE through the store's seam (the rule-7 latch), and the aborted answer concludes the run with NO summary — the cancel-vs-finish discriminator", async () => {
    // A writable world (the T-199 staging idiom); the run is HELD so
    // the mid-run surface is observable, and the answer is the test's
    // to time.
    resetMockState({
      seed: 199,
      projects: 2,
      instructions: 2,
      headings: 0,
      assignments: 2,
      archivedProjects: 0,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
    for (const row of mockState().projects) {
      if (row.state === 'active') {
        row.available = true
        row.unavailableReason = null
        row.targetMatchesBuild = false
        row.emptyBuildOverNonEmptyFile = false
        row.writeFails = false
      }
    }
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const realRun = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    const cancelSpy = vi.spyOn(ipc.commands, 'syncCancel')
    try {
      const shell = await mountApp({ attach: true })
      attached.push(shell)
      expect(shell.find('.sync-cancel').exists()).toBe(false)

      await shell.find('.syncbar .btn-primary').trigger('click')
      await flushPromises()
      // The run is live (held): the control exists and the columns
      // carry the in-run marking.
      expect(shell.find('.sync-cancel').exists()).toBe(true)
      expect(shell.findAll('.proj-sub.st-run').length).toBeGreaterThan(0)

      // Two clicks in the same frame: ONE send (the await-window
      // latch; a mutant dropping it reddens exactly here).
      await shell.find('.sync-cancel').trigger('click')
      await shell.find('.sync-cancel').trigger('click')
      expect(cancelSpy).toHaveBeenCalledTimes(1)

      // The run's OWN answer is the aborted stop: the authoritative
      // outcome — the region closes, the control unmounts, the
      // markings clear, and the summary stays shut (a §9.4 phase-4
      // finish opens it; a stop never reached the finish — the
      // D-409 gate through the button's aftermath).
      release({ outcome: 'completed', summary: abortedSummary() })
      await flushPromises()
      expect(shell.find('.sync-cancel').exists()).toBe(false)
      expect(shell.find('.sync-progress').attributes('hidden')).toBeDefined()
      expect(shell.findAll('.proj-sub.st-run').length).toBe(0)
      expect(shell.findComponent(SyncSummaryDialog).exists()).toBe(false)
      // A state answer, never an error: no strip.
      expect(shell.find('.sync-panel-error .app-error').exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = realRun
    }
  })

  it('the latch holds across the send\u2019s await window — the held-send idiom makes the one-send fact independent of task timing', async () => {
    resetMockState({
      seed: 199,
      projects: 2,
      instructions: 2,
      headings: 0,
      assignments: 2,
      archivedProjects: 0,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
    let releaseRun!: (outcome: SyncRunOutcomeWire) => void
    const heldRun = new Promise<SyncRunOutcomeWire>((resolve) => {
      releaseRun = resolve
    })
    let releaseCancel!: (outcome: { outcome: 'cancelled' }) => void
    const heldCancel = new Promise<{ outcome: 'cancelled' }>((resolve) => {
      releaseCancel = resolve
    })
    const realRun = ipc.commands.syncRun
    ipc.commands.syncRun = () => heldRun
    const cancelSpy = vi
      .spyOn(ipc.commands, 'syncCancel')
      .mockImplementation(() => heldCancel as unknown as ReturnType<typeof ipc.commands.syncCancel>)
    try {
      const shell = await mountApp({ attach: true })
      attached.push(shell)
      await shell.find('.syncbar .btn-primary').trigger('click')
      await flushPromises()
      expect(shell.find('.sync-cancel').exists()).toBe(true)
      // Two clicks while the send's await window is open (the held
      // answer): the latch keeps ONE send — the fact no longer rests
      // on microtask ordering.
      await shell.find('.sync-cancel').trigger('click')
      await shell.find('.sync-cancel').trigger('click')
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      releaseCancel({ outcome: 'cancelled' })
      await flushPromises()
      // The latch re-armed: the next click is a NEW send.
      await shell.find('.sync-cancel').trigger('click')
      expect(cancelSpy).toHaveBeenCalledTimes(2)
      releaseCancel({ outcome: 'cancelled' })
      await flushPromises()
      // The run's own answer concludes it (the aborted stop): no
      // summary window, the region closes.
      releaseRun({ outcome: 'completed', summary: abortedSummary() })
      await flushPromises()
      expect(shell.find('.sync-cancel').exists()).toBe(false)
      expect(shell.findComponent(SyncSummaryDialog).exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = realRun
    }
  })
})

// The create-instruction window's shell seam (T-185): the toolbar's
// "+ New instruction" emit and the owner binding are compile-checked
// (the typed emits), but the mounted-shell path — click the entry,
// the window mounts, its own store read lands — is the feature's only
// road to the user (the T-213 shell-pin idiom). The §11.3 Ctrl+N row
// has its shell pin in useShortcuts.spec.ts (the row's home).
describe('App — the create-instruction window opens from the toolbar (T-185)', () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('the New instruction button opens the live window and its read lands', async () => {
    // A pinned world (mountApp resets no mock state — the file's
    // tests own their facts): one heading + one instruction, so the
    // select serves exactly the heading.
    resetMockState({
      seed: 5,
      projects: 1,
      instructions: 0,
      headings: 0,
      assignments: 0,
      archivedProjects: 0,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
    const ts = '2026-11-20T09:00:00.000Z'
    mockState().library = [
      {
        kind: 'heading',
        id: 'h-1',
        position: 1,
        headingLevel: 2,
        title: 'General',
        state: 'active',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        kind: 'instruction',
        id: 'a-1',
        position: 2,
        title: 'Alpha',
        state: 'active',
        variants: [
          {
            id: 'a-1-main',
            name: 'Main',
            content: 'Alpha body.',
            isMain: true,
            state: 'active',
            createdAt: ts,
            updatedAt: ts,
            deletedAt: null,
          },
        ],
        createdAt: ts,
        updatedAt: ts,
      },
    ]
    const shell = await mountApp({ attach: true })
    attached.push(shell)
    expect(
      shell.find('dialog.modal').exists(),
      'the window must not be open before the click',
    ).toBe(false)
    const button = shell
      .findAll('header.toolbar button')
      .find((b) => b.text() === '+ New instruction')
    expect(button, 'the toolbar New-instruction button must exist').toBeDefined()
    await button!.trigger('click')
    // The window's own store read (the D-309 reading 6 posture) rides
    // the flushes; the settled window is the pin — the heading is the
    // preselected option.
    await vi.waitFor(() => {
      const select = shell.get('dialog.modal select').element as HTMLSelectElement
      if (select.value !== 'h-1') throw new Error('the read is still in flight')
    })
    expect(shell.get('dialog.modal h2').text()).toBe('New instruction')
    const options = shell.findAll('dialog.modal select option')
    expect(options).toHaveLength(1)
    expect(options[0]!.text()).toBe('General')
  })
})

// ---------------------------------------------------------------------------
// The D-14 filter over the real shell (T-180/D-316): the toolbar's
// search input and project select, the grid's slice and the heading
// carets, all over the mounted App — the deterministic mock world
// Set S; the served rows mapped from the library store since
// T-444/D-403, the served columns from the projects store since
// T-511). The AC's
// oracle: the whole filtering session — a filter choice, a search
// typed in, a caret toggled, a reset — calls NO matrix-data change
// command and NO read over the real mock (the filter is client-side
// over the served rows; the vi.spyOn wrapping keeps every watched
// method's real behavior and just counts). The caret's own
// persistence dials `settings_set` since T-430/D-394 — that is
// UI-004's feature, not the filter's, and it is why WATCHED does not
// list it.
// ---------------------------------------------------------------------------

/** The mutation families the D-14 filter could plausibly leak into,
 *  plus the two domain reads (the no-re-read claim). TS checks every
 *  name against the facade's own surface — a stale name fails here.
 *  Shared by the D-316 battery below and the T-181 toggle oracle: both
 *  filter surfaces ride the same zero-command AC. */
const WATCHED = [
  'assignmentSet',
  'assignmentSetCustom',
  'assignmentsBulk',
  'instructionCreate',
  'instructionUpdate',
  'instructionHide',
  'instructionRestore',
  'headingCreate',
  'headingUpdate',
  'headingDelete',
  'itemsMove',
  'projectAddManual',
  'projectUpdate',
  'projectArchive',
  'projectRestore',
  'projectsReorder',
  'exclusionRemove',
  'projectsList',
  'libraryGet',
] as const

describe('App: the D-14 filter rides zero matrix-data commands (T-180, D-316; the caret persistence dials settings_set since T-430)', () => {
  it('a filter choice, a search and a caret toggle call no matrix-data change command and no re-read', async () => {
    const watched = WATCHED.map((name) => ({ name, spy: vi.spyOn(ipc.commands, name) }))
    try {
      // The battery owns its world: Set S — 4 file-start instructions,
      // one level-6 heading ("Project rules") owning the next 8
      // instructions (the last hidden), the DB-002 ids on every row
      // (T-444/D-403 — the collapse token is the id now).
      resetMockState(FIXTURE_PROFILE_S)
      const shell = await mountApp()
      // T-219's landed startup probe reads `projects_list` ONCE on
      // mount (the recovery-mode probe) — the pin's claim is about the
      // FILTERING SESSION, so the baseline is the post-mount counts
      // and the oracle is: no FURTHER call.
      const baseline = new Map(watched.map(({ name, spy }) => [name, spy.mock.calls.length]))

      // The filter: choosing a project conceals every OTHER column
      // (the columns are the store's served feed since T-511, so the
      // select's values are the projectToken vocabulary — the served
      // DB-002 ids; the first option's value drives the choice the way
      // the writer consumes it).
      const firstColumnOption = shell.findAll('select#proj-filter option')[1]!
      const chosenToken = (firstColumnOption.element as HTMLOptionElement).value
      const chosenName = firstColumnOption.text()
      await shell.get('select#proj-filter').setValue(chosenToken)
      expect(shell.get('[role="grid"]').attributes('aria-colcount')).toBe('3')
      const projectHeaders = shell
        .findAll('.grid-head [role="columnheader"]')
        .map((header) => header.text())
      expect(projectHeaders.filter((text) => text.includes(chosenName))).toHaveLength(1)
      // The other served column is gone: the conceal set holds the
      // OTHER id, and the grid's reader hides by the same vocabulary.
      const otherName = chosenName === 'parser-core 0' ? 'sync-engine 1' : 'parser-core 0'
      expect(projectHeaders.some((text) => text.includes(otherName))).toBe(false)

      // The search: only the matching instructions and their heading
      // chains. "tests" matches TWO served rows — the file-start one
      // (position 2: no heading above it, ALG-021's no-owner arm — no
      // heading joins) and the one under "Project rules" (its owner
      // chain joins). Three rows render, in document order.
      await shell.get('input#search').setValue('tests')
      const rowNames = shell.findAll('.grid-body [role="row"]').map((row) => row.text())
      expect(rowNames).toHaveLength(3)
      expect(rowNames.filter((text) => text.includes('Write tests first 1'))).toHaveLength(1)
      expect(rowNames.filter((text) => text.includes('Project rules'))).toHaveLength(1)
      expect(rowNames.filter((text) => text.includes('Write tests first 6'))).toHaveLength(1)
      expect(rowNames.some((text) => text.includes('Document public APIs 0'))).toBe(false)

      // A caret toggle over the searched world (UI-004's bypass): the
      // set takes the heading, but the visible slice does NOT change —
      // while the search is active the collapse state is ignored, the
      // matching instruction shows regardless. The ANNOUNCED state
      // follows the exposure (round-1 P2-2): the subtree is on screen,
      // so the caret keeps announcing expanded while the search runs;
      // the click's effect surfaces the moment the search clears.
      const caret = shell
        .findAll('.grid-body .row-heading .caret-btn')
        .find((button) => button.attributes('aria-expanded') === 'true')!
      await caret.trigger('click')
      expect(
        shell
          .findAll('.grid-body [role="row"]')
          .map((row) => row.text())
          .filter((text) => text.includes('Write tests first 6')),
      ).toHaveLength(1)
      expect(caret.attributes('aria-expanded')).toBe('true')
      // Clearing the search hands the visibility back to the collapse
      // walk — the toggled section's instructions hide NOW (the
      // restore ordering: the set survived the bypass), while the
      // FILE-START row stays: it has no owner heading (ALG-021's
      // nearest-heading-above law — a section it does not sit inside
      // cannot conceal it), and the announced state flips with the
      // exposure.
      await shell.get('input#search').setValue('')
      const afterClear = shell.findAll('.grid-body [role="row"]').map((row) => row.text())
      expect(afterClear.some((text) => text.includes('Write tests first 6'))).toBe(false)
      expect(afterClear.some((text) => text.includes('Write tests first 1'))).toBe(true)
      expect(afterClear.some((text) => text.includes('Project rules'))).toBe(true)
      expect(caret.attributes('aria-expanded')).toBe('false')

      // The filter reset: "All" restores every column (the served
      // world's two active columns plus the pinned pair).
      await shell.get('select#proj-filter').setValue('all')
      expect(shell.get('[role="grid"]').attributes('aria-colcount')).toBe('4')
      const restored = shell.findAll('.grid-body .row-heading').map((row) => row.text())
      expect(restored.some((text) => text.includes('Project rules'))).toBe(true)
      const projectRulesCaret = shell
        .findAll('.grid-body .row-heading')
        .find((row) => row.text().includes('Project rules'))!
        .find('.caret-btn')
      expect(projectRulesCaret.attributes('aria-expanded')).toBe('false')
      // The restored instruction count: the world's 12 instructions
      // minus the served hidden row (never shown, the toggle is off)
      // minus the 7 visible ones the collapsed section conceals — the
      // 4 file-start instructions remain. The exact count (the
      // round-1 P3-1 posture: a bound would pass for the wrong
      // counts too).
      expect(shell.findAll('.grid-body .row-instruction').length).toBe(4)

      // The AC's oracle itself: not ONE watched method fired BEYOND
      // the mount's own startup probe — no change command, no re-read.
      for (const { name, spy } of watched) {
        expect(spy.mock.calls.length, `${name}: a filter action drove a call`).toBe(
          baseline.get(name),
        )
      }
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('App: the Show hidden toggle reveals the concealed rows (T-181, D-321)', () => {
  it('the count equals the hidden number while they are concealed, the toggle reveals them marked, and zero commands ride it', async () => {
    // The battery owns its world (mountApp resets no mock state):
    // Set S — the fixture's one hidden instruction ("Prefer explicit
    // types 11", under the level-6 heading). The world's collapse row
    // is back at its resting default by the fresh reset (T-430/
    // D-394: the persistence makes the mock world stateful across
    // mounts — a mount adopts what is stored, and this pin owns the
    // all-expanded resting fact its row counts stand on).
    resetMockState(FIXTURE_PROFILE_S)
    // The LIB-006 kept-assignments arm gets a REAL fact: Set S's own
    // assignments all sit on other instructions, so this world's fact
    // is added here (the T-177 direct-row-edit posture — the test
    // owns its data): the hidden instruction gains one variant-target
    // assignment on the first active project.
    const state = mockState()
    const hiddenRow = state.library.find(
      (item) => item.kind === 'instruction' && item.state === 'hidden',
    )
    if (hiddenRow === undefined || hiddenRow.kind !== 'instruction') {
      throw new Error('the Set S world has no hidden instruction')
    }
    const mainVariant = hiddenRow.variants.find((variant) => variant.isMain)!
    const project = state.projects.find((candidate) => candidate.state === 'active')!
    state.assignments.push({
      projectId: project.id,
      instructionId: hiddenRow.id,
      target: { kind: 'variant', value: mainVariant.id },
      createdAt: hiddenRow.createdAt,
      updatedAt: hiddenRow.createdAt,
    })
    const watched = WATCHED.map((name) => ({ name, spy: vi.spyOn(ipc.commands, name) }))
    try {
      const shell = await mountApp()
      // T-219's landed startup probe reads `projects_list` ONCE on
      // mount (the recovery-mode probe); this pin's claim is about the
      // TOGGLE — the oracle is no call BEYOND the post-mount baseline.
      const baseline = new Map(watched.map(({ name, spy }) => [name, spy.mock.calls.length]))

      // THE NO-RECOUNT ARM (D-321 reading 2): the hidden row is
      // CONCEALED at rest (no .row-hidden row in the body), yet the
      // chip shows the served number — a recount over the rendered
      // rows would answer 0. The words beside it carry the same total
      // (the MAIN-026 singular shape this world's count takes).
      expect(shell.findAll('.grid-body .matrix-row.row-hidden')).toHaveLength(0)
      expect(shell.get('.toggle-count').text()).toBe('1')
      expect(shell.get('.toggle .visually-hidden').text()).toBe('1 hidden instruction')

      // THE SWITCH, ON: the served row appears with its dashed
      // "hidden" chip (the MAIN-013 marking — distinguishable without
      // color); the visible rows stay unmarked.
      await shell.get('input#show-hidden').setValue(true)
      const hiddenRows = shell.findAll('.grid-body .matrix-row.row-hidden')
      expect(hiddenRows).toHaveLength(1)
      expect(hiddenRows.map((row) => row.text()).join(' ')).toContain('Prefer explicit types 11')
      expect(shell.findAll('.grid-body .row-hidden .hidden-chip')).toHaveLength(1)
      for (const chip of shell.findAll('.grid-body .row-hidden .hidden-chip')) {
        expect(chip.text()).toBe('hidden')
      }
      expect(shell.findAll('.grid-body .matrix-row:not(.row-hidden) .hidden-chip')).toHaveLength(0)
      // LIB-006/D-11's own sentence — the row comes back WITH its
      // assignments: the world's added assignment renders on the
      // revealed row as its served LIB-001 chip (parser-core, the
      // first active project) AND as its checked CELL — the cells are
      // the store's served matrix since T-512/D-458, so the kept
      // assignment's visible fact is the cell itself (the T-199
      // precedent: the pins follow the feed).
      const revealed = hiddenRows[0]!
      expect(revealed.findAll('input.assign:checked')).toHaveLength(1)
      const chips = revealed.findAll('.row-labels .proj-chip')
      expect(chips).toHaveLength(1)
      // The T-557 forced true-up (D-487): the chip's sr text moved to
      // its aria-label (one node per chip — the visually-hidden span
      // is gone); the name read follows the attribute.
      expect(chips[0]!.attributes('aria-label')).toBe('parser-core 0')
      expect(chips[0]!.text()).toContain('PARSER')
      // The chip's number is the TOTAL, unchanged by the reveal (the
      // served count is scope-independent — not "the number now shown").
      expect(shell.get('.toggle-count').text()).toBe('1')

      // THE SWITCH, OFF: it leaves again.
      await shell.get('input#show-hidden').setValue(false)
      expect(shell.findAll('.grid-body .matrix-row.row-hidden')).toHaveLength(0)

      // THE COLLAPSE MACHINERY UNTOUCHED: with the toggle on, a
      // collapsed section conceals its subtree — the hidden row sits
      // INSIDE "Project rules" (the collapse token is the served id,
      // T-444/D-403's meaning change: the caret writes the id, the
      // walk reads it).
      await shell.get('input#show-hidden').setValue(true)
      const projectRulesCaret = shell
        .findAll('.grid-body .row-heading')
        .find((row) => row.text().includes('Project rules'))!
        .find('.caret-btn')
      await projectRulesCaret.trigger('click')
      expect(projectRulesCaret.attributes('aria-expanded')).toBe('false')
      expect(shell.findAll('.grid-body .matrix-row.row-hidden')).toHaveLength(0)
      // The search bypass beside the gate: with the toggle on, the
      // hidden row inside the COLLAPSED section still matches the
      // search (UI-004's bypass is the search's alone — D-321
      // reading 1), and clearing hands the visibility back to the
      // collapse walk.
      await shell.get('input#search').setValue('explicit')
      const searched = shell.findAll('.grid-body [role="row"]').map((row) => row.text())
      expect(searched).toHaveLength(2) // the heading + the hidden row
      expect(searched.join(' ')).toContain('Prefer explicit types 11')
      await shell.get('input#search').setValue('')
      expect(shell.findAll('.grid-body .matrix-row.row-hidden')).toHaveLength(0)

      // THE AC'S ORACLE ITSELF: not ONE watched method fired BEYOND
      // the mount's own startup probe — the toggle rides zero commands.
      for (const { name, spy } of watched) {
        expect(spy.mock.calls.length, `${name}: the toggle drove a call`).toBe(baseline.get(name))
      }
    } finally {
      vi.restoreAllMocks()
    }
  })
})

// The §10 recovery mode (T-219): the corrupt startup replaces the
// shell. The entry is the startup probe — the projects store's load()
// read — whose refusal carrying the recorded no-database diagnostic
// (E_DB_LOCKED + details.os_kind "NoDatabase", managed_db's D-049
// fallback in src-tauri/src/commands.rs) is the mode's verdict: a
// live corrupt session has no managed database (D-049), and since
// T-440 the two TYPED init refusals (too-new, rolled-back migration)
// also continue database-less — they answer their own parked
// envelopes over the same funnel (D-397), never this diagnostic, so
// the envelope still names the corrupt mode alone.
// The refusals are synthesized at the facade seam (the root-banner
// stub posture: no module mocks; each original is captured before the
// assignment and restored in finally; this file's tests run
// sequentially).
describe('App — the §10 recovery mode replaces the shell (T-219)', () => {
  /** The real backend's recovery-mode envelope (app_support.rs:87-119). */
  const noDatabaseEnvelope = {
    code: 'E_DB_LOCKED',
    message_key: 'errors.db_locked',
    params: {},
    details: {
      os_kind: 'NoDatabase',
      os_message: 'no database is running (recovery mode?)',
    },
  }

  it('renders the recovery screen instead of the shell on the NoDatabase probe', async () => {
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw noDatabaseEnvelope
    }
    try {
      const shell = await mountApp()
      // The recovery screen mounts; the shell's three regions (and
      // the flows' region) do not — the screen REPLACES the shell.
      expect(shell.find('.recovery').exists()).toBe(true)
      expect(shell.find('header.toolbar').exists()).toBe(false)
      expect(shell.find('main.matrix-wrap').exists()).toBe(false)
      expect(shell.find('footer.syncbar').exists()).toBe(false)
      // The screen's path fact rides the same app_info read (the mock
      // arm's canned data_dir).
      expect(shell.find('.recovery-path code').text()).toBe('/home/dev/.local/share/eunomiasync')
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('a probe refusal without the NoDatabase diagnostic keeps the shell', async () => {
    // A plain busy-lock envelope: the code alone is NOT the mode — the
    // diagnostic tag decides (the facade's predicate).
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw { code: 'E_DB_LOCKED', message_key: 'errors.db_locked', params: {}, details: null }
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(false)
      expect(shell.find('header.toolbar').exists()).toBe(true)
      expect(shell.find('main.matrix-wrap').exists()).toBe(true)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('a probe rejection that is not an envelope keeps the shell', async () => {
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw new Error('wiring bug')
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(false)
      expect(shell.find('header.toolbar').exists()).toBe(true)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('recovered re-probes: a healthy probe brings the shell back', async () => {
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw noDatabaseEnvelope
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(true)
      // The confirmed command resolved (the screen emits); the shell
      // re-probes. From here the real mock answers — a healthy probe.
      ipc.commands.projectsList = real
      shell.getComponent(RecoveryScreen).vm.$emit('recovered')
      await flushPromises()
      expect(shell.find('.recovery').exists()).toBe(false)
      expect(shell.find('header.toolbar').exists()).toBe(true)
      expect(shell.find('main.matrix-wrap').exists()).toBe(true)
      // The re-probe's store read repopulated the columns (the store
      // feed since T-511): the toolbar's filter options are back —
      // "All projects" plus the served world's two active columns.
      expect(shell.findAll('select.filter option').length).toBe(3)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('recovered with a still-refusing probe keeps the recovery screen', async () => {
    // The reading's other arm (D-330 reading 6, the round-1 P3-1 fix):
    // the probe's fresh verdict outranks a resolved command — a
    // resolved restore whose probe still answers NoDatabase is a wire
    // lie, and the screen must NOT flip on the promise alone.
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw noDatabaseEnvelope
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(true)
      shell.getComponent(RecoveryScreen).vm.$emit('recovered')
      await flushPromises()
      expect(shell.find('.recovery').exists()).toBe(true)
      expect(shell.find('header.toolbar').exists()).toBe(false)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('renders the root warning on the recovery screen too (NFR-023)', async () => {
    // The round-1 P2-1 fix: the mode screen itself creates files (the
    // pre-recovery preserve, the fresh database) — the launch's root
    // fact is not one template branch's. The true arm through the
    // facade seam (the root-banner posture: a runtime stub of the
    // commands object).
    const realInfo = ipc.commands.appInfo
    const realList = ipc.commands.projectsList
    ipc.commands.appInfo = async () => {
      return { ...(await realInfo()), running_as_root: true }
    }
    ipc.commands.projectsList = async () => {
      throw noDatabaseEnvelope
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(true)
      const banner = shell.find('.root-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toMatch(/owned by root/)
      // The banner is the recovery screen's standing first row: the
      // screen section follows it.
      const after = banner.element.nextElementSibling
      expect(after?.classList.contains('recovery')).toBe(true)
    } finally {
      ipc.commands.appInfo = realInfo
      ipc.commands.projectsList = realList
    }
  })

  it('the §11.3 shortcuts stay dead on the recovery screen (round-1 P2-2)', async () => {
    // The layer is installed for App's lifetime; on the mode screen a
    // combo must neither start a flow (the folder picker would open
    // from a mode with no projects) nor set a window state that would
    // pop the moment the shell returns.
    const real = ipc.commands.projectsList
    const realPick = ipc.commands.dialogPickFolder
    let pickCalls = 0
    ipc.commands.projectsList = async () => {
      throw noDatabaseEnvelope
    }
    ipc.commands.dialogPickFolder = vi.fn(async () => {
      pickCalls += 1
      return null
    })
    try {
      // The stale wrappers from this file's earlier pins carry live
      // shortcut layers that would answer the fired combos against
      // this pin's stub — kill them first (the T-220 battery's
      // finding); the mount-app doc explains the leak.
      unmountAllAppShells()
      const shell = await mountApp()
      expect(shell.find('.recovery').exists()).toBe(true)
      // The staged world must be genuinely clean: no broadcast-open
      // modal in any registry (the T-214 F1 poison class) — the
      // assertion makes the staging load-bearing.
      expect(useAnyDialogOpen().value, 'the staged gate must be clean').toBe(false)
      // The gated rows: Add project (Ctrl/Cmd+Shift+N — the layer's
      // own normalization is tested there; the raw event here), New
      // instruction (Ctrl/Cmd+N) and Settings (Ctrl/Cmd+,).
      const fire = (key: string): void => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            shiftKey: key === 'N',
            bubbles: true,
          }),
        )
      }
      fire('N')
      fire('n')
      fire(',')
      await flushPromises()
      expect(pickCalls).toBe(0)
      expect(shell.findComponent(RecoveryScreen).emitted('recovered')).toBeUndefined()
      // The ungated rows' windows live inside the replaced branch — no
      // window is open on the mode screen either way.
      expect(shell.find('dialog[open]').exists()).toBe(false)
    } finally {
      ipc.commands.projectsList = real
      ipc.commands.dialogPickFolder = realPick
    }
  })
})

// The other §10 startup refusals (T-220): the too-new gate (E_DB_TOO_NEW)
// and the migration failure (E_UPDATE_FAILED carrying the deliberate
// errors.update_migration_failed key) are the D-332 message screens —
// they REPLACE the shell like the recovery screen does (both worlds
// leave no usable managed database), and the screens render the
// verdict's envelope through the landed message_key machinery. The
// refusals are synthesized at the facade seam (the T-219 posture: no
// module mocks, each original restored in finally). The fixtures are
// the producers' own wire forms (db.rs DbInitError::app_error), the
// oracles the catalog's §10 sentences and the wire values.
describe('App — the other §10 startup refusals (T-220)', () => {
  /** The too-new gate's typed envelope (db.rs TooNew → app_error). */
  const tooNewEnvelope = {
    code: 'E_DB_TOO_NEW',
    message_key: 'errors.db_too_new',
    params: {
      path: '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3',
      database_schema_version: '7',
      app_schema_version: '6',
    },
    details: null,
  }

  /** The migration failure's typed envelope (db.rs Migration → app_error). */
  const migrationEnvelope = {
    code: 'E_UPDATE_FAILED',
    message_key: 'errors.update_migration_failed',
    params: {
      path: '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3',
      backup_path:
        '/home/dev/.local/share/eunomiasync/db-backups/pre-migration-v7-20261129T101500Z.sqlite3',
    },
    details: null,
  }

  it('renders the too-new message screen instead of the shell on the E_DB_TOO_NEW probe', async () => {
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw tooNewEnvelope
    }
    try {
      const shell = await mountApp()
      // The message screen mounts; the shell's three regions (and the
      // flows' region) do not — the screen REPLACES the shell.
      expect(shell.find('.startup-error').exists()).toBe(true)
      expect(shell.find('header.toolbar').exists()).toBe(false)
      expect(shell.find('main.matrix-wrap').exists()).toBe(false)
      expect(shell.find('footer.syncbar').exists()).toBe(false)
      // DB-004's sentence, both schema versions interpolated, and the
      // §10 action row's update-the-app advice (the E_DB_TOO_NEW
      // group's catalog line).
      const alert = shell.find('.app-error')
      // The parity name span (D-492): the catalog line itself — the
      // ⚠ icon is presentational, never part of the name.
      expect(alert.get('.title .visually-hidden').text()).toBe(
        'The database uses schema 7, but this app supports only 6',
      )
      const values = alert.findAll('.facts dd').map((dd) => dd.get('.visually-hidden').text())
      expect(values[values.length - 1]).toBe('Update the app to a newer version.')
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('renders the migration message screen with the pre-migration copy path on the UPD-004 probe', async () => {
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw migrationEnvelope
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.startup-error').exists()).toBe(true)
      expect(shell.find('header.toolbar').exists()).toBe(false)
      // UPD-004's sentence and the "pointing to the copy" fact: the
      // override action row interpolates backup_path verbatim.
      const alert = shell.find('.app-error')
      expect(alert.get('.title .visually-hidden').text()).toBe(
        'A database migration failed and was rolled back; the app did not change the database',
      )
      const values = alert.findAll('.facts dd').map((dd) => dd.get('.visually-hidden').text())
      expect(values[values.length - 1]).toBe(
        `Install the previous app version, or update to a fixed release. The pre-migration copy of the database is at ${migrationEnvelope.params.backup_path}.`,
      )
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('a plain E_UPDATE_FAILED refusal keeps the shell — the override key decides, not the code', async () => {
    // E_UPDATE_FAILED is the §10 registry's generic carrier: the About
    // window's failed check/install answers the same code with its own
    // key in a HEALTHY session. Only the deliberate
    // errors.update_migration_failed key is the startup verdict (the
    // facade predicate's diagnostic-decides posture).
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw {
        code: 'E_UPDATE_FAILED',
        message_key: 'errors.update_failed',
        params: {},
        details: null,
      }
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.startup-error').exists()).toBe(false)
      expect(shell.find('header.toolbar').exists()).toBe(true)
      expect(shell.find('main.matrix-wrap').exists()).toBe(true)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('the §11.3 shortcuts stay dead on the message screens', async () => {
    // The gate generalized (the T-219 round-1 P2-2 fix): on a message
    // screen a combo must neither start a flow (the folder picker
    // would open from a mode with no projects) nor set a window state
    // that would pop if the shell ever returned.
    const real = ipc.commands.projectsList
    const realPick = ipc.commands.dialogPickFolder
    let pickCalls = 0
    ipc.commands.projectsList = async () => {
      throw tooNewEnvelope
    }
    ipc.commands.dialogPickFolder = vi.fn(async () => {
      pickCalls += 1
      return null
    })
    try {
      // The stale wrappers from this file's earlier pins carry live
      // shortcut layers that would answer the fired combos against
      // this pin's stub — kill them first (the T-220 battery's
      // finding; the mount-app doc explains the leak). The staged
      // world must be genuinely clean: no broadcast-open modal in any
      // registry (the T-214 F1 poison class dies with its wrapper) —
      // the assertion makes the staging load-bearing.
      unmountAllAppShells()
      const shell = await mountApp()
      expect(shell.find('.startup-error').exists()).toBe(true)
      expect(useAnyDialogOpen().value, 'the staged gate must be clean').toBe(false)
      const fire = (key: string): void => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            shiftKey: key === 'N',
            bubbles: true,
          }),
        )
      }
      fire('N')
      fire('n')
      fire(',')
      await flushPromises()
      expect(pickCalls).toBe(0)
      expect(shell.find('dialog[open]').exists()).toBe(false)
    } finally {
      ipc.commands.projectsList = real
      ipc.commands.dialogPickFolder = realPick
    }
  })

  it('renders the root warning above the message screen too (NFR-023)', async () => {
    // The banner rides every branch (the T-219 round-1 P2-1 fix's
    // rationale): the migration-failed launch itself writes DB-004's
    // pre-migration copy — the root fact is this launch's, not one
    // branch's. One instance above the chain; the banner is the
    // standing first row on the message screens too.
    const realInfo = ipc.commands.appInfo
    const realList = ipc.commands.projectsList
    ipc.commands.appInfo = async () => {
      return { ...(await realInfo()), running_as_root: true }
    }
    ipc.commands.projectsList = async () => {
      throw tooNewEnvelope
    }
    try {
      const shell = await mountApp()
      expect(shell.find('.startup-error').exists()).toBe(true)
      const banner = shell.find('.root-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toMatch(/owned by root/)
      const after = banner.element.nextElementSibling
      expect(after?.classList.contains('startup-error')).toBe(true)
    } finally {
      ipc.commands.appInfo = realInfo
      ipc.commands.projectsList = realList
    }
  })
})

// The close-during-sync ask (T-205, §9.4's closing paragraph, D-369):
// the shell-local ConfirmDialog over the sync store's third seam. The
// store's production subscription over that seam landed with the
// shell's events wiring (T-455) — these specs drive the same mock bus
// accessor the shell subscribes to: the store watches the REAL mock
// bus accessor, the test emits what the
// backend's interception emits. Mid-file imports: the describe-local
// dependencies join their describe (the MatrixFrame pattern above).
import { mockEventBus, mockEvents } from './ipc/mock/events'
import { useSyncStore } from './stores/sync/store'

describe('App — the close-during-sync ask (T-205, D-369)', () => {
  const attached: VueWrapper[] = []
  /** The test's own store — the afterEach stops its seam (the mock
   * bus is a module singleton; a leaked listener would answer later
   * describes' emissions). */
  let syncStore: ReturnType<typeof useSyncStore> | undefined

  beforeEach(() => {
    // A tiny fixed world; the latch (`exitConfirmed`) is the
    // acceptance oracle and MUST start false per test — the confirm
    // test below sets it true through the mock command.
    resetMockState({
      seed: 205,
      projects: 3,
      instructions: 2,
      headings: 0,
      assignments: 2,
      archivedProjects: 1,
      variantsPerInstruction: 1,
      exclusions: 0,
    })
  })

  afterEach(() => {
    syncStore?.stopCloseConfirmationWatching()
    syncStore = undefined
    // The spies (syncConfirmExit/syncCancel) must not outlive the
    // describe: the mock commands object is a module singleton and the
    // file sets no restoreMocks config (round-2 P3-3 — the file's own
    // convention, App.spec's earlier batteries included).
    vi.restoreAllMocks()
    for (const shell of attached.splice(0)) shell.unmount()
    // The store spec's net verbatim (round-1 P3-4): the bus is a
    // module SINGLETON — a leaked listener must fail loudly here, not
    // silently fold a dead store's fact into a later describe's emit.
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  /** A shell whose sync store watches the mock bus accessor. The
   *  pre-mount subscribe exists only for the pre-mount fold pin (the
   *  ask lands before the shell mounts); everywhere else the shell's
   *  own wiring replaces this subscription at setup (the store's
   *  replace-first rule, T-455). */
  async function mountWithSeam(): Promise<VueWrapper> {
    const pinia = createPinia()
    setActivePinia(pinia)
    syncStore = useSyncStore()
    syncStore.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    return shell
  }

  it('the mock ask opens the shared renderer with the composed payload', async () => {
    // The run is LIVE in this world: the trigger is the backend's ask,
    // not the run state — a running sync alone opens nothing (the
    // premise is exercised, not just commented — round-1 P3-5).
    mockState().syncing = true
    const shell = await mountWithSeam()
    expect(shell.find('dialog.modal[open]').exists()).toBe(false)
    mockEvents.syncCloseConfirmation.emit(null)
    await flushPromises()
    expect(syncStore?.closeConfirmationPending).toBe(true)
    const ask = shell.get('dialog.modal[open]')
    expect(ask.get('h2').text()).toBe('Exit while the sync is running')
    expect(ask.get('.modal-text').text()).toContain('A sync is running')
    const confirm = ask.get('button[value="confirm"]')
    expect(confirm.text()).toBe('Finish the write and exit')
    // The primary tone (D-369 reading 4 — confirming is the safe
    // arm: the current write finishes before the exit).
    expect(confirm.classes()).toContain('btn-primary')
    expect(confirm.classes()).not.toContain('btn-danger')
    expect(ask.get('button[value="cancel"]').text()).toBe('Cancel')
  })

  it('an ask folded before the shell mounts opens at mount (the immediate watcher)', async () => {
    // The fact is the STORE's, the dialog is the SHELL's: the facade
    // wiring (the D-348 reading-5 order — subscribe before the first
    // load) or a remount can fold the ask BEFORE App's setup runs —
    // the watcher must open it without a false→true change to fire
    // (round-1 P2-2). Without `immediate` this mount-order window is
    // lost for good: no later event recovers it (true→true is no
    // change) while the backend keeps the close prevented.
    const pinia = createPinia()
    setActivePinia(pinia)
    syncStore = useSyncStore()
    syncStore.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(syncStore.closeConfirmationPending).toBe(true)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    await flushPromises()
    expect(shell.find('dialog.modal[open]').exists()).toBe(true)
    expect(shell.get('dialog.modal[open] h2').text()).toBe('Exit while the sync is running')
  })

  it('confirm answers through the store: sync_confirm_exit sent, the ask closes', async () => {
    const shell = await mountWithSeam()
    mockEvents.syncCloseConfirmation.emit(null)
    await flushPromises()
    expect(mockState().exitConfirmed).toBe(false)
    await shell.get('button[value="confirm"]').trigger('click')
    await flushPromises()
    // The acceptance oracle is the mock latch: the command answered,
    // so the backend owns the wait-and-exit (D-219 point 3 — the
    // closing itself is not the frontend's to pin).
    expect(mockState().exitConfirmed).toBe(true)
    expect(syncStore?.closeConfirmationPending).toBe(false)
    expect(shell.find('dialog.modal[open]').exists()).toBe(false)
  })

  it('cancel declines: nothing is sent and the run continues untouched', async () => {
    const shell = await mountWithSeam()
    mockEvents.syncCloseConfirmation.emit(null)
    await flushPromises()
    // Declining the ask is NOT cancelling the run (§9.4's ask is
    // about the exit) — `sync_cancel` stays untouched beside
    // `sync_confirm_exit` (round-1 P3-3; the mock's nothingToCancel
    // no-op would otherwise hide the confusion).
    const cancelSpy = vi.spyOn(ipc.commands, 'syncCancel')
    await shell.get('button[value="cancel"]').trigger('click')
    await flushPromises()
    expect(mockState().exitConfirmed).toBe(false)
    expect(syncStore?.closeConfirmationPending).toBe(false)
    expect(shell.find('dialog.modal[open]').exists()).toBe(false)
    expect(cancelSpy).not.toHaveBeenCalled()
  })

  it('Esc declines through the same arm (the BaseModal-owned close)', async () => {
    const shell = await mountWithSeam()
    mockEvents.syncCloseConfirmation.emit(null)
    await flushPromises()
    // The ConfirmDialog.spec pressKey idiom: a real keydown on the
    // focused element, bubbling to BaseModal's document-level
    // capture listener.
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(mockState().exitConfirmed).toBe(false)
    expect(syncStore?.closeConfirmationPending).toBe(false)
    expect(shell.find('dialog.modal[open]').exists()).toBe(false)
  })

  it('a rejected confirm leaves the ask standing: the dialog re-opens', async () => {
    const shell = await mountWithSeam()
    mockEvents.syncCloseConfirmation.emit(null)
    await flushPromises()
    const real = ipc.commands.syncConfirmExit
    ipc.commands.syncConfirmExit = async () => {
      throw new Error('wiring bug')
    }
    try {
      await shell.get('button[value="confirm"]').trigger('click')
      await flushPromises()
      // The ask stands: the fact never fell, so the dialog re-opens
      // answerable (D-369 reading 5 — retry or decline stay
      // available; no error surface is designed for the wiring-bug
      // class).
      expect(syncStore?.closeConfirmationPending).toBe(true)
      expect(shell.find('dialog.modal[open]').exists()).toBe(true)
    } finally {
      ipc.commands.syncConfirmExit = real
    }
  })
})

describe('the relink refusal restore offer (T-464, DB-015)', () => {
  const attached: VueWrapper[] = []

  beforeEach(() => {
    resetMockState(FIXTURE_PROFILE_S)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const shell of attached.splice(0)) shell.unmount()
  })

  /** The DB-015 refusal: the archived arm's id rides the params. */
  const relinkRefusal = (existingId: string) =>
    mockAppError('E_VALIDATION', 'errors.path_key_taken', {
      path: '/srv/taken',
      existing_project_id: existingId,
    })

  it('a refusal carrying the archived arm opens the offer over the standing region; the confirmed restore sends project_restore', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const projects = useProjectsStore()
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')
    await Promise.all([projects.load(), projects.loadArchived()])
    const archived = projects.archived[0]!
    expect(archived, 'the S fixture holds one archived row').toBeDefined()
    const restoreSpy = vi.spyOn(ipc.commands, 'projectRestore')

    // The name resolution reads the archived window AT the refusal
    // (the on-demand read, T-464's reading): a fresh archived call
    // fires after this point, before the dialog appears.
    listSpy.mockClear()

    projects.writeError = relinkRefusal(archived.id)
    await flushPromises()
    await flushPromises()

    expect(listSpy).toHaveBeenCalledWith(true)

    // The offer names the archived row; the region keeps the refusal
    // standing beneath the ask (the add-flow's posture) — `.get()`
    // throws when the region is gone, which is this pin's failure arm.
    const dialog = shell.findAll('dialog.modal[open]')
    expect(dialog).toHaveLength(1)
    expect(dialog[0]!.text()).toContain(archived.name)
    expect(shell.get('.add-flow-region').attributes('class')).toContain('add-flow-region')

    await dialog[0]!.find('button[value="restore"]').trigger('click')
    await flushPromises()
    expect(restoreSpy).toHaveBeenCalledTimes(1)
    expect(restoreSpy.mock.calls[0]).toEqual([archived.id])
    // The restore's own reload: the row leaves the archived window.
    expect(projects.archived.some((row) => row.id === archived.id)).toBe(false)
  })

  it('a refusal without the archived arm renders the plain alert and no offer', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const projects = useProjectsStore()
    await projects.loadArchived()

    projects.writeError = mockAppError('E_VALIDATION', 'errors.path_key_taken', {
      path: '/srv/taken',
    })
    await flushPromises()
    await flushPromises()

    expect(shell.findAll('dialog.modal[open]')).toHaveLength(0)
    // The no-arm refusal still renders the plain region alert (the
    // same `.get()` failure arm).
    expect(shell.get('.add-flow-region').attributes('class')).toContain('add-flow-region')
  })

  it('closing the offer without restore keeps the region error standing', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const projects = useProjectsStore()
    await Promise.all([projects.load(), projects.loadArchived()])
    const archived = projects.archived[0]!
    const restoreSpy = vi.spyOn(ipc.commands, 'projectRestore')

    projects.writeError = relinkRefusal(archived.id)
    await flushPromises()
    await flushPromises()
    const dialog = shell.findAll('dialog.modal[open]')
    expect(dialog).toHaveLength(1)

    await dialog[0]!.find('button[value="cancel"]').trigger('click')
    await flushPromises()
    expect(shell.findAll('dialog.modal[open]')).toHaveLength(0)
    expect(restoreSpy).not.toHaveBeenCalled()
    // The refusal keeps standing after the offer closes (the card's
    // gate — the same `.get()` failure arm).
    expect(shell.get('.add-flow-region').attributes('class')).toContain('add-flow-region')

    // The repeat-refusal gate (T-464): a SECOND armed envelope — the
    // same id — re-opens the same offer (the envelope replacement is
    // the watcher's trigger; a future dedupe would redden here).
    projects.writeError = relinkRefusal(archived.id)
    await flushPromises()
    await flushPromises()
    expect(shell.findAll('dialog.modal[open]')).toHaveLength(1)
  })
  it('a refused restore lands its envelope in the region (the matrix-side refusal surface)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const projects = useProjectsStore()
    await Promise.all([projects.load(), projects.loadArchived()])
    const archived = projects.archived[0]!
    // The confirm's send refuses (the real command replaced): the
    // refusal's own envelope is the region's fact — the failure branch
    // of the confirmed restore (T-464's restore-refusal surface).
    vi.spyOn(ipc.commands, 'projectRestore').mockImplementation(() =>
      Promise.reject(mockAppError('E_DB_LOCKED', 'errors.db_locked', { op: 'project_restore' })),
    )

    projects.writeError = relinkRefusal(archived.id)
    await flushPromises()
    await flushPromises()
    const dialog = shell.findAll('dialog.modal[open]')
    expect(dialog).toHaveLength(1)

    await dialog[0]!.find('button[value="restore"]').trigger('click')
    await flushPromises()
    // The region shows the restore's OWN refusal now (the relink
    // envelope replaced by the restore's).
    expect(shell.get('.add-flow-region').text()).toContain('E_DB_LOCKED')
    // The row stays archived (nothing moved).
    expect(projects.archived.some((row) => row.id === archived.id)).toBe(true)
  })
})

describe('the events wiring (T-455: the facade reaches the stores)', () => {
  const attached: VueWrapper[] = []

  beforeEach(() => {
    resetMockState(FIXTURE_PROFILE_S)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const shell of attached.splice(0)) shell.unmount()
    // The wiring's listeners release at the unmount (the shells' own
    // hygiene) — the module-singleton bus leaves nothing behind.
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('a sync://progress tick folds into the sync store through the shell’s wiring', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    expect(sync.progress).toBeNull()

    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 3 })
    await flushPromises()
    expect(sync.progress).toEqual({ phase: 'write', done: 1, total: 3 })
  })

  it('the same tick lights the columns’ in-run marking through the shell’s wiring — no re-read fires (T-552, D-488)', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const pinia = createPinia()
    setActivePinia(pinia)
    // The §5.7 staging (the tests own the verdict set — the T-199
    // idiom): set S's fixture marks its active rows external/deleted
    // by design, and those hard states outrank the run marking — the
    // pin needs the soft world every resting matrix shows.
    for (const row of mockState().projects) {
      if (row.state === 'active') {
        row.externalChanged = false
        row.fileDeleted = false
        row.unwatchedReason = null
      }
    }
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    const projects = useProjectsStore()
    await Promise.all([sync.load(), projects.load()])
    // The before-slice: no column carries the marking at rest.
    expect(shell.find('.proj-sub.st-run').exists()).toBe(false)
    // The read freeze across the emissions: the marking must move on
    // the EVENT fold alone (the S7 letter — the icon changes on the
    // phase emission without a re-read).
    const statusSpy = vi.spyOn(ipc.commands, 'syncStatus')
    const lastResultSpy = vi.spyOn(ipc.commands, 'syncLastResult')
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')
    const named = projects.columns[0]
    if (named === undefined) throw new Error('the fixture holds no active column')

    mockEvents.syncProgress.emit({ phase: 'preflight', done: 0, total: 2 })
    await flushPromises()
    const marks = shell.findAll('.proj-sub.st-run')
    // Every active column is IN the run (OUT-011 covers all of them);
    // each marking names its own project for the tree (the D-475
    // lesson — the bridge names no plain text).
    expect(marks.length).toBe(projects.columns.length)
    expect(marks[0]?.attributes('aria-label')).toBe(`${named.name} — sync in progress`)
    expect(marks[0]?.attributes('role')).toBe('img')
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()

    // The second emission: the markings stand and the fold advanced —
    // a one-shot listener reddens exactly here (the phase moved).
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    await flushPromises()
    expect(shell.findAll('.proj-sub.st-run').length).toBe(projects.columns.length)
    expect(sync.progress?.phase).toBe('write')
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('the projects store folds the availability and file-changed diffs live', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const projects = useProjectsStore()
    await projects.load()
    // The file-changed arm's target must be a row whose served flag is
    // FALSE (set S's fixture index 0 is the already-external row — a
    // true-over-true emission would be vacuous, round-1 P2-1): the
    // first row whose flag is clear, with the pre-state asserted.
    const target = projects.columns.find((column) => !column.externalChanged)!
    expect(target.externalChanged).toBe(false)

    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    await flushPromises()
    expect(projects.byId.get(target.id)?.status).toBe('unavailable')

    mockEvents.stateFileChanged.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    await flushPromises()
    expect(projects.byId.get(target.id)?.externalChanged).toBe(true)
  })

  it('the subscription predates the first load — a diff emitted while the startup read is parked still folds (the order, D-348 reading 5)', async () => {
    resetMockState(FIXTURE_PROFILE_S)
    const pinia = createPinia()
    setActivePinia(pinia)
    const realList = ipc.commands.projectsList
    let release: (() => void) | undefined
    ipc.commands.projectsList = ((archived: boolean) => {
      if (archived) return realList(archived)
      return new Promise((resolve) => {
        release = () => resolve(realList(archived))
      })
    }) as typeof ipc.commands.projectsList
    try {
      const shell = await mountApp({ attach: true, pinia })
      attached.push(shell)
      const projects = useProjectsStore()
      // The startup read is PARKED (the mount's probe): the wiring is
      // already live — the setup ran before this load. The diff emits
      // into the pre-load window.
      const target = mockState().projects.find((candidate) => candidate.state === 'active')!
      mockEvents.stateProjectAvailability.emit({
        changes: [{ project_id: target.id, available: false, unavailable_reason: 'parked' }],
      })
      await flushPromises()
      release?.()
      await flushPromises()
      expect(projects.byId.get(target.id)?.status).toBe('unavailable')
    } finally {
      ipc.commands.projectsList = realList
    }
  })

  it('a state://dirty tick folds into the store and the pill through the shell’s wiring — no re-read fires (T-533, D-470)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    // The read-backed world stages ONE dirty verdict (the T-199
    // staging idiom — set S's own rows are all clean): the set the
    // read derives holds this id, and the emission below names a
    // DIFFERENT one. That makes the pin D-470's discriminator: the
    // ruled delta fold keeps the UNNAMED id standing, while the
    // rejected wholesale replacement (the set := the changes list)
    // would drop it and redden here (round-1 P3-1).
    const staged = mockState().projects.find((row) => row.state === 'active')!
    staged.dirty = true
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    const projects = useProjectsStore()
    await Promise.all([sync.load(), projects.load()])
    // The emission's target: a clean active column other than the
    // staged one.
    const target = projects.columns.find((column) => !column.dirty && column.id !== staged.id)
    if (target === undefined) throw new Error('the fixture holds no second clean column')
    // The before-slice: the staged id stands alone, the pill at its
    // count.
    expect(sync.dirtyRows.some((row) => row.id === staged.id)).toBe(true)
    expect(sync.dirtyRows.some((row) => row.id === target.id)).toBe(false)
    expect(sync.dirtyCount).toBe(1)
    expect(shell.get('.sync-counter .badge').text()).toBe('1')
    // The read freeze across the emission: the fold must run WITHOUT
    // a re-read (the S9 "between reads" letter — the pin's point).
    const statusSpy = vi.spyOn(ipc.commands, 'syncStatus')
    const lastResultSpy = vi.spyOn(ipc.commands, 'syncLastResult')
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: true }] })
    await flushPromises()
    // The after-slice: the named id admitted — and the UNNAMED staged
    // id still stands (the delta accumulator; a wholesale replacement
    // leaves only the named one, count 1 ≠ 2). The pill's badge
    // followed. No read command ran.
    expect(sync.dirtyRows.some((row) => row.id === target.id)).toBe(true)
    expect(sync.dirtyRows.some((row) => row.id === staged.id)).toBe(true)
    expect(sync.dirtyCount).toBe(2)
    expect(shell.get('.sync-counter .badge').text()).toBe('2')
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('the dirty listener lives the whole subscription window — a second emission still folds (rule 7, T-533)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    const projects = useProjectsStore()
    await Promise.all([sync.load(), projects.load()])
    const target = projects.columns.find((column) => !column.dirty)
    if (target === undefined) throw new Error('the fixture holds no clean active column')
    expect(sync.dirtyRows.some((row) => row.id === target.id)).toBe(false)
    // The FIRST emission admits the id; the SECOND removes it — two
    // deliveries through the same listener. A subscription that dies
    // with its first delivery (the M2 shape, rule 7's take-and-drop)
    // leaves the stale row standing and reddens here.
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: true }] })
    await flushPromises()
    expect(sync.dirtyRows.some((row) => row.id === target.id)).toBe(true)
    expect(sync.dirtyCount).toBe(1)
    expect(shell.get('.sync-counter .badge').text()).toBe('1')
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: false }] })
    await flushPromises()
    expect(sync.dirtyRows.some((row) => row.id === target.id)).toBe(false)
    expect(sync.dirtyCount).toBe(0)
    expect(shell.get('.sync-counter .badge').text()).toBe('0')
  })

  /** The served column's header cell in the mounted shell, by name. */
  const columnHeader = (shell: Awaited<ReturnType<typeof mountApp>>, name: string) => {
    const header = shell
      .findAll('.grid-head [role="columnheader"]')
      .find((node) => node.text().includes(name))
    if (header === undefined) throw new Error(`the shell renders no column named "${name}"`)
    return header
  }

  it("a state://dirty emission flips the served column's dot through the same wiring — the unnamed staged dot stands, no re-read fires (T-542, D-478)", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    // The read-backed world stages ONE dirty verdict (D-470's staging
    // idiom) — and stages the dot arm's world: the pristine S world's
    // two active rows are the §5.7 picks (deleted/external), whose
    // markings outrank dirty, so the tests clean both rows' verdicts —
    // the staged row renders the dirty marking, the target renders ok.
    // The emission below names a DIFFERENT column than the staged one;
    // the unnamed id's dot standing after the emission is the delta
    // ruling's discriminator carried to the DOT: a wholesale
    // replacement of the set leaves only the named column dotted and
    // reddens here (the D-478 M3).
    const rows = mockState().projects.filter((row) => row.state === 'active')
    const staged = rows[0]!
    const targetRow = rows[1]!
    if (staged === undefined || targetRow === undefined) {
      throw new Error('the fixture holds fewer than two active columns')
    }
    for (const row of [staged, targetRow]) {
      row.available = true
      row.unavailableReason = null
      row.externalChanged = false
      row.fileDeleted = false
    }
    staged.dirty = true
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    const projects = useProjectsStore()
    await Promise.all([sync.load(), projects.load()])
    const stagedHeader = columnHeader(shell, staged.name)
    const target = projects.byId.get(targetRow.id)
    if (target === undefined || target.status !== 'ok') {
      throw new Error('the staged world holds no ok column')
    }
    const targetHeader = columnHeader(shell, target.name)
    // The before-slice: the staged column shows the dot, the named one
    // does not, the pill at its count — one cache behind both.
    expect(stagedHeader.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(targetHeader.find('.proj-sub.st-dirty .dot').exists()).toBe(false)
    expect(shell.get('.sync-counter .badge').text()).toBe('1')
    // The read freeze across the emission: the dot must move WITHOUT a
    // re-read (the S9 "between reads" letter — the pin's point).
    const statusSpy = vi.spyOn(ipc.commands, 'syncStatus')
    const lastResultSpy = vi.spyOn(ipc.commands, 'syncLastResult')
    const listSpy = vi.spyOn(ipc.commands, 'projectsList')
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: true }] })
    await flushPromises()
    // The after-slice: the named column dotted, the unnamed staged dot
    // STILL standing (the delta accumulator), the pill at 2 — the pill
    // and the dots read one cache. No read command ran.
    expect(targetHeader.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(stagedHeader.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(shell.get('.sync-counter .badge').text()).toBe('2')
    expect(statusSpy).not.toHaveBeenCalled()
    expect(lastResultSpy).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('the dot lives the whole subscription window — the second emission clears it live (T-542, D-478)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    // The dot arm's world, staged (the pristine S world's active rows
    // are the §5.7 picks — their markings outrank dirty): one active
    // row cleaned to ok.
    const row = mockState().projects.find((candidate) => candidate.state === 'active')!
    row.available = true
    row.unavailableReason = null
    row.externalChanged = false
    row.fileDeleted = false
    row.dirty = false
    const shell = await mountApp({ attach: true, pinia })
    attached.push(shell)
    const sync = useSyncStore()
    const projects = useProjectsStore()
    await Promise.all([sync.load(), projects.load()])
    const target = projects.byId.get(row.id)
    if (target === undefined || target.status !== 'ok') {
      throw new Error('the staged world holds no ok column')
    }
    const header = columnHeader(shell, target.name)
    expect(header.find('.proj-sub.st-dirty .dot').exists()).toBe(false)
    // The FIRST emission lights the dot; the SECOND clears it — two
    // deliveries through the same listener (rule 7's whole window).
    // A subscription that dies with its first delivery (the M2 shape)
    // leaves the stale dot standing and reddens here; the badge — the
    // same cache's count — follows both ways.
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: true }] })
    await flushPromises()
    expect(header.find('.proj-sub.st-dirty .dot').exists()).toBe(true)
    expect(shell.get('.sync-counter .badge').text()).toBe('1')
    mockEvents.stateDirty.emit({ changes: [{ project_id: target.id, dirty: false }] })
    await flushPromises()
    expect(header.find('.proj-sub.st-dirty .dot').exists()).toBe(false)
    expect(shell.get('.sync-counter .badge').text()).toBe('0')
  })
})

// The scan window's live progress (T-417, D-373): the shell wires the
// facade's scanProgress accessor into the flow, whose run-scoped
// subscription folds every tick — the counters and the current path
// move LIVE while the walk is in flight, not only on the answer's
// terminal values (S2's manual liveness step, the component half).
// The walk is held at the facade seam (the useScanFlow.spec idiom:
// no module mocks, the captured original restored in finally); the
// tick rides the mock bus, which in this mock runtime IS what
// `ipc.events` serves. The post-answer silence pins the run-scoped
// lifetime from the shell: a subscription wired outside the flow
// (mount-scoped) would keep folding.
import type { ScanRunOutcomeWire } from './ipc/contract'

describe("App — the scan window's live progress (the events facade, T-417)", () => {
  const attached: VueWrapper[] = []

  afterEach(() => {
    for (const shell of attached.splice(0)) shell.unmount()
  })

  it('the counters move on a scan://progress tick mid-walk, and the subscription dies with the answer', async () => {
    const realPick = ipc.commands.dialogPickFolder
    const realStart = ipc.commands.scanStart
    let release!: (answer: ScanRunOutcomeWire) => void
    const held = new Promise<ScanRunOutcomeWire>((resolve) => {
      release = resolve
    })
    ipc.commands.dialogPickFolder = () => Promise.resolve('/home/dev/repos/tick-pin')
    ipc.commands.scanStart = () => held
    try {
      const shell = await mountApp({ attach: true })
      attached.push(shell)
      shell.getComponent(MatrixFrame).vm.$emit('scan-folder')
      await flushPromises()
      const dialog = shell
        .findAll('dialog.modal')
        .find((node) => node.find('h2').text().startsWith('Scan — '))
      expect(dialog, 'the scan window must be open').toBeDefined()
      // Held walk, phase 1: one tick through the seam folds live.
      expect(dialog!.find('.scan-progress').attributes('hidden')).toBeUndefined()
      mockEvents.scanProgress.emit({
        checked: 7,
        found: 1,
        current_path: '/home/dev/repos/tick-pin/walking',
      })
      await flushPromises()
      // Both counters exact (round-1 P3-10: a substring '7' would
      // pass for 17/70) — checked then found, the render order.
      expect(dialog!.findAll('.scan-counters strong').map((b) => b.text())).toEqual(['7', '1'])
      expect(dialog!.get('.scan-path').text()).toBe('/home/dev/repos/tick-pin/walking')
      // The answer lands: the terminal counters replace the tick's.
      release({
        outcome: 'completed',
        checked: 9,
        found: 2,
        repositories: [
          {
            path: '/home/dev/repos/tick-pin/one',
            path_key: '/home/dev/repos/tick-pin/one',
            class: 'new',
          },
        ],
        skipped: [],
      })
      await flushPromises()
      await flushPromises()
      expect(dialog!.get('.scan-results').attributes('hidden')).toBeUndefined()
      expect(dialog!.findAll('.scan-counters strong').map((b) => b.text())).toEqual(['9', '2'])
      // The subscription died with the run (D-295 reading 2, through
      // the facade wiring): a post-answer tick moves nothing.
      mockEvents.scanProgress.emit({ checked: 99, found: 9, current_path: '/after' })
      await flushPromises()
      expect(dialog!.findAll('.scan-counters strong').map((b) => b.text())).toEqual(['9', '2'])
      expect(dialog!.get('.scan-path').text()).not.toBe('/after')
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.scanStart = realStart
    }
  })
})
