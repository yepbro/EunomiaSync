<script setup lang="ts">
// The matrix's ONE floating-layer renderer (T-368, review H2; D-294):
// mounted once by MatrixFrame inside the scroll region, it renders
// exactly the layer the injected owner holds open — a variant
// popover, a column menu, (with T-187) the instruction text tooltip —
// and nothing when none is. The position is the owner's live anchor
// (recomputed on scroll/resize, close policies per kind in
// floating.ts), so the box stays glued to its trigger (the card's
// acceptance: the layer stays attached to its trigger on scroll).
//
// THE PARALLEL CARDS' SEAM (D-294 reading 7): the 'tooltip' kind has
// no branch here yet — its renderer lands with T-187 (MAIN-006's
// delay/hover/focus wiring is that card's; a tooltip branch built now
// would be an unpositioned div); T-169 may re-provide a scoped owner
// and re-host this component; T-184/T-355 feed payloads through
// open(), not through this file.
//
// BARE-MOUNT FALLBACK (D-294 reading 3): without a provider this
// component injects the same module singleton, so a cell or header
// mounted outside the frame (the DEV showcases, the component specs)
// renders its own instance of THIS component and the invariant and
// rendering stay intact.
//
// Each layer is keyed by the owner's open sequence: a fresh open
// remounts the component, so the column menu's focus-first-item on
// open (the demo's app.js ~1115 fact) re-fires per open instead of
// surviving a props patch (a scroll's anchor recompute keeps the
// instance — the seq changes only on open). OUTSIDE-CLICK AND ESCAPE
// DISMISSAL lives in the layers' own useDismiss (floating.ts): the
// emit names the closing layer's trigger and this handler forwards it
// to the owner, whose stale-dismiss guard ignores a close from a
// layer its successor already replaced; the owner's own listeners
// handle only the scroll/resize policies.
import { computed, inject } from 'vue'
import ColumnMenu from './ColumnMenu.vue'
import VariantPopover from './VariantPopover.vue'
import { FloatingLayerKey, useFloatingLayer, type ColumnMenuAction } from './floating'

const owner = inject(FloatingLayerKey) ?? useFloatingLayer()

/** The open layer's snapshot (null when none) — the template's driver. */
const current = computed(() => owner.state.value)

const onMenuSelect = (action: ColumnMenuAction): void => {
  const s = owner.state.value
  if (s !== null && s.kind === 'menu') s.onSelect?.(action)
}
</script>

<template>
  <!-- The single open layer, keyed by the owner's open sequence (a
       remount per open). The popover and the menu position themselves
       from the anchor prop and close through their own dismissal
       wiring; the close names the trigger, the owner guards
       staleness. -->
  <VariantPopover
    v-if="current !== null && current.kind === 'popover'"
    :key="current.seq"
    :entries="current.entries"
    :anchor="current.anchor"
    :trigger="current.trigger"
    @close="(trigger) => owner.close(trigger)"
  />
  <ColumnMenu
    v-else-if="current !== null && current.kind === 'menu'"
    :key="current.seq"
    :anchor="current.anchor"
    :trigger="current.trigger"
    @select="onMenuSelect"
    @close="(trigger) => owner.close(trigger)"
  />
  <!-- The 'tooltip' branch is T-187's (the comment above): a tooltip
       state cannot exist until that card opens one. -->
</template>
