// The per-dialog state contract (T-149 point 1; supersedes the T-363
// boolean-ref helper): one object owning ONE dialog's open state, its
// typed payload and its typed close result. The component FROM WHICH a
// dialog is opened is its owner (the owner rule): it creates the state
// with `useDialog()`, mounts the dialog component only while open
// (`v-if="dlg.open"` — point 4's mount-on-demand; a closed dialog
// mounts nothing), and binds the object whole:
//
//   const history = useDialog<HistoryPayload, HistoryResult>()
//   <HistoryDialog v-if="history.open" :dialog="history" />
//
// The dialog component receives the SAME object through its `dialog`
// prop, reads `dialog.payload` and closes with `dialog.hide(result)` —
// the typed confirm/cancel/close result of point 5. Windows invoked
// from window regions and other families go through the app-level
// owner instead (useDialogs, T-149 point 2); this composable is the
// primitive both layers share.
//
// The state object exposes the refs through getters: `open`/`payload`/
// `result` read as plain properties (in templates too) and stay
// reactive — but the whole object must be bound/passed as ONE thing;
// destructuring it copies the current values and severs the tracking.
// `hide()` keeps the last payload and result readable after the close
// (a local owner inspects `result` without a promise); the next
// `show()` resets both.
import { ref } from 'vue'

/**
 * One dialog's state and controls. `Payload` is the data the window
 * opens with (void for payload-less windows), `Result` the closed
 * union of its outcomes — every dialog's union carries the canonical
 * `'close'` (Esc or a programmatic close; see `toResult`).
 */
export interface Dialog<Payload, Result> {
  /** Whether the dialog is open (the owner's `v-if` binding). */
  readonly open: boolean
  /** The current opening's payload; null before the first show(). */
  readonly payload: Payload | null
  /** The result the dialog last closed with; reset by show(). */
  readonly result: Result | null
  /** Opens the dialog with (or without, for a void payload) data. */
  show(payload: Payload): void
  /** Closes the dialog with its typed result. */
  hide(result: Result): void
}

/**
 * Creates one dialog's state (see the module header for the owner
 * pattern). Generic defaults make a payload-less window read
 * `useDialog<void, MyResult>()`. The returned object exposes the refs
 * through getters — reading `open`/`payload`/`result` is reactive
 * (templates, computeds and watchers track it); destructuring the
 * object copies the current VALUES and severs that tracking, so bind
 * the object whole.
 */
export function useDialog<Payload = void, Result = void>(): Dialog<Payload, Result> {
  const open = ref(false)
  const payload = ref<Payload | null>(null)
  const result = ref<Result | null>(null)

  function show(next: Payload): void {
    payload.value = next
    result.value = null
    open.value = true
  }

  function hide(value: Result): void {
    result.value = value
    open.value = false
  }

  // Getters (not a spread, not reactive()): the payload/result types
  // stay exactly Payload | null / Result | null under generics —
  // reactive()'s UnwrapRef would erode them to unknown — while reads
  // still track the refs.
  return {
    get open() {
      return open.value
    },
    get payload() {
      return payload.value
    },
    get result() {
      return result.value
    },
    show,
    hide,
  }
}

/**
 * Maps BaseModal's raw close result onto a dialog's typed result: the
 * submitting button's value passes through, and `''` — Esc or a plain
 * close — becomes the canonical `'close'` member every dialog's Result
 * union carries. The single deliberate cast in the contract: the
 * submitted values are the dialog's own markup, so a value outside the
 * declared union is a markup drift a review catches, not a runtime
 * condition to launder into a fallback.
 */
export function toResult<Result extends string>(raw: string): Result | 'close' {
  return raw === '' ? 'close' : (raw as Result | 'close')
}
