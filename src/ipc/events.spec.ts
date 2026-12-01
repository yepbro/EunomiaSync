// The events facade's spec (T-417, D-373): the mode pin (the mock arm
// routes to the mock bus — reference identity, so detaching `events`
// from the switch reddens it), the §7.10 completeness of both arms,
// the `fromGenerated` flatten battery over a fake listenable (bare
// payload, both dispose orders, the racing-tick guard, both rejection
// paths), and the mock arm driving the real bus — every accessor
// bus-backed since the `state://dirty` source landed (T-423). The
// real arm's runtime behavior over the generated object is the manual
// smoke's (S2's live progress); here its shape is pinned by the
// `IpcEvents` annotation — the typecheck enforces the six-key
// completeness of both arms.
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { ipc } from './index'
import {
  fromGenerated,
  mockIpcEvents,
  realIpcEvents,
  type IpcEvent,
  type IpcEvents,
} from './events'
import { mockEvents } from './mock/events'

/** The six §7.10 accessors, the `IpcEvents` declaration's order. */
const EVENT_NAMES = [
  'scanProgress',
  'stateDirty',
  'stateFileChanged',
  'stateProjectAvailability',
  'syncCloseConfirmation',
  'syncProgress',
] as const

/** Two microtask turns: enough for the flatten's `.then` to run. */
const drain = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('the events facade (T-417, D-373)', () => {
  it('routes to the mock bus under the test environment (the mode pin)', () => {
    expect(import.meta.env.VITE_IPC_MOCK).toBe('1')
    // The whole arm is the mock assembly — the object identity pins
    // the selection. Falsifiability: serving the WRONG arm (a
    // detached selection — real unconditionally, or swapped) reddens
    // this pin and the bus-routing one below (the real arm's
    // accessor hears no mock bus emit — its listen goes to the Tauri
    // runtime and its catch logs). Hardcoding the MOCK arm is
    // behaviorally identical in this runtime — the same blind spot
    // the commands-side wiring canary has (src/ipc/index.spec.ts
    // pins the mock selection behaviorally); the real-mode
    // selection's oracle is the manual smoke's S2 live progress over
    // the real backend, not a mock-runtime test.
    expect(ipc.events).toBe(mockIpcEvents)
  })

  it('both arms carry all six §7.10 accessors', () => {
    // The key SET is the contract (the insertion order is not) —
    // compare sorted, so a harmless literal re-ordering stays green
    // and a dropped accessor reddens (round-1 P3-7).
    expect([...Object.keys(mockIpcEvents)].sort()).toEqual([...EVENT_NAMES].sort())
    expect([...Object.keys(realIpcEvents)].sort()).toEqual([...EVENT_NAMES].sort())
  })

  it('the arms agree with the unified type (the compile-time half of the contract)', () => {
    // The annotations on the two arm objects enforce this at
    // build time; the type assertions keep the intent visible in the
    // spec itself (the store.spec's expectTypeOf idiom, round-1
    // P3-6 — a runtime toBeDefined here would be unfalsifiable).
    expectTypeOf(mockIpcEvents).toEqualTypeOf<IpcEvents>()
    expectTypeOf(realIpcEvents).toEqualTypeOf<IpcEvents>()
    const oneEvent: IpcEvent<unknown> = mockIpcEvents.stateDirty
    expectTypeOf(oneEvent.on).parameter(0).toEqualTypeOf<(payload: unknown) => void>()
  })

  it('the mock arm drives the real bus: a subscription through ipc.events hears mockEvents emits', () => {
    const seen: unknown[] = []
    const off = ipc.events.syncProgress.on((payload) => seen.push(payload))
    mockEvents.syncProgress.emit({ phase: 'write', done: 1, total: 3 })
    expect(seen).toEqual([{ phase: 'write', done: 1, total: 3 }])
    off()
    mockEvents.syncProgress.emit({ phase: 'write', done: 2, total: 3 })
    expect(seen).toHaveLength(1)
  })

  it("the mock arm's state://dirty drives the real bus too (the source landed, T-423)", () => {
    // D-373 reading 4's "joins the bus when its mock source lands"
    // clause, closed: the dirty-recalc twin emits on the bus, so the
    // facade's mock arm routes it like the other five — a subscription
    // through `ipc.events` hears the twin's emit, and the unsubscribe
    // stops it.
    const seen: unknown[] = []
    const off = ipc.events.stateDirty.on((payload) => seen.push(payload))
    mockEvents.stateDirty.emit({ changes: [{ project_id: 'p1', dirty: true }] })
    expect(seen).toEqual([{ changes: [{ project_id: 'p1', dirty: true }] }])
    off()
    mockEvents.stateDirty.emit({ changes: [{ project_id: 'p2', dirty: false }] })
    expect(seen).toEqual([{ changes: [{ project_id: 'p1', dirty: true }] }])
  })
})

describe('fromGenerated (the real-arm flatten, D-373 reading 2)', () => {
  /**
   * A fake generated event, the real Tauri shape the flatten must
   * survive: `listen` registers the handler IMMEDIATELY (deliveries
   * can land before the flatten's `.then` bookkeeping runs — the
   * window the disposed check guards) and resolves its promise right
   * away, so the real unlisten value exists only after a microtask
   * drain. `unlistenRejects` models the generated UnlistenFn's async
   * round trip failing (round-1 P3-5's discarded-promise finding).
   */
  function fakeListenable<Payload>(options: { unlistenRejects?: boolean } = {}) {
    const listeners = new Set<(event: { payload: Payload }) => void>()
    const unlistenCalls: Array<() => void> = []
    let settle!: (unlisten: () => void) => void
    const listenPromise = new Promise<() => void>((resolve) => {
      settle = resolve
    })
    return {
      listen(cb: (event: { payload: Payload }) => void): Promise<() => void> {
        listeners.add(cb)
        const unlisten = (): void | Promise<void> => {
          if (options.unlistenRejects) return Promise.reject(new Error('unlisten denied'))
          listeners.delete(cb)
          unlistenCalls.push(unlisten)
        }
        settle(unlisten)
        return listenPromise
      },
      tick(payload: Payload): void {
        for (const listener of [...listeners]) listener({ payload })
      },
      unlistenCalls,
      listenerCount: (): number => listeners.size,
    }
  }

  /** A fake whose `listen` itself rejects — the subscription never
   * comes up (the ACL/config-bug class the wrapper logs and absorbs). */
  function rejectingListenable() {
    let calls = 0
    return {
      listen(): Promise<() => void> {
        calls += 1
        return Promise.reject(new Error('listen denied'))
      },
      calls: (): number => calls,
    }
  }

  it('delivers the bare payload, the Event envelope stripped', async () => {
    const fake = fakeListenable<{ checked: number }>()
    const seen: Array<{ checked: number }> = []
    const off = fromGenerated(fake).on((payload) => seen.push(payload))
    await drain()
    const tick = { checked: 4 }
    fake.tick(tick)
    expect(seen).toEqual([tick])
    expect(seen[0]).toBe(tick)
    off()
  })

  it('the handle unsubscribes after the flatten has stored the real unlisten', async () => {
    const fake = fakeListenable<{ checked: number }>()
    const seen: number[] = []
    const off = fromGenerated(fake).on((payload) => seen.push(payload.checked))
    await drain()
    off()
    expect(fake.unlistenCalls).toHaveLength(1)
    expect(fake.listenerCount()).toBe(0)
    fake.tick({ checked: 1 })
    expect(seen).toEqual([])
  })

  it('the handle unsubscribes BEFORE the flatten stores the real unlisten', async () => {
    const fake = fakeListenable<{ checked: number }>()
    const seen: number[] = []
    // Subscribed and disposed in the same turn: the real unlisten
    // value exists only after the `.then` bookkeeping, so the handle
    // must chain it — no leaked listener, no post-dispose tick.
    const off = fromGenerated(fake).on((payload) => seen.push(payload.checked))
    off()
    expect(fake.listenerCount()).toBe(1)
    await drain()
    expect(fake.unlistenCalls).toHaveLength(1)
    expect(fake.listenerCount()).toBe(0)
    fake.tick({ checked: 1 })
    expect(seen).toEqual([])
  })

  it('a disposed listener never fires — the tick racing the unsubscribe', async () => {
    const fake = fakeListenable<{ checked: number }>()
    const seen: number[] = []
    const off = fromGenerated(fake).on((payload) => seen.push(payload.checked))
    // Disposed in the same turn as the subscription: the flatten's
    // bookkeeping has not run, the fake's handlers still hold the
    // callback, and a tick arriving NOW is the real Tauri race (the
    // handler is live before the promise settles) — the wrapper's
    // disposed check is the only thing keeping the listener silent.
    off()
    fake.tick({ checked: 2 })
    await drain()
    fake.tick({ checked: 3 })
    expect(seen).toEqual([])
    expect(fake.unlistenCalls).toHaveLength(1)
    expect(fake.listenerCount()).toBe(0)
  })

  it('a rejected subscription is logged under its own tag and the handle stays a harmless no-op', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fake = rejectingListenable()
    let fired = false
    const off = fromGenerated(fake).on(() => {
      fired = true
    })
    // The drain both delivers the rejection to the wrapper's catch
    // and proves no unhandled rejection escapes (vitest fails the
    // test on one).
    await drain()
    expect(fake.calls()).toBe(1)
    expect(fired).toBe(false)
    // The fixed tag, the reason uninterpreted (class-only, rule 8).
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('the IPC event subscription failed', expect.any(Error))
    // The handle still answers — disposing a dead subscription and
    // disposing it twice leak nothing and throw nothing.
    expect(() => {
      off()
      off()
    }).not.toThrow()
    errorSpy.mockRestore()
  })

  it('a rejected unlisten is handled at its own site, not the subscription tag', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fake = fakeListenable<{ checked: number }>({ unlistenRejects: true })
    const off = fromGenerated(fake).on(() => {})
    await drain()
    off()
    await drain()
    // Exactly one log line, the UNSUBSCRIPTION tag: the real
    // unlisten's async round trip failed, and the noise must name
    // that, not the subscription (round-1 P3-5's two-sites note).
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('the IPC event unsubscription failed', expect.any(Error))
    errorSpy.mockRestore()
  })
})
