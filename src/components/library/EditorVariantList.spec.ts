// The variant list's empty-variant marking (T-191, LIB-014/D-13,
// LIB-015) and its action intents (T-193, LIB-017/LIB-036; the Delete
// intent is T-194's): the behaviors the cards' "done" lines name — the
// empty variant in the list carries the dashed mark and the dimmed
// style, a filled one carries neither, an empty variant stays
// assignable, and the component is behavior-free: it emits the row's
// select, make-main and delete intents and the Add pair's source,
// addressed by the row ID (R5).
// Every mount drives the list through its user path (reading the
// rendered rows, clicking a row), never through the internals.
//
// The oracles are independent literals, not the implementation:
// the marking's copy is the shipped en locale (the same strings the
// user reads), the "can be assigned" fact is LIB-015's own sentence in
// the spec, and the two style claims are pinned against the shipped
// stylesheets read from disk (the VariantTextField.spec.ts pattern —
// the CSS files ARE the artifact the webview renders): the dimming
// rule must bind the row's class hook to the `--ink-muted` token, the
// dashed shape must live in the `.empty-mark` rule the library list
// reuses from the matrix family, and both stylesheets must stay wired
// into the app's global cascade (main.css imports them — the ported
// families' one-import-line rule).
//
// The display keys on the row's `isEmpty` flag — the single source the
// dialog derives — and can never re-derive emptiness from text: the
// row type carries no text field (T-193 made T-191's derivation split
// structural — the crossing fixtures of the old flag-driven test are
// unconstructible), so the flag is the only thing to read.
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
import EditorVariantList, { type EditorVariantRow } from './EditorVariantList.vue'
import { i18n } from '../../i18n'

// Through a helper with a VARIABLE name — the project-palette.spec.ts
// shape: a direct `new URL('<literal>', import.meta.url)` is rewritten
// by Vite's asset pipeline and throws "The URL must be of scheme
// file" under vitest; the variable form keeps Node's own file://
// resolution.
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

// The shipped en copy (src/locales/en/library.json) — the strings the
// user actually reads, copied as literals, not re-derived through t().
const EMPTY_TITLE = 'Empty variant — outputs no text, can be assigned (D-13)'
const EMPTY_MARK = '(empty variant)'

/** One list fixture per scenario — row ids stay unique (the v-for's
 * key AND the selection's identity, R5). The middle row is the
 * marking's subject: an empty alternative variant between the filled
 * main and a filled one. */
const listWith = (rows: readonly EditorVariantRow[], selectedId = 'main-1'): VueWrapper => {
  const list = mount(EditorVariantList, {
    global: { plugins: [i18n] },
    props: { variants: rows, selectedId },
  })
  mounted.push(list)
  return list
}

const STANDARD_ROWS: readonly EditorVariantRow[] = [
  { id: 'main-1', name: 'Main', main: true, isEmpty: false },
  { id: 'empty-1', name: 'Empty', main: false, isEmpty: true },
  { id: 'full-1', name: 'Full', main: false, isEmpty: false },
]

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const list of mounted.splice(0)) list.unmount()
})

/** The list's row-selection buttons in display order — one per row,
 * not the row's star/delete icon buttons. */
const rowButtons = (list: VueWrapper) => list.findAll('.ie-variant-row .ie-variant-item')

describe('EditorVariantList — the empty-variant marking (LIB-014)', () => {
  it('marks the empty variant with the dashed mark and the dimmed row; a filled variant carries neither', () => {
    const list = listWith(STANDARD_ROWS)
    const buttons = rowButtons(list)
    expect(buttons).toHaveLength(3)

    // The empty row (index 1): the row button carries the empty class
    // hook and the mark span; the filled rows carry neither.
    expect(buttons[1]!.classes()).toContain('ie-variant-empty')
    expect(buttons[0]!.classes()).not.toContain('ie-variant-empty')
    expect(buttons[2]!.classes()).not.toContain('ie-variant-empty')
    expect(buttons[1]!.find('.empty-mark').exists()).toBe(true)
    expect(buttons[0]!.find('.empty-mark').exists()).toBe(false)
    expect(buttons[2]!.find('.empty-mark').exists()).toBe(false)
  })

  it('binds the row class hook to the shipped dimming rule and the mark to the dashed shape — both stylesheets wired', () => {
    // The class hook above is only a name until a shipped stylesheet
    // gives it the style; these are the artifacts the webview renders.
    const editorCss = readSource('./instruction-editor.css')
    // The dimmed name (LIB-014): the rule scoped to the empty row's
    // label, token-driven (the --ink-muted token — both themes define
    // it; the rule carries no literal color).
    expect(editorCss).toMatch(
      /\.ie-variant-empty \.ie-variant-label\s*\{[^}]*color: var\(--ink-muted\)/,
    )
    // The resting dim is the page-tuned muted ink; the pressed
    // (selected) empty row switches to the primary ink — the muted
    // tone falls under AA on the dark pressed fill (3.79:1; the
    // create-mode default is exactly that state).
    expect(editorCss).toMatch(
      /\.ie-variant-empty\[aria-pressed='true'\] \.ie-variant-label\s*\{[^}]*color: var\(--ink\);/,
    )
    // The dashed mark (the matrix family's idiom the editor reuses):
    // the shape lives in the rule itself — dashed border, not a glyph.
    const matrixCss = readSource('../matrix/matrix-rows.css')
    expect(matrixCss).toMatch(/\.empty-mark\s*\{[^}]*border: 1\.5px dashed var\(--ink-muted\)/)
    // Both stylesheets ride the app's single global cascade (the
    // component imports no stylesheet of its own).
    const mainCss = readSource('../../assets/main.css')
    expect(mainCss).toContain("@import '../components/library/instruction-editor.css';")
    expect(mainCss).toContain("@import '../components/matrix/matrix-rows.css';")
  })

  it('exposes the empty state to assistive tech — the mark is decoration, the status rides the button', () => {
    const list = listWith(STANDARD_ROWS)
    const buttons = rowButtons(list)

    // The dashed mark is aria-hidden decoration; the accessible state
    // is the visually-hidden suffix on the button (a title attribute
    // alone is not a reliable announcement).
    expect(buttons[1]!.find('.empty-mark').attributes('aria-hidden')).toBe('true')
    expect(buttons[1]!.find('.visually-hidden').text()).toBe(EMPTY_MARK)
    expect(buttons[0]!.find('.visually-hidden').exists()).toBe(false)
    expect(buttons[2]!.find('.visually-hidden').exists()).toBe(false)

    // The tooltip names the state and the D-13 fact for pointer users.
    expect(buttons[1]!.attributes('title')).toBe(EMPTY_TITLE)
    // A filled row's tooltip is just its name — no false "empty".
    expect(buttons[2]!.attributes('title')).toBe('Full')
  })

  it('displays emptiness from the dialog-derived flag only — the row type carries no text to re-derive from', () => {
    // The flagged arms render exactly the flag: an empty main and an
    // empty alternative carry the marking, the filled rows carry
    // nothing. The component CANNOT key on `row.text === ''` — the
    // row type has no text field (T-193): the emptiness semantics are
    // the wire flag's alone, the T-191 derivation split made
    // structural. The flagged-empty main keeps its badge while empty
    // (LIB-036's literal) — visually only: the badge's text duplicates
    // the row's fixed "Main" label in the accessibility tree ("Main
    // Main"), so it is aria-hidden; the status suffix completes the
    // name.
    const list = listWith([
      { id: 'm', name: 'Main', main: true, isEmpty: true },
      { id: 'f', name: 'Filled', main: false, isEmpty: false },
    ])
    const buttons = rowButtons(list)
    expect(buttons[0]!.classes()).toContain('ie-variant-empty')
    expect(buttons[0]!.find('.empty-mark').exists()).toBe(true)
    expect(buttons[1]!.classes()).not.toContain('ie-variant-empty')
    expect(buttons[1]!.find('.empty-mark').exists()).toBe(false)
    expect(buttons[0]!.find('.ie-main-badge').exists()).toBe(true)
    expect(buttons[0]!.find('.ie-main-badge').attributes('aria-hidden')).toBe('true')
    expect(buttons[0]!.find('.visually-hidden').text()).toBe(EMPTY_MARK)
    // LIB-036's star gate consumes the same flag: disabled on the
    // flagged-empty rows (the main all along; the empty alternative
    // by its body), enabled on the filled one.
    const stars = list.findAll('.ie-variant-row .cell-icon--main')
    expect(stars[0]!.attributes('disabled')).toBeDefined()
    expect(stars[1]!.attributes('disabled')).toBeUndefined()
  })
})

describe('EditorVariantList — the empty variant stays assignable (LIB-015)', () => {
  it('keeps the empty row enabled and selectable — clicking it emits select with its ID', async () => {
    const list = listWith(STANDARD_ROWS)
    const emptyButton = rowButtons(list)[1]!

    // Not disabled, no aria-disabled: the row is a live target.
    expect(emptyButton.attributes('disabled')).toBeUndefined()
    expect(emptyButton.attributes('aria-disabled')).toBeUndefined()

    await emptyButton.trigger('click')
    expect(list.emitted('select')).toEqual([['empty-1']])

    // The dialog's selection follows: the empty row renders pressed.
    await list.setProps({ selectedId: 'empty-1' })
    expect(emptyButton.attributes('aria-pressed')).toBe('true')
    expect(rowButtons(list)[0]!.attributes('aria-pressed')).toBe('false')
  })
})

describe('EditorVariantList — the action intents (T-193, LIB-017/LIB-036)', () => {
  it('the star emits makeMain with its row ID and is disabled for the current main', async () => {
    const list = listWith(STANDARD_ROWS, 'empty-1')
    const stars = list.findAll('.ie-variant-row .cell-icon--main')

    // The current main's star is disabled (LIB-036's "disabled for the
    // current main"); its tooltip names the already-main fact.
    expect(stars[0]!.attributes('disabled')).toBeDefined()
    expect(stars[0]!.attributes('aria-label')).toBe('Already the main variant')

    // A gated row's star stays disabled with the reason (the tooltip
    // names it — the empty variant's LIB-036 wording).
    expect(stars[1]!.attributes('disabled')).toBeDefined()
    expect(stars[1]!.attributes('aria-label')).toBe(
      'An empty variant — no name or no text — cannot be made main',
    )

    // The filled row's star is enabled and offers the action by name.
    expect(stars[2]!.attributes('disabled')).toBeUndefined()
    expect(stars[2]!.attributes('aria-label')).toBe('Make main — Full')

    await stars[2]!.trigger('click')
    expect(list.emitted('makeMain')).toEqual([['full-1']])
  })

  it('the Add pair emits the chosen source (LIB-017: a copy of the main one or empty)', async () => {
    const list = listWith(STANDARD_ROWS)
    const addButtons = list.findAll('.ie-add-row button')
    expect(addButtons).toHaveLength(2)

    await addButtons[0]!.trigger('click')
    expect(list.emitted('add')).toEqual([['copy_main']])

    await addButtons[1]!.trigger('click')
    expect(list.emitted('add')).toEqual([['copy_main'], ['empty']])
  })

  it('keys the selection by id, not by index — a same-named row is a different identity', async () => {
    // Two rows sharing a display name (legal upstream — DB-041
    // allows duplicate names across instructions, and the R3 rule
    // bans name-keyed identity): only the addressed id renders
    // pressed, and a click emits the row's own id.
    const list = listWith([
      { id: 'a', name: 'Twin', main: true, isEmpty: false },
      { id: 'b', name: 'Twin', main: false, isEmpty: false },
    ])
    const buttons = rowButtons(list)
    await list.setProps({ selectedId: 'b' })
    expect(buttons[1]!.attributes('aria-pressed')).toBe('true')
    expect(buttons[0]!.attributes('aria-pressed')).toBe('false')
    await buttons[0]!.trigger('click')
    expect(list.emitted('select')).toEqual([['a']])
  })
})

describe('EditorVariantList — the Delete intent (T-194, LIB-024/D-207)', () => {
  /** The rows' delete icon buttons in display order. */
  const deleteButtons = (list: VueWrapper) => list.findAll('.ie-variant-row .cell-icon--delete')

  it('Delete is disabled for the main variant with the hint; a deletable row emits its id', async () => {
    const list = listWith(STANDARD_ROWS)

    // The main row: disabled, the hint as tooltip AND accessible name
    // (the shipped en copy — LIB-024's wording).
    expect(deleteButtons(list)[0]!.attributes('disabled')).toBeDefined()
    expect(deleteButtons(list)[0]!.attributes('title')).toBe(
      'Make another variant main first — the main variant cannot be deleted',
    )
    expect(deleteButtons(list)[0]!.attributes('aria-label')).toBe(
      'Make another variant main first — the main variant cannot be deleted',
    )

    // The deletable row: enabled, the action name, the click emits the
    // row's ID (R5 — the identity the dialog's flow addresses).
    expect(deleteButtons(list)[2]!.attributes('disabled')).toBeUndefined()
    expect(deleteButtons(list)[2]!.attributes('aria-label')).toBe('Delete variant — Full')
    await deleteButtons(list)[2]!.trigger('click')
    expect(list.emitted('delete')).toEqual([['full-1']])
  })

  it('a single-variant instruction hides the hint entirely (D-207) — the button stays disabled', async () => {
    // The only variant is the main one: no hint text replaces it —
    // no title attribute at all; the accessible name stays the action
    // name, and the disable holds.
    const list = listWith([{ id: 'main-1', name: 'Main', main: true, isEmpty: false }])
    const button = deleteButtons(list)[0]!
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toBeUndefined()
    expect(button.attributes('aria-label')).toBe('Delete variant — Main')
  })
})
