// The sync store's unit spec (T-155; the card's done-when: "юнит-
// тесты store на моках событий"). Vitest runs against the mock IPC
// backend (vite.config.ts's env), so `ipc.commands` IS the mock here.
// The THREE event seams are driven the way the store consumes them
// (the T-153 idiom): `sync://progress` through the real mock bus's
// accessor (the mock's `syncRun` streams the mirror since D-407 —
// the same accessor the shell's wiring consumes, T-455),
// `state://dirty` through the real mock
// emitter (`mockEvents.stateDirty` — the source landed, T-423: the
// dirty-recalc twin's pass publishes and the store folds the wire
// vocabulary end to end) beside hand-rolled strictly-typed buses over
// the SAME payload type where a test needs controlled emissions of
// shapes the mock world cannot produce yet (the events module's own
// pattern), and `sync://close-confirmation` (T-205/D-369)
// through the real mock bus's accessor (the accessor exists, no
// runtime source: the emitting backend is the close interception,
// D-219).
//
// The oracles: the mock world's rows and the run stand-in's memory
// (the tests state the facts directly — the §5.7 posture), the wire
// docs' fold contracts (absolute dirty verdicts; the D-25 gate's
// already-terminal row; MAIN-027's success-only stamp rule), the
// mock's `exitConfirmed` latch and the command spies (the
// close-confirmation arms), and the mapper spec's already-pinned
// tables.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ipc } from '../../ipc'
import { formatDateTime } from '../../date'
import type {
  DirtyEventWire,
  SyncCancelOutcomeWire,
  SyncRunOutcomeWire,
  SyncRunSummaryWire,
  SyncStatusWire,
} from '../../ipc/contract'
import { mockCommands } from '../../ipc/mock/commands'
import { busEvent, createEventBus, mockEventBus, mockEvents } from '../../ipc/mock/events'
import { mockAppError } from '../../ipc/mock/errors'
import {
  mockState,
  resetMockState,
  runMockDirtyRecalc,
  type MockProjectRow,
} from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useProjectsStore } from '../projects/store'
import { useSyncStore, type DirtyEvents } from './store'

/** A small pinned world: 4 projects (last one archived), 3 instructions. */
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 4,
  instructions: 3,
  headings: 1,
  assignments: 5,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 2,
}

/**
 * A hand-rolled `state://dirty` bus for tests that need controlled
 * emissions of payloads the mock world cannot produce through its own
 * pass (a ghost id, an out-of-order diff). The real mock emitter
 * exists since T-423 — `mockEvents.stateDirty`, driven end to end by
 * the fold test below — so this helper is a mechanics tool, not a
 * stand-in for a missing accessor.
 */
function makeDirtyBus(): DirtyEvents & { emit: (payload: DirtyEventWire) => void } {
  const bus = createEventBus<{ 'state://dirty': DirtyEventWire }>()
  const accessor = busEvent(bus, 'state://dirty')
  return { onDirtyChange: accessor.on, emit: (payload) => accessor.emit(payload) }
}

/** The mock's active rows, in `sort_order` — the expected column order. */
function activeRowsInOrder(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** A Serialize-shape run summary for the stand-in's one-run memory. */
function wireSummaryFor(
  overrides: Partial<SyncRunSummaryWire> & Pick<SyncRunSummaryWire, 'run_id' | 'verdict'>,
): SyncRunSummaryWire {
  return {
    started_at: '2026-11-17T12:00:00.000Z',
    finished_at: '2026-11-17T12:00:09.000Z',
    projects_total: 0,
    projects_written: 0,
    projects_unchanged: 0,
    projects_skipped: 0,
    projects_failed: 0,
    details: null,
    projects: [],
    ...overrides,
  }
}

/**
 * States the world's verdict flags from zero: the fixture generator
 * seeds mixed §5.7 markings by design, and a test that asserts a
 * specific dirty set must OWN the whole verdict set, not diff against
 * a hidden baseline (the §5.7 posture, completed).
 */
function cleanVerdicts(): void {
  for (const row of mockState().projects) {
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
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  // A spy on the facade restores; and the progress bus is a module
  // SINGLETON — a store subscription leaking past a test would
  // double-apply later emissions, so the empty-bus invariant is
  // pinned, not assumed.
  vi.restoreAllMocks()
  expect(mockEventBus.listenerCount()).toBe(0)
})

// ---------------------------------------------------------------------------
// load — the two reads and the join
// ---------------------------------------------------------------------------

describe('useSyncStore.load', () => {
  it('serves the pre-first-sync panel honestly (no runs, nothing dirty, idle)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    expect(store.loaded).toBe(false)
    await store.load()
    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    expect(store.lastSuccessAt).toBeNull()
    expect(store.lastSuccessAtLabel).toBeNull()
    expect(store.lastAttemptPartial).toBe(false)
    expect(store.lastRun).toBeNull()
    expect(store.dirtyCount).toBe(0)
    expect(store.dirtyRows).toEqual([])
  })

  it('initializes the dirty set from the projects store columns — cold store loaded first', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    rows[2].dirty = true
    const projects = useProjectsStore()
    const store = useSyncStore()
    // The projects store is COLD: the sync load triggers its read (a
    // plain read, safe during a sync) before the join.
    await store.load()
    expect(projects.loaded).toBe(true)
    expect(store.dirtyCount).toBe(2)
    expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[0].id, rows[2].id])
    expect(store.dirtyRows.map((row) => row.name)).toEqual([rows[0].name, rows[2].name])
  })

  it('installs the remembered run from sync_last_result (the cold-start summary)', async () => {
    cleanVerdicts()
    // The tests state the world directly: the stand-in's one-run memory
    // (the §5.7 posture — the mock run is not needed to pin the read).
    const rows = activeRowsInOrder()
    mockState().lastSyncRun = {
      summary: {
        run_id: 'run-1',
        verdict: 'partial',
        started_at: '2026-11-17T12:00:00.000Z',
        finished_at: '2026-11-17T12:00:09.000Z',
        projects_total: 3,
        projects_written: 2,
        projects_unchanged: 0,
        projects_skipped: 1,
        projects_failed: 0,
        details: null,
        projects: rows.map((row, index) => ({
          project_id: row.id,
          status: index === 2 ? 'skipped' : 'written',
          target_path: `/repos/${row.name}/AGENTS.md`,
          error_code: index === 2 ? 'E_PROJECT_UNAVAILABLE' : null,
          error_message: index === 2 ? 'folder unavailable' : null,
        })),
      },
      errorCode: null,
    }
    const store = useSyncStore()
    await store.load()
    expect(store.lastRun?.runId).toBe('run-1')
    expect(store.lastRun?.verdict).toBe('partial')
    expect(store.lastRun?.counts).toEqual({
      total: 3,
      written: 2,
      unchanged: 0,
      skipped: 1,
      failed: 0,
    })
    expect(store.lastRun?.rows[2].errorCode).toBe('E_PROJECT_UNAVAILABLE')
    expect(store.lastRun?.errorCode).toBeNull()
    // The partial fact rides the status read (the newest terminal run's
    // verdict — the same row the summary came from).
    expect(store.lastAttemptPartial).toBe(true)
  })

  it('clears the summary when no terminal run exists (the noRuns state)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    expect(store.lastRun).toBeNull()
  })

  it('records the §7.10 envelope on failure and keeps the last good state', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const goodIds = store.dirtyRows.map((row) => row.id)

    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'syncStatus').mockRejectedValue(rejection)
    await store.load()
    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(true)
    // The envelope's CONTENT is the contract (the store proxy hands a
    // reactive twin, not the caught object — identity is not it).
    expect(store.loadError).toStrictEqual(rejection)
    // A stale truth beats no truth.
    expect(store.dirtyRows.map((row) => row.id)).toEqual(goodIds)
  })

  it('fails when EITHER read fails — sync_last_result refused is a failed load', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'syncLastResult').mockRejectedValue(rejection)
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
  })

  it('marks a non-envelope rejection as a failure without pretending it is one', async () => {
    const store = useSyncStore()
    vi.spyOn(ipc.commands, 'syncStatus').mockRejectedValue(new Error('boom'))
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('does not present a two-field impostor as the envelope — params must hold', async () => {
    const store = useSyncStore()
    vi.spyOn(ipc.commands, 'syncStatus').mockRejectedValue({
      code: 'E_DB_CORRUPT',
      message_key: 'error.db.corrupt',
    })
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('retires the stale live state when the read says the flag is down', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    // A stale live region from an earlier era (a folded event whose run
    // ended before any read reconciled): the read IS the truth about
    // the flag — the region retires with it.
    store.$patch({ isRunning: true })
    await store.load()
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// the sync://progress seam
// ---------------------------------------------------------------------------

describe('useSyncStore progress folding (the sync://progress seam)', () => {
  it('folds a progress event into the live region and flips the flag', async () => {
    const store = useSyncStore()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 2, total: 5 })
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 2, total: 5 })
    store.stopProgressWatching()
  })

  it('replaces the progress wholesale — one event, one scale per run', async () => {
    const store = useSyncStore()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'preflight', done: 1, total: 5 })
    mockEvents.syncProgress.emit({ phase: 'backups', done: 3, total: 5 })
    expect(store.progress).toEqual({ phase: 'backups', done: 3, total: 5 })
    store.stopProgressWatching()
  })

  it('buffers a mid-load event and replays it over the installed status', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // The ORIGINAL captured BEFORE the spy — the gate's continuation
    // must call the real read, not re-enter the mock implementation
    // (a self-referencing spy is an endless microtask chain — D-272).
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    // The event fires while the read is in flight: newer than the
    // is_running:false snapshot the read will install — the store must
    // not lose it, and it must win over the install.
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 3 })
    expect(store.progress).toBeNull()
    release()
    await loadPromise
    expect(store.progress).toEqual({ phase: 'write', done: 1, total: 3 })
    expect(store.isRunning).toBe(true)
    store.stopProgressWatching()
  })

  it('keeps the live region over a mid-run read (is_running:true retires nothing)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 3 })
    // A read while the run IS live (the mock's flag guard answers
    // is_running:true): the install must not blank the region.
    mockState().syncing = true
    await store.load()
    mockState().syncing = false
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 1, total: 3 })
    store.stopProgressWatching()
  })

  it('unsubscribes on stop and replaces on re-watch (one listener at a time)', () => {
    const store = useSyncStore()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    expect(mockEventBus.listenerCount()).toBe(1)
    store.stopProgressWatching()
    expect(mockEventBus.listenerCount()).toBe(0)
    // A second stop is the converging no-op.
    store.stopProgressWatching()
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('stops folding after the unsubscribe — an emit is a silent no-op', () => {
    const store = useSyncStore()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    store.stopProgressWatching()
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.progress).toBeNull()
    expect(store.isRunning).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// the state://dirty seam
// ---------------------------------------------------------------------------

describe('useSyncStore dirty folding (the state://dirty seam)', () => {
  it('folds a diff over the read-backed set: admit and remove by id', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useSyncStore()
    await store.load()
    // The oracle swap (T-423): the diffs ride the REAL mock emitter —
    // the dirty-recalc twin's full pass over the world publishes on
    // `mockEvents.stateDirty`, and the store folds it through the same
    // `DirtyEvents` seam the facade serves (the backend-injection
    // chain: world → pass → emitter → fold). The oracles stay the
    // wire's own fold contracts (absolute verdicts, admit/remove by
    // id), not a mirror of the pass.
    store.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    try {
      rows[1].dirty = true
      runMockDirtyRecalc()
      expect(store.dirtyCount).toBe(2)
      expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[0].id, rows[1].id])

      rows[0].dirty = false
      runMockDirtyRecalc()
      expect(store.dirtyCount).toBe(1)
      expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[1].id])
    } finally {
      // Subscribed on the module-global bus: a failing assertion must
      // not leak the listener into the next test (the same finally
      // idiom as the e2e wiring test below).
      store.stopDirtyWatching()
    }
  })

  it('folds the after-sync cleanings through the emitters: a run clears the pill without a reload', async () => {
    // The T-423 wiring, end to end at the consumer: the mock run
    // clears the written rows' verdicts and publishes the cleanings on
    // the emitters (the after-sync passes inside `syncRun`), and the
    // store folds them live through the seams — no reload runs, the
    // pill tracks the run on the wire alone.
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    rows[1].dirty = true
    // The verdicts are STAGED observed (the dirty-recalc pass with no
    // subscribers — the session history the real service guarantees:
    // the startup and commit passes ran before the sync). Against the
    // clean baseline an unobserved dirty verdict vanishing under a run
    // is honestly silent — the clearing publishes only against a
    // recorded true.
    runMockDirtyRecalc()
    const store = useSyncStore()
    await store.load()
    expect(store.dirtyCount).toBe(2)
    store.watchDirty({ onDirtyChange: mockEvents.stateDirty.on })
    try {
      const outcome = await store.run()
      expect(outcome.ok).toBe(true)

      expect(store.dirtyCount).toBe(0)
      expect(store.dirtyRows).toEqual([])
    } finally {
      // Subscribed on the module-global bus: a failing assertion must
      // not leak the listener into the next test (the empty-bus
      // invariant is the file-wide afterEach net — a leak here would
      // misattribute every later failure).
      store.stopDirtyWatching()
    }
  })

  it('an id the columns do not hold joins the set but yields no row and no count (the benign race)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    dirty.emit({ changes: [{ project_id: 'ghost-id', dirty: true }] })
    // The pill counts RENDERABLE rows (MAIN-024's pill opens MAIN-026's
    // dialog — one number, one list): an id the columns do not hold —
    // archived since, the backend's no-emit pruning — stays in the set
    // but counts nothing, or the pill would inflate forever.
    expect(store.dirtyCount).toBe(0)
    expect(store.dirtyRows).toEqual([])
    store.stopDirtyWatching()
  })

  it('buffers a mid-load diff and replays it over the re-derived set', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useSyncStore()
    await store.load()
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    // The diff fires while the read is in flight: newer than the
    // snapshot the read re-derives the set from — never lost.
    dirty.emit({ changes: [{ project_id: rows[1].id, dirty: true }] })
    expect(store.dirtyCount).toBe(1)
    release()
    await loadPromise
    expect(store.dirtyCount).toBe(2)
    expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[0].id, rows[1].id])
    store.stopDirtyWatching()
  })

  it('gates overlapping reads: a diff mid-flight survives both installs', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const store = useSyncStore()
    await store.load()
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve
    })
    // Same trap as the single-gate test: the continuations call the
    // ORIGINAL captured before the spy, each on its own gate (first
    // call → A, second → B).
    const realSyncStatus = mockCommands.syncStatus
    let call = 0
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(() => {
      call += 1
      const gate = call === 1 ? gateA : gateB
      return gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>
    })
    const loadA = store.load()
    const loadB = store.load()
    dirty.emit({ changes: [{ project_id: rows[1].id, dirty: true }] })
    // A settles first: superseded — it must NOT drain the buffer onto
    // its own snapshot, because B's newer install would bury the fold.
    releaseA()
    await loadA
    expect(store.dirtyCount).toBe(0)
    releaseB()
    await loadB
    expect(store.dirtyCount).toBe(1)
    expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[1].id])
    store.stopDirtyWatching()
  })

  it('unsubscribes on stop; a post-stop emit is a silent no-op', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    store.stopDirtyWatching()
    dirty.emit({ changes: [{ project_id: 'x', dirty: true }] })
    expect(store.dirtyCount).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// the sync://close-confirmation seam (the close-during-sync ask, T-205)
// ---------------------------------------------------------------------------

describe('useSyncStore close-confirmation folding (the sync://close-confirmation ask)', () => {
  it('the ask folds into the pending fact; a second ask is the idempotent no-op', () => {
    const store = useSyncStore()
    expect(store.closeConfirmationPending).toBe(false)
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(true)
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(true)
    store.stopCloseConfirmationWatching()
  })

  it('a second watch replaces the first (one listener), and stop leaves no ghost', () => {
    const store = useSyncStore()
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(true)
    store.dismissCloseConfirmation()
    expect(store.closeConfirmationPending).toBe(false)
    // The replacement: the new subscription answers (and the old
    // handle was stopped first, or this emit would apply twice — the
    // idempotent fold would hide a doubled listener, so the count
    // assertion below is the load-bearing half).
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(true)
    // The no-ghost half: after the stop NOTHING answers — the fact
    // stays as the answers left it (false) over a fresh emit.
    store.dismissCloseConfirmation()
    store.stopCloseConfirmationWatching()
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(false)
    // The doubled-listener half of the replace pin: with the store
    // unsubscribed, a leak would keep this count above zero (the
    // afterEach's empty-bus invariant is the file-wide net; this
    // local count is the same fact pinned at the seam).
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('dismiss clears the fact and sends nothing', () => {
    const store = useSyncStore()
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(store.closeConfirmationPending).toBe(true)
    const confirmSpy = vi.spyOn(ipc.commands, 'syncConfirmExit')
    // Declining the ask is NOT cancelling the run (§9.4's ask is
    // about the exit): `sync_cancel` must stay untouched too — a
    // plausible confusion the mock's `nothingToCancel` no-op would
    // otherwise hide (round-1 P3-3).
    const cancelSpy = vi.spyOn(ipc.commands, 'syncCancel')
    store.dismissCloseConfirmation()
    expect(store.closeConfirmationPending).toBe(false)
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(cancelSpy).not.toHaveBeenCalled()
    store.stopCloseConfirmationWatching()
  })

  it('confirmExit answers the ask: sync_confirm_exit once, then the fact clears', async () => {
    const store = useSyncStore()
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    expect(mockState().exitConfirmed).toBe(false)
    const confirmSpy = vi.spyOn(ipc.commands, 'syncConfirmExit')
    await store.confirmExit()
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    // The mock latch IS the acceptance oracle: the command answered,
    // so the backend owns the wait-and-exit (D-219 point 3 — the
    // closing itself is not the frontend's to pin).
    expect(mockState().exitConfirmed).toBe(true)
    expect(store.closeConfirmationPending).toBe(false)
    store.stopCloseConfirmationWatching()
  })

  it('a rejected confirm leaves the ask standing (the wiring-bug arm)', async () => {
    const store = useSyncStore()
    store.watchCloseConfirmation({ onCloseConfirmation: mockEvents.syncCloseConfirmation.on })
    mockEvents.syncCloseConfirmation.emit(null)
    vi.spyOn(ipc.commands, 'syncConfirmExit').mockRejectedValue(new Error('wiring bug'))
    await expect(store.confirmExit()).rejects.toThrow('wiring bug')
    expect(store.closeConfirmationPending).toBe(true)
    store.stopCloseConfirmationWatching()
  })
})

// ---------------------------------------------------------------------------
// run — the lifecycle through the real mock arms (T-394)
// ---------------------------------------------------------------------------

describe('useSyncStore.run', () => {
  it('completes: the summary installs, the status facts fold, the live state resets', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // Stale live facts from a previous era: the completed fold resets them.
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 3 })
    expect(store.isRunning).toBe(true)

    const outcome = await store.run()
    store.stopProgressWatching()

    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    expect(outcome.summary.verdict).toBe('success')
    expect(outcome.summary.errorCode).toBeNull()
    expect(outcome.summary.rows).toHaveLength(3)
    expect(store.lastRun?.verdict).toBe('success')
    // MAIN-027: a success moves the derived last-success stamp to the
    // run's own finish — raw and display forms together.
    expect(store.lastSuccessAt).toBe(outcome.summary.finishedAt)
    expect(store.lastSuccessAtLabel).toBe(formatDateTime(store.lastSuccessAt as string))
    expect(store.lastAttemptPartial).toBe(false)
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
  })

  it('a partial attempt sets the partial fact and moves the success stamp never', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].available = false
    rows[0].unavailableReason = 'missing'
    const store = useSyncStore()
    await store.load()
    expect(store.lastSuccessAt).toBeNull()

    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    expect(outcome.summary.verdict).toBe('partial')
    expect(store.lastAttemptPartial).toBe(true)
    // §9.4 phase 4 step 4: a partial attempt moves the derived time never.
    expect(store.lastSuccessAt).toBeNull()
    expect(store.lastSuccessAtLabel).toBeNull()
  })

  it('the aborted arm (a latch inside the live window) answers the aborted summary', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // The mock's run resets the latch at start, so the latch lands the
    // honest way — through `sync_cancel` while the run stands in its
    // live window (the run body runs synchronously to its first await,
    // so the flag is already up when the next line executes).
    const runPromise = store.run()
    const cancel = await mockCommands.syncCancel()
    expect(cancel.outcome).toBe('cancelled')

    const outcome = await runPromise
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    expect(outcome.summary.verdict).toBe('aborted')
    expect(store.lastRun?.verdict).toBe('aborted')
    expect(store.lastAttemptPartial).toBe(false)
    expect(store.lastSuccessAt).toBeNull()
    expect(store.isRunning).toBe(false)
  })

  it('the D-25 gate: needsConfirmation returns the ids, resets the live state, and the gate-stop row becomes the summary', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()

    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(outcome.projectIds).toEqual([rows[0].id])
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    // The gate-stop's row is ALREADY terminal (the wire's own doc):
    // the re-read made it the stored summary, not the previous attempt.
    expect(store.lastRun?.verdict).toBe('aborted')
    expect(store.lastRun?.details).toContain('empty-build confirmation')
    expect(store.lastAttemptPartial).toBe(false)
  })

  it('confirming re-runs the command with confirm_empty — a full new run completes', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()
    const first = await store.run()
    expect(first.ok).toBe(true)
    if (!first.ok || first.kind !== 'needsConfirmation') return

    const second = await store.run(true)
    expect(second.ok).toBe(true)
    if (!second.ok || second.kind !== 'completed') return
    expect(second.summary.verdict).toBe('success')
    expect(store.lastRun?.verdict).toBe('success')
    expect(store.lastSuccessAt).not.toBeNull()
  })

  it('the gate stop falls the partial fact: the NEWEST terminal verdict is aborted, not a prior partial', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    // A partial attempt first (one skip, the rest written).
    rows[0].available = false
    rows[0].unavailableReason = 'missing'
    const store = useSyncStore()
    await store.load()
    const partial = await store.run()
    expect(partial.ok).toBe(true)
    expect(store.lastAttemptPartial).toBe(true)

    // Now a run stops on the D-25 gate: the newest terminal run is the
    // gate-stop's aborted row — §9.4 phase 4 step 4 reads the NEWEST
    // attempt, so the prior partial flag may not survive it.
    for (const row of mockState().projects) {
      row.available = true
      row.unavailableReason = null
    }
    rows[1].emptyBuildOverNonEmptyFile = true
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(store.lastAttemptPartial).toBe(false)
    expect(store.lastRun?.verdict).toBe('aborted')
  })

  it('a mapper throw on the run answer unwedges the optimistic flip (it propagates loudly, but the flag resets)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // A wire lie through the run arm: the mapper throws by design —
    // the rejection must escape AND the live state must reconcile.
    vi.spyOn(ipc.commands, 'syncRun').mockResolvedValue({
      outcome: 'completed',
      summary: {
        run_id: 'run-lie',
        verdict: 'won',
        started_at: '2026-11-17T12:00:00.000Z',
        finished_at: '2026-11-17T12:00:09.000Z',
        projects_total: 1,
        projects_written: 1,
        projects_unchanged: 0,
        projects_skipped: 0,
        projects_failed: 0,
        details: null,
        projects: [
          {
            project_id: 'p',
            status: 'written',
            target_path: '/repos/x/AGENTS.md',
            error_code: null,
            error_message: null,
          },
        ],
      },
    })
    await expect(store.run()).rejects.toThrow(
      'unknown sync run verdict (one of: success, partial, failed, aborted, interrupted)',
    )
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
  })

  it('a second start over a held flag refuses with E_SYNC_RUNNING and keeps the live state up', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // ANOTHER run holds the flag — the world stated directly (the §5.7
    // posture): the mock's own run body clears the latch and completes
    // inside the same microtask cascade, so a held window cannot be
    // observed from outside; the flag guard is what the refusal branch
    // reads, and the world is what states it.
    mockState().syncing = true

    const outcome = await store.run()
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error?.code).toBe('E_SYNC_RUNNING')
    // Another run holds the flag: the optimistic flip STAYS — the live
    // region's events keep folding (no undo).
    expect(store.isRunning).toBe(true)

    // The other run ends; the store reconciles through the read.
    mockState().syncing = false
    await store.load()
    expect(store.isRunning).toBe(false)
  })

  it('any other refusal undoes the optimistic state and returns the envelope', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'syncRun').mockRejectedValue(rejection)

    const outcome = await store.run()
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toStrictEqual(rejection)
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    // The last good state stands: no summary was clobbered.
    expect(store.lastRun).toBeNull()
  })

  it('a non-envelope run rejection marks no presentable error', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    vi.spyOn(ipc.commands, 'syncRun').mockRejectedValue(new Error('boom'))
    const outcome = await store.run()
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error).toBeNull()
    expect(store.isRunning).toBe(false)
  })

  it('E_SYNC_RUNNING: a fold during the refusal window is the newest fact — never a stale snapshot over it', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // The region carries a fact when the second start happens...
    mockEvents.syncProgress.emit({ phase: 'preflight', done: 0, total: 4 })
    // ...and ANOTHER run holds the flag (the world stated directly).
    mockState().syncing = true
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncRun = mockCommands.syncRun
    vi.spyOn(ipc.commands, 'syncRun').mockImplementation(
      () => gate.then(() => realSyncRun(null)) as Promise<never>,
    )
    const runPromise = store.run()
    // While the refusal is in flight, the LIVE run's event folds
    // (loading is down): it must survive the refusal's restore.
    mockEvents.syncProgress.emit({ phase: 'write', done: 2, total: 4 })
    release()
    const outcome = await runPromise
    mockState().syncing = false
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error?.code).toBe('E_SYNC_RUNNING')
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 2, total: 4 })
    store.stopProgressWatching()
  })

  it("E_SYNC_RUNNING with no fold during the window: the era's buffered payloads replay (they were the live run's)", async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // A payload buffered under a hung LOAD, then a refused run: the
    // refusal proves a live run holds the flag — the buffered payload
    // was that run's, not a superseded era's, and replays.
    let releaseLoad!: () => void
    const loadGate = new Promise<void>((resolve) => {
      releaseLoad = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => loadGate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    mockEvents.syncProgress.emit({ phase: 'backups', done: 1, total: 3 })
    expect(store.progress).toBeNull() // buffered under the hung load
    // ANOTHER run holds the flag before the second start: the run
    // refuses, and the era's payload is that live run's own.
    mockState().syncing = true
    const outcome = await store.run()
    mockState().syncing = false
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error?.code).toBe('E_SYNC_RUNNING')
    // The era's payload replayed — the region is not left blank.
    expect(store.progress).toEqual({ phase: 'backups', done: 1, total: 3 })
    releaseLoad()
    await loadPromise
    // The load settles SUPERSEDED (the run's era bumped the gate after
    // the load started): its install skips — the refusal arm's state is
    // what stands, flag up and region replayed. (The read-retires-stale
    // region rule is pinned in the load section.)
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'backups', done: 1, total: 3 })
    store.stopProgressWatching()
  })

  it('E_SYNC_RUNNING with nothing newer known: the suspended region returns', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    mockState().syncing = true
    const outcome = await store.run()
    mockState().syncing = false
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error?.code).toBe('E_SYNC_RUNNING')
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 1, total: 2 })
    store.stopProgressWatching()
  })

  it('a wire lie in the REFRESHED summary propagates loudly — it is not a load failure', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()
    vi.spyOn(ipc.commands, 'syncLastResult').mockResolvedValue({
      outcome: 'completed',
      error_code: null,
      summary: {
        run_id: 'run-lie',
        verdict: 'won',
        started_at: '2026-11-17T12:00:00.000Z',
        finished_at: '2026-11-17T12:00:09.000Z',
        projects_total: 1,
        projects_written: 1,
        projects_unchanged: 0,
        projects_skipped: 0,
        projects_failed: 0,
        details: null,
        projects: [
          {
            project_id: 'p',
            status: 'written',
            target_path: '/repos/x/AGENTS.md',
            error_code: null,
            error_message: null,
          },
        ],
      },
    })
    await expect(store.run()).rejects.toThrow(
      'unknown sync run verdict (one of: success, partial, failed, aborted, interrupted)',
    )
    // The mapper throw is a contract bug, not a read failure: no flags.
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    // The arm's own reset ran before the refresh — the flag is down.
    expect(store.isRunning).toBe(false)
  })

  it('a load settling during the gate-stop refresh is newer — the stale summary installs nothing', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()
    // The FIRST syncLastResult call is the run's refresh (the load
    // cannot start until the sentinel below fires); it gates — holding
    // the answer the memory carries NOW (the gate-stop's aborted row).
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncLastResult = mockCommands.syncLastResult
    let refreshCalled = false
    let refreshStarted!: () => void
    const refreshInFlight = new Promise<void>((resolve) => {
      refreshStarted = resolve
    })
    vi.spyOn(ipc.commands, 'syncLastResult').mockImplementation(async () => {
      if (!refreshCalled) {
        refreshCalled = true
        refreshStarted()
        // The STALE answer is captured NOW (the gate-stop's aborted
        // row, as the memory carries it at call time) and delivered
        // only after release — a hang holds the answer, not the read.
        const stale = await realSyncLastResult()
        await gate
        return stale
      }
      return realSyncLastResult()
    })
    const runPromise = store.run()
    await refreshInFlight
    // While the refresh hangs on the OLD answer, the world moves: the
    // memory now carries a different run. The load (call 2) reads the
    // NEW answer and installs — its generation is the newer one.
    mockState().lastSyncRun = {
      summary: wireSummaryFor({
        run_id: 'run-newer',
        verdict: 'success',
        finished_at: '2026-11-18T09:00:00.000Z',
        projects: rows.map((row) => ({
          project_id: row.id,
          status: 'written',
          target_path: `/repos/${row.name}/AGENTS.md`,
          error_code: null,
          error_message: null,
        })),
        projects_total: rows.length,
        projects_written: rows.length,
      }),
      errorCode: null,
    }
    await store.load()
    expect(store.lastRun?.runId).toBe('run-newer') // the load's install stands
    release()
    const outcome = await runPromise
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    // The refresh settled stale (its aborted answer predates the
    // load's install): it installed nothing — the newer run stays.
    expect(store.lastRun?.runId).toBe('run-newer')
  })

  it('a successful gate-stop refresh clears stale failure flags', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    // A failed read first: the flags carry the stale envelope.
    vi.spyOn(ipc.commands, 'syncStatus').mockRejectedValue(
      mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {}),
    )
    await store.load()
    expect(store.loadFailed).toBe(true)
    vi.restoreAllMocks()
    // The gate stop's refresh succeeds: the flags track the most
    // recent read attempt — the stale envelope does not outlive it.
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.lastRun?.verdict).toBe('aborted')
  })

  it('a failed gate-stop refresh marks the flags and keeps the last good summary — the outcome still returns', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    // A remembered good summary the refresh must not clobber on failure.
    const remembered = wireSummaryFor({
      run_id: 'run-good',
      verdict: 'success',
      projects: rows.map((row) => ({
        project_id: row.id,
        status: 'written',
        target_path: `/repos/${row.name}/AGENTS.md`,
        error_code: null,
        error_message: null,
      })),
    })
    mockState().lastSyncRun = { summary: remembered, errorCode: null }
    const store = useSyncStore()
    await store.load()
    expect(store.lastRun?.verdict).toBe('success')
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'syncLastResult').mockRejectedValue(rejection)
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(outcome.projectIds).toEqual([rows[0].id])
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    // The last good summary stands — the refresh failed, not the store.
    expect(store.lastRun?.verdict).toBe('success')
    expect(store.lastAttemptPartial).toBe(false)
  })

  it('a run superseding the ONLY in-flight read settles `loaded` (no skeleton gate left down)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    expect(store.loaded).toBe(false)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    // The run retires the era (no newer read follows it in this test).
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    expect(store.loaded).toBe(true)
    release()
    await loadPromise
    expect(store.loaded).toBe(true)
  })

  it('the run answer is newer than any in-flight read: a superseded load installs nothing', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // A load starts and hangs; the run completes under it.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    expect(store.lastRun?.verdict).toBe('success')
    release()
    await loadPromise
    // The load's snapshot predates the run answer (its sync_last_result
    // answered noRuns): the generation gate skipped its install — the
    // run's summary stands, the stamps stand.
    expect(store.lastRun?.verdict).toBe('success')
    expect(store.lastSuccessAt).not.toBeNull()
    expect(store.loadFailed).toBe(false)
  })

  it('events arriving during a run fold live after the era retires (no stranded buffer)', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const store = useSyncStore()
    await store.load()
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    // Hold a load in flight, fire a diff into the buffer, then run.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    dirty.emit({ changes: [{ project_id: rows[1].id, dirty: true }] })
    expect(store.dirtyCount).toBe(0) // buffered, not folded
    const runPromise = store.run()
    // The era retired: the buffered diff folded live immediately.
    expect(store.dirtyCount).toBe(1)
    release()
    await loadPromise
    await runPromise
    // The fold's window closed with fresh facts: the completed run
    // fired the post-run columns read (T-452/D-402 — its sync_status
    // hangs on the same gate, so it settles only after release), the
    // run cleaned the world, and the read's re-derivation is the truth
    // the folded set defers to. The fold's LIVENESS was pinned above;
    // the pill follows the world. The drain makes the read's install
    // deterministic (the house settle idiom): a world the run did not
    // clean would leave the folded id standing and redden here.
    await settleColumns(() => store.dirtyCount === 0)
    expect(store.dirtyCount).toBe(0)
    store.stopDirtyWatching()
  })

  it('the era retires buffered PROGRESS by dropping it — a pre-run phase never resuscitates', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // Hold a load in flight, fire a progress event into the buffer,
    // then run: the event belongs to an era the run's own answer
    // supersedes — folding it after the run would show a dead run's
    // phase as live.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    mockEvents.syncProgress.emit({ phase: 'preflight', done: 1, total: 3 })
    expect(store.progress).toBeNull() // buffered, not folded
    const runPromise = store.run()
    // The era retired: the buffered payload was DROPPED, not replayed.
    expect(store.progress).toBeNull()
    release()
    await loadPromise
    const outcome = await runPromise
    expect(outcome.ok).toBe(true)
    // The run's exit reset the live region. A NEW event arriving now
    // is a delivery-reordered straggler of the finished run: the
    // answer is the newest fact in the store, so the emit DROPS — the
    // region stays reset and the flag stays down (the resurrect this
    // epilogue used to pin as "a NEW event folds live" is exactly the
    // bug the store now defends against, T-497/D-431; fold-live inside
    // a LIVE run stays covered by the battery's other cases). The
    // bounded wait settles the fired post-run read first: the emit
    // below hits the drop directly, not through a drain.
    await passMacrotasks(10)
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.progress).toBeNull()
    expect(store.isRunning).toBe(false)
    store.stopProgressWatching()
  })

  it('a tick arriving after the run answer drops — the answer is the newest fact (T-497)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // The answer held in flight: a tick emitted under it folds live —
    // the run IS live, and the post-answer guard must not touch the
    // live world (the fold-live posture the battery pins elsewhere).
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // The ORIGINAL captured BEFORE the spy — the gate's continuation
    // must call the real command, not re-enter the mock implementation
    // (a self-referencing spy is an endless microtask chain — D-272).
    const realSyncRun = mockCommands.syncRun
    vi.spyOn(ipc.commands, 'syncRun').mockImplementation(
      () => gate.then(() => realSyncRun(null)) as Promise<never>,
    )
    const runPromise = store.run()
    mockEvents.syncProgress.emit({ phase: 'write', done: 2, total: 4 })
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 2, total: 4 })
    // The run's own answer completes the run: the live state resets.
    release()
    const outcome = await runPromise
    expect(outcome.ok).toBe(true)
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    // The post-run columns read settles first: the late tick below hits
    // the drop directly, not through a drain (the house bounded-wait
    // idiom — give the fired read its full window before asserting).
    await passMacrotasks(10)
    // A delivery-reordered straggler of the finished run: SYS-003
    // records the emission order (nothing emits after the finish tick,
    // D-407) but the transport's delivery order is recorded by nobody —
    // the ANSWER is the newest fact in the store, so the tick
    // resurrects nothing: the region stays reset and the Run button
    // stays enabled.
    mockEvents.syncProgress.emit({ phase: 'write', done: 3, total: 4 })
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    store.stopProgressWatching()
  })

  it('a tick arriving after the gate stop drops — the needsConfirmation answer concluded the run (T-497)', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // The gate stop's row is already terminal: the needsConfirmation
    // answer concludes the run like a completed one — its reset is the
    // third conclusion site, pinned by the post-answer drop.
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    store.stopProgressWatching()
  })

  it('a tick arriving after a refused run drops — the nothing-is-live undo concluded too (T-497)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    // A refusal other than E_SYNC_RUNNING proves nothing is live: the
    // failure undo is the third conclusion site — a straggler of an
    // older run must not resurrect through it.
    vi.spyOn(ipc.commands, 'syncRun').mockRejectedValue(
      mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {}),
    )
    const outcome = await store.run()
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error?.code).toBe('E_DB_CORRUPT')
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    store.stopProgressWatching()
  })

  it('a read proving a run live supersedes the conclusion — ticks fold again (T-497)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    expect(store.isRunning).toBe(false)
    // The world stated directly: ANOTHER run holds the flag (the mock
    // world's own live-run posture, the test 334 idiom). The read
    // installs is_running:true — the conclusion is superseded, the
    // world is live again; a later idle read leaves NO conclusion
    // standing (the answer observed is gone), so the next tick folds:
    // the arrival-liveness pose lives where no conclusion speaks.
    mockState().syncing = true
    await store.load()
    expect(store.isRunning).toBe(true)
    mockState().syncing = false
    await store.load()
    expect(store.isRunning).toBe(false)
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.isRunning).toBe(true)
    expect(store.progress).toEqual({ phase: 'write', done: 1, total: 2 })
    store.stopProgressWatching()
  })

  it('the buffered post-answer twin drops at the drain — the drain is not a resurrect path (T-497)', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    store.watchProgress({ onProgress: mockEvents.syncProgress.on })
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    expect(store.isRunning).toBe(false)
    // The straggler arrives while a READ is in flight: it buffers, and
    // the drain replays it over the freshly installed idle world — the
    // conclusion key must drop it THERE too (the drain is the load
    // machinery's replay, not a liveness proof of its own).
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // The ORIGINAL captured BEFORE the spy — the gate's continuation
    // must call the real read, not re-enter the mock implementation
    // (a self-referencing spy is an endless microtask chain — D-272).
    const realSyncStatus = mockCommands.syncStatus
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(
      () => gate.then(() => realSyncStatus()) as Promise<SyncStatusWire>,
    )
    const loadPromise = store.load()
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 2 })
    expect(store.progress).toBeNull() // buffered under the hung read
    release()
    await loadPromise
    // The read installed the idle world; the drain dropped the
    // straggler — the answer is still the newest fact.
    expect(store.isRunning).toBe(false)
    expect(store.progress).toBeNull()
    store.stopProgressWatching()
  })

  it("a superseded read that FAILS marks nothing — the newer read's state stands", async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useSyncStore()
    await store.load()
    // Load A hangs, load B starts and settles, THEN A fails: A's
    // failure predates B's install — marking the store failed would
    // misrepresent the newest read's (successful) outcome.
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const realSyncStatus = mockCommands.syncStatus
    let call = 0
    vi.spyOn(ipc.commands, 'syncStatus').mockImplementation(() => {
      call += 1
      if (call === 1) {
        return gateA.then(() =>
          Promise.reject(mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})),
        ) as Promise<SyncStatusWire>
      }
      return realSyncStatus() as Promise<SyncStatusWire>
    })
    const loadA = store.load()
    const loadB = store.load()
    await loadB
    expect(store.loadFailed).toBe(false)
    expect(store.dirtyCount).toBe(1)
    releaseA()
    await loadA
    // A's rejection is A generation's own: the newest generation's
    // successful install stands untouched.
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.dirtyCount).toBe(1)
    expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[0].id])
  })

  it('a failed projects read keeps the folded set — the join never re-derives over a failure', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useSyncStore()
    await store.load()
    expect(store.dirtyCount).toBe(1)
    // An event admits a mid-session id, then the projects read fails:
    // re-deriving over the kept-or-empty columns would wipe the fold.
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    dirty.emit({ changes: [{ project_id: rows[1].id, dirty: true }] })
    store.stopDirtyWatching()
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValue(rejection)
    await store.load()
    // The sync reads succeeded (the store's own facts install); the
    // JOIN stood down instead of re-deriving over the failed read.
    expect(store.loadFailed).toBe(false)
    expect(store.dirtyCount).toBe(2)
    expect(store.dirtyRows.map((row) => row.id)).toEqual([rows[0].id, rows[1].id])
  })
})

// ---------------------------------------------------------------------------
// run — the post-run columns refresh (T-452, D-402): the stamps ride no
// §7.10 event (`state://file-changed` carries the §5.7 pair alone), so
// the family's own read is their live carrier. The pins mount NO
// component — a run through the bare store must update the projects
// columns, the structural guarantee the panel's old side-effect reload
// could not give.
// ---------------------------------------------------------------------------

/**
 * Settles the completed arm's fire-and-forget columns read, bounded by
 * the named predicate: exceeding the bound fails the test loudly
 * instead of passing on a race (the house settle-drain idiom,
 * D-295/D-290).
 */
async function settleColumns(until: () => boolean): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (until()) return
  }
  throw new Error('the post-run columns read did not settle within the drain bound')
}

/**
 * A bounded wait for ABSENCE assertions (the house passMacrotasks
 * idiom): the mutant's window — the fired read's install — must be
 * given time to act before "nothing moved" is asserted.
 */
async function passMacrotasks(turns: number): Promise<void> {
  for (let round = 0; round < turns; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('useSyncStore.run — the post-run columns refresh (T-452, OUT-020)', () => {
  it('a completed run updates the projects columns with no component mounted', async () => {
    cleanVerdicts()
    const projects = useProjectsStore()
    const store = useSyncStore()
    await projects.load()
    // Pre-run world: never synced — no fabricated stamp anywhere.
    for (const column of projects.columns) expect(column.lastSyncedAt).toBeNull()

    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    expect(outcome.summary.finishedAt).not.toBeNull()
    const finishedAt = outcome.summary.finishedAt as string
    // The mock stamps written/unchanged rows with the SAME instant the
    // summary's finished_at carries, so the columns read must serve
    // exactly it — a mutant dropping the refresh leaves the nulls and
    // reddens at the drain.
    await settleColumns(() =>
      projects.columns.every((column) => column.lastSyncedAt === finishedAt),
    )
  })

  it('OUT-020, the partial world: the stamp-moving statuses (written/unchanged) move, the failed and skipped ones keep their stamps', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const failedStamp = '2026-11-01T09:00:00.000Z'
    const skippedStamp = '2026-10-02T08:00:00.000Z'
    rows[0].writeFails = true
    rows[0].lastSyncedAt = failedStamp
    rows[1].available = false
    rows[1].unavailableReason = 'missing'
    rows[1].lastSyncedAt = skippedStamp
    // The unchanged arm joins the stamp-moving statuses (OUT-020's
    // second mover): the setting flips on and the row's target matches
    // its build — phase 1 decides `unchanged`, and the stamp moves all
    // the same.
    await mockCommands.settingsSet([{ key: 'sync.skip_identical', value: 'true' }])
    rows[2].targetMatchesBuild = true
    const projects = useProjectsStore()
    const store = useSyncStore()
    await projects.load()

    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    // One unchanged row over one failed and one skipped: §9.4's
    // verdict is partial, and OUT-020 moves ONLY the unchanged column —
    // a mutant refreshing on the success verdict alone leaves it null
    // and reddens at the drain. The STATUS is pinned through the run's
    // own summary (the observable the pipeline reports): without it the
    // stamp-moving assertion alone cannot tell the unchanged decision
    // from a plain write — the stamp moves either way, only the status
    // names the arm.
    expect(outcome.summary.verdict).toBe('partial')
    expect(outcome.summary.rows.find((row) => row.projectId === rows[2].id)?.status).toBe(
      'unchanged',
    )
    const finishedAt = outcome.summary.finishedAt as string
    await settleColumns(() =>
      projects.columns.every((column) => {
        if (column.id === rows[0].id) return column.lastSyncedAt === failedStamp
        if (column.id === rows[1].id) return column.lastSyncedAt === skippedStamp
        return column.lastSyncedAt === finishedAt
      }),
    )
  })

  it('an aborted run moves no column stamp — the pre-write stop wrote nothing', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const keptStamp = '2026-11-01T09:00:00.000Z'
    rows[0].lastSyncedAt = keptStamp
    const projects = useProjectsStore()
    const store = useSyncStore()
    await projects.load()

    // The cancel latch inside the live window (the run body runs to its
    // first await synchronously) — the honest staging the aborted arm's
    // own test uses.
    const runPromise = store.run()
    const cancel = await mockCommands.syncCancel()
    expect(cancel.outcome).toBe('cancelled')
    const outcome = await runPromise
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'completed') return
    expect(outcome.summary.verdict).toBe('aborted')
    // The post-run read still fires (the completed arm) and must serve
    // OUT-020's truth: nothing written, nothing moves. The bounded
    // wait gives a mutant that stamps from the summary's finished_at
    // its full window before the absence is asserted — it would take
    // the kept stamp away and redden.
    await passMacrotasks(10)
    for (const column of projects.columns) {
      expect(column.lastSyncedAt).toBe(column.id === rows[0].id ? keptStamp : null)
    }
  })
})

// ---------------------------------------------------------------------------
// cancel — the sync_cancel seam (T-552, §9.4 phase 2 step 3)
// ---------------------------------------------------------------------------

describe('useSyncStore.cancel (the sync_cancel seam, T-552)', () => {
  it('answers cancelled inside the live window — the state maps through the boundary, and the seam touches NO state', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    // The held-run idiom: the answer is the test's to time, so the
    // mid-run world is observable (the real mock's run concludes the
    // moment the latch lands — the consultation sees it and answers).
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const realRun = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    const cancelSpy = vi
      .spyOn(ipc.commands, 'syncCancel')
      .mockResolvedValue({ outcome: 'cancelled' } as SyncCancelOutcomeWire)
    try {
      const runPromise = store.run()
      await expect(store.cancel()).resolves.toBe('cancelled')
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      // The seam touches NO state (the D-488 reading): the run stays
      // the store's live fact until its OWN answer resolves — a mutant
      // resetting the flag (or the region) inside cancel() would make
      // the panel's control and every column marking vanish mid-run
      // and reddens exactly here.
      expect(store.isRunning).toBe(true)
      expect(store.progress).toBeNull()
      // The run's own answer (the aborted stop) is the authoritative
      // outcome: the verdict folds, the live state resets.
      release({
        outcome: 'completed',
        summary: wireSummaryFor({ run_id: 'r', verdict: 'aborted' }),
      })
      const outcome = await runPromise
      expect(outcome.ok && outcome.kind === 'completed' && outcome.summary.verdict).toBe('aborted')
      expect(store.isRunning).toBe(false)
    } finally {
      ipc.commands.syncRun = realRun
    }
  })

  it('an unknown cancel tag is a contract bug: the narrowing throws (the verdict rule)', async () => {
    const store = useSyncStore()
    await store.load()
    // The wire's closed vocabulary is three states; a fourth literal is
    // a wire lie and must not pass as a state (the toVerdict rule —
    // the raw wire text never interpolates).
    vi.spyOn(ipc.commands, 'syncCancel').mockResolvedValue({
      outcome: 'won',
    } as unknown as SyncCancelOutcomeWire)
    await expect(store.cancel()).rejects.toThrow('unknown sync cancel outcome')
  })

  it('answers nothingToCancel with no run live — the converging no-op', async () => {
    const store = useSyncStore()
    await store.load()
    await expect(store.cancel()).resolves.toBe('nothingToCancel')
    expect(store.isRunning).toBe(false)
  })

  it('answers tooLate after the point of no return — the run finishes on its own', async () => {
    cleanVerdicts()
    const store = useSyncStore()
    await store.load()
    const runPromise = store.run()
    // The mark is the RUN's own (the mock sets it right after its one
    // consultation and clears it at the finish — the real mark's
    // certainty shape: latched only after the consultation completed).
    // A MICROTASK drain is due: the whole write window lives inside
    // microtask turns, so a macrotask settle would only ever see the
    // finished world (the mark cleared). The drain stops the moment
    // the mark is up — the run is then past its consultation and can
    // no longer consult the latch: the answer names the state, and the
    // run's own answer is a normal finish.
    for (let turn = 0; turn < 50; turn += 1) {
      if (mockState().syncPastNoReturn) break
      await Promise.resolve()
    }
    expect(mockState().syncPastNoReturn).toBe(true)
    await expect(store.cancel()).resolves.toBe('tooLate')
    const outcome = await runPromise
    expect(outcome.ok && outcome.kind === 'completed' && outcome.summary.verdict).toBe('success')
  })

  it('the cancel discriminator: an aborted answer\u2019s rows stay not_started where a completion\u2019s are written — the run state is the answer\u2019s', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const store = useSyncStore()
    await store.load()
    // The completion: every writable row wrote — the summary's rows
    // carry the terminal verdicts.
    const outcome = await store.run()
    expect(outcome.ok && outcome.kind === 'completed' && outcome.summary.verdict).toBe('success')
    expect(store.lastRun?.rows.map((row) => row.status)).toEqual(rows.map(() => 'written' as const))
    // The cancel: the latch lands inside the live window (the aborted
    // arm's own idiom) — the run stops BEFORE the backups, and the
    // undecided rest is the wire's `not_started`, never a fabricated
    // mid-way verdict.
    const second = store.run()
    await mockCommands.syncCancel()
    const aborted = await second
    expect(aborted.ok && aborted.kind === 'completed' && aborted.summary.verdict).toBe('aborted')
    expect(store.lastRun?.rows.map((row) => row.status)).toEqual(
      rows.map(() => 'not_started' as const),
    )
  })
})

// ---------------------------------------------------------------------------
// identity
// ---------------------------------------------------------------------------

describe('useSyncStore identity (the id rule)', () => {
  it('same-named projects stay distinct dirty rows', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].name = 'twin'
    rows[1].name = 'twin'
    rows[0].dirty = true
    rows[1].dirty = true
    const store = useSyncStore()
    await store.load()
    expect(store.dirtyCount).toBe(2)
    expect(store.dirtyRows.map((row) => row.id).sort()).toEqual([rows[0].id, rows[1].id].sort())
    expect(store.dirtyRows.every((row) => row.name === 'twin')).toBe(true)
  })

  it('the run outcome addresses projects by id, never by name', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].name = 'twin'
    rows[1].name = 'twin'
    rows[0].emptyBuildOverNonEmptyFile = true
    const store = useSyncStore()
    await store.load()
    const outcome = await store.run()
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.kind !== 'needsConfirmation') return
    expect(outcome.projectIds).toEqual([rows[0].id])
    expect(store.lastRun?.rows.every((row) => row.projectId.length > 0)).toBe(true)
  })

  it('the summary rows carry the wire id — a consumer joins the columns by it', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    const store = useSyncStore()
    await store.load()
    await store.run()
    expect(store.lastRun?.rows.map((row) => row.projectId)).toEqual(rows.map((row) => row.id))
  })
})
