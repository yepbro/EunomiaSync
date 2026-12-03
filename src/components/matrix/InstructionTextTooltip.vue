<script setup lang="ts">
// The instruction text tooltip (T-364, MAIN-006): one reusable
// positioned element shared by every row — the mock-up's
// #text-tooltip (docs/prototype/index.html 3940; the id became the
// .text-tooltip class, declarations unchanged). The 600 character
// ellipsis truncation rides here (the demo's TOOLTIP_MAX_CHARS fact,
// app.js 527/537–538), so a caller cannot render an unbounded box.
// T-187 mounts it as the matrix floating layer host's third branch —
// the 'tooltip' kind and its close policies (scroll and resize, the
// MAIN-006 literals) are declared in floating.ts already (T-368,
// D-294 reading 4); the 400 ms delay and the hover/focus triggers are
// the opening ROW's, never this component's.
//
// SINCE T-187 the mounted layer positions itself and reads the main
// variant's text — the VariantPopover's exact posture (T-355):
//   - `anchor` (optional): the live anchor fact the owner keeps.
//     Present, the box positions from the demo's own formula —
//     placeFloating with align 'start', gap 6 IS the demo's
//     arithmetic (app.js 540–548: the cell's left edge, below with a
//     6 px gap, flipped above the cell's top on a bottom overflow,
//     the 8 px viewport margin). The tooltip kind closes on scroll
//     and resize, so the anchor never moves while open — the prop is
//     still the owner's live fact, uniform with the other layers.
//     Absent (the bare DEV showcase), no inline position renders —
//     the showcase keeps its natural-flow box.
//   - `variantId` (optional): the served identity (the row's
//     mainVariantId fact, MatrixCell's in-narrowing). Present, the
//     box fetches ITS OWN text at mount — which IS at open (the seq
//     key remounts per open; the D-308 reading 1 posture: the window
//     fetches its own facts, no store slice). The rendered text is
//     the ANSWER's `content` (§7.10: the command serves the full
//     text; the 600 clamp below is the UI's own) and the answer's
//     `is_empty` (the D-13 oracle — an empty main renders no box,
//     MAIN-009's "gets no text tooltip" held at the layer even if a
//     mapping upstream forgot the null text fact). The snapshot
//     `text` prop never renders under an id — a pending read claims
//     nothing (the D-310 loaded-fact posture), a failed read leaves
//     the hover silently without a box (the family's quiet posture —
//     MAIN-006 names no failure surface; the console keeps the
//     diagnostic, the id only — house rule 8). Absent (the seed
//     world), the snapshot `text` renders as before — no IPC, the
//     T-364 presentation byte-compatible.
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { ipc } from '../../ipc'
import { placeFloating, type Anchor } from './floating'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The instruction's snapshot text (the main variant's, MAIN-006;
   *  the seed world's text). Ignored while `variantId` fetches. */
  readonly text: string
  /** Visibility — the delay/trigger wiring is the opening row's. */
  readonly open: boolean
  /**
   * The main variant's served id (the row's optional mainVariantId
   * fact). Present, the box reads `variant_get` itself at its mount;
   * absent, the snapshot text renders untouched.
   */
  readonly variantId?: string
  /** The trigger's rect (the owner's live anchor) — the box
   *  positions from it when present; absent, natural flow. */
  readonly anchor?: Anchor
}>()

/** MAIN-006: the first 600 characters, an ellipsis when truncated. */
const TOOLTIP_MAX_CHARS = 600

// --- The mounted layer's own variant_get read (T-355's posture) ---

/**
 * The settled read. `ok` carries the answer's rendered facts (the
 * §7.10 content verbatim, the wire's is_empty); a failure carries
 * nothing presentable — the box simply does not render.
 */
type FetchedAnswer =
  { readonly ok: true; readonly text: string; readonly isEmpty: boolean } | { readonly ok: false }

/**
 * The one read's settled state. Replaced wholesale (a plain ref of
 * the discriminated union — the whole answer swaps, no field-level
 * reactivity).
 */
const fetched = ref<FetchedAnswer | null>(null)

/**
 * The fetch cycle's token (the HistoryDialog listRequest idiom): one
 * cycle per mounted instance; onBeforeUnmount bumps it so a close
 * during flight cancels the write — a late answer must not land in a
 * closing layer (the D-310 round-1 correction's lesson).
 */
let cycle = 0

onMounted(() => {
  const id = props.variantId
  if (id === undefined) return
  const run = ++cycle
  fireAndForget(
    (async () => {
      try {
        const answer = await ipc.commands.variantGet(id)
        if (run !== cycle) return
        fetched.value = { ok: true, text: answer.content, isEmpty: answer.is_empty }
      } catch (reason) {
        // The diagnostic stays loud and carries the row id only (an
        // identifier, not stored text — house rule 8).
        console.error(`variant_get failed for the name tooltip's variant ${id}`, reason)
        if (run !== cycle) return
        fetched.value = { ok: false }
      }
    })(),
  )
})

onBeforeUnmount(() => {
  cycle += 1
})

/**
 * The text the box renders: the snapshot when no id rides (the seed
 * world) — an empty snapshot is no text either (the demo's falsy
 * guard, app.js 554: `if (!text) return`); under an id, the ANSWER
 * only — `null` while the read is out (a pending read claims
 * nothing) and when the answer names the variant empty (MAIN-009: an
 * empty instruction gets no text tooltip) or the read refused (the
 * quiet posture). `null` renders no box at all.
 */
const display = computed<string | null>(() => {
  if (props.variantId === undefined) return props.text === '' ? null : props.text
  const answer = fetched.value
  if (answer === null || !answer.ok || answer.isEmpty) return null
  return answer.text
})

/** The box exists only while open AND the text has been resolved. */
const visible = computed(() => props.open && display.value !== null)

/** MAIN-006: the first 600 characters, an ellipsis when truncated. */
const truncated = computed(() => {
  const text = display.value ?? ''
  return text.length > TOOLTIP_MAX_CHARS ? `${text.slice(0, TOOLTIP_MAX_CHARS)}…` : text
})

// --- The position (the mounted layer's own clamp, VariantPopover's
// --- posture): the demo's arithmetic through the shared helper. ---

const box = useTemplateRef<HTMLElement>('box')

/**
 * The clamped fixed position from the live anchor — the demo's own
 * formula (app.js 540–548) which placeFloating spells with align
 * 'start', gap 6. `undefined` without an anchor prop: the bare
 * showcase's natural flow. No settle re-clamp is needed here (the
 * popover's tick has no counterpart): under an id the box renders
 * only once the answer has landed (display is null before it), so
 * the position is first computed against the settled content — the
 * template-ref binding itself triggers the render that reads it.
 */
const position = computed(() => {
  const el = box.value
  if (props.anchor === undefined || el === null) return undefined
  return placeFloating(props.anchor, el, { align: 'start', gap: 6 })
})

const positionStyle = computed(() => {
  const at = position.value
  if (at === undefined) return undefined
  return { left: `${at.left}px`, top: `${at.top}px` }
})
</script>

<template>
  <!-- The one reusable element (role=tooltip, the demo's markup fact).
       No box before the text has been resolved: an empty or pending
       tooltip would claim a text the wire has not spoken. -->
  <div v-if="visible" ref="box" class="text-tooltip" role="tooltip" :style="positionStyle">
    {{ truncated }}
  </div>
</template>
