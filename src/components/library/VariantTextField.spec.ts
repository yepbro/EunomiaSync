// The variant-text field's counter and limit warning (T-189,
// LIB-009…016, DB-006, §6.9): the behaviors the card's "done" names —
// the counter counts and the limit warning warns. Every mount drives
// the field through its user path (typing into the textarea, or the
// dialog's selection re-render through setProps), never through the
// internals: the counter and the warning are read off the DOM the
// user sees. Since T-193 the field is CONTROLLED (the D-262
// reading-5 follow-up, the dialog-wiring card): the value is a
// `defineModel` — the dialog owns the draft — so the tests also pin
// the model emit (typing reports `update:text` upward) and the prop
// path re-syncs the displayed value.
//
// The oracles are independent literals, not the implementation:
// the code-point expectations are hand-counted per the validator's
// pinned semantics (crates/eunomia-core/src/library_validators.rs —
// an astral character is ONE code point, "e" + combining accent is
// TWO; the unit SQLite's length() and the schema CHECK count), the
// `N / 262,144` format is the spec's own counter literal, and the
// warning fires only STRICTLY over 262,144 ("up to 262,144
// characters" — 262,144 itself is legal). The monospace pin reads
// the shipped stylesheet from disk (the project-palette.spec.ts
// pattern — the CSS file IS the artifact the webview renders).
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import VariantTextField from './VariantTextField.vue'
import { i18n } from '../../i18n'

// Through a helper with a VARIABLE name — the project-palette.spec.ts
// shape: a direct `new URL('<literal>', import.meta.url)` is rewritten
// by Vite's asset pipeline and throws "The URL must be of scheme
// file" under vitest; the variable form keeps Node's own file://
// resolution.
const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')
const formCss = readSource('../../styles/form.css')
const baseCss = readSource('../../styles/base.css')

const mounted: VueWrapper[] = []
const mountField = (text: string): VueWrapper => {
  const field = mount(VariantTextField, {
    global: { plugins: [i18n] },
    props: { text, placeholder: 'Instruction text (Markdown)…' },
  })
  mounted.push(field)
  return field
}

afterEach(() => {
  for (const field of mounted.splice(0)) field.unmount()
})

// The counter and the warning read through the parity name spans
// (D-492/T-571 — the blocks' textContent carries each pair twice).
const counterText = (field: VueWrapper): string =>
  field.get('.ie-meta span[aria-hidden="true"]').text()

const warningText = (field: VueWrapper): string =>
  field.findAll('p.ps-error')[0]?.get('.visually-hidden').text() ?? ''

const liveRegionText = (field: VueWrapper): string => field.get('p.visually-hidden').text()

const OVER_LIMIT_MESSAGE = 'Over the 262,144-character limit — shorten the text to save.'

describe('VariantTextField — the counter', () => {
  it('counts code points while typing, not UTF-16 units, bytes or graphemes', async () => {
    // "😀e\u{301}" is THREE code points (the validator's unit), and
    // all three rival counts differ: FOUR UTF-16 units (the
    // String.prototype.length trap), SEVEN bytes, TWO graphemes.
    const field = mountField('Be brief.')
    expect(counterText(field)).toBe('9 / 262,144')

    await field.get('textarea').setValue('\u{1F600}e\u{301}')
    expect(counterText(field)).toBe('3 / 262,144')
  })

  it('reports every typed value upward — the model contract the dialog binds (T-193)', async () => {
    // The field is controlled: the dialog owns the draft and the
    // LIB-036 star gate reads it — the emit IS the wiring path, so a
    // field that stops reporting breaks the live gate upstream.
    const field = mountField('Be brief.')
    await field.get('textarea').setValue('Typed.')
    expect(field.emitted('update:text')).toEqual([['Typed.']])
  })

  it('formats the count through the locale against the spec literal', async () => {
    // The spec's counter format is `0 / 262,144` — thousands
    // separated. 1234 ASCII characters hand-count to 1,234.
    const field = mountField('x'.repeat(1234))
    expect(counterText(field)).toBe('1,234 / 262,144')
  })
})

describe('VariantTextField — the limit warning', () => {
  it('stays silent at the limit itself — 262,144 is legal ("up to")', async () => {
    // A full-limit text typed in one paste: no warning, no
    // aria-invalid, the counter reads the exact bound. Also the
    // stated-complexity edge: the counter walks the full 262,144
    // characters every input event.
    const field = mountField('')
    await field.get('textarea').setValue('x'.repeat(262_144))
    expect(counterText(field)).toBe('262,144 / 262,144')
    expect(warningText(field)).toBe('')
    expect(field.get('textarea').attributes('aria-invalid')).toBeUndefined()
  })

  it('warns and marks the field aria-invalid once strictly over the limit', async () => {
    const field = mountField('')
    await field.get('textarea').setValue('x'.repeat(262_145))
    expect(counterText(field)).toBe('262,145 / 262,144')
    expect(warningText(field)).toBe(OVER_LIMIT_MESSAGE)
    expect(field.get('textarea').attributes('aria-invalid')).toBe('true')
    // The announcement path: the persistent region carries the
    // message (it was empty at rest), the visible copy shows.
    expect(liveRegionText(field)).toBe(OVER_LIMIT_MESSAGE)
    expect(field.findAll('p.ps-error')[0]?.attributes('hidden')).toBeUndefined()
  })

  it('clears the warning when the text returns under the limit', async () => {
    // The dialog re-renders the field on variant selection: the prop
    // path must clear the over-limit state the way typing out does.
    const field = mountField('x'.repeat(262_145))
    expect(warningText(field)).toBe(OVER_LIMIT_MESSAGE)
    await field.setProps({ text: 'Be brief.' })
    expect(counterText(field)).toBe('9 / 262,144')
    expect(warningText(field)).toBe('')
    expect(liveRegionText(field)).toBe('')
    expect(field.get('textarea').attributes('aria-invalid')).toBeUndefined()
  })
})

describe('VariantTextField — the field', () => {
  it('is a multi-line monospace textarea without a unit-mismatched maxlength', () => {
    // Multi-line: a <textarea> (the mock-up's rows). No maxlength:
    // the mock-up's maxlength="262144" caps UTF-16 units — a browser
    // cap that contradicts DB-006's code-point limit (the D-entry's
    // reading); the live warning and the save-time validator carry
    // the rule instead.
    const field = mountField('')
    const textarea = field.get('textarea')
    expect(textarea.attributes('rows')).toBe('8')
    expect(textarea.classes()).toContain('edit-text')
    expect(textarea.attributes('maxlength')).toBeUndefined()
    // The spec's own aria-label literal and rest counter literal.
    expect(textarea.attributes('aria-label')).toBe('Variant text (Markdown)')
    expect(textarea.attributes('placeholder')).toBe('Instruction text (Markdown)…')
    expect(counterText(field)).toBe('0 / 262,144')
    // The monospace font-family lives in the shipped stylesheet's
    // .edit-text primitive — asserted as shipped, inside the rule's
    // own braces: slicing to end-of-file would let the later .ps-*
    // code rules' identical font-family satisfy the pin (round 2's
    // F1 falsifiability fix; mutation (j) verified it).
    const ruleStart = formCss.indexOf('.edit-text {')
    const editTexBlock = formCss.slice(ruleStart, formCss.indexOf('}', ruleStart))
    expect(editTexBlock).toContain('font-family: ui-monospace')
    expect(editTexBlock).toContain('monospace;')
  })

  it('keeps the describedby targets persistent and the announcement out of the rest layout', () => {
    // The LIB-002 "validation is inline and live" wiring: the
    // textarea's aria-describedby names all three companions, each an
    // element that exists BEFORE its message (a region inserted with
    // its message is not a reliable announcement — the D-259
    // lesson). The announcement itself rides ONE persistent
    // visually-hidden region (the house T-152 split): in the
    // accessibility tree at rest, its message appears when the state
    // flips, and the visible .ps-error copy carries no live role.
    // The region is position:absolute (the shipped .visually-hidden
    // utility), so it contributes no flex gap to .ie-panel and the
    // hidden visible copy keeps the rest layout the mock-up's — one
    // 6px gap between the field and the counter.
    const field = mountField('')
    const described = (field.get('textarea').attributes('aria-describedby') ?? '').split(' ')
    expect(described).toHaveLength(3)

    const paragraphs = field.findAll('p.ps-error')
    expect(paragraphs).toHaveLength(2)
    const ids = [paragraphs[0]?.attributes('id'), paragraphs[1]?.attributes('id')]
    // The describedby target IS the parity name span (review r1 P2-6):
    // the bridge reads static text only from visually-hidden spans
    // (D-485 fact 3), so the description rides the named span, not the
    // pruned twin.
    const counterId = field.get('.ie-meta .visually-hidden').attributes('id')
    expect(new Set(ids).has(counterId)).toBe(false)
    expect([...ids, counterId].sort()).toEqual([...described].sort())

    // The visible copy: hidden and empty at rest; the marker slot
    // (DB-016's, a later card's) keeps the mock-up's hidden markup.
    expect(paragraphs[0]?.attributes('hidden')).toBeDefined()
    expect(warningText(field)).toBe('')
    expect(paragraphs[1]?.attributes('hidden')).toBeDefined()

    // The persistent announcement region: rendered at rest (no
    // hidden), polite, visually hidden, and out of the layout flow —
    // the shipped utility's position:absolute is the no-gap fact.
    const region = field.get('p.visually-hidden')
    expect(region.attributes('hidden')).toBeUndefined()
    expect(region.attributes('aria-live')).toBe('polite')
    expect(region.text()).toBe('')
    const visuallyHiddenBlock = baseCss.slice(baseCss.indexOf('.visually-hidden'))
    expect(visuallyHiddenBlock).toContain('position: absolute')
  })
})

describe('VariantTextField parity pairs (D-492, T-571)', () => {
  it('the warning, the marker error and the counter name themselves through the pairs', () => {
    // Bare block text exposes empty on the WebKitGTK bridge (D-485
    // fact 3) — the error paragraphs are the textarea's
    // aria-describedby targets, so a blank one blanks the field's
    // description. The visually-hidden spans carry the texts; the
    // visible twins are aria-hidden. A mutant stripping a span (or
    // un-hiding a twin) goes red here.
    const field = mount(VariantTextField, {
      global: { plugins: [i18n] },
      props: {
        text: 'x'.repeat(262_145),
        placeholder: 'p',
        error: { key: 'library.editor.errTextReserved', params: { line: '2' } },
      },
    })
    mounted.push(field)
    const over = field.findAll('p.ps-error')[0]!
    // Doubly-hidden guards (review r1 P3-1): a name span carrying
    // aria-hidden would silence the block while the reads pass.
    expect(over.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(over.get('.visually-hidden').text()).toBe(OVER_LIMIT_MESSAGE)
    expect(over.get('span[aria-hidden="true"]').text()).toBe(OVER_LIMIT_MESSAGE)
    const marker = field.findAll('p.ps-error')[1]!
    expect(marker.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(marker.get('.visually-hidden').text()).toBe(
      'The text contains a reserved marker line (2) — remove it to save.',
    )
    expect(marker.get('span[aria-hidden="true"]').text()).toBe(
      'The text contains a reserved marker line (2) — remove it to save.',
    )
    const counter = field.get('.ie-meta')
    expect(counter.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(counter.get('.visually-hidden').text()).toBe('262,145 / 262,144')
    expect(counter.get('span[aria-hidden="true"]').text()).toBe('262,145 / 262,144')
  })
})
