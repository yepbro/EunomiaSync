// The Help window's corpus render state and reopen survival (T-214,
// HLP-001/005, D-306 readings 3/6/7).
//
// The corpus is session-immutable app content (the registry's .md
// resources), so the rendered facts cache at MODULE scope keyed by
// the corpus array: the markdown_preview batch runs once per corpus
// per session — a reopen answers from the cache with no IPC, and a
// second ensure while a batch is in flight JOINS it (the idempotence
// the dialog's spec pins through the real mock). The SELECTED
// article survives reopening the same way (reading 6: the dialog
// unmounts on close — the T-149 mount-on-demand — so the module
// singleton is the survival; the demo's own comment: "kept until the
// app reloads").
//
// The render rides `markdown_preview` (§7.10, SEC-005/D-15) through
// the IPC facade (D-003): the bindings contract puts the render in
// the milliseconds range and makes no `Err` reachable — the
// EditorTextTabs posture: a rejection leaves the article unrendered
// and the catch is the documented no-op (reading 7). While a corpus's
// batch is in flight `ready` is false and the window's search gates
// on it — the counter's "N of M match" claim never renders over an
// incomplete corpus (the D-302 claims posture); the at-rest "All N
// articles" is registry-true and never gates.

import { computed, ref, shallowRef, type Ref } from 'vue'
import { ipc } from '../../ipc'
import { helpArticles, type HelpArticleSource } from './articles'
import { htmlPlain } from './highlight'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>

/** One article's rendered facts: the sanitized HTML (SEC-005), its
 * plain text (the HLP-001 search corpus — the demo's textContent
 * twin), and the D-15 warnings carried honestly (the help pane
 * suppresses the block — D-306 reading 4). */
export type HelpRender = {
  readonly html: string
  readonly plain: string
  readonly warnings: PreviewPayload['warnings']
}

type CorpusState = {
  readonly renders: Ref<ReadonlyMap<number, HelpRender>>
  batch: Promise<void> | null
}

// Per-corpus render state (see the module notes). WeakMap: a
// injected test corpus is garbage-collected with its test file; the
// production registry's array is a module constant, so its entry
// lives for the session.
const states = new WeakMap<readonly HelpArticleSource[], CorpusState>()

/** The selected article's index (module scope — the reopen survival). */
const selected = ref(0)

function corpusState(articles: readonly HelpArticleSource[]): CorpusState {
  const existing = states.get(articles)
  if (existing !== undefined) return existing
  const state: CorpusState = { renders: shallowRef(new Map()), batch: null }
  states.set(articles, state)
  return state
}

/** The window's shared corpus state and controls (see the module
 * notes). `articles` defaults to the production registry. */
export type HelpWindow = {
  readonly articles: readonly HelpArticleSource[]
  /** The landed renders so far, keyed by the article's index. */
  readonly renders: Ref<ReadonlyMap<number, HelpRender>>
  /** Every article of this corpus has landed (the search gate). */
  readonly ready: Ref<boolean>
  /** The selected article's index (the reopen survival, reading 6). */
  readonly selected: Ref<number>
  /** Starts the corpus's render batch once per session: a warm cache
   * returns at once, a second call while a batch is in flight joins
   * it (the idempotence the spec pins). */
  readonly ensureRendered: () => void
}

export function useHelpWindow(
  options: { readonly articles?: readonly HelpArticleSource[] } = {},
): HelpWindow {
  const articles = options.articles ?? helpArticles
  const state = corpusState(articles)
  const ready = computed(() => state.renders.value.size === articles.length)

  function ensureRendered(): void {
    if (state.batch !== null) return
    const todo = articles
      .map((article, index) => ({ article, index }))
      .filter(({ index }) => !state.renders.value.has(index))
    if (todo.length === 0) return
    state.batch = Promise.all(
      todo.map(async ({ article, index }) => {
        try {
          const answer = await ipc.commands.markdownPreview(article.markdown, null)
          const next = new Map(state.renders.value)
          next.set(index, {
            html: answer.html,
            plain: htmlPlain(answer.html),
            warnings: answer.warnings,
          })
          state.renders.value = next
        } catch {
          // The command is fallible per contract on the §6.9 length
          // cap only (T-627/D-558: text over 262,144 code points is
          // the typed `E_VALIDATION` refusal), and the help corpus is
          // bundled app text — kilobytes, far under the cap — so this
          // arm stays a transport-class record: the article stays
          // unrendered, the pane claims nothing about its content,
          // and the gate stays honest about what landed (reading 7).
        }
      }),
    )
      .then(() => {
        // The batch's terminal state is the cache itself.
      })
      .finally(() => {
        state.batch = null
      })
  }

  return { articles, renders: state.renders, ready, selected, ensureRendered }
}
