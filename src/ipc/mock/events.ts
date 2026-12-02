// The mock event bus (T-141) — the subscription seam for §7.10 events.
//
// `src/bindings.ts` generates all six of §7.10's events:
// `events.stateProjectAvailability` (T-079/D-112),
// `events.scanProgress` (T-076/D-153), `events.stateDirty` (T-101),
// `events.stateFileChanged` (T-102), `events.syncProgress`
// (T-119/D-202) and `events.syncCloseConfirmation` (T-123/D-219 —
// the proposed name, the spec naming no event). The bus below is
// keyed by `IpcEventMap` — the spec's event names mapped to their
// generated payload types (re-exported through `../contract`,
// D-003) — so mock emits and subscriptions are payload-typed against
// the real wire, and `mockEvents` exposes one typed accessor per
// event, named after the camelCase accessor the generated `events`
// object uses (the facade serves the real and mock sides behind one
// `ipc.events` since T-417/D-373 — the mock arm references these
// accessors directly). The map carries the events the mock's
// sources emit or its tests drive (`state://project-availability`,
// `scan://progress`, `sync://progress`, `sync://close-confirmation`,
// `state://file-changed` since T-261 — its source lives in
// `./state`, the watch-service twin `applyMockFileWatch`/
// `runMockFileWatchRefresh`, D-137's follow-up 3 — and
// `state://dirty` since T-423 — its source is the dirty-recalc twin
// `runMockDirtyRecalc` beside it, the D-121 service's mock
// lineage). The payload types and Rust registrations of all six
// already exist; every map member carries its mock source or its
// recorded source-less posture (`sync://close-confirmation` alone —
// the mock has no window machinery and the emitting backend is the
// close interception's; `sync://progress` joined its source in
// T-448 — the `syncRun` stand-in streams the production mirror).
//
// The bus itself stays deliberately plain: a small typed
// publish/subscribe bus with listener lifetimes (subscribe →
// unsubscribe), payload-typed per event name, no Vue reactivity —
// components wrap it in their own subscriptions. The mock's event
// SOURCE for project availability lives in `./state`
// (`applyMockAvailability`, the D-112 diff semantics); the mock
// `syncRun` streams the `sync://progress` mirror since T-448 the same
// way the mock scan walk emits its per-step progress — the production
// shape over the mock world (the accessors stay the mock contract;
// D-202's honest boundary — no mock source driving the bus — is
// retired, the emitting backend remains the Rust pipeline's for the
// REAL webview). Tests for event names without mock
// sources instantiate their own strictly-typed buses with local
// payload maps.

import type {
  DirtyEventWire,
  FileChangedEventWire,
  ProjectAvailabilityEventWire,
  ScanProgressEventWire,
  SyncCloseConfirmationEventWire,
  SyncProgressEventWire,
} from '../contract'

/** Listener lifetime handle: call to stop receiving. */
export type Unsubscribe = () => void

/**
 * A typed event bus. `Events` maps event names to their payload types;
 * `mockEventBus` is keyed by [`IpcEventMap`] (the generated payload
 * types), and tests instantiate their own strictly-typed buses.
 */
export type EventBus<Events extends Record<string, unknown>> = {
  /** Subscribes to one event; returns its unsubscribe handle. */
  on<K extends string & keyof Events>(name: K, listener: (payload: Events[K]) => void): Unsubscribe
  /** Emits one event to every current listener, in subscription order. */
  emit<K extends string & keyof Events>(name: K, payload: Events[K]): void
  /** How many listeners are attached (test/diagnostics aid). */
  listenerCount(): number
}

/** Creates a fresh, independent event bus. */
export function createEventBus<Events extends Record<string, unknown>>(): EventBus<Events> {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  return {
    on(name, listener) {
      const set = listeners.get(name) ?? new Set()
      const first = set.size === 0
      if (first) listeners.set(name, set)
      set.add(listener as (payload: unknown) => void)
      return () => {
        set.delete(listener as (payload: unknown) => void)
        if (set.size === 0) listeners.delete(name)
      }
    },
    emit(name, payload) {
      const set = listeners.get(name)
      if (!set) return
      // Copy: a listener that unsubscribes mid-delivery must not change
      // what the current emission reaches.
      for (const listener of [...set]) listener(payload)
    },
    listenerCount() {
      let total = 0
      for (const set of listeners.values()) total += set.size
      return total
    },
  }
}

/**
 * The §7.10 events the mock backend broadcasts, keyed by the spec's wire
 * names and valued with the payload types generated into
 * `src/bindings.ts` (re-exported through `../contract` as the
 * `*_Serialize` wire halves — the shapes the Rust side emits).
 * `state://project-availability` (T-079/D-112), `scan://progress`
 * (T-076/D-153), `sync://progress` (T-119/D-202; its mock source is
 * the `syncRun` stand-in since T-448 — the production stream's
 * mirror) and
 * `sync://close-confirmation` (T-123/D-219 — the proposed name, the
 * spec naming no event; no mock source drives it, the mock has no
 * window machinery — the posture `sync://progress` itself held
 * before T-448). `state://file-
 * changed` joined with its mock source (T-261/D-298, D-137's follow-up
 * 3: the watch-service twin in `./state`), and `state://dirty` with
 * its own (T-423: the dirty-recalc twin `runMockDirtyRecalc` in
 * `./state`, the D-121 service's mock lineage). All six map members
 * now carry their mock sources or their recorded source-less postures.
 */
export type IpcEventMap = {
  'state://project-availability': ProjectAvailabilityEventWire
  'scan://progress': ScanProgressEventWire
  'sync://progress': SyncProgressEventWire
  'sync://close-confirmation': SyncCloseConfirmationEventWire
  'state://file-changed': FileChangedEventWire
  'state://dirty': DirtyEventWire
}

/** One event of a bus bound to a standalone accessor (see [`busEvent`]). */
export type BusEvent<Payload> = {
  /** Subscribes to this event; returns its unsubscribe handle. */
  on(listener: (payload: Payload) => void): Unsubscribe
  /** Emits this event to every current listener, in subscription order. */
  emit(payload: Payload): void
}

/**
 * Binds one event of a bus into a standalone accessor, so frontend code
 * and tests subscribe by accessor name (`mockEvents.stateProjectAvailability`)
 * with the event's payload type — no wire-name strings scattered at call
 * sites. The factory behind the `mockEvents` object below.
 */
export function busEvent<
  Events extends Record<string, unknown>,
  Name extends string & keyof Events,
>(bus: EventBus<Events>, name: Name): BusEvent<Events[Name]> {
  return {
    on: (listener) => bus.on(name, listener),
    emit: (payload) => bus.emit(name, payload),
  }
}

/**
 * The bus the mock backend broadcasts §7.10 events on, keyed by
 * [`IpcEventMap`].
 *
 * The `#__PURE__` annotations below are load-bearing (T-417's
 * round-2 P1): the facade's `src/ipc/events.ts` statically imports this
 * module for its mock arm, and the production build keeps a statically
 * imported module only if its top level is side-effect-free — these
 * calls are (a Map closure and thin accessor objects, nothing
 * observable), and the annotations say so, which is what lets the
 * bundler drop the whole mock layer once `MOCK_FLAG` folds false (the
 * D-141 property, re-verified for the events seam: no bus markers in
 * `dist/`). Annotate any future top-level construction the same way.
 */
export const mockEventBus: EventBus<IpcEventMap> = /* #__PURE__ */ createEventBus()

/**
 * The mock backend's typed event accessors — one per generated event,
 * named after its camelCase accessor in `src/bindings.ts`
 * (`events.stateProjectAvailability`). On the real side only the
 * subscription halves of the generated accessors are usable from the
 * webview — `listen`/`once` behind the `core:event:allow-listen`/
 * `-unlisten` grant — while the generated `emit`/`emitTo` stay denied
 * (SEC-001: the Rust side emits); this accessor's synchronous `emit` is
 * a mock-only convenience for driving the bus from tests. The real and
 * mock sides are bridged behind one `ipc.events` since T-417/D-373
 * (`src/ipc/events.ts` — the mock arm references these accessors
 * directly, identity not a wrapper).
 */
export const mockEvents = {
  stateProjectAvailability: /* #__PURE__ */ busEvent(mockEventBus, 'state://project-availability'),
  scanProgress: /* #__PURE__ */ busEvent(mockEventBus, 'scan://progress'),
  syncProgress: /* #__PURE__ */ busEvent(mockEventBus, 'sync://progress'),
  syncCloseConfirmation: /* #__PURE__ */ busEvent(mockEventBus, 'sync://close-confirmation'),
  stateFileChanged: /* #__PURE__ */ busEvent(mockEventBus, 'state://file-changed'),
  stateDirty: /* #__PURE__ */ busEvent(mockEventBus, 'state://dirty'),
} as const
