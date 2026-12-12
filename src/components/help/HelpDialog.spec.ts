// The Help window's behavior pins (T-214, HLP-001…005, D-306): the
// acceptance's facts — opening an article renders its text (the AC
// literal) through the REAL mock markdown_preview arm, the counter
// updates as the search types with its aria-live announcement, the
// highlights land in the list and the body, the empty state keeps
// the open article, the fallback picks the first match, the search
// resets on reopen while the selection survives, the render batch is
// idempotent per corpus, the readiness gate rests the search, and
// the D-15 warnings block stays out of the reader-facing window —
// plus the toolbar's UI-001 emit.
//
// The world: the REAL mock backend renders the markdown; the CORPUS
// is a per-test fixture injected through the dialog's `articles`
// prop (D-306 reading 8 — behavior pins stay content-independent
// against the content cards' evolving .md files). The mock's
// markdownPreview is spied with the original captured BEFORE the spy
// (the D-272 discipline); only the held-promise test replaces the
// implementation, and afterEach restores every spy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import HelpDialog from './HelpDialog.vue'
import type { HelpResult } from './HelpDialog.vue'
import AppToolbar from '../shell/AppToolbar.vue'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { useHelpWindow } from './useHelpWindow'
import type { HelpArticleSource } from './articles'

/** A fresh corpus per test: the array identity keys the module
 * render cache, so each test gets its own batch from cold. */
function makeCorpus(): readonly HelpArticleSource[] {
  return [
    {
      title: 'Alpha guide',
      markdown: 'Alpha is the first article.\n\nMore alpha words here.\n',
    },
    { title: 'Bravo basics', markdown: 'Bravo covers the sync basics.\n' },
    {
      title: 'Charlie chunks',
      markdown: 'Charlie keeps a <quoted & marked> line.\n',
    },
  ]
}

/** A corpus whose first article carries an unclosed code fence — the
 * one warning kind the mock (and today the backend) detects. */
function makeFencedCorpus(): readonly HelpArticleSource[] {
  return [
    { title: 'Fenced article', markdown: 'Before the fence.\n\n```\nunterminated code\n' },
    { title: 'Plain article', markdown: 'A plain body.\n' },
  ]
}

const mounted: VueWrapper[] = []

/** Mounts the window attached (the native-dialog rule) over a fresh
 * corpus. */
function mountHelp(corpus: readonly HelpArticleSource[]): {
  wrapper: VueWrapper
  dialog: Dialog<void, HelpResult>
} {
  const dialog = useDialog<void, HelpResult>()
  dialog.show(undefined)
  const wrapper = mount(HelpDialog, {
    props: { dialog, articles: corpus },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled batch IS the cache's install. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the window did not settle within the drain bound')
}

/** The settled window over a corpus: every article's render landed. */
async function mountSettled(corpus: readonly HelpArticleSource[]): Promise<VueWrapper> {
  const { wrapper } = mountHelp(corpus)
  await settleUntil(() => wrapper.find('input[type="search"]').attributes('disabled') === undefined)
  return wrapper
}

/** The window's search input (the live query's writer). */
const searchInputOf = (wrapper: VueWrapper) => wrapper.get('input[type="search"]')

/** The left pane's visible article buttons, in list order. */
const visibleItems = (wrapper: VueWrapper): string[] =>
  wrapper
    .findAll('.help-item')
    .filter((item) => item.attributes('hidden') === undefined)
    .map((item) => item.find('.help-item-label').text())

beforeEach(() => {
  // The module-scope selection (the reopen survival) is shared
  // across tests — each starts at the demo's default.
  useHelpWindow().selected.value = 0
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('HelpDialog — opening an article (the AC literal)', () => {
  it('opens on the first article with its rendered text in the pane', async () => {
    const corpus = makeCorpus()
    const wrapper = await mountSettled(corpus)
    // The demo's default: the first article selected, its title the
    // pane's h3, its mock-rendered words in the body.
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Alpha guide')
    const body = wrapper.get('.help-article-host .ie-preview')
    expect(body.findAll('p').length).toBe(2)
    expect(body.findAll('p')[0]!.text()).toBe('Alpha is the first article.')
    expect(body.findAll('p')[1]!.text()).toBe('More alpha words here.')
    const pressed = wrapper.findAll('.help-item').map((item) => item.attributes('aria-pressed'))
    expect(pressed).toEqual(['true', 'false', 'false'])
    expect(wrapper.get('.help-hint').text()).toBe('All 3 articles')
  })

  it('clicking another article renders ITS text through the real mock arm', async () => {
    const corpus = makeCorpus()
    const previewSpy = vi.spyOn(ipc.commands, 'markdownPreview')
    const wrapper = await mountSettled(corpus)
    const items = wrapper.findAll('.help-item')
    await items[2]!.trigger('click')
    await flushPromises()
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Charlie chunks')
    expect(wrapper.get('.help-article-host .ie-preview').text()).toContain(
      'Charlie keeps a <quoted & marked> line.',
    )
    expect(wrapper.findAll('.help-item').map((item) => item.attributes('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
    ])
    // The render path is the card's command: every article's
    // markdown went through markdown_preview, the clicked one's
    // answer landed (the D-272 spy kept the original answering).
    const sent = previewSpy.mock.calls.map(([text]) => text)
    expect(sent).toEqual(corpus.map((article) => article.markdown))
  })

  it('before the render batch settles the pane claims nothing about the body', async () => {
    const wrapper = mountHelp(makeCorpus()).wrapper
    // The list (registry titles) renders at once; the body waits.
    expect(wrapper.findAll('.help-item').length).toBe(3)
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Alpha guide')
    expect(wrapper.get('.help-article-host .ie-preview').text()).toBe('')
    await settleUntil(
      () => wrapper.find('input[type="search"]').attributes('disabled') === undefined,
    )
  })
})

describe('HelpDialog — the search (HLP-001/003)', () => {
  it('the counter updates as the search types, announced by the live region', async () => {
    const wrapper = await mountSettled(makeCorpus())
    const hint = wrapper.get('.help-hint')
    // The persistent announcement: the region is in the tree at
    // rest and under a query (HLP-003's live-announced counter).
    expect(hint.attributes('aria-live')).toBe('polite')
    expect(hint.text()).toBe('All 3 articles')
    await searchInputOf(wrapper).setValue('alpha')
    expect(hint.text()).toBe('1 of 3 articles match')
    await searchInputOf(wrapper).setValue('the')
    // 'the' is in Alpha's and Bravo's bodies, not Charlie's — the
    // counter tracks the match count live.
    expect(hint.text()).toBe('2 of 3 articles match')
    await searchInputOf(wrapper).setValue('')
    expect(hint.text()).toBe('All 3 articles')
  })

  it('the corpus matches on the DECODED rendered text, not the html', async () => {
    const wrapper = await mountSettled(makeCorpus())
    // Charlie's body renders '<quoted & marked>' escaped; the
    // corpus is what the reader sees — '&' matches Charlie only.
    await searchInputOf(wrapper).setValue('&')
    expect(wrapper.get('.help-hint').text()).toBe('1 of 3 articles match')
    expect(visibleItems(wrapper)).toEqual(['Charlie chunks'])
  })

  it('matching titles stay listed with <mark>, non-matching hide', async () => {
    const wrapper = await mountSettled(makeCorpus())
    await searchInputOf(wrapper).setValue('alpha')
    expect(visibleItems(wrapper)).toEqual(['Alpha guide'])
    const label = wrapper.get('.help-item .help-item-label')
    expect(label.find('mark').text()).toBe('Alpha')
    expect(label.text()).toBe('Alpha guide')
    // The non-matching articles stay in the DOM, hidden (the demo's
    // mechanism — the filter hides, it does not unmount).
    expect(wrapper.findAll('.help-item').length).toBe(3)
    expect(wrapper.findAll('.help-item')[1]!.attributes('hidden')).toBeDefined()
  })

  it('the body text highlights the matches through the rendered html', async () => {
    const corpus = makeCorpus()
    const wrapper = await mountSettled(corpus)
    await searchInputOf(wrapper).setValue('alpha')
    const body = wrapper.get('.help-article-host .ie-preview')
    expect(body.findAll('mark').map((mark) => mark.text())).toEqual(['Alpha', 'alpha'])
  })

  it('zero matches show the empty state and the open article stays', async () => {
    const wrapper = await mountSettled(makeCorpus())
    await searchInputOf(wrapper).setValue('vault')
    expect(wrapper.get('.help-hint').text()).toBe('0 of 3 articles match')
    expect(wrapper.get('.help-list').attributes('hidden')).toBeDefined()
    expect(wrapper.get('.hist-empty').text()).toBe('No articles match the current search.')
    expect(wrapper.get('.hist-empty').attributes('hidden')).toBeUndefined()
    // HLP-001: the open article stays.
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Alpha guide')
    expect(wrapper.get('.help-article-host .ie-preview').text()).toContain('Alpha is')
  })

  it('a selection filtered out falls back to the first match, and the fallback moves the selection (demo parity)', async () => {
    const wrapper = await mountSettled(makeCorpus())
    await wrapper.findAll('.help-item')[2]!.trigger('click')
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Charlie chunks')
    await searchInputOf(wrapper).setValue('alpha')
    // The demo's fallback: the selection left the match set, the
    // first match shows.
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Alpha guide')
    // The demo repoints its selection variable too: clearing the
    // query keeps the fallback article, not the pre-search one
    // (round-1 P2 parity pin).
    await searchInputOf(wrapper).setValue('')
    expect(wrapper.get('.help-article-pane h3').text()).toBe('Alpha guide')
    expect(wrapper.findAll('.help-item').map((item) => item.attributes('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
    ])
  })

  it('Enter in the search neither submits the dialog form nor loses the query', async () => {
    const wrapper = await mountSettled(makeCorpus())
    const input = searchInputOf(wrapper)
    await input.setValue('alpha')
    // A real keydown (the native implicit submission needs one).
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    input.element.dispatchEvent(event)
    await flushPromises()
    // The input holds the Enter off the form's submission (the
    // browser's implicit submit is the prevented default) — the
    // window stays open over the query.
    expect(event.defaultPrevented).toBe(true)
    const dialog = wrapper.get('dialog.modal').element as HTMLDialogElement
    expect(dialog.open).toBe(true)
    expect((input.element as HTMLInputElement).value).toBe('alpha')
    expect(wrapper.find('.help-article-pane').exists()).toBe(true)
  })

  it('the search rests while the render batch is in flight (no match claims over an incomplete corpus)', async () => {
    // The D-272 discipline: the original captured before the spy;
    // this test alone replaces the implementation with a held
    // promise and afterEach restores it.
    const held: Array<(value: { html: string; warnings: [] }) => void> = []
    const previewSpy = vi.spyOn(ipc.commands, 'markdownPreview')
    previewSpy.mockImplementation(
      () =>
        new Promise((resolve) => {
          held.push(resolve)
        }),
    )
    const wrapper = mountHelp(makeCorpus()).wrapper
    await flushPromises()
    const input = searchInputOf(wrapper)
    expect(input.attributes('disabled')).toBeDefined()
    // The at-rest counter (registry-true) shows; no match claim.
    expect(wrapper.get('.help-hint').text()).toBe('All 3 articles')
    // The batch lands: the gate lifts, the corpus answers.
    for (const resolve of held) resolve({ html: '<p>text</p>', warnings: [] })
    await settleUntil(() => input.attributes('disabled') === undefined)
    await searchInputOf(wrapper).setValue('text')
    expect(wrapper.get('.help-hint').text()).toBe('3 of 3 articles match')
  })
})

describe('HelpDialog — reopening (HLP-001)', () => {
  it('the search resets and the selection survives', async () => {
    const corpus = makeCorpus()
    const previewSpy = vi.spyOn(ipc.commands, 'markdownPreview')
    const first = await mountSettled(corpus)
    await first.findAll('.help-item')[1]!.trigger('click')
    await searchInputOf(first).setValue('bravo')
    expect(first.get('.help-hint').text()).toBe('1 of 3 articles match')
    first.unmount()

    // Reopen over the SAME corpus: the query is fresh (the per-mount
    // ref), the selection persisted (the module ref), the render
    // cache answers with no new IPC.
    const dialog = useDialog<void, HelpResult>()
    dialog.show(undefined)
    const second = mount(HelpDialog, {
      props: { dialog, articles: corpus },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    mounted.push(second)
    const input = searchInputOf(second)
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(second.get('.help-hint').text()).toBe('All 3 articles')
    // The warm cache lifts the gate without a second batch.
    await settleUntil(() => input.attributes('disabled') === undefined)
    expect(second.get('.help-article-pane h3').text()).toBe('Bravo basics')
    expect(second.findAll('.help-item').map((item) => item.attributes('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ])
    // One batch total: the calls the first mount made are all there
    // were (the idempotence pin — the reopen answered from cache).
    expect(previewSpy.mock.calls.length).toBe(3)
  })
})

describe('HelpDialog — the D-15 warnings stay out of the window', () => {
  it('an unclosed fence renders the body without the warnings block', async () => {
    const corpus = makeFencedCorpus()
    // The honest fixture check: the mock DOES detect the warning —
    // the suppression (not a clean corpus) is what hides the block.
    const probe = await ipc.commands.markdownPreview(corpus[0]!.markdown, null)
    expect(probe.warnings.length).toBeGreaterThan(0)
    const wrapper = await mountSettled(corpus)
    expect(wrapper.find('.ie-warnings').exists()).toBe(false)
    // The article itself renders (the fence renders as a code block).
    expect(wrapper.get('.help-article-host .ie-preview').text()).toContain('unterminated code')
  })
})

describe('HelpDialog — the close contract (the T-149 result union)', () => {
  it("the window's Close closes the window with the canonical 'close'", async () => {
    const { wrapper, dialog } = mountHelp(makeCorpus())
    const close = wrapper.find('button[value="close"]').element
    if (!(close instanceof HTMLButtonElement)) throw new Error('no Close button')
    close.click()
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })
})

describe('the toolbar Help entry (UI-001, T-214)', () => {
  it('the "?" button emits open-help', async () => {
    // The toolbar injects the matrix's UI-state owner (T-180/D-316) —
    // the mount carries a fresh owner in the mount options (VTU hands
    // symbol keys to app.provide); this describe pins the Help emit,
    // not the filter.
    const wrapper = mount(AppToolbar, {
      props: { projects: [], hiddenCount: 0, selectedCount: 0 },
      global: { plugins: [i18n], provide: { [matrixUiKey]: useMatrixUi() } },
    })
    mounted.push(wrapper)
    const help = wrapper
      .findAll('header.toolbar button')
      .find((button) => button.attributes('aria-label') === 'Help (?)')
    expect(help, 'the toolbar Help button must exist').toBeDefined()
    await help!.trigger('click')
    expect(wrapper.emitted('open-help')).toHaveLength(1)
  })
})
