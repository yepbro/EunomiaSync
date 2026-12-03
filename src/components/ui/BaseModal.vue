<script lang="ts">
// The module-level modal state shared by every BaseModal instance
// (review P0/P1, T-149 round 1): the open dialogs' elements in open
// order — which is the native top layer's stacking order, because
// showModal() order = mount order = the owners' render order — and the
// open count as reactive state.
import { computed, ref, type Ref } from 'vue'

const openDialogs: HTMLDialogElement[] = []
const openCount = ref(0)

/** Whether THIS element is the topmost open modal: the only instance
 * whose owned key flow (Esc, the Tab trap) may act — with stacked
 * dialogs, one Esc must close the top alone and one Tab belongs to the
 * top's trap, never to a lower dialog's. */
function isTopmost(el: HTMLDialogElement): boolean {
  return openDialogs[openDialogs.length - 1] === el
}

function registerOpen(el: HTMLDialogElement): void {
  // Idempotent (review round 2, P2): in a real browser the close event
  // is a QUEUED task — a hide()+show() inside one task re-runs
  // showModal before the stale close arrives, and the element is
  // still registered from the first open. A second push would
  // double-count the gate and let the stale close pop one entry.
  if (openDialogs.includes(el)) return
  openDialogs.push(el)
  openCount.value += 1
}

function registerClosed(el: HTMLDialogElement): void {
  const index = openDialogs.indexOf(el)
  if (index !== -1) {
    openDialogs.splice(index, 1)
    openCount.value -= 1
  }
}

/**
 * The §11.3 shortcut gate for T-151: true while ANY BaseModal dialog
 * is open — the app-registry windows (useDialogs) AND the locally
 * owned ones alike (every dialog is a BaseModal, so a locally-owned
 * window gates the shortcuts exactly like a registry window; the
 * registry's `current.value.length` alone would miss the local ones).
 * The spec: the library shortcuts "do not fire while any dialog is
 * open" — any, not "any registered one".
 */
export function useAnyDialogOpen(): Readonly<Ref<boolean>> {
  return computed(() => openCount.value > 0)
}
</script>

<script setup lang="ts">
// The base modal (T-363 shell, T-149 contract; UI-002): a native
// <dialog> carrying the mock-up's modal markup and classes
// (src/styles/modal.css). The open state runs through the `open`
// model — bindable as `v-model:open` (the spec tests do), though every
// dialog adoption binds it one-way (`:open="props.dialog.open"` +
// `@close`, the T-149 contract): `true` calls showModal(), `false`
// calls close() — each guarded, because both throw on an already
// (not-)open dialog. The sync runs on mount as well (a parent mounts
// the dialog already open — the gallery/showcases do) and on every
// model change, with `flush: 'post'` so the slot content below has
// rendered before the dialog opens (the initial focus needs the
// content in the DOM).
//
// Mount-on-demand (T-149 point 4): the slot content renders only
// while the dialog is open. A closed dialog carries no content DOM —
// a not-yet-opened window costs nothing, and every opening starts
// from a fresh render (the mock-up's static demo state has no
// open/close lifecycle to preserve).
//
// The close result: a <form method="dialog"> submit writes the
// submitting button's value into `returnValue`, and the dialog's
// `close` event is the only place it is readable. The component reads
// it there and emits a typed `close` with the result ('' when Esc or a
// plain close() ended the dialog; the dialog components map it onto
// their Result union with `toResult`). Chromium fact — verified in
// Chromium only: returnValue persists between openings, so it is reset
// to '' before every showModal(). LIMIT: a form with method="dialog"
// closes natively ON SUBMIT, and that path fires no `cancel` event —
// `beforeClose` guards the Esc path only; a form submit needs the
// dialog's own guard logic.
//
// The Esc guard (UI-003's unsaved-changes need): Esc closes through a
// cancelable flow this component OWNS. The Escape keydown (a
// document-level capture listener, installed only while open — see the
// keydown section below) is preventDefaulted, which stops the UA's own
// `cancel`/close default action, and `requestClose()` synthesizes the
// same contract: a cancelable `cancel` event consults `beforeClose` —
// a false (or promise-false) verdict keeps the dialog open; an allowed
// one closes it. Owning the keydown keeps the guard single-fire (the
// UA's default action would race a promise verdict with a second
// cancel event) and makes the behavior identical in every environment,
// including test ones without the native Esc path. The `cancel`
// listener stays for a cancel event from elsewhere (another UA path, a
// direct dispatch). A PROMISE verdict cannot influence the
// already-dispatched event (an async preventDefault is too late), so
// the close is held synchronously and the resolved verdict decides
// whether the dialog then closes itself.
//
// The focus trap (NFR-019, the T-149 acceptance test): everything
// outside an open modal dialog is inert, and focus must not leave the
// window. The native top layer enforces this in Chromium-family
// webviews, and this component reimplements the contract so it holds
// everywhere: on open it remembers the focused element (the opener)
// and moves focus to the dialog's first focusable descendant (the
// dialog itself as the fallback, so the tab cycle starts at the
// window); a Tab/Shift+Tab keydown wraps at both ends of the
// dialog's focusable list and pulls back focus that escaped or never
// entered; on close (and on an unmount that tears an open dialog
// down) focus returns to the opener. `aria-modal="true"` advertises
// the modality to assistive tech; `tabindex="-1"` makes the dialog
// itself a focus target.
//
// This component adds only the accessible NAME (NFR-019): either
// `labelledBy` — the id of a visible title rendered by the slot
// content (the mock-up's dialogs label them this way) — or `label`,
// rendered as a visually hidden <h2> for dialogs without their own.
//
// The error region (T-149 point 3; UI-011, NFR-018): with a modal
// open, everything outside is inert — an error raised by a Save
// button inside the dialog would otherwise be invisible. The `error`
// prop renders the shared AppErrorAlert (whose message cluster is the
// `role="alert"` live region — mounting announces the error) inside
// the dialog; the `#error` slot replaces the default rendering with
// custom content at the same position. The region leads the dialog's
// content flow: structurally the dialogs own their <form> (and the
// actions row inside it), so BaseModal cannot interleave into it —
// the position reading is recorded in DECISIONS.md (D-260).
import { onBeforeUnmount, onMounted, useSlots, useTemplateRef, watch } from 'vue'
import type { AppErrorWire } from '../../ipc'
import AppErrorAlert from '../AppErrorAlert.vue'
import { fireAndForget } from '../../lib/fire-and-forget'

const open = defineModel<boolean>('open', { default: false })

const props = withDefaults(
  defineProps<{
    /** The dialog width: the mock-up's `.modal`, `.modal-lg`, `.modal-xl`. */
    size?: 'md' | 'lg' | 'xl'
    /** Id of a title element inside the slot content (the ARIA name). */
    labelledBy?: string
    /** Accessible name for dialogs without their own title element. */
    label?: string
    /**
     * The Esc guard (UI-003): return (or resolve to) false from the
     * dialog's `cancel` event and the dialog stays open. Not consulted
     * for a method="dialog" submit — that closes natively.
     */
    beforeClose?: () => boolean | Promise<boolean>
    /**
     * The dialog's §7.10 wire error (UI-011/NFR-018), rendered as the
     * AppErrorAlert region inside the dialog; null renders nothing.
     * The `#error` slot replaces the default rendering.
     */
    error?: AppErrorWire | null
  }>(),
  { size: 'md', labelledBy: undefined, label: undefined, beforeClose: undefined, error: null },
)

const emit = defineEmits<{ close: [result: string] }>()

const slots = useSlots()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

/** The error region renders when the prop is set or the slot is filled. */
const errorRegion = computed(() => props.error !== null || slots.error !== undefined)

// --- Open/close sync -------------------------------------------------------

// The element focus was on when the dialog opened (the opener); it
// regains focus when the dialog closes.
let opener: HTMLElement | null = null

// The dialog's focusable descendants, DOM order (the trap's cycle
// order). Hidden inputs and disabled controls drop out at the
// selector; CSS-hidden content is the dialog's own business and never
// ships in the modal markup.
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  'summary',
].join(',')

// The dialog's focusable descendants, DOM order (the trap's cycle
// order). Hidden inputs and disabled controls drop out at the
// selector; checkVisibility() drops CSS-hidden subtrees (the editor's
// custom mode hides the variant pane through a stylesheet rule —
// focusing its dead buttons would leave focus nowhere in hosts
// without the native top layer; in Chromium the computed style is
// resolved the same way). happy-dom resolves checkVisibility
// permissively (always true — no stylesheets), so the tests pin the
// selector-level behavior and the real browser adds the CSS level.
const focusables = (el: HTMLDialogElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (item) => !item.hasAttribute('hidden') && (item.checkVisibility?.() ?? true),
  )

/** Opens the dialog: reset the result, remember the opener, trap focus. */
const showModal = (el: HTMLDialogElement): void => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  el.returnValue = ''
  // A stale queued close from a previous close cycle must not carry
  // its marker into the fresh opening (review round 2, P2).
  closingFromModel = false
  el.showModal()
  registerOpen(el)
  const first = focusables(el)[0]
  ;(first ?? el).focus()
}

/** Returns focus to the opener (idempotent: opener is cleared). */
const restoreFocus = (): void => {
  const target = opener
  opener = null
  if (target !== null && target.isConnected) target.focus()
}

// Mount sync: a dialog whose model is already true when it mounts (a
// showcase mounts screens open) gets no watcher change, so the open
// state is applied here too. The first render already includes the
// slot content (the v-if sees the same model), so the focus sync needs
// no extra tick. The guards mirror the watcher: showModal() throws on
// an already-open dialog; the `!el.open` guard keeps the close side
// symmetric.
onMounted(() => {
  const el = dialog.value
  if (el === null) return
  if (open.value && !el.open) {
    showModal(el)
    installKeys()
  }
})

// flush 'post': the slot content must exist before showModal() traps
// focus into it (the pre-flush would open an empty dialog).
watch(
  open,
  (value) => {
    const el = dialog.value
    if (el === null) return
    if (value && !el.open) {
      showModal(el)
      installKeys()
    } else if (!value && el.open) {
      // The OWNER-initiated close (hide(result) flipped the model):
      // mark it so the close event is not re-emitted (the owner knows
      // the result; see closingFromModel above).
      closingFromModel = true
      el.close()
    }
  },
  { flush: 'post' },
)

// An unmount that tears an OPEN dialog down (the owner's v-if removes
// the dialog without a close round-trip) must still give the opener
// its focus back, drop the document key listener and leave the open
// registry; the normal close path below already ran all three and
// cleared `opener`, so this is a no-op there. onBeforeUnmount: the
// template ref is still set here — onUnmounted runs after the ref has
// been cleared.
onBeforeUnmount(() => {
  uninstallKeys()
  const el = dialog.value
  if (el !== null) {
    if (el.open) restoreFocus()
    registerClosed(el)
  }
})

// --- Close contract --------------------------------------------------------

// The model-driven close marker (review P2, round 1): when the OWNER
// closes (hide(result) → the model flips false → close() below), the
// owner already knows the result — re-emitting the close event would
// make the dialog's onClose map '' onto hide('close') and overwrite
// the recorded result. Esc, native form submits and requestClose()
// leave the marker false and emit as before.
let closingFromModel = false

// The dialog's own `close` event carries the form's result: the
// submitting button's `value` (a string; '' for Esc or close()),
// re-emitted typed; the model goes false either way. A STALE close
// event — one queued by a real browser from a previous close cycle,
// arriving after the dialog was already reopened — is skipped: it
// must not close the fresh opening, re-emit, restore focus outside
// the open window, drop the key listener or pop the fresh registry
// entry (review round 2, P2; happy-dom dispatches synchronously, so
// the spec plays the UA for this one).
const onDialogClose = (): void => {
  const el = dialog.value
  if (el !== null && el.open) return
  const result = el instanceof HTMLDialogElement ? el.returnValue : ''
  open.value = false
  if (!closingFromModel) emit('close', result)
  closingFromModel = false
  restoreFocus()
  uninstallKeys()
  if (el !== null) registerClosed(el)
}

// The `cancel` listener: a cancel event arriving from outside the
// owned keydown path (another UA, a direct dispatch) runs the same
// guard flow. The owned Esc path dispatches this very event.
const onDialogCancel = (event: Event): void => {
  const guard = props.beforeClose
  if (guard === undefined) return
  const verdict = guard()
  if (verdict instanceof Promise) {
    event.preventDefault()
    fireAndForget(
      verdict.then((allowed) => {
        const el = dialog.value
        if (allowed && el !== null && el.open) el.close()
      }),
    )
    return
  }
  if (!verdict) event.preventDefault()
}

/** The owned close flow: consult beforeClose through a cancelable
 * cancel event, close when it allows. */
const requestClose = (): void => {
  const el = dialog.value
  if (el === null || !el.open) return
  const cancel = new Event('cancel', { cancelable: true })
  el.dispatchEvent(cancel)
  if (!cancel.defaultPrevented && el.open) el.close()
}

// --- Keydown: the owned Esc and the focus trap ------------------------------
//
// The listener rides the DOCUMENT in the capture phase, installed only
// while the dialog is open: focus that escaped (or never entered — a
// host without top-layer support) still dispatches its key events
// outside the dialog's subtree, where a dialog-level listener would
// never see them. Capture + preventDefault gives the component the
// first and final say; there is exactly one listener per open dialog,
// so each key press is handled once. Only the TOPMOST open modal acts
// (the module-level open registry): with stacked dialogs one Esc
// closes the top alone — a lower dialog's listener sees the same
// keydown and must not preventDefault it into its own requestClose —
// and one Tab belongs to the top's trap, never to a lower dialog's
// pull-back.

const onKeydown = (event: KeyboardEvent): void => {
  const el = dialog.value
  if (el === null || !el.open || !isTopmost(el)) return
  if (event.key === 'Escape') {
    // Claim the UA's default (its cancel + close) so the guard flow
    // runs exactly once, through requestClose().
    event.preventDefault()
    requestClose()
    return
  }
  if (event.key === 'Tab') trapTab(event)
}

const installKeys = (): void => {
  document.addEventListener('keydown', onKeydown, true)
}

const uninstallKeys = (): void => {
  document.removeEventListener('keydown', onKeydown, true)
}

/** Wraps Tab at both ends of the dialog's focusable list and pulls
 * escaped or never-entered focus back inside. */
const trapTab = (event: KeyboardEvent): void => {
  const el = dialog.value
  if (el === null) return
  const items = focusables(el)
  if (items.length === 0) {
    event.preventDefault()
    return
  }
  const first = items[0] as HTMLElement
  const last = items[items.length - 1] as HTMLElement
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !el.contains(active) || active === el) {
    event.preventDefault()
    if (event.shiftKey) last.focus()
    else first.focus()
    return
  }
  if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

// The size class maps onto the mock-up's width rules; `md` is the bare
// `.modal` (520px), so it needs no extra class.
const sizeClass = computed(() => (props.size === 'md' ? undefined : `modal-${props.size}`))
</script>

<template>
  <dialog
    ref="dialog"
    class="modal"
    :class="sizeClass"
    tabindex="-1"
    :aria-modal="open ? 'true' : undefined"
    :aria-labelledby="props.labelledBy"
    :aria-label="props.label"
    @close="onDialogClose"
    @cancel="onDialogCancel"
  >
    <template v-if="open">
      <div v-if="errorRegion" class="modal-error">
        <slot name="error">
          <AppErrorAlert v-if="props.error !== null" :error="props.error" />
        </slot>
      </div>
      <h2
        v-if="props.label !== undefined && props.labelledBy === undefined"
        class="visually-hidden"
      >
        {{ props.label }}
      </h2>
      <slot />
    </template>
  </dialog>
</template>
