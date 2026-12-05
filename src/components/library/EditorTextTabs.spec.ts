// The editor's Preview tab over the real command (T-190, D-15,
// SEC-005): the tab switches, calls `markdown_preview` through the
// IPC facade and hands the answer to MarkdownPreview. Every mount
// drives the user path (clicking the Preview tab, the dialog's
// selection re-render through setProps) and reads the DOM the user
// sees. The backend is the vitest mock (vite.config.ts's
// VITE_IPC_MOCK=1 — the same mocked backend e2e drives): its
// renderer is a deterministic stand-in whose output — paragraphs
// split on blank lines, fences as <pre><code>, raw HTML escaped into
// visible text, the one D-15 warning (the unclosed fence) with the
// opening line's number — is the oracle, hand-derived per case from
// that documented behavior, not a mirror of the component. Since
// T-193 the `text` binding is a MODEL (the dialog owns the live
// draft, the D-262 dialog-wiring follow-up): these mounts drive the
// prop path through setProps, which the model syncs from; the
// emit-side contract is the dialog spec's.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import EditorTextTabs from './EditorTextTabs.vue'
import { ipc } from '../../ipc'
import { i18n } from '../../i18n'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>

const mounted: VueWrapper[] = []
const mountTabs = (text: string): VueWrapper => {
  const wrapper = mount(EditorTextTabs, {
    global: { plugins: [i18n] },
    props: { text, placeholder: 'Instruction text (Markdown)…' },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  // The preview spies must not leak into the next test (the D-272
  // trap rule: a leaked mockImplementation keeps its closure alive
  // and re-enters the next test's refresh chain).
  vi.restoreAllMocks()
})

/** Clicks the Preview tab and lets the command's answer land. */
const openPreview = async (wrapper: VueWrapper): Promise<void> => {
  await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
  await flushPromises()
}

const previewPanel = (wrapper: VueWrapper) => wrapper.findAll('[role="tabpanel"]')[1]
const previewBody = (wrapper: VueWrapper) => previewPanel(wrapper)?.get('.ie-preview')
const warningsList = (wrapper: VueWrapper) => previewPanel(wrapper)?.get('.ie-warnings-list')
const noWarningsHint = (wrapper: VueWrapper) => previewPanel(wrapper)?.get('.ie-warnings .ps-hint')
// The live region is the only visually-hidden <p> in the block — the
// T-577 parity name spans are spans, and the span selector would
// shadow the region with the first li's name span.
const liveRegion = (wrapper: VueWrapper) =>
  previewPanel(wrapper)?.get('.ie-warnings p.visually-hidden')

describe('EditorTextTabs — the Preview panel', () => {
  it('renders nothing before the first open', () => {
    // The panel is the mock-up's hidden second tab; no command has
    // run, so the surface is empty until the user asks for it.
    const wrapper = mountTabs('Hello preview.')
    expect(previewPanel(wrapper)?.attributes('hidden')).toBeDefined()
    expect(previewBody(wrapper)?.text()).toBe('')
    expect(previewBody(wrapper)?.findAll('*')).toHaveLength(0)
    expect(warningsList(wrapper)?.attributes('hidden')).toBeDefined()
    expect(noWarningsHint(wrapper)?.get('.visually-hidden').text()).toBe('No Markdown warnings.')
  })

  it("renders the paragraphs of the tab's text through markdown_preview", async () => {
    // Two paragraphs in, two <p> out — the visible text the user
    // reads, not the raw markdown source.
    const wrapper = mountTabs('Hello preview.\n\nSecond paragraph.')
    await openPreview(wrapper)
    expect(previewPanel(wrapper)?.attributes('hidden')).toBeUndefined()
    expect(previewBody(wrapper)?.findAll('p')).toHaveLength(2)
    expect(previewBody(wrapper)?.text()).toContain('Hello preview.')
    expect(previewBody(wrapper)?.text()).toContain('Second paragraph.')
  })

  it('renders a fenced block as code and shows the unclosed-fence warning with its line', async () => {
    // The mock's documented shape for a fence that never closes:
    // everything after the opening ``` renders as code, and the
    // warning names the OPENING line (line 3 here) — the author's
    // fix point. The warning shows NEXT TO the rendered body: the
    // D-15 posture — information, never a save blocker.
    const wrapper = mountTabs('Before.\n\n```js\nlet x = 1\n')
    await openPreview(wrapper)
    expect(previewBody(wrapper)?.get('pre code').text()).toBe('let x = 1')
    expect(warningsList(wrapper)?.attributes('hidden')).toBeUndefined()
    // The li's text reads through its parity name span (T-577 — the
    // textContent carries the pair twice).
    expect(warningsList(wrapper)?.get('li').get('.visually-hidden').text()).toBe(
      'Unclosed code block starting at line 3',
    )
    expect(noWarningsHint(wrapper)?.attributes('hidden')).toBeDefined()
    expect(liveRegion(wrapper)?.text()).toBe('1 Markdown warning')
  })

  it('shows raw HTML as visible text, not as markup (the SEC-005 escape at the UI)', async () => {
    // The mock escapes every raw-HTML fragment into visible text;
    // the panel must show exactly that — no <b> element comes to
    // life, the angle brackets read as characters.
    const wrapper = mountTabs('<b>not bold</b> stays text')
    await openPreview(wrapper)
    const body = previewBody(wrapper)
    expect(body?.find('b').exists()).toBe(false)
    expect(body?.text()).toContain('<b>not bold</b>')
  })

  it('keeps the mock-up hint and a silent region on clean text', async () => {
    const wrapper = mountTabs('Just a paragraph.')
    await openPreview(wrapper)
    expect(warningsList(wrapper)?.attributes('hidden')).toBeDefined()
    expect(noWarningsHint(wrapper)?.get('.visually-hidden').text()).toBe('No Markdown warnings.')
    expect(liveRegion(wrapper)?.text()).toBe('')
  })

  it("re-renders when the dialog's text changes while Preview is active", async () => {
    // The variant list is reachable while the Preview tab shows:
    // selecting another variant must move the preview to the new
    // text, not leave the previous answer standing.
    const wrapper = mountTabs('First variant body.')
    await openPreview(wrapper)
    expect(previewBody(wrapper)?.text()).toContain('First variant body.')
    await wrapper.setProps({ text: 'Second variant body.' })
    await flushPromises()
    expect(previewBody(wrapper)?.text()).toContain('Second variant body.')
    expect(previewBody(wrapper)?.text()).not.toContain('First variant body.')
  })

  it('re-asks on every open, so a closed-tab edit is not stale', async () => {
    // The text changes while the EDIT tab shows (typing happens
    // there): the next Preview open must not replay the stale
    // answer from the first open.
    const wrapper = mountTabs('Before the edit.')
    await openPreview(wrapper)
    await wrapper.findAll('[role="tab"]')[0]?.trigger('click')
    await wrapper.setProps({ text: 'After the edit.' })
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
    await flushPromises()
    expect(previewBody(wrapper)?.text()).toContain('After the edit.')
  })

  it('keeps only the latest answer when responses land out of order', async () => {
    // The request-token guard (D-265 reading 3): a slower EARLIER
    // request must not overwrite a newer answer that already landed.
    // Deferred promises let the test resolve the newer request
    // first — the in-order mock alone could never observe this.
    const wrapper = mountTabs('First.')
    const resolveRequest: Array<(value: PreviewPayload) => void> = []
    const spy = vi
      .spyOn(ipc.commands, 'markdownPreview')
      .mockImplementation(
        () => new Promise<PreviewPayload>((resolve) => resolveRequest.push(resolve)),
      )
    try {
      await openPreview(wrapper) // the first request, held in flight
      await wrapper.setProps({ text: 'Second.' }) // the second request, held too
      expect(resolveRequest).toHaveLength(2)
      // The NEWER request's answer lands first.
      resolveRequest[1]?.({ html: '<p>second body</p>', warnings: [] })
      await flushPromises()
      expect(previewBody(wrapper)?.text()).toContain('second body')
      // The stale EARLIER answer arrives late: it must not land.
      resolveRequest[0]?.({ html: '<p>first body</p>', warnings: [] })
      await flushPromises()
      expect(previewBody(wrapper)?.text()).not.toContain('first body')
      expect(previewBody(wrapper)?.text()).toContain('second body')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('EditorTextTabs — the previewText seam (T-357, MAIN-034)', () => {
  /** Mounts the tabs with the extend arm's composition handed in. */
  const mountComposed = (text: string, previewText: string): VueWrapper => {
    const wrapper = mount(EditorTextTabs, {
      global: { plugins: [i18n] },
      props: { text, placeholder: '…', previewText },
    })
    mounted.push(wrapper)
    return wrapper
  }

  it('previews the handed composition, not the edited draft', async () => {
    // MAIN-034: in extend mode the Preview tab composes the EFFECTIVE
    // cell output — the dialog computes it (ALG-023 over the base copy
    // and the live supplement) and hands it here; the panel renders
    // THAT text, while the Edit panel keeps the draft itself.
    const wrapper = mountComposed('Supplement only.', 'Base text.\n\nSupplement only.')
    await openPreview(wrapper)
    expect(previewBody(wrapper)?.text()).toContain('Base text.')
    expect(previewBody(wrapper)?.text()).toContain('Supplement only.')
  })

  it('follows the composition live while the tab is open — each source on its own', async () => {
    // The refresh watch reads the previewed text (the composition
    // moves when the draft types — ALG-023's supplement half): the
    // re-handed composition lands without reopening the tab. The two
    // sources are pinned SEPARATELY (round-2 review P3-1): a
    // previewText-only change (the dialog's base copy landing under
    // an open Preview) must refresh even with the draft unchanged —
    // a mutant reverting the watch to the text source reds here.
    const real = ipc.commands.markdownPreview.bind(ipc.commands)
    const previewed: string[] = []
    vi.spyOn(ipc.commands, 'markdownPreview').mockImplementation(async (text, options) => {
      previewed.push(text)
      return real(text, options)
    })
    const wrapper = mountComposed('', 'Base only.')
    await openPreview(wrapper)
    expect(previewed).toEqual(['Base only.'])
    // Composition-only: the draft stays ''.
    await wrapper.setProps({ previewText: 'Base only.\n\nMore.' })
    await flushPromises()
    expect(previewed).toEqual(['Base only.', 'Base only.\n\nMore.'])
    expect(previewBody(wrapper)?.text()).toContain('More.')
    // Draft-only, composition handed: the PREVIEWED text is
    // unchanged (the prop masks the draft) — no refresh fires. A
    // text-source watch mutant would fire here and duplicate the
    // entry (it previews the handed composition, not the draft).
    await wrapper.setProps({ text: 'And more.' })
    await flushPromises()
    expect(previewed).toEqual(['Base only.', 'Base only.\n\nMore.'])
  })

  it('without the seam the preview stays the draft — the instruction mode unchanged', async () => {
    // The prop is the extend arm's own: undefined previews the text
    // model (T-190's contract, byte-identical posture).
    const real = ipc.commands.markdownPreview.bind(ipc.commands)
    const previewed: string[] = []
    vi.spyOn(ipc.commands, 'markdownPreview').mockImplementation(async (text, options) => {
      previewed.push(text)
      return real(text, options)
    })
    const wrapper = mountTabs('The plain draft.')
    await openPreview(wrapper)
    expect(previewed).toEqual(['The plain draft.'])
    expect(previewBody(wrapper)?.text()).toContain('The plain draft.')
  })
})
