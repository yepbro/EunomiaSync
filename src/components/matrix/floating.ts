/*
 * Floating-layer helpers (T-364): the positioning and dismissal math
 * the column menu and the variant popover share — ported from the
 * demo's openColumnMenu / openVariantsPopover (docs/prototype/app.js
 * 1101–1116 and 1274–1286). CONTAINER-AGNOSTIC BY CONTRACT: the
 * positioning computes only from the component's own element and an
 * anchor handed in as data (the trigger's bounding-rect numbers) — no
 * DOM-order traversal — so T-169 can re-host the components in a
 * virtualized container. Each component keeps its OWN demo formula:
 * the menu right-aligns under the trigger (gap 4, app.js 1110–1112),
 * the popover left-aligns (gap 6, app.js 1280–1282).
 *
 * Since T-368 (review H2) this module also owns the matrix's floating
 * layers: createFloatingLayer() builds an owner that holds the at
 * most one open layer — any kind —; MatrixFrame creates one INSTANCE
 * per frame and provides it through FloatingLayerKey, and
 * MatrixFloatingLayer.vue is the single renderer per owner. The
 * module-singleton useFloatingLayer() is the no-provider fallback's
 * shared owner (bare-mounted showcases and specs). Cells and headers
 * only call open()/close() through the injected api and hold no layer
 * state (D-294). THE CONTRACT THE PARALLEL CARDS BUILD ON:
 *   - T-355 (landed) resolves the variant texts where the layer
 *     renders: the opening cell only widens the payload with the
 *     identity (VariantEntry.variantId) through open(); the MOUNTED
 *     popover fetches every id-bearing entry itself at its mount —
 *     which IS at open, the seq key remounting the box per open
 *     (D-294 reading 7's anticipated re-open mechanics declined in
 *     T-355's own record: the remount would reset the box's internal
 *     scroll position mid-read; the texts patch in place instead);
 *   - T-184 owns the menu items and passes onSelect in the payload;
 *   - T-187's tooltip renderer IS the host's third branch (landed):
 *     the 'tooltip' kind and its MAIN-006 close policies — close on
 *     scroll and on resize, the spec literal — live here;
 *   - T-169 virtualizes the container freely: the owner and the host
 *     sit outside the rows, and a scroll that carries a layer's
 *     trigger out of the viewport (or out of the document) closes the
 *     layer instead of stranding it.
 *   - T-457's close contract (landed): a popover/menu close returns
 *     focus to its opening trigger — the steal guard (a focus already
 *     moved elsewhere is left), the tooltip kind excluded, preventScroll
 *     on the restore; the surface boxes carry data-floating-box for
 *     the containment arm.
 */
import {
  EffectScope,
  onBeforeUnmount,
  onMounted,
  onScopeDispose,
  shallowRef,
  type InjectionKey,
  type Ref,
} from 'vue'

/**
 * The trigger's bounding-rect numbers a floating box aligns to. Plain
 * data (the caller reads its own trigger's rect), so the box can be
 * re-hosted anywhere.
 */
export type Anchor = {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** The viewport margin the demo keeps around a clamped box. */
const MARGIN = 8

/**
 * Where a floating box of the given element's size goes: below the
 * trigger — its right edge on the trigger's right (`align: 'end'`, the
 * column menu) or its left edge on the trigger's left
 * (`align: 'start'`, the variant popover) — clamped to the viewport,
 * flipped above the trigger's TOP when it would overflow the bottom
 * (the demo's formulas, verbatim per component).
 */
export function placeFloating(
  anchor: Anchor,
  el: HTMLElement,
  options: { readonly align: 'start' | 'end'; readonly gap: number },
): { left: number; top: number } {
  const w = el.offsetWidth
  const h = el.offsetHeight
  const x = Math.min(
    Math.max(MARGIN, options.align === 'end' ? anchor.right - w : anchor.left),
    Math.max(MARGIN, window.innerWidth - w - MARGIN),
  )
  let y = anchor.bottom + options.gap
  if (y + h > window.innerHeight - MARGIN) y = Math.max(MARGIN, anchor.top - h - options.gap)
  return { left: Math.round(x), top: Math.round(y) }
}

/**
 * The kinds of floating layer the matrix family opens. At most ONE
 * layer — of ANY kind — may be open per owner (review H2; MAIN-032,
 * MAIN-033 — the demo has one #variants-popover and one #column-menu,
 * and its handlers close the popover when a menu button is clicked,
 * app.js 1291): the T-368 owner enforces this globally across kinds.
 * 'tooltip' is the third kind — its state, its MAIN-006 policies and
 * the renderer branch (T-187's, D-294 reading 4) are all landed;
 */
export type FloatingLayerKind = 'popover' | 'menu' | 'tooltip'

/**
 * Close-on-dismiss for a mounted floating box: outside click and
 * Escape call `close`. This IS the open layer's dismissal path when
 * it renders through the T-368 owner (the host-rendered layer's
 * emit closes the owner's state; the owner's own listeners handle
 * only scroll/resize — see CLOSE_POLICIES). `ignore` is the layer's
 * OWN trigger element (this eye, this "⋮") — the toggle click that
 * opened the box must not immediately close it. It is an element
 * REFERENCE, not the demo's class hit-test (app.js checks the target
 * against `.col-menu-btn` / `.cell-icon--eye`): a class matches ANY
 * instance's trigger, which left two layers open at once (review
 * H2).
 */
export function useDismiss(
  target: Ref<HTMLElement | null>,
  close: () => void,
  ignore?: Ref<Element | null | undefined>,
): void {
  const onDocumentClick = (event: MouseEvent): void => {
    const box = target.value
    if (box === null) return
    const hit = event.target instanceof Element ? event.target : null
    const own = ignore?.value
    if (own !== null && own !== undefined && (hit === own || own.contains(hit))) return
    if (hit === null || !box.contains(hit)) close()
  }
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close()
  }
  onMounted(() => {
    document.addEventListener('click', onDocumentClick)
    document.addEventListener('keydown', onKeydown)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('click', onDocumentClick)
    document.removeEventListener('keydown', onKeydown)
  })
}

/** The anchor data for an opening floating box: the trigger's rect. */
export function anchorOf(trigger: Element): Anchor {
  const r = trigger.getBoundingClientRect()
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
}

/* ------------------------------------------------------------------------- */
/* The single floating-layer owner (T-368, review H2; D-294)                 */
/* ------------------------------------------------------------------------- */

/**
 * One variant line of the popover (the caller derives it from its
 * row; VariantPopover renders it — the type lives here since it is
 * part of the owner's open() contract).
 */
export type VariantEntry = {
  /** The variant's display name (the main is named "Main", LIB-002). */
  readonly name: string
  /**
   * The variant's text. For an id-bearing entry this is the SNAPSHOT
   * taken at open — usually '' until the popover's own variant_get
   * answers land (the wire serves no content, D-187); the rendered
   * text is the answer's `content`, never this field. For an id-less
   * entry (the seed world) it IS the rendered text.
   */
  readonly text: string
  /**
   * An empty variant outputs no text (LIB-014/D-13). For an id-bearing
   * entry this is the snapshot's placeholder — the rendered verdict is
   * the answer's `is_empty` (ALG-002's oracle), never a client-side
   * re-derivation from content.
   */
  readonly isEmpty: boolean
  /** The variant currently assigned in the calling cell. */
  readonly current: boolean
  /**
   * The variant's row id (DB-002) — the identity `variant_get`
   * addresses (D-198). Absent on the seed world's entries: the
   * snapshot's text/isEmpty render as provided, no fetch. Present:
   * the mounted popover fetches this entry at its mount (T-355).
   */
  readonly variantId?: string
}

/** The menu actions, the ids the owning header receives on select. */
export type ColumnMenuAction = 'preview' | 'assign' | 'clear' | 'moveLeft' | 'moveRight'

/**
 * What opens, discriminated by kind — the card's "open(kind, payload)"
 * spelled as one flat discriminated object (the payload fields ride
 * beside the kind; the trigger is the second argument), the deviation
 * recorded in D-294 reading 1. The popover's entries are the SNAPSHOT
 * taken at open; the T-355 text fetch lives in the HOST (see
 * createFloatingLayer's comment), whose payload seam widens with the
 * wire ids when that card lands; the menu's onSelect is T-184's seam
 * (inert in the skeleton — the owner closes on select either way);
 * the tooltip's text is T-187's payload.
 */
export type FloatingLayerOpen =
  | { readonly kind: 'popover'; readonly entries: readonly VariantEntry[] }
  | { readonly kind: 'menu'; readonly onSelect?: (action: ColumnMenuAction) => void }
  | {
      readonly kind: 'tooltip'
      readonly text: string
      /**
       * The main variant's served id (the row's optional
       * mainVariantId fact, T-187): present, the mounted tooltip
       * fetches its own text through `variant_get` at its mount —
       * which IS at open (the seq key remounts per open) — and
       * renders the ANSWER's content (§7.10: the full text; the 600
       * clamp is the box's own), the T-355 posture. Absent (the seed
       * world), the snapshot text renders untouched. The empty-main
       * verdict rides the answer's `is_empty` (MAIN-009's no-text-
       * tooltip held at the layer).
       */
      readonly variantId?: string
    }

/** The open layer's live state: the payload plus its anchor facts. */
export type FloatingLayerState = FloatingLayerOpen & {
  /** The layer's own trigger element (this eye, this "⋮"). */
  readonly trigger: Element
  /** The trigger's rect, recomputed by the owner on scroll/resize. */
  readonly anchor: Anchor
  /** The owner's open sequence — the host's remount key (a fresh
   *  open remounts the renderer, so the menu's focus-first-item
   *  re-fires; a scroll's anchor recompute keeps the instance). */
  readonly seq: number
}

/**
 * The per-kind close policies (D-294 reading 2), each entry grounded
 * in the spec: popover and menu follow a scroll while their trigger
 * stays in the viewport and close when it leaves (MAIN-032's
 * "closed on … scroll" — a scroll that would strand the layer closes
 * it; the demo's blunt any-scroll close refined by the card's
 * acceptance sentence), and re-clamp on resize without closing
 * (MAIN-032's "clamps to the viewport"; the demo has no resize
 * handling at all) — while the trigger stays visible: a resize that
 * pushes the trigger out of the viewport closes the layer through
 * the same visibility rule (the caveat the round-2 review's P3-2
 * asked to be stated). The tooltip closes on scroll and resize —
 * MAIN-006's literals — through THIS owner's listeners alone: no
 * per-row trigger wiring exists (the opening row's Escape and the
 * mouse/focus leaves are its own dismissal paths; D-393 reading 1).
 */
const CLOSE_POLICIES: Readonly<
  Record<
    FloatingLayerKind,
    { readonly scroll: 'follow' | 'close'; readonly resize: 'follow' | 'close' }
  >
> = {
  popover: { scroll: 'follow', resize: 'follow' },
  menu: { scroll: 'follow', resize: 'follow' },
  tooltip: { scroll: 'close', resize: 'close' },
}

/** The owner's api the consumers see: readonly state, two actions. */
export interface FloatingLayerApi {
  /** The open layer, or null. Replacing is closing: open() of any
   *  kind closes the previous layer (the H2 invariant, global). */
  readonly state: Readonly<Ref<Readonly<FloatingLayerState> | null>>
  /** Opens (and thereby replaces) the layer. */
  open(open: FloatingLayerOpen, trigger: Element): void
  /**
   * Closes the layer. With a trigger argument — the stale-dismiss
   * guard: a replaced layer's in-flight dismissal names ITS trigger
   * and is ignored unless it still is the open one (D-294 reading 5).
   * A nullish argument closes unguarded — the bare direct-mount
   * flows' shape; the owner's host always passes the state's trigger.
   */
  close(trigger?: Element | null): void
}

/** The typed key MatrixFrame provides the owner through. */
export const FloatingLayerKey: InjectionKey<FloatingLayerApi> = Symbol(
  'eunomia.matrix-floating-layer',
)

// --- The owner factory. Each owner holds ONE open layer and owns its
// --- listeners; the app's owner is the INSTANCE MatrixFrame creates,
// --- the module singleton below is the bare-mount fallback's shared
// --- one (D-294 readings 1 and 3, and the round-1 review's P2-1:
// --- a shared singleton behind several frames rendered the layer
// --- once per frame — MatrixEmptyStates mounts three).

/**
 * Creates a floating-layer owner: at most one open layer across all
 * kinds, scroll-followed while its trigger stays visible, closed by
 * the policies above, rendered by the MatrixFloatingLayer host the
 * creating container mounts. Created inside a component scope
 * (MatrixFrame's setup), the owner closes its layer and drops its
 * document/window listeners when that scope disposes — a frame
 * unmounting cannot leave a ghost layer or live listeners behind.
 */
export function createFloatingLayer(): FloatingLayerApi {
  const state = shallowRef<Readonly<FloatingLayerState> | null>(null)

  /** The owner's open sequence (the host's remount key). */
  let openSeq = 0

  let listening = false

  const detachListeners = (): void => {
    if (!listening) return
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', onResize)
    listening = false
  }

  /** Clears the state and stops listening — the close path's tail. */
  const clearLayer = (): void => {
    const s = state.value
    if (s !== null) returnFocusToTrigger(s)
    state.value = null
    detachListeners()
  }

  /**
   * The follow half of the scroll/resize policy: recompute the anchor
   * from the trigger's CURRENT rect; close when the trigger can no
   * longer anchor the layer (out of the viewport, or out of the
   * document — a virtualized-away row, T-169). A scroll inside the
   * layer's own box (the popover's scrollable texts, MAIN-032's
   * acceptance) moves no trigger, so it only re-runs this harmlessly.
   * The state replaces on every follow even when the anchor is
   * unchanged — deliberately (the round-1 review's P3-5 was declined
   * on this): the replace is what re-runs the box's position computed,
   * so any box-size change with a stationary trigger re-clamps on the
   * next scroll/resize. T-355's async text load is no longer that
   * case: the popover's settle tick (D-337 reading 3) re-clamps the
   * box AT the settle, so the grown box does not hang below the
   * viewport until a scroll; this path remains the anchor-move
   * re-clamp and the catch-all for other size changes. The per-event
   * cost is one shallow clone and two layout reads, and rAF
   * coalescing is T-169's scroll-performance territory.
   */
  const followTrigger = (): void => {
    const s = state.value
    if (s === null) return
    if (!s.trigger.isConnected) {
      clearLayer()
      return
    }
    const anchor = anchorOf(s.trigger)
    const gone =
      anchor.bottom <= 0 ||
      anchor.top >= window.innerHeight ||
      anchor.right <= 0 ||
      anchor.left >= window.innerWidth
    if (gone) {
      clearLayer()
      return
    }
    state.value = { ...s, anchor }
  }

  function onScroll(): void {
    const s = state.value
    if (s === null) return
    if (CLOSE_POLICIES[s.kind].scroll === 'close') {
      clearLayer()
      return
    }
    followTrigger()
  }

  function onResize(): void {
    const s = state.value
    if (s === null) return
    if (CLOSE_POLICIES[s.kind].resize === 'close') {
      clearLayer()
      return
    }
    followTrigger()
  }

  // The scope teardown: silent outside a component scope (the module
  // singleton's creation), live inside one (the frame's).
  onScopeDispose(clearLayer, true)

  /**
   * The focus-return half of the close (T-457, the D-329 modal idiom —
   * BaseModal's opener-return): a popover/menu closing returns focus
   * to the trigger that opened it, so the keyboard flow never falls to
   * body. Two guards keep the return from stealing: focus that has
   * ALREADY moved elsewhere (a click onto another control focused it —
   * mousedown precedes the dismissal's click) is left where it is, and
   * the tooltip kind is excluded outright (hover flows move no focus).
   * A disconnected trigger degrades the house way — BaseModal's own
   * gone-opener posture is the silent no-op. preventScroll: a policy
   * close (the trigger scrolled out of view) must not scroll the page
   * back to restore a focus it is dismissing.
   */
  const returnFocusToTrigger = (s: FloatingLayerState): void => {
    if (s.kind === 'tooltip') return
    const trigger = s.trigger
    if (!(trigger instanceof HTMLElement) || !trigger.isConnected) return
    const active = document.activeElement
    if (
      active !== null &&
      active !== document.body &&
      !trigger.contains(active) &&
      ![...document.querySelectorAll('[data-floating-box]')].some((box) => box.contains(active))
    ) {
      return
    }
    trigger.focus({ preventScroll: true })
  }

  return {
    state,

    open(open, trigger) {
      // Replacing IS closing: the previous layer's renderer unmounts
      // through its own v-if when the state swaps (the H2 invariant,
      // global across kinds — D-294). The replaced trigger regains
      // focus unless the new opening already took it (the steal guard,
      // T-457).
      const outgoing = state.value
      if (outgoing !== null) returnFocusToTrigger(outgoing)
      state.value = { ...open, trigger, anchor: anchorOf(trigger), seq: ++openSeq }
      if (!listening) {
        document.addEventListener('scroll', onScroll, { capture: true, passive: true })
        window.addEventListener('resize', onResize)
        listening = true
      }
    },

    close(trigger) {
      const s = state.value
      if (s === null) return
      if (trigger != null && s.trigger !== trigger) return
      clearLayer()
    },
  }
}

let singleton: FloatingLayerApi | null = null

/**
 * The matrix's bare-mount fallback owner (T-368): the module
 * singleton every no-provider consumer shares, so cells and headers
 * mounted without the frame — the DEV showcases and the component
 * specs — still hold the one-layer invariant and a working renderer
 * (each opener renders its own host instance; D-294 reading 3). The
 * APP does not use this owner: MatrixFrame creates an INSTANCE
 * through createFloatingLayer() and provides it through
 * FloatingLayerKey, so two frames cannot render each other's layer
 * and a frame unmount tears its owner down with it (the round-1
 * review's P2-1). The lazy creation runs inside the FIRST bare
 * consumer's setup, so the owner is built in a DETACHED effect scope:
 * a plain call would bind createFloatingLayer's scope teardown to
 * that first consumer's component scope and close the shared owner
 * on its unmount (the round-2 review's P2-1) — the detached scope is
 * a root scope, immune to every parent, so the fallback lives as
 * long as the module.
 */
export function useFloatingLayer(): FloatingLayerApi {
  if (singleton === null) {
    const created = new EffectScope(true).run(() => createFloatingLayer())
    if (created === undefined) {
      throw new Error('the fallback floating-layer scope is not active')
    }
    singleton = created
  }
  return singleton
}
