// The §11.3 window-shortcut layer's tests (T-151). The oracles are the
// spec literals, not the implementation: §11.3's table (each combo's
// action), the scope sentence ("the library shortcuts — search, New
// instruction, Add project, and Run sync — do not fire while any
// dialog is open; Settings and Help open their windows on top of an
// open dialog"), and the platform modifier reading ("Ctrl/Cmd" — the
// platform's one modifier, Ctrl everywhere and Cmd on macOS). The
// layer is driven the way a user's key arrives: real keydown events on
// window (the shell's listener) and on a connected element where a
// BaseModal must also see the key (its Esc flow rides a document
// capture listener, which a window-dispatched event never reaches).
//
// Two levels: the LAYER specs mount a harness with spy seams — every
// §11.3 shell row's invocation pinned, both platform branches, the
// layout fallback, the gate through a REAL open BaseModal (the D-260
// registry semantics) — and the SHELL specs mount the real App
// (mountApp attached) over the real mock backend: the landed rows
// (search focus, add project, F1's Help window, Ctrl+N's create
// window), the gate through the flow's own window, and the last
// pending row's landing: Ctrl/Cmd+Shift+Enter reaches the sync
// panel's exposed run() (T-199 — the pending set is empty now, the
// boundary record's saga is over).
//
// Cleanup contract: mountLayer registers every harness and the
// afterEach unmounts them — no test tears its own wrapper down (the
// hygiene test is the one exception: ITS act under test IS the
// unmount). A failed assertion must not leak a listener or an open
// dialog into the next test's document.
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import BaseModal from '../ui/BaseModal.vue'
import { ipc } from '../../ipc'
import { mountApp } from '../../mount-app'
import { resetMockState, mockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useShortcuts, type ShortcutActions } from './useShortcuts'

/** The spy seams: one per §11.3 shell row (every action covered). */
const spyActions = (): Record<keyof ShortcutActions, Mock> => ({
  search: vi.fn(),
  newInstruction: vi.fn(),
  addProject: vi.fn(),
  runSync: vi.fn(),
  openSettings: vi.fn(),
  openHelp: vi.fn(),
})

/** The harness: the layer + an optional REAL BaseModal (the gate). */
const Harness = defineComponent({
  props: {
    actions: { type: Object as PropType<ShortcutActions>, required: true },
    isMac: { type: Boolean, default: undefined },
    open: { type: Boolean, default: false },
  },
  emits: ['update:open'],
  setup(props, { emit }) {
    useShortcuts({
      actions: props.actions,
      ...(props.isMac === undefined ? {} : { isMac: props.isMac }),
    })
    return () =>
      props.open
        ? h(BaseModal, {
            open: true,
            'onUpdate:open': (value: boolean) => emit('update:open', value),
            label: 'the gate window',
          })
        : null
  },
})

const mounted: VueWrapper[] = []

const mountLayer = (actions: ShortcutActions, isMac: boolean, open = false): VueWrapper => {
  const wrapper = mount(Harness, {
    props: { actions, isMac, open },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** A real cancelable keydown on window, the way the shell's tests do. */
const press = (
  key: string,
  mods: {
    ctrl?: boolean
    meta?: boolean
    shift?: boolean
    alt?: boolean
    code?: string
    isComposing?: boolean
  } = {},
): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key,
    code: mods.code,
    ctrlKey: mods.ctrl ?? false,
    metaKey: mods.meta ?? false,
    shiftKey: mods.shift ?? false,
    altKey: mods.alt ?? false,
    isComposing: mods.isComposing ?? false,
    cancelable: true,
  })
  window.dispatchEvent(event)
  return event
}

/** Every spy stayed at zero. */
const expectAllIdle = (actions: Record<keyof ShortcutActions, Mock>): void => {
  for (const [id, fn] of Object.entries(actions)) {
    expect(fn, `the ${id} seam must stay uncalled`).not.toHaveBeenCalled()
  }
}

/** The §11.3 shell rows' combos (the platform modifier is per-mount). */
const ROWS: Array<{ id: keyof ShortcutActions; key: string; shift: boolean; modifier: boolean }> = [
  { id: 'search', key: 'f', shift: false, modifier: true },
  { id: 'newInstruction', key: 'n', shift: false, modifier: true },
  { id: 'addProject', key: 'N', shift: true, modifier: true },
  { id: 'runSync', key: 'Enter', shift: true, modifier: true },
  { id: 'openSettings', key: ',', shift: false, modifier: true },
  { id: 'openHelp', key: 'F1', shift: false, modifier: false },
]

describe('the shortcut layer (T-151, §11.3)', () => {
  it('each combo invokes exactly its own action and preventDefaults it', () => {
    for (const row of ROWS) {
      const actions = spyActions()
      const wrapper = mountLayer(actions, false)
      const event = press(row.key, { ctrl: row.modifier, shift: row.shift })
      expect(actions[row.id], `the ${row.id} seam fires`).toHaveBeenCalledTimes(1)
      for (const [id, fn] of Object.entries(actions)) {
        if (id !== row.id) expect(fn, `the ${id} seam stays idle`).not.toHaveBeenCalled()
      }
      expect(event.defaultPrevented, `the acted ${row.id} combo is preventDefaulted`).toBe(true)
      // The loop mounts one harness per row — the afterEach cannot
      // interleave, so the iteration tears its own listener down (a
      // leaked sibling listener would claim the key first, and the
      // claimed-keydown guard would rightly skip the next harness).
      wrapper.unmount()
    }
  })

  it('a non-matching keydown fires nothing: wrong key, stray Alt or Shift, no modifier', () => {
    const actions = spyActions()
    mountLayer(actions, false)
    // Plain keys carry no modifier — no row matches.
    press('n')
    press('f')
    press('Enter')
    // Stray modifiers make a different shortcut.
    press('n', { ctrl: true, alt: true })
    press('N', { ctrl: true, shift: true, alt: true })
    press('Enter', { ctrl: true })
    press(',', { ctrl: true, shift: true })
    press('F1', { shift: true })
    // The wrong key with the right modifiers.
    press('m', { ctrl: true })
    press('F2')
    expectAllIdle(actions)
  })

  it('the N rows are distinguished by Shift: Ctrl+N never adds a project', () => {
    const actions = spyActions()
    mountLayer(actions, false)
    press('n', { ctrl: true })
    expect(actions.newInstruction).toHaveBeenCalledTimes(1)
    expect(actions.addProject).not.toHaveBeenCalled()
    press('N', { ctrl: true, shift: true })
    press('n', { ctrl: true, shift: true })
    expect(actions.addProject).toHaveBeenCalledTimes(2)
    expect(actions.newInstruction).toHaveBeenCalledTimes(1)
  })

  it('the platform modifier: Cmd acts on macOS, Ctrl elsewhere — never both', () => {
    // macOS: the Cmd branch acts, the Ctrl branch must not.
    const macActions = spyActions()
    mountLayer(macActions, true)
    press('N', { meta: true, shift: true })
    press('n', { meta: true })
    press(',', { meta: true })
    press('f', { meta: true })
    expect(macActions.addProject).toHaveBeenCalledTimes(1)
    expect(macActions.newInstruction).toHaveBeenCalledTimes(1)
    expect(macActions.openSettings).toHaveBeenCalledTimes(1)
    expect(macActions.search).toHaveBeenCalledTimes(1)
    // The strict normalization: the sibling key down is a different
    // combo, and Ctrl combos on macOS fire nothing.
    press('N', { ctrl: true, shift: true })
    press('N', { ctrl: true, meta: true, shift: true })
    press(',', { ctrl: true })
    expect(macActions.addProject).toHaveBeenCalledTimes(1)
    expect(macActions.openSettings).toHaveBeenCalledTimes(1)
    // The mac harness MUST be down before the pc section: otherwise
    // its listener would claim the pc section's meta presses (and the
    // claimed-keydown guard would make the pc meta-negatives vacuous).
    mounted.pop()!.unmount()

    // Everywhere else: the Ctrl branch acts, the Cmd branch must not.
    const pcActions = spyActions()
    mountLayer(pcActions, false)
    press('N', { ctrl: true, shift: true })
    press(',', { ctrl: true })
    expect(pcActions.addProject).toHaveBeenCalledTimes(1)
    expect(pcActions.openSettings).toHaveBeenCalledTimes(1)
    press('N', { meta: true, shift: true })
    press('N', { ctrl: true, meta: true, shift: true })
    press(',', { meta: true })
    expect(pcActions.addProject).toHaveBeenCalledTimes(1)
    expect(pcActions.openSettings).toHaveBeenCalledTimes(1)
  })

  it('a non-Latin layout fires the letter rows through the physical key', () => {
    // On a Cyrillic layout the physical F/N keys report the layout
    // character in event.key ('а', 'т') — the spec's Ctrl/Cmd+F/N is
    // the physical shortcut, so the letter rows also match event.code.
    const actions = spyActions()
    mountLayer(actions, false)
    press('а', { ctrl: true, code: 'KeyF' })
    press('т', { ctrl: true, code: 'KeyN' })
    press('Т', { ctrl: true, shift: true, code: 'KeyN' })
    expect(actions.search).toHaveBeenCalledTimes(1)
    expect(actions.newInstruction).toHaveBeenCalledTimes(1)
    expect(actions.addProject).toHaveBeenCalledTimes(1)
    // The physical key only FALLS BACK: a Latin key with any code
    // still fires (the key match stands alone), and a foreign layout
    // character over a wrong physical key fires nothing.
    press('f', { ctrl: true, code: 'KeyQ' })
    expect(actions.search).toHaveBeenCalledTimes(2)
    press('а', { ctrl: true, code: 'KeyX' })
    press('ь', { ctrl: true })
    expect(actions.search).toHaveBeenCalledTimes(2)
    expect(actions.newInstruction).toHaveBeenCalledTimes(1)
    expect(actions.addProject).toHaveBeenCalledTimes(1)
  })

  it('a claimed or composing keydown is not this layer’s to act on', () => {
    const actions = spyActions()
    mountLayer(actions, false)
    // Another handler claimed the key before this listener saw it.
    const claimed = new KeyboardEvent('keydown', {
      key: 'N',
      code: 'KeyN',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    })
    claimed.preventDefault()
    window.dispatchEvent(claimed)
    // An IME composition's keydown is text being composed, not a command.
    press('N', { ctrl: true, shift: true, isComposing: true })
    expectAllIdle(actions)
    expect(claimed.defaultPrevented).toBe(true)
  })

  it('the gate: the library rows hold while any dialog is open; Settings and Help stack on top', async () => {
    const actions = spyActions()
    // A REAL open BaseModal (the D-260 registry): the gate is true.
    const wrapper = mountLayer(actions, false, true)
    await nextTick()
    // The four library rows (§11.3's scope sentence) hold — and the
    // blocked keydown stays the UA's (no preventDefault).
    const blocked = press('f', { ctrl: true })
    press('n', { ctrl: true })
    press('N', { ctrl: true, shift: true })
    press('Enter', { ctrl: true, shift: true })
    expectAllIdle(actions)
    expect(blocked.defaultPrevented).toBe(false)
    // Settings and Help "open their windows on top of an open dialog":
    // the ungated rows fire while the gate is open.
    press(',', { ctrl: true })
    press('F1')
    expect(actions.openSettings).toHaveBeenCalledTimes(1)
    expect(actions.openHelp).toHaveBeenCalledTimes(1)
    // The window closes → the gate opens → the library rows act again.
    wrapper.setProps({ open: false })
    await nextTick()
    const after = press('f', { ctrl: true })
    expect(actions.search).toHaveBeenCalledTimes(1)
    expect(after.defaultPrevented).toBe(true)
  })

  it('Esc is no row of the table (the close-window row is BaseModal’s owned Esc, D-260)', async () => {
    const actions = spyActions()
    mountLayer(actions, false, true)
    await nextTick()
    // Esc through a connected element (BaseModal's document-capture
    // flow sees it; a window-dispatched event would not): the layer
    // dispatches nothing and the D-260 close flow owns the key.
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    document.body.dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(true) // BaseModal claimed its default
    expectAllIdle(actions)
    // And with NO window open, the shell layer keeps Esc to the UA:
    // closing the main window is the §9.4 close path, not a shortcut.
    mountLayer(spyActions(), false)
    const bare = press('Escape')
    expect(bare.defaultPrevented).toBe(false)
  })

  it('unserved rows dispatch nothing and leave the key to the UA (the pending seams)', () => {
    const actions = spyActions()
    mountLayer({ search: actions.search }, false)
    const unserved = [
      press('n', { ctrl: true }),
      press('N', { ctrl: true, shift: true }),
      press('Enter', { ctrl: true, shift: true }),
      press(',', { ctrl: true }),
      press('F1'),
    ]
    expect(actions.search).toHaveBeenCalledTimes(0)
    for (const event of unserved) {
      expect(event.defaultPrevented, 'an unserved combo is not stolen').toBe(false)
    }
  })

  it('the listener dies with the component: no dispatch after unmount', () => {
    const actions = spyActions()
    const wrapper = mountLayer(actions, false)
    wrapper.unmount()
    const event = press('N', { ctrl: true, shift: true })
    expectAllIdle(actions)
    expect(event.defaultPrevented).toBe(false)
  })
})

// A small pinned world for the shell-level specs (the AddProjectFlow
// idiom): the mock answers what the gate test's stub needs.
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 4,
  instructions: 3,
  headings: 1,
  assignments: 5,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 2,
}

describe('the shell’s §11.3 rows through the real App (T-151)', () => {
  const mountedShells: VueWrapper[] = []
  const mountShell = async (): Promise<VueWrapper> => {
    resetMockState(PROFILE)
    const shell = await mountApp({ attach: true })
    mountedShells.push(shell)
    return shell
  }

  afterEach(() => {
    for (const shell of mountedShells.splice(0)) shell.unmount()
  })

  it('Ctrl+F focuses the toolbar’s search input (the landed search seam)', async () => {
    const shell = await mountShell()
    const input = shell.find('input#search').element as HTMLInputElement
    expect(document.activeElement).not.toBe(input)
    press('f', { ctrl: true })
    expect(document.activeElement).toBe(input)
  })

  it('the gate holds the shell rows while a flow window is open, and releases them after', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    const calls: Array<[string, boolean | null]> = []
    ipc.commands.projectAddManual = (path, acceptRepoRoot) => {
      calls.push([path, acceptRepoRoot])
      if (acceptRepoRoot === null) {
        return Promise.resolve({
          outcome: 'repo_root_offered',
          project: null,
          offered_root: '/home/dev/repos/the-real-root',
          existing: null,
        })
      }
      return real(path, acceptRepoRoot)
    }
    try {
      // The offer window is open → the D-260 gate is true.
      press('N', { ctrl: true, shift: true })
      await flushPromises()
      expect(calls).toHaveLength(1)
      expect(shell.findAll('dialog.modal')).toHaveLength(1)

      // The library rows hold while the window is open: no second add,
      // and the search input is not focused — focus stays inside the
      // open window (the positive half: a leaked gate would fail the
      // contains() check just as hard as a stolen focus would).
      press('N', { ctrl: true, shift: true })
      await flushPromises()
      press('f', { ctrl: true })
      await flushPromises()
      expect(calls).toHaveLength(1)
      expect(document.activeElement).not.toBe(shell.find('input#search').element)
      expect(shell.find('dialog.modal').element.contains(document.activeElement)).toBe(true)

      // The window closes → the gate releases the rows.
      ;(shell.find('dialog.modal button[value="cancel"]').element as HTMLButtonElement).click()
      await flushPromises()
      expect(shell.findAll('dialog.modal')).toHaveLength(0)
      press('f', { ctrl: true })
      expect(document.activeElement).toBe(shell.find('input#search').element as HTMLInputElement)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('the last pending row landed: Ctrl+Shift+Enter acts at the shell (T-199)', async () => {
    // The pending set shrank four times: F1 with T-214 (the Help
    // window's row), Ctrl/Cmd+N with T-185 (the create-instruction
    // window's row), Ctrl/Cmd+, with T-206 (the Settings window's
    // row — its shell test below) and Ctrl/Cmd+Shift+Enter with
    // T-199 (the sync panel's run — THIS pin). The pending set is
    // now empty: every §11.3 shell row is served, so an unserved-row
    // inertness pin has no subject left.
    const shell = await mountShell()
    const event = press('Enter', { ctrl: true, shift: true })
    await flushPromises()
    // The app acted — the keydown is the app's (preventDefault) —
    // and no window opened (the run's dialogs are T-200/T-203's).
    expect(event.defaultPrevented).toBe(true)
    expect(shell.findAll('dialog.modal')).toHaveLength(0)
    // The dispatch reached the panel's exposed run() and a real mock
    // run landed: the stand-in's run-row memory is non-null on every
    // terminal arm (completed, partial, even the D-25 gate stop).
    expect(mockState().lastSyncRun).not.toBeNull()
  })

  it('the Ctrl+, row opens the Settings window at the shell (T-206 lands the row)', async () => {
    const shell = await mountShell()
    const event = press(',', { ctrl: true })
    await flushPromises()
    await flushPromises()
    // The window opened over its own opening load (the settings
    // store's read landed over the mock fixtures) — and the app
    // acted, so the keydown is the app's (preventDefault).
    expect(shell.findAll('dialog.modal')).toHaveLength(1)
    expect(shell.get('h2').text()).toBe('Settings')
    expect(event.defaultPrevented).toBe(true)
  })

  it('the Ctrl+N row opens the create-instruction window at the shell (T-185 lands the row)', async () => {
    const shell = await mountShell()
    const event = press('n', { ctrl: true })
    await flushPromises()
    await flushPromises()
    // The window opened (its own store read landed over the mock
    // fixtures) — and the app acted, so the keydown is the app's
    // (preventDefault).
    expect(shell.findAll('dialog.modal')).toHaveLength(1)
    expect(shell.get('h2').text()).toBe('New instruction')
    expect(event.defaultPrevented).toBe(true)
  })

  it('the F1 row opens the Help window at the shell (T-214 lands the row)', async () => {
    const shell = await mountShell()
    const event = press('F1')
    await flushPromises()
    await flushPromises()
    // The window opened over the real corpus's render batch — and
    // the app acted, so the keydown is the app's (preventDefault).
    expect(shell.findAll('dialog.modal')).toHaveLength(1)
    expect(shell.get('h2').text()).toBe('Help')
    expect(event.defaultPrevented).toBe(true)
  })
})
