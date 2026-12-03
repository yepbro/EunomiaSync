<script setup lang="ts">
// The variant-contents popover (T-364, MAIN-032): one reusable
// read-only box listing every variant of the row — the main variant
// first — with its FULL text (no 600-character truncation; the box
// clamps to the viewport and long content scrolls inside), the variant
// currently assigned in the cell marked with an "assigned" badge,
// empty variants noted as outputting no text (D-13). Markup facts:
// docs/prototype/index.html 2817–2822 (#variants-popover) and the rows
// app.js builds in openVariantsPopover (app.js 1238–1273). The demo's
// id selector became the .variants-popover class (instance-reusable).
// Closes on outside click and Escape, and the eye toggles it. The box
// is a KEYBOARD-REACHABLE scroll region too (T-405): the container
// carries tabindex="0" — the axe scrollable-region-focusable fix
// (WCAG 2.1.1) — so once focused (tab) the arrow keys scroll the
// clamped long text natively; the dismissal ignores focus entirely
// (useDismiss listens for clicks and Escape only) — but the close
// itself returns focus to the trigger (T-457, the D-329 idiom) — and
// the focused
// ring is the global UI-021 one with the grid's inset offset
// (matrix-popover.css, D-356 reading 2). Positioning computes from
// this component's own element plus the anchor data —
// container-agnostic (floating.ts).
// Since T-368 the anchor prop is LIVE: the useFloatingLayer owner
// recomputes it on scroll/resize (D-294), so the position is a
// computed over it and the box re-clamps as its trigger moves.
// Mounted by the single MatrixFloatingLayer host (or, bare, by the
// opening cell itself — D-294 reading 3); its close emit names this
// layer's trigger for the owner's stale-dismiss guard.
//
// THE TEXTS ARE THE POPOVER'S OWN READS (T-355, MAIN-032 + D-187):
// `library_get` deliberately serves no variant content, so an
// id-bearing entry (VariantEntry.variantId, D-198's identity) is
// fetched HERE, at this component's mount — which IS "at open": the
// T-368 owner's seq key remounts the box per open, so every opening
// is a fresh read (the D-308 reading 1 / D-310 reading 1 posture: the
// window fetches its own facts, no store slice). The reads fan out in
// one parallel cycle and patch per entry as each answer lands; the
// rendered verdict per entry rides the ANSWER — `content` verbatim
// (the D-198 full text, never truncated client-side) and `is_empty`
// (ALG-002's oracle, never re-derived from content client-side).
// D-294 reading 7's anticipated re-open mechanics (a load landing
// after open() re-opens the layer) are DECLINED in T-355's own
// record: the state replace would remount the box and reset its
// internal scroll position exactly while a long text is being read;
// the answers patch the mounted box in place instead. The cycle is
// token-guarded (the HistoryDialog listRequest idiom, the D-310
// round-1 correction): one cycle per mount, the guard bumped on
// unmount — a close during flight cancels the writes, and a stale
// answer can never bury a fresher one (the reopening-for-another-cell
// case is additionally isolated by instance state: each open is a
// fresh component with its own map).
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import { placeFloating, useDismiss, type Anchor, type VariantEntry } from './floating'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The row's variants, the main variant first (MAIN-032). */
  readonly entries: readonly VariantEntry[]
  /** The trigger's rect (anchor data, not traversal) — live: the
   *  owner recomputes it on scroll/resize (D-294). */
  readonly anchor: Anchor
  /** This layer's own trigger element (the eye that opened it):
   *  useDismiss ignores only THIS element's clicks. */
  readonly trigger?: Element | null
}>()

const emit = defineEmits<{ close: [trigger: Element | null | undefined] }>()

const { t } = useI18n()

const box = useTemplateRef<HTMLElement>('box')

/**
 * The clamped fixed position, recomputed whenever the live anchor
 * changes (and on mount, through the same computed) and once more
 * when the fetch cycle settles (the settle tick): a content change
 * without an anchor change — the box growing from pending names to
 * full texts — would otherwise keep its mount-time position and
 * overflow the viewport bottom until the next scroll/resize
 * (MAIN-032's "clamps to the viewport"; D-294 reading 7's posture
 * re-trued by T-355: the re-clamp now happens AT the settle, not on
 * the next scroll). The box's own size is read at evaluation.
 */
const settleTick = ref(0)

const position = computed(() => {
  void settleTick.value
  const el = box.value
  if (el === null) return { left: 0, top: 0 }
  return placeFloating(props.anchor, el, { align: 'start', gap: 6 })
})

const positionStyle = computed(() => ({
  left: `${position.value.left}px`,
  top: `${position.value.top}px`,
}))

// One popover at a time across the matrix (review H2): the T-368
// owner is the invariant (floating.ts) — the opening call replaces
// the state; the dismissal below closes whatever is open.
useDismiss(
  box,
  () => emit('close', props.trigger),
  // The eye's toggle click must not close what it just opened — this
  // layer's OWN trigger element, not a class (a class matches every
  // cell's eye, which left two popovers open at once; review H2).
  toRef(() => props.trigger),
)

// --- The popover's own variant_get reads (T-355) ---------------------------

/**
 * One fetched entry's settled state. `ok` carries the answer's
 * rendered facts (the D-198 content verbatim, the wire's is_empty);
 * a failure carries nothing presentable — the note is a fixed
 * catalog sentence, the rejection's payload never renders (house
 * rule 8), and the console keeps the diagnostic (the loud half).
 */
type FetchedAnswer =
  | { readonly ok: true; readonly text: string; readonly isEmpty: boolean }
  | {
      readonly ok: false
    }

/**
 * The settled answers, keyed by the entry's variantId. Replaced
 * WHOLESALE on every patch (a shallowRef of plain maps — no reliance
 * on collection reactivity), so a patch is one ref write.
 */
const fetched = shallowRef<ReadonlyMap<string, FetchedAnswer>>(new Map())

/**
 * The fetch cycle's token (the HistoryDialog listRequest idiom): one
 * cycle per mounted instance; onBeforeUnmount bumps it so a close
 * during flight cancels every in-flight write — a late answer must
 * not land in a closing layer, and a stale answer must never bury a
 * fresher one (the D-310 round-1 correction's lesson; the
 * reopening-for-another-cell case is additionally isolated by the
 * per-instance map).
 */
let cycle = 0

onMounted(() => {
  // The id-bearing entries only: the seed world's entries (no ids)
  // render their snapshot facts and fetch nothing — bare mounts and
  // the DEV showcase touch no IPC.
  const targets = props.entries.filter(
    (entry): entry is VariantEntry & { readonly variantId: string } =>
      entry.variantId !== undefined,
  )
  if (targets.length === 0) return
  const run = ++cycle
  fireAndForget(
    Promise.allSettled(
      targets.map(async (entry) => {
        const id = entry.variantId
        try {
          const answer = await ipc.commands.variantGet(id)
          if (run !== cycle) return
          fetched.value = new Map(fetched.value).set(id, {
            ok: true,
            text: answer.content,
            isEmpty: answer.is_empty,
          })
        } catch (reason) {
          // Both arms gate on the token; the diagnostic stays loud and
          // carries the row id only (an identifier, not stored text —
          // house rule 8).
          console.error(`variant_get failed for the popover's entry ${id}`, reason)
          if (run !== cycle) return
          fetched.value = new Map(fetched.value).set(id, { ok: false })
        }
      }),
    ).then(() => {
      if (run !== cycle) return
      // The settle tick: the position computed re-evaluates once the
      // box has grown to its content (reading 3's re-clamp).
      settleTick.value += 1
    }),
  )
})

onBeforeUnmount(() => {
  cycle += 1
})

/**
 * The display rows: the entries merged with their fetched states into
 * ONE discriminated union the template switches on. `snapshot` — an
 * id-less entry rendering its provided facts (the seed world,
 * byte-identical to the pre-T-355 box); `pending` — the read is out,
 * NEITHER the text nor the D-13 note renders yet (an empty text would
 * claim "outputs no text" before the wire has spoken — the D-310
 * loaded-fact posture); `failed` — the read refused, the muted note
 * marks the entry; `settled` — the answer's facts.
 */
type DisplayRow =
  | {
      readonly kind: 'snapshot'
      readonly key: string
      readonly name: string
      readonly current: boolean
      readonly text: string
      readonly isEmpty: boolean
    }
  | {
      readonly kind: 'pending'
      readonly key: string
      readonly name: string
      readonly current: boolean
    }
  | {
      readonly kind: 'failed'
      readonly key: string
      readonly name: string
      readonly current: boolean
    }
  | {
      readonly kind: 'settled'
      readonly key: string
      readonly name: string
      readonly current: boolean
      readonly text: string
      readonly isEmpty: boolean
    }

const displayRows = computed<readonly DisplayRow[]>(() =>
  props.entries.map((entry) => {
    const head = { key: entry.name, name: entry.name, current: entry.current }
    if (entry.variantId === undefined) {
      return { ...head, kind: 'snapshot' as const, text: entry.text, isEmpty: entry.isEmpty }
    }
    const answer = fetched.value.get(entry.variantId)
    if (answer === undefined) return { ...head, kind: 'pending' as const }
    if (!answer.ok) return { ...head, kind: 'failed' as const }
    return { ...head, kind: 'settled' as const, text: answer.text, isEmpty: answer.isEmpty }
  }),
)
</script>

<template>
  <div
    ref="box"
    class="variants-popover"
    role="group"
    tabindex="0"
    data-floating-box
    :aria-label="t('matrix.popover.label')"
    :style="positionStyle"
  >
    <div v-for="row in displayRows" :key="row.key" class="vp-item">
      <div class="vp-head">
        <span class="vp-name">{{ row.name }}</span>
        <span v-if="row.current" class="vp-current">{{ t('matrix.popover.assignedBadge') }}</span>
      </div>
      <!-- A failed read marks its entry only (a fixed catalog
           sentence — the rejection's payload never renders); the
           healthy entries keep reading. -->
      <div v-if="row.kind === 'failed'" class="vp-empty">
        {{ t('matrix.popover.textUnavailable') }}
      </div>
      <!-- Neither the text nor the D-13 note before the wire has
           spoken (a pending read claims nothing). -->
      <div v-else-if="row.kind !== 'pending' && row.isEmpty" class="vp-empty">
        {{ t('matrix.popover.emptyNote') }}
      </div>
      <!-- The FULL stored text (D-198/DB-006) — the box's own css
           clamps and scrolls it; no client-side truncation. -->
      <div v-else-if="row.kind !== 'pending'" class="vp-text">{{ row.text }}</div>
    </div>
  </div>
</template>
