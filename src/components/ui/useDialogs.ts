// The app-level dialog owner (T-149 point 2): ONE holder of the
// UI state of the windows invoked from window regions and from other
// families (settings → archived projects / excluded paths / About, the
// "+" cell → the editor in its custom mode, the header pencil →
// project settings). Created ONCE in App.vue, passed down through the
// typed `appDialogsKey` (see ./app-dialogs.ts); per-dialog windows use
// the local primitive instead (./useDialog.ts) — the owner of a window
// is the component that opens it, so the editor's internal chain
// (History, VariantDelete, RestoreVariant, UnsavedChanges) never
// reaches this layer.
//
//   open(kind, payload) → Promise<result>   the typed open/close round
//   current                                 the open windows, bottom→top
//
// `current` is the render point's data (App.vue maps it to
// `<component :is>`). It is an ordered STACK, not a single window,
// because §11.3 spec's Settings (Ctrl/Cmd+,) and Help (F1) opening ON
// TOP of an open dialog: each open() pushes, each close pops, and the
// windows below stay mounted until their own close resolves them. A
// single-value current would unmount the window underneath and strand
// its promise.
//
// SCOPE of this stack (the D-260 correction after review round 1):
// `current.value.length` counts the APP-REGISTRY windows only — it is
// "any registered window is open". The §11.3 shortcut gate ("the
// library shortcuts do not fire while ANY dialog is open") must cover
// the locally-owned windows too (the matrix's bulk windows, the
// editor's chain, Hide, Heading-delete); T-151 reads
// `useAnyDialogOpen()` from ./BaseModal.vue — every dialog is a
// BaseModal, so that single reactive gate spans both layers.
//
// Mount-on-demand (point 4): nothing renders for a kind until its
// open() — the stack only ever holds the windows that are open right
// now, and a closed window's entry (component, dialog state) is dropped
// with its promise resolved.
import { computed, effectScope, shallowRef, watch, type Component, type Ref } from 'vue'
import { useDialog, type Dialog } from './useDialog'

/** One kind's payload→result contract entry. The M bounds on
 * `Dialogs`/`useDialogs` use a mapped self-constraint over this shape,
 * so a concrete registry interface with fixed keys (no string index
 * signature) satisfies them. */
export type DialogKindContract = {
  readonly payload: unknown
  readonly result: unknown
}

/** One open window, as the render point consumes it. */
export interface MountedDialog {
  /** The kind this window was opened with (the registry key). */
  readonly kind: string
  /** The kind's component (from the components map open() was given). */
  readonly component: Component
  /** The window's dialog state — the component's `dialog` prop. */
  readonly dialog: Dialog<unknown, unknown>
  /** Stable per-opening key for the render point's v-for. */
  readonly uid: number
}

/** The owner's surface (the T-149 point 2 shape). */
export interface Dialogs<M extends { readonly [K in keyof M & string]: DialogKindContract }> {
  /**
   * Opens the kind's window with the payload and resolves with its
   * typed result when the window closes. The payload/result typing
   * comes from the contract: a wrong payload shape, or reading the
   * resolved value outside the kind's result union, is a compile
   * error at the call site.
   */
  open<K extends keyof M & string>(kind: K, payload: M[K]['payload']): Promise<M[K]['result']>
  /** The open windows, bottom→top; empty when none is open. */
  readonly current: Readonly<Ref<readonly MountedDialog[]>>
}

/**
 * Creates the app-level owner. The components map must carry exactly
 * the contract's kinds (a `satisfies` in the registry file pins the
 * two together); the payload/result types come from `M` alone — the
 * map carries no types, so a kind missing from it is a compile error
 * before any window can open.
 */
export function useDialogs<M extends { readonly [K in keyof M & string]: DialogKindContract }>(
  components: Readonly<{ [K in keyof M & string]: Component }>,
): Dialogs<M> {
  // Scoped so the per-window close watchers die with the owner
  // component (App.vue): an app unmount with windows still open must
  // not leak them into the next mount.
  const scope = effectScope()

  interface Entry {
    readonly kind: string
    readonly component: Component
    readonly dialog: Dialog<unknown, unknown>
    readonly resolve: (value: unknown) => void
    readonly uid: number
    stop: () => void
  }

  // shallowRef: the stack is replaced wholesale on every push/pop (no
  // in-place mutation), and the entries must stay RAW — a deep ref
  // would wrap them in reactive proxies and break the identity check
  // in the close filter.
  const stack = shallowRef<readonly Entry[]>([])
  let uidCounter = 0

  const current = computed<readonly MountedDialog[]>(() =>
    stack.value.map((entry) => ({
      kind: entry.kind,
      component: entry.component,
      dialog: entry.dialog,
      uid: entry.uid,
    })),
  )

  function open<K extends keyof M & string>(
    kind: K,
    payload: M[K]['payload'],
  ): Promise<M[K]['result']> {
    const dialog = useDialog<unknown, unknown>()
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((res) => {
      resolve = res
    })

    const entry: Entry = {
      kind,
      component: components[kind],
      dialog,
      resolve,
      uid: uidCounter++,
      stop: () => {},
    }
    // The window's own hide (through its dialog state) closes the
    // round: drop the entry, resolve the promise with the typed
    // result hide() recorded. Created before show() deliberately:
    // a show()+hide() inside the same tick would then already resolve
    // — the entry never renders, the promise settles. (No dialog
    // hides during its own opening today; the order keeps that
    // impossible case honest rather than stranded.)
    const stop = scope.run(() =>
      watch(
        () => dialog.open,
        (isOpen) => {
          if (isOpen) return
          entry.stop()
          stack.value = stack.value.filter((other) => other !== entry)
          resolve(dialog.result)
        },
      ),
    )
    entry.stop = stop ?? (() => {})

    dialog.show(payload)
    stack.value = [...stack.value, entry]

    // The one seam in the typing: the runtime erases the kind, so the
    // promise is widened to unknown internally and narrowed back here.
    // The contract types are checked at every concrete call site
    // (open()/useDialog()), which is where a mistake would be made.
    return promise as Promise<M[K]['result']>
  }

  return { open, current }
}
