<script lang="ts">
// The dialog's contract types (T-149): the window is self-contained
// (the void payload — the articles are the app-resources registry,
// D-306 reading 2) and closes with the canonical 'close'.
export type HelpResult = 'close'
</script>

<script setup lang="ts">
// The Help window (T-214, HLP-001…005; the T-367 skeleton's layout):
// the mock-up's #help-dialog (docs/prototype/index.html 3792–3830)
// on the T-149 dialog contract — BaseModal (size xl) driven by the
// owner's Dialog object. Two panes in the instruction-editor idiom:
// the article list and the search on the left, the selected article
// on the right — the body rendered through `markdown_preview`'s
// sanitized output (SEC-005/D-15) via MarkdownPreview, the ONE
// v-html owner (D-306 reading 4; the warnings block is suppressed —
// shipped content, not a draft).
//
// The search is LIVE (the skeleton's input was inert): the query is
// this mount's local state starting '' — HLP-001's "the search
// resets when the window opens" falls out of the mount (reading 6) —
// and every keystroke re-filters: articles matching on the title or
// the rendered body text (the demo's HLP-001 corpus rule, reading 3)
// stay listed with the title matches <mark>-wrapped, the "N of M
// articles match" counter updates under the persistent
// aria-live="polite" region (HLP-003), and at zero matches the list
// shows the empty state while the open article stays (HLP-001,
// UI-012). The selected article is the composable's module-scope
// ref — it survives reopening (HLP-001); when the selection falls
// out of the match set, the first match shows (the demo's fallback).
// The search input rests while the corpus's render batch is in
// flight (reading 7: no match claims over an incomplete corpus).
import { computed, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import MarkdownPreview from '../ui/MarkdownPreview.vue'
import { useHelpWindow } from './useHelpWindow'
import { containsQuery, markHtml, splitMark } from './highlight'
import type { HelpArticleSource } from './articles'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, HelpResult>
  /** The corpus override (tests inject a fixture; production
   * renders the app-resources registry — D-306 reading 8). */
  readonly articles?: readonly HelpArticleSource[]
}>()

const { t } = useI18n()

const titleId = useId()
const listLabelId = useId()
const searchInputId = useId()
const searchHintId = useId()

// The corpus state (module scope: the render cache and the selected
// article's survival) and this mount's fresh search query.
const { articles, renders, ready, selected, ensureRendered } = useHelpWindow({
  articles: props.articles,
})
const query = ref('')

onMounted(() => {
  ensureRendered()
})

/** The articles matching the query on the title or the rendered
 * body text (HLP-001; the corpus is the render's plain text — the
 * demo's textContent twin). An unrendered article matches on its
 * title only — its body has landed no corpus yet (reading 7). */
const matches = computed(() =>
  articles
    .map((article, index) => ({ article, index }))
    .filter(
      ({ article, index }) =>
        containsQuery(article.title, query.value) ||
        containsQuery(renders.value.get(index)?.plain ?? '', query.value),
    ),
)

/** The matching indexes (the demo keeps non-matching items in the
 * DOM and hides them). */
const matchIndexes = computed(() => new Set(matches.value.map((entry) => entry.index)))

/** The article actually shown: when the selection falls out of the
 * match set, the first match shows (the demo's fallback rule); with
 * zero matches the open article stays (HLP-001). An out-of-range
 * selection (a smaller injected corpus after a reopen) clamps to
 * the first article. */
const shownIndex = computed(() => {
  const wanted = selected.value
  const safe = wanted >= 0 && wanted < articles.length ? wanted : 0
  if (matchIndexes.value.has(safe) || matchIndexes.value.size === 0) return safe
  return matches.value[0]?.index ?? safe
})

const shown = computed(() => articles[shownIndex.value])

const hasQuery = computed(() => query.value.trim() !== '')

/** The counter's wording (HLP-003): "All N articles" at rest, "N of
 * M articles match" under a query (the demo's helpSearchHint
 * facts); the region is the screen-reader announcement (the <p>'s
 * aria-live below). */
const counter = computed(() =>
  hasQuery.value
    ? t('help.counterMatch', { n: matches.value.length, m: articles.length })
    : t('help.counterAll', { n: articles.length }),
)

/** The shown article's rendered facts; absent until its render lands
 * (the pane then shows the title and an empty body — the window
 * claims nothing about the content yet, reading 7). */
const shownRender = computed(() => renders.value.get(shownIndex.value))

/** The body html the pane renders: the sanitized product with the
 * query's matches <mark>-wrapped (the demo's TreeWalker twin); at
 * rest the html passes through unchanged. */
const bodyHtml = computed(() =>
  shownRender.value === undefined ? '' : markHtml(shownRender.value.html, query.value),
)

// The demo resets the body's scroll on every article switch.
const articleHost = useTemplateRef<HTMLElement>('article-host')
watch(shownIndex, () => {
  const scroller = articleHost.value?.querySelector('.ie-preview')
  if (scroller !== null && scroller !== undefined) scroller.scrollTop = 0
})

// The fallback MOVES the selection (the demo mutates its helpSelected
// the same way): when the current selection leaves the match set and
// matches exist, the module ref re-points at the first match — so
// clearing the query keeps the fallback article (the round-1 P2
// parity pin), and the persistence stays the module ref's (reading
// 6). Zero matches move nothing: the open article stays (HLP-001).
watch(matchIndexes, (indexes) => {
  if (!indexes.has(selected.value) && indexes.size > 0) {
    selected.value = matches.value[0]?.index ?? selected.value
  }
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<HelpResult>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" size="xl" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('help.title') }}</h2>

      <div class="help-body">
        <!-- Left pane: article list + search -->
        <aside class="help-nav" :aria-label="t('help.navLabel')">
          <span :id="listLabelId" class="field-label">{{ t('help.listLabel') }}</span>
          <div class="help-list" :aria-labelledby="listLabelId" :hidden="matches.length === 0">
            <button
              v-for="(article, index) in articles"
              :key="article.title"
              type="button"
              class="help-item"
              :hidden="!matchIndexes.has(index)"
              :aria-pressed="index === shownIndex"
              @click="selected = index"
            >
              <span class="help-item-label">
                <template v-for="(segment, i) in splitMark(article.title, query)" :key="i">
                  <mark v-if="segment.mark">{{ segment.text }}</mark>
                  <template v-else>{{ segment.text }}</template>
                </template>
              </span>
            </button>
          </div>
          <p class="hist-empty" :hidden="matches.length !== 0">{{ t('help.empty') }}</p>
          <div class="help-search">
            <label class="field-label" :for="searchInputId">{{ t('help.searchLabel') }}</label>
            <!-- The gate rests the input while the corpus's render
                 batch is in flight (reading 7): the counter below
                 never claims matches over an incomplete corpus. The
                 Enter key is held off the form's native submission —
                 the search input is the one text input inside the
                 method="dialog" form, and an unprevented Enter would
                 implicitly submit it and close the window over the
                 user's query (the ConfirmDialog idiom; round-1
                 P2-1). -->
            <input
              :id="searchInputId"
              v-model="query"
              type="search"
              :placeholder="t('help.searchPlaceholder')"
              autocomplete="off"
              :disabled="!ready"
              :aria-describedby="searchHintId"
              @keydown.enter.prevent
            />
            <p :id="searchHintId" class="help-hint" aria-live="polite">{{ counter }}</p>
          </div>
        </aside>

        <!-- Right pane: the selected article, title + rendered body.
             The body is markdown_preview's sanitized output via the
             ONE v-html owner; the D-15 warnings block is suppressed
             (shipped content — D-306 reading 4). -->
        <div class="help-article-pane">
          <h3>{{ shown.title }}</h3>
          <div ref="article-host" class="help-article-host">
            <MarkdownPreview
              :html="bodyHtml"
              :warnings="shownRender?.warnings ?? []"
              :show-warnings="false"
            />
          </div>
        </div>
      </div>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('help.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
