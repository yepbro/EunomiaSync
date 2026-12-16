<script setup lang="ts">
// The column actions menu (T-364, §7.4 bulk operations, MAIN-033): one
// reusable fixed-position menu opened by a project header's "⋮" button
// — "Preview file…", "Assign all visible", "Clear column" in the
// mock-up's order, plus the "Move left" / "Move right" items of
// PRJ-019/020 (spec §7.1's PRJ-019/020 row — the drag's keyboard alternative;
// D-212 7(i), corrected 2026-11-26). The items' behavior is live since
// T-179 (D-366): the ids reach the owning header's onSelect, which
// routes the move pair to `header.move` (served id only — unfed, the
// items close the menu and write nothing). Markup facts:
// docs/prototype/index.html 2806–2815 (#column-menu; the id became the
// .column-menu class, declarations unchanged). Closes on outside click
// and Escape, and the "⋮" toggles it (skeleton minimum). Positioning
// computes from this component's own element plus the anchor data —
// container-agnostic (floating.ts). Since T-368 the anchor prop is
// LIVE: the useFloatingLayer owner recomputes it on scroll/resize
// (D-294), so the position is a computed over it and the box
// re-clamps as its trigger moves. Mounted by the single
// MatrixFloatingLayer host keyed by the owner's open sequence (the
// focus-first-item
// fact below re-fires per open), or, bare, by the opening header
// itself (D-294 reading 3); its close emit names this layer's trigger
// for the owner's stale-dismiss guard. The select actions are the
// bulk-operations card's (§7.4, T-184 — through the payload's
// onSelect seam).
import { computed, onMounted, toRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { placeFloating, useDismiss, type Anchor, type ColumnMenuAction } from './floating'

const props = defineProps<{
  /** The "⋮" button's rect (anchor data, not traversal) — live: the
   *  owner recomputes it on scroll/resize (D-294). */
  readonly anchor: Anchor
  /** This layer's own trigger element (the "⋮" that opened it):
   *  useDismiss ignores only THIS element's clicks. */
  readonly trigger?: Element | null
}>()

const emit = defineEmits<{
  close: [trigger: Element | null | undefined]
  select: [action: ColumnMenuAction]
}>()

const { t } = useI18n()

const box = useTemplateRef<HTMLElement>('box')

/**
 * The clamped fixed position, recomputed whenever the live anchor
 * changes (and on mount, through the same computed). The box's own
 * size is read at evaluation; a content change without an anchor
 * change re-clamps on the next scroll/resize or re-open.
 */
const position = computed(() => {
  const el = box.value
  if (el === null) return { left: 0, top: 0 }
  return placeFloating(props.anchor, el, { align: 'end', gap: 4 })
})

const positionStyle = computed(() => ({
  left: `${position.value.left}px`,
  top: `${position.value.top}px`,
}))

const items = computed<readonly { readonly id: ColumnMenuAction; readonly label: string }[]>(() => [
  { id: 'preview', label: t('matrix.menu.preview') },
  { id: 'assign', label: t('matrix.menu.assignAll') },
  { id: 'clear', label: t('matrix.menu.clearColumn') },
  // PRJ-019/020 (spec §7.1's PRJ-019/020 row): the column order also changes
  // through the "Move left / Move right" menu — the keyboard
  // alternative to dragging (T-179, D-366). The ids reach the owner
  // like the three above; the owning header routes the pair to
  // `header.move`.
  { id: 'moveLeft', label: t('matrix.menu.moveLeft') },
  { id: 'moveRight', label: t('matrix.menu.moveRight') },
])

const onItem = (action: ColumnMenuAction): void => {
  emit('select', action)
  emit('close', props.trigger)
}

// One column menu at a time across the matrix (review H2): the T-368
// owner is the invariant (floating.ts) — the opening call replaces
// the state; the dismissal below closes whatever is open.
useDismiss(
  box,
  () => emit('close', props.trigger),
  // The "⋮" toggle click must not close what it just opened — this
  // layer's OWN trigger element, not a class (a class matches every
  // header's "⋮", which left two menus open at once; review H2).
  toRef(() => props.trigger),
)

// The demo moves focus to the first item on open (app.js ~1115): on
// mount — and the host keys this component by the owner's open
// sequence, so a fresh open remounts and this re-fires (a scroll's
// anchor recompute keeps the instance).
onMounted(() => {
  box.value?.querySelector('button')?.focus()
})
</script>

<template>
  <div
    ref="box"
    class="column-menu"
    data-floating-box
    role="group"
    :aria-label="t('matrix.menu.label')"
    :style="positionStyle"
  >
    <button v-for="item in items" :key="item.id" type="button" @click="onItem(item.id)">
      {{ item.label }}
    </button>
  </div>
</template>
