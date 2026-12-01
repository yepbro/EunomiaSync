// The projects store's unit spec (T-153; the card's done-when: "юнит-
// тесты store на моках"). Vitest runs against the mock IPC backend
// (vite.config.ts's env), so `ipc.commands` IS the mock here; the two
// event subscriptions (availability, and T-178's file-changed) are
// driven through the mock bus's accessors — the same payload types the
// facade's `ipc.events` seam carries (T-417/D-373) — plus a hand-rolled
// bus for the unsubscribe semantics.
//
// The oracles: the mock world's rows (the tests set the verdict facts
// on them directly — the §5.7-marking posture mock/state.ts documents),
// the D-112 fold semantics (id-keyed, unknown ids dropped, the read is
// the truth), the D-298 diff contract (the file-changed family's third
// instance), and the mapper spec's already-pinned precedence table.

import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ipc } from '../../ipc'
import { formatDateTime } from '../../date'
import type { FileChangedEventWire, ProjectColumnEntryWire } from '../../ipc/contract'
import { mockCommands } from '../../ipc/mock/commands'
import { mockEventBus, mockEvents } from '../../ipc/mock/events'
import { mockAppError } from '../../ipc/mock/errors'
import {
  applyMockFileWatch,
  mockState,
  resetMockState,
  runMockFileWatchRefresh,
  type MockProjectRow,
} from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useProjectsStore, type AvailabilityEvents, type FileChangedEvents } from './store'
import type { ProjectAvailabilityEventWire } from '../../ipc/contract'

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

/** The mock's active rows, in `sort_order` — the expected column order. */
function activeRowsInOrder(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/**
 * States the world's verdict flags from zero: the fixture generator
 * seeds mixed §5.7 markings by design, and a test that asserts a
 * specific status must OWN the whole verdict set, not diff against a
 * hidden baseline (the §5.7 posture, completed).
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
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  // A spy on the facade restores; and the bus is a module SINGLETON —
  // a store subscription leaking past a test would double-apply later
  // emissions, so the empty-bus invariant is pinned, not assumed.
  vi.restoreAllMocks()
  expect(mockEventBus.listenerCount()).toBe(0)
})

describe('useProjectsStore.load', () => {
  it('serves the ACTIVE columns in wire order, mapped to view-models', async () => {
    const store = useProjectsStore()
    expect(store.loaded).toBe(false)

    // The §5.7 posture: the test states the verdict facts, the wire
    // carrier maps them — three distinct statuses across a fully
    // stated world (no fixture baseline leaks in).
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    rows[1].externalChanged = true
    rows[2].available = false
    rows[2].unavailableReason = 'missing'
    const stamp = '2026-11-17T13:03:22.123Z'
    rows[0].lastSyncedAt = stamp

    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    const expected = rows.map((row) => row.id)
    expect(store.columns.map((column) => column.id)).toEqual(expected)
    expect(store.columns).toHaveLength(3)
    // The view-model, not the wire row: the display facts carry over.
    expect(store.columns[0].name).toBe(rows[0].name)
    expect(store.columns[0].label).toBe(rows[0].label)
    expect(store.columns[0].color).toBe(rows[0].color)
    // The precedence table's three arms, reached through the real mock
    // world (the table itself is pinned in mappers.spec.ts).
    expect(store.columns[0].status).toBe('dirty')
    expect(store.columns[1].status).toBe('external')
    expect(store.columns[2].status).toBe('unavailable')
    // The stamp: the raw instant rides beside the display form, and
    // the display form is the date module's system-defaults rendering
    // of that same instant (the wiring pinned, not the rendering —
    // both sides call the module with no options).
    expect(store.columns[0].lastSyncedAt).toBe(stamp)
    expect(store.columns[0].syncedAt).toBe(formatDateTime(stamp))
    expect(store.columns[1].lastSyncedAt).toBeNull()
    expect(store.columns[1].syncedAt).toBeNull()
  })

  it('omits archived rows (the default active read; the D-10 widening is another card)', async () => {
    const store = useProjectsStore()
    await store.load()
    const archivedIds = mockState()
      .projects.filter((row) => row.state === 'archived')
      .map((row) => row.id)
    expect(archivedIds.length).toBeGreaterThan(0)
    for (const id of archivedIds) {
      expect(store.byId.get(id)).toBeUndefined()
    }
  })

  it('records the §7.10 envelope on failure and keeps the last good list', async () => {
    const store = useProjectsStore()
    await store.load()
    const goodIds = store.columns.map((column) => column.id)

    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValue(rejection)
    await store.load()

    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(true)
    // The envelope's CONTENT is the contract (the store proxy hands a
    // reactive twin, not the caught object — identity is not it).
    expect(store.loadError).toStrictEqual(rejection)
    // A stale truth beats no truth: the previous columns survive.
    expect(store.columns.map((column) => column.id)).toEqual(goodIds)
  })

  it('marks a non-envelope rejection as a failure without pretending it is one', async () => {
    const store = useProjectsStore()
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValue(new Error('boom'))
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
    expect(store.columns).toHaveLength(0)
  })

  it('does not present a two-field impostor as the envelope — params must hold', async () => {
    const store = useProjectsStore()
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValue({
      code: 'E_DB_CORRUPT',
      message_key: 'error.db.corrupt',
    })
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('replays a diff that arrives mid-load over the installed list — never lost to the install', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    // The REAL wiring path: the store watches the bus, then a read
    // starts, then the event fires — the buffering must hold it.
    store.watchAvailability({ onAvailabilityChange: mockEvents.stateProjectAvailability.on })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // Hold the read in flight; the real mock answers only when
    // released. The ORIGINAL is captured BEFORE the spy — the gate's
    // continuation must call the real read, not re-enter the mock
    // implementation (a self-referencing spy is an endless microtask
    // chain that starves the event loop and burns the fork's heap).
    const realProjectsList = mockCommands.projectsList
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(
      () => gate.then(() => realProjectsList(null)) as Promise<ProjectColumnEntryWire[]>,
    )
    const loadPromise = store.load()
    const target = activeRowsInOrder()[0]
    // The event fires while the read is in flight: newer than the
    // snapshot the read will install — the store must not lose it.
    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    expect(store.columns).toHaveLength(0)
    release()
    await loadPromise
    expect(store.columns).toHaveLength(3)
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
    expect(store.byId.get(target.id)?.unavailableReason).toBe('missing')
    store.stopAvailabilityWatching()
  })

  it('gates overlapping reads: a diff mid-flight survives both installs', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    store.watchAvailability({ onAvailabilityChange: mockEvents.stateProjectAvailability.on })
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
    const realProjectsList = mockCommands.projectsList
    let call = 0
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(() => {
      call += 1
      const gate = call === 1 ? gateA : gateB
      return gate.then(() => realProjectsList(null)) as Promise<ProjectColumnEntryWire[]>
    })
    const loadA = store.load()
    const loadB = store.load()
    const target = activeRowsInOrder()[0]
    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    // A settles first: superseded — it must NOT drain the buffer onto
    // its own snapshot, because B's newer install would bury the fold.
    releaseA()
    await loadA
    releaseB()
    await loadB
    expect(store.columns).toHaveLength(3)
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
    expect(store.byId.get(target.id)?.unavailableReason).toBe('missing')
    store.stopAvailabilityWatching()
  })

  it('replays a mid-flight diff over the KEPT list when the read fails', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const keptIds = store.columns.map((column) => column.id)
    store.watchAvailability({ onAvailabilityChange: mockEvents.stateProjectAvailability.on })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(
      () => gate.then(() => Promise.reject(rejection)) as Promise<never>,
    )
    const loadPromise = store.load()
    const target = store.columns[0]
    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    release()
    await loadPromise
    // The failed read's aftermath: the envelope recorded, the last
    // good list kept, and the buffered diff still folded over it.
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    expect(store.columns.map((column) => column.id)).toEqual(keptIds)
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
    expect(store.byId.get(target.id)?.unavailableReason).toBe('missing')
    store.stopAvailabilityWatching()
  })
})

describe('useProjectsStore.byId (the identity rule)', () => {
  it('resolves columns by id and nothing else', async () => {
    const store = useProjectsStore()
    await store.load()
    const row = activeRowsInOrder()[0]
    const column = store.byId.get(row.id)
    expect(column?.name).toBe(row.name)
    // A DISPLAY name is not a key: two rows may share one, an id never.
    expect(store.byId.get(row.name)).toBeUndefined()
    expect(store.byId.get('no-such-id')).toBeUndefined()
  })
})

describe('useProjectsStore.applyAvailability (the D-112 fold)', () => {
  it('flips a named project by id and recomputes its status', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    expect(target.status).toBe('ok')

    store.applyAvailability({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'not_a_directory' }],
    })

    const flipped = store.byId.get(target.id)
    expect(flipped?.status).toBe('unavailable')
    expect(flipped?.unavailableReason).toBe('not_a_directory')
    // The rest of the list is untouched.
    expect(store.columns).toHaveLength(3)
    expect(store.columns[1].status).not.toBe('unavailable')
  })

  it('drops changes for unknown ids — a benign race, reconciled by the next read', async () => {
    const store = useProjectsStore()
    await store.load()
    const before = store.columns
    store.applyAvailability({
      changes: [{ project_id: 'no-such-id', available: false, unavailable_reason: 'missing' }],
    })
    expect(store.columns).toBe(before)
    expect(store.columns).toHaveLength(3)
  })

  it('recovers by id: available again clears the reason and recomputes, not to ok blindly', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    store.applyAvailability({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    store.applyAvailability({
      changes: [{ project_id: target.id, available: true, unavailable_reason: null }],
    })
    const recovered = store.byId.get(target.id)
    expect(recovered?.status).toBe('ok')
    expect(recovered?.unavailableReason).toBeNull()
  })
})

describe('useProjectsStore.watchAvailability (the subscription seam)', () => {
  /** A minimal controllable bus standing in for the facade's ipc.events. */
  function fakeBus(): AvailabilityEvents & {
    emit: (payload: ProjectAvailabilityEventWire) => void
  } {
    let listener: ((payload: ProjectAvailabilityEventWire) => void) | null = null
    return {
      onAvailabilityChange: (next) => {
        listener = next
        return () => {
          listener = null
        }
      },
      emit: (payload) => listener?.(payload),
    }
  }

  it('applies event payloads that arrive through the seam', async () => {
    const store = useProjectsStore()
    await store.load()
    const bus = fakeBus()
    store.watchAvailability(bus)
    const target = store.columns[0]
    bus.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
  })

  it('stops applying after the unsubscribe — no ghost listener', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const bus = fakeBus()
    store.watchAvailability(bus)
    store.stopAvailabilityWatching()
    const target = store.columns[0]
    bus.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    expect(store.byId.get(target.id)?.status).toBe('ok')
  })

  it('replaces the previous subscription on a second watch', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const first = fakeBus()
    const second = fakeBus()
    store.watchAvailability(first)
    store.watchAvailability(second)
    const target = store.columns[0]
    first.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    expect(store.byId.get(target.id)?.status).toBe('ok')
    second.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'missing' }],
    })
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
  })

  it('subscribes the REAL mock bus accessor — the payload type the app will pass', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    store.watchAvailability({ onAvailabilityChange: mockEvents.stateProjectAvailability.on })
    const target = store.columns[0]
    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: false, unavailable_reason: 'no_git_entry' }],
    })
    const flipped = store.byId.get(target.id)
    expect(flipped?.status).toBe('unavailable')
    expect(flipped?.unavailableReason).toBe('no_git_entry')

    store.stopAvailabilityWatching()
    mockEvents.stateProjectAvailability.emit({
      changes: [{ project_id: target.id, available: true, unavailable_reason: null }],
    })
    expect(store.byId.get(target.id)?.status).toBe('unavailable')
  })
})

// ---------------------------------------------------------------------------
// The state://file-changed family (T-178, §5.7 SYS-008): the fold, the
// seam, and the after-sync pass. The oracles: the D-298 diff contract
// (id-keyed, unknown ids dropped, the read is the truth) and SYS-008's
// independence sentence — the §5.7 pair and the dirty flag are
// different services' truths, and the header shows ONE state by the
// MAIN-028 precedence.
// ---------------------------------------------------------------------------

describe('useProjectsStore.applyFileChange (the §5.7 fold)', () => {
  it('flips a named project to external by id and keeps the dirty flag — the states never mix (SYS-008)', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    expect(target.status).toBe('dirty')

    store.applyFileChange({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })

    const flipped = store.byId.get(target.id)
    // The header shows the §5.7 state (MAIN-028's precedence: external
    // outranks dirty) while the DB-021 truth stays recorded.
    expect(flipped?.status).toBe('external')
    expect(flipped?.externalChanged).toBe(true)
    expect(flipped?.dirty).toBe(true)
    // The rest of the list is untouched.
    expect(store.columns).toHaveLength(3)
    expect(store.columns[1].status).toBe('ok')
  })

  it('a cleared external verdict falls back to dirty, never to ok blindly', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    store.applyFileChange({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.byId.get(target.id)?.status).toBe('external')

    store.applyFileChange({
      changes: [{ project_id: target.id, external_changed: false, file_deleted: false }],
    })
    // The dirty truth re-surfaces once the §5.7 marking clears — a
    // clean-looking column over a dirty project would be the mix lie.
    expect(store.byId.get(target.id)?.status).toBe('dirty')
    expect(store.byId.get(target.id)?.externalChanged).toBe(false)
  })

  it('a deleted target shows deleted and outranks the held flags (the precedence)', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    store.applyFileChange({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: true }],
    })
    const flipped = store.byId.get(target.id)
    expect(flipped?.status).toBe('deleted')
    expect(flipped?.fileDeleted).toBe(true)
    expect(flipped?.externalChanged).toBe(true)
    expect(flipped?.dirty).toBe(true)
  })

  it('drops changes for unknown ids — the columns untouched (the benign race)', async () => {
    const store = useProjectsStore()
    await store.load()
    const before = store.columns
    store.applyFileChange({
      changes: [{ project_id: 'no-such-id', external_changed: true, file_deleted: false }],
    })
    expect(store.columns).toBe(before)
    expect(store.columns).toHaveLength(3)
  })

  it('an unavailable row keeps its precedence: the pair records, the status stays unavailable', async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].available = false
    rows[0].unavailableReason = 'missing'
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    expect(target.status).toBe('unavailable')

    store.applyFileChange({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    const folded = store.byId.get(target.id)
    expect(folded?.status).toBe('unavailable')
    expect(folded?.externalChanged).toBe(true)
  })

  it('an empty changes payload is a no-op — the outcome pin, not the guard', async () => {
    const store = useProjectsStore()
    await store.load()
    const before = store.columns
    store.applyFileChange({ changes: [] })
    // The required outcome holds even without the early return (the
    // touched-flag rule assigns nothing): this pins the OBSERVABLE —
    // an empty diff never touches the columns.
    expect(store.columns).toBe(before)
  })

  it('a duplicate id inside one payload keeps the LAST pair — one pass net effect', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    store.applyFileChange({
      changes: [
        { project_id: target.id, external_changed: true, file_deleted: false },
        { project_id: target.id, external_changed: false, file_deleted: true },
      ],
    })
    const folded = store.byId.get(target.id)
    expect(folded?.externalChanged).toBe(false)
    expect(folded?.fileDeleted).toBe(true)
    expect(folded?.status).toBe('deleted')
  })
})

describe('useProjectsStore.watchFileChanges (the subscription seam)', () => {
  /** A minimal controllable bus standing in for the facade's ipc.events. */
  function fakeBus(): FileChangedEvents & {
    emit: (payload: FileChangedEventWire) => void
  } {
    let listener: ((payload: FileChangedEventWire) => void) | null = null
    return {
      onFileChanged: (next) => {
        listener = next
        return () => {
          listener = null
        }
      },
      emit: (payload) => listener?.(payload),
    }
  }

  it('re-reads projects_list at registration — a verdict recorded before the listener surfaces without any event (T-281/D-401)', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const target = store.columns[0]
    expect(store.byId.get(target.id)?.status).toBe('ok')
    // The D-144 P3-5 window, stated in the mock twin: the backend
    // records the verdict BEFORE the frontend registers — the world's
    // row flag moves silently (no bus emission, no cache write; the
    // event family cannot carry this fact to a listener that does not
    // exist yet — Tauri does not replay).
    activeRowsInOrder()[0].externalChanged = true
    // The registration reconciles: the re-read carries the fresh
    // verdict — the marking surfaces WITHOUT any event delivered.
    await store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    expect(store.byId.get(target.id)?.status).toBe('external')
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    store.stopFileChangesWatching()
  })

  it('applies event payloads that arrive through the seam', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const bus = fakeBus()
    await store.watchFileChanges(bus)
    const target = store.columns[0]
    bus.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.byId.get(target.id)?.status).toBe('external')
  })

  it('stops applying after the unsubscribe — no ghost listener', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const bus = fakeBus()
    await store.watchFileChanges(bus)
    store.stopFileChangesWatching()
    const target = store.columns[0]
    bus.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.byId.get(target.id)?.status).toBe('ok')
  })

  it('replaces the previous subscription on a second watch', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const first = fakeBus()
    const second = fakeBus()
    await store.watchFileChanges(first)
    await store.watchFileChanges(second)
    const target = store.columns[0]
    first.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.byId.get(target.id)?.status).toBe('ok')
    second.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.byId.get(target.id)?.status).toBe('external')
  })

  it('subscribes the REAL mock bus accessor — the world moves through the Backend-side seam (D-298)', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    await store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const target = store.columns[0]
    // The debounced watch delivery twin moves the world: the row is
    // flagged, the diff emits, the store folds it.
    applyMockFileWatch([{ projectId: target.id, externalChanged: true, fileDeleted: false }])
    expect(store.byId.get(target.id)?.status).toBe('external')

    // The contradicting delivery clears it through the same seam.
    applyMockFileWatch([{ projectId: target.id, externalChanged: false, fileDeleted: false }])
    expect(store.byId.get(target.id)?.status).toBe('ok')

    // Unsubscribed: the next diff does not reach the columns.
    store.stopFileChangesWatching()
    applyMockFileWatch([{ projectId: target.id, externalChanged: true, fileDeleted: false }])
    expect(store.byId.get(target.id)?.status).toBe('ok')
  })

  it('replays a file-changed diff that arrives during the registration read over the installed list — never lost to the install', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // The availability battery's trap: the ORIGINAL is captured BEFORE
    // the spy, so the gate's continuation calls the real read.
    const realProjectsList = mockCommands.projectsList
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(
      () => gate.then(() => realProjectsList(null)) as Promise<ProjectColumnEntryWire[]>,
    )
    // The registration's OWN read, gated mid-flight (T-281/D-401): the
    // listener is already live (registered BEFORE the read starts —
    // the wiring invariant), the install has not happened.
    const watchPromise = store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const target = activeRowsInOrder()[0]
    mockEvents.stateFileChanged.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    expect(store.columns).toHaveLength(0)
    release()
    await watchPromise
    expect(store.columns).toHaveLength(3)
    expect(store.byId.get(target.id)?.status).toBe('external')
    store.stopFileChangesWatching()
  })

  it('gates overlapping reads: a file-changed diff mid-flight survives both installs (round-1 P2-1)', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve
    })
    // The availability battery's two-gate trap: each continuation calls
    // the ORIGINAL, first call → A, second → B. A read is superseded by
    // any later start; only the NEWEST generation may drain the buffer.
    const realProjectsList = mockCommands.projectsList
    let call = 0
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(() => {
      call += 1
      const gate = call === 1 ? gateA : gateB
      return gate.then(() => realProjectsList(null)) as Promise<ProjectColumnEntryWire[]>
    })
    // Call #1 is the registration's own read (T-281/D-401); the
    // explicit load() is #2 — the registration read is the SUPERSEDED
    // one here.
    const watchPromise = store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const loadB = store.load()
    const target = activeRowsInOrder()[0]
    mockEvents.stateFileChanged.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    // A settles first: superseded — it must NOT drain the buffer onto
    // its own snapshot, because B's newer install would bury the fold.
    releaseA()
    await watchPromise
    releaseB()
    await loadB
    expect(store.columns).toHaveLength(3)
    expect(store.byId.get(target.id)?.status).toBe('external')
    store.stopFileChangesWatching()
  })

  it('gates overlapping reads in reverse resolution — the superseded snapshot cannot bury the fresh install (round-1 review P2-1)', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve
    })
    const realProjectsList = mockCommands.projectsList
    let call = 0
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(() => {
      call += 1
      if (call === 1) {
        // A's wire answer materializes at CALL time — the world as of
        // the registration's start — so it is genuinely stale by the
        // time it lands (the mock reads the rows lazily at release
        // time otherwise, and the bury would be invisible).
        const stale = realProjectsList(null)
        return gateA.then(() => stale) as Promise<ProjectColumnEntryWire[]>
      }
      return gateB.then(() => realProjectsList(null)) as Promise<ProjectColumnEntryWire[]>
    })
    // A = the registration's own read; the explicit load() is #2 (B).
    const watchPromise = store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const loadB = store.load()
    // The world moves AFTER A's snapshot materialized: a marking lands.
    const freshRow = activeRowsInOrder()[0]
    freshRow.externalChanged = true
    // The REVERSE resolution order: the NEWEST read settles first and
    // installs the fresh world; the superseded A lands LAST.
    releaseB()
    await loadB
    expect(store.byId.get(freshRow.id)?.status).toBe('external')
    releaseA()
    await watchPromise
    // A's stale snapshot must not bury B's fresh install: the marking
    // the world gained after A's snapshot still shows. Without the
    // install gate A lands its clean, older list last — 'ok', red.
    expect(store.byId.get(freshRow.id)?.status).toBe('external')
    store.stopFileChangesWatching()
  })

  it('replays a mid-flight file-changed diff over the KEPT list when the registration read fails (round-1 P2-1)', async () => {
    cleanVerdicts()
    const store = useProjectsStore()
    await store.load()
    const keptIds = store.columns.map((column) => column.id)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'projectsList').mockImplementation(
      () => gate.then(() => Promise.reject(rejection)) as Promise<never>,
    )
    // The registration's OWN read is the failing one (T-281/D-401).
    const watchPromise = store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const target = store.columns[0]
    mockEvents.stateFileChanged.emit({
      changes: [{ project_id: target.id, external_changed: true, file_deleted: false }],
    })
    release()
    await watchPromise
    // The failed read's aftermath: the envelope recorded, the last
    // good list kept, and the buffered diff still folded over it.
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    expect(store.columns.map((column) => column.id)).toEqual(keptIds)
    expect(store.byId.get(target.id)?.status).toBe('external')
    // The listener SURVIVED the failed registration read (round-1
    // P3-1): a POST-failure delivery still folds — the buffered drain
    // above runs whether or not a subscription is live, so only a
    // fresh delivery proves the listener. A registration that dropped
    // the listener on the failure path turns this red.
    mockEvents.stateFileChanged.emit({
      changes: [{ project_id: target.id, external_changed: false, file_deleted: true }],
    })
    expect(store.byId.get(target.id)?.status).toBe('deleted')
    store.stopFileChangesWatching()
  })
})

describe('the after-sync update (SYS-008: the §5.7 state is recomputed right after a sync)', () => {
  it("the after-sync full pass publishes the written row's clearing and the column recovers — to dirty, not ok blindly", async () => {
    cleanVerdicts()
    const rows = activeRowsInOrder()
    rows[0].dirty = true
    const store = useProjectsStore()
    await store.load()
    // Before the sync the watcher saw the external edit.
    await store.watchFileChanges({ onFileChanged: mockEvents.stateFileChanged.on })
    const target = store.columns[0]
    applyMockFileWatch([{ projectId: target.id, externalChanged: true, fileDeleted: false }])
    expect(store.byId.get(target.id)?.status).toBe('external')

    // The write half, in the mock's documented posture (D-298 reading
    // 6b): the mock syncRun clears a written row's §5.7 flags directly
    // and silently — the wire half of the after-sync pass is the FULL
    // pass below, the seam the real pipeline's Refresh serves ("the
    // service cannot tell the triggers apart").
    const row = rows[0]
    row.externalChanged = false
    row.fileDeleted = false
    runMockFileWatchRefresh()

    // The event folded: the external marking cleared, and the still-
    // recorded dirty truth re-surfaces — never a blind ok.
    const recovered = store.byId.get(target.id)
    expect(recovered?.status).toBe('dirty')
    expect(recovered?.externalChanged).toBe(false)
    store.stopFileChangesWatching()
  })
})

// A compile-time pin: the mock command's answer IS the wire shape the
// mapper consumes — the seam cannot drift silently.
describe('the wire contract holds', () => {
  it('projects_list answers the wire entries the mappers consume', () => {
    expectTypeOf(mockCommands.projectsList).returns.resolves.toEqualTypeOf<
      ProjectColumnEntryWire[]
    >()
  })
})

// ---------------------------------------------------------------------------
// The write family (T-177, D-360 readings 3–4): `pickProjectFolder`,
// `relinkProject` and `archiveProject` — the wire relays of the header's
// D-09 pair. The oracles are the mock's own refusal vocabulary (the
// SEC-003 empty-path arm, the DB-015 pair with the archived arm's
// `existing_project_id`, the stale-id refusal — the contract shapes the
// real backend answers) and the write-then-read fidelity rule: a
// committed write reloads, and the fresh read re-derives the verdicts.
// ---------------------------------------------------------------------------

describe('the write family (T-177, D-360)', () => {
  it('relinkProject sends project_relink and the reload re-derives availability — the D-09 DoD arm', async () => {
    cleanVerdicts()
    const row = activeRowsInOrder()[0]
    row.available = false
    row.unavailableReason = 'missing'
    const store = useProjectsStore()
    await store.load()
    expect(store.byId.get(row.id)?.status).toBe('unavailable')

    const outcome = await store.relinkProject(row.id, '/home/dev/repos/relocated')
    expect(outcome).toEqual({ ok: true })
    // Write-then-read fidelity: the mock moved the row (the wire row
    // reads back moved) and cleared its marking; the reload's fresh
    // read serves the recovery — never a written verdict (D-208 point
    // 7: availability stays the probes' fact).
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.path).toBe(
      '/home/dev/repos/relocated',
    )
    expect(store.byId.get(row.id)?.status).toBe('ok')
    expect(store.writeError).toBeNull()
  })

  it('pickProjectFolder: the cancel answers null with the region untouched', async () => {
    const store = useProjectsStore()
    const real = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.resolve(null)
    try {
      await expect(store.pickProjectFolder()).resolves.toBeNull()
      expect(store.writeError).toBeNull()
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it('pickProjectFolder: a refused pick records the envelope and answers null — no second channel', async () => {
    const store = useProjectsStore()
    const real = ipc.commands.dialogPickFolder
    const rejection = mockAppError('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable')
    ipc.commands.dialogPickFolder = () => Promise.reject(rejection)
    try {
      await expect(store.pickProjectFolder()).resolves.toBeNull()
      expect(store.writeError).toStrictEqual(rejection)
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it("every flow start clears the previous attempt's envelope — the region rule", async () => {
    const store = useProjectsStore()
    const rows = activeRowsInOrder()
    // A refusal leaves the envelope recorded...
    const refused = await store.relinkProject(rows[0].id, '')
    expect(refused.ok).toBe(false)
    expect(store.writeError?.code).toBe('E_VALIDATION')
    // ...and the next ask clears it before its own outcome lands: a
    // converging relink (the row's own location, the D-208 point-3
    // no-op) succeeds and leaves the region EMPTY — a stale refusal
    // that survived the new start would redden here.
    const converged = await store.relinkProject(rows[0].id, rows[0].path)
    expect(converged).toEqual({ ok: true })
    expect(store.writeError).toBeNull()
    // The archive half bites the same rule: refuse, then succeed.
    await store.archiveProject('no-such-project-id')
    expect(store.writeError?.code).toBe('E_VALIDATION')
    await store.archiveProject(rows[1].id)
    expect(store.writeError).toBeNull()
  })

  it('relinkProject refuses the SEC-003 gate arm per the contract (the empty path)', async () => {
    const store = useProjectsStore()
    await store.load()
    const row = activeRowsInOrder()[0]
    const outcome = await store.relinkProject(row.id, '')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the gate arm must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('path')
    expect(String(outcome.error?.params.reason)).toContain('SEC-003')
    // The envelope rides the region surface too, and the row is
    // untouched.
    expect(store.writeError?.params.field).toBe('path')
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.path).toBe(row.path)
  })

  it('the DB-015 archived collision carries the restore offer id (D-208 point 5)', async () => {
    const store = useProjectsStore()
    await store.load()
    const archived = mockState().projects.find((candidate) => candidate.state === 'archived')
    if (archived === undefined) throw new Error('world has no archived row')
    const outcome = await store.relinkProject(activeRowsInOrder()[0].id, archived.path)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the archived collision must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('path')
    expect(outcome.error?.params.existing_project_id).toBe(archived.id)
    expect(String(outcome.error?.params.reason)).toContain('archived')
  })

  it('the DB-015 active collision is the plain refusal — no offer id', async () => {
    const store = useProjectsStore()
    await store.load()
    const rows = activeRowsInOrder()
    const outcome = await store.relinkProject(rows[0].id, rows[1].path)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the active collision must refuse')
    expect(outcome.error?.params.field).toBe('path')
    expect(outcome.error?.params.existing_project_id).toBeUndefined()
    expect(String(outcome.error?.params.reason)).toContain('active')
  })

  it('a stale id refuses E_VALIDATION naming project_id — nothing written', async () => {
    const store = useProjectsStore()
    await store.load()
    const outcome = await store.relinkProject('no-such-project-id', '/home/dev/repos/x')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the stale id must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('project_id')
    expect(store.writeError?.params.field).toBe('project_id')
  })

  it('archiveProject sends project_archive and the reload drops the row from the active columns', async () => {
    const store = useProjectsStore()
    await store.load()
    const row = activeRowsInOrder()[0]
    const outcome = await store.archiveProject(row.id)
    expect(outcome).toEqual({ ok: true })
    // The wire row reads back archived; the ACTIVE read no longer
    // serves it — the matrix's own list.
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.state).toBe(
      'archived',
    )
    expect(store.byId.get(row.id)).toBeUndefined()
    expect(store.writeError).toBeNull()
  })

  it('archiveProject refuses a stale id — the envelope records for the region', async () => {
    const store = useProjectsStore()
    await store.load()
    const outcome = await store.archiveProject('no-such-project-id')
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the stale id must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('project_id')
    expect(store.writeError?.code).toBe('E_VALIDATION')
  })

  it('reorderProjects sends the composed list and the reload reorders the columns — saved right away (T-179, D-366 reading 3)', async () => {
    const store = useProjectsStore()
    await store.load()
    const rows = activeRowsInOrder()
    const wire = vi.spyOn(ipc.commands, 'projectsReorder')
    // The composed answer of ./reorder rides verbatim: the last active
    // column moves to the front, the rest keep their relative order.
    const composed = [rows[2]!.id, rows[0]!.id, rows[1]!.id]
    const outcome = await store.reorderProjects(composed)
    expect(outcome).toEqual({ ok: true })
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire.mock.calls[0]?.[0]).toEqual(composed)
    // The committed write reloaded: the store's columns follow the new
    // order (the read is the truth, never an optimistic splice) and
    // the region stays empty.
    expect(store.columns.map((column) => column.id)).toEqual(composed)
    expect(store.writeError).toBeNull()
    // The wire row reads back moved (the write-then-read fidelity).
    expect(activeRowsInOrder().map((row) => row.id)).toEqual(composed)
  })

  it('reorderProjects refuses the complete-set arm quietly — the envelope records, the order untouched', async () => {
    const store = useProjectsStore()
    await store.load()
    const before = store.columns.map((column) => column.id)
    const outcome = await store.reorderProjects(['no-such-project-id'])
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the incomplete list must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('ordered_ids')
    expect(store.writeError?.params.field).toBe('ordered_ids')
    // The refusal wrote nothing: the store's order (and the wire's) is
    // exactly what it was.
    expect(store.columns.map((column) => column.id)).toEqual(before)
    expect(activeRowsInOrder().map((row) => row.id)).toEqual(before)
  })

  it("a reorder flow start clears the previous attempt's envelope — the region rule", async () => {
    const store = useProjectsStore()
    await store.load()
    const rows = activeRowsInOrder()
    // A refusal leaves the envelope recorded...
    await store.reorderProjects(['no-such-project-id'])
    expect(store.writeError?.code).toBe('E_VALIDATION')
    // ...and the next ask clears it: the idempotent re-send (the
    // current order, the wire's verified no-op) succeeds and leaves
    // the region EMPTY.
    const outcome = await store.reorderProjects(rows.map((row) => row.id))
    expect(outcome).toEqual({ ok: true })
    expect(store.writeError).toBeNull()
  })
})

describe('useProjectsStore.loadArchived (the include_archived read, T-439/D-396 reading 1)', () => {
  it('folds the archived rows in wire order with the three served identity facts', async () => {
    const store = useProjectsStore()
    await store.loadArchived()

    const mocks = mockState()
      .projects.filter((row) => row.state === 'archived')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    expect(store.archivedLoaded).toBe(true)
    expect(store.archivedFailed).toBe(false)
    expect(store.archivedError).toBeNull()
    expect(store.archived.map((row) => row.id)).toEqual(mocks.map((row) => row.id))
    expect(store.archived.map((row) => row.name)).toEqual(mocks.map((row) => row.name))
    expect(store.archived.map((row) => row.color)).toEqual(mocks.map((row) => row.color))
    // The wire order IS the answer order (ALG-001) — the read sorts
    // nothing client-side.
    const wire = await ipc.commands.projectsList(true)
    expect(store.archived.map((row) => row.id)).toEqual(
      wire.filter((entry) => entry.state === 'archived').map((entry) => entry.id),
    )
  })

  it('the active columns are not this read concern — load() and loadArchived() install independently', async () => {
    const store = useProjectsStore()
    await store.load()
    const activeIds = store.columns.map((column) => column.id)
    expect(activeIds.length).toBeGreaterThan(0)

    await store.loadArchived()
    expect(store.columns.map((column) => column.id)).toEqual(activeIds)
    // The archived list holds only rows the ACTIVE list does not.
    const archivedIds = new Set(store.archived.map((row) => row.id))
    expect(store.columns.every((column) => !archivedIds.has(column.id))).toBe(true)
  })

  it('a failed read keeps the last good list and records the envelope (the load posture)', async () => {
    const store = useProjectsStore()
    await store.loadArchived()
    const good = store.archived.map((row) => row.id)
    expect(good.length).toBeGreaterThan(0)

    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {}),
    )
    await store.loadArchived()

    expect(store.archived.map((row) => row.id)).toEqual(good)
    expect(store.archivedError?.code).toBe('E_DB_CORRUPT')
    expect(store.archivedFailed).toBe(true)
    expect(store.archivedLoaded).toBe(true)
  })

  it('a rejection that is not the envelope marks the failure and records nothing (the quiet posture)', async () => {
    const store = useProjectsStore()
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValueOnce(new Error('wiring bug'))
    await store.loadArchived()

    expect(store.archivedError).toBeNull()
    expect(store.archivedFailed).toBe(true)
  })

  it('an overlapping read is generation-gated: the stale answer cannot bury the fresh one', async () => {
    const store = useProjectsStore()
    const real = ipc.commands.projectsList
    // The world BEFORE the mutation: the snapshot the stale read will
    // replay.
    const stale = await real(true)
    // The world moves under the reads: one more project archives.
    const extra = mockState().projects.find((row) => row.state === 'active')
    if (extra === undefined) throw new Error('fixture drift: no active row')
    extra.state = 'archived'
    // The FIRST read's answer is held until AFTER the second read has
    // settled — the exact interleaving the gate exists for: the stale
    // answer lands last.
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(ipc.commands, 'projectsList')
      .mockImplementationOnce(() => hold.then(() => stale))
      .mockImplementationOnce((includeArchived: boolean | null) => real(includeArchived))

    const first = store.loadArchived()
    const second = store.loadArchived()
    await second
    release()
    await first

    // The installed list is the NEWEST read's world — the extra
    // archived row present — never the stale answer's replay.
    const mocks = mockState()
      .projects.filter((row) => row.state === 'archived')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    expect(store.archived.map((row) => row.id)).toEqual(mocks.map((row) => row.id))
    expect(store.archivedFailed).toBe(false)
  })
})

describe('useProjectsStore.restoreProject (T-439/D-396 reading 2)', () => {
  it('a committed restore drops the row from the archived list and reloads the active columns', async () => {
    const store = useProjectsStore()
    await store.loadArchived()
    const mock = mockState().projects.find((row) => row.state === 'archived')
    if (mock === undefined) throw new Error('fixture drift: no archived row')

    const outcome = await store.restoreProject(mock.id)

    expect(outcome).toEqual({ ok: true })
    expect(store.archived.some((row) => row.id === mock.id)).toBe(false)
    // The matrix regains the row through the fresh ACTIVE read (the
    // read is the truth, never an optimistic splice).
    expect(store.loaded).toBe(true)
    expect(store.columns.some((column) => column.id === mock.id)).toBe(true)
    // The mock world moved with the command.
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe('active')
    // The restore records NOTHING into the matrix's flows region (the
    // refusal surface is the archived window's own, D-396 reading 2).
    expect(store.writeError).toBeNull()
  })

  it('a refusal answers the envelope in the outcome and keeps the row', async () => {
    const store = useProjectsStore()
    await store.loadArchived()
    const before = store.archived.map((row) => row.id)

    // The real mock command refuses the unknown id (the wire's own
    // refusal arm; a UI cannot address it, the action's contract pin
    // can).
    const outcome = await store.restoreProject('no-such-project-id')

    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('the unknown id must refuse')
    expect(outcome.error?.code).toBe('E_VALIDATION')
    expect(outcome.error?.params.field).toBe('project_id')
    expect(store.archived.map((row) => row.id)).toEqual(before)
    expect(store.writeError).toBeNull()
  })

  it('a rejection that is not the envelope answers a null error and keeps the row (the quiet posture)', async () => {
    const store = useProjectsStore()
    await store.loadArchived()
    const before = store.archived.map((row) => row.id)
    vi.spyOn(ipc.commands, 'projectRestore').mockRejectedValueOnce(new Error('wiring bug'))

    const outcome = await store.restoreProject(before[0] ?? '')

    expect(outcome).toEqual({ ok: false, error: null })
    expect(store.archived.map((row) => row.id)).toEqual(before)
  })

  it('a re-send on an already-active id converges (the command no-op)', async () => {
    const store = useProjectsStore()
    await store.loadArchived()
    const mock = mockState().projects.find((row) => row.state === 'archived')
    if (mock === undefined) throw new Error('fixture drift: no archived row')

    expect(await store.restoreProject(mock.id)).toEqual({ ok: true })
    // The row is active; the re-send is the wire's verified no-op.
    expect(await store.restoreProject(mock.id)).toEqual({ ok: true })
    expect(store.columns.some((column) => column.id === mock.id)).toBe(true)
  })
})
