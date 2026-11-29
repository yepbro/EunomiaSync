<script setup lang="ts">
// DEV showcase (T-367 skeleton; T-214 re-point): the REAL Help window
// (HLP-001…005) over the production app-resources corpus rendered
// through the mock's markdown_preview — no seed articles, no payload
// (the window fetches its own facts, the D-302 posture; the typed
// seed corpus left with T-214, D-306 reading 2). The gallery
// registers one wrapper per state: '' is the at-rest window; the
// query wrapper types into the window's REAL search input once the
// corpus's render batch lands (the same path a user's keystrokes
// take), showing the <mark> highlights, the match counter and (at
// zero matches, with a no-match query) the empty state with the open
// article staying.
import { nextTick, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import HelpDialog from '../../components/help/HelpDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { HelpResult } from '../../components/help/HelpDialog.vue'

const props = defineProps<{
  /** The search query the wrapper types in ('' stays at rest). */
  readonly query: string
}>()

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<void, HelpResult>()
dialog.show(undefined)

const host = useTemplateRef<HTMLElement>('showcase-host')

onMounted(async () => {
  if (props.query === '') return
  // Wait out the corpus's render batch: the input rests while the
  // batch is in flight (the window's readiness gate), so the typing
  // waits for the gate to lift with it — a bounded drain of ticks,
  // the batch resolves in microseconds over the mock.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await nextTick()
    const input = host.value?.querySelector<HTMLInputElement>('input[type="search"]')
    if (input !== null && input !== undefined && !input.disabled) {
      input.value = props.query
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
  }
})

const titleKey = props.query === '' ? 'dev.showcase.help' : 'dev.showcase.helpQuery'
const hintKey = props.query === '' ? 'dev.showcase.helpHint' : 'dev.showcase.helpQueryHint'
</script>

<template>
  <section ref="showcase-host" class="showcase">
    <h2 class="showcase-title">{{ t(titleKey) }}</h2>
    <p class="showcase-hint">{{ t(hintKey) }}</p>
    <HelpDialog v-if="dialog.open" :dialog="dialog" />
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). */
.showcase {
  margin: 16px;
}

.showcase-title {
  font-size: 14px;
  margin: 0 0 8px;
}

.showcase-hint {
  color: var(--ink-muted);
  font-size: 11px;
  margin: 0 0 12px;
}
</style>
