// The markdown-warnings list's parity pins (T-577 the warning li
// texts and the clean-text hint — the D-506 residual; T-579 the
// field label — the D-509 residual): each names itself through the
// visually-hidden span (the WebKitGTK bridge exposes bare block text
// as empty nodes — D-485 fact 3), and every visible twin is
// aria-hidden so a healthy engine reads each once. The count
// live region is the D-259 house split, untouched here — its
// behavior stays pinned by MarkdownPreview.spec.ts.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import MarkdownWarnings from './MarkdownWarnings.vue'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const mountWarnings = (
  warnings: Array<{ kind: 'unclosed_code_fence'; line: number }>,
): VueWrapper => {
  const wrapper = mount(MarkdownWarnings, {
    global: { plugins: [i18n] },
    props: { warnings },
  })
  mounted.push(wrapper)
  return wrapper
}

describe('MarkdownWarnings parity pairs (D-506, T-577)', () => {
  it('a warning li names itself through the pair', () => {
    const wrapper = mountWarnings([{ kind: 'unclosed_code_fence', line: 3 }])
    const item = wrapper.get('.ie-warnings-list').get('li')
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the block while the text reads still pass
    // (the D-506 review r1 P3-1 lesson).
    expect(item.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(item.get('.visually-hidden').text()).toBe('Unclosed code block starting at line 3')
    // The visible twin is aria-hidden with the same string —
    // un-hiding it reds here. The twin must stay VISIBLY rendered
    // too: hiding it (the hidden attribute, an inline display:none,
    // a hidden ancestor) leaves the pair's visible half blank while
    // the text read still passes — the twin-exposure guard (D-511
    // review r1 P3-2). Every parity-pair twin assertion in this file
    // carries the isVisible check beside it. The hide-by-class arm
    // rides beside it too (T-586): the twin's class list carries
    // neither visually-hidden nor hidden — visually-hidden hides
    // through CSS the unit environment never loads (the D-522
    // boundary), and hidden is pinned as the sibling DOM hide name.
    expect(item.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(item.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(item.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(item.get('span[aria-hidden="true"]').text()).toBe(
      'Unclosed code block starting at line 3',
    )
  })

  it('every li carries its own pair, in source order', () => {
    const wrapper = mountWarnings([
      { kind: 'unclosed_code_fence', line: 2 },
      { kind: 'unclosed_code_fence', line: 9 },
    ])
    const items = wrapper.get('.ie-warnings-list').findAll('li')
    expect(items).toHaveLength(2)
    expect(items[0]!.get('.visually-hidden').text()).toBe('Unclosed code block starting at line 2')
    expect(items[1]!.get('.visually-hidden').text()).toBe('Unclosed code block starting at line 9')
    expect(items[0]!.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(items[0]!.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(items[0]!.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(items[0]!.get('span[aria-hidden="true"]').text()).toBe(
      'Unclosed code block starting at line 2',
    )
    expect(items[1]!.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(items[1]!.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(items[1]!.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(items[1]!.get('span[aria-hidden="true"]').text()).toBe(
      'Unclosed code block starting at line 9',
    )
  })

  it('the clean-text hint names itself through the pair', () => {
    const wrapper = mountWarnings([])
    const hint = wrapper.get('.ps-hint')
    expect(hint.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(hint.get('.visually-hidden').text()).toBe('No Markdown warnings.')
    expect(hint.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(hint.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(hint.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(hint.get('span[aria-hidden="true"]').text()).toBe('No Markdown warnings.')
  })
})

describe('the field-label parity pair (D-509, T-579)', () => {
  it('the field label names itself through the pair', () => {
    const wrapper = mountWarnings([{ kind: 'unclosed_code_fence', line: 3 }])
    const label = wrapper.get('.field-label')
    // The container must not carry its own hide — a hidden label
    // would silence the pair while both span reads still pass
    // (review r1 P3-1).
    expect(label.attributes('aria-hidden')).toBeUndefined()
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the label while the text reads still pass.
    expect(label.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(label.get('.visually-hidden').text()).toBe('Warnings (do not block saving)')
    // The visible twin is aria-hidden with the same string —
    // un-hiding it reds here.
    expect(label.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(label.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(label.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(label.get('span[aria-hidden="true"]').text()).toBe('Warnings (do not block saving)')
  })
})
