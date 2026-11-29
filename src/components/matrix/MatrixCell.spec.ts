// The matrix cell's component battery (T-172, D-311): the card's AC —
// all eight §11.2 states distinguishable WITHOUT color (each state's
// visible marker asserted textually: elements, classes, attributes —
// never a color), the accessible name's exact
// "instruction — project: state" strings including the "(changed)"
// suffix (NFR-019, the unavailable-changed parity included), the "+"
// affordance on every cell of all six arms (MAIN-007; §11.2 line 812
// is additive — the round-1 P1-1), and Enter opening the select's
// variant picker (§11.3, MAIN-001 — the focus move AND the picker
// call are the observables: happy-dom has no showPicker, so the
// fallback click is spied, and the showPicker-present path is stubbed
// on one select). The state derivation itself is table-tested in
// cell-state.spec.ts against §11.2's literals; this battery pins the
// VIEW over that state.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import MatrixCell from './MatrixCell.vue'
import { i18n } from '../../i18n'
import type { Assignment, LibraryInstruction } from '../../stores/library/types'
import type { Project, ProjectStatus } from '../../stores/projects/types'

const instruction: LibraryInstruction = {
  kind: 'instruction',
  name: 'Language of responses',
  depth: 1,
  text: "Always answer in the user's language.",
  hidden: false,
  variants: [
    { name: 'Spanish', text: 'Responde siempre en español.' },
    { name: 'Silent', text: '' },
  ],
}

const project = (status: ProjectStatus = 'ok'): Project => ({
  name: 'yepbro/site',
  label: 'YEPBRO',
  color: '#2563eb',
  description: '',
  path: '/srv/site',
  origin: 'manual',
  scheme: 'A',
  baseFile: 'AGENTS.md',
  extraLocal: false,
  extraLocalPos: 'end',
  extraProject: false,
  extraProjectPos: 'end',
  syncedAt: '19 Nov 2026, 09:14 (UTC+3)',
  runs: 3,
  status,
})

const NONE: Assignment = { state: 'none', dirty: false }
const MAIN: Assignment = { state: 'main', dirty: false }
const SPANISH: Assignment = { state: 'variant', variant: 'Spanish', dirty: false }
const SILENT: Assignment = { state: 'variant', variant: 'Silent', dirty: false }
const CUSTOM: Assignment = { state: 'custom', mode: 'replace', dirty: false }
const EXTEND: Assignment = { state: 'custom', mode: 'extend', base: 'Spanish', dirty: false }
const MAIN_CHANGED: Assignment = { state: 'main', dirty: true }

// Each test's wrappers, unmounted in afterEach — a failed assertion
// must not leak live dismiss listeners into the next test (the
// floating-layers.spec discipline). Attached: the Enter tests read
// document.activeElement, so the cells live in the real document.
const mounted: VueWrapper[] = []
const track = (wrapper: VueWrapper): VueWrapper => {
  mounted.push(wrapper)
  return wrapper
}
const mountCell = (
  assignment: Assignment,
  status: ProjectStatus = 'ok',
  row: LibraryInstruction = instruction,
): VueWrapper =>
  track(
    mount(MatrixCell, {
      props: { row, project: project(status), assignment },
      global: { plugins: [i18n] },
      attachTo: document.body,
    }),
  )

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const checkboxOf = (wrapper: VueWrapper): HTMLInputElement =>
  wrapper.find('input.assign').element as HTMLInputElement

/** The cell's own root (the gridcell div) — wrapper.element is the
 *  test harness's app container, not the component root. */
const rootOf = (wrapper: VueWrapper): DOMWrapper<Element> => wrapper.find('.c-cell')

const selectOf = (wrapper: VueWrapper): HTMLSelectElement | null => {
  const found = wrapper.find('select.variant-select')
  return found.exists() ? (found.element as HTMLSelectElement) : null
}

/**
 * The text of the option(s) the picker will show — read through the
 * rendered `selected` attribute. The property oracle is unusable in
 * happy-dom: its HTMLOptionElement.selected getter disagrees with the
 * rendered selectedness (probe-verified: the attribute sits on the
 * right option while the property reports a neighbor), so the
 * attribute — Vue's own rendered fact — is the stable observable.
 */
const selectedTexts = (wrapper: VueWrapper): string[] =>
  wrapper
    .findAll('option')
    .filter((option) => option.attributes('selected') !== undefined)
    .map((option) => option.text())

/** Dispatch a keyboard event and return it (for defaultPrevented). */
const pressKey = (element: Element, key = 'Enter'): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

describe('every state is distinguishable without color (NFR-020, the AC)', () => {
  it('row 1 — not assigned: bare checkbox, no select, the "+" present', () => {
    const wrapper = mountCell(NONE)
    expect(checkboxOf(wrapper).checked).toBe(false)
    expect(selectOf(wrapper)).toBeNull()
    expect(wrapper.find('.cell-icon--add').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--eye').exists()).toBe(false)
    expect(wrapper.find('.cell-icon--edit').exists()).toBe(false)
    expect(wrapper.find('.cell-icon--delete').exists()).toBe(false)
    expect(wrapper.find('.extend-mark').exists()).toBe(false)
    expect(rootOf(wrapper).classes()).not.toContain('cell-changed')
  })

  it('row 2 — main variant: checked, select showing "Main", the eye', () => {
    const wrapper = mountCell(MAIN)
    expect(checkboxOf(wrapper).checked).toBe(true)
    const select = selectOf(wrapper)
    expect(select).not.toBeNull()
    expect(select?.disabled).toBe(false)
    expect(selectedTexts(wrapper)).toEqual(['Main'])
    expect(wrapper.find('.cell-icon--eye').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--add').exists()).toBe(true)
  })

  it('row 3 — alternative variant: the select shows the variant name', () => {
    const wrapper = mountCell(SPANISH)
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(selectedTexts(wrapper)).toEqual(['Spanish'])
    expect(wrapper.find('.variant-select--empty').exists()).toBe(false)
  })

  it('row 4 — custom text: disabled "Custom" select, edit/delete, the "+"', () => {
    const wrapper = mountCell(CUSTOM)
    expect(checkboxOf(wrapper).checked).toBe(true)
    const select = selectOf(wrapper)
    expect(select?.disabled).toBe(true)
    expect(selectedTexts(wrapper)).toEqual(['Custom'])
    expect(wrapper.find('.cell-icon--edit').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--delete').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--add').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--eye').exists()).toBe(false)
    expect(wrapper.find('.extend-mark').exists()).toBe(false)
  })

  it('row 5 — extend custom: the custom pair plus the "+" chip', () => {
    const wrapper = mountCell(EXTEND)
    expect(selectOf(wrapper)?.disabled).toBe(true)
    expect(wrapper.find('.extend-mark').exists()).toBe(true)
    expect(wrapper.find('.extend-mark').attributes('title')).toBe(
      'Supplements Spanish — appended after the library variant text',
    )
    expect(wrapper.find('.cell-icon--edit').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--delete').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--add').exists()).toBe(true)
  })

  it('row 6 — empty variant: checked, the dashed-border select with the name', () => {
    const wrapper = mountCell(SILENT)
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(wrapper.find('.variant-select--empty').exists()).toBe(true)
    expect(selectedTexts(wrapper)).toEqual(['Silent'])
    expect(wrapper.find('.cell-icon--eye').exists()).toBe(true)
  })

  it('the empty MAIN arm renders the dashed select showing "Main"', () => {
    // The seed's empty instruction (text: null) assigned as main —
    // the showcase's empty-variant arm (LIB-014/D-13); the view half
    // of the derivation's empty-main characterization.
    const wrapper = mountCell(MAIN, 'ok', { ...instruction, text: null })
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(wrapper.find('.variant-select--empty').exists()).toBe(true)
    expect(selectedTexts(wrapper)).toEqual(['Main'])
    expect(checkboxOf(wrapper).getAttribute('aria-label')).toBe(
      'Language of responses — yepbro/site: Assigned, empty variant',
    )
  })

  it('row 7 — changed: the dimmed class, the visible "(changed)", the tooltip', () => {
    const wrapper = mountCell(MAIN_CHANGED)
    expect(rootOf(wrapper).classes()).toContain('cell-changed')
    expect(wrapper.find('.cell-changed-mark').text()).toBe('(changed)')
    expect(rootOf(wrapper).attributes('title')).toBe(
      'Assignment changed — will be written on the next sync',
    )
    // The state's own markers stay: the changed arm is row 2 plus the
    // modifier, not a state of its own (D-311 reading 1).
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(selectedTexts(wrapper)).toEqual(['Main'])
  })

  it('row 8 — unavailable project: the controls disabled, no icon cluster', () => {
    const wrapper = mountCell(MAIN, 'unavailable')
    expect(checkboxOf(wrapper).disabled).toBe(true)
    expect(selectOf(wrapper)?.disabled).toBe(true)
    expect(wrapper.find('.cell-icons').exists()).toBe(false)
    expect(wrapper.find('.cell-icon--add').exists()).toBe(false)
    expect(wrapper.find('.extend-mark').exists()).toBe(false)
  })
})

describe('the accessible name is "instruction — project: state" (NFR-019)', () => {
  const NAMES: readonly {
    readonly name: string
    readonly assignment: Assignment
    readonly status?: ProjectStatus
    /** The state half of the name — §11.2's column-3 wording. */
    readonly state: string
  }[] = [
    { name: 'not assigned', assignment: NONE, state: 'Not assigned' },
    { name: 'main variant', assignment: MAIN, state: 'Assigned, main variant' },
    { name: 'alternative variant', assignment: SPANISH, state: 'Assigned, variant Spanish' },
    { name: 'empty variant', assignment: SILENT, state: 'Assigned, empty variant' },
    { name: 'custom text', assignment: CUSTOM, state: 'Assigned, custom text' },
    {
      name: 'extend custom',
      assignment: EXTEND,
      state: 'Assigned, custom text extending a variant',
    },
    { name: 'changed', assignment: MAIN_CHANGED, state: 'Assigned, main variant (changed)' },
    {
      name: 'unavailable project',
      assignment: MAIN,
      status: 'unavailable',
      state: 'Project unavailable',
    },
  ]

  for (const row of NAMES) {
    it(`${row.name} → "${row.state}"`, () => {
      const wrapper = mountCell(row.assignment, row.status)
      expect(checkboxOf(wrapper).getAttribute('aria-label')).toBe(
        `Language of responses — yepbro/site: ${row.state}`,
      )
    })
  }

  it('changed + unavailable: the sr label carries the suffix the visible mark shows', () => {
    // The F3 parity pin (round-2): the sighted "(changed)" mark and
    // the tooltip render on any changed cell — the accessible name
    // must carry the same fact through the unavailable replacement.
    const wrapper = mountCell(MAIN_CHANGED, 'unavailable')
    expect(checkboxOf(wrapper).getAttribute('aria-label')).toBe(
      'Language of responses — yepbro/site: Project unavailable (changed)',
    )
    expect(wrapper.find('.cell-changed-mark').text()).toBe('(changed)')
    expect(rootOf(wrapper).classes()).toContain('cell-changed')
    expect(rootOf(wrapper).attributes('title')).toBe(
      'Assignment changed — will be written on the next sync',
    )
  })
})

describe('the "+" affordance on every cell (MAIN-007, §11.2 line 812 — additive)', () => {
  const ADD_ARMS: readonly { readonly name: string; readonly assignment: Assignment }[] = [
    { name: 'not assigned', assignment: NONE },
    { name: 'main variant', assignment: MAIN },
    { name: 'alternative variant', assignment: SPANISH },
    { name: 'empty variant', assignment: SILENT },
    { name: 'custom text', assignment: CUSTOM },
    { name: 'extend custom', assignment: EXTEND },
  ]

  for (const row of ADD_ARMS) {
    it(`present on ${row.name} — assigned or not`, () => {
      const wrapper = mountCell(row.assignment)
      const add = wrapper.find('.cell-icon--add')
      expect(add.exists()).toBe(true)
      expect(add.attributes('aria-label')).toBe(
        'Create a custom instruction — Language of responses — yepbro/site',
      )
    })
  }

  it('the custom arms additionally carry their edit/delete pair (rows 4–5)', () => {
    for (const assignment of [CUSTOM, EXTEND]) {
      const wrapper = mountCell(assignment)
      expect(wrapper.find('.cell-icon--edit').exists()).toBe(true)
      expect(wrapper.find('.cell-icon--delete').exists()).toBe(true)
    }
  })
})

describe("Enter opens the select's variant picker (§11.3, MAIN-001)", () => {
  it('Enter on the assign checkbox opens the picker: focus, key claim, the call', () => {
    const wrapper = mountCell(MAIN)
    const select = selectOf(wrapper)
    expect(select).not.toBeNull()
    // happy-dom has no HTMLSelectElement.showPicker (probed), so the
    // demo's fallback click IS the picker attempt's observable.
    const click = vi.spyOn(select as HTMLSelectElement, 'click')
    const event = pressKey(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(select)
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('Enter on the cell itself opens the picker the same way', () => {
    const wrapper = mountCell(SPANISH)
    const select = selectOf(wrapper)
    const click = vi.spyOn(select as HTMLSelectElement, 'click')
    const event = pressKey(rootOf(wrapper).element)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(select)
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('a UA with showPicker gets showPicker, not the click fallback', () => {
    const wrapper = mountCell(MAIN)
    const pickerSelect = selectOf(wrapper) as HTMLSelectElement & {
      showPicker?: () => void
    }
    pickerSelect.showPicker = vi.fn()
    const click = vi.spyOn(pickerSelect, 'click')
    pressKey(checkboxOf(wrapper))
    expect(pickerSelect.showPicker).toHaveBeenCalledTimes(1)
    expect(click).not.toHaveBeenCalled()
  })

  it('the picker offers the main variant first, then every alternative', () => {
    const wrapper = mountCell(MAIN)
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual([
      'Main',
      'Spanish',
      'Silent',
    ])
  })

  it('a custom cell claims nothing — its select is disabled on purpose', () => {
    const wrapper = mountCell(CUSTOM)
    const event = pressKey(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).not.toBe(selectOf(wrapper))
  })

  it('a not-assigned cell has no select to open', () => {
    const wrapper = mountCell(NONE)
    const event = pressKey(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(false)
    expect(selectOf(wrapper)).toBeNull()
  })

  it('an unavailable column claims nothing — the disabled controls stay put', () => {
    const wrapper = mountCell(MAIN, 'unavailable')
    const event = pressKey(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).not.toBe(selectOf(wrapper))
  })

  it('Enter on the eye button keeps its native activation (the guard)', () => {
    const wrapper = mountCell(MAIN)
    const event = pressKey(wrapper.find('.cell-icon--eye').element)
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).not.toBe(selectOf(wrapper))
  })
})
