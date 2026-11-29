<script setup lang="ts">
// The ONE highlight view over the mark segments (T-215; the 2026-11-26
// architecture review's L1 ruling, D-320 reading 1): the list-title
// markup that used to live inline in HelpDialog.vue — the review's
// "help/HighlightText.vue (пропсы text, query) — одно место". A pure
// view over the tested helper: the matching stays in ./highlight
// (splitMark), the component owns no state and adds no markup of its
// own beyond the <mark> pairs the segments name. The article BODY is
// not this component's concern: its highlight rides markHtml's string
// seam into MarkdownPreview's html prop (D-320 reading 2 — markup-safe
// by construction; the v-html confinement stays MarkdownPreview's).
import { computed } from 'vue'
import { splitMark } from './highlight'

// The template below is deliberately a CLEAN single root (no root-level
// comment beside the span): a comment node at the template's root makes
// the vnode tree a fragment in dev, and a fragment cannot inherit the
// caller's class — the inheritance the dialog's .help-item-label rides
// is the component's composition contract (pinned by its spec).

const props = defineProps<{
  /** The text to render (the article's title today). */
  readonly text: string
  /** The search query: a case-insensitive substring; an empty or
   * whitespace query marks nothing. */
  readonly query: string
}>()

const segments = computed(() => splitMark(props.text, props.query))
</script>

<template>
  <span>
    <template v-for="(segment, i) in segments" :key="i">
      <mark v-if="segment.mark">{{ segment.text }}</mark>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>
