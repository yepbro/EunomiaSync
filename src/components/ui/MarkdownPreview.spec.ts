// The Markdown preview's render surface (T-190, D-15, SEC-005): the
// behaviors the card's "done" and the owner's v-html ruling name —
// the sanitized HTML lands in the DOM verbatim (the frontend never
// sanitizes; the fixtures here stand in for the backend's already
// sanitized output), the warnings render alongside it, and the
// v-html confinement holds: exactly ONE .vue file in src/ carries
// the attribute, and it is this component (the project-palette.spec.ts
// source-scan pattern — the shipped sources ARE the artifact the
// ruling governs).
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import MarkdownPreview from './MarkdownPreview.vue'
import { i18n } from '../../i18n'

// Through helpers with VARIABLE names — a direct
// `new URL('<literal>', import.meta.url)` is rewritten by Vite's
// asset pipeline and throws "The URL must be of scheme file" under
// vitest; keeping `import.meta.url` in a variable (and the relative
// join in a helper) preserves Node's own file:// resolution.
const walkVueFiles = (dir: URL): URL[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(
    (entry: { name: string; isDirectory(): boolean }) => {
      if (entry.isDirectory()) return walkVueFiles(new URL(`${entry.name}/`, dir))
      return entry.name.endsWith('.vue') ? [new URL(entry.name, dir)] : []
    },
  )
const moduleUrl = import.meta.url

const mounted: VueWrapper[] = []
const mountPreview = (
  html: string,
  warnings: Array<{ kind: 'unclosed_code_fence'; line: number }> = [],
): VueWrapper => {
  const wrapper = mount(MarkdownPreview, {
    global: { plugins: [i18n] },
    props: { html, warnings },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const body = (wrapper: VueWrapper) => wrapper.get('.ie-preview')
const warningsList = (wrapper: VueWrapper) => wrapper.get('.ie-warnings-list')
const noWarningsHint = (wrapper: VueWrapper) => wrapper.get('.ie-warnings .ps-hint')
// The live region is the only visually-hidden <p> in the block — the
// T-577 parity name spans are spans, and the span selector would
// shadow the region with the first li's name span.
const liveRegion = (wrapper: VueWrapper) => wrapper.get('.ie-warnings p.visually-hidden')

describe('MarkdownPreview — the render surface (SEC-005)', () => {
  it('renders the sanitized HTML verbatim through v-html', () => {
    // The fixture is the backend's product shape (markdown_preview's
    // sanitized renderer output). Verbatim means verbatim: the DOM
    // subtree equals the payload string exactly — no wrapper inside
    // .ie-preview, no element added, no attribute rewritten.
    const html = '<p>One paragraph.</p>\n<pre><code>let x = 1</code></pre>'
    const wrapper = mountPreview(html)
    expect(body(wrapper).element.innerHTML).toBe(html)
  })

  it('renders what the backend sent — no frontend sanitization pass', () => {
    // SEC-005's boundary: sanitization is Rust's job (ammonia, raw
    // HTML escaped). A component-side scrub would strip or rewrite
    // markup an HTML sanitizer targets — the exact-equality oracle
    // (attribute-bearing <img> the backend's policy would never emit
    // included) reddens on any such pass.
    const html = '<p>Sent <em>as is</em>.</p><img src="x" onerror="alert(1)">'
    const wrapper = mountPreview(html)
    expect(body(wrapper).element.innerHTML).toBe(html)
    expect(body(wrapper).get('em').text()).toBe('as is')
  })

  it('is empty without html — the blank-text rest state', () => {
    const wrapper = mountPreview('')
    expect(body(wrapper).text()).toBe('')
    expect(body(wrapper).findAll('*')).toHaveLength(0)
  })

  it('renders the html alone when showWarnings is false (the help surface, T-214)', () => {
    // D-306 reading 4: the help window's corpus is shipped content —
    // the warnings block (its clean-text hint included) is the
    // editor's authoring aid, not reader-facing UI. Falsifiable both
    // ways: the block's absence is pinned here, and removing the
    // prop's default reddens the untouched editor tests above.
    const wrapper = mount(MarkdownPreview, {
      global: { plugins: [i18n] },
      props: { html: '<p>Body only.</p>', warnings: [], showWarnings: false },
    })
    mounted.push(wrapper)
    expect(body(wrapper).text()).toBe('Body only.')
    expect(wrapper.find('.ie-warnings').exists()).toBe(false)
  })

  it('renders the warnings block when showWarnings is explicitly true', () => {
    const wrapper = mount(MarkdownPreview, {
      global: { plugins: [i18n] },
      props: { html: '<p>Clean.</p>', warnings: [], showWarnings: true },
    })
    mounted.push(wrapper)
    expect(noWarningsHint(wrapper).attributes('hidden')).toBeUndefined()
  })
})

describe('MarkdownPreview — the warnings (D-15, non-blocking)', () => {
  it('shows the warnings alongside the rendered body', () => {
    // The D-15 posture in one frame: the preview body IS rendered
    // and the warnings ARE visible next to it — a warning is
    // information, never a blocker; the list carries no disabled or
    // save-blocking affordance of any kind.
    const wrapper = mountPreview('<p>Before.</p>', [{ kind: 'unclosed_code_fence', line: 3 }])
    expect(body(wrapper).get('p').text()).toBe('Before.')
    expect(warningsList(wrapper).attributes('hidden')).toBeUndefined()
    expect(warningsList(wrapper).findAll('li')).toHaveLength(1)
    // The li's text reads through its parity name span (T-577 — the
    // textContent carries the pair twice).
    expect(warningsList(wrapper).get('li').get('.visually-hidden').text()).toBe(
      'Unclosed code block starting at line 3',
    )
    expect(noWarningsHint(wrapper).attributes('hidden')).toBeDefined()
  })

  it('lists every warning with its own line', () => {
    const wrapper = mountPreview('', [
      { kind: 'unclosed_code_fence', line: 2 },
      { kind: 'unclosed_code_fence', line: 9 },
    ])
    const items = warningsList(wrapper).findAll('li')
    expect(items).toHaveLength(2)
    expect(items[0]?.get('.visually-hidden').text()).toBe('Unclosed code block starting at line 2')
    expect(items[1]?.get('.visually-hidden').text()).toBe('Unclosed code block starting at line 9')
    expect(liveRegion(wrapper).text()).toBe('2 Markdown warnings')
  })

  it('shows the mock-up hint on clean text and keeps the region silent', () => {
    const wrapper = mountPreview('<p>Clean.</p>')
    // The hint's text reads through its parity name span (T-577 —
    // the textContent carries the pair twice).
    expect(noWarningsHint(wrapper).get('.visually-hidden').text()).toBe('No Markdown warnings.')
    expect(noWarningsHint(wrapper).attributes('hidden')).toBeUndefined()
    expect(warningsList(wrapper).attributes('hidden')).toBeDefined()
    expect(warningsList(wrapper).text()).toBe('')
    // The announcement region: persistent (no hidden), empty at
    // rest — nothing to announce about a clean text.
    expect(liveRegion(wrapper).attributes('hidden')).toBeUndefined()
    expect(liveRegion(wrapper).attributes('aria-live')).toBe('polite')
    expect(liveRegion(wrapper).text()).toBe('')
  })
})

describe('MarkdownPreview — the v-html confinement (the owner ruling)', () => {
  it('carries the ONLY v-html occurrence in src/', () => {
    // The ruling of 2026-11-26 (D-265 reading 2): the sanitized
    // backend HTML enters the DOM here and nowhere else — the lint
    // suppression lives in this one file, and this pin is its
    // mechanical half. Falsifiable both ways: a second v-html
    // attribute anywhere (any file, or a second one here — the count
    // is per occurrence, attribute spellings with whitespace
    // included) reddens it, and so does removing this one (the
    // exactly-one side).
    const carriers = walkVueFiles(new URL('../../', moduleUrl)).flatMap((file) => {
      const occurrences = readFileSync(file, 'utf8').match(/\bv-html\s*=/g) ?? []
      return occurrences.map(() => file)
    })
    expect(carriers).toHaveLength(1)
    expect(carriers[0]?.href.endsWith('components/ui/MarkdownPreview.vue')).toBe(true)
  })
})
