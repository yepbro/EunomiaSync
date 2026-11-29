// The highlight view's component pins (T-215, the 2026-11-26 review's
// L1 ruling, D-320 reading 1): HelpDialog's list-title markup now
// renders through this ONE component, so the component test pins what
// the dialog's inline loop used to pin implicitly — the segments come
// from splitMark (its own suite is highlight.spec.ts) and the VIEW
// renders them faithfully: plain text when nothing matches, every
// match marked with its original casing, markup-looking text never
// born as elements (interpolation escapes), and the marks follow a
// query change (the view is prop-driven, no snapshot of its own).
// The caller's class lands on the single root — the inheritance the
// dialog's .help-item-label ellipsis rules ride.
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import HighlightText from './HighlightText.vue'

const render = (text: string, query: string) => mount(HighlightText, { props: { text, query } })

describe('HighlightText — the plain arms (nothing to mark)', () => {
  it('an empty query renders the text plain — no mark', () => {
    const wrapper = render('Quick Start', '')
    expect(wrapper.find('mark').exists()).toBe(false)
    expect(wrapper.text()).toBe('Quick Start')
  })

  it('a whitespace-only query marks nothing (the trim rule through the view)', () => {
    // The falsifiable shape: a SINGLE space over text that contains
    // spaces — with the trim dropped the query would mark the space
    // between the words (the M3 rerun's oracle). A wide-only query
    // ('   ') cannot match anything either way and pins nothing.
    const wrapper = render('Quick Start', ' ')
    expect(wrapper.find('mark').exists()).toBe(false)
    expect(wrapper.text()).toBe('Quick Start')
  })

  it('text without the query renders byte-identical', () => {
    const wrapper = render('Backups', 'vault')
    expect(wrapper.find('mark').exists()).toBe(false)
    // The markup itself, not only the text content (round-1 P3-1): a
    // wrapper element or any stray node would redden this.
    expect(wrapper.element.innerHTML).toBe('Backups')
  })

  it('markup-looking text is text — no element is born from it', () => {
    // The segments render through interpolation: the corpus's own
    // markup-significant characters stay visible text (the house
    // raw-HTML arm; the dialog's titles are content, never markup).
    const wrapper = render('<b>bold</b> tail', 'bold')
    expect(wrapper.find('b').exists()).toBe(false)
    expect(wrapper.text()).toBe('<b>bold</b> tail')
    expect(wrapper.get('mark').text()).toBe('bold')
  })
})

describe('HighlightText — the marked arms (the matches render)', () => {
  it('marks the case-insensitive match keeping its original casing', () => {
    const wrapper = render('Quick Start', 'start')
    const marks = wrapper.findAll('mark')
    expect(marks.map((mark) => mark.text())).toEqual(['Start'])
    expect(wrapper.text()).toBe('Quick Start')
  })

  it('marks every occurrence', () => {
    const wrapper = render('sync then sync', 'sync')
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['sync', 'sync'])
    expect(wrapper.text()).toBe('sync then sync')
  })

  it('a whole-text match wraps with no plain residue', () => {
    const wrapper = render('Backups', 'backups')
    const marks = wrapper.findAll('mark')
    expect(marks).toHaveLength(1)
    expect(marks[0]!.text()).toBe('Backups')
    expect(wrapper.text()).toBe('Backups')
  })

  it('overlapping candidates split non-overlapping, leftmost first', () => {
    // 'aa' in 'aaa': the leftmost pair marks, the trailing 'a' stays
    // plain — splitMark's scan never reuses a matched character.
    const wrapper = render('aaa', 'aa')
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['aa'])
    expect(wrapper.text()).toBe('aaa')
  })
})

describe('HighlightText — the composition contract', () => {
  it('the marks follow a prop change (the view is prop-driven, both props)', async () => {
    const wrapper = render('Alpha and bravo', 'alpha')
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['Alpha'])
    await wrapper.setProps({ query: 'bravo' })
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['bravo'])
    // The other prop is held to the same contract (round-1 P3-2): a
    // view that snapshot `text` at setup would keep the stale marks.
    await wrapper.setProps({ text: 'Delta echo' })
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual([])
    expect(wrapper.text()).toBe('Delta echo')
    await wrapper.setProps({ query: 'echo' })
    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['echo'])
    await wrapper.setProps({ query: '' })
    expect(wrapper.find('mark').exists()).toBe(false)
  })

  it("the caller's class lands on the single root (the dialog's ellipsis rules ride it)", () => {
    const wrapper = mount(HighlightText, {
      props: { text: 'Alpha guide', query: 'alpha' },
      attrs: { class: 'help-item-label' },
    })
    expect(wrapper.classes()).toContain('help-item-label')
    expect(wrapper.element.tagName).toBe('SPAN')
  })
})
