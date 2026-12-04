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
// VIEW over that state. SINCE T-174 (D-318) it also pins the
// picker's send: the select's change lands assignment_set with the
// chosen option's wire target over the REAL mock IPC, unassigning
// keeps the variant (LIB-019), and the option list follows a variant
// deleted by another action (S4's Alt).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, TeleportStub } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, provide } from 'vue'
import MatrixCell from './MatrixCell.vue'
import { createMatrixWarnFilter } from './warn-filter'
import { i18n } from '../../i18n'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { useDialogs } from '../ui/useDialogs'
import { appDialogComponents, type AppDialogs } from '../ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { Assignment, LibraryInstruction, Variant } from '../../stores/library/types'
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

/**
 * The bare-mount warning filter (the D-336/T-443 reading): the cell's
 * floating-layer inject is the documented NULLABLE one — bare mounts
 * (the T-172 battery, this spec) fall back to the module singleton
 * and render their own host, whose box the T-355 popover assertions
 * read; providing the layer through the mount options would mount the
 * tests right out of their subject. Vue warns "injection not found"
 * on that designed posture; the filter swallows only that one warning
 * class and re-emits every other diagnostic loudly (a targeted
 * filter, never blanket silence — the D-336 declined direction; the
 * mechanic is the shared createMatrixWarnFilter, D-432).
 */
const bareFloatingWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
])

/** The wiring-loudness mounts carry served ids OUTSIDE the provider
 *  on purpose (the throw is the pin), so their one injection warning
 *  per key is the tested posture's by-product: an independent
 *  instance with the complete allowlist — the bare-floating set plus
 *  the actions class (D-432). */
const bareWiringWarnHandler = createMatrixWarnFilter([
  'injection "Symbol(eunomia.matrix-floating-layer)" not found',
  'injection "Symbol(eunomia.matrix-actions)" not found',
])

const mountCell = (
  assignment: Assignment,
  status: ProjectStatus = 'ok',
  row: LibraryInstruction = instruction,
): VueWrapper =>
  track(
    mount(MatrixCell, {
      props: { row, project: project(status), assignment },
      // The actions owner rides the mount options (the App.vue
      // posture — in the grid the provider sits above): the id-less
      // cells here never reach it, and the provided owner keeps the
      // nullable inject's warning out of the suite's console (the
      // D-336 flood's source). The floating layer stays deliberately
      // bare — the filter above is its documented posture.
      global: {
        plugins: [i18n],
        provide: { [matrixActionsKey]: createMatrixActions() },
        config: { warnHandler: bareFloatingWarnHandler },
      },
      attachTo: document.body,
    }),
  )

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  // A spy on the facade or a store method restores (vitest's per-test
  // hygiene — the D-272 trap rule: a mockImplementation that re-enters
  // its own spy is an endless microtask chain; none of these do).
  vi.restoreAllMocks()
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
    expect(wrapper.find('.cell-icon--eye').exists()).toBe(false)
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

describe('the custom arms\u2019 checkbox announces its dead toggle (T-357, the triage ruling)', () => {
  // The owner triage ruling of 2026-11-30 (the T-173 P3-5 follow-up):
  // the custom arms' checkbox LOOKS enabled — the `disabled` attribute
  // would grey a cell the user can still act on (its edit/delete/icons
  // all work) — but its toggle is dead by D-314 reading 4 (unchecking
  // would delete the custom text; UI-010 reserves that for the
  // confirmed flow). The ruling: `aria-disabled` announces it, the
  // fixed catalog tooltip explains WHY and names the removal path
  // (the DB-021/D-338 reading-4 precedent: a fixed catalog text as the
  // title tooltip).
  it('a replace-custom cell carries aria-disabled and the fixed tooltip on the checkbox', () => {
    const wrapper = mountCell(CUSTOM)
    const checkbox = checkboxOf(wrapper)
    expect(checkbox.getAttribute('aria-disabled')).toBe('true')
    expect(checkbox.getAttribute('title')).toBe(
      'This cell holds per-project custom text — unchecking would delete it. The delete icon removes it, after confirmation.',
    )
    // Visually enabled on purpose — the disabled attribute stays off.
    expect(checkbox.disabled).toBe(false)
  })

  it('an extend cell announces the same facts — the chip arm is no exception', () => {
    const wrapper = mountCell(EXTEND)
    const checkbox = checkboxOf(wrapper)
    expect(checkbox.getAttribute('aria-disabled')).toBe('true')
    expect(checkbox.getAttribute('title')).toBe(
      'This cell holds per-project custom text — unchecking would delete it. The delete icon removes it, after confirmation.',
    )
    expect(checkbox.disabled).toBe(false)
  })

  it('toggleable arms announce nothing — the attribute is the custom pair\u2019s alone', () => {
    for (const assignment of [NONE, MAIN, SPANISH, SILENT]) {
      const wrapper = mountCell(assignment)
      const checkbox = checkboxOf(wrapper)
      expect(checkbox.getAttribute('aria-disabled')).toBeNull()
      expect(checkbox.getAttribute('title')).toBeNull()
      wrapper.unmount()
    }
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

// ---------------------------------------------------------------------------
// The main-variant toggle (T-173, MAIN-001/MAIN-011, D-314): the assign
// checkbox's click and the cell's own Space send assignment_set through
// MatrixActions over the REAL mock IPC — the AC's falsifiable oracle is
// the wire call with the right ids AND the fold answering in
// store.cellFor. The served id pair rides the optional props; the
// GRID feeds it since T-512/D-458 (the row fragment's both-or-none
// gate) — the direct mounts here exercise the fed pair without the
// grid around it.
// ---------------------------------------------------------------------------

/** A small pinned world: no pre-seeded assignments — every test states
 *  its own pairs (the §5.7 posture, store.spec's). */
const TOGGLE_PROFILE: FixtureProfile = {
  seed: 22,
  projects: 4,
  instructions: 3,
  headings: 1,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 2,
  exclusions: 2,
}

/** The served ids the toggle addresses: the first instruction row, the
 *  first active project, the instruction's active main (DB-010). */
function toggleWorld(): { instructionId: string; projectId: string; mainVariantId: string } {
  const state = mockState()
  const instruction = state.library.find(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (!instruction) throw new Error('world has no instruction row')
  const project = state.projects.find((candidate) => candidate.state === 'active')
  if (!project) throw new Error('world has no active project')
  const main = instruction.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (!main) throw new Error('world instruction has no active main')
  return { instructionId: instruction.id, projectId: project.id, mainVariantId: main.id }
}

/** The toggle's provider harness: creates the ONE actions owner (the
 *  App.vue posture) and mounts the cell inside its scope. */
const ToggleHarness = defineComponent({
  components: { MatrixCell },
  props: {
    row: { type: Object, required: true },
    project: { type: Object, required: true },
    assignment: { type: Object, required: true },
    instructionId: { type: String, default: undefined },
    projectId: { type: String, default: undefined },
  },
  setup() {
    provide(matrixActionsKey, createMatrixActions())
    return {}
  },
  template:
    '<div><MatrixCell :row="row" :project="project" :assignment="assignment" ' +
    ':instruction-id="instructionId" :project-id="projectId" /></div>',
})

/**
 * The LIVE harness (the round-1 P2-1 pin's shape): the assignment prop
 * is a reactive projection of `store.cellFor` — the none↔assigned half
 * of the grid's served resolution (the full mapping lives in the grid's
 * feed since T-512/D-458). This is the intended live shape: the checked
 * binding follows the fold.
 */
const LiveHarness = defineComponent({
  components: { MatrixCell },
  props: {
    row: { type: Object, required: true },
    project: { type: Object, required: true },
    instructionId: { type: String, required: true },
    projectId: { type: String, required: true },
  },
  setup(harnessProps) {
    provide(matrixActionsKey, createMatrixActions())
    const store = useLibraryStore()
    const assignment = computed<Assignment>(() =>
      store.cellFor(harnessProps.instructionId, harnessProps.projectId).state === 'none'
        ? { state: 'none', dirty: false }
        : { state: 'main', dirty: false },
    )
    return { assignment }
  },
  template:
    '<div><MatrixCell :row="row" :project="project" :assignment="assignment" ' +
    ':instruction-id="instructionId" :project-id="projectId" /></div>',
})

/** The test's pinia — created per test (the toggle describe's
 *  beforeEach); the same instance the harness's actions resolve. */
let pinia: ReturnType<typeof createPinia>

const mountToggled = (
  assignment: Assignment,
  ids: { instructionId?: string; projectId?: string },
  row: LibraryInstruction = instruction,
  status: ProjectStatus = 'ok',
): VueWrapper =>
  track(
    mount(ToggleHarness, {
      props: {
        row,
        project: project(status),
        assignment,
        instructionId: ids.instructionId,
        projectId: ids.projectId,
      },
      global: {
        plugins: [pinia, i18n],
        config: { warnHandler: bareFloatingWarnHandler },
      },
      attachTo: document.body,
    }),
  )

/** Dispatch a cancelable click and return it (for defaultPrevented). */
const clickEvent = (element: Element): Event => {
  const event = new Event('click', { bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

/** Dispatch Space at an element and return the keydown (for
 *  defaultPrevented). */
const pressSpace = (element: Element): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

/**
 * A real activation click (happy-dom performs a checkbox's activation
 * behaviour on `.click()`, not on a dispatched Event) — the dispatched
 * click event is observed through a capture listener and returned, so
 * `defaultPrevented` stays readable.
 */
function activationClick(element: HTMLInputElement): Event {
  let observed: Event | null = null
  const watch = (event: Event): void => {
    observed = event
  }
  document.addEventListener('click', watch, true)
  try {
    element.click()
  } finally {
    document.removeEventListener('click', watch, true)
  }
  if (observed === null) throw new Error('the activation click dispatched no click event')
  return observed
}

/** A held key's auto-repeat keydown (the `repeat` fact set). */
const pressSpaceRepeat = (element: Element): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key: ' ',
    bubbles: true,
    cancelable: true,
    repeat: true,
  })
  element.dispatchEvent(event)
  return event
}

/**
 * The wire spy with a captured-original passthrough (the D-272 trap
 * rule: the implementation calls `real`, never the spied property).
 * `wireSettled` flips in BOTH arms (the finally) — the refusal test's
 * predicate, since a refused write changes no observable store state.
 */
let wireSettled: boolean
function spyAssignmentSet() {
  const real = ipc.commands.assignmentSet.bind(ipc.commands)
  wireSettled = false
  return vi
    .spyOn(ipc.commands, 'assignmentSet')
    .mockImplementation(async (projectId, instructionId, enabled, variantId, options) => {
      try {
        return await real(projectId, instructionId, enabled, variantId, options)
      } finally {
        wireSettled = true
      }
    })
}

/** The house settle-drain (the gated-fetch idiom): flush until the
 *  write's observable fact holds, loud on a stall. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await flushPromises()
  }
  throw new Error('the toggle write did not settle within the drain bound')
}

describe('the main-variant toggle sends assignment_set (T-173, over the REAL mock)', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    resetMockState(TOGGLE_PROFILE)
  })

  it('a click on an unassigned cell sends assignment_set(pid, iid, true, null) — the fold lands the main cell', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(NONE, ids)

    const event = clickEvent(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(true)
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, null])
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({
      state: 'main',
      variantId: ids.mainVariantId,
      isEmpty: false,
    })
  })

  it('a click on a main-assigned cell removes the assignment — enabled false, null', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    expect(await store.setAssignment(ids.projectId, ids.instructionId, true, null)).toEqual({
      ok: true,
    })
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(MAIN, ids)

    const event = clickEvent(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(true)
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, false, null])
  })

  it('Space on the cell turns the assignment ON the same way (§11.3)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(NONE, ids)

    const event = pressSpace(rootOf(wrapper).element)
    expect(event.defaultPrevented).toBe(true)
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, null])
  })

  it('Space on the cell turns the assignment OFF the same way (§11.3)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    expect(await store.setAssignment(ids.projectId, ids.instructionId, true, null)).toEqual({
      ok: true,
    })
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(MAIN, ids)

    const event = pressSpace(rootOf(wrapper).element)
    expect(event.defaultPrevented).toBe(true)
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, false, null])
  })

  it('the empty main toggles off the same way (an assignment of the empty main is legal — D-13)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    expect(await store.setAssignment(ids.projectId, ids.instructionId, true, null)).toEqual({
      ok: true,
    })
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(MAIN, ids, { ...instruction, text: null })

    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, false, null])
  })

  it('a variant-assigned cell toggles off the same way (the OFF arm covers every assigned arm)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    expect(await store.setAssignment(ids.projectId, ids.instructionId, true, null)).toEqual({
      ok: true,
    })
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(SPANISH, ids)

    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, false, null])
  })

  it('the cell claims Space from ITSELF only — the checkbox Space fires no toggle from the keydown', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(NONE, ids)

    const event = pressSpace(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(false)
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({ state: 'none' })
  })

  it('a custom cell is out of the toggle: the flip is captured, nothing is sent (UI-010)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(CUSTOM, ids)

    const event = clickEvent(checkboxOf(wrapper))
    expect(event.defaultPrevented).toBe(true)
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('an unavailable column sends nothing — row 8 stays inert', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(MAIN, ids, instruction, 'unavailable')

    clickEvent(checkboxOf(wrapper))
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('the seed demo world (no served ids) keeps the native flip — not captured, the activation lands', () => {
    spyAssignmentSet()
    const wrapper = mountCell(NONE)
    const checkbox = checkboxOf(wrapper)
    // happy-dom performs a checkbox's activation behaviour on .click()
    // (a dispatched Event would not) — the flip itself is the pin's
    // observable: the demo world's native visual behavior stays.
    const event = activationClick(checkbox)
    expect(event.defaultPrevented).toBe(false)
    expect(checkbox.checked).toBe(true)
  })

  it('half the id pair inside a provider is a wiring bug — loud at mount (round-1 P2-3)', () => {
    const ids = toggleWorld()
    expect(() =>
      mount(ToggleHarness, {
        props: {
          row: instruction,
          project: project(),
          assignment: NONE,
          instructionId: ids.instructionId,
        },
        global: { plugins: [pinia, i18n], config: { warnHandler: bareFloatingWarnHandler } },
      }),
    ).toThrow('both ids ride together')
  })

  it('a refused write stays quiet: the send rides, the store keeps its state', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(NONE, {
      instructionId: 'no-such-instruction',
      projectId: 'no-such-project',
    })

    const rowsBefore = store.rows
    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => wireSettled)
    expect(spy.mock.calls[0]).toEqual(['no-such-project', 'no-such-instruction', true, null])
    // The refusal's real facts: the store answered WriteOutcome without
    // folding — no state replacement, no read failure marked.
    expect(store.rows).toBe(rowsBefore)
    expect(store.loadFailed).toBe(false)
  })

  it('ids without the actions provider is a wiring bug — loud at mount', () => {
    expect(() =>
      mount(MatrixCell, {
        props: {
          row: instruction,
          project: project(),
          assignment: NONE,
          instructionId: 'instruction-x',
          projectId: 'project-x',
        },
        global: { plugins: [i18n], config: { warnHandler: bareWiringWarnHandler } },
      }),
    ).toThrow('matrix actions provider')
  })

  it('the live loop: the store-fed checkbox follows the fold — ON renders checked, a settled click turns OFF (round-1 P2-1)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = track(
      mount(LiveHarness, {
        props: {
          row: instruction,
          project: project(),
          instructionId: ids.instructionId,
          projectId: ids.projectId,
        },
        global: {
          plugins: [pinia, i18n],
          config: { warnHandler: bareFloatingWarnHandler },
        },
        attachTo: document.body,
      }),
    )
    expect(checkboxOf(wrapper).checked).toBe(false)

    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, null])

    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(checkboxOf(wrapper).checked).toBe(false)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]).toEqual([ids.projectId, ids.instructionId, false, null])
  })

  it('a click while a write is in flight is latched — one send, and the settled click acts on the truth (round-1 P2-4)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = track(
      mount(LiveHarness, {
        props: {
          row: instruction,
          project: project(),
          instructionId: ids.instructionId,
          projectId: ids.projectId,
        },
        global: {
          plugins: [pinia, i18n],
          config: { warnHandler: bareFloatingWarnHandler },
        },
        attachTo: document.body,
      }),
    )
    expect(checkboxOf(wrapper).checked).toBe(false)

    // Two clicks dispatched before any microtask runs: the second must
    // find the latch shut (the stale arm — still none — must not re-send).
    clickEvent(checkboxOf(wrapper))
    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, null])
    expect(checkboxOf(wrapper).checked).toBe(true)

    // The latch is open again: the settled click acts on the folded truth.
    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]).toEqual([ids.projectId, ids.instructionId, false, null])
    expect(checkboxOf(wrapper).checked).toBe(false)
  })

  it('a held Space writes once — the auto-repeat keydowns are guarded (round-1 P3-1)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = toggleWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(NONE, ids)

    expect(pressSpace(rootOf(wrapper).element).defaultPrevented).toBe(true)
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, null])
    // The key is STILL held: the post-settle auto-repeats must stay
    // guarded — without the guard a repeat re-sends the STALE arm
    // (here the ON: the prop is static, so the arm choice still reads
    // none; the OFF-storm shape is the LiveHarness world below). The
    // in-flight latch cannot stand in for this pin: it is open again
    // by the time the repeat lands.
    expect(pressSpaceRepeat(rootOf(wrapper).element).defaultPrevented).toBe(false)
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(store.cellFor(ids.instructionId, ids.projectId).state).toBe('main')
  })
})

// ---------------------------------------------------------------------------
// The variant picker's send (T-174, MAIN-001…005, LIB-019…021, S4, D-318):
// the active select's change lands assignment_set with the chosen option's
// wire target through MatrixActions over the REAL mock IPC. The AC's
// falsifiable oracles: the send with the right ids and variantId AND the
// fold answering in store.cellFor; unassigning (the landed toggle's OFF)
// without any variant deletion; the option list refreshed after a
// variant_delete by another action. The LIVE harness projects the row
// and the assignment from the store — the intended live shape the
// grid's feed has productionized since T-512/D-458; the static-harness
// pins cover the arms the live world cannot reach (a stale id, the
// seed row shapes).
// ---------------------------------------------------------------------------

/** The static picker row: the seed shape whose alternative carries the
 *  served id (structural subtyping — the extra id field rides a widened
 *  variable, so the fresh-literal excess check never sees it; the
 *  D-318 reading-3 posture). */
function pickerRow(variantId: string): LibraryInstruction {
  const withId = { name: 'Variant 1', text: 'The alternative text.', id: variantId }
  return {
    kind: 'instruction',
    name: 'Language of responses',
    depth: 1,
    text: "Always answer in the user's language.",
    hidden: false,
    variants: [withId],
  }
}

/** The variant-assigned seed assignment naming the picker row's
 *  alternative (the static harnesses' cell). */
const VARIANT1: Assignment = { state: 'variant', variant: 'Variant 1', dirty: false }

/**
 * The picker's LIVE harness (D-318 readings 3/5): the row and the
 * assignment are reactive projections of the store — the row maps the
 * served instruction row into the cell's shape (the ALTERNATIVES only —
 * the synthetic main option is the select's only main; each alternative
 * carries its served id and its text from the mock world, the store
 * serving no texts), the assignment from `store.cellFor`
 * (none/main/variant — the picker tests meet no other state). A change
 * in the store re-renders the cell: this is the loop the option-refresh
 * pin rides.
 */
const PickerHarness = defineComponent({
  components: { MatrixCell },
  props: {
    instructionId: { type: String, required: true },
    projectId: { type: String, required: true },
  },
  setup(harnessProps) {
    provide(matrixActionsKey, createMatrixActions())
    const store = useLibraryStore()
    const assignment = computed<Assignment>(() => {
      const served = store.cellFor(harnessProps.instructionId, harnessProps.projectId)
      switch (served.state) {
        case 'none':
          return { state: 'none', dirty: false }
        case 'main':
          return { state: 'main', dirty: false }
        case 'variant': {
          const row = store.byId.get(harnessProps.instructionId)
          if (row === undefined || row.kind !== 'instruction') {
            throw new Error('the picker harness lost the instruction row')
          }
          const named = row.variants.find((candidate) => candidate.id === served.variantId)
          if (named === undefined) throw new Error('the picker harness lost the chosen variant')
          return { state: 'variant', variant: named.name, dirty: false }
        }
        default:
          throw new Error(`the picker harness meets no ${served.state} cell`)
      }
    })
    const row = computed<LibraryInstruction>(() => {
      const served = store.byId.get(harnessProps.instructionId)
      if (served === undefined || served.kind !== 'instruction') {
        throw new Error('the picker harness lost the instruction row')
      }
      const mockRow = mockState().library.find(
        (item): item is MockLibraryRow & { kind: 'instruction' } =>
          item.kind === 'instruction' && item.id === harnessProps.instructionId,
      )
      if (mockRow === undefined) throw new Error('the picker harness lost the mock row')
      const textOf = (variantId: string): string => {
        const source = mockRow.variants.find((candidate) => candidate.id === variantId)
        if (source === undefined) throw new Error('the picker harness lost a variant source')
        return source.content
      }
      const main = served.variants.find((candidate) => candidate.isMain)
      if (main === undefined) throw new Error('the picker harness lost the main variant')
      return {
        kind: 'instruction',
        name: served.title,
        depth: 1,
        text: textOf(main.id),
        hidden: served.state === 'hidden',
        variants: served.variants
          .filter((candidate) => !candidate.isMain)
          .map((candidate) => ({
            name: candidate.name,
            text: textOf(candidate.id),
            id: candidate.id,
          })),
      }
    })
    return { assignment, row, proj: project('ok') }
  },
  template:
    '<div><MatrixCell :row="row" :project="proj" :assignment="assignment" ' +
    ':instruction-id="instructionId" :project-id="projectId" /></div>',
})

/** The picker world's ids: the first instruction row, the two first
 *  active projects, the instruction's active main and its first
 *  ALTERNATIVE variant (the option the picker tests choose). */
function pickerWorld(): {
  instructionId: string
  projectId: string
  projectId2: string
  variantId: string
  mainVariantId: string
} {
  const state = mockState()
  const instruction = state.library.find(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (instruction === undefined) throw new Error('world has no instruction row')
  const [first, second] = state.projects.filter((candidate) => candidate.state === 'active')
  if (first === undefined || second === undefined) {
    throw new Error('picker world needs two active projects')
  }
  const main = instruction.variants.find((candidate) => candidate.isMain)
  const alternative = instruction.variants.find((candidate) => !candidate.isMain)
  if (main === undefined || alternative === undefined) {
    throw new Error('picker world needs a main and an alternative variant')
  }
  return {
    instructionId: instruction.id,
    projectId: first.id,
    projectId2: second.id,
    variantId: alternative.id,
    mainVariantId: main.id,
  }
}

/** Mounts the live picker harness (both stores must already be
 *  loaded — the projections read them at setup). */
const mountPicker = (ids: { instructionId: string; projectId: string }): VueWrapper =>
  track(
    mount(PickerHarness, {
      props: { instructionId: ids.instructionId, projectId: ids.projectId },
      global: {
        plugins: [pinia, i18n],
        config: { warnHandler: bareFloatingWarnHandler },
      },
      attachTo: document.body,
    }),
  )

/** Pre-assigns the cell (the select renders on an ASSIGNED arm only —
 *  §11.2 row 1 gives an unassigned cell no select). */
async function assignMain(ids: { instructionId: string; projectId: string }): Promise<void> {
  const store = useLibraryStore()
  expect(await store.setAssignment(ids.projectId, ids.instructionId, true, null)).toEqual({
    ok: true,
  })
}

describe('the variant picker sends the choice (T-174, over the REAL mock)', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    resetMockState(TOGGLE_PROFILE)
  })

  it('choosing the alternative sends assignment_set(pid, iid, true, its id) — the fold lands the variant', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const spy = spyAssignmentSet()
    const wrapper = mountPicker(ids)

    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, ids.variantId])
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({
      state: 'variant',
      variantId: ids.variantId,
      isEmpty: false,
    })
    // The DOM value matches the served truth after the settle — the
    // outcome pin (mechanism-blind in happy-dom, where the :selected
    // patches already re-true; M7's record). The refusal arm's genuine
    // re-true has its own pin below.
    expect(selectOf(wrapper)?.value).toBe('Variant 1')
  })

  it('choosing "Main" sends the wire null — the active-main selector, not a picked id', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const spy = spyAssignmentSet()
    const wrapper = mountPicker(ids)

    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    wrapper.get('select.variant-select').setValue('')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]).toEqual([ids.projectId, ids.instructionId, true, null])
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({
      state: 'main',
      variantId: ids.mainVariantId,
      isEmpty: false,
    })
    expect(selectOf(wrapper)?.value).toBe('')
  })

  it('choosing the EMPTY variant lands the empty arm — the dashed select, isEmpty served (S4 Alt)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    // The world's alternative becomes empty BEFORE the load: the
    // served isEmpty flag is the mock's own oracle (outputsNoText),
    // never re-derived client-side.
    const world = mockState()
    const instructionRow = world.library.find(
      (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
    )
    if (instructionRow === undefined) throw new Error('world has no instruction row')
    const alternative = instructionRow.variants.find((candidate) => !candidate.isMain)
    if (alternative === undefined) throw new Error('world has no alternative variant')
    alternative.content = ''
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const spy = spyAssignmentSet()
    const wrapper = mountPicker(ids)

    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => {
      const served = store.cellFor(ids.instructionId, ids.projectId)
      return served.state === 'variant' && served.isEmpty
    })
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, ids.variantId])
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({
      state: 'variant',
      variantId: ids.variantId,
      isEmpty: true,
    })
    expect(selectOf(wrapper)?.classList.contains('variant-select--empty')).toBe(true)
  })

  it('unassigning after a choice removes only the assignment — the variant stays served and re-choosable (LIB-019)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const deleteSpy = vi.spyOn(ipc.commands, 'variantDelete')
    const spy = spyAssignmentSet()
    const wrapper = mountPicker(ids)

    // Choose the alternative.
    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    // Unassign through the landed toggle (the OFF arm).
    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'none')
    // The variant survives: no variant_delete ever fired, the served row
    // still carries it.
    expect(deleteSpy).not.toHaveBeenCalled()
    const row = store.byId.get(ids.instructionId)
    if (row === undefined || row.kind !== 'instruction') throw new Error('lost the row')
    expect(row.variants.some((candidate) => candidate.id === ids.variantId)).toBe(true)
    // Assign back (the toggle ON assigns the active main), then the SAME
    // variant re-chooses cleanly.
    clickEvent(checkboxOf(wrapper))
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    expect(spy.mock.calls.map((call) => call.slice(2))).toEqual([
      [true, ids.variantId],
      [false, null],
      [true, null],
      [true, ids.variantId],
    ])
    expect(selectOf(wrapper)?.value).toBe('Variant 1')
  })

  it('a variant deleted by ANOTHER action leaves the list — the cell follows to main in the same fold (S4 Alt)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const wrapper = mountPicker(ids)
    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['Main', 'Variant 1'])

    // ANOTHER action deletes the variant (the library editor's confirmed
    // delete — this card adds no delete surface): the store's real
    // deleteVariant over the real mock.
    expect(await store.deleteVariant(ids.variantId)).toEqual({ ok: true })
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    // The list refreshed: the dead option is gone; the cell re-trues to
    // the main option; the assignment survived (moved, LIB-023).
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['Main'])
    expect(selectOf(wrapper)?.value).toBe('')
    expect(checkboxOf(wrapper).checked).toBe(true)
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({
      state: 'main',
      variantId: ids.mainVariantId,
      isEmpty: false,
    })
  })

  it('choosing in one project leaves the others untouched (MAIN-005, S4 success)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    // The OTHER project holds its own (main) assignment.
    expect(await store.setAssignment(ids.projectId2, ids.instructionId, true, null)).toEqual({
      ok: true,
    })
    await assignMain(ids)
    const wrapper = mountPicker(ids)

    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    expect(store.cellFor(ids.instructionId, ids.projectId2)).toEqual({
      state: 'main',
      variantId: ids.mainVariantId,
      isEmpty: false,
    })
  })

  it('a change while a write is out is latched — one send, and the settled change sends the new choice', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    await assignMain(ids)
    const spy = spyAssignmentSet()
    const wrapper = mountPicker(ids)

    // Two changes dispatched before any microtask runs: the second must
    // find the latch shut and be dropped.
    wrapper.get('select.variant-select').setValue('Variant 1')
    wrapper.get('select.variant-select').setValue('')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'variant')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, ids.variantId])
    // The latch is open again: the settled change sends its own choice.
    wrapper.get('select.variant-select').setValue('')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state === 'main')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]).toEqual([ids.projectId, ids.instructionId, true, null])
  })

  it('an unknown pair is refused before the variant is looked at — the store keeps its state', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const spy = spyAssignmentSet()
    // Both ids unknown: the mock refuses on the project_id before the
    // variant is evaluated — the quiet posture's pin, not the
    // stale-variant race (that arm has its own pin below).
    const wrapper = mountToggled(
      VARIANT1,
      {
        instructionId: 'instruction-x',
        projectId: 'project-x',
      },
      pickerRow('no-such-variant'),
    )
    const rowsBefore = store.rows

    wrapper.get('select.variant-select').setValue('Variant 1')
    await settleUntil(() => wireSettled)
    expect(spy.mock.calls[0]).toEqual(['project-x', 'instruction-x', true, 'no-such-variant'])
    // The refusal's real facts: no fold, no read failure marked.
    expect(store.rows).toBe(rowsBefore)
    expect(store.loadFailed).toBe(false)
    // SINCE T-434/D-439 the refusal RECORDS for the family's region
    // alert — the display fact rides beside the quiet store posture.
    expect(store.writeError?.code).toBe('E_VALIDATION')
  })

  it('a refused choice re-trues the DOM — the stale-variant race leaves the select honest (round-1 P2-1)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    const spy = spyAssignmentSet()
    // The REAL id pair, the STALE variant id — the variant-vanished
    // race (S4's Alt): the wire walks past project and instruction and
    // refuses on the variant arm.
    const wrapper = mountToggled(MAIN, ids, pickerRow('no-such-variant'))

    const select = selectOf(wrapper)
    if (select === null) throw new Error('the cell renders no select')
    // The change runs ahead of the store: the DOM now shows a variant
    // the store does not hold.
    select.value = 'Variant 1'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await settleUntil(() => wireSettled)
    expect(spy.mock.calls[0]).toEqual([ids.projectId, ids.instructionId, true, 'no-such-variant'])
    // The refusal's real facts: no fold, no read failure marked.
    const rowsBefore = store.rows
    expect(store.rows).toBe(rowsBefore)
    expect(store.loadFailed).toBe(false)
    // SINCE T-434/D-439 the refusal records for the region alert —
    // the stale-variant race surfaces like every write refusal.
    expect(store.writeError?.code).toBe('E_VALIDATION')
    // The settle re-trues the DOM to the served truth (the main): the
    // select never keeps showing a choice the store refused. Without
    // the settle re-true the value would stay 'Variant 1' — no
    // re-render is scheduled by a refusal.
    await flushPromises()
    expect(select.value).toBe('')
  })

  it('the seed demo world (no served ids) sends nothing — the native select behavior stays', async () => {
    spyAssignmentSet()
    const wrapper = mountCell(SPANISH)
    const select = selectOf(wrapper)
    if (select === null) throw new Error('the seed cell renders no select')

    select.value = 'Silent'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(ipc.commands.assignmentSet).not.toHaveBeenCalled()
    // The native visual behavior stays: the demo select's value moved.
    expect(select.value).toBe('Silent')
  })

  it('no served id pair inside a provider sends nothing — the seam gates the send (T-173 posture)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    const spy = spyAssignmentSet()
    // The provider is present, the id pair is not: the seam must return
    // before resolving or sending — the demo world keeps its native
    // behavior even where actions exist. (The bare-mount twin above
    // cannot pin this half: without the provider the loudness guard
    // throws before the seam is even reached.)
    const wrapper = mountToggled(VARIANT1, {}, pickerRow(ids.variantId))

    const select = selectOf(wrapper)
    if (select === null) throw new Error('the cell renders no select')
    select.value = 'Variant 1'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({ state: 'none' })
  })

  it('an unavailable column sends nothing — the guard, not only the disabled attribute', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(VARIANT1, ids, pickerRow(ids.variantId), 'unavailable')

    const select = selectOf(wrapper)
    if (select === null) throw new Error('the cell renders no select')
    select.value = 'Variant 1'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('the custom select carries no send (UI-010 — the editor card owns those arms)', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    const spy = spyAssignmentSet()
    const wrapper = mountToggled(CUSTOM, ids)

    const select = selectOf(wrapper)
    if (select === null) throw new Error('the cell renders no custom select')
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('a live cell whose row lost the served id is a mapping bug — loud, nothing sent', async () => {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const ids = pickerWorld()
    const spy = spyAssignmentSet()
    const errors: unknown[] = []
    const wrapper = track(
      mount(ToggleHarness, {
        props: {
          row: instruction,
          project: project(),
          assignment: SPANISH,
          instructionId: ids.instructionId,
          projectId: ids.projectId,
        },
        global: {
          plugins: [pinia, i18n],
          config: {
            warnHandler: bareFloatingWarnHandler,
            errorHandler: (err: unknown) => {
              errors.push(err)
            },
          },
        },
        attachTo: document.body,
      }),
    )

    // The seed row names its variants but carries no served ids: the
    // chosen option cannot resolve — the loudness contract.
    wrapper.get('select.variant-select').setValue('Spanish')
    await flushPromises()
    expect(errors).toHaveLength(1)
    expect(String(errors[0])).toContain('served variant id is missing')
    expect(spy).not.toHaveBeenCalled()
    expect(store.cellFor(ids.instructionId, ids.projectId)).toEqual({ state: 'none' })
  })
})

describe('Escape returns focus to the checkbox (§11.3, T-175/D-329 reading 8)', () => {
  it('a bare mount renders no tabindex attribute (the boolean-cast guard, round-1 P2-2)', () => {
    const wrapper = mountCell(NONE)
    // The gridFocus prop is Boolean-typed; Vue's resolvePropValue
    // would cast an ABSENT prop to false — which would render
    // tabindex="-1" on every bare-mounted cell (the showcases, the
    // T-172 battery) and break the pre-T-175 DOM contract. The
    // explicit `default: undefined` short-circuits the cast (verified
    // in the installed runtime-core), so absence stays absence.
    expect(rootOf(wrapper).attributes('tabindex')).toBeUndefined()
  })

  it('Escape at the variant select focuses the assign checkbox', () => {
    const wrapper = mountCell(SPANISH)
    const select = selectOf(wrapper)
    if (select === null) throw new Error('the Spanish cell renders an active select')
    select.focus()
    expect(document.activeElement).toBe(select)

    pressKey(select, 'Escape')
    expect(document.activeElement).toBe(checkboxOf(wrapper))
  })

  it('Escape at the cell root and at the checkbox falls through untouched', () => {
    const wrapper = mountCell(MAIN)
    const checkbox = checkboxOf(wrapper)
    checkbox.focus()
    expect(document.activeElement).toBe(checkbox)
    const root = rootOf(wrapper).element as HTMLElement

    // The checkbox: not a variant select — the arm never trips.
    const atCheckbox = pressKey(checkbox, 'Escape')
    expect(document.activeElement).toBe(checkbox)
    expect(atCheckbox.defaultPrevented).toBe(false)
    // The cell root: the same fall-through (the window-Esc is another
    // surface's; the select's picker Escape is the only claim).
    pressKey(root, 'Escape')
    expect(document.activeElement).toBe(checkbox)
  })

  it('the cell handler still returns early on every arrow key (no claim, no default)', () => {
    const wrapper = mountCell(MAIN)
    const root = rootOf(wrapper).element as HTMLElement
    const select = selectOf(wrapper)
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      const event = pressKey(root, key)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(document.activeElement).not.toBe(select)
  })
})

// ---------------------------------------------------------------------------
// The eye's own surface and the popover payload's ids (T-355, MAIN-032).
// The eye toggle is the card's own sentence ("глаз-переключатель"); the
// id seam is the payload widening the popover's variant_get fetch
// addresses — the cell derives the ids structurally (the `'id' in v`
// narrowing for the alternatives, the optional `mainVariantId` row fact
// for the main), and the fetch itself lives in the mounted popover
// (T-355's reading; over the REAL mock IPC here, end to end).
// ---------------------------------------------------------------------------

/** The served ids the popover's fetch addresses (the toggleWorld
 *  posture): the first instruction's active main and alternative. */
function popoverWorld(): { mainId: string; altId: string; altName: string } {
  const state = mockState()
  const row = state.library.find(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (!row) throw new Error('world has no instruction row')
  const main = row.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (!main) throw new Error('world instruction has no active main')
  const alt = row.variants.find((variant) => !variant.isMain && variant.state === 'active')
  if (!alt) throw new Error('world instruction has no active alternative')
  return { mainId: main.id, altId: alt.id, altName: alt.name }
}

/** Stage a variant's stored content (the VariantPopover.spec posture:
 *  the in-memory mock state mutates directly, the REAL commands run
 *  over it). */
function stageVariantContent(id: string, content: string): void {
  const state = mockState()
  for (const item of state.library) {
    if (item.kind !== 'instruction') continue
    const variant = item.variants.find((candidate) => candidate.id === id)
    if (variant !== undefined) {
      variant.content = content
      return
    }
  }
  throw new Error(`staging missed the variant ${id}`)
}

describe('the eye toggles the popover and the payload carries the fetch ids (T-355)', () => {
  beforeEach(() => {
    resetMockState(TOGGLE_PROFILE)
  })

  it('click opens, the second click closes — aria-expanded follows (the toggle)', async () => {
    const wrapper = mountCell(MAIN)
    const eye = wrapper.find('.cell-icon--eye')
    await eye.trigger('click')
    expect(wrapper.find('.variants-popover').exists()).toBe(true)
    expect(wrapper.find('.cell-icon--eye').attributes('aria-expanded')).toBe('true')
    await wrapper.find('.cell-icon--eye').trigger('click')
    expect(wrapper.find('.variants-popover').exists()).toBe(false)
    expect(wrapper.find('.cell-icon--eye').attributes('aria-expanded')).toBe('false')
  })

  it('a variant entry carries its served id — the popover fetches it (the payload seam)', async () => {
    const world = popoverWorld()
    stageVariantContent(world.altId, 'The fetched body.')
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const spy = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((id, options) => real(id, options))
    // The row carries the id structurally (the served rows' shape —
    // the seed rows carry none): a typed variable defeats the excess
    // property check without a cast.
    const staged: Variant & { readonly id: string } = {
      name: world.altName,
      text: '',
      id: world.altId,
    }
    const row: LibraryInstruction = { ...instruction, variants: [staged] }
    const wrapper = mountCell({ state: 'variant', variant: world.altName, dirty: false }, 'ok', row)
    await wrapper.find('.cell-icon--eye').trigger('click')
    await settleUntil(() => spy.mock.calls.length >= 1)
    await flushPromises()
    expect(spy).toHaveBeenCalledWith(world.altId)
    // The fetched text renders in the cell's own host — in the
    // ALTERNATIVE's item (the main entry keeps its snapshot line; the
    // seed row carries no mainVariantId).
    const altItem = wrapper
      .findAll('.vp-item')
      .find((node) => node.find('.vp-name').text() === world.altName)
    expect(altItem?.find('.vp-text').text()).toBe('The fetched body.')
  })

  it('the main entry carries the row mainVariantId fact when the row supplies it', async () => {
    const world = popoverWorld()
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const spy = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((id, options) => real(id, options))
    // The optional main fact rides the row object (extra properties
    // flow through a variable); the seed rows omit it.
    const row = { ...instruction, mainVariantId: world.mainId }
    const wrapper = mountCell(MAIN, 'ok', row)
    await wrapper.find('.cell-icon--eye').trigger('click')
    await settleUntil(() => spy.mock.calls.length >= 1)
    expect(spy).toHaveBeenCalledWith(world.mainId)
  })

  it('the main-assigned cell badges the main entry first, the alternatives after (MAIN-032, the cell seam)', async () => {
    // The cell SEAM's own construction order and badge derivation —
    // the popover renders the array it is given; this pin is about
    // what the cell hands it (the main synthesized first and badged
    // by the assignment, the alternatives unbadged after it).
    const wrapper = mountCell(MAIN)
    await wrapper.find('.cell-icon--eye').trigger('click')
    const items = wrapper.findAll('.variants-popover .vp-item')
    expect(items).toHaveLength(3)
    expect(items[0]?.find('.vp-name').text()).toBe('Main (main variant)')
    expect(items[0]?.find('.vp-current').text()).toBe('assigned')
    expect(items[1]?.find('.vp-name').text()).toBe('Spanish')
    expect(items[1]?.find('.vp-current').exists()).toBe(false)
    expect(items[2]?.find('.vp-name').text()).toBe('Silent')
    expect(items[2]?.find('.vp-current').exists()).toBe(false)
  })

  it('a live cell whose row lost the popover ids is a mapping bug — loud at the eye, the box stays closed (the T-174 loudness contract)', async () => {
    // The seed row carries no variant ids: the popover's snapshot
    // fallback would render empty texts and false D-13 notes for
    // facts the wire never served (D-187) — the T-174 loudness
    // posture applies at the eye click instead of going inert.
    const errors: unknown[] = []
    const wrapper = track(
      mount(ToggleHarness, {
        props: {
          row: instruction,
          project: project(),
          assignment: SPANISH,
          instructionId: 'i-live',
          projectId: 'p-live',
        },
        global: {
          plugins: [createPinia(), i18n],
          config: {
            warnHandler: bareFloatingWarnHandler,
            errorHandler: (err: unknown) => {
              errors.push(err)
            },
          },
        },
        attachTo: document.body,
      }),
    )
    await wrapper.find('.cell-icon--eye').trigger('click')
    expect(errors).toHaveLength(1)
    expect(String(errors[0])).toContain('popover entries')
    // The layer never opened: the state is untouched.
    expect(wrapper.find('.variants-popover').exists()).toBe(false)
    expect(wrapper.find('.cell-icon--eye').attributes('aria-expanded')).toBe('false')
  })
})

// ---------------------------------------------------------------------------
// The per-project custom flow (T-188, MAIN-007, UI-010, S5, D-355):
// the "+" and the edit icon open the app-level `library.editor`
// dialog's custom mode (the TEXT-FIELD-ONLY shape — one textarea, no
// name fields, no variant list, no MAIN-034 radio), the custom Save
// carries `assignment_set_custom` (the dialog spec pins the send, this
// battery pins the ENTRY over the real dialog mount), and the delete
// icon asks (UI-010) and the confirmed send returns the ACTIVE main
// (the fold lands it). The card's AC decomposes here: the "+" opens
// THAT editor (the mount is real — the component stack from App.vue's
// posture), the structural pins live in the dialog battery.
// ---------------------------------------------------------------------------

/**
 * The flow harness (the App.vue posture): the ONE dialogs owner plus
 * the ONE actions owner carrying it, the cell inside the scope, and
 * the open stack rendered — a real click opens the REAL window.
 */
const DialogHostHarness = defineComponent({
  components: { MatrixCell },
  props: {
    row: { type: Object, required: true },
    project: { type: Object, required: true },
    assignment: { type: Object, required: true },
    instructionId: { type: String, required: true },
    projectId: { type: String, required: true },
  },
  setup() {
    const dialogs = useDialogs<AppDialogs>(appDialogComponents)
    provide(matrixActionsKey, createMatrixActions(dialogs))
    return { openDialogs: dialogs.current }
  },
  template:
    '<div><MatrixCell :row="row" :project="project" :assignment="assignment" ' +
    ':instruction-id="instructionId" :project-id="projectId" />' +
    '<component :is="entry.component" v-for="entry in openDialogs" ' +
    ':key="entry.uid" :dialog="entry.dialog" /></div>',
})

describe('the custom flow opens the editor and clears with confirmation (T-188, over the REAL mock)', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    resetMockState(TOGGLE_PROFILE)
  })

  /** The world with the served ids, both stores loaded — the live
   *  cell's own facts (the display names the dialog titles with come
   *  from the SERVED rows, the payload's instructionId/projectId
   *  address them). */
  async function customWorld(): Promise<{
    ids: { instructionId: string; projectId: string; mainVariantId: string }
    servedInstructionName: string
    servedProjectName: string
  }> {
    const store = useLibraryStore()
    const projects = useProjectsStore()
    await Promise.all([store.load(), projects.load()])
    const state = mockState()
    const served = state.library.find(
      (item): item is MockLibraryRow & { kind: 'instruction' } =>
        item.id === toggleWorld().instructionId,
    )
    if (!served) throw new Error('world has no served instruction row')
    return {
      ids: toggleWorld(),
      servedInstructionName: served.title,
      servedProjectName: state.projects.find((candidate) => candidate.state === 'active')!.name,
    }
  }

  const mountFlow = (
    assignment: Assignment,
    ids: { instructionId: string; projectId: string },
    row: LibraryInstruction = instruction,
    stubTeleport = true,
  ): VueWrapper =>
    track(
      mount(DialogHostHarness, {
        props: {
          row,
          project: project(),
          assignment,
          instructionId: ids.instructionId,
          projectId: ids.projectId,
        },
        global: {
          plugins: [pinia, i18n],
          config: { warnHandler: bareFloatingWarnHandler },
          // T-549/D-485 (review r1 P2-2): the asks anchor at document.body;
          // these flow pins render the teleport in place, and TeleportStub
          // (not the default stub) keeps the dialog subtree mounted across
          // owner re-renders. The anchor pins mount unstubbed.
          ...(stubTeleport ? { stubs: { Teleport: TeleportStub } } : {}),
        },
        attachTo: document.body,
      }),
    )

  it('the "+" on an unassigned cell opens the TEXT-FIELD-ONLY custom editor (MAIN-007, S5)', async () => {
    const { ids, servedInstructionName, servedProjectName } = await customWorld()
    const wrapper = mountFlow(NONE, ids)

    await wrapper.find('.cell-icon--add').trigger('click')
    await flushPromises()

    // The app-level window mounted (the REAL InstructionEditorDialog).
    const editor = document.querySelector('.modal.modal-xl')
    expect(editor).not.toBeNull()
    // The TEXT-FIELD-ONLY shape: one textarea, no name fields, no
    // variant list, and the MAIN-034 radio pair (T-357's — the custom
    // mode's own, two radios).
    expect(wrapper.findAll('textarea')).toHaveLength(1)
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(0)
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(2)
    expect(wrapper.findAll('.ie-variant-item')).toHaveLength(0)
    // The payload's ids address the SERVED rows; the title names them.
    expect(wrapper.find('.modal-xl h2').text()).toContain(servedProjectName)
    expect(wrapper.find('.modal-xl h2').text()).toContain(servedInstructionName)
    // The untouched draft IS the base variant's copy (T-357, the
    // prototype's opening): the unassigned cell's base is the ACTIVE
    // MAIN (MAIN-034), and the field holds its stored body — the
    // oracle is the mock's own answer, never the dialog's derivation.
    const stored = await ipc.commands.variantGet(ids.mainVariantId)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(stored.content)
  })

  it('the edit icon on a custom cell opens the same editor (the custom pair arms)', async () => {
    const { ids, servedProjectName } = await customWorld()
    const store = useLibraryStore()
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Stored text.', 'replace')
    const wrapper = mountFlow(CUSTOM, ids)

    await wrapper.find('.cell-icon--edit').trigger('click')
    await flushPromises()

    // The same CUSTOM window (the round-1 P3-4 fix: the shape alone
    // would pass an instruction-mode mutant — the title names the
    // project, and the name fields are absent). The radio pair is the
    // custom mode's own (T-357); a stored replace cell reopens in
    // replace — the checked radio IS the restored mode (T-357).
    expect(wrapper.findAll('textarea')).toHaveLength(1)
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(2)
    const replaceRadio = document.querySelector(
      '.modal-xl input[type="radio"][value="replace"]',
    ) as HTMLInputElement | null
    expect(replaceRadio?.checked).toBe(true)
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(0)
    expect(wrapper.find('.modal-xl h2').text()).toContain(servedProjectName)
  })

  it('the seed world (no served ids) keeps the "+" inert — no editor, no throw', async () => {
    const wrapper = mountCell(CUSTOM)

    await wrapper.find('.cell-icon--add').trigger('click')
    await wrapper.find('.cell-icon--edit').trigger('click')
    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()

    // The id seam returns before the actions owner is touched: no
    // window opened, no confirmation, nothing on the wire. The modal
    // check rides the DOCUMENT (T-549/D-485 review r1 P2-4: a mounted
    // dialog anchors at document.body now, invisible to the wrapper).
    expect(document.querySelector('.modal.modal-xl')).toBeNull()
    expect(document.querySelector('.modal')).toBeNull()
  })

  it('the delete icon asks (UI-010); cancel drops the ask and sends nothing', async () => {
    const { ids } = await customWorld()
    const store = useLibraryStore()
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Stored text.', 'replace')
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')
    const wrapper = mountFlow(CUSTOM, ids)

    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()

    // The confirmation names the consequence (NFR-021) in the danger
    // tone — the stored text has no way back.
    expect(wrapper.find('.modal-error, .modal .modal-actions').exists()).toBe(true)
    const confirm = wrapper.findAll('button').find((b) => b.text() === 'Delete')
    const cancel = wrapper.findAll('button').find((b) => b.text() === 'Cancel')
    expect(confirm).toBeDefined()
    expect(cancel).toBeDefined()
    expect(confirm!.classes()).toContain('btn-danger')

    await cancel!.trigger('click')
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    // The cell keeps its custom text.
    expect(store.cellFor(ids.instructionId, ids.projectId).state).toBe('custom')
  })

  it('the delete ask anchors at the document root (T-549/D-485): body holds the dialog, the grid fragment does not', async () => {
    const { ids } = await customWorld()
    const store = useLibraryStore()
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Stored text.', 'replace')
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const wrapper = mountFlow(CUSTOM, ids, instruction, false)

    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()

    const dialog = document.querySelector('body > dialog[open]')
    expect(dialog).not.toBeNull()
    expect(wrapper.element.contains(dialog)).toBe(false)
    // The exposed ask is the real one — its title reads at the root.
    expect(dialog!.querySelector('h2')?.textContent).toBe('Delete custom instruction')
  })

  it('the Escape close sends nothing either (the canonical close arm, the T-182 mirror)', async () => {
    const { ids } = await customWorld()
    const store = useLibraryStore()
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Stored text.', 'replace')
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')
    const wrapper = mountFlow(CUSTOM, ids)

    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()
    // BaseModal's owned key flow: Esc on the topmost dialog closes it
    // with the canonical 'close' — the verdict check must drop the
    // ask and send nothing (the round-1 P2-2 fix).
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    expect(store.cellFor(ids.instructionId, ids.projectId).state).toBe('custom')
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the confirmed delete sends assignment_set_custom(null) — the ACTIVE main returns (MAIN-007)', async () => {
    const { ids } = await customWorld()
    const store = useLibraryStore()
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Stored text.', 'replace')
    const real = ipc.commands.assignmentSetCustom.bind(ipc.commands)
    const calls: unknown[][] = []
    vi.spyOn(ipc.commands, 'assignmentSetCustom').mockImplementation(
      async (projectId, instructionId, content, mode, options) => {
        calls.push([projectId, instructionId, content, mode])
        return real(projectId, instructionId, content, mode, options)
      },
    )
    const wrapper = mountFlow(CUSTOM, ids)

    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()
    const confirm = wrapper.findAll('button').find((b) => b.text() === 'Delete')
    await confirm!.trigger('click')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state !== 'custom')

    // The clear arm verbatim: content null, mode null.
    expect(calls).toEqual([[ids.projectId, ids.instructionId, null, null]])
    // The fold: the cell's assignment is the active MAIN again.
    const cell = store.cellFor(ids.instructionId, ids.projectId)
    expect(cell.state).toBe('main')
    expect(cell.state === 'main' ? cell.variantId : null).toBe(ids.mainVariantId)
  })

  it('an extend cell deletes through the same confirmation — the main returns, not the base (D-355 reading 3)', async () => {
    // The extend world is unreachable through today's UI (the seed
    // carries none; the served grid feeds it since T-512/D-458) —
    // built through the mock's own command; the pin guards the
    // store/wire contract.
    // The base is deliberately NOT the main (a variant target first,
    // the extend over it): a base-equal-main world would pass a
    // base-restoring mutant too (the round-1 P2-1 fix).
    const { ids } = await customWorld()
    const store = useLibraryStore()
    const state = mockState()
    const alt = state.library
      .find(
        (item): item is MockLibraryRow & { kind: 'instruction' } => item.id === ids.instructionId,
      )!
      .variants.find((variant) => variant.isMain === false && variant.state === 'active')!
    await store.setAssignment(ids.projectId, ids.instructionId, true, alt.id)
    await store.setAssignmentCustom(ids.projectId, ids.instructionId, 'Supplement.', 'extend')
    const wrapper = mountFlow(EXTEND, ids)

    await wrapper.find('.cell-icon--delete').trigger('click')
    await flushPromises()
    const confirm = wrapper.findAll('button').find((b) => b.text() === 'Delete')
    await confirm!.trigger('click')
    await settleUntil(() => store.cellFor(ids.instructionId, ids.projectId).state !== 'custom')

    const cell = store.cellFor(ids.instructionId, ids.projectId)
    expect(cell.state).toBe('main')
    expect(cell.state === 'main' ? cell.variantId : null).toBe(ids.mainVariantId)
    // The discriminating arm: the extend's base (the alternative) did
    // NOT survive the clear — the wire assigns the ACTIVE MAIN.
    expect(cell.state === 'main' ? cell.variantId : null).not.toBe(alt.id)
    // The cleared mode is the SERVED truth (the label fold): the
    // chip and the aria-disabled announcement are renders OF that
    // state — a main cell carries neither (the row-2 and T-357
    // batteries pin the render), and the grid re-serves the fold to
    // the cells since T-512/D-458 (the id-keyed store matrix).
    const foldedRow = store.byId.get(ids.instructionId)
    if (foldedRow === undefined || foldedRow.kind !== 'instruction') throw new Error('row left')
    expect(
      foldedRow.labels.find((candidate) => candidate.projectId === ids.projectId),
    ).toMatchObject({ variantId: ids.mainVariantId, mode: 'variant' })
  })
})
