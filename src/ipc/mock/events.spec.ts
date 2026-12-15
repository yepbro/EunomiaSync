import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DirtyEventWire,
  FileChangedEventWire,
  ProjectAvailabilityEventWire,
  ProjectFileChangeWire,
  ScanProgressEventWire,
  SyncCloseConfirmationEventWire,
  SyncProgressEventWire,
} from '../contract'
import type { FixtureProfile } from '../fixtures/generator'
import { mockCommands } from './commands'
import {
  applyMockAvailability,
  applyMockFileWatch,
  mockState,
  resetMockState,
  runMockDirtyRecalc,
  runMockFileWatchRefresh,
  type MockUnavailableReason,
} from './state'
import { busEvent, createEventBus, mockEventBus, mockEvents } from './events'

/** A test-local payload map for the bus-mechanics tests: locally-typed
 * payloads, deliberately NOT the generated wire shapes (`scan://progress`
 * gained its real generated payload in `IpcEventMap` with T-076; these
 * fixtures keep testing the bus, not the event). */
interface TestEvents extends Record<string, unknown> {
  'scan://progress': { done: number; total: number }
  'state://dirty': { projectIds: string[] }
}

describe('createEventBus', () => {
  it('delivers an emitted payload to the subscriber', () => {
    const bus = createEventBus<TestEvents>()
    const listener = vi.fn()
    bus.on('scan://progress', listener)

    bus.emit('scan://progress', { done: 3, total: 10 })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ done: 3, total: 10 })
  })

  it('delivers to several listeners in subscription order', () => {
    const bus = createEventBus<TestEvents>()
    const calls: string[] = []
    bus.on('state://dirty', () => calls.push('first'))
    bus.on('state://dirty', () => calls.push('second'))

    bus.emit('state://dirty', { projectIds: ['p1'] })

    expect(calls).toEqual(['first', 'second'])
  })

  it('stops delivery after unsubscribe, and only for that listener', () => {
    const bus = createEventBus<TestEvents>()
    const gone = vi.fn()
    const kept = vi.fn()
    const unsubscribe = bus.on('scan://progress', gone)
    bus.on('scan://progress', kept)
    expect(bus.listenerCount()).toBe(2)

    unsubscribe()
    bus.emit('scan://progress', { done: 1, total: 2 })

    expect(gone).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledTimes(1)
    expect(kept).toHaveBeenCalledWith({ done: 1, total: 2 })
    expect(bus.listenerCount()).toBe(1)
  })

  it('keeps event names apart', () => {
    const bus = createEventBus<TestEvents>()
    const progress = vi.fn()
    const dirty = vi.fn()
    bus.on('scan://progress', progress)
    bus.on('state://dirty', dirty)

    bus.emit('state://dirty', { projectIds: [] })

    expect(progress).not.toHaveBeenCalled()
    expect(dirty).toHaveBeenCalledTimes(1)
  })

  it('keeps emitting to a listener unsubscribed mid-delivery (copied set)', () => {
    const bus = createEventBus<TestEvents>()
    const late = vi.fn()
    let unsubLate: () => void = () => {}
    // `early` is subscribed FIRST so it runs first and unsubscribes
    // `late` before `late`'s turn in the same emission.
    const early = vi.fn(() => unsubLate())
    bus.on('scan://progress', early)
    unsubLate = bus.on('scan://progress', late)

    bus.emit('scan://progress', { done: 1, total: 4 })
    // The snapshot semantics: the current emission still reaches `late`.
    expect(early).toHaveBeenCalledTimes(1)
    expect(late).toHaveBeenCalledTimes(1)

    bus.emit('scan://progress', { done: 2, total: 4 })
    expect(early).toHaveBeenCalledTimes(2)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('emitting without listeners is a no-op', () => {
    const bus = createEventBus<TestEvents>()
    expect(() => bus.emit('scan://progress', { done: 0, total: 0 })).not.toThrow()
    expect(bus.listenerCount()).toBe(0)
  })
})

describe('mockEventBus', () => {
  it('delivers a typed project-availability payload and stops after unsubscribe', () => {
    const listener = vi.fn()
    const unsubscribe = mockEventBus.on('state://project-availability', listener)
    const payload: ProjectAvailabilityEventWire = {
      changes: [{ project_id: 'p1', available: false, unavailable_reason: 'missing' }],
    }
    try {
      mockEventBus.emit('state://project-availability', payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
    } finally {
      unsubscribe()
    }

    mockEventBus.emit('state://project-availability', payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })
})

describe('mockEvents', () => {
  it('stateProjectAvailability carries the generated payload type over the bus', () => {
    const listener = vi.fn()
    const payload: ProjectAvailabilityEventWire = {
      changes: [{ project_id: 'p1', available: true, unavailable_reason: null }],
    }
    const stop = mockEvents.stateProjectAvailability.on(listener)
    try {
      mockEvents.stateProjectAvailability.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.stateProjectAvailability.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('scanProgress carries the generated payload type over the bus', () => {
    // T-076's §7.10 event on the mock side: the accessor is bound to
    // the wire name `scan://progress` with the generated payload
    // shape — the same subscribe/emit/unsubscribe lifetime pin as
    // availability's.
    const listener = vi.fn()
    const payload: ScanProgressEventWire = {
      checked: 14,
      found: 5,
      current_path: '/home/dev/src/repo-new',
    }
    const stop = mockEvents.scanProgress.on(listener)
    try {
      mockEvents.scanProgress.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.scanProgress.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('syncProgress carries the generated payload type over the bus', () => {
    // T-119's §7.10 event on the mock side (D-202): the accessor is
    // bound to the wire name `sync://progress` with the generated
    // payload shape — the same subscribe/emit/unsubscribe lifetime
    // pin as availability's and scan's. The payload's vocabulary is
    // §9.4's own: the phase word, the decided count, the run total.
    const listener = vi.fn()
    const payload: SyncProgressEventWire = {
      phase: 'write',
      done: 4,
      total: 9,
    }
    const stop = mockEvents.syncProgress.on(listener)
    try {
      mockEvents.syncProgress.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.syncProgress.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('syncCloseConfirmation carries the empty payload over the bus', () => {
    // T-123's proposed §7.10 event on the mock side (D-219): the
    // accessor is bound to the wire name `sync://close-confirmation`
    // with the generated payload shape — the same
    // subscribe/emit/unsubscribe lifetime pin as the other accessors.
    // The payload is EMPTY (the unit struct: `null` on the wire, the
    // generated TS type) — the dialog's content is static
    // localization and the spec names no dynamic fact it needs. No
    // mock source drives it (the mock has no window machinery — the
    // last source-less accessor since T-448 gave `sync://progress`
    // its `syncRun` source): this pin and the bus registration
    // are the mock contract.
    const listener = vi.fn()
    const payload: SyncCloseConfirmationEventWire = null
    const stop = mockEvents.syncCloseConfirmation.on(listener)
    try {
      mockEvents.syncCloseConfirmation.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.syncCloseConfirmation.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('stateFileChanged carries the generated payload type over the bus', () => {
    // T-102's §7.10 event on the mock side (T-261/D-298, D-137's
    // follow-up 3): the accessor is bound to the wire name
    // `state://file-changed` with the generated payload shape — the
    // same subscribe/emit/unsubscribe lifetime pin as the other
    // accessors. The payload literal is the wire's own vocabulary:
    // the diff entries carry the project id and the two §5.7 flags,
    // nothing else (the display name stays off the wire, D-112).
    const listener = vi.fn()
    const payload: FileChangedEventWire = {
      changes: [{ project_id: 'p1', external_changed: true, file_deleted: false }],
    }
    const stop = mockEvents.stateFileChanged.on(listener)
    try {
      mockEvents.stateFileChanged.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.stateFileChanged.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('stateDirty carries the generated payload type over the bus', () => {
    // T-101's §7.10 event on the mock side (T-423 — the source is the
    // dirty-recalc twin in `./state`, the D-121 lineage): the accessor
    // is bound to the wire name `state://dirty` with the generated
    // payload shape — the same subscribe/emit/unsubscribe lifetime pin
    // as the other accessors. The payload literal is the wire's own
    // vocabulary: the diff entries carry the project id and the dirty
    // verdict, nothing else (OUT-013/DB-022's form).
    const listener = vi.fn()
    const payload: DirtyEventWire = {
      changes: [{ project_id: 'p1', dirty: true }],
    }
    const stop = mockEvents.stateDirty.on(listener)
    try {
      mockEvents.stateDirty.emit(payload)

      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(payload)
      expect(mockEventBus.listenerCount()).toBe(1)
    } finally {
      stop()
    }

    mockEvents.stateDirty.emit(payload)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(mockEventBus.listenerCount()).toBe(0)
  })

  it('binds exactly its own event: other names do not reach the accessor', () => {
    // The factory is the seam every future accessor comes from, so its
    // isolation is pinned once here, over a local bus.
    const local = createEventBus<TestEvents>()
    const progress = busEvent(local, 'scan://progress')
    const listener = vi.fn()
    progress.on(listener)

    local.emit('state://dirty', { projectIds: ['p1'] })

    expect(listener).not.toHaveBeenCalled()
  })
})

/** A small pinned world: 4 projects (last one archived), all available. */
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
 * Subscribes to the mock's project-availability event for the duration of
 * one test body and ALWAYS unsubscribes — a failing assertion must not
 * leak a listener into the next test (the bus is module-global, and
 * `resetMockState` does not touch it). Awaits async bodies before
 * unsubscribing.
 */
async function withAvailabilityListener(
  body: (listener: ReturnType<typeof vi.fn>) => void | Promise<void>,
): Promise<void> {
  const listener = vi.fn()
  const stop = mockEvents.stateProjectAvailability.on(listener)
  try {
    await body(listener)
  } finally {
    stop()
  }
}

describe('applyMockAvailability', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('emits one event with exactly the contradicting verdict, recorded for projects_list', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!

      const emitted = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'missing' },
      ])

      const expected: ProjectAvailabilityEventWire = {
        changes: [{ project_id: row.id, available: false, unavailable_reason: 'missing' }],
      }
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(expected)
      expect(emitted).toEqual(expected)
      // Read-back through the command the UI actually calls, not the row
      // it maps from: `projects_list` must serve the new verdict.
      const column = (await mockCommands.projectsList(null)).find((p) => p.id === row.id)
      expect(column?.available).toBe(false)
      expect(column?.unavailable_reason).toBe('missing')
    })
  })

  it('is silent when the recorded verdict already holds', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!

      const first = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'missing' },
      ])
      const repeated = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'missing' },
      ])

      expect(first).not.toBeNull()
      expect(repeated).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('treats a never-probed gone folder as a change (the D-112 baseline)', async () => {
    // A 12-project world: index 10 is the D-09 fixture case (unavailable,
    // active), index 11 archived. The fixture row already serves the
    // verdict, but the session cache has not probed it — so the first
    // CONFIRMING verdict is a change, exactly like the backend's startup
    // probe of a dead folder (D-112: "a project first probed while its
    // folder is gone IS a change").
    resetMockState({ ...PROFILE, projects: 12 })
    await withAvailabilityListener(async (listener) => {
      const gone = mockState().projects.find((r) => r.state === 'active' && !r.available)!
      // The fixture's D-09 case at index 10: reason[10 % 4] = 'not_readable'.
      expect(gone.unavailableReason).toBe('not_readable')
      const reason: MockUnavailableReason = 'not_readable'

      const first = applyMockAvailability([
        { projectId: gone.id, available: false, unavailableReason: reason },
      ])
      const confirming = applyMockAvailability([
        { projectId: gone.id, available: false, unavailableReason: reason },
      ])

      expect(first).toEqual({
        changes: [{ project_id: gone.id, available: false, unavailable_reason: reason }],
      })
      expect(confirming).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('clears the reason when a project becomes available again', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!
      applyMockAvailability([{ projectId: row.id, available: false, unavailableReason: 'missing' }])

      const emitted = applyMockAvailability([{ projectId: row.id, available: true }])

      expect(emitted).toEqual({
        changes: [{ project_id: row.id, available: true, unavailable_reason: null }],
      })
      expect(listener).toHaveBeenCalledTimes(2)
      expect(row.available).toBe(true)
      expect(row.unavailableReason).toBeNull()
    })
  })

  it('treats a reason change on a still-unavailable project as a change', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!
      applyMockAvailability([{ projectId: row.id, available: false, unavailableReason: 'missing' }])

      const emitted = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'not_readable' },
      ])

      expect(emitted).toEqual({
        changes: [{ project_id: row.id, available: false, unavailable_reason: 'not_readable' }],
      })
      expect(listener).toHaveBeenCalledTimes(2)
      expect(row.unavailableReason).toBe('not_readable')
    })
  })

  it('batches one pass into one event ordered by sort_order', async () => {
    await withAvailabilityListener(async (listener) => {
      const rows = mockState()
        .projects.filter((r) => r.state === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder)
      expect(rows.length).toBeGreaterThanOrEqual(2)
      const [first, second] = rows

      // Verdicts handed over in reverse order: the event must still come
      // out in probe order (sort_order).
      const emitted = applyMockAvailability([
        { projectId: second.id, available: false, unavailableReason: 'no_git_entry' },
        { projectId: first.id, available: false, unavailableReason: 'missing' },
      ])

      expect(emitted).toEqual({
        changes: [
          { project_id: first.id, available: false, unavailable_reason: 'missing' },
          { project_id: second.id, available: false, unavailable_reason: 'no_git_entry' },
        ],
      })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps one change entry for a project listed twice, its last verdict', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!

      const emitted = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'missing' },
        { projectId: row.id, available: false, unavailableReason: 'not_a_directory' },
      ])

      expect(emitted).toEqual({
        changes: [{ project_id: row.id, available: false, unavailable_reason: 'not_a_directory' }],
      })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('emits nothing for a pair that reverts within the pass (net effect)', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!

      const emitted = applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: 'missing' },
        { projectId: row.id, available: true },
      ])

      expect(emitted).toBeNull()
      expect(listener).not.toHaveBeenCalled()
      // The row still ends at the pass's net verdict.
      expect(row.available).toBe(true)
      expect(row.unavailableReason).toBeNull()
    })
  })

  it('an empty pass is silent (the event is never emitted with an empty diff)', async () => {
    await withAvailabilityListener(async (listener) => {
      expect(applyMockAvailability([])).toBeNull()
      expect(listener).not.toHaveBeenCalled()
    })
  })

  it('skips archived projects: the pass reads the active list', async () => {
    await withAvailabilityListener(async (listener) => {
      const archived = mockState().projects.find((r) => r.state === 'archived')!
      expect(archived).toBeDefined()

      const emitted = applyMockAvailability([
        { projectId: archived.id, available: false, unavailableReason: 'missing' },
      ])

      expect(emitted).toBeNull()
      expect(listener).not.toHaveBeenCalled()
      // Skipped, not recorded: a later re-check of the archived row has no
      // stale verdict to contradict.
      expect(archived.available).toBe(true)
    })
  })

  it('throws on an unknown project id instead of dropping it silently', async () => {
    await withAvailabilityListener(async (listener) => {
      const row = mockState().projects.find((r) => r.state === 'active')!

      // The whole pass is rejected before any side effect: the known row
      // must not be half-advanced with no event emitted.
      expect(() =>
        applyMockAvailability([
          { projectId: row.id, available: false, unavailableReason: 'missing' },
          { projectId: 'no-such-id', available: true },
        ]),
      ).toThrow(/unknown project id no-such-id/)

      expect(listener).not.toHaveBeenCalled()
      expect(row.available).toBe(true)
      expect(row.unavailableReason).toBeNull()
      // The cache half of all-or-nothing: a valid pass with the same
      // verdict must still EMIT — a pass that had polluted the session
      // cache before throwing would make it silent.
      expect(
        applyMockAvailability([
          { projectId: row.id, available: false, unavailableReason: 'missing' },
        ]),
      ).not.toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })
})

// ---------------------------------------------------------------------------
// The §7.10 `state://file-changed` source (T-261/D-298): the watch
// service's mock twin. The oracles are the backend's recorded contract
// (D-137's module docs, the diff contract's D-112 shape) and the wire
// types as generated — never the mock's own internals.
// ---------------------------------------------------------------------------

/**
 * Subscribes to the mock's file-changed event for the duration of one
 * test body and ALWAYS unsubscribes — the availability helper's shape:
 * a failing assertion must not leak a listener into the next test (the
 * bus is module-global, and `resetMockState` does not touch it).
 */
async function withFileChangedListener(
  body: (listener: ReturnType<typeof vi.fn>) => void | Promise<void>,
): Promise<void> {
  const listener = vi.fn()
  const stop = mockEvents.stateFileChanged.on(listener)
  try {
    await body(listener)
  } finally {
    stop()
  }
}

/** The world's active rows, in `sort_order` (the pass's probe order). */
function activeRows() {
  return mockState()
    .projects.filter((r) => r.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/**
 * States the world's dirty verdicts (and the sync stand-in's row gates)
 * from zero: the fixture generator seeds mixed dirty flags by design,
 * and a test that asserts a specific dirty set must OWN the whole
 * verdict set, not diff against a hidden baseline (the §5.7 posture).
 */
function cleanDirtyFlags(): void {
  for (const row of mockState().projects) {
    row.available = true
    row.unavailableReason = null
    row.dirty = false
    row.externalChanged = false
    row.fileDeleted = false
    row.targetMatchesBuild = false
    row.emptyBuildOverNonEmptyFile = false
    row.writeFails = false
  }
}

async function withStateDirtyListener(
  body: (listener: ReturnType<typeof vi.fn>) => void | Promise<void>,
): Promise<void> {
  const listener = vi.fn()
  const stop = mockEvents.stateDirty.on(listener)
  try {
    await body(listener)
  } finally {
    stop()
  }
}

/**
 * Settles the deferred commit-seam pass, bounded by the named event
 * count: exceeding the bound fails the setup loudly instead of passing
 * on a race (the house settle-drain idiom, D-295/D-290).
 */
async function settleDirty(listener: ReturnType<typeof vi.fn>, count: number): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (listener.mock.calls.length >= count) return
  }
  throw new Error('the deferred dirty pass did not settle within the drain bound')
}

/**
 * Turns the given number of macrotasks — the deferred availability
 * trigger's pass rides a `setTimeout(0)` (the service-task permit's
 * mock twin), so a microtask flush does not reach it. Used for
 * ABSENCE assertions: a bounded wait, then the caller asserts nothing
 * arrived (a settle-until bound cannot prove absence).
 */
async function passMacrotasks(turns: number): Promise<void> {
  for (let round = 0; round < turns; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/**
 * Settles the deferred availability-triggered pass, bounded by the
 * named event count: exceeding the bound fails the setup loudly
 * instead of passing on a race (the house settle-drain idiom,
 * D-295/D-290).
 */
async function settleFileChanged(listener: ReturnType<typeof vi.fn>, count: number): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (listener.mock.calls.length >= count) return
  }
  throw new Error('the deferred watch pass did not settle within the drain bound')
}

describe('runMockDirtyRecalc (the dirty recalc twin, T-423)', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('reports a never-observed flagged row as a change (the clean baseline, OUT-013)', () => {
    // D-121's opposite-of-the-watch baseline: a project never observed
    // counts clean, so the first pass reports exactly the dirty ones —
    // every dirty project IS a change. The oracle is the wire's own
    // vocabulary (the id and the verdict, nothing else), not a mirror
    // of the implementation.
    cleanDirtyFlags()
    const rows = activeRows()
    rows[0]!.dirty = true
    rows[2]!.dirty = true

    const emitted = runMockDirtyRecalc()

    expect(emitted).toEqual({
      changes: [
        { project_id: rows[0]!.id, dirty: true },
        { project_id: rows[2]!.id, dirty: true },
      ],
    })
  })

  it('a fully-clean pass is silent and idempotent after the record', () => {
    cleanDirtyFlags()
    expect(runMockDirtyRecalc()).toBeNull()

    // The record happened: the same world passes silent the second
    // time (the recalc service's unchanged-verdict silence).
    const row = activeRows()[0]!
    row.dirty = true
    expect(runMockDirtyRecalc()).not.toBeNull()
    expect(runMockDirtyRecalc()).toBeNull()
  })

  it('emits the clearing in the other direction (the dot must clear, MAIN-028)', () => {
    cleanDirtyFlags()
    const row = activeRows()[1]!
    row.dirty = true
    expect(runMockDirtyRecalc()).not.toBeNull()

    row.dirty = false
    expect(runMockDirtyRecalc()).toEqual({
      changes: [{ project_id: row.id, dirty: false }],
    })
  })

  it('batches one pass into one event ordered by sort_order', () => {
    cleanDirtyFlags()
    const rows = activeRows()
    rows[2]!.dirty = true
    rows[0]!.dirty = true

    expect(runMockDirtyRecalc()).toEqual({
      changes: [
        { project_id: rows[0]!.id, dirty: true },
        { project_id: rows[2]!.id, dirty: true },
      ],
    })
  })

  it('an archived flagged row is outside the pass; its return is a first observation', () => {
    // The recalc service's no-emit rule: an archived project has no
    // column to mark — it is pruned from the cache WITHOUT an event,
    // and a later return to the active set is a first observation
    // against the clean baseline.
    cleanDirtyFlags()
    const row = activeRows()[1]!
    row.dirty = true
    row.state = 'archived'
    expect(runMockDirtyRecalc()).toBeNull()

    row.state = 'active'
    expect(runMockDirtyRecalc()).toEqual({
      changes: [{ project_id: row.id, dirty: true }],
    })
  })

  it('an unavailable-but-active row is classified (the verdict is over the managed text, not the folder)', () => {
    cleanDirtyFlags()
    const row = activeRows()[1]!
    row.available = false
    row.unavailableReason = 'missing'
    row.dirty = true

    expect(runMockDirtyRecalc()).toEqual({
      changes: [{ project_id: row.id, dirty: true }],
    })
  })

  it('the syncStatus count agrees with the event (MAIN-028/MAIN-024, one DirtyState cache)', async () => {
    // The wire's one-truth pin: the dirty entries the event carries and
    // the dirty_projects count the read aggregates are the same
    // verdicts (the pill and the event fold cannot disagree). The
    // assertion reads BOTH facts and binds them — a dead pass (no
    // event) or a miscounting read reds this test.
    cleanDirtyFlags()
    const rows = activeRows()
    rows[0]!.dirty = true
    rows[2]!.dirty = true

    const emitted = runMockDirtyRecalc()
    expect(emitted).not.toBeNull()
    const status = await mockCommands.syncStatus()
    expect(status.dirty_projects).toBe(emitted!.changes.filter((change) => change.dirty).length)
  })
})

describe('the dirty commit seam (the build-input-armed debounce, D-121/D-625)', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('a committed mock mutation arms the pass: stateDirty emits the dirty verdict (the spec pin)', async () => {
    // The card's acceptance pin: the mock emitter fires on a dirty
    // mutation of the mock. The mutation family does not WRITE the
    // verdict (the real commands don't either — the recalc service
    // derives it), so the test states the world's verdict itself (the
    // flags are the test-driven world, D-298 reading 3) and the
    // committed mutation is the trigger: nothing synchronous, one
    // event after the drain.
    await withStateDirtyListener(async (listener) => {
      cleanDirtyFlags()
      const row = activeRows()[0]!
      row.dirty = true
      expect(listener).not.toHaveBeenCalled()

      await mockCommands.headingCreate('Commit seam', 2, null)
      expect(listener).not.toHaveBeenCalled()

      await settleDirty(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: row.id, dirty: true }],
      })
    })
  })

  it('a burst of mutations collapses into ONE pass (the capacity-1 latch)', async () => {
    await withStateDirtyListener(async (listener) => {
      cleanDirtyFlags()
      const rows = activeRows()
      rows[0]!.dirty = true
      rows[1]!.dirty = true

      // Both commits land inside one tick: the second arm collapses
      // into the pending pass (a full channel swallowed the next
      // `try_send`, and that WAS the coalescing).
      await Promise.all([
        mockCommands.headingCreate('Burst one', 2, null),
        mockCommands.headingCreate('Burst two', 2, null),
      ])

      await settleDirty(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [
          { project_id: rows[0]!.id, dirty: true },
          { project_id: rows[1]!.id, dirty: true },
        ],
      })
    })
  })

  it('a world move at the event’s delivery fires no second pass (no phantom pass)', async () => {
    // The latch's own observable, the D-298 phantom-permit
    // discriminator: two arms inside one tick queue NO second pass, so
    // a world move the consumer makes at the event's delivery waits
    // for the next trigger. Per-arm timers would run a second pass
    // right after the delivery and report the consumer's move as a
    // second event — this oracle is the collapse's kill.
    await withStateDirtyListener(async (listener) => {
      cleanDirtyFlags()
      const rows = activeRows()
      rows[0]!.dirty = true
      listener.mockImplementation(() => {
        rows[1]!.dirty = true
      })

      await Promise.all([
        mockCommands.headingCreate('Burst one', 2, null),
        mockCommands.headingCreate('Burst two', 2, null),
      ])

      await settleDirty(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: rows[0]!.id, dirty: true }],
      })
    })
  })

  it('a pending pass is disarmed by a reset: no stale pass fires into a fresh world', async () => {
    await withStateDirtyListener(async (listener) => {
      cleanDirtyFlags()
      activeRows()[0]!.dirty = true
      await mockCommands.headingCreate('Arms the latch', 2, null)

      resetMockState(PROFILE)
      await passMacrotasks(3)
      expect(listener).not.toHaveBeenCalled()
    })
  })

  it('a pass fired after the record is silent (the follow-up after a syncRun publish)', async () => {
    // The debounced latch armed by syncRun's own project-row writes
    // (a `projects` build-input write, D-625) fires after the command's
    // explicit after-sync passes recorded the world: the follow-up pass
    // diffs empty and emits nothing (the publish is exactly-once on the
    // wire). The dirty verdicts are STAGED observed
    // before the subscription (the real service has always seen them —
    // its startup and commit passes ran before the sync), or the
    // clearing would diff against the clean baseline and be honestly
    // silent.
    cleanDirtyFlags()
    activeRows()[0]!.dirty = true
    runMockDirtyRecalc()
    await withStateDirtyListener(async (listener) => {
      await mockCommands.syncRun(null)
      expect(listener).toHaveBeenCalledTimes(1)

      await passMacrotasks(3)
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })
})

describe('the syncRun after-sync publish (the awaited seam, T-423)', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('the run publishes both cleanings: state://dirty and state://file-changed carry them', async () => {
    // The verdicts are STAGED observed BEFORE subscribing — a pass with
    // no listeners, the session history the real service guarantees
    // (its startup and commit passes ran before the sync). The diff
    // contract's clean baseline makes an UNOBSERVED verdict vanishing
    // under a sync honestly silent — the clearing publishes only
    // against a recorded true. Both twins stage: the dirty pass over
    // the dirty flags, the watch pass over the §5.7 flags.
    cleanDirtyFlags()
    const rows = activeRows()
    rows[0]!.dirty = true
    rows[0]!.externalChanged = true
    rows[1]!.dirty = true
    runMockDirtyRecalc()
    runMockFileWatchRefresh()

    const dirtyListener = vi.fn()
    const fileListener = vi.fn()
    const stopDirty = mockEvents.stateDirty.on(dirtyListener)
    const stopFile = mockEvents.stateFileChanged.on(fileListener)
    try {
      const outcome = await mockCommands.syncRun(null)
      expect(outcome.outcome).toBe('completed')

      // The §5.7 clearing rides the watch pass (the item-(д) wiring);
      // the dirty clearing rides the recalc pass — both BEFORE the
      // answer resolves, in sort_order, one event each.
      expect(dirtyListener).toHaveBeenCalledTimes(1)
      expect(dirtyListener.mock.calls[0]?.[0]).toEqual({
        changes: [
          { project_id: rows[0]!.id, dirty: false },
          { project_id: rows[1]!.id, dirty: false },
        ],
      })
      expect(fileListener).toHaveBeenCalledTimes(1)
      expect(fileListener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: rows[0]!.id, external_changed: false, file_deleted: false }],
      })

      // The rows read back what the events said (MAIN-028's
      // agree-rule).
      expect(rows[0]!.dirty).toBe(false)
      expect(rows[0]!.externalChanged).toBe(false)
      expect(rows[1]!.dirty).toBe(false)
    } finally {
      stopDirty()
      stopFile()
    }
  })

  it('a run that moved nothing publishes nothing (empty diffs are silent)', async () => {
    const dirtyListener = vi.fn()
    const fileListener = vi.fn()
    const stopDirty = mockEvents.stateDirty.on(dirtyListener)
    const stopFile = mockEvents.stateFileChanged.on(fileListener)
    try {
      cleanDirtyFlags()
      // A clean, healthy world: the run writes every row, the passes
      // diff empty, and the wire stays silent.
      await mockCommands.syncRun(null)
      expect(dirtyListener).not.toHaveBeenCalled()
      expect(fileListener).not.toHaveBeenCalled()
    } finally {
      stopDirty()
      stopFile()
    }
  })
})

describe('applyMockFileWatch', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('emits one event with exactly the contradicting verdict, recorded for projects_list', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!

      const emitted = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
      ])

      const expected: FileChangedEventWire = {
        changes: [{ project_id: row.id, external_changed: true, file_deleted: false }],
      }
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(expected)
      expect(emitted).toEqual(expected)
      // Read-back through the command the UI actually calls, not the row
      // it maps from: `projects_list` must serve what the event said
      // (MAIN-028's agree-rule).
      const column = (await mockCommands.projectsList(null)).find((p) => p.id === row.id)
      expect(column?.external_changed).toBe(true)
      expect(column?.file_deleted).toBe(false)
    })
  })

  it('is silent when the recorded verdict already holds', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!

      const first = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
      ])
      const repeated = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
      ])

      expect(first).not.toBeNull()
      expect(repeated).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('reports a flagged row the session never classified (the clean baseline)', async () => {
    // D-137: the baseline is CLEAN, not the row's own flags — the
    // startup pass reports exactly the projects found modified or
    // deleted, so a world whose row already carries a marking (the
    // fixture seeding, a direct row edit) IS a change on its first
    // classified pass. The row flag is set by hand: the world moved
    // without a pass, and the pass sees it against the clean baseline.
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!
      row.externalChanged = false
      row.fileDeleted = false
      row.externalChanged = true

      const emitted = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
      ])

      expect(emitted).toEqual({
        changes: [{ project_id: row.id, external_changed: true, file_deleted: false }],
      })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('emits the clearing in the other direction (the marking clears through the event)', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!
      applyMockFileWatch([{ projectId: row.id, externalChanged: true, fileDeleted: false }])

      const cleared = applyMockFileWatch([
        { projectId: row.id, externalChanged: false, fileDeleted: false },
      ])

      expect(cleared).toEqual({
        changes: [{ project_id: row.id, external_changed: false, file_deleted: false }],
      })
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })

  it('an empty pass is silent (the event is never emitted with an empty diff)', async () => {
    await withFileChangedListener(async (listener) => {
      expect(applyMockFileWatch([])).toBeNull()
      expect(listener).not.toHaveBeenCalled()
    })
  })

  it('batches one pass into one event ordered by sort_order', async () => {
    await withFileChangedListener(async (listener) => {
      const rows = activeRows()
      expect(rows.length).toBeGreaterThanOrEqual(2)
      const [first, second] = rows

      // Verdicts handed over in reverse order: the event must still come
      // out in probe order (sort_order), each entry carrying its own
      // verdict pair.
      const emitted = applyMockFileWatch([
        { projectId: second.id, externalChanged: true, fileDeleted: false },
        { projectId: first.id, externalChanged: false, fileDeleted: true },
      ])

      expect(emitted).toEqual({
        changes: [
          { project_id: first.id, external_changed: false, file_deleted: true },
          { project_id: second.id, external_changed: true, file_deleted: false },
        ],
      })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps one change entry for a project listed twice, its last verdict', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!

      const emitted = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
        { projectId: row.id, externalChanged: false, fileDeleted: true },
      ])

      expect(emitted).toEqual({
        changes: [{ project_id: row.id, external_changed: false, file_deleted: true }],
      })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('skips archived rows: the pass reads the watch set', async () => {
    await withFileChangedListener(async (listener) => {
      const archived = mockState().projects.find((r) => r.state === 'archived')!
      expect(archived).toBeDefined()

      const emitted = applyMockFileWatch([
        { projectId: archived.id, externalChanged: true, fileDeleted: false },
      ])

      expect(emitted).toBeNull()
      expect(listener).not.toHaveBeenCalled()
      // Skipped, not recorded — and not written: SYS-007's set never
      // classified the row, so its column keeps the archived zeros.
      expect(archived.externalChanged).toBe(false)
      expect(archived.fileDeleted).toBe(false)
    })
  })

  it('skips unavailable rows: SYS-007 watches only available projects', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!
      // The world stated by hand (the fixture seeding carries its own
      // §5.7 picks): the row starts clean.
      row.externalChanged = false
      row.fileDeleted = false
      // The flip arms the availability listener's deferred refresh —
      // this test makes no macrotask await, so the pending pass cannot
      // fire mid-body (and the next test's reset disarms it).
      applyMockAvailability([{ projectId: row.id, available: false, unavailableReason: 'missing' }])

      const emitted = applyMockFileWatch([
        { projectId: row.id, externalChanged: true, fileDeleted: false },
      ])

      expect(emitted).toBeNull()
      expect(listener).not.toHaveBeenCalled()
      // Skipped, not written: the row left the watch set, the verdict
      // never moved.
      expect(row.externalChanged).toBe(false)
      expect(row.fileDeleted).toBe(false)
    })
  })

  it('throws on an unknown project id instead of dropping it silently', async () => {
    await withFileChangedListener(async (listener) => {
      const row = activeRows()[0]!
      // The world stated by hand (the fixture seeding carries its own
      // §5.7 picks): the row starts clean.
      row.externalChanged = false
      row.fileDeleted = false

      // The whole pass is rejected before any side effect: the known row
      // must not be half-advanced with no event emitted.
      expect(() =>
        applyMockFileWatch([
          { projectId: row.id, externalChanged: true, fileDeleted: false },
          { projectId: 'no-such-id', externalChanged: false, fileDeleted: false },
        ]),
      ).toThrow(/unknown project id no-such-id/)

      expect(listener).not.toHaveBeenCalled()
      expect(row.externalChanged).toBe(false)
      expect(row.fileDeleted).toBe(false)
      // The cache half of all-or-nothing: a valid pass with the same
      // verdict must still EMIT — a pass that had polluted the session
      // cache before throwing would make it silent.
      expect(
        applyMockFileWatch([{ projectId: row.id, externalChanged: true, fileDeleted: false }]),
      ).not.toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })
})

describe('runMockFileWatchRefresh', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('re-derives every watched row: silent when healthy, the flagged ones on the pass, idempotent after', async () => {
    // The startup pin (D-137): the world is classified from scratch —
    // an all-healthy world is silent, the flagged rows are reported
    // exactly once each, in `sort_order`, and the recorded world
    // re-derives silent (emit-then-record).
    await withFileChangedListener(async (listener) => {
      const rows = activeRows()
      for (const row of rows) {
        row.externalChanged = false
        row.fileDeleted = false
      }
      expect(runMockFileWatchRefresh()).toBeNull()
      expect(listener).not.toHaveBeenCalled()

      rows[0]!.externalChanged = true
      rows[2]!.fileDeleted = true
      const emitted = runMockFileWatchRefresh()
      expect(emitted).toEqual({
        changes: [
          { project_id: rows[0]!.id, external_changed: true, file_deleted: false },
          { project_id: rows[2]!.id, external_changed: false, file_deleted: true },
        ],
      })
      expect(listener).toHaveBeenCalledTimes(1)

      expect(runMockFileWatchRefresh()).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('prunes a leaver silently and its return is a first observation (the watch set follows availability)', async () => {
    // SYS-007's set rule through the full pass: an unavailable row
    // leaves the set — no event for it (its column shows
    // unavailable), its cache entry pruned — and when the folder
    // returns, its standing marking is reported again against the
    // clean baseline.
    await withFileChangedListener(async (listener) => {
      for (const row of activeRows()) {
        row.externalChanged = false
        row.fileDeleted = false
      }
      const row = activeRows()[0]!
      row.externalChanged = true
      runMockFileWatchRefresh()
      expect(listener).toHaveBeenCalledTimes(1)

      applyMockAvailability([{ projectId: row.id, available: false, unavailableReason: 'missing' }])
      const evicted = runMockFileWatchRefresh()
      expect(evicted).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)

      applyMockAvailability([{ projectId: row.id, available: true }])
      const returned = runMockFileWatchRefresh()
      expect(returned).toEqual({
        changes: [{ project_id: row.id, external_changed: true, file_deleted: false }],
      })
      expect(listener).toHaveBeenCalledTimes(2)

      // Whatever availability triggers are still pending fire into an
      // already-recorded world: silence (the explicit passes above
      // recorded every verdict they found).
      await passMacrotasks(3)
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })

  it('reports the world moved under a recorded pass: the after-sync clearing', async () => {
    // D-137: "a sync's write clears the marking — the MAIN-028 icon
    // must clear, and it does through this event." The mock `syncRun`
    // clears the written rows' §5.7 flags directly (its documented
    // after-sync half); the refresh pass is the wire half the real
    // pipeline awaits (`refresh_after_sync`) — here the test drives it
    // over hand-cleared rows, the same world move.
    await withFileChangedListener(async (listener) => {
      for (const row of activeRows()) {
        row.externalChanged = false
        row.fileDeleted = false
      }
      const row = activeRows()[1]!
      row.externalChanged = true
      runMockFileWatchRefresh()
      expect(listener).toHaveBeenCalledTimes(1)

      row.externalChanged = false
      const cleared = runMockFileWatchRefresh()
      expect(cleared).toEqual({
        changes: [{ project_id: row.id, external_changed: false, file_deleted: false }],
      })
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })
})

describe('the availability trigger coalescing (P3-5)', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('arms exactly one deferred pass: nothing synchronous, one event after the drain', async () => {
    // The availability listener's permit is consumed by the service
    // task AFTER the delivery, never inside it — the mock's pass is a
    // macrotask away, and one burst yields one pass.
    await withFileChangedListener(async (listener) => {
      const rows = activeRows()
      for (const row of rows) {
        row.externalChanged = false
        row.fileDeleted = false
      }
      rows[1]!.externalChanged = true

      applyMockAvailability([
        { projectId: rows[0]!.id, available: false, unavailableReason: 'missing' },
      ])
      expect(listener).not.toHaveBeenCalled()

      await settleFileChanged(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: rows[1]!.id, external_changed: true, file_deleted: false }],
      })
    })
  })

  it('a newer state supersedes the pending pass: the one event carries the pass-time world', async () => {
    // The P3-5 fix's last-wins, pinned positively: the first trigger's
    // world carries the marking on one row, and the world moves under
    // the pending pass — the marking left that row and sits on another
    // — before the second trigger collapses into the same pending
    // pass. The ONE emitted event must carry exactly the pass-time
    // verdict: a pass that ran per trigger would emit twice (the round-
    // 1 battery's snapshot-at-arm mutation emitted the FIRST row's
    // entry, and a missed pass emits nothing), so any of those breaks
    // this oracle. (The latch-collapse mutation itself is the
    // phantom-permit test's kill, not this one.)
    await withFileChangedListener(async (listener) => {
      const rows = activeRows()
      for (const row of rows) {
        row.externalChanged = false
        row.fileDeleted = false
      }

      rows[0]!.externalChanged = true
      applyMockAvailability([
        { projectId: rows[2]!.id, available: false, unavailableReason: 'missing' },
      ])
      // The world moves under the pending pass: the marking left
      // rows[0] and sits on rows[1] now.
      rows[0]!.externalChanged = false
      rows[1]!.externalChanged = true
      applyMockAvailability([
        { projectId: rows[2]!.id, available: false, unavailableReason: 'not_readable' },
      ])

      await settleFileChanged(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: rows[1]!.id, external_changed: true, file_deleted: false }],
      })
    })
  })

  it('a burst collapses into one permit: a world move at the event lands fires nothing', async () => {
    // The refresh-pending flag's own observable (P3-5: "pushing a
    // `Refresh` only on false→true"): two triggers inside one tick
    // produce ONE pass — and when the world moves again the moment the
    // event is delivered (a consumer's reaction can move it), no
    // second pass fires, because the burst queued no phantom permit:
    // the real service only ever runs a pass on a command.
    const rows = activeRows()
    for (const row of rows) {
      row.externalChanged = false
      row.fileDeleted = false
    }
    const flagged = rows[1]!
    let worldMoved = false

    await withFileChangedListener(async (listener) => {
      // The consumer's reaction: the world moves at the first event.
      listener.mockImplementation(() => {
        worldMoved = true
        flagged.externalChanged = false
      })

      flagged.externalChanged = true
      applyMockAvailability([
        { projectId: rows[0]!.id, available: false, unavailableReason: 'missing' },
      ])
      applyMockAvailability([
        { projectId: rows[2]!.id, available: false, unavailableReason: 'not_readable' },
      ])

      await settleFileChanged(listener, 1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(worldMoved).toBe(true)
      expect(listener.mock.calls[0]?.[0]).toEqual({
        changes: [{ project_id: flagged.id, external_changed: true, file_deleted: false }],
      })

      // The move happened after the burst's ONE pass recorded the
      // world: no further event may arrive.
      await passMacrotasks(4)
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  it('a pending pass is disarmed by a reset: no stale pass fires into a fresh world', async () => {
    // `resetMockState` clears the latch: the world the stale pass would
    // have classified no longer exists — here the fresh world holds a
    // marking the stale pass would happily report if it fired.
    await withFileChangedListener(async (listener) => {
      applyMockAvailability([
        { projectId: activeRows()[0]!.id, available: false, unavailableReason: 'missing' },
      ])
      resetMockState(PROFILE)
      activeRows()[1]!.externalChanged = true

      await passMacrotasks(5)
      expect(listener).not.toHaveBeenCalled()
    })
  })
})

describe('the file-changed injection seam', () => {
  beforeEach(() => {
    resetMockState(PROFILE)
  })

  it('serves the watchX options idiom end to end: the injected subscription folds the diffs', async () => {
    // D-137's follow-up 7, the frontend half: the consumer tests'
    // deliverable. The consumer has landed since (T-178: the projects
    // store's `watchFileChanges` — the same options field, folding the
    // diff entries into the columns); this test keeps pinning the
    // seam's end-to-end shape over the REAL mock: subscribe by the
    // accessor, and the world moves through the Backend-side seam
    // (`applyMockFileWatch`).
    const seen: ProjectFileChangeWire[] = []
    const consumerEvents = { onFileChanged: mockEvents.stateFileChanged.on }
    const stop = consumerEvents.onFileChanged((payload) => seen.push(...payload.changes))
    const row = activeRows()[0]!
    try {
      applyMockFileWatch([{ projectId: row.id, externalChanged: true, fileDeleted: false }])
      applyMockFileWatch([{ projectId: row.id, externalChanged: false, fileDeleted: false }])

      expect(seen).toEqual([
        { project_id: row.id, external_changed: true, file_deleted: false },
        { project_id: row.id, external_changed: false, file_deleted: false },
      ])
    } finally {
      stop()
    }
    // Unsubscribed: the next diff does not reach the folded state.
    const other = activeRows()[1]!
    applyMockFileWatch([{ projectId: other.id, externalChanged: true, fileDeleted: false }])
    expect(seen).toEqual([
      { project_id: row.id, external_changed: true, file_deleted: false },
      { project_id: row.id, external_changed: false, file_deleted: false },
    ])
  })
})
