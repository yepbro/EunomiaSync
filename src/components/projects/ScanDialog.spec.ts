// The scan window's component pins (T-158, T-159, PRJ-002/005/006/007,
// NFR-015) on the wrapper's owner-facing contract: the phase switching
// the skeleton reserved for T-158 (the live progress block in the
// scanning phase, the three result groups in the completed one), the
// configuration line over the payload, the indeterminate indicator,
// the selection model (PRJ-006's checked-by-default folds in from the
// flow — here the model is the contract), the Cancel button's typed
// result, the "Scan again" emit, and — T-159 — the "Add selected"
// commit emit with the busy commit's disabled controls. The oracles
// are the spec's literals and the useDialog state — the flow's own
// suite drives the wire; this suite pins the window's rendering and
// its model contract with the REAL BaseModal underneath.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import ScanDialog from './ScanDialog.vue'
import type { ScanPayload, ScanResult } from './ScanDialog.vue'
import type { ScanWindowState } from './useScanFlow'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** The window's config payload (the flow's shape; the root is the
 * display form, reading 7). */
const PAYLOAD: ScanPayload = {
  root: '/home/dev/src',
  rootPath: '/home/dev/src',
  maxDepth: 6,
  excludeNames: ['node_modules', 'vendor', '.git'],
}

/** The ONE state object, scanning shape (counters at zero — a run's
 * reset shape). */
const scanningState = (): ScanWindowState =>
  reactive({
    phase: 'scanning',
    progress: { checked: 0, found: 0, currentPath: '/home/dev/src' },
    results: { newRows: [], knownRows: [], skippedRows: [] },
  })

/** A completed shape over three groups (one row each, distinct
 * reasons across the vocabulary). */
const completedState = (): ScanWindowState =>
  reactive({
    phase: 'completed',
    progress: { checked: 40, found: 3, currentPath: '/home/dev/src/last' },
    results: {
      newRows: [
        { path: '/home/dev/src/alpha', name: 'alpha' },
        { path: '/home/dev/src/zeta', name: 'zeta' },
      ],
      knownRows: [{ path: '/home/dev/src/EunomiaSync', name: 'EunomiaSync' }],
      skippedRows: [
        { path: '/home/dev/src/vendor/.git', reason: 'submodule', osCode: null },
        { path: '/home/dev/src/attic/legacy', reason: 'archived', osCode: null },
      ],
    },
  })

/** A completed shape whose Skipped group carries access refusals: one
 * with the OS code the walk named, one without. */
const accessDeniedState = (): ScanWindowState =>
  reactive({
    phase: 'completed',
    progress: { checked: 9, found: 0, currentPath: '/home/dev/src/locked' },
    results: {
      newRows: [],
      knownRows: [],
      skippedRows: [
        // A non-13 code on purpose (review r2 P3): a hardcoded
        // "os error 13" in the hint would pass a 13-pinned test.
        { path: '/home/dev/src/locked-eperm', reason: 'noAccess', osCode: 1 },
        { path: '/home/dev/src/locked-nameless', reason: 'noAccess', osCode: null },
      ],
    },
  })

const mountWindow = (
  state: ScanWindowState,
  selection: string[] = [],
  committing = false,
): {
  wrapper: VueWrapper
  dialog: Dialog<ScanPayload, ScanResult>
} => {
  const dialog = useDialog<ScanPayload, ScanResult>()
  dialog.show(PAYLOAD)
  const wrapper = mount(ScanDialog, {
    props: { dialog, state, selection, committing },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

/** The action row's buttons by their visible labels (the demo's four
 * controls; the spacer is not a button). */
const actionButtons = (wrapper: VueWrapper): HTMLButtonElement[] =>
  wrapper.findAll('.modal-actions button').map((button) => button.element as HTMLButtonElement)

const buttonByLabel = (wrapper: VueWrapper, label: string): HTMLButtonElement => {
  const found = actionButtons(wrapper).find((button) => button.textContent?.trim() === label)
  if (found === undefined) throw new Error(`the ${label} button is not rendered`)
  return found
}

describe('ScanDialog — the scanning phase (the PRJ-002 progress view)', () => {
  it('renders the live counters, the current path and the config line', () => {
    const { wrapper } = mountWindow(scanningState())
    // The configuration line interpolates the payload's depth and
    // exclusions (PRJ-002: "the modal also shows the active scan
    // configuration (depth and exclusions from the settings)").
    const config = wrapper.find('.modal-text')
    expect(config.text()).toContain('Depth 6')
    expect(config.text()).toContain('node_modules, vendor, .git')
    // The counters start at zero and the path at the root (the run's
    // reset shape, the demo's startScan shape).
    const counters = wrapper.get('.scan-counters').text()
    expect(counters).toContain('0')
    expect(wrapper.get('.scan-path').text()).toBe('/home/dev/src')
  })

  it('the progress indicator is a native indeterminate <progress> (no value attribute)', () => {
    // NFR-015's visible progress: the bar shows motion the counters
    // cannot — the element IS the indicator, value-less by the
    // skeleton's recorded reading.
    const { wrapper } = mountWindow(scanningState())
    const bar = wrapper.get('progress.scan-bar')
    expect(bar.attributes('value')).toBeUndefined()
  })

  it('the result groups and the phase-2 buttons stay hidden while scanning', () => {
    const { wrapper } = mountWindow(scanningState())
    // The progress block is the visible phase; the results block hides.
    expect(wrapper.get('.scan-progress').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('.scan-results').attributes('hidden')).toBeDefined()
    expect(buttonByLabel(wrapper, 'Scan again').hidden).toBe(true)
    expect(buttonByLabel(wrapper, 'Add selected').hidden).toBe(true)
    // Cancel is always the way out (its close IS the cancellation).
    expect(buttonByLabel(wrapper, 'Cancel').hidden).toBe(false)
  })

  it('a progress tick the state folded in renders through (the window stays responsive)', async () => {
    // The M6 contract observed from the window's side: the flow owns
    // the object, the render tracks it — one write, one render.
    const state = scanningState()
    const { wrapper } = mountWindow(state)
    state.progress.checked = 17
    state.progress.found = 2
    state.progress.currentPath = '/home/dev/src/deep/folder'
    await wrapper.vm.$nextTick()
    const counters = wrapper.get('.scan-counters').text()
    expect(counters).toContain('17')
    expect(counters).toContain('2')
    expect(wrapper.get('.scan-path').text()).toBe('/home/dev/src/deep/folder')
  })
})

describe('ScanDialog — the completed phase (the PRJ-002 result view)', () => {
  it('hides the progress block, shows the three groups with their counts', () => {
    const { wrapper } = mountWindow(completedState())
    expect(wrapper.get('.scan-progress').attributes('hidden')).toBeDefined()
    expect(wrapper.get('.scan-results').attributes('hidden')).toBeUndefined()
    const groups = wrapper.findAll('.scan-group h3').map((heading) => heading.text())
    expect(groups[0]).toContain('New')
    expect(groups[0]).toContain('2')
    expect(groups[1]).toContain('Already added')
    expect(groups[1]).toContain('1')
    expect(groups[2]).toContain('Skipped')
    expect(groups[2]).toContain('2')
  })

  it('renders the skipped rows with the reason badge and the fix hint (PRJ-002)', () => {
    const { wrapper } = mountWindow(completedState())
    const rows = wrapper.findAll('.scan-row-skip')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('submodule or worktree')
    expect(rows[0]!.text()).toContain('.git is a file')
    expect(rows[1]!.text()).toContain('archived')
    expect(rows[1]!.text()).toContain('restore it from the archived list')
  })

  it("the access hint quotes the ROW'S OS code (PRJ-007: skipped with the OS code)", () => {
    const { wrapper } = mountWindow(accessDeniedState())
    const rows = wrapper.findAll('.scan-row-skip')
    // A non-13 code: a hardcoded "os error 13" in the hint would pass
    // a 13-pinned test (review r2 P3 — the round-1 P1 bug must not
    // pass again).
    expect(rows[0]!.text()).toContain('os error 1 — permission denied')
    expect(rows[0]!.text()).not.toContain('os error 13')
  })

  it('the access hint falls back to the code-less wording when the wire named no code', () => {
    const { wrapper } = mountWindow(accessDeniedState())
    const rows = wrapper.findAll('.scan-row-skip')
    expect(rows[1]!.text()).toContain('access denied — fix the rights and rescan')
    expect(rows[1]!.text()).not.toContain('os error')
  })

  it('checks every New row per the passed selection (PRJ-006, folded by the flow)', () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha', '/home/dev/src/zeta'])
    const checks = wrapper.findAll('input.scan-check')
    expect(checks).toHaveLength(2)
    for (const check of checks) {
      expect((check.element as HTMLInputElement).checked).toBe(true)
    }
  })

  it('toggling a checkbox writes the selection model through (v-model:selection)', async () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'])
    const checks = wrapper.findAll('input.scan-check')
    // Uncheck alpha (the only checked row): the model empties.
    await checks[0]!.setValue(false)
    let emitted = wrapper.emitted('update:selection')
    expect(emitted).toHaveLength(1)
    expect(emitted![0]).toEqual([[]])
    // Check zeta back: the model carries it out.
    await checks[1]!.setValue(true)
    emitted = wrapper.emitted('update:selection')
    expect(emitted).toHaveLength(2)
    expect(emitted![1]).toEqual([['/home/dev/src/zeta']])
  })

  it('"Add selected" is disabled exactly while nothing is checked (PRJ-002)', () => {
    const empty = mountWindow(completedState(), [])
    expect(buttonByLabel(empty.wrapper, 'Add selected').disabled).toBe(true)
    const checked = mountWindow(completedState(), ['/home/dev/src/alpha'])
    expect(buttonByLabel(checked.wrapper, 'Add selected').disabled).toBe(false)
  })

  it('"Add selected" emits commit (the flow owner sends scan_commit; T-159)', async () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'])
    buttonByLabel(wrapper, 'Add selected').click()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('commit')).toHaveLength(1)
    // The dialog stays presentational: it does not close itself and
    // does not touch the model — the flow owner owns both.
    expect(wrapper.emitted('update:selection')).toBeUndefined()
  })

  it('the busy commit rests the action row announced and keeps the checkboxes disabled (the sent copy is frozen)', async () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'], true)
    // The buttons rest ANNOUNCED (T-507/D-447, the D-437 idiom): no
    // native disable — the controls keep focusability, the handlers'
    // own guards drop the activation — while the checkboxes keep
    // their native disable (the recorded deviation, D-447 reading 3).
    const add = buttonByLabel(wrapper, 'Add selected')
    expect(add.disabled).toBe(false)
    expect(add.getAttribute('aria-disabled')).toBe('true')
    expect(add.classList.contains('btn-resting')).toBe(true)
    const again = buttonByLabel(wrapper, 'Scan again')
    expect(again.disabled).toBe(false)
    expect(again.getAttribute('aria-disabled')).toBe('true')
    expect(again.classList.contains('btn-resting')).toBe(true)
    for (const check of wrapper.findAll('input.scan-check')) {
      expect((check.element as HTMLInputElement).disabled).toBe(true)
    }
    // The settle pin: the flag drops (the prop folds), the rest LIFTS
    // — the announcement and the dim classes gone, the property still
    // false.
    await wrapper.setProps({ committing: false })
    await wrapper.vm.$nextTick()
    expect(add.getAttribute('aria-disabled')).toBeNull()
    expect(add.classList.contains('btn-resting')).toBe(false)
    expect(again.getAttribute('aria-disabled')).toBeNull()
    expect(again.classList.contains('btn-resting')).toBe(false)
    // Cancel stays the way out (the close is never refused).
    expect(buttonByLabel(wrapper, 'Cancel').disabled).toBe(false)
  })

  it('the resting buttons drop a forced click while a commit is out (the first-layer guards)', async () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'], true)
    buttonByLabel(wrapper, 'Add selected').click()
    buttonByLabel(wrapper, 'Scan again').click()
    await wrapper.vm.$nextTick()
    // The dialog stays presentational: the guarded handlers emitted
    // nothing under the busy flag.
    expect(wrapper.emitted('commit')).toBeUndefined()
    expect(wrapper.emitted('again')).toBeUndefined()
  })

  it('the phase-2 buttons show in the completed phase', () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'])
    expect(buttonByLabel(wrapper, 'Scan again').hidden).toBe(false)
    expect(buttonByLabel(wrapper, 'Add selected').hidden).toBe(false)
    expect(buttonByLabel(wrapper, 'Cancel').hidden).toBe(false)
  })
})

describe('ScanDialog — the way out (NFR-015: closing means cancel)', () => {
  it('the Cancel button closes the window with the typed "cancel" result', async () => {
    const { wrapper, dialog } = mountWindow(scanningState())
    buttonByLabel(wrapper, 'Cancel').click()
    await wrapper.vm.$nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('cancel')
  })

  it('"Scan again" emits again (the flow re-runs the same root; PRJ-002)', async () => {
    const { wrapper } = mountWindow(completedState(), ['/home/dev/src/alpha'])
    buttonByLabel(wrapper, 'Scan again').click()
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('again')).toHaveLength(1)
    // The window stays open — the re-run happens inside it.
    expect(wrapper.emitted('update:selection')).toBeUndefined()
  })
})

describe('ScanDialog — the title (the two payload forms)', () => {
  it('the title carries the root and the tooltip the scan_start argument', () => {
    const { wrapper } = mountWindow(scanningState())
    const title = wrapper.get('h2')
    expect(title.text()).toBe('Scan — /home/dev/src')
    expect(title.attributes('title')).toBe('/home/dev/src')
  })
})
