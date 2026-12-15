// The Activity window's behavior pins (T-213, LOG-001…006, §7.7 UI
// row, D-302): the acceptance's facts — each filter dimension
// actually filters (the mock's own arms are the oracle), the date
// presets bound the query, the result chips render, the filters
// survive reopening, the limits hint names LOG-006's numbers — plus
// the window's other readings: newest-first over scrambled input
// (the wire's own ordering), user-only rows, the path under the
// project (and its absence on mapper-labeled exclusion rows), the
// failure-code chip, the LOG-001 bulk count, the honest truncation
// notice, the loading claim, the §7.10 envelope in the error region,
// the generation gate (a superseded answer installs nothing), and the
// T-427 Load-more pager: the next page appends in the wire's order at
// the served-count offset under the same gate, the notice's
// shown-of-total update is the announcement, and a refused page keeps
// the envelope posture with the retry standing (D-376).
//
// The world is the REAL mock backend: `resetMockState` in
// beforeEach, then the journal rows are REPLACED with hand-built
// wire rows whose timestamps sit at exact offsets from the pinned
// clock (fake `Date` only — the pinned "now" the date arms read).
// Every wait in the file is event-based (D-577): the settle-drain
// pumps `flushPromises()`'s check-phase queue yield against a
// settled-state predicate. The yield resolves through Node's
// `setImmediate` — the probe-verified scheduler of @vue/test-utils
// 2.6.0 in this worker (its non-Node `setTimeout` fallback would be
// a wall-clock wait and does not exist here) — so the drain's round
// count is the chain's depth, never the host's speed, and the
// closing invariant pin of this file reddens on any timer shape
// reintroduced. The zone is pinned to America/Los_Angeles for the
// file (round-2 P3-F2: `process.env.TZ` at runtime — verified —
// so the local-day boundaries and the DST transition-day pin are
// deterministic on every host, not just DST-observing ones). The
// boundary instants are computed by the test with an independent
// spelling of the reading (the local-date constructor — the same
// calendar-exact spelling the window uses since round-1 P3-6, so
// the two agree to the millisecond on every host). The queries the
// window sends are recorded on a spy that keeps the original
// implementation (the D-272 discipline: the original is captured
// BEFORE the spy; one-shot replacements fall back to it).
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig
// change outside this task's file scope). At runtime vitest runs in
// Node, so the import resolves — once node types are added this
// directive becomes unused and typecheck FAILS until it is deleted
// (the cue to remove it). The import serves the closing
// event-based-waits invariant pin, which reads this file's own
// source.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import ActivityDialog from './ActivityDialog.vue'
import type { ActivityDialogResult } from './ActivityDialog.vue'
import AppToolbar from '../shell/AppToolbar.vue'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import type { ActivityEntryWire, ActivityPageWire } from '../../ipc/contract'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { BASE_TS_MS } from '../../ipc/fixtures/generator'
import { useActivityFilters } from './useActivityWindow'
import { useLibraryStore } from '../../stores/library/store'

// The file's timeout ceiling (the D-577 residual; the owner ruling
// (a) 2026-12-13, superseding D-421's decline for this file): the
// suite's 500-row render installs (each pager test's two — mount +
// append — plus the truncation pin's single one and the T-711 and
// T-743 drift-oracle installs, D-636/D-661) inflate ×3–4.5 under
// parallel cargo load — the D-577 load runs measured a 5.7 s worst —
// against vitest's 5 s default. 20 s is 5.7 s × ~3.5 headroom: a
// ceiling for the measured load band, not a license to be slow
// (T-711/D-636 took the per-cell catalog-lookup fix and added the
// lookup/Intl drift oracle the D-577 addendum required; T-743/D-661
// added the DOM node-count pin).
// The placement is file-level: vi.setConfig has no describe scope in
// vitest 4.1.12 (it does Object.assign onto the one shared worker
// config from the call's registration-order position; the runner
// stamps `options.timeout ?? config.testTimeout` when a test
// registers — probed, plus read in the installed sources), and the
// describe-scoped alternative — the suite-option describe(name,
// { timeout }, fn) — would cover only its own describe, while this
// file's truncation pin and two drift-oracle installs sit outside the
// pager describe. So the call sits
// before every describe and honestly covers the whole file. A
// ceiling, not an oracle (the App.spec.ts precedent): no assertion is
// touched.
vi.setConfig({ testTimeout: 20000 })

/** A small pinned world: 4 active projects and 1 archived (the
 * name-table arm needs an archived row; the filter options must not
 * offer it). */
const PROFILE: FixtureProfile = {
  seed: 7,
  projects: 4,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The pinned query moment: 2026-11-20 12:00 UTC — inside the
 * fixture era, so the world's dates and the clock agree. */
const NOW_MS = Date.UTC(2026, 10, 20, 12, 0, 0)

const DAY_MS = 24 * 60 * 60 * 1000

/** An ISO DB-002 stamp `ms` after the epoch instant. */
const at = (ms: number): string => new Date(ms).toISOString()

/** The pinned now, as a Date the test's own boundary math reads.
 * Reads the PINNED clock (the fake Date): beforeEach sets it to
 * NOW_MS, and the DST pin below moves it to the transition day. */
const now = (): Date => new Date()

/** The local calendar day's start, spelled independently of the
 * window's internals (the local-date constructor — the calendar-
 * exact spelling, agreeing with the window to the millisecond on
 * DST-transition days too). */
const localMidnight = (): Date => {
  const current = now()
  return new Date(current.getFullYear(), current.getMonth(), current.getDate())
}

/** A hand-built wire row; the defaults name a user-visibility ok row
 * one minute before the pinned now. */
function row(
  id: number,
  ts: string,
  overrides: Partial<ActivityEntryWire> = {},
): ActivityEntryWire {
  return {
    id,
    ts,
    level: 'info',
    visibility: 'user',
    action: 'sync.project_result',
    entity_type: null,
    entity_id: null,
    project_id: null,
    sync_run_id: null,
    result: 'ok',
    details: null,
    ...overrides,
  }
}

/** Builds the deterministic journal: scrambled insert order (the
 * rendered order is the wire's sort, not the array's), boundary
 * instants around the pinned clock, and one row per display arm. */
function seedJournal(firstActive: string[], archived: string): ActivityEntryWire[] {
  const midnight = localMidnight().getTime()
  const midnightIso = at(midnight)
  const week = NOW_MS - 7 * DAY_MS
  // firstActive[0..2] are distinct active project ids; archived the
  // archived row's id (read by the caller from the fresh world).
  return [
    // Newest first by ts, but INSERTED scrambled (the sort is the
    // mock's documented contract, not this array's order).
    row(20, at(NOW_MS - 30 * DAY_MS), {
      action: 'exclusion.removed',
      entity_type: 'exclusion',
      entity_id: 'row-1',
      details: JSON.stringify({ path: '/old-prototype' }),
    }),
    row(10, at(NOW_MS - 60 * 1000), {
      project_id: firstActive[0]!,
      details: JSON.stringify({ path: '/repos/alpha/AGENTS.md' }),
    }),
    row(19, at(week - 60 * 60 * 1000), { action: 'variant.created' }),
    row(24, at(NOW_MS - 4 * 60 * 1000), {
      action: 'sync.run_started',
      visibility: 'diagnostic',
    }),
    row(22, at(NOW_MS - 150 * 1000), { action: 'heading.created' }),
    row(12, at(NOW_MS - 3 * 60 * 1000), {
      action: 'assignment.changed',
      entity_type: 'assignment',
      entity_id: 'a-1',
      details: JSON.stringify({ changed: 12 }),
    }),
    row(16, midnightIso, { action: 'project.added', project_id: firstActive[1]! }),
    row(25, at(NOW_MS - 5 * 60 * 1000), {
      project_id: archived,
      details: JSON.stringify({ path: '/archived/target.md' }),
    }),
    row(13, at(NOW_MS - 4 * 60 * 1000), {
      action: 'settings.changed',
      entity_type: 'setting',
      entity_id: 'sync.skip_identical',
    }),
    row(18, at(week + 1000), { action: 'instruction.created' }),
    row(11, at(NOW_MS - 2 * 60 * 1000), {
      action: 'backup.created',
      project_id: firstActive[0]!,
      details: JSON.stringify({ path: '/repos/alpha/backups/x.bak' }),
    }),
    row(17, at(midnight - 1), { action: 'project.archived', project_id: firstActive[2]! }),
    row(23, at(NOW_MS - 150 * 1000), { action: 'heading.deleted' }),
    row(14, at(NOW_MS - 5 * 60 * 1000), {
      project_id: firstActive[1]!,
      result: 'error',
      level: 'error',
      details: JSON.stringify({
        code: 'E_FILE_LOCKED',
        path: '/repos/beta/AGENTS.md',
        os_code: 11,
      }),
    }),
    row(15, at(NOW_MS - 6 * 60 * 1000), { action: 'sync.run_cancelled', result: 'skipped' }),
  ]
}

const mounted: VueWrapper[] = []

let pinia: ReturnType<typeof createPinia>

/** The dialog state object type the window's prop carries. */
type WindowDialog = Dialog<void, ActivityDialogResult>

/** Mounts the window attached (the native-dialog rule) with the
 * same Pinia instance the test reads through. */
function mountWindow(): { wrapper: VueWrapper; dialog: WindowDialog } {
  const dialog = useDialog<void, ActivityDialogResult>()
  dialog.show(undefined)
  const wrapper = mount(ActivityDialog, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

/** Drains the queue until the predicate holds (the house settle
 * idiom): a settled answer IS the fetch's install. Every round is a
 * queue yield — `flushPromises`' check-phase hop (Node
 * `setImmediate`), which drains all pending microtasks — never a
 * wall-clock timer: the loop's bound is the safety bound (its
 * exhaustion is a real red, a broken chain), and the round count is
 * the chain's depth, not the host's speed (D-577). */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
  }
  throw new Error('the window did not settle within the drain bound')
}

/** The window's four filter selects, in template order: date,
 * project, type, result. */
function filterSelects(wrapper: VueWrapper): ReturnType<VueWrapper['findAll']> {
  return wrapper.findAll('.act-filters select')
}

/** Sets the project filter to the named project's option (the
 * option value is the wire id — the test resolves it through the
 * rendered option text, never through the fixture ids directly). */
async function selectProject(wrapper: VueWrapper, name: string): Promise<void> {
  const select = filterSelects(wrapper)[1]!
  const option = select.findAll('option').find((candidate) => candidate.text() === name)
  if (option === undefined) throw new Error(`fixture drift: no rendered option for ${name}`)
  await select.setValue(option.element.value)
}

const rowsRendered = (wrapper: VueWrapper): number => wrapper.findAll('tbody tr').length

/** The pager worlds' builder (T-427): `count` user rows with
 * ascending instants (the array's order is NOT the claim — the mock's
 * documented sort is), each row distinguishable by its path marker,
 * every fifth an error row (the gate test counts the filtered subset
 * from the world, not from the component). */
function bigJournal(count: number): ActivityEntryWire[] {
  return Array.from({ length: count }, (_, index) =>
    row(index + 1, at(BASE_TS_MS + index * 1000), {
      action: 'backup.created',
      result: index % 5 === 2 ? 'error' : 'ok',
      level: index % 5 === 2 ? 'error' : 'info',
      details: JSON.stringify({ path: `/r/${index + 1}` }),
    }),
  )
}

// The host's zone, captured before the file's pin overwrites it
// (round-2 P3-F2: the restore must give back what the host had).
// The app's tsconfig carries no Node types, so the runtime object
// is reached the way the test honestly means it: through
// globalThis (Vitest runs on Node; the object is there).
const runtimeEnv: Record<string, string | undefined> | undefined = (
  globalThis as { process?: { env: Record<string, string | undefined> } }
).process?.env
let hostTz: string | undefined

beforeEach(() => {
  // The zone pin (round-2 P3-F2): the local-day boundaries and the
  // DST transition-day pin must be deterministic on every host.
  // Node re-reads process.env.TZ per Date operation on POSIX, so a
  // runtime set is honored; afterEach restores the host's own
  // value (a vitest worker runs the next file in the same process
  // — no leak).
  hostTz = runtimeEnv?.TZ
  if (runtimeEnv !== undefined) runtimeEnv.TZ = 'America/Los_Angeles'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW_MS)
  resetMockState(PROFILE)
  pinia = createPinia()
  setActivePinia(pinia)
  // The filter model is a module singleton: reset it to the at-rest
  // reading before every test (the tests write the same refs).
  const filters = useActivityFilters()
  filters.datePreset.value = 'all'
  filters.projectId.value = 'all'
  filters.group.value = 'all'
  filters.result.value = 'all'
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  if (runtimeEnv !== undefined) {
    if (hostTz === undefined) delete runtimeEnv.TZ
    else runtimeEnv.TZ = hostTz
  }
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('ActivityDialog — the mount fetch and the wire facts (T-213)', () => {
  it('renders the seeded journal newest-first over scrambled insert order', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)

    // The two same-ts rows render id-desc (the wire's tie rule):
    // heading.deleted (23) before heading.created (22).
    const actions = wrapper.findAll('tbody tr .act-action').map((cell) => cell.text())
    expect(actions.findIndex((text) => text.includes('Heading deleted'))).toBeLessThan(
      actions.findIndex((text) => text.includes('Heading created')),
    )
    // The newest row (one minute before now) is first; the oldest
    // (30 days) is last.
    expect(actions[0]?.includes('Project sync')).toBe(true)
    expect(actions[actions.length - 1]?.includes('Exclusion removed')).toBe(true)
  })

  it('sends the at-rest query: user-only, one page of 500, no bounds', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)

    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)

    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query).toBeDefined()
    // LOG-005, spelled explicitly; the wire's page maximum (the
    // request DTO's 1..=500) as the honest one-page posture.
    expect(query?.include_diagnostic).toBe(false)
    expect(query?.limit).toBe(500)
    expect(query?.offset).toBe(0)
    expect(query?.from_ts).toBeNull()
    expect(query?.to_ts).toBeNull()
    expect(query?.project_id).toBeNull()
    expect(query?.actions).toBeNull()
    expect(query?.result).toBeNull()
  })

  it('never renders a diagnostic row, whatever the journal holds', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)
    // The diagnostic sync.run_started row (id 24) is absent.
    const texts = wrapper.findAll('tbody tr').map((tr) => tr.text())
    expect(texts.some((text) => text.includes('Sync run started'))).toBe(false)
    expect(rowsRendered(wrapper)).toBe(14)
  })

  it('shows the loading claim first and the empty claim only once settled', async () => {
    mockState().activity = []
    const { wrapper } = mountWindow()
    // The mount's first render: the fetch has not settled, the
    // window claims nothing yet — the loading hint shows, the
    // "nothing matches" sentence is hidden.
    expect(wrapper.find('.act-state').isVisible()).toBe(true)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    // The loading line's parity pair (D-492/T-571): the live
    // region's text rides the visually-hidden name span — the
    // announcement carries it on the bridge; the visible twin is
    // aria-hidden.
    expect(wrapper.get('.act-state .visually-hidden').text()).toBe('Loading the journal…')
    // The twin must stay VISIBLY rendered too — hiding it (the hidden
    // attribute, an inline display:none, a hidden ancestor) leaves the
    // pair's visible half blank while the text read still passes (D-511
    // review r1 P3-2). Every parity-pair twin assertion in this file
    // carries the isVisible check beside it. The hide-by-class arm
    // rides beside it too (T-586): each twin's class list carries
    // neither visually-hidden nor hidden — visually-hidden hides
    // through CSS the unit environment never loads (the D-522
    // boundary), and hidden is pinned as the sibling DOM hide name.
    expect(wrapper.get('.act-state span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.act-state span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.act-state span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.act-state span[aria-hidden="true"]').text()).toBe('Loading the journal…')
    await settleUntil(() => wrapper.find('.act-state').isVisible() === false)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(true)
    expect(wrapper.get('.hist-empty .visually-hidden').text()).toBe(
      'Nothing matches the current filters.',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').text()).toBe(
      'Nothing matches the current filters.',
    )
  })

  it('interpolates the LOG-006 hint from the settings store once loaded', async () => {
    const { wrapper } = mountWindow()
    // The mock's DEFAULT_SETTINGS carry 10000/180 (LOG-006's own
    // defaults); the hint renders only after the store settles.
    await settleUntil(() => wrapper.find('.act-limits').exists())
    expect(wrapper.find('.act-limits').text()).toContain('10,000')
    expect(wrapper.find('.act-limits').text()).toContain('180')
    // The subtitle's and the hint's parity pairs (D-492/T-571): the
    // name spans carry the full lines; the visible twins are
    // aria-hidden.
    const subtitle = wrapper.get('p.act-subtitle')
    expect(subtitle.get('.visually-hidden').text()).toBe(
      'User-visible actions; diagnostic entries go only to the file log.',
    )
    expect(subtitle.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(subtitle.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(subtitle.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(subtitle.get('span[aria-hidden="true"]').text()).toBe(
      'User-visible actions; diagnostic entries go only to the file log.',
    )
    const limits = wrapper.get('p.act-limits')
    expect(limits.get('.visually-hidden').text()).toBe(
      'Limits: 10,000 entries or 180 days, cleaned at startup and once a day.',
    )
    expect(limits.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(limits.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(limits.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(limits.get('span[aria-hidden="true"]').text()).toBe(
      'Limits: 10,000 entries or 180 days, cleaned at startup and once a day.',
    )
  })
})

describe('ActivityDialog — each filter actually filters (the mock arms as oracles)', () => {
  /** Fresh world + mount, returning the query spy. */
  async function mountOverSeeds(): Promise<{
    wrapper: VueWrapper
    listSpy: ReturnType<typeof vi.spyOn>
  }> {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)
    return { wrapper, listSpy }
  }

  it('the project filter narrows to the chosen project and sends its id', async () => {
    const { wrapper, listSpy } = await mountOverSeeds()
    const state = mockState()
    const firstName = state.projects.find(
      (candidate) =>
        candidate.state === 'active' &&
        candidate.sortOrder ===
          Math.min(
            ...state.projects
              .filter((row0) => row0.state === 'active')
              .map((row0) => row0.sortOrder),
          ),
    )!.name
    const alphaRows = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.project_id === mockState().projects[0]!.id).length

    await selectProject(wrapper, firstName)
    await settleUntil(() => rowsRendered(wrapper) === alphaRows)

    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.project_id).toBe(mockState().projects[0]!.id)
    // Every rendered object cell names the chosen project.
    for (const object of wrapper.findAll('tbody .act-object')) {
      expect(object.text().includes(firstName)).toBe(true)
    }
  })

  it('the type filter narrows to the group and sends exactly its members', async () => {
    const { wrapper, listSpy } = await mountOverSeeds()
    const syncSelect = filterSelects(wrapper)[2]!
    await syncSelect.setValue('sync')
    // The seeded user rows whose action is sync.*: five rows (two
    // project results, one cancelled, one erroring project result…
    // counted from the world, not from the component).
    const expected = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.action.startsWith('sync.')).length
    await settleUntil(() => rowsRendered(wrapper) === expected)

    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.actions).toEqual([
      'sync.run_started',
      'sync.run_finished',
      'sync.run_aborted',
      'sync.run_cancelled',
      'sync.run_interrupted',
      'sync.project_result',
      'error.reported',
    ])
    for (const cell of wrapper.findAll('tbody .act-action')) {
      expect(cell.text()).not.toContain('Instruction created')
      expect(cell.text()).not.toContain('Backup created')
    }
  })

  it('the result filter narrows and the chips render with their tints', async () => {
    const { wrapper, listSpy } = await mountOverSeeds()
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    const expected = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.result === 'error').length
    await settleUntil(() => rowsRendered(wrapper) === expected)

    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.result).toBe('error')
    const chips = wrapper.findAll('tbody .act-res')
    expect(chips.length).toBe(expected)
    for (const chip of chips) {
      expect(chip.classes()).toContain('act-res--error')
      expect(chip.text()).toBe('error')
    }
  })

  it('the date presets bound the query at the local-day and rolling-week edges', async () => {
    const { wrapper, listSpy } = await mountOverSeeds()
    const dateSelect = filterSelects(wrapper)[0]!

    // "Today": inclusive from the local midnight through one
    // millisecond before the next — the reading's own edges, spelled
    // independently by the test.
    const midnight = localMidnight().getTime()
    const seededToday = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.ts >= at(midnight) && entry.ts <= at(midnight + DAY_MS - 1)).length
    await dateSelect.setValue('today')
    await settleUntil(() => rowsRendered(wrapper) === seededToday)
    let query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.from_ts).toBe(at(midnight))
    expect(query?.to_ts).toBe(at(midnight + DAY_MS - 1))
    // The boundary rows: the midnight row renders, the −1ms row
    // (yesterday) does not.
    const texts = wrapper.findAll('tbody tr').map((tr) => tr.text())
    expect(texts.some((text) => text.includes('Project added'))).toBe(true)
    expect(texts.some((text) => text.includes('Project archived'))).toBe(false)

    // "Last 7 days": the rolling window from now − 7×24h, open above.
    const week = NOW_MS - 7 * DAY_MS
    const seededWeek = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.ts >= at(week)).length
    await dateSelect.setValue('7d')
    await settleUntil(() => rowsRendered(wrapper) === seededWeek)
    query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.from_ts).toBe(at(week))
    expect(query?.to_ts).toBeNull()
    const weekTexts = wrapper.findAll('tbody tr').map((tr) => tr.text())
    expect(weekTexts.some((text) => text.includes('Variant created'))).toBe(false)
    expect(weekTexts.some((text) => text.includes('Exclusion removed'))).toBe(false)
    expect(weekTexts.some((text) => text.includes('Instruction created'))).toBe(true)

    // "All time": both bounds open, everything user-visible back.
    await dateSelect.setValue('all')
    await settleUntil(() => rowsRendered(wrapper) === 14)
    query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.from_ts).toBeNull()
    expect(query?.to_ts).toBeNull()

    // "Today" on a DST-TRANSITION day (America/Los_Angeles springs
    // forward on 2026-03-08; the day is 23 hours): the bound is that
    // calendar day, not a 24-hour span from its midnight (round-1
    // P3-6). The test spells the day's edges independently (the
    // local-date constructor) and the window must agree to the
    // millisecond — a +24h mutant drifts on exactly this day.
    vi.setSystemTime(Date.UTC(2026, 2, 8, 20, 0, 0)) // 13:00 PDT, Mar 8
    const day = now()
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate())
    const dayAfter = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
    await dateSelect.setValue('today')
    await settleUntil(
      () =>
        (listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]?.from_ts ?? '') ===
        at(dayStart.getTime()),
    )
    query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.from_ts).toBe(at(dayStart.getTime()))
    expect(query?.to_ts).toBe(at(dayAfter.getTime() - 1))
  })

  it('filters combine with AND', async () => {
    const { wrapper } = await mountOverSeeds()
    await selectProject(
      wrapper,
      mockState().projects.find(
        (candidate) => candidate.state === 'active' && candidate.sortOrder === 2,
      )!.name,
    )
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    // The world's error rows for that project: exactly one (the
    // E_FILE_LOCKED project result).
    await settleUntil(() => rowsRendered(wrapper) === 1)
    expect(wrapper.find('tbody .act-code').text()).toBe('E_FILE_LOCKED')
  })

  it('an archived project still names itself, but joins no filter options', async () => {
    const { wrapper } = await mountOverSeeds()
    const archivedName = mockState().projects.find(
      (candidate) => candidate.state === 'archived',
    )!.name
    // The name table serves all states: row 25 names the archived row.
    const objects = wrapper.findAll('tbody .act-object').map((cell) => cell.text())
    expect(objects.some((text) => text.includes(archivedName))).toBe(true)
    // The options offer only the active projects.
    const options = filterSelects(wrapper)[1]!
      .findAll('option')
      .map((option) => option.text())
    expect(options).not.toContain(archivedName)
    expect(options).toContain('All projects')
  })
})

describe('ActivityDialog — the display arms (D-302 reading 4/5)', () => {
  async function mountOverSeeds(): Promise<VueWrapper> {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)
    return wrapper
  }

  it('a file write shows the path under the project (LOG-004)', async () => {
    const wrapper = await mountOverSeeds()
    const objects = wrapper.findAll('tbody .act-object')
    const withPath = objects.find((cell) => cell.find('.act-path').exists())
    expect(withPath).toBeDefined()
    expect(withPath!.find('.act-path').text()).toBe('/repos/alpha/AGENTS.md')
    expect(withPath!.text()).not.toContain('/repos/alpha/backups')
  })

  it('an exclusion-removed row renders the T-249 label and NO second path line', async () => {
    const wrapper = await mountOverSeeds()
    const rows = wrapper.findAll('tbody tr')
    const exclusion = rows.find((tr) => tr.text().includes('Exclusion removed'))
    expect(exclusion).toBeDefined()
    expect(exclusion!.text()).toContain('/old-prototype')
    expect(exclusion!.find('.act-path').exists()).toBe(false)
  })

  it('a failure renders the code chip; clean rows render none', async () => {
    const wrapper = await mountOverSeeds()
    const codes = wrapper.findAll('tbody .act-code').map((chip) => chip.text())
    expect(codes).toEqual(['E_FILE_LOCKED'])
  })

  it('a bulk assignment renders the LOG-001 count in its label', async () => {
    const wrapper = await mountOverSeeds()
    const actions = wrapper.findAll('tbody .act-action').map((cell) => cell.text())
    expect(actions.some((text) => text.includes('Assignments changed: 12'))).toBe(true)
  })

  it("a settings row renders the entity's dotted key", async () => {
    const wrapper = await mountOverSeeds()
    const actions = wrapper.findAll('tbody .act-action').map((cell) => cell.text())
    expect(actions.some((text) => text.includes('Setting changed: sync.skip_identical'))).toBe(true)
  })

  it('row times render through Intl with the zone (UI-020)', async () => {
    const wrapper = await mountOverSeeds()
    const firstWhen = wrapper.find('tbody .hist-when').text()
    // The medium date-time form carries a zone marker whatever the
    // locale spells; the seed's raw stamp shape does not.
    expect(firstWhen).not.toBe(at(NOW_MS - 60 * 1000))
    expect(firstWhen.length).toBeGreaterThan(10)
    expect(/GMT|UTC|[+-]\d{2}:?\d{2}/.test(firstWhen)).toBe(true)
  })

  it('an outcome outside the closed vocabulary renders the row without a chip', async () => {
    // resultOf's degradation arm (round-1 P3-10): a row whose result
    // is not ok/skipped/error (no current producer) renders — the
    // label, the object cell — but no result chip.
    const state = mockState()
    state.activity = [
      row(1, at(NOW_MS - 60 * 1000), { result: 'future' as ActivityEntryWire['result'] }),
    ]
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 1)
    expect(wrapper.findAll('tbody .act-res').length).toBe(0)
    expect(wrapper.find('tbody .act-action').text()).toContain('Project sync')
    expect(wrapper.find('tbody .act-object').text()).toContain('—')
  })
})

describe('ActivityDialog — the honest body states', () => {
  it('a matching-nothing world shows the empty claim, not the loading hint', async () => {
    mockState().activity = []
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 0)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(true)
    expect(wrapper.find('.act-state').isVisible()).toBe(false)
    expect(wrapper.get('.hist-empty .visually-hidden').text()).toBe(
      'Nothing matches the current filters.',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').text()).toBe(
      'Nothing matches the current filters.',
    )
  })

  it('a non-empty filtered result keeps the table and hides the empty claim', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('skipped')
    await settleUntil(() => rowsRendered(wrapper) === 1)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    await resultSelect.setValue('all')
    await settleUntil(() => rowsRendered(wrapper) === 14)
  })

  it('a filtered result matching ZERO rows shows the empty claim (UI-012)', async () => {
    // The world's one skipped row is a sync action; no row is both
    // backup.created AND error — the combination matches nothing.
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)
    const typeSelect = filterSelects(wrapper)[2]!
    const resultSelect = filterSelects(wrapper)[3]!
    await typeSelect.setValue('backups')
    await settleUntil(() => rowsRendered(wrapper) === 1)
    await resultSelect.setValue('error')
    await settleUntil(() => rowsRendered(wrapper) === 0)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(true)
    expect(wrapper.find('.act-state').isVisible()).toBe(false)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
  })

  it('a journal larger than the page serves names the truncation (linear over 501 rows)', async () => {
    // 501 user rows, oldest first, each distinguishable by its path
    // line — the served page must be the NEWEST 500 (the request
    // DTO's maximum), and the window must say so.
    mockState().activity = bigJournal(501)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    const notice = wrapper.find('.act-truncated')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('500')
    expect(notice.text()).toContain('501')
    // The served page is the NEWEST 500: the newest marker
    // (/r/501) renders, the oldest (/r/1) does not.
    const paths = wrapper.findAll('tbody .act-path').map((cell) => cell.text())
    expect(paths.length).toBe(500)
    expect(paths[0]).toBe('/r/501')
    expect(paths).not.toContain('/r/1')
  })
})

/** Counts every DOM node in `root`'s subtree, `root` included:
 * elements, text nodes and comment placeholders alike. Linear in the
 * subtree's node count (the pin keeps it bounded). */
function countDomNodes(root: Node): { nodes: number; elements: number } {
  let nodes = 1
  let elements = root.nodeType === Node.ELEMENT_NODE ? 1 : 0
  for (const child of Array.from(root.childNodes)) {
    const counted = countDomNodes(child)
    nodes += counted.nodes
    elements += counted.elements
  }
  return { nodes, elements }
}

describe('ActivityDialog — the 500-row render-cost drift oracle (T-711, D-636; T-743, D-661)', () => {
  it('translates the catalog once per distinct label and builds the date formatter once for 500 rows', async () => {
    // The deterministic measuring step required by the D-577 addendum:
    // a wall-clock budget would either flake in the measured ×3–4.5
    // load band or be too loose to catch the per-row regression. This
    // counts the work instead, so host load cannot move the pin. The
    // row vocabulary keys are literals from the shipped catalog, not
    // derived from the component's tables (an independent oracle).
    const rows = bigJournal(501)
    const groupKeys = new Set([
      'activity.type.projects',
      'activity.type.library',
      'activity.type.assignments',
      'activity.type.sync',
      'activity.type.backups',
    ])
    const resultKeys = new Set([
      'activity.result.ok',
      'activity.result.skipped',
      'activity.result.error',
    ])
    const OriginalDateTimeFormat = Intl.DateTimeFormat
    const originalT = i18n.global.t
    const composer = i18n.global as unknown as { t: typeof originalT }
    let constructions = 0
    let actionLookups = 0
    let groupLookups = 0
    let resultLookups = 0

    try {
      Intl.DateTimeFormat = new Proxy(OriginalDateTimeFormat, {
        construct(target, args, newTarget) {
          constructions += 1
          return Reflect.construct(target, args, newTarget)
        },
      })
      composer.t = function (this: unknown, ...args: Parameters<typeof originalT>) {
        const key = String(args[0])
        if (key.startsWith('activity.action.')) actionLookups += 1
        else if (groupKeys.has(key)) groupLookups += 1
        else if (resultKeys.has(key)) resultLookups += 1
        return (originalT as (...a: unknown[]) => unknown).apply(this, args)
      } as typeof originalT
      mockState().activity = rows
      const { wrapper } = mountWindow()
      await settleUntil(() => rowsRendered(wrapper) === 500)

      // The 500 served rows share one label word, one group word and
      // the two result words. The pre-T-711 path did 6 lookups per row
      // (3 000 here: two in the computed view, four re-evaluated by
      // the template, the result word twice for the parity pair), so
      // any per-row loop blows these bounds by hundreds. The group and
      // result headroom absorbs the filter options and the chrome's
      // render-count variation; the action bound's headroom is only
      // the rowViews re-evaluations — this all-one-label world would
      // need its bound revisited if the fixture ever carried many
      // distinct parametrized labels (one lookup per distinct label).
      // The lower bounds keep the oracle alive: a stale key literal or
      // a wrapper that stops intercepting would otherwise read 0 and
      // pass silently.
      expect(actionLookups).toBeGreaterThanOrEqual(1)
      expect(actionLookups).toBeLessThanOrEqual(16)
      expect(groupLookups).toBeGreaterThanOrEqual(1)
      expect(groupLookups).toBeLessThanOrEqual(100)
      expect(resultLookups).toBeGreaterThanOrEqual(1)
      expect(resultLookups).toBeLessThanOrEqual(100)
      // The cached Intl formatter is constructed at most once for the
      // whole page (0 when the module cache is already warm): a
      // per-row formatter construction (500) reddens here.
      expect(constructions).toBeLessThanOrEqual(1)
    } finally {
      composer.t = originalT
      Intl.DateTimeFormat = OriginalDateTimeFormat
    }
  })

  it('pins the DOM node count of the 500-row install: 28 nodes (15 elements) per row, 14,003 nodes in tbody', async () => {
    // The D-636 P3-4 follow-up (T-743, D-661 reading F1): the
    // deterministic measuring step for the DOM-construction/Vue-patch
    // class. A wall-time band is rejected — the D-661 probe's warm
    // mounts spread 450–784 ms on one host before the ×3–4.5 load
    // inflation (D-577) and D-609's platform-split margins. The tree
    // shape is a pure integer (no clock, no platform split): on the
    // bigJournal(501) fixture each row holds 15 elements (tr, four
    // cells, the eight parity-pair spans — two per cell across the
    // time, action, object and result cells — the extra type-chip span
    // and the path `code`), 12 text nodes (10 interpolated texts plus
    // the two empty anchors Vue's result `<template v-if>` fragment
    // creates) and one comment placeholder for the absent `code` chip,
    // i.e. 28 nodes; the tbody subtree is 1 tbody + 2 `v-for`
    // keyed-fragment anchor text nodes + 500 × 28 = 14,003 nodes, of
    // them 7,501 elements (tbody + 500 × 15). The integers are a
    // function of the lockfile-pinned Vue and happy-dom
    // compiler/runtime (the fragment anchors included), so a
    // dependency upgrade that changes the shape legitimately reddens
    // the pin and must re-measure it. The numbers are literals from
    // the measured profile, not derived from the component's tables
    // (an independent oracle). Mutation: one extra span per row
    // reddens both the per-row and the install pins.
    mockState().activity = bigJournal(501)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(500)
    const perRow = rows.map((tr) => countDomNodes(tr.element))
    // The filtered equality prints the offending rows' counts on a
    // red (a bare `.every(...).toBe(true)` would say only "false").
    expect(perRow.filter((count) => count.nodes !== 28 || count.elements !== 15)).toEqual([])

    const tbody = countDomNodes(wrapper.get('tbody').element)
    expect(tbody.nodes).toBe(14003)
    expect(tbody.elements).toBe(7501)
  })
})

describe('ActivityDialog — the failure posture (D-302 reading 10)', () => {
  it('a refused read renders the §7.10 envelope in the error region', async () => {
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    listSpy.mockImplementationOnce(() =>
      Promise.reject(
        mockAppError('E_VALIDATION', 'errors.validation', {
          field: 'limit',
          value: '0',
          reason: 'must be between 1 and 500',
        }),
      ),
    )
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.find('.modal-error').exists())
    expect(wrapper.find('.modal-error').text()).toContain('E_VALIDATION')
    expect(wrapper.find('.modal-error').text()).toContain('limit')
    // The window still stands: the filters render for a retry. The
    // body makes no claim — "nothing matches" would lie over a
    // FAILED read (round-1 P2-1).
    expect(filterSelects(wrapper).length).toBe(4)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    void originalList
  })

  it('a rejection that is not the envelope marks nothing presentable, but the body still claims nothing', async () => {
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    listSpy.mockImplementationOnce(() => Promise.reject(new Error('wiring bug')))
    const { wrapper } = mountWindow()
    await flushPromises()
    await flushPromises()
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    // The loading claim cleared (the read settled), and the empty
    // claim stays hidden — the FACT of the failure gates the body's
    // claims even when the rejection carries nothing presentable
    // (round-1 P2-1, the settings store's loadFailed split).
    await settleUntil(() => wrapper.find('.act-state').isVisible() === false)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
  })

  it('a superseded answer installs nothing (the generation gate)', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)

    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    let releaseStale!: (page: ActivityPageWire) => void
    const stale = new Promise<ActivityPageWire>((resolve) => {
      releaseStale = resolve
    })
    // The FIRST call (the mount fetch) stalls; the second (the
    // filter change) falls through to the real mock.
    listSpy.mockImplementationOnce(() => stale)

    const { wrapper } = mountWindow()
    await flushPromises()
    expect(rowsRendered(wrapper)).toBe(0)

    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    const expected = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.result === 'error').length
    await settleUntil(() => rowsRendered(wrapper) === expected)

    // The stale full-world answer arrives LAST — the gate discards it.
    releaseStale({ entries: mockState().activity, total: mockState().activity.length })
    await flushPromises()
    await flushPromises()
    expect(rowsRendered(wrapper)).toBe(expected)
  })
})

describe('ActivityDialog — the filters survive reopening (the acceptance)', () => {
  it('a fresh mount reads the persisted model and fetches through it', async () => {
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const listSpy = vi.spyOn(ipc.commands, 'activityList')

    const first = mountWindow()
    await settleUntil(() => rowsRendered(first.wrapper) === 14)
    const dateSelect = filterSelects(first.wrapper)[0]!
    const typeSelect = filterSelects(first.wrapper)[2]!
    await dateSelect.setValue('7d')
    await typeSelect.setValue('sync')
    // The world's user sync rows inside the rolling week: the two
    // project results, the cancelled run, and the archived project's
    // own result row (the diagnostic run_started stays out).
    await settleUntil(() => rowsRendered(first.wrapper) === 4)
    first.wrapper.unmount()

    // The reopen: a NEW dialog object, a FRESH component instance —
    // the selects read the persisted model, and the FIRST query of
    // the new mount already carries it.
    const listSpyOffset = listSpy.mock.calls.length
    const second = mountWindow()
    const [reopenedDate, , reopenedType] = filterSelects(second.wrapper).map(
      (select) => (select.element as HTMLSelectElement).value,
    )
    expect(reopenedDate).toBe('7d')
    expect(reopenedType).toBe('sync')
    await settleUntil(() => rowsRendered(second.wrapper) === 4)
    const reopenQuery = listSpy.mock.calls[listSpyOffset]?.[0]
    expect(reopenQuery?.from_ts).toBe(at(NOW_MS - 7 * DAY_MS))
    expect(reopenQuery?.actions).not.toBeNull()
    second.wrapper.unmount()
  })

  it('the at-rest model resets only through the reset (not by reopening)', async () => {
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.find('.act-state').isVisible() === false)
    const dateSelect = filterSelects(wrapper)[0]!
    await dateSelect.setValue('today')
    await settleUntil(
      () => (filterSelects(wrapper)[0]!.element as HTMLSelectElement).value === 'today',
    )
    wrapper.unmount()
    const reopened = mountWindow()
    expect((filterSelects(reopened.wrapper)[0]!.element as HTMLSelectElement).value).toBe('today')
    reopened.wrapper.unmount()
  })

  it('a persisted project filter keeps its option when the project archives between mounts', async () => {
    // Round-1 P3-11: the options are the active set, but a filter the
    // user set before the project was archived must survive with its
    // option AND its name — the select and the query never disagree.
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)
    const first = mountWindow()
    await settleUntil(() => rowsRendered(first.wrapper) === 14)
    const firstName = mockState().projects.find((candidate) => candidate.id === active[0])!.name
    await selectProject(first.wrapper, firstName)
    await settleUntil(() => rowsRendered(first.wrapper) === 2)
    first.wrapper.unmount()

    // The world moves underneath: the filtered project archives.
    const archivedRow = mockState().projects.find((candidate) => candidate.id === active[0])!
    archivedRow.state = 'archived'

    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    const second = mountWindow()
    const projectSelect = filterSelects(second.wrapper)[1]!
    await settleUntil(() => rowsRendered(second.wrapper) === 2)
    // The select still holds the filter, backed by a real option.
    expect((projectSelect.element as HTMLSelectElement).value).toBe(active[0])
    const optionTexts = projectSelect.findAll('option').map((option) => option.text())
    expect(optionTexts).toContain(firstName)
    // The query still filters by the held id.
    const query = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(query?.project_id).toBe(active[0])
    second.wrapper.unmount()
  })
})

describe('ActivityDialog — the entity-name labels (T-428, D-383)', () => {
  /** The world: two library-entity rows, one archived-project row and
   * one deleted-id row; returns the names the INDEPENDENT oracles
   * read (the mock world's own facts, never the component's). */
  function stageEntityJournal(): {
    instructionTitle: string
    variantName: string
    archivedName: string
  } {
    const state = mockState()
    const instruction = state.library.find(
      (candidate): candidate is Extract<typeof candidate, { kind: 'instruction' }> =>
        candidate.kind === 'instruction',
    )!
    const variant = instruction.variants[0]!
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!
    state.activity = [
      row(1, at(NOW_MS - 60 * 1000), {
        action: 'instruction.changed',
        entity_type: 'instruction',
        entity_id: instruction.id,
      }),
      row(2, at(NOW_MS - 50 * 1000), {
        action: 'variant.created',
        entity_type: 'variant',
        entity_id: variant.id,
      }),
      row(3, at(NOW_MS - 40 * 1000), {
        action: 'project.archived',
        entity_type: 'project',
        entity_id: archived.id,
        project_id: archived.id,
      }),
      // The deleted-entity case: the id no store holds.
      row(4, at(NOW_MS - 30 * 1000), {
        action: 'instruction.changed',
        entity_type: 'instruction',
        entity_id: 'deleted-uuid',
      }),
    ]
    return {
      instructionTitle: instruction.title,
      variantName: variant.name,
      archivedName: archived.name,
    }
  }

  const actionTexts = (wrapper: VueWrapper): string[] =>
    wrapper.findAll('tbody .act-action').map((cell) => cell.text())

  it('a row whose entity the library store holds renders the named form', async () => {
    const facts = stageEntityJournal()
    // The library store is loaded through its own public read — the
    // DIALOG never dials it (D-383 reading 1). Today nothing in the
    // production shell loads this store yet (the main window's
    // library surface is still the adoption tasks' zone), so this
    // pin plays the warm store those tasks will provide; until then
    // the production state IS the unloaded-degradation pin below.
    await useLibraryStore().load()
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 4)
    const actions = actionTexts(wrapper)
    expect(
      actions.some((text) => text.includes(`Instruction changed: ${facts.instructionTitle}`)),
    ).toBe(true)
    expect(actions.some((text) => text.includes(`Variant created: ${facts.variantName}`))).toBe(
      true,
    )
    // The deleted id degrades to the plain form on its own row —
    // exactly one named row, one plain row (nothing fabricated).
    const instructionRows = actions.filter((text) => text.includes('Instruction changed'))
    expect(instructionRows).toHaveLength(2)
    expect(instructionRows.filter((text) => text.includes(':'))).toHaveLength(1)
  })

  it('an archived project still names itself in the label (the all-states table)', async () => {
    // D-302 reading 6 through the label path: the resolver reads the
    // window's OWN all-states list, not the active-only store map —
    // the same table the object cell reads, so they cannot disagree.
    const facts = stageEntityJournal()
    const { wrapper } = mountWindow()
    await settleUntil(() =>
      actionTexts(wrapper).some((text) => text.includes(`Project archived: ${facts.archivedName}`)),
    )
    expect(rowsRendered(wrapper)).toBe(4)
  })

  it('an unloaded library store degrades to the plain forms (no fabrication)', async () => {
    stageEntityJournal()
    // NO store load: the snapshot is empty, every library-entity row
    // renders today's plain label.
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 4)
    const actions = actionTexts(wrapper)
    expect(actions.some((text) => text.includes('Instruction changed: '))).toBe(false)
    expect(actions.some((text) => text.includes('Variant created: '))).toBe(false)
    expect(actions.filter((text) => text.includes('Instruction changed'))).toHaveLength(2)
    // The projects half still resolves (the window loads its own
    // list) — the degradation is per kind, not wholesale.
    expect(actionTexts(wrapper).some((text) => text.includes('Project archived: '))).toBe(true)
  })
})

describe('ActivityDialog — the Load-more pager (T-427, D-376)', () => {
  it('the pager appends the next page in wire order and the notice counts the new portion', async () => {
    mockState().activity = bigJournal(1100)
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)

    // The served page names its truncation honestly.
    const notice = wrapper.find('.act-truncated')
    expect(notice.text()).toContain('500')
    expect(notice.text()).toContain('1,100')
    const more = wrapper.find('.act-more')
    expect(more.exists()).toBe(true)

    await more.trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 1000)

    // The pager fetched the page AFTER the served rows: the offset is
    // the served count, the page size unchanged.
    const pagerQuery = listSpy.mock.calls[1]?.[0]
    expect(pagerQuery?.offset).toBe(500)
    expect(pagerQuery?.limit).toBe(500)
    // Append, not replace: the served newest page is still on top,
    // the fetched tail continues it — no client re-sort (the wire's
    // newest-first order: /r/1100 … /r/601 | /r/600 … /r/101).
    const paths = wrapper.findAll('tbody .act-path').map((cell) => cell.text())
    expect(paths.length).toBe(1000)
    expect(paths[0]).toBe('/r/1100')
    expect(paths[499]).toBe('/r/601')
    expect(paths[500]).toBe('/r/600')
    expect(paths[999]).toBe('/r/101')
    // The notice is the announcement: the shown half moved (the
    // polite live region's text), the total half stays.
    const updated = wrapper.find('.act-truncated')
    expect(updated.text()).toContain('1,000')
    expect(updated.text()).toContain('1,100')
    // More remains: the button stands, its rest lifted (the
    // announced state — T-507/D-447 — gone with the settled flag).
    expect(wrapper.find('.act-more').exists()).toBe(true)
    expect(wrapper.find('.act-more')!.attributes('aria-disabled')).toBeUndefined()
  })

  it('a filter change during a pager flight discards the stale page (the generation gate)', async () => {
    mockState().activity = bigJournal(1100)
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    // Call 1 (the mount fetch) and call 3 (the filter's refresh) fall
    // through to the real mock; call 2 (the pager) stalls in flight.
    let calls = 0
    let releaseStale!: (page: ActivityPageWire) => void
    const stale = new Promise<ActivityPageWire>((resolve) => {
      releaseStale = resolve
    })
    listSpy.mockImplementation((query) => {
      calls += 1
      return calls === 2 ? stale : originalList(query)
    })

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    await wrapper.find('.act-more').trigger('click')
    await flushPromises()
    // Mid-flight: the pager is loading (the button rests ANNOUNCED —
    // T-507/D-447, focusability stays, the dim class renders), the
    // served view stands.
    expect(wrapper.find('.act-more')!.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.act-more')!.attributes('aria-disabled')).toBe('true')
    expect(wrapper.find('.act-more')!.classes('btn-resting')).toBe(true)
    expect(rowsRendered(wrapper)).toBe(500)

    // The filter changes under the flying pager: the refresh lands
    // the filtered view (call 3), the button leaves with it (the
    // filtered total fits the served rows).
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    const expected = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.result === 'error').length
    await settleUntil(() => rowsRendered(wrapper) === expected)
    expect(wrapper.find('.act-more').exists()).toBe(false)

    // The stale unfiltered page arrives LAST — the gate discards it:
    // the filtered view keeps its rows and its total, nothing
    // appends.
    const stalePage = [...mockState().activity].reverse().slice(500, 1000)
    releaseStale({ entries: stalePage, total: mockState().activity.length })
    await flushPromises()
    await flushPromises()
    expect(rowsRendered(wrapper)).toBe(expected)
    expect(wrapper.find('.act-truncated').exists()).toBe(false)
  })

  it('a superseded pager leaves the button working: the flag clears and the retry lands', async () => {
    // Round-1 P1: the superseded flight's flag must drop with the
    // generation bump — a stuck `loadingMore` would render every
    // later Load more resting (announced) and dead (the flights' own
    // `finally` blocks are gen-guarded and cannot clear it).
    mockState().activity = bigJournal(1100)
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    let calls = 0
    let releaseStale!: (page: ActivityPageWire) => void
    const stale = new Promise<ActivityPageWire>((resolve) => {
      releaseStale = resolve
    })
    listSpy.mockImplementation((query) => {
      calls += 1
      return calls === 2 ? stale : originalList(query)
    })

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    await wrapper.find('.act-more').trigger('click')
    await flushPromises()
    // The filter change supersedes the flying pager; the filtered
    // view lands (call 3) and the button leaves with it.
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    const errorRows = mockState()
      .activity.filter((entry) => entry.visibility === 'user')
      .filter((entry) => entry.result === 'error').length
    await settleUntil(() => rowsRendered(wrapper) === errorRows)
    releaseStale({ entries: [...mockState().activity].reverse().slice(500, 1000), total: 1100 })
    await flushPromises()
    expect(rowsRendered(wrapper)).toBe(errorRows)

    // Back to the full world: a >500 view again — the button is back
    // AND enabled (the stale flight's flag dropped), and its click
    // appends (call 5).
    await resultSelect.setValue('all')
    await settleUntil(() => rowsRendered(wrapper) === 500)
    const more = wrapper.find('.act-more')
    expect(more.exists()).toBe(true)
    expect(more.attributes('aria-disabled')).toBeUndefined()
    await more.trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 1000)
    const retryQuery = listSpy.mock.calls[listSpy.mock.calls.length - 1]?.[0]
    expect(retryQuery?.offset).toBe(500)
    expect(wrapper.find('.act-truncated')!.text()).toContain('1,000')
  })

  it('the last page removes the button; an exactly-served world never shows it', async () => {
    // Total == served: the pager has nothing to fetch — no button, no
    // notice at rest.
    mockState().activity = bigJournal(500)
    const exact = mountWindow()
    await settleUntil(() => rowsRendered(exact.wrapper) === 500)
    expect(exact.wrapper.find('.act-more').exists()).toBe(false)
    expect(exact.wrapper.find('.act-truncated').exists()).toBe(false)
    exact.wrapper.unmount()

    // One row past the page: the click serves the tail — the button
    // leaves, and the status line's TEXT transitions to the
    // all-shown sentence (the polite region stays mounted and
    // announces the terminal portion — round-1 P2).
    mockState().activity = bigJournal(501)
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    expect(wrapper.find('.act-more').exists()).toBe(true)
    expect(wrapper.find('.act-truncated').text()).toContain('500')
    // The notice's parity pair (D-492/T-571): the live region's text
    // rides the name span; the twin is aria-hidden.
    expect(wrapper.get('.act-truncated .visually-hidden').text()).toBe(
      'Showing the newest 500 of 501 matching entries.',
    )
    expect(wrapper.get('.act-truncated span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.act-truncated span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.act-truncated span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.act-truncated span[aria-hidden="true"]').text()).toBe(
      'Showing the newest 500 of 501 matching entries.',
    )
    await wrapper.find('.act-more').trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 501)
    expect(wrapper.find('.act-more').exists()).toBe(false)
    const final = wrapper.find('.act-truncated')
    expect(final.exists()).toBe(true)
    expect(final.text()).toContain('All 501 matching entries shown.')
    expect(final.text()).not.toContain('newest')
    // The terminal sentence lands on both arms of the pair.
    expect(final.get('.visually-hidden').text()).toBe('All 501 matching entries shown.')
    expect(final.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(final.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(final.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(final.get('span[aria-hidden="true"]').text()).toBe('All 501 matching entries shown.')
  })

  it('a refused pager renders the §7.10 envelope and the retry still stands', async () => {
    mockState().activity = bigJournal(1100)
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    let calls = 0
    listSpy.mockImplementation((query) => {
      calls += 1
      if (calls === 2) {
        return Promise.reject(
          mockAppError('E_VALIDATION', 'errors.validation', {
            field: 'offset',
            value: '500',
            reason: 'must be 0 or greater',
          }),
        )
      }
      return originalList(query)
    })

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    await wrapper.find('.act-more').trigger('click')
    await settleUntil(() => wrapper.find('.modal-error').exists())
    expect(wrapper.find('.modal-error').text()).toContain('E_VALIDATION')
    // Nothing appended, the served view stands, and the button is
    // back — enabled for the retry (the house loading posture).
    expect(rowsRendered(wrapper)).toBe(500)
    expect(wrapper.find('.act-more').exists()).toBe(true)
    expect(wrapper.find('.act-more')!.attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.find('.act-more')!.classes('btn-resting')).toBe(false)

    // The retry: the same click succeeds, the stale error clears.
    await wrapper.find('.act-more').trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 1000)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    expect(wrapper.find('.act-truncated')!.text()).toContain('1,000')
  })

  it('a double-click in one turn sends once: the handler guard is the block', async () => {
    // The race probe (rule 7's synchronous window; the Backups
    // pager's shape): two clicks in ONE JS turn — the announcement
    // cannot have patched between them (Vue batches), so the window's
    // own `loadingMore` guard must bail the second send. Raw
    // dispatchEvent, not trigger(): the button is enabled, the race
    // is real.
    mockState().activity = bigJournal(1100)
    const raceSpy = vi.spyOn(ipc.commands, 'activityList')
    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    const more = wrapper.find('.act-more')
    more.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    more.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    // The mount read went once (its offset is the served count — 0 at
    // mount); the pager send landed once (offset 500) — the guarded
    // second click sent nothing.
    expect(raceSpy).toHaveBeenCalledTimes(2)
    expect(raceSpy.mock.calls[0]?.[0].offset).toBe(0)
    expect(raceSpy.mock.calls[1]?.[0].offset).toBe(500)
  })

  it('a failed refresh blocks the pager over the stale view until a read lands', async () => {
    // Round-2 P1: a refused refresh leaves the previous fetch's rows
    // and total in place (the gate installs nothing) — the pager
    // must stand down, or a click would append the NEW filter's next
    // page onto the OLD filter's rows and the status line would name
    // the stale counts. A failed pager does NOT do this (its view is
    // still live — the refused-pager pin).
    mockState().activity = bigJournal(1100)
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    let calls = 0
    listSpy.mockImplementation((query) => {
      calls += 1
      if (calls === 2) {
        return Promise.reject(
          mockAppError('E_DB_LOCKED', 'errors.db_locked', { op: 'activity_list' }),
        )
      }
      return originalList(query)
    })

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    // The refresh for the new filter refuses (call 2): the envelope
    // shows, the stale rows stand, and the pager's button and status
    // line leave — the view claims nothing it cannot prove.
    const resultSelect = filterSelects(wrapper)[3]!
    await resultSelect.setValue('error')
    await settleUntil(() => wrapper.find('.modal-error').exists())
    expect(wrapper.find('.modal-error').text()).toContain('E_DB_LOCKED')
    expect(rowsRendered(wrapper)).toBe(500)
    expect(wrapper.find('.act-more').exists()).toBe(false)
    expect(wrapper.find('.act-truncated').exists()).toBe(false)

    // A landed read unblocks the pager: back to the full world (call
    // 3), the button returns and its click appends (call 4).
    await resultSelect.setValue('all')
    await settleUntil(() => rowsRendered(wrapper) === 500)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    const more = wrapper.find('.act-more')
    expect(more.exists()).toBe(true)
    await more.trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 1000)
    expect(wrapper.find('.act-truncated')!.text()).toContain('1,000')
  })

  it('a pager rejection that is not the envelope marks no region, and the retry still stands', async () => {
    mockState().activity = bigJournal(1100)
    const originalList = ipc.commands.activityList
    const listSpy = vi.spyOn(ipc.commands, 'activityList')
    let calls = 0
    listSpy.mockImplementation((query) => {
      calls += 1
      return calls === 2 ? Promise.reject(new Error('wiring bug')) : originalList(query)
    })

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 500)
    await wrapper.find('.act-more').trigger('click')
    // The fact of the failure settles the flight; a non-envelope
    // rejection presents nothing (the wiring-bug posture).
    await settleUntil(() => wrapper.find('.act-more')!.attributes('aria-disabled') === undefined)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    expect(rowsRendered(wrapper)).toBe(500)
    // The retry stands and succeeds.
    await wrapper.find('.act-more').trigger('click')
    await settleUntil(() => rowsRendered(wrapper) === 1000)
  })
})

describe('AppToolbar — the Activity entry (UI-001, the D-302 reading 1 wiring)', () => {
  it('the Activity button emits open-activity', async () => {
    // The toolbar injects the matrix's UI-state owner (T-180/D-316) —
    // the mount carries a fresh owner in the mount options (VTU hands
    // symbol keys to app.provide); this describe pins the Activity
    // emit, not the filter.
    const wrapper = mount(AppToolbar, {
      props: { projects: [], hiddenCount: 0, selectedCount: 0 },
      global: { plugins: [i18n], provide: { [matrixUiKey]: useMatrixUi() } },
    })
    mounted.push(wrapper)
    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.attributes('aria-label') === 'Activity')
    expect(button).toBeDefined()
    await button!.trigger('click')
    expect(wrapper.emitted('open-activity')).toHaveLength(1)
    // The other icon button (Settings) emits nothing of ours.
    await nextTick()
    expect(wrapper.emitted('add-project')).toBeUndefined()
  })
})

describe('ActivityDialog parity pairs (D-492, T-571)', () => {
  /** The block's AT-read string, guarded against a doubly-hidden name
   * span (the D-492 r1 P2-2 lesson; review r1 P3-1). */
  const atName = (block: DOMWrapper<Element> | Omit<DOMWrapper<Element>, 'exists'>): string => {
    const span = block.get('.visually-hidden')
    expect(span.attributes('aria-hidden')).toBeUndefined()
    return span.text()
  }

  it("the headers and a coded row's cells name themselves through the pairs", async () => {
    // The walk's convicted th/td class (D-485 fact 3): bare table
    // text exposes empty on the WebKitGTK bridge. Each header and
    // cell names itself through the visually-hidden span (the AT-read
    // string = the block's full visible content, the composed cells
    // single-sourced in rowViews); the visible twins are aria-hidden.
    // A mutant stripping a span (or un-hiding a twin) goes red here.
    const state = mockState()
    const active = state.projects
      .filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((candidate) => candidate.id)
    const archived = state.projects.find((candidate) => candidate.state === 'archived')!.id
    state.activity = seedJournal(active, archived)

    const { wrapper } = mountWindow()
    await settleUntil(() => rowsRendered(wrapper) === 14)

    const headers = wrapper.findAll('thead th')
    expect(headers.map((th) => atName(th))).toEqual(['Time', 'Action', 'Project / path', 'Result'])
    expect(headers.every((th) => th.get('span[aria-hidden="true"]').isVisible())).toBe(true)
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'visually-hidden',
    )
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'hidden',
    )
    expect(headers.map((th) => th.get('span[aria-hidden="true"]').text())).toEqual([
      'Time',
      'Action',
      'Project / path',
      'Result',
    ])

    // The seed's coded error row (the default sync.project_result
    // action with an E_FILE_LOCKED failure code on the second active
    // project): the composed action and object cells against the
    // world's own facts and the shipped en copy.
    const beta = mockState()
      .projects.filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)[1]!
    const coded = wrapper.findAll('tbody tr').find((row) => row.find('.act-code').exists())!
    expect(atName(coded.get('.act-action'))).toBe('Sync Project sync E_FILE_LOCKED')
    expect(coded.get('.act-type[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.act-type[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(coded.get('.act-type[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.act-type[aria-hidden="true"]').text()).toBe('Sync')
    expect(
      coded.get('.act-action > span[aria-hidden="true"]:not(.act-type):not(.act-code)').isVisible(),
    ).toBe(true)
    expect(
      coded.get('.act-action > span[aria-hidden="true"]:not(.act-type):not(.act-code)').classes(),
    ).not.toContain('visually-hidden')
    expect(
      coded.get('.act-action > span[aria-hidden="true"]:not(.act-type):not(.act-code)').classes(),
    ).not.toContain('hidden')
    expect(
      coded.get('.act-action > span[aria-hidden="true"]:not(.act-type):not(.act-code)').text(),
    ).toBe('Project sync')
    expect(coded.get('.act-code[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.act-code[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(coded.get('.act-code[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.act-code[aria-hidden="true"]').text()).toBe('E_FILE_LOCKED')
    expect(atName(coded.get('.act-object'))).toBe(`${beta.name} /repos/beta/AGENTS.md`)
    expect(coded.get('.act-object > span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.act-object > span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(coded.get('.act-object > span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.act-object > span[aria-hidden="true"]').text()).toBe(beta.name)
    expect(coded.get('.act-path[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.act-path[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(coded.get('.act-path[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.act-path[aria-hidden="true"]').text()).toBe('/repos/beta/AGENTS.md')
    expect(atName(coded.get('.hist-op-cell'))).toBe('error')
    expect(coded.get('.act-res[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.act-res[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(coded.get('.act-res[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.act-res[aria-hidden="true"]').text()).toBe('error')
    // The time cell names itself with the very string it shows.
    expect(coded.get('.hist-when span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(coded.get('.hist-when span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(coded.get('.hist-when span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(coded.get('.hist-when span[aria-hidden="true"]').text()).toBe(
      atName(coded.get('.hist-when')),
    )
  })
})

describe('ActivityDialog — the event-based waits invariant (D-577)', () => {
  // The path rides a parameter, not a literal: vite statically
  // rewrites `new URL('<literal>', import.meta.url)` into an asset
  // import whose URL is not a file URL at runtime (the
  // "URL must be of scheme file" failure), while a variable
  // argument stays untouched — the same indirection the source pins
  // in theme.spec.ts / project-palette.spec.ts use.
  const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')

  it('the file holds no wall-clock timer shape in any wait', () => {
    // The invariant, pinned structurally: every wait in this file is
    // a settled-state predicate on queue yields (`flushPromises`'s
    // check-phase hop — Node `setImmediate` here) or a microtask, and
    // the clock is fake `Date` only. Reintroducing a timing window —
    // the T-651 mutation — reddens THIS pin deterministically, with
    // no load profile needed. The per-line scan names each offending
    // line, and the net covers direct, member (`window.setTimeout`)
    // and optional-call (`setTimeout?.`) call shapes; aliasing and
    // bracket access (`const t = setTimeout`, `globalThis['setTimeout']`)
    // stay outside its reach — review r2 P3 records that boundary.
    // A documented call shape in a comment trips the pin
    // deliberately (over-trigger beats a silent pass).
    const source = readSource('./ActivityDialog.spec.ts')
    const hits: string[] = []
    source.split('\n').forEach((line, index) => {
      if (/\b(?:setTimeout|setInterval|setImmediate)\s*\??\s*\(/.test(line)) {
        hits.push(`${index + 1}: ${line.trim()}`)
      }
    })
    expect(hits).toEqual([])
  })
})
