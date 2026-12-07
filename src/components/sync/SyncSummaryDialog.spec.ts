// The live sync summary window's spec (T-203, OUT-009, MAIN-024…031,
// UI-002, UI-011; D-357): the window's battery over the REAL mock IPC
// (the vitest backend — VITE_IPC_MOCK=1 in vite.config.ts's test.env),
// in the UnsyncedChangesDialog.spec harness idiom: a fresh Pinia and
// world per test, the fixture world's verdict set owned per test (the
// store.spec cleanVerdicts posture), the run staged through the store's
// real `run()` (the run's own answer is the summary's source) or read
// cold through `load()` (the sync_last_result reader).
//
// What the battery pins (each falsifiable against a spec literal, the
// mock world's own facts, or OUT-009's AC — never a mirror of the
// implementation):
//
// 1. THE AC (OUT-009): over a mixed-verdict run every active project
//    renders exactly once, each in exactly one status, and the four
//    counter chips equal the run's counted cells (the wire's summary —
//    MAIN-024's "exactly the run row's per-status cells").
// 2. THE BADGE (reading 2): the verdict's own §6.2 word with its short
//    explanation — success, partial, failed, and aborted with
//    `not_started` rows; the failed run must not read as "partial".
// 3. UI-011: the skipped/failed rows carry the E_* code and the
//    what-to-do hint (the table battery owns the hint text; this one
//    pins the pairing over real wire rows).
// 4. THE READS (reading 9): the cold-start sync_last_result read
//    renders the stored attempt; a cold store loads ITSELF on mount;
//    `noRuns` renders the honest note; a failed load with nothing to
//    render presents its envelope and never the note over it.
// 5. THE JOIN (reading 6): a project archived after the run renders
//    the honest fallback label and never vanishes.
// 6. THE BACKUP NO-WRITE LINE (T-204, BKP-005/S10, D-363): a cold
//    backup-aborted read states "no project file was changed" beside
//    the code chip; a write-phase failure or a no-code stop renders
//    none (the line would lie there).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SyncSummaryDialog from './SyncSummaryDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import { mockAppError } from '../../ipc/mock/errors'
import { ipc } from '../../ipc'
import { ERROR_ACTION_GROUPS } from '../app-error-actions'
import { useSyncStore } from '../../stores/sync/store'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A small pinned world: 4 projects (the last archived), a few rows. */
const PROFILE: FixtureProfile = {
  seed: 41,
  projects: 4,
  instructions: 4,
  headings: 1,
  assignments: 4,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 1,
}

// ---------------------------------------------------------------------------
// World staging (the cleanVerdicts posture) and helpers.
// ---------------------------------------------------------------------------

/** The mock's active rows, in `sort_order` — the run's order. */
function activeRows(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** Every active row writable: no skip, no gate, no phase-3 refusal. */
function stageWritable(): void {
  for (const row of activeRows()) {
    row.available = true
    row.unavailableReason = null
    row.targetMatchesBuild = false
    row.emptyBuildOverNonEmptyFile = false
    row.writeFails = false
  }
}

/** Revives the profile's archived row (the T-200 spec posture) — the
 * AC world needs four active projects for its four statuses. */
function reviveArchived(): void {
  const archived = mockState().projects.find((row) => row.state === 'archived')
  expect(archived).toBeDefined()
  archived!.state = 'active'
  stageWritable()
}

/** The mixed AC world: written, unchanged, skipped, failed — one each. */
function stageFourStatuses(): void {
  reviveArchived()
  const rows = activeRows()
  rows[1]!.targetMatchesBuild = true // unchanged (skip_identical defaults true)
  rows[2]!.available = false // skipped: E_PROJECT_UNAVAILABLE
  rows[3]!.writeFails = true // failed: E_WRITE_FAILED
}

const mounted: VueWrapper[] = []

beforeEach(() => {
  resetMockState(PROFILE)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** The staged verdict sets live above; the cold-read stubs here. */

/** A Serialize-shape completed arm the cold-start read answers (the
 * helper behind the run-note pins; every member stated). */
function coldCodedRead(
  verdict: 'aborted' | 'failed' | 'interrupted',
  errorCode: string | null,
  details: string | null,
): Extract<import('../../ipc/contract').SyncLastResultWire, { outcome: 'completed' }> {
  return {
    outcome: 'completed',
    summary: {
      run_id: '0197c0b1-0aaa-7000-8000-000000007000',
      verdict,
      started_at: '2026-11-17T12:00:00.000Z',
      finished_at: '2026-11-17T12:00:09.000Z',
      projects_total: 1,
      projects_written: 0,
      projects_unchanged: 0,
      projects_skipped: 0,
      projects_failed: 0,
      details,
      projects: [
        {
          project_id: activeRows()[0]!.id,
          status: 'not_started',
          target_path: null,
          error_code: null,
          error_message: null,
        },
      ],
    },
    error_code: errorCode,
  }
}

/** A fresh Pinia with THE store instance the dialog will consume —
 * the same pinia rides the mount (the T-200 harness rule: the test
 * reaches THE store the dialog consumes). */
function createStore(): {
  pinia: ReturnType<typeof createPinia>
  store: ReturnType<typeof useSyncStore>
} {
  const pinia = createPinia()
  setActivePinia(pinia)
  return { pinia, store: useSyncStore() }
}

/**
 * Mounts the OPEN dialog attached to the document (BaseModal's focus
 * work wants a connected element), over the GIVEN pinia. With `load`
 * (the default) the sync store is loaded first — the T-200 harness
 * posture; with `load: false` the mount sees the store exactly as the
 * caller left it (a cold store exercises the window's own mount load).
 */
async function mountDialog(
  pinia: ReturnType<typeof createPinia>,
  options: { load?: boolean } = {},
): Promise<VueWrapper> {
  const store = useSyncStore(pinia)
  if (options.load !== false) await store.load()
  const dialog: Dialog<void, 'close'> = useDialog()
  dialog.show(undefined)
  const wrapper = mount(SyncSummaryDialog, {
    attachTo: document.body,
    props: { dialog },
    global: { plugins: [pinia, i18n] },
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

/** The rendered rows' (project, status word) pairs, in render order,
 * read through the project cell's parity name span (D-492/T-571 — the
 * cell's textContent carries the pair twice). */
function renderedRows(wrapper: VueWrapper): { project: string; status: string }[] {
  return wrapper.findAll('tbody tr').map((row) => ({
    project: row.get('.ss-proj .visually-hidden').text(),
    status: row.find('.ss-st').text(),
  }))
}

/** The block's AT-read string — its visually-hidden name span's
 * content. The span must stay visible to AT: a doubly-hidden span
 * (aria-hidden ON the name span) would silence the block while every
 * text read still passes — guarded here (the D-492 r1 P2-2 lesson;
 * review r1 P3-1). */
function atName(block: DOMWrapper<Element> | Omit<DOMWrapper<Element>, 'exists'>): string {
  const span = block.get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

/** The four counter chips' numbers, in DOM order (written…failed). */
function renderedCounts(wrapper: VueWrapper): number[] {
  return wrapper.findAll('.ss-count strong').map((chip) => Number(chip.text()))
}

/** The outcome badge's word and the note beside it. */
function renderedBadge(wrapper: VueWrapper): { badge: string; note: string } {
  return {
    badge: wrapper.find('.ss-run-badge').text(),
    note: wrapper.find('.ss-subtitle > span:last-child').text(),
  }
}

// ---------------------------------------------------------------------------
// 1. The AC: every project exactly one status; chips = the counted cells
// ---------------------------------------------------------------------------

describe('SyncSummaryDialog statuses (OUT-009, MAIN-024)', () => {
  it('renders every project exactly once over a mixed run, chips equal to the run cells', async () => {
    stageFourStatuses()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    const world = activeRows()
    const rendered = renderedRows(wrapper)
    // Exactly one row per active project, each with one status — the
    // tallies are the test's own arithmetic over the world's verdicts.
    expect(rendered).toHaveLength(world.length)
    expect(rendered.map((row) => row.project)).toEqual(world.map((row) => row.name))
    const tallies: Record<string, number> = {}
    for (const row of rendered) tallies[row.status] = (tallies[row.status] ?? 0) + 1
    expect(tallies).toEqual({ written: 1, unchanged: 1, skipped: 1, failed: 1 })

    // The chips are the run row's counted cells — the wire's own
    // summary numbers (the mock's one-run memory), never a recount.
    const served = mockState().lastSyncRun!.summary
    expect(renderedCounts(wrapper)).toEqual([
      served.projects_written,
      served.projects_unchanged,
      served.projects_skipped,
      served.projects_failed,
    ])
  })

  it('renders a project the columns lost with the fallback label, still exactly once (reading 6)', async () => {
    stageWritable()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()

    // Archive one active project after the run; the fresh read's
    // columns no longer hold it, the stored summary still lists it.
    const world = activeRows()
    const gone = mockState().projects.find((row) => row.id === world[0]!.id)!
    gone.state = 'archived'
    await store.load()

    const wrapper = await mountDialog(pinia, { load: false })
    const rendered = renderedRows(wrapper)
    expect(rendered).toHaveLength(world.length)
    expect(rendered[0]).toEqual({ project: 'Archived project', status: 'written' })
    expect(rendered.slice(1).map((row) => row.project)).toEqual(
      world.slice(1).map((row) => row.name),
    )
  })

  it('a stood-down join renders the neutral label — no active project is mislabelled archived (round-1 P2-2)', async () => {
    stageWritable()
    // The run happened in another store generation; THIS store's load
    // meets a failed projects read (the sync reads succeed), so the
    // join stands down (the store's `joinFailed`) while the summary
    // still installs.
    const previous = createStore()
    await previous.store.load()
    await previous.store.run()

    const real = ipc.commands.projectsList
    ipc.commands.projectsList = () =>
      Promise.reject(mockAppError('E_DB_LOCKED', 'errors.db_locked'))
    try {
      const fresh = createStore()
      await fresh.store.load()
      expect(fresh.store.joinFailed).toBe(true)
      expect(fresh.store.lastRun).not.toBeNull()
      const wrapper = await mountDialog(fresh.pinia, { load: false })

      const served = mockState().lastSyncRun!.summary
      const rendered = renderedRows(wrapper)
      expect(rendered).toHaveLength(served.projects.length)
      for (const row of rendered) expect(row.project).toBe('Unknown project')
    } finally {
      ipc.commands.projectsList = real
    }
  })
})

// ---------------------------------------------------------------------------
// 2. The badge: the verdict's own §6.2 word (reading 2)
// ---------------------------------------------------------------------------

describe('SyncSummaryDialog badge (MAIN-024, reading 2)', () => {
  it('a clean run renders "success" with its explanation', async () => {
    stageWritable()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    expect(renderedBadge(wrapper)).toEqual({
      badge: 'success',
      note: i18n.global.t('sync.outcomeNote.success'),
    })
  })

  it('a mixed run renders "partial" with its explanation', async () => {
    stageFourStatuses()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    expect(renderedBadge(wrapper)).toEqual({
      badge: 'partial',
      note: i18n.global.t('sync.outcomeNote.partial'),
    })
  })

  it('an all-fail run renders "failed", never the "partial" mislabel', async () => {
    stageWritable()
    for (const row of activeRows()) row.writeFails = true
    const { pinia, store } = createStore()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    expect(mockState().lastSyncRun!.summary.verdict).toBe('failed')
    expect(renderedBadge(wrapper)).toEqual({
      badge: 'failed',
      note: i18n.global.t('sync.outcomeNote.failed'),
    })
  })

  it('a cancelled run renders "aborted" and the undecided rows as "not started"', async () => {
    stageWritable()
    const { pinia, store } = createStore()
    await store.load()
    // The mock's run resets the latch at start, so the latch lands the
    // honest way — through `sync_cancel` while the run stands in its
    // live window (the store.spec idiom): the run stops with phase 1's
    // verdicts kept and the rest `not_started` (§9.4 phase 2 step 3).
    const runPromise = store.run()
    const cancel = await ipc.commands.syncCancel()
    expect(cancel.outcome).toBe('cancelled')
    const outcome = await runPromise
    expect(outcome.ok).toBe(true)

    const served = mockState().lastSyncRun!.summary
    expect(served.verdict).toBe('aborted')
    expect(served.projects.some((entry) => entry.status === 'not_started')).toBe(true)

    const wrapper = await mountDialog(pinia, { load: false })
    expect(renderedBadge(wrapper)).toEqual({
      badge: 'aborted',
      note: i18n.global.t('sync.outcomeNote.aborted'),
    })
    const rendered = renderedRows(wrapper)
    expect(rendered.filter((row) => row.status === 'not started')).toHaveLength(
      served.projects.filter((entry) => entry.status === 'not_started').length,
    )
  })
})

// ---------------------------------------------------------------------------
// 3. UI-011 over real wire rows: the code and the hint
// ---------------------------------------------------------------------------

describe('SyncSummaryDialog coded rows (UI-011)', () => {
  it('the skipped and failed rows carry their E_* code and a hint', async () => {
    stageFourStatuses()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    const world = activeRows()
    const skipRow = wrapper.findAll('tbody tr')[2]!
    const failRow = wrapper.findAll('tbody tr')[3]!
    expect(skipRow.get('.ss-proj .visually-hidden').text()).toBe(world[2]!.name)
    expect(skipRow.find('.ss-code').text()).toBe('E_PROJECT_UNAVAILABLE')
    expect(skipRow.find('.ss-hint').text()).not.toBe('')
    expect(failRow.find('.ss-code').text()).toBe('E_WRITE_FAILED')
    expect(failRow.find('.ss-hint').text()).not.toBe('')
    // The good rows carry neither.
    const goodRows = wrapper.findAll('tbody tr').slice(0, 2)
    for (const row of goodRows) {
      expect(row.find('.ss-code').exists()).toBe(false)
      expect(row.find('.ss-hint').exists()).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// 4. The reads: the cold-start reader, the self-load, the honest arms
// ---------------------------------------------------------------------------

describe('SyncSummaryDialog reads (reading 9)', () => {
  it('a cold open renders the stored attempt through the sync_last_result read', async () => {
    stageFourStatuses()
    // The run happened in ANOTHER store generation (the app restarted
    // into a world with a terminal run): the fresh store's load() is
    // the cold-start reader (D-217's completed arm).
    const previous = createStore()
    await previous.store.run()

    const fresh = createStore()
    const wrapper = await mountDialog(fresh.pinia)

    const served = mockState().lastSyncRun!.summary
    expect(renderedBadge(wrapper)).toEqual({
      badge: served.verdict,
      note: i18n.global.t(`sync.outcomeNote.${served.verdict}`),
    })
    expect(renderedRows(wrapper)).toHaveLength(served.projects.length)
  })

  it('a cold store loads ITSELF on mount and renders the world', async () => {
    stageWritable()
    // The run happened in another store; THIS store never loaded.
    const previous = createStore()
    await previous.store.run()

    const fresh = createStore()
    expect(fresh.store.loaded).toBe(false)
    const wrapper = await mountDialog(fresh.pinia, { load: false })
    await flushPromises()

    // The window's own mount load fetched the world; the summary
    // renders without any caller-arranged read.
    expect(fresh.store.loaded).toBe(true)
    expect(renderedBadge(wrapper).badge).toBe('success')
    expect(renderedRows(wrapper)).toHaveLength(activeRows().length)
  })

  it('noRuns renders the honest note, no table, no error region', async () => {
    const { pinia, store } = createStore()
    await store.load()
    const wrapper = await mountDialog(pinia, { load: false })

    expect(wrapper.get('.hist-empty .visually-hidden').text()).toBe('No sync has run yet.')
    // The twin too (review r1 P2-4): un-hiding it reds here. The twin
    // must stay VISIBLY rendered as well — hiding it (the hidden
    // attribute, an inline display:none, a hidden ancestor) leaves the
    // pair's visible half blank while the text read still passes (D-511
    // review r1 P3-2). Every parity-pair twin assertion in this file carries
    // the isVisible check beside it. The hide-by-class arm rides
    // beside it too (T-586): each twin's class list carries neither
    // visually-hidden nor hidden — visually-hidden hides through CSS
    // the unit environment never loads (the D-522 boundary), and
    // hidden is pinned as the sibling DOM hide name.
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').text()).toBe('No sync has run yet.')
    expect(wrapper.find('tbody tr').exists()).toBe(false)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
  })

  it('a failed load with nothing to render presents the envelope, never the note', async () => {
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.reject(mockAppError('E_DB_LOCKED', 'errors.db_locked'))
    try {
      const { pinia, store } = createStore()
      await store.load()
      const wrapper = await mountDialog(pinia, { load: false })

      expect(wrapper.find('.modal-error').exists()).toBe(true)
      expect(wrapper.find('.modal-error').text()).toContain('The database is busy')
      expect(wrapper.find('.hist-empty').exists()).toBe(false)
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('nothing claims while the window own cold read is in flight (round-1 P2-1)', async () => {
    stageWritable()
    // The run happened in another store generation; THIS store is cold
    // and its load is deferred: between the mount and the read's
    // answer the window must paint neither the empty note nor an
    // error — a claim nobody served yet.
    const previous = createStore()
    await previous.store.load()
    await previous.store.run()

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () => gate.then(() => real())
    try {
      const fresh = createStore()
      const wrapper = await mountDialog(fresh.pinia, { load: false })

      expect(fresh.store.loaded).toBe(false)
      expect(wrapper.find('.hist-empty').exists()).toBe(false)
      expect(wrapper.find('.modal-error').exists()).toBe(false)

      release()
      await flushPromises()
      // The settled read renders the summary.
      expect(wrapper.find('.ss-run-badge').text()).toBe('success')
      expect(wrapper.findAll('tbody tr').length).toBeGreaterThan(0)
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('a cold read of an interrupted attempt renders its badge and note (round-1 P3-1)', async () => {
    stageWritable()
    // The mock cannot produce `interrupted` (no crash to recover); the
    // wire can — the cold-start read serves a crash-recovered attempt's
    // row (the wire type's own sentence). Stub the read with the
    // completed arm the real backend answers.
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () => Promise.resolve(coldCodedRead('interrupted', null, null))
    try {
      const { pinia, store } = createStore()
      await store.load()
      const wrapper = await mountDialog(pinia, { load: false })

      expect(renderedBadge(wrapper)).toEqual({
        badge: 'interrupted',
        note: i18n.global.t('sync.outcomeNote.interrupted'),
      })
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('a cold read of a coded attempt renders the run-level E_* code, hint and details line (round-1 P2-3)', async () => {
    stageWritable()
    // The run-level facts exist only on the cold-start read's
    // completed arm (D-217): the run row's own §10 code and the §9.4
    // details cell. The stub carries both over an aborted attempt.
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(
        coldCodedRead('aborted', 'E_BACKUP_FAILED', 'cancelled by the user before the backups'),
      )
    try {
      const { pinia, store } = createStore()
      await store.load()
      const wrapper = await mountDialog(pinia, { load: false })

      // The run-level code chip + §10 hint beside the badge (UI-011's
      // code and what-to-do for the run-level error).
      const note = wrapper.find('.ss-run-note')
      expect(note.exists()).toBe(true)
      expect(note.find('.ss-code').text()).toBe('E_BACKUP_FAILED')
      expect(note.find('.ss-hint').text()).toBe(
        i18n.global.t(`errors.actions.${ERROR_ACTION_GROUPS.E_BACKUP_FAILED}`),
      )
      expect(note.find('.ss-details').text()).toBe('cancelled by the user before the backups')
      // The composed line's parity pair (D-492/T-571): the name span
      // carries code + hint + details joined; the visible members are
      // aria-hidden twins.
      expect(atName(note)).toBe(
        [
          'E_BACKUP_FAILED',
          i18n.global.t(`errors.actions.${ERROR_ACTION_GROUPS.E_BACKUP_FAILED}`),
          'cancelled by the user before the backups',
        ].join(' '),
      )
      expect(note.find('.ss-code-row[aria-hidden="true"]').exists()).toBe(true)
      expect(note.get('.ss-code-row[aria-hidden="true"]').isVisible()).toBe(true)
      expect(note.get('.ss-code-row[aria-hidden="true"]').classes()).not.toContain(
        'visually-hidden',
      )
      expect(note.get('.ss-code-row[aria-hidden="true"]').classes()).not.toContain('hidden')
      expect(note.get('.ss-details[aria-hidden="true"]').isVisible()).toBe(true)
      expect(note.get('.ss-details[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
      expect(note.get('.ss-details[aria-hidden="true"]').classes()).not.toContain('hidden')
      expect(note.get('.ss-details[aria-hidden="true"]').text()).toBe(
        'cancelled by the user before the backups',
      )
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('a code without a details line renders the chip alone; details without a code render the line alone (round-2 P3-3)', async () => {
    stageWritable()
    // The wire's two single-member arms (the failed run's coded abort
    // carries no details line; the D-25 gate-stop's details carry no
    // code — the mock's own aborted summary answers error_code null).
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(coldCodedRead('failed', 'E_BACKUP_FAILED', null))
    try {
      const { pinia, store } = createStore()
      await store.load()
      const codeOnly = await mountDialog(pinia, { load: false })
      const note = codeOnly.find('.ss-run-note')
      expect(note.exists()).toBe(true)
      expect(note.find('.ss-code').text()).toBe('E_BACKUP_FAILED')
      expect(note.find('.ss-hint').text()).not.toBe('')
      expect(note.find('.ss-details').exists()).toBe(false)
      codeOnly.unmount()
    } finally {
      ipc.commands.syncLastResult = real
    }

    const real2 = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(coldCodedRead('aborted', null, 'awaiting the empty-build confirmation'))
    try {
      const detailsOnly = await mountDialog(createStore().pinia, { load: false })
      const note = detailsOnly.find('.ss-run-note')
      expect(note.exists()).toBe(true)
      expect(note.find('.ss-code').exists()).toBe(false)
      expect(note.find('.ss-hint').exists()).toBe(false)
      expect(note.find('.ss-details').text()).toBe('awaiting the empty-build confirmation')
    } finally {
      ipc.commands.syncLastResult = real2
    }
  })
})

describe('SyncSummaryDialog backup no-write line (T-204, BKP-005/S10, D-363)', () => {
  it('a cold backup-aborted read states the no-write reassurance beside the code', async () => {
    stageWritable()
    // The real phase-2 abort shape: the run row `aborted` with
    // E_BACKUP_FAILED and the free-text details cell (the class-only
    // abort line — id, copy path, OS text; the structured BKP-005
    // fields live only on the live refusal's envelope).
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(
        coldCodedRead('aborted', 'E_BACKUP_FAILED', 'project abc: CopyFailed: refused'),
      )
    try {
      const { pinia } = createStore()
      await useSyncStore(pinia).load()
      const wrapper = await mountDialog(pinia, { load: false })

      // BKP-005/S10's fact, stated: no project file was changed. The
      // line reads through its parity name span (the doubled
      // textContent would carry the pair twice — D-492/T-571); the
      // twin is aria-hidden with the same string (review r1 P2-4).
      expect(wrapper.get('.ss-no-changes .visually-hidden').text()).toBe(
        i18n.global.t('errors.noChanges.backup'),
      )
      expect(wrapper.get('.ss-no-changes span[aria-hidden="true"]').isVisible()).toBe(true)
      expect(wrapper.get('.ss-no-changes span[aria-hidden="true"]').classes()).not.toContain(
        'visually-hidden',
      )
      expect(wrapper.get('.ss-no-changes span[aria-hidden="true"]').classes()).not.toContain(
        'hidden',
      )
      expect(wrapper.get('.ss-no-changes span[aria-hidden="true"]').text()).toBe(
        i18n.global.t('errors.noChanges.backup'),
      )
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('a write-phase failure renders no reassurance — files DID change there', async () => {
    stageWritable()
    // E_WRITE_FAILED is a phase-3 code: the write ran. The no-write
    // line would lie here — the negative half of the code gate.
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(coldCodedRead('failed', 'E_WRITE_FAILED', 'project abc: refused'))
    try {
      const { pinia } = createStore()
      await useSyncStore(pinia).load()
      const wrapper = await mountDialog(pinia, { load: false })

      expect(wrapper.find('.ss-code').text()).toBe('E_WRITE_FAILED')
      expect(wrapper.find('.ss-no-changes').exists()).toBe(false)
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('a no-code stop renders no reassurance (the gate-stop shape)', async () => {
    stageWritable()
    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.resolve(coldCodedRead('aborted', null, 'awaiting the empty-build confirmation'))
    try {
      const { pinia } = createStore()
      await useSyncStore(pinia).load()
      const wrapper = await mountDialog(pinia, { load: false })

      expect(wrapper.find('.ss-no-changes').exists()).toBe(false)
    } finally {
      ipc.commands.syncLastResult = real
    }
  })
})

describe('SyncSummaryDialog parity pairs (D-492, T-571)', () => {
  it('the subtitle line and the counter chips name themselves through the pairs', async () => {
    // The walk's convicted prose/status class (D-485 fact 3): bare
    // block text exposes empty on the WebKitGTK bridge. The composed
    // subtitle (the verdict word and its explanation) single-sources
    // its string through the subtitleLine computed; each counter chip
    // names itself through its own composed pair. The twins are
    // aria-hidden — a healthy engine reads each block once.
    stageWritable()
    const { pinia, store } = createStore()
    await store.load()
    await store.run()
    const wrapper = await mountDialog(pinia, { load: false })

    const subtitle = wrapper.get('p.ss-subtitle')
    const note = i18n.global.t('sync.outcomeNote.success')
    expect(atName(subtitle)).toBe(`success ${note}`)
    expect(subtitle.get('.ss-run-badge[aria-hidden="true"]').isVisible()).toBe(true)
    expect(subtitle.get('.ss-run-badge[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(subtitle.get('.ss-run-badge[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(subtitle.get('.ss-run-badge[aria-hidden="true"]').text()).toBe('success')
    expect(subtitle.get('span[aria-hidden="true"]:not(.ss-run-badge)').isVisible()).toBe(true)
    expect(subtitle.get('span[aria-hidden="true"]:not(.ss-run-badge)').classes()).not.toContain(
      'visually-hidden',
    )
    expect(subtitle.get('span[aria-hidden="true"]:not(.ss-run-badge)').classes()).not.toContain(
      'hidden',
    )
    expect(subtitle.get('span[aria-hidden="true"]:not(.ss-run-badge)').text()).toBe(note)

    const chips = wrapper.findAll('.ss-count')
    // The world's three active rows all write (stageWritable); the
    // tallies are the run's counted cells.
    expect(chips.map((chip) => atName(chip))).toEqual([
      'Written 3',
      'Unchanged 0',
      'Skipped 0',
      'Failed 0',
    ])
    expect(
      chips.every((chip) => chip.get('span[aria-hidden="true"]:not(.visually-hidden)').isVisible()),
    ).toBe(true)
    // The twin selector excludes .visually-hidden itself, so that arm
    // is selector-guaranteed here (a classed twin would not match —
    // the guard's get throws); the hidden name stays pinned.
    expect(
      chips.flatMap((chip) => chip.get('span[aria-hidden="true"]:not(.visually-hidden)').classes()),
    ).not.toContain('hidden')
    expect(
      chips.map((chip) => chip.get('span[aria-hidden="true"]:not(.visually-hidden)').text()),
    ).toEqual(['Written', 'Unchanged', 'Skipped', 'Failed'])
    for (const chip of chips) {
      expect(chip.find('strong[aria-hidden="true"]').exists()).toBe(true)
      expect(chip.get('strong[aria-hidden="true"]').isVisible()).toBe(true)
      expect(chip.get('strong[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
      expect(chip.get('strong[aria-hidden="true"]').classes()).not.toContain('hidden')
    }
    // The chips' numbers equal the run cells (the existing battery's
    // oracle, re-read through the aria-hidden strongs).
    expect(renderedCounts(wrapper)).toEqual([
      wrapper.findAll('tbody tr').filter((row) => row.find('.ss-st--written').exists()).length,
      wrapper.findAll('tbody tr').filter((row) => row.find('.ss-st--unchanged').exists()).length,
      wrapper.findAll('tbody tr').filter((row) => row.find('.ss-st--skipped').exists()).length,
      wrapper.findAll('tbody tr').filter((row) => row.find('.ss-st--failed').exists()).length,
    ])
  })
})
