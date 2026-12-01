// The events half of the IPC facade (T-417, D-373): `ipc.events` beside
// `ipc.commands`, one surface for both backends behind the same mode
// switch (the inline build-time fold in `./index`). The shape is ONE
// `IpcEvents` type — the six §7.10 events, named after the generated
// camelCase accessors — with a unified subscription contract per event:
// `on(listener)` returns the unsubscribe handle SYNCHRONOUSLY, the
// payload arrives bare (no Tauri `Event` wrapper — the shape the mock
// bus already delivers, valued with the contract's `*Wire` listen
// halves). The contract is subscription-only: no `emit`/`emitTo` here —
// emitting is Rust-only (SEC-001, the grant covers the subscription
// pair), and the mock's synchronous `emit` stays the tests' convenience
// on `mockEvents` (tests drive the bus directly, the existing idiom).
//
// The real arm wraps the generated `events` (re-exported through
// `./contract`, D-003) — the only twist is the flatten: Tauri's
// `listen` answers `Promise<UnlistenFn>` while the consumers' idiom is
// the sync handle (`ScanProgressEvents`, `SyncProgressEvents`,
// `FileChangedEvents` — D-295 reading 2, D-298's recorded field idiom),
// so the unsubscribe works in BOTH orders (D-373 reading 2). The mock
// arm routes to `mockEvents.*.on` through lazy arrows (D-373 reading 3
// as amended by round-2 P1 — the production tree-shake needs the arm's
// initializer provably side-effect-free; the mockIpcEvents doc below
// carries the mechanism). `state://dirty` has no mock source (D-298's
// deliberate non-goal), so the mock arm serves it as a never-firing
// accessor: the unified six-key type compiles in either mode, and the
// accessor joins the bus when its mock source lands.
import {
  realGeneratedEvents,
  type DirtyEventWire,
  type FileChangedEventWire,
  type ProjectAvailabilityEventWire,
  type ScanProgressEventWire,
  type SyncCloseConfirmationEventWire,
  type SyncProgressEventWire,
} from './contract'
import { mockEvents, type Unsubscribe } from './mock/events'

/** One §7.10 event as the facade serves it: subscribe → unsubscribe. */
export type IpcEvent<Payload> = {
  /** Subscribes to this event; returns the unsubscribe handle. */
  readonly on: (listener: (payload: Payload) => void) => Unsubscribe
}

/** The §7.10 events, all six (spec §7.10), as both backends serve them. */
export type IpcEvents = {
  readonly scanProgress: IpcEvent<ScanProgressEventWire>
  readonly stateDirty: IpcEvent<DirtyEventWire>
  readonly stateFileChanged: IpcEvent<FileChangedEventWire>
  readonly stateProjectAvailability: IpcEvent<ProjectAvailabilityEventWire>
  readonly syncCloseConfirmation: IpcEvent<SyncCloseConfirmationEventWire>
  readonly syncProgress: IpcEvent<SyncProgressEventWire>
}

/**
 * The generated event's shape the wrapper consumes — `listen` only, its
 * callback contracted down to the payload member (the generated
 * `EventCallback` carries the envelope too; contravariance accepts it).
 * The unsubscribe is widened to Tauri's real shape: the generated
 * `UnlistenFn` is an async function (`@tauri-apps/api/event.js` —
 * `_unlisten` awaits the `plugin:event|unlisten` invoke) typed
 * `() => void`, so the wrapper must handle both spellings. The
 * structural form keeps this module independent of the generated
 * internals and unit-testable over a fake.
 */
type UnlistenLike = () => void | Promise<void>
type Listenable<Payload> = {
  listen(cb: (event: { readonly payload: Payload }) => void): Promise<UnlistenLike>
}

/**
 * Runs one real unlisten with its own promise handled AT THIS SITE: a
 * failure is logged under its own tag, so an unsubscribe failure cannot
 * masquerade as the subscription one (round-1 P3-5), and no rejected
 * unlisten escapes as an unhandled rejection.
 */
function stopListening(unlisten: UnlistenLike): void {
  void Promise.resolve(unlisten()).catch((reason: unknown) => {
    console.error('the IPC event unsubscription failed', reason)
  })
}

/**
 * Wraps one generated §7.10 event into the facade's `on` contract
 * (D-373 reading 2): the Tauri `listen`'s async unlisten is flattened
 * behind a synchronous handle — a handle called before the promise
 * settles marks the subscription disposed and unlistens on settlement,
 * a handle called after runs the real unlisten — and a disposed
 * listener never fires (the belt for a tick racing the unsubscribe: the
 * generated handler is live before the listen promise settles, so a
 * delivery can land in the window before the flatten's `.then`
 * bookkeeping runs). The `Event` envelope is stripped: the listener
 * receives the bare payload, the mock bus's shape.
 */
export function fromGenerated<Payload>(event: Listenable<Payload>): IpcEvent<Payload> {
  return {
    on(listener) {
      let disposed = false
      let unlisten: UnlistenLike | null = null
      void event
        .listen((wrapped) => {
          if (!disposed) listener(wrapped.payload)
        })
        .then((real) => {
          if (disposed) stopListening(real)
          else unlisten = real
        })
        .catch((reason: unknown) => {
          // The subscription never came up — a wiring/config bug (the
          // `core:event:allow-listen` grant covers it). The reason is
          // the plugin/ACL layer's own — the `plugin:event|listen`
          // invoke's rejection inside `@tauri-apps/api/event.js`'s
          // `listen` — never app or user content: no event payload
          // reaches this path (rule 8's class-only posture, the
          // VariantPopover console posture). The app stays correct
          // without the stream (the D-295 posture: the commands'
          // answers carry the same facts), and the handle still
          // answers — nothing leaks.
          console.error('the IPC event subscription failed', reason)
        })
      return () => {
        disposed = true
        const scheduled = unlisten
        unlisten = null
        if (scheduled) stopListening(scheduled)
      }
    },
  }
}

/**
 * The never-firing accessor for an event the mock backend has no source
 * for yet (D-373 reading 4): `state://dirty`'s listener can never fire,
 * its unsubscribe is an honest no-op — the syncProgress posture (the
 * accessors are the mock contract, the emitting backend is the Rust
 * pipeline's). Joins the bus when the dirty mock source lands (D-298).
 */
function unsourced<Payload>(): IpcEvent<Payload> {
  return {
    on: () => () => {
      // No bus behind this accessor — nothing to unsubscribe.
    },
  }
}

/**
 * The mock arm (D-373 reading 3, as amended by round-2 P1): the five
 * bus-backed events route to `mockEvents`' accessors, `state://dirty`
 * the honest empty accessor above. The accessor values are INLINE
 * ARROWS deferring the `mockEvents` member access to call time — the
 * commands-side idiom (mock/commands's own object literal) — and the
 * reason is the production bundle: `mockIpcEvents` is the folded-away
 * arm of index.ts's selection, and Rolldown drops the unused binding
 * only when its initializer is provably side-effect-free (a bare
 * `mockEvents.x.on` member chain is not provably pure for it — the
 * round-2 review measured the bus retained in `dist/`). The behavioral
 * routing pin (events.spec.ts) proves the routing; the arrows' laziness
 * costs nothing.
 */
export const mockIpcEvents: IpcEvents = {
  scanProgress: { on: (listener) => mockEvents.scanProgress.on(listener) },
  stateDirty: /* #__PURE__ */ unsourced(),
  stateFileChanged: { on: (listener) => mockEvents.stateFileChanged.on(listener) },
  stateProjectAvailability: { on: (listener) => mockEvents.stateProjectAvailability.on(listener) },
  syncCloseConfirmation: { on: (listener) => mockEvents.syncCloseConfirmation.on(listener) },
  syncProgress: { on: (listener) => mockEvents.syncProgress.on(listener) },
}

/**
 * The real arm (D-373 reading 3): every generated §7.10 event wrapped
 * into the unified contract. The generated `emit`/`emitTo` halves are
 * not lifted — SEC-001 keeps emitting Rust-only.
 */
export const realIpcEvents: IpcEvents = {
  scanProgress: fromGenerated(realGeneratedEvents.scanProgress),
  stateDirty: fromGenerated(realGeneratedEvents.stateDirty),
  stateFileChanged: fromGenerated(realGeneratedEvents.stateFileChanged),
  stateProjectAvailability: fromGenerated(realGeneratedEvents.stateProjectAvailability),
  syncCloseConfirmation: fromGenerated(realGeneratedEvents.syncCloseConfirmation),
  syncProgress: fromGenerated(realGeneratedEvents.syncProgress),
}
