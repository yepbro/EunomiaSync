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
// Closes on outside click and Escape, and the eye toggles it
// (skeleton minimum). Positioning computes from this component's own
// element plus the anchor data — container-agnostic (floating.ts).
// Since T-368 the anchor prop is LIVE: the useFloatingLayer owner
// recomputes it on scroll/resize (D-294), so the position is a
// computed over it and the box re-clamps as its trigger moves.
// Mounted by the single MatrixFloatingLayer host (or, bare, by the
// opening cell itself — D-294 reading 3); its close emit names this
// layer's trigger for the owner's stale-dismiss guard.
import { computed, toRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeFloating, useDismiss, type Anchor, type VariantEntry } from './floating'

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
 * changes (and on mount, through the same computed). The box's own
 * size is read at evaluation; a content change without an anchor
 * change (T-355's async text load) re-clamps on the next
 * scroll/resize or re-open — D-294 reading 7.
 */
const position = computed(() => {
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
</script>

<template>
  <div
    ref="box"
    class="variants-popover"
    role="group"
    :aria-label="t('matrix.popover.label')"
    :style="positionStyle"
  >
    <div v-for="entry in entries" :key="entry.name" class="vp-item">
      <div class="vp-head">
        <span class="vp-name">{{ entry.name }}</span>
        <span v-if="entry.current" class="vp-current">{{ t('matrix.popover.assignedBadge') }}</span>
      </div>
      <div v-if="entry.isEmpty" class="vp-empty">{{ t('matrix.popover.emptyNote') }}</div>
      <div v-else class="vp-text">{{ entry.text }}</div>
    </div>
  </div>
</template>
